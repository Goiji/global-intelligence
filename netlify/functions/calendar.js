// Netlify Function: upcoming US economic releases for the dashboard's calendar card.
//
//   GET /.netlify/functions/calendar
//   → { events: [{ key, label, date: 'YYYY-MM-DD', at: ISO-UTC|null, source }], sources: [...] }
//
// Sources, merged and de-duplicated by (key, date):
//   1. BLS release calendar (public iCalendar feed) — CPI, Employment Situation, PPI, JOLTS.
//      Carries exact 8:30 / 10:00 ET times.
//   2. FRED release dates API — only when FRED_API_KEY is set. Adds the BEA releases
//      (PCE / personal income, GDP) that BLS doesn't publish, and backs up CPI / jobs.
//   3. FOMC statement dates (2:00 pm ET) — the same list fred-data.js keeps.
//   4. Weekly initial jobless claims (DOL, Thursday 8:30 ET; Wednesday in holiday weeks) — computed
//      from the fixed weekly schedule, so it needs no upstream. Only the next two are listed so the
//      weekly entries don't crowd the monthly releases out of the card.
//   5. ISM Manufacturing / Services PMI (10:00 ET on the 1st / 3rd US business day of the month) —
//      computed from that fixed rule (ISM is a private survey with no feed of its own). The page also
//      cross-checks the date against Investing.com's next-release row.
//   6. EIA weekly oil inventories (Weekly Petroleum Status Report, Wednesday 10:30 ET; Thursday 11:00 ET
//      when a federal holiday falls on the Monday–Wednesday of that week) — computed from that rule,
//      next two only, like jobless claims.
//   7. US Treasury coupon auctions (2/3/5/7/10/20/30-year notes and bonds, results at 1:00 pm ET) —
//      TreasuryDirect's announced-auctions list, or the GitHub Actions copy of it (treasury-auctions.js). Next two only.
// If 1 and 2 both fail the card still shows FOMC, so it never comes back empty.
//
// `big` (for the BTC tab's option expiry rows): CPI and FOMC dates up to BIG_DAYS ahead, so a tag can say
// which big releases fall before each expiry. A month whose CPI date no source has yet (BLS posts next
// year's schedule late) gets an estimated entry on the 15th, marked `estimated` — CPI comes out mid-month.

const { __test: fred } = require('./fred-data.js');
const { __test: ta } = require('./treasury-auctions.js');

const BLS_ICS = 'https://www.bls.gov/schedule/news_release/bls.ics';
// The iCal feed stops at the end of the current year, so next year's dates (e.g. January CPI, seen
// missing on 2026-12-28) come from each release's own schedule page, which lists ~14 months ahead.
const BLS_PAGES = { cpi: 'https://www.bls.gov/schedule/news_release/cpi.htm', jobs: 'https://www.bls.gov/schedule/news_release/empsit.htm',
  ppi: 'https://www.bls.gov/schedule/news_release/ppi.htm', jolts: 'https://www.bls.gov/schedule/news_release/jolts.htm' };
const FRED_DATES = 'https://api.stlouisfed.org/fred/release/dates';
const TIMEOUT_MS = 6000;
const TTL_S = 6 * 60 * 60;
const HORIZON_DAYS = 75;
const BIG_DAYS = 200;

// BLS release title → our key. Matched case-insensitively against the event SUMMARY.
const BLS_MATCH = [
  [/consumer price index/i, 'cpi'],
  [/employment situation/i, 'jobs'],
  [/producer price index/i, 'ppi'],
  [/job openings and labor turnover/i, 'jolts']
];
// FRED release ids → our key (10 CPI · 50 Employment Situation · 53 GDP · 54 Personal Income & Outlays/PCE)
// 9 = Advance Monthly Sales for Retail and Food Services (Census)
const FRED_RELEASES = { 10: 'cpi', 50: 'jobs', 53: 'gdp', 54: 'pce', 9: 'retail' };
// Usual release time (ET) when a source gives only a date.
const DEFAULT_ET = { cpi: '08:30', jobs: '08:30', ppi: '08:30', jolts: '10:00', gdp: '08:30', pce: '08:30', fomc: '14:00', claims: '08:30', retail: '08:30', ismMfg: '10:00', ismSvc: '10:00', oil: '10:30' };

