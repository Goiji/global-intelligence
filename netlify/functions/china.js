// Netlify Function: data for the China tab (เศรษฐกิจจีน).
//
//   GET /.netlify/functions/china
//   → { macro: { key: { value, date, releaseDate, prev, forecast, yearAgo, hist, source } },
//       markets: { key: { v, date, ch1d, ch1m, ch1y, hist } }, asOf, [missing], [staleFields] }
//
// macro — Investing.com economic-calendar chart data (sbcharts.investing.com/events_charts/us/<id>.json, the same
//         feed econ-extra.js uses for ISM): every past release with actual + forecast, so the newest number shows
//         up minutes after Beijing publishes it. `date` is the month (or quarter) the number is about:
//           • NBS PMIs come out on the last day of their own month (30 Nov → Nov), and RatingDog's sometimes does
//             too (30 Sep before the October holiday) → a release on day 25 or later counts for its own month.
//           • every other monthly release (CPI, trade, loans, house prices …) is for the month before.
//           • GDP is quarterly: the quarter before the one it is released in (19 Oct → Q3 = 2026-07-01).
//           • the 1-year Loan Prime Rate is set on the 20th: `date` = that month.
//         Release days are read in Beijing time (UTC+8).
// markets — Yahoo Finance chart API (query1, then the query2 mirror), 1 year of daily closes plus the live price.
//
// Each source failing alone is filled from the last good copy (memory, then Cloudflare KV / Netlify Blobs).

