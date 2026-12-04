// BTC cycle timing backtest (js/backtest-cycle.js): highs/lows, day counts, projections, rendering. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

// daily prices, log-linear between the real turning points
const KNOTS = [['2010-08-18', 0.07], ['2011-06-11', 33.8], ['2011-11-22', 2.3], ['2012-11-28', 12], ['2013-12-05', 1136.9], ['2015-01-15', 172], ['2016-07-09', 650], ['2017-12-17', 19279.9],
  ['2018-12-16', 3231.91], ['2020-05-11', 8600], ['2021-11-09', 67562.17], ['2022-11-22', 15759.61], ['2024-04-20', 64000], ['2025-10-07', 124776.68], ['2026-07-01', 58534.28], ['2026-12-03', 58889]];
const dn = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
function payload() {
  const dates = [], btc = [], spx = [], gold = [];
  for (let k = 0; k < KNOTS.length - 1; k++) {
    const [a, pa] = KNOTS[k], [b, pb] = KNOTS[k + 1], da = dn(a), db = dn(b);
    for (let d = da; d < db || (k === KNOTS.length - 2 && d === db); d++) {
      const f = (d - da) / (db - da), p = Math.exp(Math.log(pa) + f * (Math.log(pb) - Math.log(pa)));
      dates.push(new Date(d * 864e5).toISOString().slice(0, 10)); btc.push(p);
      spx.push(1000 + (d - dn('2010-08-18')) * 0.6); gold.push(1200 + (d - dn('2010-08-18')) * 0.3);
    }
  }
  return { dates, btc, spx, gold };
}

test('cyStats: finds each high and low, counts the days, projects from this cycle', async () => {
  const sb = await runAllScripts(makeSandbox());
  const S = sb.__cyTest.cyStats(payload());
  assert.equal(S.cycles.map((c) => c.bottom.date).join(), ['2011-11-22', '2015-01-15', '2018-12-16', '2022-11-22'].join());
  assert.equal(S.cycles.map((c) => c.prevTop.date).join(), ['2011-06-11', '2013-12-05', '2017-12-17', '2021-11-09'].join());
  assert.equal(S.cycles[3].nextTop.date, '2025-10-07');
  assert.equal(S.ref.map((c) => c.topToBot).join(), [406, 364, 378].join());
  assert.equal(S.ref.map((c) => c.botToTop).join(), [1067, 1059, 1050].join());
  assert.equal(S.R.topToBot.min, 364); assert.equal(S.R.topToBot.max, 406);
  assert.equal(S.cycles[0].early, true);
  assert.equal(S.now.top.date, '2025-10-07'); assert.equal(S.now.low.date, '2026-07-01');
  assert.equal(S.now.dayFromTop, 422);
  assert.equal(S.proj.bottom.status, 'past');
  assert.equal(S.proj.nextTop.from, '2029-05-16'); assert.equal(S.proj.nextTop.to, '2029-06-02');
  assert.equal(S.proj.spans[210].date, '2027-01-27'); assert.equal(S.proj.spans[210].done, false);
  assert.ok(S.proj.spans[427].pLo > S.now.low.p && S.proj.spans[427].pHi > S.proj.spans[427].pLo);
  assert.ok(S.R.span[210].spx && S.R.span[210].gold, 'S&P 500 and gold measured over the same days');
  // the 2011 cycle's +730d return exists; this cycle's +210d does not yet
  assert.ok(S.cycles[0].r[730].btc > 0); assert.equal(S.now.r[210].btc, null);
});

test('cyRender: now box, tiles, charts, tables, points; span, anchor and asset toggles', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const el = (id) => sb.document.getElementById(id).innerHTML, t = sb.__cyTest;
  t.cyRender(payload());
  assert.match(el('cyNow'), /422 วัน|422 days/);
  assert.match(el('cyProj'), /cy-tile bot/); assert.match(el('cyProj'), /cy-tile span/); assert.match(el('cyProj'), /cy-tile nexthi/);
  assert.match(el('cyChart'), /<svg/); assert.match(el('cyChart'), /fill="#45d483"/); assert.match(el('cyChart'), /H\?/);
  assert.match(el('cyOver'), /<svg/); assert.match(el('cyOverLeg'), /รอบนี้|This cycle/);
  assert.equal((el('cyCycles').match(/<tr/g) || []).length, 1 + 4 + 1 + 1, 'header + 4 cycles + this cycle + range');
  assert.match(el('cySpanTbl'), /S&P 500/); assert.match(el('cySpanTbl'), /อีก \d+ วัน|in \d+ days/);
  assert.match(el('cyPoints'), /406|364/);
  assert.match(el('cyNote'), /blockchain\.com/);
  t.opt.h = 730; t.opt.anchor = 'bottom'; t.cyRender(payload());
  assert.match(el('cySpanTbl'), /2 ปี|2 years/); assert.match(el('cyOverLeg'), /ระยะที่เลือก|chosen span/);
  t.view.btc = false; t.view.spx = false; t.view.gold = false; t.cyRender(payload());
  assert.match(el('cySpanTbl'), /เปิด S&P 500|Turn on/);
  t.view.btc = true; t.view.spx = true; t.view.gold = true; t.opt.h = 210; t.opt.anchor = 'top';
});

test('cycle section is wired: ids, nav, lazy load', () => {
  ['btGrpCy', 'cyNow', 'cyProj', 'cySpan', 'cyChart', 'cyAnchor', 'cyOver', 'cyOverLeg', 'cyCycles', 'cyToggles', 'cySpanTbl', 'cyPoints', 'cyNote', 'cyStatus'].forEach((id) => assert.match(HTML, new RegExp('id="' + id + '"'), id));
  assert.match(HTML, /data-sec="btGrpCy"/);
  assert.match(HTML, /btCycleActivate\(\)/);
});

test('live exchange candles: this cycle uses intraday high / low and today\'s price, line runs to today', async () => {
  const sb = await runAllScripts(makeSandbox());
  const t = sb.__cyTest, D = payload();
  // Binance kline rows since the halving: same path, a spike top and a lower low after blockchain.com's last day
  const rows = [];
  for (let d = dn('2024-04-20'); d <= dn('2026-12-04'); d++) {
    const s = new Date(d * 864e5).toISOString().slice(0, 10), i = D.dates.indexOf(s), c = i >= 0 ? D.btc[i] : 52000;
    const h = s === '2025-10-06' ? 126200 : c * 1.01, l = s === '2026-12-04' ? 50727 : c * 0.99;
    rows.push([d * 864e5, String(c), String(h), String(l), String(c), '1']);
  }
  const live = t.cyParseKlines(rows);
  assert.equal(live[0].date, '2024-04-20');
  const S = t.cyStats(D, live);
  assert.equal(S.live, true);
  assert.equal(S.now.top.date, '2025-10-06'); assert.equal(S.now.top.p, 126200);
  assert.equal(S.now.low.date, '2026-12-04'); assert.equal(S.now.low.p, 50727);
  assert.equal(S.now.lastP, 52000); assert.equal(S.last, '2026-12-04');
  assert.equal(S.proj.nextTop.from, '2029-10-18');
  // past cycles keep the daily series
  assert.equal(S.cycles[3].bottom.date, '2022-11-22');
  sb.window.btHover = null;
  t.cyRender(D, live);
  assert.match(sb.document.getElementById('cyNow').innerHTML, /\$50,727/);
  assert.match(sb.document.getElementById('cyNow').innerHTML, /ทุก 5 นาที|every 5 minutes/);
  assert.equal(t.cyStats(D, []).now.low.date, '2026-07-01', 'no candles → daily average as before');
});
