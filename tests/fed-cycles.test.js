// Fed first hike / first cut backtest: data function + the stats behind its Backtest tab section. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/fed-cycles.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

test('firstMoves: a change opposite to the previous one starts a cycle; same-direction moves do not', () => {
  const rows = [['2008-12-16', 0.25], ['2015-12-17', 0.5], ['2016-12-15', 0.75], ['2018-12-20', 2.5], ['2019-08-01', 2.25], ['2019-09-19', 2], ['2020-03-16', 0.25], ['2022-03-17', 0.5], ['2023-07-27', 5.5], ['2024-09-19', 5]];
  const fm = T.firstMoves(T.changes(rows), -1);
  assert.deepEqual(fm.map((e) => e.month + ' ' + e.type), ['2015-12 hike', '2019-07 cut', '2022-03 hike', '2024-09 cut']);
  assert.equal(T.firstMoves(T.changes([['2020-01-01', 1], ['2020-02-01', 1], ['2020-03-01', 0.5]]), -1).length, 0);
  // the fixed list alternates hike / cut and ends before DFEDTARU starts
  T.LIST.forEach((e, i) => { if (i) assert.notEqual(e.type, T.LIST[i - 1].type, e.month); });
  assert.ok(T.LIST[T.LIST.length - 1].month < '2009-01');
});

test('helpers: monthly averages, gold csv, month list', () => {
  const m = T.monthlyAvg([['2020-01-02', 10], ['2020-01-31', 20], ['2020-02-03', 5]]);
  assert.equal(m.get('2020-01'), 15); assert.equal(m.get('2020-02'), 5);
  const g = T.parseGold('Date,Price\n1980-01,675.0\n1980-02,665\nbad,1\n');
  assert.equal(g.size, 2); assert.equal(g.get('1980-01'), 675);
  assert.deepEqual(T.monthsBetween('1999-11', '2000-02'), ['1999-11', '1999-12', '2000-01', '2000-02']);
});

// FRED + Yahoo + blockchain.com + datahub stubs from 1979 to Nov 2026
function stubs() {
  const months = T.monthsBetween('1979-01', '2026-11');
  const csv = (rows) => 'date,v\n' + rows.map(([d, v]) => d + ',' + v).join('\n');
  const ff = months.map((m, i) => [m + '-01', 5 + 3 * Math.sin(i / 20)]);
  const tgt = [['2008-12-16', 0.25], ['2015-12-17', 0.5], ['2018-12-20', 2.5], ['2019-08-01', 2.25], ['2020-03-16', 0.25], ['2022-03-17', 0.5], ['2023-07-27', 5.5], ['2024-09-19', 5], ['2026-09-17', 5.25]];
  const days = []; for (let ms = Date.UTC(1979, 0, 2); ms < Date.UTC(2026, 10, 28); ms += 86400000 * 3) days.push(ms);
  return {
    async fetch(url) {
      let body = null;
      const id = (/(?:id=|series_id=)([A-Z0-9]+)/.exec(url) || [])[1];
      if (id === 'FEDFUNDS') body = csv(ff.slice(0, -1));
      else if (id === 'GS2') body = csv(ff.map(([d, v]) => [d, v - 0.3]));
      else if (id === 'USREC') body = csv(months.map((m) => [m + '-01', m >= '2001-03' && m <= '2001-11' ? 1 : 0]));
      else if (id === 'DFEDTARU') body = csv(tgt);
      else if (url.includes('GSPC')) body = JSON.stringify({ chart: { result: [{ timestamp: days.map((d) => d / 1000 + 50000), indicators: { quote: [{ close: days.map((_, i) => 100 + i / 10) }] } }] } });
      else if (url.includes('market-price')) body = JSON.stringify({ values: days.filter((d) => d > Date.UTC(2010, 7, 1)).map((d, i) => ({ x: d / 1000, y: 1 + i })) });
      else if (url.includes('gold-prices')) body = 'Date,Price\n' + months.slice(0, -1).map((m, i) => m + ',' + (300 + i)).join('\n');
      return body == null ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => body };
    }
  };
}

test('handler: monthly arrays from 1979, fixed list + DFEDTARU cycles, prices optional', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const S = stubs(); global.fetch = S.fetch; T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.equal(b.months[0], '1979-01');
  ['ff', 'y2', 'rec', 'spx', 'gold', 'btc'].forEach((k) => assert.equal(b[k].length, b.months.length, k));
  assert.equal(b.btc[b.months.indexOf('2010-01')], null); assert.ok(b.btc[b.btc.length - 1] > 1);
  const ev = b.events.map((e) => e.month + ' ' + e.type);
  assert.ok(ev.includes('1980-05 cut') && ev.includes('2015-12 hike') && ev.includes('2024-09 cut') && ev.includes('2026-09 cut') === false);
  assert.ok(ev.includes('2026-09 hike'), 'a new cycle found in DFEDTARU');
  assert.equal(b.latest.target, 5.25);
  // DFEDTARU down → the fallback list; FRED FEDFUNDS down → 502
  global.fetch = async (url) => (/DFEDTARU|GSPC|gold|market-price/.test(url) ? { ok: false, status: 503, text: async () => '' } : S.fetch(url)); T._clearCache();
  const nb = JSON.parse((await fn.handler({})).body);
  assert.equal(nb.spx, undefined); assert.equal(nb.gold, undefined);
  assert.ok(nb.events.some((e) => e.month === '2022-03' && e.type === 'hike'));
  global.fetch = async () => ({ ok: false, status: 503, text: async () => '' }); T._clearCache();
  assert.equal((await fn.handler({})).statusCode, 502);
});

