// Indicator hit-rate section (js/backtest-hits.js) and its data function. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');
const fn = require('../netlify/functions/indicator-history.js').__test;

const W0 = Date.UTC(2010, 0, 1);   // a Friday
const wk = (i) => new Date(W0 + i * 7 * 86400000).toISOString().slice(0, 10);

test('indicator-history: Saturday-to-Friday weeks, holiday carry, Pi Cycle crosses', () => {
  assert.equal(fn.weekOf('2026-11-27'), '2026-11-27');
  assert.equal(fn.weekOf('2026-11-28'), '2026-12-04');
  const btc = [], vix = [];
  for (let i = 0; i < 300; i++) btc.push([wk(i), 100 + i]);
  for (let i = 0; i < 300; i += 3) vix.push([wk(i), 20]);   // every third week only
  const out = fn.build({ btc, vix });
  assert.equal(out.weeks[0], '2003-01-03');
  const k = out.weeks.indexOf(wk(1));
  assert.equal(out.btc[k], 101);
  assert.equal(out.vix[k], 20, 'a missing week carries the last value');
  assert.equal(out.from.btc, wk(0));
  // daily prices: flat, then a steep rally makes the 111-day line cross 2× the 350-day line
  const daily = [];
  for (let i = 0; i < 900; i++) daily.push([new Date(W0 + i * 86400000).toISOString().slice(0, 10), i < 600 ? 100 : 100 * Math.pow(1.02, i - 600)]);
  const p = fn.piDaily(daily);
  assert.ok(p.length > 400);
  const cross = p.findIndex((r) => r[2] === 0);
  assert.ok(cross > 0 && p[cross][1] >= 1 && p[cross - 1][1] < 1);
  assert.equal(p[p.length - 1][2], p.length - 1 - cross);
});

test('hit rate: votes from the asset tilt RULES, base rate, edge, runs', async () => {
  const sb = await runAllScripts(makeSandbox());
  const T = sb.window.__ihTest, RULES = sb.window.__allocTest.RULES;
  const tests = T.ihTests(RULES);
  const keys = (a) => tests.filter((t) => t.asset === a).map((t) => t.key + ':' + t.col).join(',');
  assert.match(keys('btc'), /ry:now/); assert.match(keys('btc'), /pi:now/); assert.match(keys('btc'), /dvol:next/);
  assert.match(keys('spx'), /curve:now/); assert.doesNotMatch(keys('spx'), /pi:/);
  const miss = T.ihMissing(RULES);
  assert.ok(miss.btc.some((r) => r.key === 'score') && miss.spx.some((r) => r.key === 'ism'));

  // 200 weeks; VIX calm (<20) in the first half and panicky (≥30) in the second; S&P rises in the first half, falls after
  const n = 200, weeks = [], spx = [], vix = [];
  for (let i = 0; i < n; i++) { weeks.push(wk(i)); vix.push(i < 100 ? 15 : 35); spx.push(i < 100 ? 1000 + i * 10 : 2000 - (i - 100) * 5); }
  const D = { weeks, spx, vix };
  const t = tests.find((x) => x.key === 'vix' && x.col === 'now' && x.asset === 'spx');
  assert.equal(T.ihVote(D, t, 10), 1); assert.equal(T.ihVote(D, t, 150), -1);
  const s = T.ihStat(D, t, 4);
  assert.equal(s.n, 196);
  // up signals: weeks 0..99 — right until week 98 (week 99 looks past the peak)
  assert.equal(s.up.n, 100); assert.equal(s.up.runs, 1);
  assert.equal(s.up.hit, 0.99);
  assert.equal(s.down.n, 96); assert.equal(s.down.hit, 1);
  assert.ok(Math.abs(s.base - 99 / 196) < 1e-9);
  assert.ok(s.edge > 0.3, 'far better than normal');
  assert.equal(s.thin, true, 'only 2 stretches → too few to tell');
  assert.equal(T.ihToday(D, t), -1);

  // the "1-month direction" column needs the value 4 weeks earlier
  const tn = tests.find((x) => x.key === 'vix' && x.col === 'next' && x.asset === 'spx');
  assert.equal(T.ihVote(D, tn, 2), null);
  assert.equal(T.ihVote(D, tn, 10), 0);
});

