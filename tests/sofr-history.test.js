// SOFR − IORB backtest: data function + the stats behind its Backtest tab section. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/sofr-history.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000, d0 = Date.UTC(2018, 3, 2);
const iso = (i) => new Date(d0 + i * DAY).toISOString().slice(0, 10);
const N = 1500, SWITCH = 1200;
// spread: +2 bp normally; a 3-day squeeze at 300 (peak +300), a two-part one at 700/705 (same episode), and +12 at 1400
const sofrAt = (i) => 2 + (i >= 300 && i < 303 ? (i === 301 ? 3 : 0.2) : i === 700 || i === 705 ? 0.15 : i === 1400 ? 0.12 : 0.02);
function rows() {
  const sofr = [], ioer = [], iorb = [];
  for (let i = 0; i < N; i++) { sofr.push([iso(i), Number(sofrAt(i).toFixed(4))]); if (i < SWITCH) ioer.push([iso(i), 2]); else iorb.push([iso(i), 2]); }
  return { sofr, ioer, iorb };
}
function payload() {
  const { sofr, ioer, iorb } = rows(), d = T.build(sofr, ioer, iorb);
  d.spx = d.dates.map((_, i) => 3000 + i); d.btc = d.dates.map((_, i) => (i < 10 ? null : 8000 + 10 * i));
  return d;
}

test('build joins SOFR with IOER before IORB began and IORB after, in bp', () => {
  const d = payload();
  assert.equal(d.dates.length, N);
  assert.equal(d.iorbFrom, iso(SWITCH));
  assert.equal(d.spread[0], 2); assert.equal(d.spread[301], 300); assert.equal(d.spread[1400], 12);
  assert.throws(() => T.build(rows().sofr.slice(0, 10), [], []), /too little history/);
});

test('handler: FRED + Yahoo + blockchain.com; S&P 500 and BTC optional; 502 when FRED is down', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const { sofr, ioer, iorb } = rows();
  const csv = (r) => 'date,v\n' + r.map((x) => x.join(',')).join('\n');
  let extrasDown = false, fredDown = false;
  global.fetch = async (url) => {
    let body = null;
    if (!fredDown && url.includes('id=SOFR')) body = csv(sofr);
    else if (!fredDown && url.includes('id=IOER')) body = csv(ioer);
    else if (!fredDown && url.includes('id=IORB')) body = csv(iorb);
    else if (!extrasDown && url.includes('GSPC')) body = JSON.stringify({ chart: { result: [{ timestamp: sofr.map(([d]) => Date.parse(d) / 1000 + 50000), indicators: { quote: [{ close: sofr.map((_, i) => 3000 + i) }] } }] } });
    else if (!extrasDown && url.includes('market-price')) body = JSON.stringify({ values: sofr.map(([d], i) => ({ x: Date.parse(d) / 1000, y: 9000 + i })) });
    return body == null ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
  T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.equal(b.spread.length, N); assert.equal(b.spx.length, N); assert.equal(b.btc.length, N);
  extrasDown = true; T._clearCache();
  const nr = await fn.handler({}), nb = JSON.parse(nr.body);
  assert.equal(nb.spx, undefined); assert.equal(nb.btc, undefined);
  assert.match(nr.headers['Cache-Control'], /s-maxage=600/, 'no BTC → short cache, retried soon');
  fredDown = true; T._clearCache();
  assert.equal((await fn.handler({})).statusCode, 502);
});

test('sfStats: episodes at +10 bp, merged within 10 business days, returns after the start', async () => {
  const sb = await runAllScripts(makeSandbox());
  const S = sb.sfStats(JSON.parse(JSON.stringify(payload())));
  assert.equal(S.eps.length, 3);
  const [a, b, c] = S.eps;
  assert.deepEqual([a.from, a.to, a.hot, a.peak, a.peakAt], [iso(300), iso(302), 3, 300, iso(301)]);
  assert.equal(a.iorb, false); assert.equal(c.iorb, true);
  assert.deepEqual([b.from, b.to, b.hot], [iso(700), iso(705), 2]);
  assert.ok(a.spx.fwd.every((x) => x > 0)); assert.ok(a.btc.fwd[0] > 0);
  assert.equal(c.spx.fwd[3], null, 'a 1-year return that has not finished is left out');
  assert.equal(S.zones.length, 4);
  assert.equal(S.zones[1].days + S.zones[2].days + S.zones[3].days, N);
  assert.equal(S.now.spread, 2); assert.equal(S.now.level, 1);
});

test('sfRender fills the section and the toggles hide S&P 500 / BTC', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const el = (id) => sb.document.getElementById(id).innerHTML, v = sb.__sfTest.view;
  sb.__sfTest.sfRender(JSON.parse(JSON.stringify(payload())));
  assert.match(el('sfNow'), /SOFR − IORB = \+2 bp/);
  assert.match(el('sfEps'), /\+300 bp/);
  assert.match(el('sfZones'), /S&P 500/); assert.match(el('sfZones'), />BTC</);
  assert.match(el('sfChart'), /stroke="#d4b26a"/); assert.match(el('sfChart'), /stroke="#f7931a"/);
  assert.ok((sb.document.getElementById('sfPoints').innerHTML.match(/<li>/g) || []).length >= 4);
  v.btc = false; sb.__sfTest.sfRender(JSON.parse(JSON.stringify(payload())));
  assert.doesNotMatch(el('sfZones'), />BTC</); assert.doesNotMatch(el('sfChart'), /stroke="#f7931a"/);
  v.spx = false; sb.__sfTest.sfRender(JSON.parse(JSON.stringify(payload())));
  assert.match(el('sfZones'), /Turn on|เปิด S&P 500/);
  assert.match(el('sfEps'), /\+300 bp/, 'episodes still listed with both assets off');
  v.spx = true; v.btc = true;
});

test('SOFR section is wired: cards, toggles, lazy load, nav button, Cloudflare route', () => {
  for (const id of ['btGrpSf', 'sfNow', 'sfToggles', 'sfChart', 'sfEps', 'sfZones', 'sfPoints', 'sfNote']) assert.match(HTML, new RegExp('id="' + id + '"'));
  assert.match(HTML, /data-sec="btGrpSf"/);
  assert.match(HTML, /tabId === 'backtestTab' && typeof window\.btSofrActivate === 'function'/);
  assert.ok(HTML.indexOf('id="ycNote"') < HTML.indexOf('id="sfChart"'), 'after the yield-curve backtest');
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'sofr-history': sofrHistory/);
});