// a payload where prices rise steadily but fall for 12 months after cuts that came with a recession
function payload() {
  const months = T.monthsBetween('1979-01', '2026-11'), n = months.length;
  const events = T.LIST.concat([{ month: '2015-12', type: 'hike' }, { month: '2019-07', type: 'cut' }, { month: '2022-03', type: 'hike' }, { month: '2024-09', type: 'cut' }, { month: '2026-09', type: 'hike' }]);
  const recM = new Set(['1980-05', '1981-11', '2001-01', '2007-09', '2019-07'].map((m) => months.indexOf(m) + 3));
  const rec = months.map((_, i) => (recM.has(i) ? 1 : 0));
  const spx = []; let p = 100;
  for (let i = 0; i < n; i++) { const bad = [...recM].some((r) => i > r - 3 && i <= r + 9); p *= bad ? 0.98 : 1.008; spx.push(+p.toFixed(2)); }
  const btc = spx.map((v, i) => (months[i] >= '2010-08' ? v * 10 : null));
  return { months, ff: months.map(() => 4), y2: months.map((_, i) => 4 - i / 1000), rec, spx, gold: spx.map((v) => v * 3), btc, events, partial: true, latest: { month: '2026-10', ff: 3.9, target: 4 } };
}

test('fcStats: returns from monthly averages, recession split, baseline, unfinished cycles left out', async () => {
  const sb = await runAllScripts(makeSandbox());
  const S = sb.fcStats(payload());
  const e = (m) => S.ev.find((x) => x.month === m);
  assert.equal(e('2001-01').rec, true); assert.equal(e('1995-07').rec, false); assert.equal(e('2026-09').rec, null);
  assert.ok(e('2001-01').r.spx[12] < 0 && e('1995-07').r.spx[12] > 0);
  assert.equal(e('2026-09').r.spx[3], null, 'Nov 2026 is still running'); assert.equal(e('2026-09').full, false);
  assert.equal(S.groups.spx.cutRec[12].n, 5); assert.equal(S.groups.spx.cutRec[12].up, 0);
  assert.equal(S.groups.spx.cutNo[12].up, S.groups.spx.cutNo[12].n);
  assert.ok(S.base.spx[12].n > 500); assert.equal(S.from.btc, '2010-08');
  assert.ok(S.groups.btc.hike[12].n <= 3);
  assert.ok(e('1995-07').y2 < 0);
  assert.equal(S.now.ev.month, '2026-09');
});

test('fcRender: now box, summary, chart with ▲▼ markers, cycle table, points; asset toggles and horizon', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const el = (id) => sb.document.getElementById(id).innerHTML, t = sb.__fcTest;
  t.fcRender(payload());
  assert.match(el('fcNow'), /รอบขึ้นดอกเบี้ย|hiking cycle/); assert.match(el('fcNow'), /ยังไม่ครบ 12 เดือน|not 12 months old/);
  assert.match(el('fcSum'), /ไม่มี recession|no recession/); assert.match(el('fcSum'), /ทุกเดือน|Every month/);
  assert.match(el('fcSum'), /ทองคำ|Gold/); assert.match(el('fcSum'), /BTC/);
  assert.match(el('fcChart'), /<svg/); assert.match(el('fcChart'), /fill="#ff6577"/); assert.match(el('fcChart'), /fill="#45d483"/);
  assert.equal((el('fcEvents').match(/<tr>/g) || []).length, 1 + 22, 'header + every cycle');
  assert.match(el('fcPoints'), /ตัวอย่างน้อยมาก|Very small sample/);
  t.opt.h = 3; t.fcRender(payload());
  assert.match(el('fcSum'), /อีก 3 เดือน|3 months later/);
  t.view.spx = false; t.view.gold = false; t.view.btc = false; t.fcRender(payload());
  assert.match(el('fcSum'), /เปิด S&P 500, ทองคำ หรือ BTC|Turn on/);
  t.view.spx = true; t.view.gold = true; t.view.btc = true; t.opt.h = 12;
});

test('Fed first-move section is wired: ids, nav, lazy load, Cloudflare route', () => {
  ['btGrpFc', 'fcNow', 'fcToggles', 'fcHorizon', 'fcSum', 'fcChart', 'fcEvents', 'fcPoints', 'fcNote'].forEach((id) => assert.match(HTML, new RegExp('id="' + id + '"'), id));
  assert.match(HTML, /data-sec="btGrpFc"/);
  assert.match(HTML, /btFedActivate\(\)/);
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'fed-cycles': fedCycles/);
});