let memCache = { data: null, expiresAt: 0, lastGood: null };

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      // BLS rejects requests without a descriptive User-Agent.
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard; +https://globalintelligence.pages.dev)', Accept: 'text/calendar, application/json, */*' }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// Offset (minutes) of America/New_York from UTC at a given instant (handles DST).
function nyOffsetMinutes(utcMs) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date(utcMs));
  const get = (t) => parseInt(parts.find((p) => p.type === t).value, 10);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'));
  return Math.round((asUtc - utcMs) / 60000);
}
// Eastern wall-clock time → ISO UTC.
function etToUtcIso(date, hhmm) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (hhmm || '08:30').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = nyOffsetMinutes(guess);
  return new Date(guess - off * 60000).toISOString();
}

// Minimal iCalendar reader: unfolds continuation lines, returns [{summary, dtstart, tzid}].
function parseIcs(text) {
  const lines = String(text).replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; }
    else if (cur) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const head = line.slice(0, i), value = line.slice(i + 1);
      const name = head.split(';')[0].toUpperCase();
      if (name === 'SUMMARY') cur.summary = value.replace(/\\,/g, ',').replace(/\\n/g, ' ').trim();
      if (name === 'DTSTART') {
        cur.dtstart = value.trim();
        const tz = /TZID=([^;:]+)/i.exec(head);
        cur.tzid = tz ? tz[1] : null;
      }
    }
  }
  return events;
}

// One iCalendar DTSTART → { date (ET calendar day), at (ISO UTC) }.
function icsStart(dtstart) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(dtstart || '');
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return { date, at: null };
  if (m[7]) {
    const at = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])).toISOString();
    // the ET calendar day can differ from the UTC one for late-evening times
    const etDay = new Date(Date.parse(at) + nyOffsetMinutes(Date.parse(at)) * 60000).toISOString().slice(0, 10);
    return { date: etDay, at };
  }
  // floating or TZID time — BLS publishes Eastern
  return { date, at: etToUtcIso(date, `${m[4]}:${m[5]}`) };
}

function blsEvents(text) {
  const out = [];
  parseIcs(text).forEach((ev) => {
    const hit = BLS_MATCH.find(([re]) => re.test(ev.summary || ''));
    if (!hit) return;
    const s = icsStart(ev.dtstart);
    if (!s) return;
    out.push({ key: hit[1], date: s.date, at: s.at || etToUtcIso(s.date, DEFAULT_ET[hit[1]]), title: ev.summary, source: 'bls' });
  });
  return out;
}

// BLS release schedule page (table: reference month | "Jan. 13, 2027" | "08:30 AM") → events for `key`
const MON3 = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function blsPageEvents(html, key) {
  const text = String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const re = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*([AP])\.?M/gi;
  const out = [];
  let m;
  while ((m = re.exec(text))) {
    const mo = MON3[m[1].slice(0, 3).toLowerCase()], d = +m[2], y = +m[3];
    let h = +m[4] % 12; if (/p/i.test(m[6])) h += 12;
    if (!mo || d < 1 || d > 31 || y < 2000) continue;
    const date = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    out.push({ key, date, at: etToUtcIso(date, `${String(h).padStart(2, '0')}:${m[5]}`), source: 'bls' });
  }
  return out;
}

function fredEvents(json, key) {
  const j = typeof json === 'string' ? JSON.parse(json) : json;
  if (j.error_message) throw new Error(j.error_message);
  return (j.release_dates || [])
    .map((r) => r.date)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .map((date) => ({ key, date, at: etToUtcIso(date, DEFAULT_ET[key]), source: 'fred' }));
}

