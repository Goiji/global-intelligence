// Netlify Function: the "more US economy" cards — housing, consumer spending, business surveys and
// market inflation expectations.
//
//   GET /.netlify/functions/econ-extra
//   → { items: { homeSales, mort30, mort15, retail, ismMfg, ismSvc, be5, be10, ry10, gdp, jolts, sahm, umich, oilStocks }, errors?, ttl, fetchedAt }
//     each item: { value, date, prev?, change?, hist: [[isoDate, value], ...], source, ... }
//
// Sources (all public, no key needed; FRED_API_KEY is used first when it is set, like fred-data.js):
//   • homeSales  Existing Home Sales, SAAR (NAR) — FRED EXHOSLUSM495S. NAR only lets FRED carry about
//                a year of history, which is all the sparkline needs. Value in homes/year; the page
//                shows millions like every news headline ("4.06M").
//   • mort30/15  Freddie Mac PMMS 30-year / 15-year fixed mortgage rate, weekly (Thursday noon ET) —
//                FRED MORTGAGE30US / MORTGAGE15US. Each carries `spread10y` = rate − the 10-year
//                Treasury yield (FRED DGS10) on the same day or the last trading day before it.
//   • retail     Retail Sales, headline month-over-month % (Census, ~mid-month 8:30 ET) — computed by
//                date from the FRED level RSAFS (seasonally adjusted, NOT inflation-adjusted).
//   • ismMfg/Svc ISM Manufacturing and Services PMI (1st / 3rd business day, 10:00 ET). Not on FRED
//                (ISM pulled it in 2016), so the chain is: Investing.com's public chart data for the
//                event (sbcharts…/events_charts/us/173|176.json: full history + actual + forecast)
//                → ISM's own Report On Business page (the "PMI® registered 48.7 percent" sentence).
//   • be5/be10   5-year / 10-year breakeven inflation, daily — FRED T5YIE / T10YIE.
//   • ry10       10-year real yield (TIPS, constant maturity), daily — FRED DFII10. Also carries
//                `change1m` = latest − the close about a month earlier, which drives the card colour.
//   • gdp        Real GDP growth, % a quarter at an annual rate (BEA, ~4 weeks after the quarter) — FRED
//                A191RL1Q225SBEA. `date` is the first day of the quarter (2026-07-01 = Q3 2026).
//   • jolts      Job openings (BLS JOLTS, ~5 weeks after the month) — FRED JTSJOL, in thousands. Carries
//                `perUnemployed` = openings ÷ unemployed people (FRED UNEMPLOY) for the same month.
//   • sahm       Sahm rule recession signal, computed here from the unemployment rate (FRED UNRATE): the
//                3-month average minus the lowest 3-month average of the previous 12 months. 0.5 or more
//                has marked the start of every US recession since 1970.
//   • umich      University of Michigan consumer sentiment index (monthly) — FRED UMCSENT.
//   • oilStocks  US commercial oil inventories from the EIA Weekly Petroleum Status Report (Wednesday
//                10:30 ET, for the week that ended the Friday before) — EIA's own history pages
//                (www.eia.gov/dnav/pet/hist/LeafHandler.ashx) for WCESTUS1 (crude oil, excl. the
//                Strategic Petroleum Reserve), WGTSTUS1 (total motor gasoline) and WDISTUS1 (distillate
//                fuel oil = diesel + heating oil), in thousand barrels. FRED does not carry these series
//                (WCESTUS1 there is HTTP 400), and ir.eia.gov's CSV tables answer 403. Carries each
//                product's weekly change, the 3-product total, the 4-week total change and crude vs
//                its 5-year average for the same week (the comparison EIA itself quotes). `hist` = the
//                3 products' combined stock level (million barrels), weekly, about a year.
//
// Investing.com's chart data also gives the analyst forecast of each past release, so the page can say
// "ดีกว่า/แย่กว่าที่คาด" for retail sales, home sales and ISM without another lookup. The forecast for the
// NEXT release still comes from /consensus (the event page's history table), like the other cards.
//
// Every item is independent: one failed source drops one card, never the payload. If everything fails
// the last good payload is served marked stale.

const FRED_API = 'https://api.stlouisfed.org/fred/series/observations';
const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv';
const SBCHARTS = 'https://sbcharts.investing.com/events_charts/us/';
const ISM_ROB = 'https://www.ismworld.org/supply-management-news-and-reports/reports/ism-report-on-business/';
const ATTEMPT_TIMEOUT_MS = 6000;
const HARD_DEADLINE_MS = 8500;
const TTL_S = 30 * 60;

const { parseFredCsv, parseFredApiJson, monthBeforeIso, inRange } = require('./fred-data.js').__test;

