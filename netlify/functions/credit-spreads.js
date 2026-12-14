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
// A series that fails is filled from the last good copy (listed in staleFields), else left out (its
// array is all null) as long as at least BB or BBB loaded. Either way the answer is cached only briefly
// (partialTtl) and a copy with a series still missing never replaces the stored last good copy.

const TTL_S = 6 * 3600;
const { fredSeries } = require('../lib/fred.js');
const { partialTtl, kvGetGood, kvPutGood } = require('../lib/last-good.js');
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

// a stored payload's series → [[date, value], ...] (to fill a series that failed this time)
function rowsFrom(good, k) {
  const a = good && good.series && good.series[k], dates = good && good.dates;
  if (!Array.isArray(a) || !Array.isArray(dates)) return [];
  const out = [];
  a.forEach((v, i) => { if (v != null && dates[i]) out.push([dates[i], v]); });
  return out;
}

// → { data, missing: keys that failed this time, filled: keys taken from the last good copy }
async function load(event) {
  const got = await Promise.all(KEYS.map((k) => fredSeries(IDS[k]).catch(() => [])));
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
    'Cache-Control': `public, max-age=1800, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const got = await load(event);
    const data = { ...got.data, ids: IDS, source: 'FRED (ICE BofA option-adjusted spreads)' };
    if (got.filled.length) data.staleFields = got.filled;
    const stillMissing = got.missing.filter((k) => !got.filled.includes(k));
    if (stillMissing.length) data.missing = stillMissing;
    const ttl = partialTtl(TTL_S, got.missing.length, stillMissing.length);
    if (ttl < TTL_S) headers['Cache-Control'] = `public, max-age=${ttl}, s-maxage=${ttl}`;
    // a copy with a series that is gone (not even filled) is never the "last good" one
    memCache = { data, expiresAt: now + ttl * 1000, lastGood: stillMissing.length && memCache.lastGood ? memCache.lastGood : data };
    if (!got.missing.length) await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 7 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { build, rowsFrom, IDS, _clearCache: (o) => { memCache = { data: null, expiresAt: 0, lastGood: o && o.keepGood ? memCache.lastGood : null }; } };