function fomcEvents() {
  return (fred.FOMC_STATEMENT_DATES || []).map((date) => ({ key: 'fomc', date, at: etToUtcIso(date, DEFAULT_ET.fomc), source: 'fomc' }));
}

function claimsEvents(now = new Date()) {
  return fred.upcomingClaimsDates(2, now).map((date) => ({ key: 'claims', date, at: etToUtcIso(date, DEFAULT_ET.claims), source: 'dol-schedule' }));
}

// US federal holidays (observed) — used to move the EIA weekly oil report from Wednesday to Thursday.
function nthWeekday(y, m, dow, n) { // n-th `dow` (0=Sun) of month m; n = -1 → the last one
  if (n > 0) { let d = 1; while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== dow) d++; return d + (n - 1) * 7; }
  let d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== dow) d--;
  return d;
}
function isFederalHoliday(y, m, d) {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  const observed = (fm, fd) => {
    // a fixed-date holiday on Saturday is observed the Friday before, on Sunday the Monday after
    const t = new Date(Date.UTC(y, fm - 1, fd));
    const shift = t.getUTCDay() === 6 ? -1 : t.getUTCDay() === 0 ? 1 : 0;
    const o = new Date(t.getTime() + shift * 86400000);
    return o.getUTCMonth() + 1 === m && o.getUTCDate() === d;
  };
  if (observed(1, 1) || observed(6, 19) || observed(7, 4) || observed(11, 11) || observed(12, 25)) return true;
  if (m === 12 && d === 31 && dow === 5) return true; // next year's Jan 1 on a Saturday
  const mon = (mm, n) => m === mm && dow === 1 && d === nthWeekday(y, mm, 1, n);
  return mon(1, 3) || mon(2, 3) || mon(5, -1) || mon(9, 1) || mon(10, 2) || (m === 11 && dow === 4 && d === nthWeekday(y, 11, 4, 4));
}
// Release dates of the next `n` EIA Weekly Petroleum Status Reports from `now`.
function oilEvents(now = new Date(), n = 2) {
  const out = [];
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const monday = base - ((now.getUTCDay() + 6) % 7) * 86400000;
  for (let w = 0; out.length < n && w < n + 2; w++) {
    const mon = monday + w * 7 * 86400000;
    const day = (k) => new Date(mon + k * 86400000);
    const late = [0, 1, 2].some((k) => { const t = day(k); return isFederalHoliday(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); });
    const date = isoDate(day(late ? 3 : 2));
    const at = etToUtcIso(date, late ? '11:00' : DEFAULT_ET.oil);
    if (Date.parse(at) > now.getTime() - 2 * 3600e3) out.push({ key: 'oil', date, at, source: 'eia-schedule' });
  }
  return out;
}
function isoDate(d) { return d.toISOString().slice(0, 10); }

// US federal holidays that can fall in the first days of a month (when ISM publishes): New Year's
// Day and Independence Day (each observed on the Friday/Monday when it lands on a weekend) and Labor Day.
function isEarlyMonthHoliday(y, m, d) {
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const fixed = (fm, fd) => {
    const fdow = new Date(Date.UTC(y, fm - 1, fd)).getUTCDay();
    const observed = fdow === 6 ? fd - 1 : fdow === 0 ? fd + 1 : fd;
    return m === fm && d === observed;
  };
  if (fixed(1, 1) || fixed(7, 4)) return true;
  if (m === 9 && dow === 1 && d <= 7) return true; // Labor Day, first Monday of September
  return false;
}
// The n-th US business day (Mon–Fri, not a holiday above) of month m (1-12) of year y → 'YYYY-MM-DD'.
function nthBusinessDay(y, m, n) {
  let count = 0;
  for (let d = 1; d <= 15; d++) {
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (dow === 0 || dow === 6 || isEarlyMonthHoliday(y, m, d)) continue;
    if (++count === n) return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
}
// ISM Manufacturing (1st business day) and Services (3rd business day) for this month and the next two.
function ismEvents(now = new Date()) {
  const out = [];
  for (let k = 0; k < 3; k++) {
    const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1));
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
    [['ismMfg', 1], ['ismSvc', 3]].forEach(([key, n]) => {
      const date = nthBusinessDay(y, m, n);
      if (date) out.push({ key, date, at: etToUtcIso(date, DEFAULT_ET[key]), source: 'ism-schedule' });
    });
  }
  return out;
}