// Investing.com event ids (the number at the end of the event page slug).
const INVESTING_IDS = { ismMfg: 173, ismSvc: 176, retail: 256, homeSales: 99, umich: 320 };
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const RANGE = {
  homeSales: [1e6, 1e7], // homes per year (SAAR)
  mortgage: [0.5, 25], // %
  retailMom: [-25, 25], // % MoM (Apr 2020 was −14.6%)
  pmi: [20, 80],
  breakeven: [-3, 8], // %
  realYield: [-4, 8], // %
  gdp: [-40, 40], // % q/q annualised (Q2 2020 was −28%)
  jolts: [1000, 20000], // thousands of openings
  unemployed: [1000, 30000], // thousands of people
  unrate: [1, 30], // %
  umich: [20, 120],
  // thousand barrels (2020–2026: crude ~410–540k, gasoline ~200–260k, distillates ~105–180k)
  crude: [200000, 800000],
  gasoline: [100000, 400000],
  distillates: [50000, 300000]
};

let memCache = { data: null, expiresAt: 0, lastGood: null };

function isoDay(d) { return d.toISOString().slice(0, 10); }
function daysAgoIso(n, from = new Date()) { return isoDay(new Date(from.getTime() - n * 86400000)); }
function monthStart(date) { return String(date).slice(0, 7) + '-01'; }

async function fetchText(url, deadline, accept = '*/*') {
  const ms = Math.min(ATTEMPT_TIMEOUT_MS, deadline - Date.now());
  if (ms <= 250) throw new Error('deadline exceeded');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard/1.0)', Accept: accept }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// FRED observations newest-first: API (only with a key) → public CSV.
async function fredObs(id, { apiKey, deadline, start }) {
  const trail = [];
  if (apiKey) {
    try {
      const url = `${FRED_API}?series_id=${id}&api_key=${encodeURIComponent(apiKey)}&file_type=json&observation_start=${start}`;
      return { obs: parseFredApiJson(await fetchText(url, deadline)), source: 'fred-api' };
    } catch (e) { trail.push(`fred-api: ${e.message}`); }
  }
  try {
    const obs = parseFredCsv(await fetchText(`${FRED_CSV}?id=${id}&cosd=${start}`, deadline));
    if (!obs.length) throw new Error('empty CSV');
    return { obs, source: 'fred-csv' };
  } catch (e) { trail.push(`fred-csv: ${e.message}`); }
  throw new Error(`${id}: ${trail.join(' | ')}`);
}

// ── pure helpers (exported for tests) ─────────────────────────────────────────────────────────
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

// Keep the last observation of each ISO week (a year of daily data → ~52 points). Input oldest-first.
function weeklyThin(obs) {
  const byWeek = new Map();
  obs.forEach((o) => {
    const d = new Date(o.date + 'T00:00:00Z');
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000);
    byWeek.set(isoDay(monday), o);
  });
  const out = [...byWeek.values()];
  const last = obs[obs.length - 1];
  if (last && out[out.length - 1] !== last) out.push(last);
  return out;
}

// Generic level series (newest-first in): latest, previous observation, one year of history.
function levelSummary(obsNewestFirst, range, { thinDaily = false, digits = 3 } = {}) {
  const obs = obsNewestFirst.filter((o) => inRange(o.value, range));
  const latest = obs[0];
  if (!latest) throw new Error('no observation inside the expected range');
  const prev = obs[1] || null;
  const yearAgo = daysAgoIso(372, new Date(latest.date + 'T00:00:00Z'));
  let window = obs.filter((o) => o.date >= yearAgo).reverse();
  if (thinDaily) window = weeklyThin(window);
  return {
    value: round(latest.value, digits),
    date: latest.date,
    prev: prev ? { value: round(prev.value, digits), date: prev.date } : null,
    change: prev ? round(latest.value - prev.value, digits) : null,
    hist: window.map((o) => [o.date, round(o.value, digits)])
  };
}

// The value of a newest-first series on `date`, or on the closest earlier date (max 7 days back).
function valueOnOrBefore(obsNewestFirst, date) {
  const floor = daysAgoIso(7, new Date(date + 'T00:00:00Z'));
  const hit = obsNewestFirst.find((o) => o.date <= date && o.date >= floor);
  return hit || null;
}

// Mortgage rate + spread over the 10-year Treasury on the survey date.
function mortgageSummary(mortObs, dgs10Obs) {
  const s = levelSummary(mortObs, RANGE.mortgage, { digits: 2 });
  if (dgs10Obs && dgs10Obs.length) {
    const t = valueOnOrBefore(dgs10Obs, s.date);
    if (t && inRange(t.value, [0, 20])) {
      s.us10y = { value: t.value, date: t.date };
      s.spread10y = round(s.value - t.value, 2);
      if (s.prev) {
        const tp = valueOnOrBefore(dgs10Obs, s.prev.date);
        if (tp && inRange(tp.value, [0, 20])) s.prevSpread10y = round(s.prev.value - tp.value, 2);
      }
    }
  }
  return s;
}

