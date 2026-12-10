// Netlify Function: analyst consensus ("ที่คาด") for the US releases shown on the dashboard,
// read from Investing.com's economic-calendar event pages.
//
// ─────────────────────────────────────────────────────────────────────────────────────────────
// WHY THIS EXISTS
// ─────────────────────────────────────────────────────────────────────────────────────────────
// The automatic "ดี/แย่แค่ไหน เทียบกับที่คาด" analysis needs a consensus number, and no free API
// publishes one (they all come from analyst surveys behind paid terminals). Investing.com shows
// them publicly per event, so this function reads the event pages we care about and returns
// the latest release's Actual / Forecast / Previous, server-side (no CORS, one shared cache).
// It also returns `upcoming`: the next scheduled release's date and Forecast, read from the history
// table at the bottom of the event page (that row has an empty Actual until the number is out), so
// the page can show "ตลาดคาด …" BEFORE the release instead of only after it.
//
// IMPORTANT — this is a best-effort convenience layer, never the source of truth:
//   • The page always keeps a baked-in CONSENSUS (with a date and the same links) and falls back
//     to it whenever this function fails. Cloudflare can and does challenge datacenter IPs, and
//     the markup can change, so a failure here is expected sometimes and must stay harmless.
//   • The frontend compares `events[key].actual` with the number on the card: if they disagree,
//     the consensus belongs to a different print and the page says so instead of pretending.
//   • robots.txt does not disallow /economic-calendar, and we make ~11 requests per 3 hours per
//     instance, cached in front of the CDN, so the load on the upstream is negligible.
//
// Usage: /.netlify/functions/consensus

const TIMEOUT_MS = 8000;
const TTL_MS = 3 * 60 * 60 * 1000;
const { isReleaseDay } = require('./fred-data.js').__test;

const BASE = 'https://www.investing.com/economic-calendar/';
const EVENTS = {
  cpi: { slug: 'cpi-733', label: 'CPI YoY', kind: 'pct', range: [-5, 30] },
  coreCpi: { slug: 'united-states-core-consumer-price-index-(cpi)-yoy-736', label: 'Core CPI YoY', kind: 'pct', range: [-5, 30] },
  unrate: { slug: 'unemployment-rate-300', label: 'Unemployment Rate', kind: 'pct', range: [-5, 30] },
  nfp: { slug: 'nonfarm-payrolls-227', label: 'Nonfarm Payrolls', kind: 'jobs', range: [-4e6, 4e6] },
  fed: { slug: 'interest-rate-decision-168', label: 'Fed Interest Rate Decision', kind: 'pct', range: [0, 25] },
  ppi: { slug: 'ppi-238', label: 'PPI MoM', kind: 'pct', range: [-5, 5] },
  // weekly, Thursday 8:30 ET — Investing.com prints it as "189K" / "189 พัน"
  claims: { slug: 'initial-jobless-claims-294', label: 'Initial Jobless Claims', kind: 'claims', range: [50000, 7e6] },
  // Census, ~mid-month 8:30 ET — headline MoM (not the control group)
  retail: { slug: 'retail-sales-256', label: 'Retail Sales MoM', kind: 'pct', range: [-25, 25] },
  // NAR, ~3rd-4th week 10:00 ET — printed as "4.06M" / "4.06 ล้าน" (homes per year, SAAR)
  homeSales: { slug: 'existing-home-sales-99', label: 'Existing Home Sales', kind: 'homes', range: [1e6, 1e7] },
  // ISM, 1st / 3rd business day 10:00 ET
  ismMfg: { slug: 'ism-manufacturing-pmi-173', label: 'ISM Manufacturing PMI', kind: 'index', range: [20, 80] },
  ismSvc: { slug: 'ism-non-manufacturing-pmi-176', label: 'ISM Services PMI', kind: 'index', range: [20, 80] },
  // EIA weekly crude oil inventories, Wednesday 10:30 ET — weekly change printed as "2.400M" / "-1.300M"
  crude: { slug: 'eia-crude-oil-inventories-75', label: 'EIA Crude Oil Inventories', kind: 'barrels', range: [-3e7, 3e7] }
};