// Jobs report (Employment Situation) when BLS / FRED have no date yet for a month (BLS posts next
// year's schedule late, so January often has none in December). BLS almost always releases on the
// first Friday of the month at 8:30 ET; New Year's Day moves it a week later, and an observed
// July 4th on that Friday moves it to the Thursday before. Marked estimated.
function jobsRuleEvents(known, now = new Date()) {
  const months = new Set((known || []).filter((e) => e && e.key === 'jobs').map((e) => String(e.date).slice(0, 7)));
  const out = [];
  for (let k = 0; k < 3; k++) {
    const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1));
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1;
    const ym = `${y}-${String(m).padStart(2, '0')}`;
    if (months.has(ym)) continue;
    let d = 1;
    while (new Date(Date.UTC(y, m - 1, d)).getUTCDay() !== 5) d++;
    if (isEarlyMonthHoliday(y, m, d)) d = m === 1 ? d + 7 : d - 1;
    const date = `${ym}-${String(d).padStart(2, '0')}`;
    out.push({ key: 'jobs', date, at: etToUtcIso(date, DEFAULT_ET.jobs), source: 'bls-rule', estimated: true });
  }
  return out;
}

// TreasuryDirect upcoming list → the next two coupon auctions ({ key: 'auction', years, title })
function auctionEvents(json, now = new Date()) {
  const rows = typeof json === 'string' ? JSON.parse(json) : json;
  return ta.parseUpcoming(rows, now.toISOString().slice(0, 10)).slice(0, 2)
    .map((u) => ({ key: 'auction', date: u.date, at: u.at, years: u.years, reopening: u.reopening, title: u.years + '-Year ' + u.type + ' auction', source: 'treasurydirect' }));
}

// Keep upcoming events within the horizon, one per (key, date), soonest first.
function mergeEvents(lists, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const until = new Date(now.getTime() + HORIZON_DAYS * 86400000).toISOString().slice(0, 10);
  const seen = new Map();
  lists.flat().forEach((e) => {
    if (!e || e.date < today || e.date > until) return;
    const id = e.key + '|' + e.date + (e.years ? '|' + e.years : '');
    if (!seen.has(id) || (seen.get(id).source !== 'bls' && e.source === 'bls')) seen.set(id, e);
  });
  return [...seen.values()].sort((a, b) => (a.at || a.date).localeCompare(b.at || b.date));
}

