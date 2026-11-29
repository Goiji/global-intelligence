// Yield curve (10Y-2Y) backtest: data function + the stats behind its Backtest tab section. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/yield-curve.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const D0 = Date.UTC(1990, 0, 1);
const iso = (i) => new Date(D0 + i * 86400000).toISOString().slice(0, 10);
const N = 7000;
// inversion A: days 1000-1299 and 1340-1399 (a 40-day gap, so one inversion), recession ~200 days after it ends;
// B: a 3-day dip at 3000 with no recession; C: 6500-6799, recent, so the recession window is still open
const spreadAt = (i) => (i >= 1000 && i < 1300) || (i >= 1340 && i < 1400) ? -0.5 : i >= 3000 && i < 3003 ? -0.04 : i >= 6500 && i < 6800 ? -1 : 1;
function inputs() {
  const daily = [], spx = [], btc = [], usrec = [];
  for (let i = 0; i < N; i++) { daily.push([iso(i), spreadAt(i)]); spx.push([iso(i), 100 * Math.exp(i / 3000)]); if (i >= 4000) btc.push([iso(i), 1000 + i]); }
  const recFrom = iso(1600).slice(0, 7);
  for (let y = 1989; y <= 2009; y++) for (let m = 1; m <= 12; m++) {
    const k = y + '-' + String(m).padStart(2, '0');
    const inRec = k >= recFrom && k < (+recFrom.slice(0, 4) + 1) + recFrom.slice(4);
    usrec.push([k + '-01', inRec ? 1 : 0]);
  }
  return { daily, spx, btc, usrec };
}

test('parseFredCsv skips blank and "." rows', () => {
  assert.deepEqual(T.parseFredCsv('observation_date,T10Y2Y\n2026-11-25,0.24\n2026-11-26,\n2026-11-27,.\n2026-11-28,-0.1\n'), [['2026-11-25', 0.24], ['2026-11-28', -0.1]]);
});

test('weekOf maps every day to the Friday ending its week', () => {
  assert.equal(T.weekOf('2026-11-27'), '2026-11-27');   // Friday
  assert.equal(T.weekOf('2026-11-23'), '2026-11-27');   // Monday
  assert.equal(T.weekOf('2026-11-28'), '2026-12-04');   // Saturday starts the next week
});

test('episodes merge dips that return within 120 days and keep the deepest point', () => {
  const { daily } = inputs();
  const E = T.episodes(daily);
  assert.equal(E.length, 3);
  assert.deepEqual([E[0].from, E[0].to], [iso(1000), iso(1400)]);
  assert.equal(E[0].low, -0.5);
  assert.deepEqual([E[1].from, E[1].to, E[1].days], [iso(3000), iso(3003), 3]);
  // still inverted on the last day → no end date
  const open = T.episodes(daily.map(([d, v], i) => [d, i > N - 10 ? -0.2 : v]));
  assert.equal(open[open.length - 1].to, null);
});

test('recessions come from USREC runs of 1', () => {
  assert.deepEqual(T.recessions([['2019-12-01', 0], ['2020-03-01', 1], ['2020-04-01', 1], ['2020-05-01', 0], ['2026-10-01', 1]]),
    [{ from: '2020-03', to: '2020-04' }, { from: '2026-10', to: '2026-10' }]);
});

test('handler builds weekly rows from FRED, Yahoo and blockchain.com; BTC optional; 502 when nothing', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const { daily, spx, btc, usrec } = inputs();
  const csv = (rows) => 'date,v\n' + rows.map((r) => r.join(',')).join('\n');
  const yahoo = { chart: { result: [{ timestamp: spx.map(([d]) => Date.parse(d) / 1000 + 50000), indicators: { quote: [{ close: spx.map((r) => r[1]) }] } }] } };
  const chain = { values: btc.map(([d, v]) => ({ x: Date.parse(d) / 1000, y: v })) };
  let btcDown = false;
  global.fetch = async (url) => {
    const body = url.includes('T10Y2Y') ? csv(daily) : url.includes('USREC') ? csv(usrec) : url.includes('GSPC') ? JSON.stringify(yahoo) : url.includes('market-price') && !btcDown ? JSON.stringify(chain) : null;
    return body == null ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
  T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.equal(b.weeks.length, b.spread.length); assert.equal(b.weeks.length, b.spx.length); assert.equal(b.weeks.length, b.btc.length);
  assert.equal(b.weeks.length, 1001);   // 7000 days touch 1001 Sat–Fri weeks
  assert.ok(b.weeks.every((w) => new Date(w + 'T00:00:00Z').getUTCDay() === 5));
  assert.equal(b.episodes.length, 3);
  assert.equal(b.recessions.length, 1);
  assert.equal(b.btc[0], null); assert.ok(b.btc[b.btc.length - 1] > 0);
  assert.deepEqual(b.latest, { date: iso(N - 1), spread: 1 });

  btcDown = true; T._clearCache();
  const nb = JSON.parse((await fn.handler({})).body);
  assert.ok(nb.btc.every((v) => v == null), 'chart still loads without BTC');

  global.fetch = async () => ({ ok: false, status: 503, text: async () => '' });
  T._clearCache();
  assert.equal((await fn.handler({})).statusCode, 502);
});

function payload() {
  const { daily, spx, btc, usrec } = inputs();
  return T.build(daily, usrec, spx, btc);
}