test('hit rate: DVOL daily → weekly merge, and the cards render', async () => {
  const sb = await runAllScripts(makeSandbox());
  const T = sb.window.__ihTest;
  const n = 300, weeks = [], btc = [], spx = [], pi = [], piCross = [];
  for (let i = 0; i < n; i++) { weeks.push(wk(i)); btc.push(100 * (1 + 0.3 * Math.sin(i / 9)) + i); spx.push(1000 + i); pi.push(i % 40 < 6 ? 0.95 : 0.5); piCross.push(null); }
  const D = T.ihMergeDvol({ weeks, btc, spx, pi, piCross }, { dates: [wk(5), new Date(W0 + 6 * 7 * 86400000 - 86400000).toISOString().slice(0, 10)], dvol: [60, 85] });
  assert.equal(D.dvol[5], 60); assert.equal(D.dvol[6], 85); assert.equal(D.dvol[7], null);
  const box = sb.document.getElementById('ihPanels');
  T.setData(D, 13); T.render();
  assert.match(box.innerHTML, /class="ih-tile/);
  assert.match(box.innerHTML, /Pi Cycle Top/);
  assert.match(box.innerHTML, /class="ih-ring/);
  assert.match(box.innerHTML, /ไม่มีเกณฑ์ชี้ขึ้น|no up rule/, 'Pi Cycle only warns'); assert.match(box.innerHTML, /เมื่อ เส้นแดงสูงถึง 90%/);
  assert.match(box.innerHTML, /ยังวัดไม่ได้|Not testable yet/);
  assert.doesNotMatch(box.innerHTML, /NaN|undefined/);
});

test('Backtest tab: hit-rate section comes first, with subnav, toggles and a tooltip', () => {
  assert.ok(HTML.indexOf('id="btGrpIh"') > 0 && HTML.indexOf('id="btGrpIh"') < HTML.indexOf('id="btGrpSpx"'));
  assert.match(HTML, /data-sec="btGrpIh"/);
  assert.match(HTML, /id="ihToggles"/); assert.match(HTML, /id="ihHorizon"/);
  assert.match(HTML, /btHitsActivate/);
  const card = HTML.slice(HTML.indexOf('id="ih"'), HTML.indexOf('id="btGrpSpx"'));
  assert.match(card, /class="tip-btn"/);
  assert.match(card, / · /);
});

test('hit rate: Fed net liquidity merges by week and needs 13 weeks of history for its level reading', async () => {
  const sb = await runAllScripts(makeSandbox());
  const T = sb.window.__ihTest, RULES = sb.window.__allocTest.RULES;
  const weeks = [], nlv = [];
  for (let i = 0; i < 40; i++) { weeks.push(wk(i)); nlv.push(5000 + i * 100); }
  const D = T.ihMergeNl({ weeks, btc: weeks.map((_, i) => 100 + i) }, { weeks, nl: nlv });
  assert.equal(D.nl[3], 5300);
  const t = T.ihTests(RULES).find((x) => x.key === 'nl' && x.col === 'now' && x.asset === 'btc');
  assert.ok(t, 'net liquidity is tested');
  assert.equal(T.ihVote(D, t, 5), null);
  assert.equal(T.ihVote(D, t, 20), 1);
});

test('hit rate: each card names its kind next to the title (level / 1-month change)', async () => {
  const sb = await runAllScripts(makeSandbox());
  const T = sb.window.__ihTest;
  const n = 120, weeks = [], btc = [], hy = [];
  for (let i = 0; i < n; i++) { weeks.push(wk(i)); btc.push(100 + i); hy.push(i % 20 < 10 ? 3 : 6); }
  T.setData({ weeks, btc, hy }, 4); T.render();
  const html = sb.document.getElementById('ihPanels').innerHTML;
  assert.match(html, /class="ih-tag now">(ดูว่าสูงหรือต่ำ|high or low\?)</);
  assert.match(html, /class="ih-tag next">(ดูว่าขยับเร็วแค่ไหน|moving fast\?)</);
});