// Retail sales MoM % from the RSAFS level, matched by date (a missing month can't fake a swing).
function retailFromLevels(obsNewestFirst) {
  const levels = obsNewestFirst.filter((o) => o.value > 1e5 && o.value < 1e7); // $ millions (~700k in 2025)
  const byDate = new Map(levels.map((o) => [o.date, o.value]));
  const moms = [];
  for (const o of levels) {
    const before = byDate.get(monthBeforeIso(o.date));
    if (!before) continue;
    const mom = ((o.value - before) / before) * 100;
    if (inRange(mom, RANGE.retailMom)) moms.push({ date: o.date, value: mom });
  }
  if (!moms.length) throw new Error('no usable RSAFS month pair');
  const latest = moms[0];
  const prev = moms.find((m) => m.date === monthBeforeIso(latest.date)) || null;
  const yearAgoDate = `${Number(latest.date.slice(0, 4)) - 1}${latest.date.slice(4)}`;
  const ya = byDate.get(yearAgoDate);
  const out = {
    value: round(latest.value, 4),
    date: latest.date,
    prev: prev ? { value: round(prev.value, 4), date: prev.date } : null,
    hist: moms.slice(0, 12).reverse().map((m) => [m.date, round(m.value, 2)]),
    level: byDate.get(latest.date),
    method: 'RSAFS month-over-month (SA, nominal)'
  };
  if (ya) out.yoy = round(((byDate.get(latest.date) - ya) / ya) * 100, 2);
  return out;
}

// Quarterly real GDP growth (newest-first in): latest quarter, the one before, two years of history.
function gdpSummary(obsNewestFirst) {
  const obs = obsNewestFirst.filter((o) => inRange(o.value, RANGE.gdp));
  const latest = obs[0];
  if (!latest) throw new Error('no GDP quarter inside the expected range');
  const prev = obs[1] || null;
  return {
    value: round(latest.value, 2),
    date: latest.date,
    prev: prev ? { value: round(prev.value, 2), date: prev.date } : null,
    change: prev ? round(latest.value - prev.value, 2) : null,
    hist: obs.slice(0, 8).reverse().map((o) => [o.date, round(o.value, 2)])
  };
}

// Job openings + openings per unemployed person (same month only).
function joltsSummary(joltsObs, unemployObs) {
  const s = levelSummary(joltsObs, RANGE.jolts, { digits: 0 });
  const u = (unemployObs || []).find((o) => o.date === s.date && inRange(o.value, RANGE.unemployed));
  if (u) s.perUnemployed = round(s.value / u.value, 2);
  if (s.prev && unemployObs) {
    const up = unemployObs.find((o) => o.date === s.prev.date && inRange(o.value, RANGE.unemployed));
    if (up) s.prevPerUnemployed = round(s.prev.value / up.value, 2);
  }
  return s;
}

// Sahm rule from the monthly unemployment rate (newest-first in). The 3-month average uses the months
// that exist among this month and the two before (at least 2): BLS skipped a month during the
// government shutdowns, and requiring all 3 would freeze the signal for a quarter.
function sahmFromUnrate(obsNewestFirst) {
  const asc = obsNewestFirst.filter((o) => inRange(o.value, RANGE.unrate)).slice().sort((a, b) => a.date.localeCompare(b.date));
  const rate = new Map(asc.map((o) => [o.date, o.value]));
  const avg3 = [];
  for (const o of asc) {
    const m1 = monthBeforeIso(o.date), m2 = monthBeforeIso(m1);
    const vals = [o.value, rate.get(m1), rate.get(m2)].filter((v) => v !== undefined);
    if (vals.length < 2) continue;
    avg3.push({ date: o.date, value: vals.reduce((a, b) => a + b, 0) / vals.length, rate: o.value });
  }
  const byDate = new Map(avg3.map((a) => [a.date, a]));
  const sahm = [];
  for (const a of avg3) {
    const prior = [];
    let d = a.date;
    for (let k = 0; k < 12; k++) { d = monthBeforeIso(d); const p = byDate.get(d); if (p) prior.push(p.value); }
    if (prior.length < 10) continue; // a year of history (allow one or two missing months)
    const low = Math.min(...prior);
    sahm.push({ date: a.date, value: a.value - low, avg3: a.value, low12: low, rate: a.rate });
  }
  const latest = sahm[sahm.length - 1];
  if (!latest) throw new Error('not enough consecutive UNRATE months for the Sahm rule');
  const prev = sahm[sahm.length - 2] || null;
  return {
    value: round(latest.value, 2),
    date: latest.date,
    prev: prev ? { value: round(prev.value, 2), date: prev.date } : null,
    change: prev ? round(latest.value - prev.value, 2) : null,
    avg3: round(latest.avg3, 2),
    low12: round(latest.low12, 2),
    unrate: latest.rate,
    hist: sahm.slice(-13).map((x) => [x.date, round(x.value, 2)])
  };
}