// CPI + FOMC within BIG_DAYS, soonest first; months with no CPI date yet get an estimated one (the 15th).
function bigEvents(lists, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const until = new Date(now.getTime() + BIG_DAYS * 86400000).toISOString().slice(0, 10);
  const seen = new Map();
  lists.flat().forEach((e) => {
    if (!e || (e.key !== 'cpi' && e.key !== 'fomc') || e.date < today || e.date > until) return;
    const id = e.key + '|' + e.date;
    if (!seen.has(id)) seen.set(id, { key: e.key, date: e.date, at: e.at || etToUtcIso(e.date, DEFAULT_ET[e.key]) });
  });
  const cpiMonths = new Set([...seen.values()].filter((e) => e.key === 'cpi').map((e) => e.date.slice(0, 7)));
  for (let k = 0; k < 8; k++) {
    const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, 1));
    const ym = t.toISOString().slice(0, 7), date = ym + '-15';
    if (cpiMonths.has(ym) || date < today || date > until) continue;
    seen.set('cpi|' + date, { key: 'cpi', date, at: null, estimated: true });
  }
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function buildPayload(apiKey) {
  const lists = [fomcEvents(), claimsEvents(), ismEvents(), oilEvents()], sources = ['fomc', 'dol-schedule', 'ism-schedule', 'eia-schedule'], errors = {};
  const [bls, td] = await Promise.allSettled([fetchText(BLS_ICS), ta.upcomingRows()]);
  if (bls.status === 'fulfilled') { try { lists.push(blsEvents(bls.value)); sources.push('bls'); } catch (e) { errors.bls = e.message; } }
  else errors.bls = bls.reason && bls.reason.message;
  await Promise.all(Object.entries(BLS_PAGES).map(async ([key, url]) => {
    try {
      const ev = blsPageEvents(await fetchText(url), key);
      if (!ev.length) throw new Error('no dates found');
      lists.push(ev); if (!sources.includes('bls-page')) sources.push('bls-page');
    } catch (e) { errors['bls-' + key] = e.message; }
  }));
  if (td.status === 'fulfilled') { try { lists.push(auctionEvents(td.value)); sources.push('treasurydirect'); } catch (e) { errors.treasurydirect = e.message; } }
  else errors.treasurydirect = td.reason && td.reason.message;
  if (apiKey) {
    const today = new Date().toISOString().slice(0, 10);
    await Promise.all(Object.entries(FRED_RELEASES).map(async ([id, key]) => {
      try {
        const url = `${FRED_DATES}?release_id=${id}&api_key=${encodeURIComponent(apiKey)}&file_type=json`
          + `&realtime_start=${today}&include_release_dates_with_no_data=true&sort_order=asc&limit=20`;
        lists.push(fredEvents(await fetchText(url), key));
        if (!sources.includes('fred')) sources.push('fred');
      } catch (e) { errors['fred-' + key] = e.message; }
    }));
  }
  lists.push(jobsRuleEvents(lists.flat()));
  const out = { events: mergeEvents(lists), big: bigEvents(lists), sources, asOf: new Date().toISOString() };
  if (Object.keys(errors).length) out.errors = errors;
  return out;
}

exports.handler = async function () {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=${TTL_S}, s-maxage=${TTL_S}, stale-while-revalidate=${24 * 60 * 60}`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = await buildPayload((process.env.FRED_API_KEY || '').trim());
    // Only the computed sources (FOMC + claims schedule) means the release feeds failed — cache that
    // briefly so we retry soon.
    const fetched = data.sources.some((s) => s === 'bls' || s === 'bls-page' || s === 'fred');
    const ttl = fetched ? TTL_S : 30 * 60;
    memCache = { data, expiresAt: now + ttl * 1000, lastGood: fetched ? data : memCache.lastGood };
    if (!fetched && memCache.lastGood) {
      // the claims dates are computed, so always take today's rather than the cached copy's
      const kept = memCache.lastGood.events.filter((e) => e.key !== 'claims' && e.key !== 'ismMfg' && e.key !== 'ismSvc' && e.key !== 'oil');
      return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.lastGood, events: mergeEvents([kept, claimsEvents(), ismEvents(), oilEvents()]), big: bigEvents([memCache.lastGood.big || [], fomcEvents()]), stale: true }) };
    }
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    return { statusCode: 200, headers, body: JSON.stringify({ events: mergeEvents([fomcEvents(), claimsEvents(), ismEvents()]), big: bigEvents([fomcEvents()]), sources: ['fomc', 'dol-schedule', 'ism-schedule'], errors: { all: e.message } }) };
  }
};

module.exports.__test = { blsPageEvents, bigEvents, auctionEvents, nthBusinessDay, ismEvents, jobsRuleEvents, parseIcs, icsStart, blsEvents, fredEvents, fomcEvents, claimsEvents, oilEvents, isFederalHoliday, mergeEvents, etToUtcIso, nyOffsetMinutes };
