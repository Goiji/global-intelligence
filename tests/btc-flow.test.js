// 🛒 BTC "who is buying" card (js/btc-flow.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const H = 3600e3, t0 = Date.UTC(2026, 11, 1);
// Binance kline: [open, o, h, l, c, vol, close, quoteVol, trades, takerBase, takerQuote, x]
const k = (i, c, q, qb) => [t0 + i * H, String(c), String(c + 10), String(c - 10), String(c), '1', t0 + (i + 1) * H - 1, String(q), 1, '0', String(qb), '0'];

test('card and sub-nav button sit right after the long/short card', () => {
  assert.match(HTML, /id="flowPanel"/);
  assert.match(HTML, /data-sec="flowPanel"/);
  const f = HTML.indexOf('id="flowPanel"');
  assert.ok(f > HTML.indexOf('id="lsrPanel"') && f < HTML.indexOf('id="btcSecOpt"'));
});

test('parseBn: net = taker buy − taker sell; cvd adds up; vwap weights by value', async () => {
  const { parseBn, cvd, vwap, sumNet } = (await runAllScripts(makeSandbox())).__flowTest;
  const rows = parseBn([k(0, 100, 1000, 700), k(1, 110, 2000, 500), ['bad']]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].net, 400);
  assert.equal(rows[1].net, -1000);
  assert.deepEqual([...cvd(rows)].map((x) => x.v), [400, -600]);
  assert.equal(sumNet(rows, 1), -1000);
  assert.ok(Math.abs(vwap(rows, 2) - (100 * 1000 + 110 * 2000) / 3000) < 1e-9);
  assert.equal(vwap([], 5), null);
});

test('parseCb sorts oldest first; premium matches candles by open time', async () => {
  const { parseCb, parseBn, premium } = (await runAllScripts(makeSandbox())).__flowTest;
  const cb = parseCb([[(t0 + H) / 1000, 1, 2, 3, 110.11, 5], [t0 / 1000, 1, 2, 3, 100.05, 5]]);
  assert.deepEqual([...cb].map((x) => x.t), [t0, t0 + H]);
  const pr = premium(cb, parseBn([k(0, 100, 1, 1), k(1, 110, 1, 1), k(2, 120, 1, 1)]));
  assert.equal(pr.length, 2);
  assert.ok(Math.abs(pr[0].p - 0.0005) < 1e-9);
  // USDT at $0.999: Binance 100 USDT = $99.90, so Coinbase $100.05 is +0.15%
  const pu = premium(cb, parseBn([k(0, 100, 1, 1), k(1, 110, 1, 1)]), [{ t: t0, c: 0.999 }]);
  assert.ok(Math.abs(pu[0].p - (100.05 / 99.9 - 1)) < 1e-9);
  assert.ok(Math.abs(pu[1].p - (110.11 / (110 * 0.999) - 1)) < 1e-9, 'carries the last USDT price forward');
});

test('assess reads price move against spot and futures buying', async () => {
  const { assess, tilesHtml } = (await runAllScripts(makeSandbox())).__flowTest;
  assert.equal(assess({ priceCh: 0.02, spot24: 5e7, perp24: 1e7 }).cls, 'g');
  assert.match(assess({ priceCh: 0.02, spot24: -5e7, perp24: 9e7 }).head, /กู้เงิน/);
  assert.equal(assess({ priceCh: -0.02, spot24: 5e7 }).cls, 'g');
  assert.equal(assess({ priceCh: -0.02, spot24: -5e7, prem24: -0.001 }).cls, 'r');
  assert.match(assess({ priceCh: -0.02, spot24: -5e7, prem24: -0.001 }).prem, /อเมริกากำลังขาย/);
  assert.equal(assess({}), null);
  const h = tilesHtml({ price: 99, spot24: 1.2e8, perp24: -3e7, prem24: 0.0007, vw1: 100, vw7: 100, vw30: 90 });
  assert.match(h, /\+\$120M/);
  assert.match(h, /−\$30M/);
  assert.match(h, /\+0\.070%/);
  assert.match(h, /−1\.0%/);
});