test('ycStats: recession matched to the inversion before it, leads in months, events and returns', async () => {
  const sb = await runAllScripts(makeSandbox());
  const D = JSON.parse(JSON.stringify(payload()));
  const S = sb.ycStats(D);
  assert.equal(S.eps.length, 3);
  const [A, B, C] = S.eps;
  assert.ok(A.rec, 'inversion A is followed by the recession');
  assert.equal(A.rec.from, iso(1600).slice(0, 7));
  assert.equal(A.leadStart, 20);   // Sep 1992 → May 1994
  assert.equal(A.leadEnd, 6);    // Nov 1993 → May 1994
  assert.equal(B.rec, null); assert.equal(B.waiting, false);
  assert.equal(C.rec, null); assert.equal(C.waiting, true);
  assert.equal(S.events.length, 6);
  assert.equal(S.events.map((e) => e.type).join(), 'inv,un,inv,un,inv,un');
  // S&P 500 grows steadily in this data, so every finished return is positive
  assert.ok(S.events[0].spx.every((x) => x > 0));
  assert.equal(S.events[0].btc, null, 'no BTC before it existed');
  assert.ok(S.events[4].btc, 'BTC returns once it exists');
  assert.equal(S.events[5].spx[3], null, 'a 2-year return that has not finished is left out');
  assert.equal(S.now.inverted, false);
  assert.equal(S.now.since, iso(6800));
  assert.ok(S.now.spxSince > 0);
  assert.ok(S.base.spx[2].n > S.base.btc[2].n);
});

test('ycRender fills the section and the toggles hide S&P 500 / BTC', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  sb.__ycTest.ycRender(JSON.parse(JSON.stringify(payload())));
  const el = (id) => sb.document.getElementById(id).innerHTML;
  assert.match(el('ycNow'), /10Y−2Y = \+1\.00%/);
  assert.match(el('ycEps'), /<tbody><tr/);
  assert.match(el('ycEvents'), /S&P 500/); assert.match(el('ycEvents'), />BTC</);
  assert.match(el('ycChart'), /<svg[\s\S]*#d4b26a[\s\S]*#f7931a/);
  assert.ok((sb.document.getElementById('ycPoints').innerHTML.match(/<li>/g) || []).length >= 5);
  const v = sb.__ycTest.view;
  v.btc = false; sb.__ycTest.ycRender(JSON.parse(JSON.stringify(payload())));
  assert.doesNotMatch(el('ycEvents'), />BTC</);
  assert.doesNotMatch(el('ycChart'), /#f7931a/);
  v.spx = false; sb.__ycTest.ycRender(JSON.parse(JSON.stringify(payload())));
  assert.match(el('ycEvents'), /Turn on|เปิด S&P 500/);
  assert.doesNotMatch(el('ycChart'), /stroke="#d4b26a"/);
  v.spx = true; v.btc = true;
});

test('yield curve section is wired: cards, toggles, lazy load, nav button, Cloudflare route', () => {
  for (const id of ['btGrpYc', 'ycNow', 'ycToggles', 'ycChart', 'ycEps', 'ycEvents', 'ycPoints', 'ycNote']) assert.match(HTML, new RegExp('id="' + id + '"'));
  assert.match(HTML, /data-sec="btGrpYc"/);
  assert.match(HTML, /data-k="spx"[\s\S]*data-k="btc"/);
  assert.match(HTML, /tabId === 'backtestTab' && typeof window\.btCurveActivate === 'function'/);
  assert.ok(HTML.indexOf('id="hrNote"') < HTML.indexOf('id="ycChart"'), 'after the Hash Ribbons backtest');
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'yield-curve': yieldCurve/);
});

test('with FRED_API_KEY the FRED API is used first, and the CSV is the fallback', async (t) => {
  const realFetch = global.fetch, realKey = process.env.FRED_API_KEY;
  t.after(() => { global.fetch = realFetch; if (realKey == null) delete process.env.FRED_API_KEY; else process.env.FRED_API_KEY = realKey; T._clearCache(); });
  process.env.FRED_API_KEY = 'k';
  const { daily, spx, usrec } = inputs();
  const yahoo = { chart: { result: [{ timestamp: spx.map(([d]) => Date.parse(d) / 1000 + 50000), indicators: { quote: [{ close: spx.map((r) => r[1]) }] } }] } };
  const seen = [];
  global.fetch = async (url) => {
    seen.push(url);
    const rows = url.includes('T10Y2Y') ? daily : usrec;
    const body = url.includes('api.stlouisfed.org') ? JSON.stringify({ observations: rows.map(([date, v]) => ({ date, value: String(v) })) })
      : url.includes('GSPC') ? JSON.stringify(yahoo) : null;
    return body == null ? { ok: false, status: 520, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
  T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.equal(b.episodes.length, 3);
  assert.ok(seen.some((u) => u.includes('api.stlouisfed.org') && u.includes('series_id=T10Y2Y') && u.includes('api_key=k')));
  assert.ok(!seen.some((u) => u.includes('fredgraph.csv')));
  assert.deepEqual(T.parseFredJson('{"observations":[{"date":"2026-01-02","value":"."},{"date":"2026-01-05","value":"0.5"}]}'), [['2026-01-05', 0.5]]);
});