const THAI_MONTHS = {
  'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6,
  'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12
};
const EN_MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function toText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// The value that follows a label, e.g. "ตามจริง 3.4%" / "Actual 162K" / "Forecast -23.00 พัน".
// Deliberately small: we only ever read the "latest release" summary block, whose labels are
// stable in both the Thai and the English version of the page.
function valueAfter(text, labels) {
  const hay = text.toLowerCase();
  for (const label of labels) {
    const i = hay.indexOf(label.toLowerCase());
    if (i === -1) continue;
    const tail = text.slice(i + label.length, i + label.length + 40).trim();
    if (tail) return tail;
  }
  return '';
}

// Like valueAfter, but keeps looking until the text after a label actually parses as a number, and
// only from `from` onwards. The live pages also say "Forecast" in places that are not the summary
// block (menus, table headers), and taking the first hit there is how every forecast came back null
// in Oct 2026 while Actual/Previous still read fine.
function numberAfter(text, labels, from = 0) {
  const hay = text.toLowerCase();
  for (const label of labels) {
    const needle = label.toLowerCase();
    for (let i = hay.indexOf(needle, from); i !== -1; i = hay.indexOf(needle, i + needle.length)) {
      const n = parseNumber(text.slice(i + label.length, i + label.length + 40));
      if (n) return n;
    }
  }
  return null;
}

function parseNumber(raw) {
  const m = /^([+\-−]?\d[\d.,]*)\s*(%|พัน|ล้าน|K|M|mn)?/i.exec(String(raw || '').trim());
  if (!m) return null;
  const value = parseFloat(m[1].replace(/,/g, ''));
  if (!isFinite(value)) return null;
  const unit = (m[2] || '').toLowerCase();
  let mult = 1;
  if (unit === 'พัน' || unit === 'k') mult = 1e3;
  if (unit === 'ล้าน' || unit === 'm' || unit === 'mn') mult = 1e6;
  return { value: value * mult, unit: m[2] || '' };
}

