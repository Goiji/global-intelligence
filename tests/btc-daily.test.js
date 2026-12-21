// BTC daily price top-up (blockchain.com froze after 2026-12-09) and the hashrate top-up. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../netlify/lib/btc-daily.js');
const H = require('../netlify/functions/hash-history.js').__test;

const DAY = 86400, s0 = Date.UTC(2026, 11, 1) / 1000;
const day = (s) => new Date(s * 1000).toISOString().slice(0, 10);

test('topUp appends only Kraken days after blockchain.com\'s last day', () => {
  const base = JSON.stringify({ values: [0, 1, 2].map((i) => ({ x: s0 + i * DAY, y: 100 + i })) });
  const kraken = JSON.stringify({ error: [], result: { XXBTZUSD: [0, 1, 2, 3, 4].map((i) => [s0 + i * DAY, '1', '1', '1', String(200 + i), '1', '1', 1]), last: 1 } });
  const v = JSON.parse(L.topUp(base, kraken)).values;
  assert.deepEqual(v.map((r) => [day(r.x), Number(r.y)]), [['2026-12-01', 100], ['2026-12-02', 101], ['2026-12-03', 102], ['2026-12-04', 203], ['2026-12-05', 204]]);
});

test('topUp keeps blockchain.com alone when Kraken is missing or bad; throws without blockchain.com', () => {
  const base = JSON.stringify({ values: [{ x: s0, y: 5 }] });
  assert.equal(JSON.parse(L.topUp(base, null)).values.length, 1);
  assert.equal(JSON.parse(L.topUp(base, '<html>')).values.length, 1);
  assert.throws(() => L.topUp(JSON.stringify({ values: [] }), null), /no BTC prices/);
});

test('btcPriceText fetches both; Kraken failing is silent', async (t) => {
  const real = global.fetch;
  t.after(() => { global.fetch = real; });
  global.fetch = async (url) => url.includes('blockchain')
    ? { ok: true, status: 200, text: async () => JSON.stringify({ values: [{ x: s0, y: 7 }] }) }
    : { ok: false, status: 503, text: async () => '' };
  assert.equal(JSON.parse(await L.btcPriceText()).values[0].y, 7);
});

test('topUpHash appends mempool.space days (H/s → TH/s) after blockchain.com\'s last day', () => {
  const h = { values: [0, 1].map((i) => ({ x: s0 + i * DAY, y: 9e8 })) };
  const m = { hashrates: [0, 1, 2, 3].map((i) => ({ timestamp: s0 + i * DAY, avgHashrate: 9.5e20 })) };
  const v = H.topUpHash(h, m).values;
  assert.equal(v.length, 4);
  assert.equal(v[2].y, 9.5e8);
  assert.equal(H.topUpHash(h, null).values.length, 2);
});

test('btcPriceText downloads once for many callers and retries blockchain.com once', async (t) => {
  const real = global.fetch;
  t.after(() => { global.fetch = real; L._clearMemo(); });
  let calls = 0;
  global.fetch = async (url) => {
    if (!url.includes('blockchain')) return { ok: false, status: 503, text: async () => '' };
    calls++;
    if (calls === 1) return { ok: false, status: 429, text: async () => '' };
    return { ok: true, status: 200, text: async () => JSON.stringify({ values: [{ x: s0, y: 9 }] }) };
  };
  L._clearMemo();
  const all = await Promise.all([L.btcPriceText(), L.btcPriceText(), L.btcPriceText()]);
  assert.ok(all.every((x) => JSON.parse(x).values[0].y === 9));
  assert.equal(calls, 2, 'one refused try + one retry, shared by all three callers');
});

test('hasBtc: array with a price, or { dates } with days', () => {
  assert.equal(L.hasBtc({ btc: [null, 5] }), true);
  assert.equal(L.hasBtc({ btc: [null, null] }), false);
  assert.equal(L.hasBtc({ btc: { dates: ['2026-12-01'], px: [1] } }), true);
  assert.equal(L.hasBtc({}), false);
});