const TTL_S = 30 * 60;
const { partialTtl, kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'china:lastGood';
const SBCHARTS = 'https://sbcharts.investing.com/events_charts/us/';
const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const ATTEMPT_TIMEOUT_MS = 6000;
const BEIJING_MS = 8 * 3600000;

// key → Investing.com event id · ref rule · plausible range (anything outside is a bad print and skipped)
const MACRO = {
  pmiMfg:    { id: 594,  ref: 'auto',    range: [30, 70] },     // NBS manufacturing PMI
  pmiNonMfg: { id: 831,  ref: 'auto',    range: [30, 70] },     // NBS non-manufacturing PMI
  pmiRd:     { id: 753,  ref: 'auto',    range: [30, 70] },     // RatingDog (was Caixin) manufacturing PMI
  gdp:       { id: 461,  ref: 'quarter', range: [-20, 30] },    // GDP % YoY
  ip:        { id: 462,  ref: 'auto',    range: [-30, 40] },    // industrial production % YoY
  retail:    { id: 465,  ref: 'auto',    range: [-30, 40] },    // retail sales % YoY
  unemp:     { id: 1793, ref: 'auto',    range: [2, 12] },      // urban surveyed unemployment rate %
  exports:   { id: 595,  ref: 'auto',    range: [-60, 150] },   // exports % YoY (USD)
  imports:   { id: 867,  ref: 'auto',    range: [-60, 150] },   // imports % YoY (USD)
  trade:     { id: 466,  ref: 'auto',    range: [-200, 400] },  // trade balance, USD bn
  cpi:       { id: 459,  ref: 'auto',    range: [-5, 15] },     // CPI % YoY
  ppi:       { id: 464,  ref: 'auto',    range: [-15, 15] },    // PPI % YoY
  loans:     { id: 1060, ref: 'auto',    range: [-2000, 8000] },// new yuan loans, CNY bn (one month)
  lpr:       { id: 1967, ref: 'same',    range: [0, 10] },      // 1-year Loan Prime Rate %
  house:     { id: 752,  ref: 'auto',    range: [-30, 30] },    // new home prices % YoY (70 cities)
  fai:       { id: 460,  ref: 'auto',    range: [-40, 40] }     // fixed-asset investment, year to date % YoY
};
const MACRO_KEYS = Object.keys(MACRO);

const MARKETS = { sse: '000001.SS', hsi: '^HSI', cny: 'CNY=X', copper: 'HG=F' };
const MARKET_KEYS = Object.keys(MARKETS);

let memCache = { data: null, expiresAt: 0, lastGood: null };

async function fetchText(url, accept) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (global-intelligence dashboard)', Accept: accept || '*/*' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(timer); }
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r2 = (x) => Math.round(x * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');

// release timestamp (ms) → the month/quarter the number is about, as YYYY-MM-01
function refOf(ts, rule) {
  const d = new Date(ts + BEIJING_MS);
  let y = d.getUTCFullYear(), m = d.getUTCMonth(); // m 0-based
  if (rule === 'quarter') {
    let q = Math.floor(m / 3) - 1;
    if (q < 0) { q = 3; y -= 1; }
    return `${y}-${pad(q * 3 + 1)}-01`;
  }
  if (rule === 'same' || (rule === 'auto' && d.getUTCDate() >= 25)) return `${y}-${pad(m + 1)}-01`;
  m -= 1;
  if (m < 0) { m = 11; y -= 1; }
  return `${y}-${pad(m + 1)}-01`;
}
const releaseDay = (ts) => new Date(ts + BEIJING_MS).toISOString().slice(0, 10);

// Investing.com chart JSON → [{ release, ref, actual, forecast }] oldest first, one row per reference month
// (a later release for the same month wins).
function parseSbcharts(text, rule) {
  const j = typeof text === 'string' ? JSON.parse(text) : text;
  const byTs = new Map();
  const num = (v) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
  const put = (ts, actual, forecast) => {
    if (!isFinite(ts)) return;
    const cur = byTs.get(ts) || { ts, actual: null, forecast: null };
    if (actual !== null) cur.actual = actual;
    if (forecast !== null) cur.forecast = forecast;
    byTs.set(ts, cur);
  };
  for (const row of j.data || []) if (Array.isArray(row)) put(Number(row[0]), num(row[1]), null);
  for (const a of j.attr || []) if (a) put(Number(a.timestamp), num(a.actual), num(a.forecast));
  const byRef = new Map();
  [...byTs.values()].sort((a, b) => a.ts - b.ts).forEach((r) => {
    const ref = refOf(r.ts, rule);
    if (r.actual === null && byRef.has(ref) && byRef.get(ref).actual !== null) return; // a row still waiting for its number never hides a printed one
    byRef.set(ref, { release: releaseDay(r.ts), ref, actual: r.actual, forecast: r.forecast });
  });
  const out = [...byRef.values()].sort((a, b) => a.ref.localeCompare(b.ref));
  if (!out.some((r) => r.actual !== null)) throw new Error('no actual values in chart data');
  return out;
}

const monthsBack = (iso, n) => {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 10);
};

function summarize(key, rows) {
  const { range } = MACRO[key];
  const ok = (v) => v !== null && v >= range[0] && v <= range[1];
  const printed = rows.filter((r) => ok(r.actual));
  const latest = printed[printed.length - 1];
  if (!latest) throw new Error('no printed value inside the expected range');
  const prev = printed[printed.length - 2] || null;
  const ya = printed.find((r) => r.ref === monthsBack(latest.ref, 12)) || null;
  return {
    value: r4(latest.actual),
    date: latest.ref,
    releaseDate: latest.release,
    prev: prev ? { value: r4(prev.actual), date: prev.ref } : null,
    forecast: ok(latest.forecast) ? r4(latest.forecast) : null,
    yearAgo: ya ? { value: r4(ya.actual), date: ya.ref } : null,
    // chart: monthly = the last 12 months plus the same month a year ago (13 points, 12 when Jan+Feb come as one)
    //        quarterly = the last 8 quarters
    hist: (MACRO[key].ref === 'quarter' ? printed.slice(-8) : printed.filter((r) => r.ref >= monthsBack(latest.ref, 12))).map((r) => [r.ref, r4(r.actual)]),
    source: 'investing.com'
  };
}

async function loadMacro(key) {
  const m = MACRO[key];
  return summarize(key, parseSbcharts(await fetchText(`${SBCHARTS}${m.id}.json`, 'application/json'), m.ref));
}

// Yahoo chart JSON → [[date, close], ...] oldest first, live price as the last day (same as bank-stocks.js)
function parseYahoo(text) {
  const res = (((JSON.parse(text) || {}).chart || {}).result || [])[0];
  if (!res) throw new Error('yahoo: no result');
  const m = res.meta || {};
  const off = isFinite(m.gmtoffset) ? m.gmtoffset : 0;
  const day = (t) => new Date((t + off) * 1000).toISOString().slice(0, 10);
  const closes = ((res.indicators && res.indicators.quote && res.indicators.quote[0]) || {}).close || [];
  const byDay = new Map();
  (res.timestamp || []).forEach((t, i) => {
    const v = closes[i];
    if (v != null && isFinite(v) && v > 0) byDay.set(day(t), v);
  });
  const price = parseFloat(m.regularMarketPrice);
  if (isFinite(price) && price > 0 && isFinite(m.regularMarketTime)) {
    const d = day(m.regularMarketTime);
    const lastDay = [...byDay.keys()].sort().pop();
    if (!lastDay || d >= lastDay) byDay.set(d, price);
  }
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// close on or before `days` calendar days before the last row
function before(rows, days) {
  const last = rows[rows.length - 1];
  const cut = new Date(Date.parse(last[0] + 'T00:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  for (let i = rows.length - 2; i >= 0; i--) if (rows[i][0] <= cut) return rows[i][1];
  return null;
}
const pct = (v, old) => (old ? r2((v / old - 1) * 100) : null);

function marketSummary(rows) {
  if (rows.length < 30) throw new Error('too little history');
  const last = rows[rows.length - 1], prev = rows[rows.length - 2];
  const cut = new Date(Date.parse(last[0] + 'T00:00:00Z') - 366 * 86400000).toISOString().slice(0, 10);
  return {
    v: r4(last[1]), date: last[0],
    ch1d: pct(last[1], prev[1]), ch1m: pct(last[1], before(rows, 30)), ch1y: pct(last[1], before(rows, 365)),
    hist: rows.filter((r) => r[0] >= cut).map((r) => [r[0], r4(r[1])])
  };
}

async function loadMarket(key) {
  const url = YAHOO_CHART + encodeURIComponent(MARKETS[key]) + '?interval=1d&range=2y';
  const errors = [];
  for (const u of [url, url.replace('//query1.', '//query2.')]) {
    try { return { ...marketSummary(parseYahoo(await fetchText(u))), source: 'yahoo' }; } catch (e) { errors.push(e.message); }
  }
  throw new Error(MARKETS[key] + ': ' + errors.join(' | '));
}

async function load(event) {
  const jobs = [
    ...MACRO_KEYS.map((k) => loadMacro(k).then((v) => ['macro', k, v], (e) => ['macro', k, null, e.message])),
    ...MARKET_KEYS.map((k) => loadMarket(k).then((v) => ['markets', k, v], (e) => ['markets', k, null, e.message]))
  ];
  const data = { macro: {}, markets: {} };
  const missing = [], errors = {};
  for (const [grp, k, v, err] of await Promise.all(jobs)) {
    if (v) data[grp][k] = v;
    else { missing.push(grp + '.' + k); errors[k] = err; }
  }
  const filled = [];
  if (missing.length) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 14 * 86400000));
    missing.forEach((path) => {
      const [grp, k] = path.split('.');
      const g = good && good[grp] && good[grp][k];
      if (g) { data[grp][k] = g; filled.push(path); }
    });
  }
  if (!Object.keys(data.macro).length && !Object.keys(data.markets).length) throw new Error(JSON.stringify(errors));
  return { data, missing, filled, errors };
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=600, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const got = await load(event);
    const data = { ...got.data, asOf: new Date(now).toISOString(), ids: Object.fromEntries(MACRO_KEYS.map((k) => [k, MACRO[k].id])), symbols: MARKETS };
    if (got.filled.length) data.staleFields = got.filled;
    const stillMissing = got.missing.filter((k) => !got.filled.includes(k));
    if (stillMissing.length) { data.missing = stillMissing; data.errors = got.errors; }
    const ttl = partialTtl(TTL_S, got.missing.length, stillMissing.length);
    if (ttl < TTL_S) headers['Cache-Control'] = `public, max-age=${ttl}, s-maxage=${ttl}`;
    memCache = { data, expiresAt: now + ttl * 1000, lastGood: stillMissing.length && memCache.lastGood ? memCache.lastGood : data };
    if (!got.missing.length) await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 14 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { refOf, parseSbcharts, summarize, parseYahoo, marketSummary, MACRO, MARKETS, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; } };
