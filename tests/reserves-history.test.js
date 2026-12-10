// Bank-reserves backtest: data function + the stats behind its Backtest tab section. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/reserves-history.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000, d0 = Date.UTC(2015, 0, 1);
const iso = (i) => new Date(d0 + i * DAY).toISOString().slice(0, 10);
const N = 1200;
// BTC: steady climb with a 20% drop over days 300–310 (reserves rising, recovers) and days 800–810
// (reserves falling, keeps sliding until day 1000); a 5% dip at 500 is not a sharp drop
function btcAt(i) {
  let p = 1000 * Math.pow(1.001, i);
  if (i >= 300 && i < 310) p *= 1 - 0.022 * (i - 299); else if (i >= 310 && i < 340) p *= 0.78 + 0.22 * (i - 309) / 30;
  if (i >= 800 && i < 1000) p *= Math.max(0.5, 1 - 0.022 * (i - 799));
  if (i === 500) p *= 0.95;
  return Number(p.toFixed(2));
}
function payload() {
  const res = [];
  // weekly reserves from 2014: rising until day 600, falling after
  for (let w = -200; w * 7 < N; w++) res.push([iso(w * 7), w * 7 < 600 ? 2000 + w * 10 : 2000 + 86 * 10 - (w - 86) * 10]);
  const dates = [], px = [];
  for (let i = 0; i < N; i++) { dates.push(iso(i)); px.push(btcAt(i)); }
  return { res, btc: { dates, px }, spx: { dates: dates.filter((_, i) => i % 7 < 5), px: px.filter((_, i) => i % 7 < 5).map((v) => v / 3) } };
}

test('buildRes keeps 2001 on in $bn; series sorts and trims', () => {
  const rows = []; for (let i = 0; i < 400; i++) rows.push([iso(i * 7), 1234567]);
  const r = T.buildRes([['1999-01-06', 5], ...rows]);
  assert.equal(r.length, 400); assert.equal(r[0][1], 1234.6);
  assert.throws(() => T.buildRes(rows.slice(0, 10)), /too little history/);
  const s = T.series(new Map([['2014-01-02', 2], ['2012-05-01', 1], ['2013-01-01', 3]]), '2013-01-01');
  assert.deepEqual(s, { dates: ['2013-01-01', '2014-01-02'], px: [3, 2] });
});

test('handler: FRED + blockchain.com + Yahoo; prices optional; 502 when FRED is down', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const P = payload();
  let extrasDown = false, fredDown = false;
  global.fetch = async (url) => {
    let body = null;
    if (!fredDown && url.includes('WRESBAL')) body = 'date,v\n' + P.res.map(([d, v]) => d + ',' + v * 1000).join('\n');
    else if (!extrasDown && url.includes('GSPC')) body = JSON.stringify({ chart: { result: [{ timestamp: P.spx.dates.map((d) => Date.parse(d) / 1000 + 50000), indicators: { quote: [{ close: P.spx.px }] } }] } });
    else if (!extrasDown && url.includes('market-price')) body = JSON.stringify({ values: P.btc.dates.map((d, i) => ({ x: Date.parse(d) / 1000, y: P.btc.px[i] })) });
    return body == null ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
  T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.ok(b.res.length > 200); assert.equal(b.btc.dates.length, N); assert.equal(b.spx.dates.length, P.spx.dates.length);
  extrasDown = true; T._clearCache();
  const nb = JSON.parse((await fn.handler({})).body);
  assert.equal(nb.btc, undefined); assert.equal(nb.spx, undefined);
  fredDown = true; T._clearCache();
  assert.equal((await fn.handler({})).statusCode, 502);
});

test('rsStats: sharp drops, reserves direction known before the day, outcomes per horizon', async () => {
  const sb = await runAllScripts(makeSandbox());
  const P = payload(), S = sb.rsStats(P.res, P.btc, 'btc');
  assert.equal(S.ev.length, 2, 'one event per sharp drop, the 5% dip ignored');
  const [a, b] = S.ev;
  assert.equal(a.dir, 'rise'); assert.equal(b.dir, 'fall');
  assert.ok(a.drop <= -0.15 && a.i >= 306 && a.i < 312);
  assert.ok(a.out[90].ret > 0 && b.out[90].ret < 0);
  const U = sb.rsSummary(S, false);
  assert.equal(U.h[90].rise.up, 1); assert.equal(U.h[90].fall.n, 1); assert.equal(U.h[90].fall.up, 0);
  assert.ok(U.h[90].all.n > 1000 && U.h[90].all.share > 0.5);
  assert.equal(U.h[180].pending, 0);
});

test('rsRender draws both panels in the original style; toggles and horizon buttons redraw', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const el = (id) => sb.document.getElementById(id).innerHTML, t = sb.__rsTest;
  t.rsRender(JSON.parse(JSON.stringify(payload())));
  assert.match(el('rsNow'), /WRESBAL/);
  assert.match(el('rsBtc'), /เงินสำรองกำลังเพิ่ม|Reserves rising/);
  assert.match(el('rsBtc'), /<svg/); assert.match(el('rsSpx'), /<svg/);
  assert.match(el('rsBtc'), /stroke="#45d483"/); assert.match(el('rsBtc'), /stroke="#ff6577"/);
  assert.match(el('rsChecks'), /BTC/); assert.match(el('rsChecks'), /S&P 500/);
  assert.ok((el('rsPoints').match(/<li>/g) || []).length >= 5);
  t.view.btc = false; t.opt.h = 30; t.rsRender(JSON.parse(JSON.stringify(payload())));
  assert.equal(el('rsBtc'), ''); assert.doesNotMatch(el('rsChecks'), /BTC ·/);
  assert.match(el('rsSpx'), /30/);
  t.view.spx = false; t.rsRender(JSON.parse(JSON.stringify(payload())));
  assert.match(el('rsOff'), /เปิด BTC|Turn on/);
  t.view.btc = true; t.view.spx = true; t.opt.h = 90;
});

test('bank-reserves section is wired: cards, buttons, lazy load, nav button, Cloudflare route', () => {
  for (const id of ['btGrpRs', 'rsNow', 'rsToggles', 'rsHorizon', 'rsPeriod', 'rsBtc', 'rsSpx', 'rsChecks', 'rsPoints', 'rsNote']) assert.match(HTML, new RegExp('id="' + id + '"'));
  assert.match(HTML, /data-sec="btGrpRs"/);
  assert.match(HTML, /tabId === 'backtestTab' && typeof window\.btReservesActivate === 'function'/);
  assert.ok(HTML.indexOf('id="sfNote"') < HTML.indexOf('id="btGrpRs"'), 'after the SOFR backtest');
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'reserves-history': reservesHistory/);
});

test('rsStats: a Wednesday reserves level is only used from the Friday after (it comes out Thursday after the close)', async () => {
  const sb = await runAllScripts(makeSandbox());
  const P = payload(), S = sb.rsStats(P.res, P.btc, 'btc');
  // reserves weeks sit on days 0, 7, 14 …: on day 7·k + 1 the new level is not out yet, on day 7·k + 2 it is
  const k = 40, lvlAt = (w) => P.res.find((r) => r[0] === iso(w * 7))[1];
  assert.equal(S.lvl[7 * k], lvlAt(k - 1));
  assert.equal(S.lvl[7 * k + 1], lvlAt(k - 1));
  assert.equal(S.lvl[7 * k + 2], lvlAt(k));
});
