// Netlify Function: US corporate bond spreads by credit rating, daily, for the Overview's
// "credit stress by rating" chart (does stress stay with the weakest companies or reach the strong ones?).
//
//   GET /.netlify/functions/credit-spreads
//   → { dates: [YYYY-MM-DD, ...], series: { ccc: [%|null], b, bb, bbb, hy }, latest: { key: { v, date, ch1m } },
//       asOf, source }
//
// All ICE BofA option-adjusted spreads (% over Treasuries) from FRED, daily close, filed the next morning:
//   ccc BAMLH0A3HYC (CCC & lower) · b BAMLH0A2HYB · bb BAMLH0A1HYBB · bbb BAMLC0A4CBBB (lowest investment grade)
//   hy  BAMLH0A0HYM2 (the whole high-yield index, the same series as the HY card)
// The five are joined on the union of their dates (a series missing a day gets null there).
// ch1m = latest minus the value ~30 calendar days earlier, in percentage points.
// A series that fails is left out (its array is all null) as long as at least BB or BBB loaded.

const TTL_S = 6 * 3600;
const { fredSeries } = require('../lib/fred.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'credit-spreads:lastGood';
const IDS = { ccc: 'BAMLH0A3HYC', b: 'BAMLH0A2HYB', bb: 'BAMLH0A1HYBB', bbb: 'BAMLC0A4CBBB', hy: 'BAMLH0A0HYM2' };
const KEYS = Object.keys(IDS);

let memCache = { data: null, expiresAt: 0, lastGood: null };

function monthBefore(dates, vals, i) {
  const cut = new Date(Date.parse(dates[i] + 'T00:00:00Z') - 30 * 86400000).toISOString().slice(0, 10);
  for (let j = i - 1; j >= 0; j--) if (dates[j] <= cut && vals[j] != null) return vals[j];
  return null;
}

// { key: [[date, value], ...] } → aligned arrays on the union of dates
function build(rowsByKey) {
  const all = new Set();
  KEYS.forEach((k) => (rowsByKey[k] || []).forEach(([d]) => all.add(d)));
  const dates = [...all].sort();
  if (dates.length < 60) throw new Error('credit spreads: too little history');
  const idx = new Map(dates.map((d, i) => [d, i]));
  const series = {}, latest = {};
  KEYS.forEach((k) => {
    const a = new Array(dates.length).fill(null);
    (rowsByKey[k] || []).forEach(([d, v]) => { a[idx.get(d)] = Math.round(v * 100) / 100; });
    series[k] = a;
    for (let i = a.length - 1; i >= 0; i--) {
      if (a[i] == null) continue;
      const m = monthBefore(dates, a, i);
      latest[k] = { v: a[i], date: dates[i], ch1m: m == null ? null : Math.round((a[i] - m) * 100) / 100 };
      break;
    }
  });
  if (!latest.bb && !latest.bbb) throw new Error('credit spreads: BB and BBB both missing');
  const asOf = KEYS.map((k) => latest[k] && latest[k].date).filter(Boolean).sort().pop();
  return { dates, series, latest, asOf };
}

async function load() {
  const got = await Promise.all(KEYS.map((k) => fredSeries(IDS[k]).catch(() => [])));
  const rows = {};
  KEYS.forEach((k, i) => { rows[k] = got[i]; });
  return build(rows);
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=1800, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = { ...(await load()), ids: IDS, source: 'FRED (ICE BofA option-adjusted spreads)' };
    memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
    await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 7 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { build, IDS, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; } };
