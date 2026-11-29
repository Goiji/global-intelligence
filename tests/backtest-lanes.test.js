// Shared event-lanes chart (js/backtest-lanes.js) and its use in the Hash Ribbons and SOFR sections. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000, d0 = Date.UTC(2018, 0, 1);
const iso = (i) => new Date(d0 + i * DAY).toISOString().slice(0, 10);

test('btLanes: outcomes per lane, baseline, pending, and the chart', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const n = 800, dates = [], px = [];
  // rises, except a slump from day 200 to 400
  for (let i = 0; i < n; i++) { dates.push(iso(i)); px.push(i < 3 ? null : i >= 200 && i < 400 ? 1000 - (i - 200) : 800 + i); }
  const events = [{ i: 100, lane: 0 }, { i: 160, lane: 0 }, { i: 210, lane: 1 }, { i: 500, lane: 0 }, { i: 790, lane: 1 }];
  const o = { dates, px, s0: 0, events, hs: [30, 90], h: 90, name: 'BTC', prefix: '$', ticks: [1000],
    lanes: [{ label: 'A lane', short: 'A' }, { label: 'B lane', short: 'B' }], title: 'T', sub: 'S' };
  const st = sb.btLaneStats(o, 90);
  assert.equal(JSON.stringify(st.t.map((t) => [t.up, t.n, t.all])), "[[2,3,3],[0,1,2]]");
  assert.equal(st.pending, 1);
  assert.ok(st.base > 0.5 && st.base < 1);
  const box = { innerHTML: '' };
  sb.btLanes(box, o);
  assert.match(box.innerHTML, /A lane/); assert.match(box.innerHTML, /B lane/);
  assert.match(box.innerHTML, /stroke="#45d483"/); assert.match(box.innerHTML, /stroke="#ff6577"/);
  assert.match(box.innerHTML, />\?<\/text>/, 'pending event marked with ?');
  assert.match(box.innerHTML, /ตัวอย่างน้อยเกินจะสรุป|too few cases/);
});

test('Hash Ribbons and SOFR sections have an event-lanes card, and the shared script loads first', () => {
  assert.match(HTML, /id="hrLanes"/); assert.match(HTML, /id="sfLanes"/);
  assert.ok(HTML.indexOf('id="hrChart"') < HTML.indexOf('id="hrLanes"') && HTML.indexOf('id="hrLanes"') < HTML.indexOf('id="hrSignals"'));
  assert.ok(HTML.indexOf('id="sfChart"') < HTML.indexOf('id="sfLanes"') && HTML.indexOf('id="sfLanes"') < HTML.indexOf('id="sfEps"'));
});
