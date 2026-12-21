// Netlify Function: weekly Fed net liquidity since Dec 2002 with weekly BTC and S&P 500 closes, for
// the Backtest tab's net-liquidity section.
//
//   GET /.netlify/functions/netliq-history
//   → { weeks: [YYYY-MM-DD Friday], nl: [$bn], spx: [close|null], btc: [USD|null],
//       latest: { date (Wednesday), value, walcl, tga, rrp }, source }
//
// nl: Fed balance sheet (FRED WALCL) − TGA (WTREGEN) − ON RRP (RRPONTSYD), see netlify/lib/net-liquidity.js.
// Each Wednesday level is published Thursday afternoon, so it is filed under the Friday that ends its
// week and lined up with that Friday's close: a return measured from there only uses numbers that
// were already out. spx: Yahoo ^GSPC daily → last close of each week (optional). btc: blockchain.com
// daily price from 2013 → last close of each week (optional). Cached for 6 hours, last good copy in KV.

const TTL_S = 6 * 3600;
const { btcPriceText, hasBtc, SHORT_S } = require('../lib/btc-daily.js'); // blockchain.com + Kraken for the newest days
const BTC_FROM = '2013-01-01', SPX_FROM = '2002-11-01';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d';
const { fredSeries, getText } = require('../lib/fred.js');
const { parseYahoo } = require('../lib/spx-daily.js');
const { goldMap } = require('../lib/gold-daily.js');
const { netLiqWeekly } = require('../lib/net-liquidity.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'netliq-history:lastGood';

let memCache = { data: null, expiresAt: 0, lastGood: null };

const DAY_MS = 86400000;
// the Friday ending the (Sat..Fri) week a date falls in
function weekOf(d) {
  const ms = Date.parse(d + 'T00:00:00Z'), dow = new Date(ms).getUTCDay();
  return new Date(ms + ((5 - dow + 7) % 7) * DAY_MS).toISOString().slice(0, 10);
}
// Map(date → price) → Map(Friday → last price of that week), from `from`
function weeklyLast(m, from) {
  const out = new Map();
  [...m.keys()].filter((d) => d >= from).sort().forEach((d) => out.set(weekOf(d), m.get(d)));
  return out;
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

// net-liquidity rows + optional weekly price maps → the payload arrays
function build(rows, spxW, btcW, goldW) {
  if (rows.length < 500) throw new Error('net liquidity: too little history');
  const weeks = [], nl = [], spx = [], btc = [], gold = [];
  rows.forEach((r) => {
    const w = weekOf(r.date);
    if (weeks.length && weeks[weeks.length - 1] === w) { nl[nl.length - 1] = r.value; return; }
    weeks.push(w); nl.push(r.value);
    spx.push(spxW && spxW.has(w) ? spxW.get(w) : null);
    btc.push(btcW && btcW.has(w) ? btcW.get(w) : null);
    gold.push(goldW && goldW.has(w) ? goldW.get(w) : null);
  });
  const d = { weeks, nl, latest: rows[rows.length - 1] };
  if (spx.some((v) => v != null)) d.spx = spx;
  if (btc.some((v) => v != null)) d.btc = btc;
  if (gold.some((v) => v != null)) d.gold = gold;
  return d;
}

async function load() {
  const [w, t, r] = await Promise.all([fredSeries('WALCL'), fredSeries('WTREGEN'), fredSeries('RRPONTSYD')]);
  const rows = netLiqWeekly(w, t, r);
  const [b, s, g] = await Promise.all([btcPriceText().catch(() => null), spxText().catch(() => null), goldMap(SPX_FROM)]);
  let spxW = null, btcW = null;
  const goldW = g ? weeklyLast(g, SPX_FROM) : null;
  if (s) { try { spxW = weeklyLast(parseYahoo(s), SPX_FROM); } catch (e) { /* S&P 500 optional */ } }
  if (b) { try { btcW = weeklyLast(parseBtc(b), BTC_FROM); } catch (e) { /* BTC optional */ } }
  return build(rows, spxW, btcW, goldW);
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
    const data = { ...(await load()), source: 'FRED WALCL − WTREGEN − RRPONTSYD + blockchain.com + Yahoo' };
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

module.exports.__test = { weekOf, weeklyLast, parseBtc, build, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; require('../lib/btc-daily.js')._clearMemo(); } };
