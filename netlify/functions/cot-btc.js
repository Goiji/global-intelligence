// Netlify Function: CFTC Commitments of Traders for CME Bitcoin futures, for the BTC tab's COT card
// and the asset tilt table.
//
//   GET /.netlify/functions/cot-btc
//   → { dates: [Tuesday YYYY-MM-DD], oi, dealer, am, lev, other: [net BTC], amLong, amShort, levLong, levShort,
//       am13: [% of open interest|null], reclass: [from, to], source }
//
// Weekly since Apr 2018 from the CFTC (see ../lib/cot.js). New numbers arrive once a week (Friday
// 3:30 pm New York), so the answer is cached for 6 hours and the last good copy is kept in KV.

const { loadCot } = require('../lib/cot.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');

const TTL_S = 6 * 3600;
const KV_KEY = 'cot-btc:lastGood';
let memCache = { data: null, expiresAt: 0, lastGood: null };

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
    const data = { ...(await loadCot()), source: 'CFTC' };
    memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
    await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 21 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; } };
