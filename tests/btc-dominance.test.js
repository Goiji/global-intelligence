// BTC dominance tile (netlify/functions/btc-dominance.js + the ₿ tab tile) — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const fn = require('../netlify/functions/btc-dominance.js');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');
const T = fn.__test;

const cmc = (rows) => JSON.stringify({ data: { quotes: rows.map(([d, v]) => ({ timestamp: d + 'T22:40:00.000Z', btcDominance: v })) } });
function days(n, f, end = '2026-12-03') {
  const t = Date.parse(end + 'T00:00:00Z');
  return Array.from({ length: n }, (_, i) => { const d = new Date(t - (n - 1 - i) * 86400000).toISOString().slice(0, 10); return [d, f(i)]; });
}

test('CoinMarketCap chart rows → one point a day, implausible values dropped', () => {
  const h = T.parseCmcHistory(cmc([['2026-12-01', 58.123], ['2026-12-02', 58.5], ['2026-12-02', 58.6], ['2026-12-03', 0]]));
  assert.deepEqual(h, [['2026-12-01', 58.12], ['2026-12-02', 58.6]]);
  assert.throws(() => T.parseCmcHistory('{"data":{"quotes":[]}}'));
});

test('live value replaces today, 7/30-day changes in points', () => {
  const hist = days(40, (i) => 55 + i * 0.1);
  const d = T.combine(hist, 60, '2026-12-03');
  assert.equal(d.latest, 60);
  assert.equal(d.date, '2026-12-03');
  assert.equal(d.hist.length, 40);
  assert.equal(d.ch30, Math.round((60 - (55 + 9 * 0.1)) * 100) / 100);
  const next = T.combine(hist, 59, '2026-12-04');
  assert.equal(next.hist.length, 41);
  assert.equal(next.date, '2026-12-04');
  assert.equal(T.parseLive('{"data":{"market_cap_percentage":{"btc":57.91}}}', 'coingecko'), 57.91);
  assert.equal(T.parseLive('{"bitcoin_dominance_percentage":58.2}', 'paprika'), 58.2);
});

test('history down → live value alone; both down → error', async (t) => {
  t.mock.method(globalThis, 'fetch', async (u) => {
    if (String(u).includes('coinmarketcap')) return { ok: false, status: 403, text: async () => '' };
    return { ok: true, status: 200, text: async () => '{"data":{"market_cap_percentage":{"btc":57.5}}}' };
  });
  const d = await T.buildPayload(Date.parse('2026-12-04T03:00:00Z'));
  assert.equal(d.latest, 57.5);
  assert.equal(d.source, 'CoinGecko');
  assert.ok(d.historyError);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 500, text: async () => '' }));
  await assert.rejects(() => T.buildPayload());
});

test('tile on the ₿ tab, registered on Cloudflare, coloured by the 30-day move', async () => {
  assert.match(HTML, /class="sl-tile sl-dom"/);
  assert.match(HTML, /id="domNum"/);
  assert.match(HTML, /CRYPTOCAP%3ABTC\.D/);
  const cf = fs.readFileSync(path.join(__dirname, '../functions/[[path]].js'), 'utf8');
  assert.match(cf, /'btc-dominance': btcDominance/);
  const sb = await runAllScripts(makeSandbox());
  const v = sb.__domTest.domVerdict;
  assert.equal(v(1.2).key, 'btc');
  assert.equal(v(-1).key, 'alt');
  assert.equal(v(0.4).key, 'flat');
  assert.equal(v(null).key, 'none');
});
