// Netlify Function: US bank reserves at the Fed (FRED WRESBAL, weekly) with daily BTC and S&P 500
// prices, for the bank-reserves backtest (sharp drops, split by whether reserves were rising).
//
//   GET /.netlify/functions/reserves-history
//   → { res: [[YYYY-MM-DD, $bn], ...], btc?: { dates, px }, spx?: { dates, px }, source }
//
// res: WRESBAL (millions of USD) in billions, weekly Wednesday levels, from 2001.
// btc: blockchain.com daily price from 2013. spx: Yahoo ^GSPC daily close from 2002 (trading days).
// Each price series is optional and left out when its source fails. Cached for 6 hours.

const TTL_S = 6 * 3600;
const { btcPriceText, hasBtc, SHORT_S } = require('../lib/btc-daily.js'); // blockchain.com + Kraken for the newest days
const BTC_FROM = '2013-01-01', SPX_FROM = '2002-01-01', RES_FROM = '2001-01-01';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d';
const { fredSeries, getText } = require('../lib/fred.js');
const { parseYahoo } = require('../lib/spx-daily.js');
const { goldMap } = require('../lib/gold-daily.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'reserves-history:lastGood';

let memCache = { data: null, expiresAt: 0, lastGood: null };

// WRESBAL rows ($ millions) → [[date, $bn]] from RES_FROM
function buildRes(rows) {
  const out = rows.filter(([d]) => d >= RES_FROM).map(([d, v]) => [d, Math.round(v / 100) / 10]);
  if (out.length < 300) throw new Error('WRESBAL: too little history');
  return out;
}

// Map(date → price) → { dates, px } sorted, from `from`
function series(m, from) {
  const dates = [...m.keys()].filter((d) => d >= from).sort();
  return { dates, px: dates.map((d) => m.get(d)) };
}

function parseBtc(text) {
  const m = new Map();
  for (const v of (JSON.parse(text).values || [])) { const y = Number(v && v.y); if (isFinite(y) && y > 0) m.set(new Date(Number(v.x) * 1000).toISOString().slice(0, 10), Number(y.toPrecision(5))); }
  return m;
}

async function spxText() {
  const p1 = Math.floor(Date.parse(SPX_FROM + 'T00:00:00Z') / 1000), p2 = Math.floor(Date.now() / 1000);
  const url = `${YAHOO}&period1=${p1}&period2=${p2}`;
  return getText(url).catch(() => getText(url.replace('//query1.', '//query2.')));
}

async function load() {
  const res = buildRes(await fredSeries('WRESBAL'));
  const [b, s, g] = await Promise.all([btcPriceText().catch(() => null), spxText().catch(() => null), goldMap(SPX_FROM)]);
  const d = { res };
  if (b) { try { const x = series(parseBtc(b), BTC_FROM); if (x.dates.length > 500) d.btc = x; } catch (e) { /* BTC optional */ } }
  if (s) { try { const x = series(parseYahoo(s), SPX_FROM); if (x.dates.length > 500) d.spx = x; } catch (e) { /* S&P 500 optional */ } }
  if (g) { const x = series(g, SPX_FROM); if (x.dates.length > 500) d.gold = x; }
  return d;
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
    const data = { ...(await load()), source: 'FRED + blockchain.com + Yahoo' };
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

module.exports.__test = { buildRes, series, parseBtc, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; require('../lib/btc-daily.js')._clearMemo(); } };