// "11 ก.ย. 2026" (Thai, sometimes with a stray space inside the abbreviation) or "Sep 11, 2026".
function parseDate(raw) {
  const s = String(raw || '').slice(0, 40).replace(/\s+/g, ' ').trim();

  const en = /([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
  if (en) {
    const month = EN_MONTHS[en[1].slice(0, 3).toLowerCase()];
    if (month) return `${en[3]}-${String(month).padStart(2, '0')}-${String(Number(en[2])).padStart(2, '0')}`;
  }

  const th = /(\d{1,2})\s*([^\s0-9]+(?:\s*[^\s0-9]+)*?)\s*(\d{4})/.exec(s);
  if (th) {
    const month = THAI_MONTHS[th[2].replace(/\s+/g, '')];
    if (month) return `${th[3]}-${String(month).padStart(2, '0')}-${String(Number(th[1])).padStart(2, '0')}`;
  }
  return null;
}

// The next scheduled release from the event's history table. Rows read
//   Release date (period) | Time | Actual | Forecast | Previous
// newest first; a row whose Actual is still empty but has a Forecast is a release that hasn't happened
// yet. If there are several, the earliest one is "next". null when the table isn't there.
function historyRows(html) {
  const rows = String(html || '').match(/<tr[\s\S]*?<\/tr>/gi) || [];
  const out = [];
  for (const row of rows) {
    const cells = (row.match(/<td[\s\S]*?<\/td>/gi) || []).map(toText);
    if (cells.length < 5) continue;
    const releaseDate = parseDate(cells[0]);
    if (!releaseDate) continue;
    const num = (c) => { const n = parseNumber(c); return n ? n.value : null; };
    out.push({ releaseDate, actual: num(cells[2]), forecast: num(cells[3]), previous: num(cells[4]) });
  }
  return out;
}

function parseUpcoming(html) {
  let best = null;
  for (const r of historyRows(html)) {
    if (r.actual != null || r.forecast == null) continue; // already released / no forecast yet
    if (!best || r.releaseDate < best.releaseDate) best = { releaseDate: r.releaseDate, forecast: r.forecast, previous: r.previous };
  }
  return best;
}

// Pure parser — exported for tests. Returns nulls for anything it cannot read.
function parseEventPage(html) {
  const text = toText(html);
  // Read the summary block from its "Latest Release" label onwards when it can be found.
  const hay = text.toLowerCase();
  const anchor = ['ประกาศล่าสุด', 'latest release'].map((l) => hay.indexOf(l)).filter((i) => i >= 0).sort((a, b) => a - b)[0] || 0;
  const actual = numberAfter(text, ['ตามจริง', 'Actual'], anchor);
  let forecast = numberAfter(text, ['คาดการณ์', 'Forecast'], anchor);
  const previous = numberAfter(text, ['ก่อนหน้า', 'Previous'], anchor);
  const releaseDate = parseDate(valueAfter(text, ['ประกาศล่าสุด', 'Latest Release']));
  // Fallback: the history-table row of that same release carries the forecast too.
  if (!forecast && releaseDate) {
    const row = historyRows(html).find((r) => r.releaseDate === releaseDate && r.forecast != null);
    if (row) forecast = { value: row.forecast, unit: '' };
  }
  return {
    actual: actual ? actual.value : null,
    forecast: forecast ? forecast.value : null,
    previous: previous ? previous.value : null,
    unit: (actual && actual.unit) || (forecast && forecast.unit) || '',
    releaseDate,
    upcoming: parseUpcoming(html),
    hasAnyValue: !!(actual || forecast)
  };
}

async function fetchWithTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard/1.0)',
        'Accept-Language': 'th-TH,th;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml'
      }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

let memCache = { at: 0, payload: null, ttlMs: TTL_MS };

// Right after a CPI / jobs / FOMC release Investing.com's "latest release" block switches to the new
// print. With a flat 3 h cache the page kept comparing the NEW number against the PREVIOUS print's
// forecast for hours (and flagged a round mismatch), exactly when the comparison matters most. So on
// release days the cache is 10 min between 12:25 and 20:00 UTC, and before 12:25 it never outlives
// 12:25. Same calendar heuristic as fred-data.js.
const RELEASE_TTL_MS = 10 * 60 * 1000;
// The first two hours after an 8:30 ET release (12:30 UTC in summer, 13:30 in winter) re-read every
// 3 min: FRED/BLS often lag the release by 10–60 min, and the page shows Investing.com's actual in
// the meantime (4 Dec 2026: the NFP card sat on last month's number for ~20 min after the release).
const FIRST_HOURS_TTL_MS = 3 * 60 * 1000;
function consensusTtlMs(now = new Date()) {
  const { release } = isReleaseDay(now);
  if (!release) return TTL_MS;
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (mins >= 12 * 60 + 25 && mins < 15 * 60 + 30) return FIRST_HOURS_TTL_MS;
  if (mins >= 12 * 60 + 25 && mins < 20 * 60) return RELEASE_TTL_MS;
  if (mins < 12 * 60 + 25) {
    const open = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 25);
    return Math.max(60 * 1000, Math.min(TTL_MS, open - now.getTime()));
  }
  return TTL_MS;
}

function cacheHeader(ttlS, release) {
  const s = Math.max(30, Math.round(ttlS));
  return release
    ? `public, max-age=${s}, s-maxage=${s}, stale-while-revalidate=60`
    : `public, max-age=${Math.min(s, 1800)}, s-maxage=${s}, stale-while-revalidate=86400`;
}

const { partialTtl, kvGetGood, kvPutGood, fillFromGood } = require('../lib/last-good.js');
const KV_KEY = 'consensus:lastGood';

