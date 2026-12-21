// Netlify Function: weekly history of the asset-tilt indicators that have free history, with BTC and
// the S&P 500 on the same weeks, for the indicator hit-rate section of the 🧪 Backtest tab.
//
//   GET /.netlify/functions/indicator-history
//   → { weeks: [YYYY-MM-DD Friday, ...], btc: [USD|null], spx: [index|null],
//       ry: [%|null], curve: [pts|null], vix: [..], hy: [%|null], dollar: [..], sofr: [bp|null],
//       pi: [ratio|null], piCross: [days|null], cot: [%|null], from: { key: first week }, source }
//
// Each value is the last close of its (Saturday..Friday) week. Weeks start in 2003 (10Y real yield).
//   ry FRED DFII10 · curve FRED T10Y2Y · vix FRED VIXCLS · hy FRED BAMLH0A0HYM2 · dollar FRED DTWEXBGS
//   sofr SOFR − IORB (IOER before Jul 2021) in bp, as in sofr-history.js
//   btc blockchain.com daily · spx Yahoo ^GSPC daily
//   pi = 111-day average ÷ (2 × 350-day average) of the daily BTC price (as js/btc-onchain.js),
//   piCross = days since the 111-day line last crossed above, at that week's close.
//   cot = CME Bitcoin futures, asset managers' 3-month net change as % of open interest (CFTC, ../lib/cot.js),
//   keyed to the Friday the Tuesday report is published.
// Every series is optional: one that fails is left out (null all through). Cached for 6 hours.

const TTL_S = 6 * 3600;
const FROM = '2003-01-01';
const DAY_MS = 86400000;
const { btcPriceText, hasBtc, SHORT_S } = require('../lib/btc-daily.js'); // blockchain.com + Kraken for the newest days
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d';
const FRED_IDS = { ry: 'DFII10', curve: 'T10Y2Y', vix: 'VIXCLS', hy: 'BAMLH0A0HYM2', dollar: 'DTWEXBGS' };
const { fredSeries, getText } = require('../lib/fred.js');
const { parseYahoo } = require('../lib/spx-daily.js');
const { goldMap } = require('../lib/gold-daily.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const sofrBuild = require('./sofr-history.js').__test.build;
const { loadCot } = require('../lib/cot.js');
const KV_KEY = 'indicator-history:lastGood';

let memCache = { data: null, expiresAt: 0, lastGood: null };

const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
// the Friday ending the (Sat..Fri) week a date falls in
function weekOf(d) {
  const ms = Date.parse(d + 'T00:00:00Z'), dow = new Date(ms).getUTCDay();
  return isoOf(ms + ((5 - dow + 7) % 7) * DAY_MS);
}
// [[date, v]] → Map(week → last v of that week)
function weekly(rows) {
  const m = new Map();
  for (const [d, v] of [...rows].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (v != null && isFinite(v)) m.set(weekOf(d), v);
  return m;
}

function sma(a, w) {
  const out = new Array(a.length).fill(null); let s = 0, k = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] != null) { s += a[i]; k++; }
    if (i >= w && a[i - w] != null) { s -= a[i - w]; k--; }
    if (i >= w - 1 && k >= w * 0.9) out[i] = s / k;
  }
  return out;
}
// daily BTC [[date, px]] → [[date, ratio, daysSinceCross|null]] on every calendar day
function piDaily(rows) {
  if (!rows.length) return [];
  const m = new Map(rows), d0 = Date.parse(rows[0][0] + 'T00:00:00Z'), d1 = Date.parse(rows[rows.length - 1][0] + 'T00:00:00Z');
  const dates = [], px = [];
  for (let t = d0; t <= d1; t += DAY_MS) { const d = isoOf(t); dates.push(d); px.push(m.has(d) ? m.get(d) : null); }
  const a = sma(px, 111), b = sma(px, 350);
  const out = []; let prev = null, cross = null;
  for (let i = 0; i < dates.length; i++) {
    const r = a[i] != null && b[i] != null ? a[i] / (2 * b[i]) : null;
    if (r != null && prev != null && prev < 1 && r >= 1) cross = i;
    if (r != null) { out.push([dates[i], Math.round(r * 10000) / 10000, cross == null ? null : i - cross]); prev = r; }
  }
  return out;
}

