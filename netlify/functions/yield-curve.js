// Netlify Function: 10Y-2Y Treasury spread backtest data (weekly since June 1976).
//
//   GET /.netlify/functions/yield-curve
//   → { weeks: [YYYY-MM-DD Friday, ...], spread: [%], spx: [index], btc: [USD|null],
//       episodes: [{ from, to|null, days, low, lowAt }], recessions: [{ from, to }],
//       latest: { date, spread }, source }
//
// spread: FRED T10Y2Y (daily; the FRED API when FRED_API_KEY is set, else the keyless CSV, which
//   Cloudflare's IPs often get HTTP 520 from) → last close of each week.
// episodes: inversions found on the DAILY series (a 3-day dip like Aug 2019 would vanish in weekly
//   closes). An inversion starts on the first close below 0 and ends on the first close back at 0 or
//   above; dips that start again within MERGE_DAYS count as the same inversion.
// recessions: FRED USREC (NBER, monthly). spx: Yahoo ^GSPC daily closes → last close of each week. btc: blockchain.com daily
// market price (since mid 2010) → last close of each week.
// History barely changes, so it is cached for 6 hours; the last good copy is kept in KV.

const TIMEOUT_MS = 12000;
const TTL_S = 6 * 3600;
const MERGE_DAYS = 120;
const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=';
const FRED_API = 'https://api.stlouisfed.org/fred/series/observations?file_type=json&series_id=';
const YAHOO_SPX = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d&period1=189302400&period2=';
const { btcPriceText, hasBtc, SHORT_S } = require('../lib/btc-daily.js'); // blockchain.com + Kraken for the newest days

let memCache = { data: null, expiresAt: 0, lastGood: null };

async function getText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// FRED fredgraph.csv → [[YYYY-MM-DD, number]] oldest first; blank / "." rows are skipped
function parseFredCsv(text) {
  const out = [];
  for (const line of String(text).trim().split(/\r?\n/).slice(1)) {
    const [d, v] = line.split(',');
    const x = parseFloat(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(x)) out.push([d, x]);
  }
  return out;
}

const DAY_MS = 86400000;
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
// the Friday ending the (Sat..Fri) week a date falls in, so Yahoo's Monday-dated bars and daily
// closes land on the same key
function weekOf(d) {
  const ms = Date.parse(d + 'T00:00:00Z'), dow = new Date(ms).getUTCDay();
  return isoOf(ms + ((5 - dow + 7) % 7) * DAY_MS);
}
// [[date, v]] (oldest first) → Map(week → last v of that week)
function weekly(rows) {
  const m = new Map();
  for (const [d, v] of rows) m.set(weekOf(d), v);
  return m;
}

function episodes(daily, mergeDays = MERGE_DAYS) {
  const runs = [];
  let st = -1;
  daily.forEach(([, v], i) => {
    if (v < 0 && st < 0) st = i;
    if (v >= 0 && st >= 0) { runs.push([st, i]); st = -1; }
  });
  if (st >= 0) runs.push([st, null]);
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY_MS);
  const merged = [];
  for (const r of runs) {
    const l = merged[merged.length - 1];
    if (l && l[1] != null && days(daily[l[1]][0], daily[r[0]][0]) < mergeDays) l[1] = r[1];
    else merged.push(r.slice());
  }
  return merged.map(([a, b]) => {
    const end = b == null ? daily.length - 1 : b;
    let lo = a;
    for (let i = a; i <= end; i++) if (daily[i][1] < daily[lo][1]) lo = i;
    return { from: daily[a][0], to: b == null ? null : daily[b][0], days: days(daily[a][0], daily[end][0]), low: daily[lo][1], lowAt: daily[lo][0] };
  });
}

