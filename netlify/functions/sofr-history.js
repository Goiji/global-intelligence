// Netlify Function: SOFR minus the Fed's rate on bank reserves, daily since SOFR began (Apr 2018),
// with the S&P 500 and BTC on the same days, for the SOFR − IORB backtest.
//
//   GET /.netlify/functions/sofr-history
//   → { dates: [YYYY-MM-DD, ...], spread: [bp], sofr: [%], ref: [%], spx?: [index|null], btc?: [USD|null],
//       iorbFrom: YYYY-MM-DD, source }
//
// ref: IORB (FRED IORB, from 29 Jul 2021) and before that IOER (FRED IOER), the rate it replaced. The
// latest value on or before each SOFR day is used (they only change on Fed decisions).
// spx: Yahoo ^GSPC close, btc: blockchain.com daily price; both carry the last value onto SOFR days
// and are left out when their source fails. History barely changes, so it is cached for 6 hours.

const TTL_S = 6 * 3600;
const { btcPriceText, hasBtc, SHORT_S } = require('../lib/btc-daily.js'); // blockchain.com + Kraken for the newest days
const { fredSeries, getText } = require('../lib/fred.js');
const { spxOn, carry } = require('../lib/spx-daily.js');
const { goldOn } = require('../lib/gold-daily.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'sofr-history:lastGood';

let memCache = { data: null, expiresAt: 0, lastGood: null };

// SOFR rows + IOER rows + IORB rows → aligned daily arrays on SOFR's days
function build(sofr, ioer, iorb) {
  if (sofr.length < 500) throw new Error('SOFR: too little history');
  const iorbFrom = iorb.length ? iorb[0][0] : null;
  const ref = [...ioer.filter(([d]) => !iorbFrom || d < iorbFrom), ...iorb].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const out = { dates: [], spread: [], sofr: [], ref: [], iorbFrom };
  let j = -1;
  for (const [d, s] of sofr) {
    while (j + 1 < ref.length && ref[j + 1][0] <= d) j++;
    if (j < 0) continue;
    out.dates.push(d); out.sofr.push(s); out.ref.push(ref[j][1]);
    out.spread.push(Math.round((s - ref[j][1]) * 100));
  }
  return out;
}

function parseBtc(text) {
  const m = new Map();
  for (const v of (JSON.parse(text).values || [])) { const y = Number(v && v.y); if (isFinite(y) && y > 0) m.set(new Date(Number(v.x) * 1000).toISOString().slice(0, 10), Number(y.toPrecision(5))); }
  return m;
}

async function load() {
  const [s, e, i] = await Promise.all([fredSeries('SOFR'), fredSeries('IOER').catch(() => []), fredSeries('IORB')]);
  const d = build(s, e, i);
  const [spx, btcText, gold] = await Promise.all([spxOn(d.dates), btcPriceText().catch(() => null), goldOn(d.dates)]);
  if (spx) d.spx = spx;
  if (gold) d.gold = gold;
  if (btcText) { try { const b = carry(d.dates, parseBtc(btcText)); if (b.some((v) => v != null)) d.btc = b; } catch (err) { /* BTC optional */ } }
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

module.exports.__test = { build, parseBtc, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; require('../lib/btc-daily.js')._clearMemo(); } };