// EIA weekly inventories (three FRED series, newest-first, thousand barrels) → card payload in
// MILLION barrels. Weekly changes are taken only between consecutive weeks (6–8 days apart), so a
// missing week can't show up as a two-week jump. The 5-year average uses the same week (±3 days) of
// each of the 5 previous years, like EIA's own "compared with the five-year average" line.
const OIL_PRODUCTS = ['crude', 'gasoline', 'distillates'];
function oilStocksSummary(seriesByKey) {
  const dayMs = 86400000;
  const gap = (a, b) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / dayMs);
  const clean = {};
  OIL_PRODUCTS.forEach((k) => { clean[k] = (seriesByKey[k] || []).filter((o) => inRange(o.value, RANGE[k])); });
  const crude = clean.crude;
  if (crude.length < 2) throw new Error('not enough crude weeks');
  const date = crude[0].date;
  const mb = (v) => round(v / 1000, 2);
  const weekChange = (obs, at) => {
    const i = obs.findIndex((o) => o.date === at);
    if (i < 0 || !obs[i + 1]) return null;
    const g = gap(obs[i].date, obs[i + 1].date);
    return g >= 6 && g <= 8 ? obs[i].value - obs[i + 1].value : null;
  };
  const products = {};
  OIL_PRODUCTS.forEach((k) => {
    const obs = clean[k];
    const latest = obs.find((o) => o.date === date);
    if (!latest) return;
    const ch = weekChange(obs, date);
    products[k] = { level: mb(latest.value), change: ch === null ? null : mb(ch) };
  });
  const parts = OIL_PRODUCTS.map((k) => products[k] && products[k].change);
  const total = parts.every((v) => v !== null && v !== undefined) ? round(parts.reduce((a, b) => a + b, 0), 2) : null;
  // 4-week total change = level now − level 4 weeks earlier (28 days, ±3), summed over the 3 products
  let total4w = 0;
  for (const k of OIL_PRODUCTS) {
    const obs = clean[k];
    const now = obs.find((o) => o.date === date);
    const back = obs.find((o) => { const g = gap(date, o.date); return g >= 25 && g <= 31; });
    if (!now || !back) { total4w = null; break; }
    total4w += now.value - back.value;
  }
  // crude vs the 5-year average of the same week
  const same = [];
  for (let y = 1; y <= 5; y++) {
    const target = Date.parse(date + 'T00:00:00Z') - y * 364 * dayMs;
    const hit = crude.find((o) => Math.abs(Date.parse(o.date + 'T00:00:00Z') - target) <= 3 * dayMs);
    if (hit) same.push(hit.value);
  }
  const avg5 = same.length === 5 ? same.reduce((a, b) => a + b, 0) / 5 : null;
  // total stocks of the 3 products, weekly, last ~12 months (million barrels) for the mini chart
  const hist = [];
  const yearAgo = daysAgoIso(372, new Date(date + 'T00:00:00Z'));
  const byDate = OIL_PRODUCTS.map((k) => new Map(clean[k].map((o) => [o.date, o.value])));
  for (const o of crude) {
    if (o.date < yearAgo) break;
    const lv = byDate.map((m) => m.get(o.date));
    if (lv.every((v) => v !== undefined)) hist.push([o.date, round(lv.reduce((a, b) => a + b, 0) / 1000, 1)]);
  }
  hist.reverse();
  return {
    value: total,
    date, // the Friday the survey week ended
    products,
    total4w: total4w === null ? null : mb(total4w),
    crudeAvg5: avg5 === null ? null : mb(avg5),
    crudeVsAvg5Pct: avg5 === null ? null : round(((crude[0].value - avg5) / avg5) * 100, 1),
    hist
  };
}

// Investing.com chart data → [{ release, ref, actual, forecast }] oldest-first. `release` is the
// release day (UTC date of a US-morning timestamp), `ref` the month the number is about (the month
// before the release month — true for retail sales, existing home sales and both ISM surveys).
function parseSbcharts(text) {
  const j = typeof text === 'string' ? JSON.parse(text) : text;
  const byRelease = new Map();
  const put = (ts, actual, forecast) => {
    if (!isFinite(ts)) return;
    const release = isoDay(new Date(ts));
    const cur = byRelease.get(release) || { release, ref: monthBeforeIso(monthStart(release)), actual: null, forecast: null };
    if (isFinite(actual) && actual !== null) cur.actual = Number(actual);
    if (isFinite(forecast) && forecast !== null) cur.forecast = Number(forecast);
    byRelease.set(release, cur);
  };
  for (const row of j.data || []) {
    if (Array.isArray(row)) put(Number(row[0]), row[1] === null ? null : Number(row[1]), null);
  }
  for (const a of j.attr || []) {
    if (!a) continue;
    const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
    put(Number(a.timestamp), num(a.actual), num(a.forecast));
  }
  const out = [...byRelease.values()].sort((a, b) => a.release.localeCompare(b.release));
  if (!out.some((r) => r.actual !== null)) throw new Error('no actual values in chart data');
  return out;
}

// The latest 12 printed months from the chart data, plus the latest release's forecast.
function summaryFromReleases(rows, range, digits = 1) {
  const printed = rows.filter((r) => r.actual !== null && inRange(r.actual, range));
  const latest = printed[printed.length - 1];
  if (!latest) throw new Error('no printed value inside the expected range');
  const prev = printed[printed.length - 2] || null;
  return {
    value: round(latest.actual, digits + 2),
    date: latest.ref,
    releaseDate: latest.release,
    prev: prev ? { value: prev.actual, date: prev.ref } : null,
    change: prev ? round(latest.actual - prev.actual, digits + 1) : null,
    forecast: latest.forecast !== null && inRange(latest.forecast, range) ? latest.forecast : null,
    hist: printed.slice(-12).map((r) => [r.ref, r.actual])
  };
}

