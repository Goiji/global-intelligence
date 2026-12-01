// ⚖️ BTC Long/Short Ratio card (js/btc-lsr.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const H = 3600e3, t0 = Date.UTC(2026, 10, 1);
const row = (i, r, lp) => ({ symbol: 'BTCUSDT', timestamp: t0 + i * 4 * H, longShortRatio: String(r), longAccount: String(lp), shortAccount: String(1 - lp) });

test('card, sub-nav button and Binance link are on the BTC tab', () => {
  assert.match(HTML, /id="lsrPanel"/);
  assert.match(HTML, /data-sec="lsrPanel"/);
  assert.match(HTML, /binance\.com\/en\/futures\/funding-history\/perpetual\/trading-data\?contract=BTCUSDT/);
  assert.ok(HTML.indexOf('id="lsrPanel"') > HTML.indexOf('id="rektGrid"'), 'sits after the liquidations card');
});

test('parseRows keeps good rows in time order; stats finds 30-day position and 24h change', async () => {
  const w = await runAllScripts(makeSandbox());
  const { parseRows, stats, assess } = w.__lsrTest;
  const rows = parseRows([row(2, 2, 0.667), row(0, 1.5, 0.6), { timestamp: 'x', longShortRatio: 'NaN' }, row(1, 1.8, 0.64)]);
  assert.deepEqual([...rows].map((x) => x.r), [1.5, 1.8, 2]);
  assert.equal(parseRows(null).length, 0);

  const series = Array.from({ length: 20 }, (_, i) => row(i, 1 + i * 0.1, 0.5 + i * 0.01));
  const s = stats(parseRows(series), 4 * H);
  assert.equal(s.pos, 1);
  assert.ok(Math.abs(s.ch24 - 0.6) < 1e-9, '6 steps of 4h back = +0.6');
  assert.equal(assess({ topPos: s }).cls, 'w');

  const mid = stats(parseRows(series.slice(0, 10).concat([row(10, 1.45, 0.6)])), 4 * H);
  assert.equal(assess({ topPos: mid }).cls, 'g');
  const low = stats(parseRows(series.concat([row(20, 0.9, 0.47)])), 4 * H);
  assert.equal(low.pos, 0);
  assert.match(assess({ topPos: low }).head, /Short/);
  assert.equal(assess({}), null);
});

test('assess compares top traders with all accounts', async () => {
  const w = await runAllScripts(makeSandbox());
  const { stats, parseRows, assess } = w.__lsrTest;
  const mk = (lp) => stats(parseRows([row(0, 1, 0.5), row(1, 2, lp)]), 4 * H);
  assert.match(assess({ topPos: mk(0.6), all: mk(0.75) }).vs, /รายย่อยมองขึ้นมากกว่ารายใหญ่/);
  assert.match(assess({ topPos: mk(0.75), all: mk(0.6) }).vs, /รายใหญ่มองขึ้นมากกว่ารายย่อย/);
  assert.match(assess({ topPos: mk(0.6), all: mk(0.62) }).vs, /พอ ๆ กัน/);
});