exports.handler = async function (event) {
  const now = new Date();
  const { release } = isReleaseDay(now);
  const ttlMs = consensusTtlMs(now);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': cacheHeader(ttlMs / 1000, release)
  };

  // A copy cached on a quiet day (3 h) must not run past a release window that has since opened.
  const age = now.getTime() - memCache.at;
  if (memCache.payload && age < Math.min(memCache.ttlMs, ttlMs)) {
    const remainingS = (Math.min(memCache.ttlMs, ttlMs) - age) / 1000;
    return {
      statusCode: 200,
      headers: { ...headers, 'Cache-Control': cacheHeader(remainingS, release) },
      body: JSON.stringify({ ...memCache.payload, cached: true, ttl: Math.round(remainingS) })
    };
  }

  const entries = Object.entries(EVENTS);
  const settled = await Promise.allSettled(entries.map(async ([key, spec]) => {
    const url = BASE + spec.slug;
    const parsed = parseEventPage(await fetchWithTimeout(url, TIMEOUT_MS));
    if (!parsed.hasAnyValue) throw new Error('no Actual/Forecast block found (page shape changed or blocked)');
    const inRange = (v) => v == null || (isFinite(v) && v >= spec.range[0] && v <= spec.range[1]);
    if (!inRange(parsed.actual) || !inRange(parsed.forecast) || !inRange(parsed.previous)) {
      throw new Error(`implausible values: actual=${parsed.actual} forecast=${parsed.forecast}`);
    }
    // an implausible upcoming row only drops the pre-release forecast, not the whole event
    if (parsed.upcoming && !inRange(parsed.upcoming.forecast)) parsed.upcoming = null;
    return [key, { ...parsed, label: spec.label, kind: spec.kind, url }];
  }));

  const events = {};
  const errors = {};
  settled.forEach((res, i) => {
    const key = entries[i][0];
    if (res.status === 'fulfilled') events[key] = res.value[1];
    else errors[key] = (res.reason && res.reason.message) || String(res.reason);
  });

  // An event page that failed this time keeps its last good numbers; retry soon instead of in 3 h.
  const missing = Object.keys(errors);
  let staleEvents = [];
  let ttlNow = ttlMs;
  if (missing.length) {
    const good = (memCache.lastGood) || await kvGetGood(event, KV_KEY, 14 * 86400000);
    staleEvents = fillFromGood(events, good && good.events, errors);
    ttlNow = partialTtl(ttlMs / 1000, missing.length, Object.keys(errors).length) * 1000;
  }

  if (!Object.keys(events).length) {
    // Nothing usable: tell the caller so it can keep using its baked-in consensus.
    return {
      statusCode: 502,
      headers: { ...headers, 'Cache-Control': 'no-store' },
      body: JSON.stringify({
        error: 'could not read any Investing.com event page',
        details: errors,
        hint: 'The page falls back to the consensus baked into index.html — this is not fatal.'
      })
    };
  }

  const payload = {
    source: 'investing.com',
    sourceLabel: 'Investing.com',
    fetchedAt: new Date().toISOString(),
    events,
    ttl: Math.round(ttlNow / 1000)
  };
  if (Object.keys(errors).length) payload.errors = errors;
  if (staleEvents.length) payload.staleEvents = staleEvents;

  memCache = { at: Date.now(), payload, ttlMs: ttlNow, lastGood: payload };
  await kvPutGood(event, KV_KEY, payload);
  return { statusCode: 200, headers: { ...headers, 'Cache-Control': cacheHeader(ttlNow / 1000, release) }, body: JSON.stringify(payload) };
};

// Exported for local unit testing (node --test / plain require). Netlify ignores extra exports.
module.exports.__test = { parseEventPage, parseUpcoming, parseNumber, parseDate, toText, EVENTS, consensusTtlMs, _clearCache: () => { memCache = { at: 0, payload: null, ttlMs: TTL_MS }; } };