// series: { key: [[date, v]] } → aligned weekly arrays on the S&P 500's / BTC's weeks from FROM
function build(series) {
  const W = {}, all = new Set();
  for (const k of Object.keys(series)) {
    if (!series[k] || !series[k].length) continue;
    W[k] = weekly(series[k].filter(([d]) => d >= FROM));
    if (k === 'btc' || k === 'spx') for (const w of W[k].keys()) all.add(w);   // gold never adds weeks of its own
  }
  if (!all.size) throw new Error('no price history');
  const last = [...all].sort().pop();
  const weeks = [];
  for (let t = Date.parse(weekOf(FROM) + 'T00:00:00Z'); isoOf(t) <= last; t += 7 * DAY_MS) weeks.push(isoOf(t));
  const out = { weeks, from: {} };
  for (const k of Object.keys(W)) {
    let lastV = null, lastI = -9;
    const arr = weeks.map((w, i) => {
      if (W[k].has(w)) { lastV = W[k].get(w); lastI = i; return lastV; }
      return i - lastI <= 2 && k !== 'btc' && k !== 'spx' && k !== 'gold' && k !== 'cot' ? lastV : null;   // holiday weeks carry for up to 2 weeks (not COT: its gaps are deliberate)
    });
    const f = arr.findIndex((v) => v != null);
    if (f >= 0) { out[k] = arr; out.from[k] = weeks[f]; }
  }
  // the S&P 500 closes on a few holiday weeks: carry one week so forward returns are not lost
  ['spx', 'gold'].forEach((k) => { if (out[k]) for (let i = 1; i < weeks.length; i++) if (out[k][i] == null && out[k][i - 1] != null && i < weeks.length - 1) out[k][i] = out[k][i - 1]; });
  return out;
}

function parseBtc(text) {
  const out = [];
  for (const v of (JSON.parse(text).values || [])) { const y = Number(v && v.y); if (isFinite(y) && y > 0) out.push([isoOf(Number(v.x) * 1000), Number(y.toPrecision(5))]); }
  return out;
}

async function spxText() {
  const p1 = Math.floor(Date.parse(FROM + 'T00:00:00Z') / 1000), p2 = Math.floor(Date.now() / 1000);
  const url = `${YAHOO}&period1=${p1}&period2=${p2}`;
  return getText(url).catch(() => getText(url.replace('//query1.', '//query2.')));
}

async function load() {
  const keys = Object.keys(FRED_IDS);
  const [fred, sofr, btcT, spxT, cot, goldM] = await Promise.all([
    Promise.all(keys.map((k) => fredSeries(FRED_IDS[k]).catch(() => null))),
    Promise.all([fredSeries('SOFR'), fredSeries('IOER').catch(() => []), fredSeries('IORB')]).catch(() => null),
    btcPriceText().catch(() => null),
    spxText().catch(() => null),
    loadCot().catch(() => null),
    goldMap(FROM)
  ]);
  const S = {};
  keys.forEach((k, i) => { if (fred[i] && fred[i].length) S[k] = fred[i]; });
  if (sofr) { try { const b = sofrBuild(sofr[0], sofr[1], sofr[2]); S.sofr = b.dates.map((d, i) => [d, b.spread[i]]); } catch (e) { /* optional */ } }
  if (btcT) {
    try {
      const b = parseBtc(btcT);
      if (b.length > 1000) {
        S.btc = b;
        const p = piDaily(b);
        S.pi = p.map((r) => [r[0], r[1]]);
        S.piCross = p.map((r) => [r[0], r[2] == null ? -1 : r[2]]);
      }
    } catch (e) { /* optional */ }
  }
  if (cot) S.cot = cot.dates.map((d, i) => [d, cot.am13[i]]).filter((r) => r[1] != null);
  if (spxT) { try { S.spx = [...parseYahoo(spxT).entries()]; } catch (e) { /* optional */ } }
  if (goldM) S.gold = [...goldM.entries()].sort();
  const out = build(S);
  if (out.piCross) out.piCross = out.piCross.map((v) => (v == null || v < 0 ? null : v));
  if (!out.btc && !out.spx) throw new Error('no price history');
  return out;
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=3600, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = { ...(await load()), source: 'FRED + blockchain.com + Yahoo + CFTC' };
    if (!hasBtc(data)) {
      memCache = { data, expiresAt: now + SHORT_S * 1000, lastGood: memCache.lastGood };
      return { statusCode: 200, headers: { ...headers, 'Cache-Control': `public, max-age=${SHORT_S}, s-maxage=${SHORT_S}` }, body: JSON.stringify(data) };
    }
    memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
    await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 7 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { weekOf, weekly, piDaily, build, parseBtc, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; require('../lib/btc-daily.js')._clearMemo(); } };
