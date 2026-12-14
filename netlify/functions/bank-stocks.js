// Netlify Function: US bank stocks for the Overview's bank card (KBW Nasdaq Bank Index, BKX).
// Bank shares tend to fall first when markets start to worry about bad loans or tight funding
// (e.g. March 2023), so the card compares them with the whole market.
//
//   GET /.netlify/functions/bank-stocks
//   → { dates: [YYYY-MM-DD, ...], series: { bkx: [close|null], kre, spx }, ma200: [BKX 200-day average|null],
//       latest: { key: { v, date, ch1w, ch1m, ch3m, ma200, hi52, dd } }, rel1m, asOf, source }
//
// bkx = KBW Nasdaq Bank Index (^BKX, 24 big US banks) · kre = SPDR S&P Regional Banking ETF (KRE,
// smaller regional banks, the group that broke in 2023) · spx = S&P 500 (^GSPC), the yardstick.
// All three from Yahoo Finance's chart API (query1, then the query2 mirror), daily closes for 5 years,
// plus today's live price when the market is open (Yahoo's own delay, ~15 min).
// ch1w / ch1m / ch3m = % change over 7 / 30 / 91 calendar days. ma200 = average of the last 200 closes.
// hi52 = highest close in the last 365 days, dd = % below it. rel1m = BKX ch1m − S&P 500 ch1m
// (percentage points; negative = banks lagging the market).
// BKX is required; KRE or the S&P 500 failing is filled from the last good copy (staleFields) or
// left out (missing), and such an answer is cached only briefly.

const TTL_S = 30 * 60;
const { partialTtl, kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'bank-stocks:lastGood';
const YAHOO_CHART = 'https://query1.finance.yahoo.com/v8/finance/chart/';
const SYMBOLS = { bkx: '^BKX', kre: 'KRE', spx: '^GSPC' };
const KEYS = Object.keys(SYMBOLS);
const ATTEMPT_TIMEOUT_MS = 6000;

let memCache = { data: null, expiresAt: 0, lastGood: null };

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ATTEMPT_TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (global-intelligence dashboard)', Accept: '*/*' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(timer); }
}

// Yahoo chart JSON → [[date, close], ...] oldest first (same day handling as markets.js)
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

async function loadSymbol(sym) {
  const url = YAHOO_CHART + encodeURIComponent(sym) + '?interval=1d&range=5y';
  const errors = [];
  for (const u of [url, url.replace('//query1.', '//query2.')]) {
    try {
      const rows = parseYahoo(await fetchText(u));
      if (rows.length) return rows;
      errors.push('no rows');
    } catch (e) { errors.push(e.message); }
  }
  throw new Error(sym + ': ' + errors.join(' | '));
}

const r2 = (x) => Math.round(x * 100) / 100;

// value on or before `days` calendar days before index i (skipping nulls)
function before(dates, a, i, days) {
  const cut = new Date(Date.parse(dates[i] + 'T00:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  for (let j = i - 1; j >= 0; j--) if (dates[j] <= cut && a[j] != null) return a[j];
  return null;
}
const pct = (v, old) => (old ? r2((v / old - 1) * 100) : null);

// { key: [[date, close], ...] } → aligned arrays on BKX's dates (the other two follow BKX's trading days)
function build(rowsByKey) {
  const base = rowsByKey.bkx || [];
  if (base.length < 260) throw new Error('bank stocks: too little BKX history');
  const dates = base.map((r) => r[0]);
  const idx = new Map(dates.map((d, i) => [d, i]));
  const series = {}, latest = {};
  KEYS.forEach((k) => {
    const a = new Array(dates.length).fill(null);
    (rowsByKey[k] || []).forEach(([d, v]) => { if (idx.has(d)) a[idx.get(d)] = r2(v); });
    series[k] = a;
  });
  // 200-day average of BKX (only once there are 200 closes)
  const ma200 = new Array(dates.length).fill(null);
  let sum = 0;
  const b = series.bkx;
  for (let i = 0; i < b.length; i++) {
    sum += b[i];
    if (i >= 200) sum -= b[i - 200];
    if (i >= 199) ma200[i] = r2(sum / 200);
  }
  KEYS.forEach((k) => {
    const a = series[k];
    for (let i = a.length - 1; i >= 0; i--) {
      if (a[i] == null) continue;
      const cut = new Date(Date.parse(dates[i] + 'T00:00:00Z') - 365 * 86400000).toISOString().slice(0, 10);
      let hi = 0;
      for (let j = i; j >= 0 && dates[j] >= cut; j--) if (a[j] != null && a[j] > hi) hi = a[j];
      const L = { v: a[i], date: dates[i], ch1w: pct(a[i], before(dates, a, i, 7)), ch1m: pct(a[i], before(dates, a, i, 30)),
        ch3m: pct(a[i], before(dates, a, i, 91)), hi52: hi || null, dd: hi ? r2((a[i] / hi - 1) * 100) : null };
      if (k === 'bkx') L.ma200 = ma200[i];
      latest[k] = L;
      break;
    }
  });
  const rel1m = latest.bkx && latest.spx && latest.bkx.ch1m != null && latest.spx.ch1m != null ? r2(latest.bkx.ch1m - latest.spx.ch1m) : null;
  return { dates, series, ma200, latest, rel1m, asOf: dates[dates.length - 1] };
}

function rowsFrom(good, k) {
  const a = good && good.series && good.series[k], dates = good && good.dates;
  if (!Array.isArray(a) || !Array.isArray(dates)) return [];
  const out = [];
  a.forEach((v, i) => { if (v != null && dates[i]) out.push([dates[i], v]); });
  return out;
}

async function load(event) {
  const got = await Promise.all(KEYS.map((k) => loadSymbol(SYMBOLS[k]).catch(() => [])));
  const rows = {};
  KEYS.forEach((k, i) => { rows[k] = got[i] || []; });
  const missing = KEYS.filter((k) => !rows[k].length);
  const filled = [];
  if (missing.length) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 7 * 86400000));
    missing.forEach((k) => { const r = rowsFrom(good, k); if (r.length) { rows[k] = r; filled.push(k); } });
  }
  return { data: build(rows), missing, filled };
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
    const data = { ...got.data, symbols: SYMBOLS, source: 'Yahoo Finance (^BKX, KRE, ^GSPC daily closes)' };
    if (got.filled.length) data.staleFields = got.filled;
    const stillMissing = got.missing.filter((k) => !got.filled.includes(k));
    if (stillMissing.length) data.missing = stillMissing;
    const ttl = partialTtl(TTL_S, got.missing.length, stillMissing.length);
    if (ttl < TTL_S) headers['Cache-Control'] = `public, max-age=${ttl}, s-maxage=${ttl}`;
    memCache = { data, expiresAt: now + ttl * 1000, lastGood: stillMissing.length && memCache.lastGood ? memCache.lastGood : data };
    if (!got.missing.length) await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 7 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { build, parseYahoo, rowsFrom, SYMBOLS, _clearCache: (o) => { memCache = { data: null, expiresAt: 0, lastGood: o && o.keepGood ? memCache.lastGood : null }; } };
