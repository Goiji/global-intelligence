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

test('combine + bucketize keep orders within ±5% and sum USD per price step', async () => {
  const { combine, bucketize, walls, assess } = (await runAllScripts(makeSandbox())).__obTest;
  const spot = { bids: [['49990', '1'], ['49000', '10'], ['40000', '99']], asks: [['50010', '1'], ['51000', '2']] };
  const cb = { bids: [['49000', '5'], ['0.01', '1e6']], asks: [['51000', '1'], ['999999', '1']] };
  const book = combine([spot, null, cb]);
  assert.equal(book.mid, 50000);
  assert.equal(book.bids.length, 3, 'far bids dropped');
  assert.equal(book.asks.length, 3, 'far asks dropped');
  const s = bucketize(book, 1);
  assert.equal(s.step, 25);
  const at = (p) => s.v[Math.floor(p / s.step) - s.i0] * 1000;
  assert.equal(at(49000), 735000, '15 BTC × 49,000');
  const w = walls(s, 0.05);
  assert.equal(Math.round(w.bid.p), 49000);
  assert.ok(Math.abs(w.bid.d + 0.02) < 0.001);
  assert.ok(w.buyShare > 0.75);
  assert.equal(assess(w).cls, 'g');
  assert.equal(assess({ buyShare: 0.3 }).cls, 'r');
  assert.equal(assess({ buyShare: 0.5 }).cls, 'y');
  assert.equal(combine([null, null]), null);
});

test('pushHist drops >6h-old and same-minute snapshots', async () => {
  const { pushHist } = (await runAllScripts(makeSandbox())).__obTest;
  const H = 3600e3, now = 10 * H;
  const h = pushHist([{ t: now - 7 * H, v: [] }, { t: now - 2 * H, v: [] }, { t: now - 20e3, v: [] }], { t: now, v: [] });
  assert.deepEqual([...h].map((x) => x.t), [now - 2 * H, now]);
});