// USREC monthly 0/1 → [{ from: first month in recession, to: last month in recession }] (YYYY-MM)
function recessions(monthly) {
  const out = [];
  let cur = null;
  for (const [d, v] of monthly) {
    if (v === 1 && !cur) cur = { from: d.slice(0, 7), to: d.slice(0, 7) };
    else if (v === 1) cur.to = d.slice(0, 7);
    else if (cur) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out;
}

function parseYahooDaily(text) {
  const res = JSON.parse(text).chart.result[0];
  const close = res.indicators.quote[0].close, out = [];
  (res.timestamp || []).forEach((t, i) => { const v = close[i]; if (v != null && isFinite(v) && v > 0) out.push([isoOf(t * 1000), Number(v.toFixed(2))]); });
  if (out.length < 1000) throw new Error('S&P 500: too little history');
  return out;
}

function parseBtc(text) {
  const out = [];
  for (const v of (JSON.parse(text).values || [])) { const y = Number(v && v.y); if (isFinite(y) && y > 0) out.push([isoOf(Number(v.x) * 1000), Number(y.toPrecision(5))]); }
  return out;
}

// FRED API JSON → same rows as parseFredCsv
function parseFredJson(text) {
  return (JSON.parse(text).observations || []).map((o) => [o.date, parseFloat(o.value)]).filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(v));
}

async function fredSeries(id) {
  const key = typeof process !== 'undefined' && process.env && process.env.FRED_API_KEY;
  if (key) {
    try { const rows = parseFredJson(await getText(FRED_API + id + '&api_key=' + encodeURIComponent(key))); if (rows.length) return rows; } catch (e) { /* fall through to the CSV */ }
  }
  try { return parseFredCsv(await getText(FRED_CSV + id)); } catch (e) { throw new Error('FRED ' + id + ': ' + e.message); }
}

// weekly rows keyed on the spread's weeks; a week with no S&P 500 bar (rare) carries the last close
function build(spreadDaily, usrec, spxRows, btcRows, goldRows) {
  if (spreadDaily.length < 5000) throw new Error('T10Y2Y: too little history');
  const sw = weekly(spreadDaily), xw = weekly(spxRows), bw = weekly(btcRows || []);
  const weeks = [...sw.keys()].sort();
  let lastX = null;
  const spx = weeks.map((w) => { if (xw.has(w)) lastX = xw.get(w); return lastX; });
  const btc = weeks.map((w) => (bw.has(w) ? bw.get(w) : null));
  const gw = weekly(goldRows || []);
  let lastG = null;
  const gold = weeks.map((w) => { if (gw.has(w)) lastG = gw.get(w); return lastG; });
  const last = spreadDaily[spreadDaily.length - 1];
  return { weeks, spread: weeks.map((w) => sw.get(w)), spx, btc, ...(gold.some((v) => v != null) ? { gold } : {}), episodes: episodes(spreadDaily), recessions: recessions(usrec), latest: { date: last[0], spread: last[1] } };
}

async function load() {
  const p2 = Math.floor(Date.now() / 1000);
  const yahoo = (u) => getText(u).catch(() => getText(u.replace('//query1.', '//query2.')));
  const [t, r, x, b, g] = await Promise.all([
    fredSeries('T10Y2Y'),
    fredSeries('USREC'),
    yahoo(YAHOO_SPX + p2).catch((e) => { throw new Error('S&P 500: ' + e.message); }),
    btcPriceText().catch(() => null),   // BTC is optional: the chart still works without it
    goldMap('2000-08-30')                  // so is gold (from Aug 2000)
  ]);
  return build(t, r, parseYahooDaily(x), b ? parseBtc(b) : [], g ? [...g.entries()].sort() : []);
}

const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const { goldMap } = require('../lib/gold-daily.js');
const KV_KEY = 'yield-curve:lastGood';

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
    const data = { ...(await load()), source: 'FRED + Yahoo + blockchain.com' };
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

module.exports.__test = { parseFredCsv, parseFredJson, weekOf, episodes, recessions, parseYahooDaily, parseBtc, build, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; require('../lib/btc-daily.js')._clearMemo(); } };