// The release row (from Investing.com chart data) that published reference month `ref`.
function releaseFor(rows, ref) {
  return (rows || []).find((r) => r.ref === ref) || null;
}

// ISM Report On Business page → { value, ref } — the "PMI® registered 48.7 percent" sentence.
function parseIsmPage(html, kind) {
  const text = String(html || '').replace(/<[^>]+>/g, ' ').replace(/&reg;|®/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const name = kind === 'svc' ? 'Services PMI' : 'Manufacturing PMI';
  const rx = new RegExp(name + '\\s*(?:at|registered|was|came in at|stood at)\\s*(\\d{2}(?:\\.\\d)?)\\s*(?:percent|%)', 'i');
  const m = rx.exec(text);
  if (!m) return null;
  const value = parseFloat(m[1]);
  return inRange(value, RANGE.pmi) ? value : null;
}

async function ismFromIsmWorld(kind, deadline, now = new Date()) {
  // The report for month M comes out early in M+1, so try last month first, then the one before.
  const trail = [];
  for (let back = 1; back <= 2; back++) {
    const ref = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    const month = MONTHS[ref.getUTCMonth()];
    const paths = kind === 'svc' ? [`services/${month}/`] : [`pmi/${month}/`, `manufacturing/${month}/`];
    for (const p of paths) {
      try {
        const v = parseIsmPage(await fetchText(ISM_ROB + p, deadline, 'text/html'), kind);
        if (v !== null) return { value: v, date: isoDay(ref), hist: [], source: 'ismworld' };
        trail.push(`${p}: no PMI sentence`);
      } catch (e) { trail.push(`${p}: ${e.message}`); }
    }
  }
  throw new Error(trail.join(' | '));
}

async function chartRows(key, deadline) {
  return parseSbcharts(await fetchText(`${SBCHARTS}${INVESTING_IDS[key]}.json`, deadline, 'application/json'));
}

// ── items ─────────────────────────────────────────────────────────────────────────────────────
async function loadIsm(key, deadline) {
  const kind = key === 'ismSvc' ? 'svc' : 'mfg';
  try {
    const rows = await chartRows(key, deadline);
    return { ...summaryFromReleases(rows, RANGE.pmi, 1), source: 'investing.com' };
  } catch (e) {
    try {
      return await ismFromIsmWorld(kind, deadline);
    } catch (e2) {
      throw new Error(`investing: ${e.message} | ismworld: ${e2.message}`);
    }
  }
}

// Monthly FRED series + Investing.com chart data: FRED is the history; a newer Investing.com print
// (FRED can lag a release by hours) is appended, and the analyst forecast is attached by month.
function mergeMonthly(fred, rows, range, scale = 1) {
  const out = { ...fred };
  if (!rows) return out;
  const printed = rows.filter((r) => r.actual !== null && inRange(r.actual * scale, range));
  const newest = printed[printed.length - 1];
  if (newest && newest.ref > out.date) {
    out.prev = { value: out.value, date: out.date };
    out.value = round(newest.actual * scale, 4);
    out.date = newest.ref;
    out.hist = out.hist.concat([[newest.ref, round(newest.actual * scale, 4)]]).slice(-13);
    out.source = 'investing.com';
    out.fresherThanFred = true;
  }
  const rel = releaseFor(rows, out.date);
  if (rel) {
    out.releaseDate = rel.release;
    if (rel.forecast !== null && inRange(rel.forecast * scale, range)) out.forecast = round(rel.forecast * scale, 4);
    if (rel.actual !== null) out.firstPrint = round(rel.actual * scale, 4);
  }
  return out;
}

async function loadHomeSales(apiKey, deadline) {
  const [fred, chart] = await Promise.allSettled([
    fredObs('EXHOSLUSM495S', { apiKey, deadline, start: daysAgoIso(450) }),
    chartRows('homeSales', deadline)
  ]);
  const rows = chart.status === 'fulfilled' ? chart.value : null;
  if (fred.status === 'fulfilled') {
    const s = levelSummary(fred.value.obs, RANGE.homeSales, { digits: 0 });
    s.source = fred.value.source;
    // Investing.com prints millions ("4.06M"); FRED has homes.
    return mergeMonthly(s, rows, RANGE.homeSales, 1e6);
  }
  if (!rows) throw new Error(`fred: ${fred.reason.message} | investing: ${chart.reason.message}`);
  const s = summaryFromReleases(rows.map((r) => ({ ...r, actual: r.actual === null ? null : round(r.actual * 1e6, 0), forecast: r.forecast === null ? null : round(r.forecast * 1e6, 0) })), RANGE.homeSales, 0);
  return { ...s, source: 'investing.com' };
}

async function loadRetail(apiKey, deadline) {
  const [fred, chart] = await Promise.allSettled([
    fredObs('RSAFS', { apiKey, deadline, start: daysAgoIso(30 * 26) }),
    chartRows('retail', deadline)
  ]);
  const rows = chart.status === 'fulfilled' ? chart.value : null;
  if (fred.status === 'fulfilled') {
    const s = retailFromLevels(fred.value.obs);
    s.source = fred.value.source;
    const merged = mergeMonthly(s, rows, RANGE.retailMom);
    // The news headline is the FIRST print; FRED's latest month is that same print, earlier months
    // are revised. Show the headline number when Investing.com has it for the same month.
    if (isFinite(merged.firstPrint) && merged.firstPrint !== null && Math.abs(merged.firstPrint - merged.value) <= 0.15) merged.value = merged.firstPrint;
    if (merged.fresherThanFred) delete merged.yoy;
    return merged;
  }
  if (!rows) throw new Error(`fred: ${fred.reason.message} | investing: ${chart.reason.message}`);
  return { ...summaryFromReleases(rows, RANGE.retailMom, 1), source: 'investing.com' };
}

async function loadMortgages(apiKey, deadline) {
  const start = daysAgoIso(380);
  const [m30, m15, t10] = await Promise.allSettled([
    fredObs('MORTGAGE30US', { apiKey, deadline, start }),
    fredObs('MORTGAGE15US', { apiKey, deadline, start }),
    fredObs('DGS10', { apiKey, deadline, start })
  ]);
  const ten = t10.status === 'fulfilled' ? t10.value.obs : null;
  const out = {};
  if (m30.status === 'fulfilled') out.mort30 = { ...mortgageSummary(m30.value.obs, ten), source: m30.value.source };
  else out.mort30Error = m30.reason.message;
  if (m15.status === 'fulfilled') out.mort15 = { ...mortgageSummary(m15.value.obs, ten), source: m15.value.source };
  else out.mort15Error = m15.reason.message;
  return out;
}

async function loadBreakeven(id, apiKey, deadline) {
  const { obs, source } = await fredObs(id, { apiKey, deadline, start: daysAgoIso(380) });
  return { ...levelSummary(obs, RANGE.breakeven, { thinDaily: true, digits: 2 }), source };
}

// 10-year real yield: level series + the move over about one month (the direction matters most).
function realYieldSummary(obsNewestFirst) {
  const s = levelSummary(obsNewestFirst, RANGE.realYield, { thinDaily: true, digits: 2 });
  const obs = obsNewestFirst.filter((o) => inRange(o.value, RANGE.realYield));
  const ago = valueOnOrBefore(obs, daysAgoIso(30, new Date(s.date + 'T00:00:00Z')));
  s.change1m = ago ? round(s.value - ago.value, 2) : null;
  s.change1mFrom = ago ? ago.date : null;
  return s;
}

async function loadRealYield(apiKey, deadline) {
  const { obs, source } = await fredObs('DFII10', { apiKey, deadline, start: daysAgoIso(380) });
  return { ...realYieldSummary(obs), source };
}

async function loadGdp(apiKey, deadline) {
  const { obs, source } = await fredObs('A191RL1Q225SBEA', { apiKey, deadline, start: daysAgoIso(365 * 3) });
  return { ...gdpSummary(obs), source };
}

async function loadJolts(apiKey, deadline) {
  const start = daysAgoIso(30 * 15);
  const [j, u] = await Promise.allSettled([
    fredObs('JTSJOL', { apiKey, deadline, start }),
    fredObs('UNEMPLOY', { apiKey, deadline, start })
  ]);
  if (j.status !== 'fulfilled') throw j.reason;
  return { ...joltsSummary(j.value.obs, u.status === 'fulfilled' ? u.value.obs : null), source: j.value.source };
}

async function loadSahm(apiKey, deadline) {
  const { obs, source } = await fredObs('UNRATE', { apiKey, deadline, start: daysAgoIso(31 * 32) });
  return { ...sahmFromUnrate(obs), source };
}

// UMich publishes a preliminary reading early in the month it measures and a final one later that
// month, both under Investing.com event 320 — so, unlike the other monthly events, a release's
// reference month is its own month. One row per month: the newest release (final once it is out).
function umichRows(rows) {
  const byRef = new Map();
  for (const r of rows || []) {
    const ref = monthStart(r.release);
    const cur = byRef.get(ref);
    const row = { ...r, ref, prelim: Number(r.release.slice(8, 10)) <= 15 };
    if (!cur || r.actual !== null || cur.actual === null) byRef.set(ref, row);
  }
  return [...byRef.values()].sort((a, b) => a.ref.localeCompare(b.ref));
}

// FRED's UMCSENT only gets each month's FINAL reading, and weeks after it is published, so the
// Investing.com print is appended when it is newer (the 18 Dec 2026 final 56.4 was still missing on
// FRED on 23 Dec while the card showed November).
async function loadUmich(apiKey, deadline) {
  const [fred, chart] = await Promise.allSettled([
    fredObs('UMCSENT', { apiKey, deadline, start: daysAgoIso(400) }),
    chartRows('umich', deadline)
  ]);
  const rows = chart.status === 'fulfilled' ? umichRows(chart.value) : null;
  let out;
  if (fred.status === 'fulfilled') {
    out = mergeMonthly({ ...levelSummary(fred.value.obs, RANGE.umich, { digits: 1 }), source: fred.value.source }, rows, RANGE.umich);
  } else {
    if (!rows) throw new Error(`fred: ${fred.reason.message} | investing: ${chart.reason.message}`);
    out = { ...summaryFromReleases(rows, RANGE.umich, 1), source: 'investing.com' };
  }
  const rel = releaseFor(rows, out.date);
  if (out.source === 'investing.com' && rel && rel.prelim) out.prelim = true;
  return out;
}

const EIA_LEAF = 'https://www.eia.gov/dnav/pet/hist/LeafHandler.ashx?n=PET&f=W&s=';
const EIA_IDS = { crude: 'WCESTUS1', gasoline: 'WGTSTUS1', distillates: 'WDISTUS1' };
// EIA weekly history page → [{ date, value }] newest first. Each table row starts with a
// "2026-Dec" cell, then pairs of "12/04" + "424,555" cells (the week-ending Friday and the stock).
function parseEiaWeekly(html) {
  const out = [];
  const rx = /<td class=['"]?(B6|B5|B3)['"]?[^>]*>([^<]*)<\/td>/gi;
  let year = null, month = null, md = null, m;
  while ((m = rx.exec(String(html || '')))) {
    const text = m[2].replace(/&nbsp;/g, ' ').trim();
    if (m[1].toUpperCase() === 'B6') {
      const ym = /^(\d{4})-([A-Za-z]{3})/.exec(text);
      year = ym ? Number(ym[1]) : null;
      month = ym ? MONTHS.findIndex((x) => x.startsWith(ym[2].toLowerCase())) + 1 : null;
      md = null;
    } else if (m[1].toUpperCase() === 'B5') {
      const d = /^(\d{2})\/(\d{2})$/.exec(text);
      md = d && year ? [Number(d[1]), Number(d[2])] : null;
    } else if (md) {
      const v = parseFloat(text.replace(/,/g, ''));
      // a row is labelled by its first week's month; a January week inside a December row is next year
      const y = month === 12 && md[0] === 1 ? year + 1 : year;
      if (isFinite(v)) out.push({ date: `${y}-${String(md[0]).padStart(2, '0')}-${String(md[1]).padStart(2, '0')}`, value: v });
      md = null;
    }
  }
  out.sort((a, b) => b.date.localeCompare(a.date));
  if (!out.length) throw new Error('no weekly rows in the EIA page');
  return out;
}

// EIA's 6-week summary table (one small page with every product): { WCESTUS1: [{date, value}], … }
// newest first. Used to fill a product whose long history page failed or lags behind.
const EIA_SUMMARY = 'https://www.eia.gov/dnav/pet/pet_stoc_wstk_dcu_nus_w.htm';
function parseEiaSummary(html, ids) {
  const text = String(html || '');
  const dates = [...text.matchAll(/<th class=['"]?Series5['"]?>(\d{2})\/(\d{2})\/(\d{2})<\/th>/gi)].map((m) => `20${m[3]}-${m[1]}-${m[2]}`);
  if (!dates.length) throw new Error('no week columns in the EIA summary');
  const out = {};
  for (const row of text.split(/<tr class=['"]?DataRow['"]?>/i).slice(1)) {
    const id = ids.find((x) => row.includes(`s=${x}&`));
    if (!id || out[id]) continue;
    const vals = [...row.matchAll(/<td[^>]*class=['"]?(?:DataB|Current2)['"]?[^>]*>([^<]*)<\/td>/gi)].map((m) => parseFloat(m[1].replace(/,/g, '')));
    const obs = [];
    vals.slice(-dates.length).forEach((v, i) => { if (isFinite(v)) obs.push({ date: dates[dates.length - vals.slice(-dates.length).length + i], value: v }); });
    if (obs.length) out[id] = obs.sort((x, y) => y.date.localeCompare(x.date));
  }
  return out;
}
// history page rows + any newer summary weeks, newest first, one row per date
function mergeWeekly(hist, recent) {
  const byDate = new Map((hist || []).map((o) => [o.date, o]));
  (recent || []).forEach((o) => byDate.set(o.date, o));
  return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
}

async function loadOilStocks(apiKey, deadline) {
  const leaf = (k) => fetchText(EIA_LEAF + EIA_IDS[k], deadline, 'text/html').then(parseEiaWeekly);
  const [summary, ...pages] = await Promise.allSettled([
    fetchText(EIA_SUMMARY, deadline, 'text/html').then((h) => parseEiaSummary(h, Object.values(EIA_IDS))),
    ...OIL_PRODUCTS.map(leaf)
  ]);
  const recent = summary.status === 'fulfilled' ? summary.value : {};
  const series = {};
  const trail = [];
  pages.forEach((r, i) => {
    const k = OIL_PRODUCTS[i];
    if (r.status !== 'fulfilled') trail.push(`${EIA_IDS[k]}: ${r.reason.message}`);
    const merged = mergeWeekly(r.status === 'fulfilled' ? r.value : [], recent[EIA_IDS[k]]);
    if (merged.length) series[k] = merged;
  });
  if (!series.crude) throw new Error('eia: ' + (trail.join(' | ') || 'no crude data') + (summary.status === 'rejected' ? ` | summary: ${summary.reason.message}` : ''));
  const out = { ...oilStocksSummary(series), source: 'eia' };
  if (trail.length) out.partial = trail;
  return out;
}

async function buildPayload(apiKey) {
  const deadline = Date.now() + HARD_DEADLINE_MS;
  const jobs = {
    homeSales: () => loadHomeSales(apiKey, deadline),
    mortgages: () => loadMortgages(apiKey, deadline),
    retail: () => loadRetail(apiKey, deadline),
    ismMfg: () => loadIsm('ismMfg', deadline),
    ismSvc: () => loadIsm('ismSvc', deadline),
    be5: () => loadBreakeven('T5YIE', apiKey, deadline),
    be10: () => loadBreakeven('T10YIE', apiKey, deadline),
    ry10: () => loadRealYield(apiKey, deadline),
    gdp: () => loadGdp(apiKey, deadline),
    jolts: () => loadJolts(apiKey, deadline),
    sahm: () => loadSahm(apiKey, deadline),
    umich: () => loadUmich(apiKey, deadline),
    oilStocks: () => loadOilStocks(apiKey, deadline)
  };
  const keys = Object.keys(jobs);
  const settled = await Promise.allSettled(keys.map((k) => jobs[k]()));
  const items = {};
  const errors = {};
  settled.forEach((r, i) => {
    const k = keys[i];
    if (r.status !== 'fulfilled') { errors[k === 'mortgages' ? 'mort30' : k] = (r.reason && r.reason.message) || String(r.reason); return; }
    if (k === 'mortgages') {
      if (r.value.mort30) items.mort30 = r.value.mort30; else errors.mort30 = r.value.mort30Error;
      if (r.value.mort15) items.mort15 = r.value.mort15; else errors.mort15 = r.value.mort15Error;
    } else items[k] = r.value;
  });
  return { items, errors };
}

const KV_KEY = 'econ-extra:lastGood';
const { partialTtl, kvGetGood, kvPutGood, fillFromGood } = require('../lib/last-good.js');

exports.handler = async function (event) {
  const now = Date.now();
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=${TTL_S}, s-maxage=${TTL_S}, stale-while-revalidate=3600`
  };
  if (memCache.data && now < memCache.expiresAt) {
    const remaining = Math.max(30, Math.round((memCache.expiresAt - now) / 1000));
    return { statusCode: 200, headers: { ...headers, 'Cache-Control': `public, max-age=${remaining}, s-maxage=${remaining}, stale-while-revalidate=3600` }, body: JSON.stringify({ ...memCache.data, cached: true, ttl: remaining }) };
  }
  let good = memCache.lastGood;
  const loadGood = async () => {
    if (!good) good = await kvGetGood(event, KV_KEY, 14 * 86400000);
    return good;
  };
  try {
    const { items, errors } = await buildPayload((process.env.FRED_API_KEY || '').trim());
    // A source that hiccups (FRED often does for one request) must not blank a card for everyone:
    // fill each missing card from the last good copy, and only cache this answer briefly.
    const missing = Object.keys(errors);
    const staleItems = [];
    if (missing.length && await loadGood()) staleItems.push(...fillFromGood(items, good.items, errors));
    if (!Object.keys(items).length) throw new Error(`every source failed: ${JSON.stringify(errors)}`);
    const partial = missing.length > 0;
    const ttl = partialTtl(TTL_S, missing.length, Object.keys(errors).length);
    const data = { items, fetchedAt: new Date().toISOString(), ttl };
    if (Object.keys(errors).length) data.errors = errors;
    if (staleItems.length) data.staleItems = staleItems;
    // lastGood keeps the newest copy of every card that has ever loaded
    const merged = { ...data, items: { ...((good && good.items) || {}), ...items } };
    delete merged.errors; delete merged.staleItems;
    memCache = { data, expiresAt: Date.now() + ttl * 1000, lastGood: merged };
    await kvPutGood(event, KV_KEY, merged);
    const h = partial ? { ...headers, 'Cache-Control': `public, max-age=${ttl}, s-maxage=${ttl}` } : headers;
    return { statusCode: 200, headers: h, body: JSON.stringify(data) };
  } catch (e) {
    if (await loadGood()) {
      return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true, staleReason: e.message, ttl: 300 }) };
    }
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = {
  weeklyThin,
  levelSummary,
  valueOnOrBefore,
  mortgageSummary,
  realYieldSummary,
  retailFromLevels,
  gdpSummary,
  joltsSummary,
  sahmFromUnrate,
  oilStocksSummary,
  parseEiaWeekly,
  parseEiaSummary,
  mergeWeekly,
  parseSbcharts,
  summaryFromReleases,
  releaseFor,
  mergeMonthly,
  umichRows,
  parseIsmPage,
  RANGE,
  INVESTING_IDS,
  _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; }
};
