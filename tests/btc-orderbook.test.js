// 🧱 BTC Order Book Heatmap card (js/btc-orderbook.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

test('card and sub-nav button sit right after the liquidation heatmap', () => {
  assert.match(HTML, /id="obPanel"/);
  assert.match(HTML, /data-sec="obPanel"/);
  const ob = HTML.indexOf('id="obPanel"');
  assert.ok(ob > HTML.indexOf('id="btcSecLiq"') && ob < HTML.indexOf('id="rektGrid"'));
  assert.match(HTML, /คำสั่งซื้อขาย BTC ที่รออยู่ \(Order Book Heatmap\)/);
  assert.match(HTML, /จุดที่จะโดนล้างพอร์ต BTC \(Liquidation Heatmap/);
});

test('niceStep picks round price steps', async () => {
  const { niceStep } = (await runAllScripts(makeSandbox())).__obTest;
  assert.equal(niceStep(23.5), 25);
  assert.equal(niceStep(45), 50);
  assert.equal(niceStep(9), 10);
  assert.equal(niceStep(1.2), 1);
});

test('combine + bucketize keep orders within ±5%; ladder/walls find the thickest step per side', async () => {
  const { combine, bucketize, ladder, walls, assess } = (await runAllScripts(makeSandbox())).__obTest;
  const spot = { bids: [['49990', '1'], ['49000', '10'], ['40000', '99']], asks: [['50010', '1'], ['51000', '2']] };
  const cb = { bids: [['49000', '5'], ['0.01', '1e6']], asks: [['51000', '1'], ['999999', '1']] };
  const bad = { bids: [['60000', '50']], asks: [['60010', '50']] };
  const book = combine([spot, null, cb, bad]);
  assert.equal(book.mid, 50000);
  assert.equal(book.bids.length, 3, 'far bids and the off-price venue dropped');
  assert.equal(book.asks.length, 3, 'far asks dropped');
  const s = bucketize(book, 1);
  assert.equal(s.step, 25);
  const at = (p) => s.v[Math.floor(p / s.step) - s.i0] * 1000;
  assert.equal(at(49000), 735000, '15 BTC × 49,000');
  const L = ladder(s, 0.05);
  assert.equal(L.rs, 200);
  assert.ok(L.rows.length >= 24 && L.rows.length <= 42);
  const w = walls(L);
  assert.equal(w.bid.p, 49200, 'top of the 49,000–49,200 step');
  assert.equal(w.bid.usd, 735000);
  assert.equal(w.ask.p, 51000);
  assert.equal(walls(ladder(s, 0.02)).bid.p, 49050);
  assert.ok(Math.abs(w.bid.d + 0.016) < 1e-9);
  assert.ok(w.buyShare > 0.75);
  assert.equal(assess(w).cls, 'g');
  assert.equal(assess({ buyShare: 0.3 }).cls, 'r');
  assert.equal(assess({ buyShare: 0.5 }).cls, 'y');
  assert.equal(combine([null, null]), null);
});

test('every source parses its exchange shape into [price, BTC] pairs', async () => {
  const { SOURCES } = (await runAllScripts(makeSandbox())).__obTest;
  const by = Object.fromEntries([...SOURCES].map((x) => [x.k, x]));
  assert.ok(SOURCES.length >= 15);
  assert.ok(SOURCES.some((x) => x.kind === 'dex') && SOURCES.some((x) => x.kind === 'cex'));
  assert.deepEqual([...by.bnCoinM.parse({ bids: [['50000', '500']], asks: [['50010', '1']] })[0][0]].map(Number), [50000, 1]);
  assert.deepEqual([...by.der.parse({ result: { bids: [[50000, 100000]], asks: [[50010, 10]] } })[0][0]], [50000, 2]);
  assert.deepEqual([...by.dydx.parse({ bids: [{ price: '50000', size: '0.5' }], asks: [{ price: '50010', size: '1' }] })[0][0]], ['50000', '0.5']);
  const hl = by.hl.parse(
    { levels: [[{ px: '50000', sz: '1' }, { px: '49990', sz: '1' }], [{ px: '50010', sz: '1' }, { px: '50020', sz: '1' }]] },
    { levels: [[{ px: '49900', sz: '5' }, { px: '49800', sz: '3' }], [{ px: '50100', sz: '5' }, { px: '50200', sz: '3' }]] });
  assert.deepEqual([...hl[0]].map((x) => Number(x[0])), [50000, 49990, 49800], 'coarse $100 levels only outside the fine range');
  assert.deepEqual([...hl[1]].map((x) => Number(x[0])), [50010, 50020, 50200]);
  assert.deepEqual([...by.kr.parse({ result: { XXBTZUSD: { bids: [['1', '2', 3]], asks: [] } } })[0][0]].slice(0, 2), ['1', '2']);
});

test('pushHist drops >6h-old and same-minute snapshots', async () => {
  const { pushHist } = (await runAllScripts(makeSandbox())).__obTest;
  const H = 3600e3, now = 10 * H;
  const h = pushHist([{ t: now - 7 * H, v: [] }, { t: now - 2 * H, v: [] }, { t: now - 20e3, v: [] }], { t: now, v: [] });
  assert.deepEqual([...h].map((x) => x.t), [now - 2 * H, now]);
});
