// BTC crash days by weekday (js/backtest-crash.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

// flat price with a few planted falls; 2020-01-06 is a Monday
function series() {
  const dates = [], p = [];
  const start = Date.UTC(2020, 0, 1);
  for (let k = 0; k < 400; k++) { dates.push(new Date(start + k * 864e5).toISOString().slice(0, 10)); p.push(100); }
  const set = (d, v) => { p[dates.indexOf(d)] = v; };
  set('2020-01-06', 88);            // Mon: −12% in a day, back the next day
  set('2020-02-04', 65);            // Tue: −35% in a day
  // Fri–Sun slide: −5% a day, three days in a row (no single day reaches 10%)
  set('2020-03-06', 95); set('2020-03-07', 90.25); set('2020-03-08', 85.7375);
  return { dates, p };
}

test('crEvents / crStats: one-day and 7-day falls, weekdays, no double counting, year filter', async () => {
  const sb = await runAllScripts(makeSandbox());
  const t = sb.__crTest, P = series();
  assert.equal(t.wdOf('2020-01-06'), 0); assert.equal(t.wdOf('2020-01-12'), 6);
  const d1 = t.crEvents(P, 1, 0.10);
  assert.deepEqual(Array.from(d1, (e) => e.date), ['2020-01-06', '2020-02-04']);
  assert.equal(t.crEvents(P, 1, 0.30).length, 1);
  const w7 = t.crEvents(P, 7, 0.10);
  assert.deepEqual(Array.from(w7, (e) => e.date), ['2020-01-06', '2020-02-04', '2020-03-08']);
  assert.equal(w7[2].wd, 6); assert.equal(w7[2].from, '2020-03-05');
  const S = t.crStats(P, 1, 2020, 2020);
  assert.deepEqual(Array.from(S.rows[0].wd), [1, 1, 0, 0, 0, 0, 0]);
  assert.equal(S.rows[3].n, 1);
  assert.equal(t.crStats(P, 1, 2021, 2021).rows[0].n, 0);
});

test('crMerge uses blockchain.com before Binance and Binance closes after', async () => {
  const sb = await runAllScripts(makeSandbox());
  const t = sb.__crTest;
  const M = t.crMerge({ dates: ['2017-08-15', '2017-08-16', '2017-08-17'], btc: [1, 2, 3] },
    t.crParseKlines([[Date.UTC(2017, 7, 17), '0', '0', '0', '4300'], [Date.UTC(2017, 7, 18), '0', '0', '0', '4100']]));
  assert.deepEqual(Array.from(M.dates), ['2017-08-15', '2017-08-16', '2017-08-17', '2017-08-18']);
  assert.deepEqual(Array.from(M.p), [1, 2, 4300, 4100]);
  assert.equal(M.binanceFrom, '2017-08-17');
});

test('crRender fills the table, list, points and note; section is in the page and nav', async () => {
  const sb = await runAllScripts(makeSandbox());
  const t = sb.__crTest, el = (id) => sb.document.getElementById(id).innerHTML;
  const P = series(); P.binanceFrom = '2020-01-01';
  t.opt.y0 = 2011; t.opt.y1 = 2030;
  t.crRender(P);
  assert.equal((el('crTable').match(/<tr/g) || []).length, 5, 'header + 4 thresholds');
  assert.match(el('crTable'), /cr-top/);
  assert.match(el('crList'), /-35\.0%/);
  assert.match(el('crPoints'), /2 ครั้ง|2 times/);
  assert.match(el('crNote'), /Binance/);
  assert.equal(sb.document.getElementById('crYears').textContent, '2020 – 2021');
  assert.match(HTML, /data-sec="btGrpCr"/);
  assert.match(HTML, /id="btGrpCr"/);
  assert.match(HTML, /btCrashActivate\(\)/);
});

test('month view: counts by month and labels months', async () => {
  const sb = await runAllScripts(makeSandbox());
  const t = sb.__crTest, el = (id) => sb.document.getElementById(id).innerHTML;
  const P = series(); P.binanceFrom = '2020-01-01';
  const S = t.crStats(P, 1, 2020, 2020);
  assert.deepEqual(Array.from(S.rows[0].mo), [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  t.opt.by = 'mo'; t.opt.y0 = 2011; t.opt.y1 = 2030; t.crRender(P);
  assert.match(el('crTable'), /ม\.ค\.|Jan/); assert.match(el('crTable'), /ธ\.ค\.|Dec/);
  assert.match(el('crList'), /กุมภาพันธ์|February/);
  assert.match(el('crPoints'), /เดือน|in January/);
});
