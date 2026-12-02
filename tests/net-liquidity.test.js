// Fed net liquidity: shared join, Overview tile data (markets), backtest data function and the
// Backtest tab section, plus its asset-tilt vote. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { netLiqWeekly, changeOver } = require('../netlify/lib/net-liquidity.js');
const fn = require('../netlify/functions/netliq-history.js');
const markets = require('../netlify/functions/markets.js').__test;
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const wed0 = Date.UTC(2002, 11, 18);   // first WALCL Wednesday

// N weekly Wednesdays: balance sheet rises then falls; TGA flat; RRP daily from week 8
function fred(N) {
  const walcl = [], tga = [], rrp = [];
  for (let w = 0; w < N; w++) {
    const d = wed0 + w * 7 * DAY;
    walcl.push([iso(d), (w < N / 2 ? 1000 + w * 10 : 1000 + N * 5 - (w - N / 2) * 10) * 1000]);
    tga.push([iso(d), 100 * 1000]);
    if (w >= 8) for (let k = 0; k < 7; k++) if ((k + 3) % 7 < 5) rrp.push([iso(d + k * DAY), 50]);
  }
  return { walcl, tga, rrp };
}

test('netLiqWeekly: WALCL − TGA − RRP in $bn; RRP is 0 before its first day; weeks with no TGA are skipped', () => {
  const F = fred(20);
  const rows = netLiqWeekly(F.walcl, F.tga.filter((_, i) => i !== 3), F.rrp);
  assert.equal(rows.length, 19);
  assert.deepEqual(rows[0], { date: '2002-12-18', value: 900, walcl: 1000, tga: 100, rrp: 0 });
  const w10 = rows.find((r) => r.date === iso(wed0 + 10 * 7 * DAY));
  assert.equal(w10.value, 1100 - 100 - 50); assert.equal(w10.rrp, 50);
  const c = changeOver(rows.map((r) => ({ ...r })), 4);
  assert.equal(c.abs, -40 - 0); assert.ok(c.pct < 0);
  // before Sept 2013 a week with no RRP day counts as 0; from then on it is left out
  const cut = (rows, w) => rows.filter(([d]) => d < iso(w - 8 * DAY) || d > iso(w + DAY));
  const g1 = netLiqWeekly(F.walcl, F.tga, cut(F.rrp, wed0 + 12 * 7 * DAY));
  assert.equal(g1.length, 20); assert.equal(g1[12].rrp, 0);
  const L = fred(800), wl = Date.parse(L.walcl[790][0] + 'T00:00:00Z');
  assert.ok(L.walcl[790][0] > '2013-09-23');
  assert.equal(netLiqWeekly(L.walcl, L.tga, cut(L.rrp, wl)).length, 799);
});

test('markets: netLiq tile series has weekly hist, 4- and 13-week changes and the three parts', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  const F = fred(1200), recent = (rows) => rows.slice(-80);
  global.fetch = async (url) => {
    const id = /id=([A-Z]+)/.exec(url)[1], rows = recent(F[id === 'WALCL' ? 'walcl' : id === 'WTREGEN' ? 'tga' : 'rrp']);
    return { ok: true, status: 200, text: async () => 'date,v\n' + rows.map(([d, v]) => d + ',' + v).join('\n') };
  };
  const s = await markets.loadNetLiq('');
  assert.equal(s.unit, '$bn');
  assert.ok(s.hist.length >= 52 && s.hist.length <= 56, 'one point a week for a year');
  assert.equal(s.chg4w.abs, -40); assert.equal(s.chg13w.abs, -130);
  assert.equal(s.walcl - s.tga - s.rrp, s.latest);
});

test('netliq-history: weekly arrays keyed by Friday; prices optional; 502 when FRED is down', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const F = fred(1200);
  let extrasDown = false, fredDown = false;
  const spxDays = [], btcDays = [];
  for (let ms = Date.UTC(2002, 10, 1); ms < wed0 + 1200 * 7 * DAY; ms += DAY) { const dow = new Date(ms).getUTCDay(); if (dow > 0 && dow < 6) spxDays.push(ms); if (ms >= Date.UTC(2013, 0, 1)) btcDays.push(ms); }
  global.fetch = async (url) => {
    let body = null;
    const m = /(?:id=|series_id=)([A-Z]+)/.exec(url);
    if (m && !fredDown) { const rows = F[m[1] === 'WALCL' ? 'walcl' : m[1] === 'WTREGEN' ? 'tga' : 'rrp']; body = 'date,v\n' + rows.map(([d, v]) => d + ',' + v).join('\n'); }
    else if (!extrasDown && url.includes('GSPC')) body = JSON.stringify({ chart: { result: [{ timestamp: spxDays.map((d) => d / 1000 + 50000), indicators: { quote: [{ close: spxDays.map((_, i) => 800 + i) }] } }] } });
    else if (!extrasDown && url.includes('market-price')) body = JSON.stringify({ values: btcDays.map((d, i) => ({ x: d / 1000, y: 100 + i })) });
    return body == null ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => body };
  };
  T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.equal(b.weeks[0], '2002-12-20');
  assert.ok(b.weeks.every((w) => new Date(w + 'T00:00:00Z').getUTCDay() === 5));
  assert.equal(b.nl.length, b.weeks.length); assert.equal(b.spx.length, b.weeks.length);
  assert.ok(b.spx[0] > 800); assert.equal(b.btc[0], null); assert.ok(b.btc[b.btc.length - 1] > 100);
  assert.equal(b.latest.value, b.nl[b.nl.length - 1]);
  extrasDown = true; T._clearCache();
  const nb = JSON.parse((await fn.handler({})).body);
  assert.equal(nb.spx, undefined); assert.equal(nb.btc, undefined);
  fredDown = true; T._clearCache();
  assert.equal((await fn.handler({})).statusCode, 502);
});

// 600 weeks: net liquidity rises 1%/wk for 100 weeks, falls for 100, repeating; prices follow it
function payload() {
  const weeks = [], nl = [], spx = [], btc = [];
  let v = 1000, p = 1000;
  for (let i = 0; i < 600; i++) {
    const up = Math.floor(i / 100) % 2 === 0;
    v *= up ? 1.01 : 0.99; p *= up ? 1.005 : 0.995;
    weeks.push(iso(Date.UTC(2003, 0, 3) + i * 7 * DAY)); nl.push(Math.round(v)); spx.push(Math.round(p)); btc.push(i < 100 ? null : Math.round(p * 10));
  }
  return { weeks, nl, spx, btc, latest: { date: weeks[599], value: nl[599] } };
}

test('nlStats: card colours by 13-week %, 4-week $ rule, returns that followed', async () => {
  const sb = await runAllScripts(makeSandbox());
  const S = sb.nlStats(payload());
  assert.equal(S.zone[12], null); assert.equal(S.zone[20], 1); assert.equal(S.zone[150], -1);
  assert.equal(S.mo[20], 0, 'a 4-week change under $100 bn is not counted');
  assert.ok(S.spx.z.up[13].share > 0.6 && S.spx.z.down[13].share < 0.4);
  assert.equal(S.btc.first, S.btc && payload().weeks[100]);
  assert.ok(S.runs.some((r) => r.z === -1 && r.b - r.a > 60));
  assert.equal(S.now.zone, -1);
});

test('nlRender: now box, chart, table rows, points; turning both assets off leaves a hint', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const el = (id) => sb.document.getElementById(id).innerHTML, t = sb.__nlTest;
  t.nlRender(payload());
  assert.match(el('nlNow'), /🔴 เงินไหลออกจากระบบ|money flowing out/);
  assert.match(el('nlNow'), /\$\d+\.\d\d tn/); assert.doesNotMatch(el('nlNow') + el('nlChecks') + el('nlPoints'), /ล้านล้าน|พันล้าน/);
  assert.match(el('nlChart'), /<svg/); assert.match(el('nlChart'), /stroke="#4dd0e1"/);
  assert.match(el('nlChecks'), /BTC/); assert.match(el('nlChecks'), /S&P 500/);
  assert.ok((el('nlPoints').match(/<li>/g) || []).length >= 5);
  t.view.btc = false; t.view.spx = false; t.nlRender(payload());
  assert.match(el('nlChecks'), /เปิด S&P 500, BTC หรือทองคำ|Turn on/);
  t.view.btc = true; t.view.spx = true;
});

test('asset tilt: net liquidity votes for BTC and stocks in both columns, with the card\'s rule', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__allocTest, row = (res, k) => res.rows.find((r) => r.asset.k === k);
  const inflow = A.compute({ markets: { netLiq: { latest: 6100, chg13w: { pct: 4.1 }, chg4w: { abs: 180 } } } });
  for (const k of ['btc', 'spx', 'tech']) { assert.match(row(inflow, k).now.tilt, /^ow/); assert.match(row(inflow, k).next.tilt, /^ow/); }
  assert.equal(row(inflow, 'gold').now.tilt, 'na');
  const steady = A.compute({ markets: { netLiq: { latest: 6100, chg13w: { pct: 1 }, chg4w: { abs: -40 } } } });
  assert.equal(row(steady, 'btc').now.tilt, 'flat'); assert.equal(row(steady, 'btc').next.tilt, 'flat');
  assert.equal(sb.window.nlZone(-3.2).k, -1); assert.equal(sb.window.nlZone(2.9).k, 0);
});

test('net-liquidity tile and backtest section are wired: ids, tooltip, nav, lazy load, Cloudflare route', () => {
  for (const id of ['nlCard', 'mkNetLiq', 'spNetLiq', 'mkNetLiqZone', 'btGrpNl', 'nlNow', 'nlToggles', 'nlChart', 'nlChecks', 'nlPoints', 'nlNote']) assert.match(HTML, new RegExp('id="' + id + '"'));
  assert.ok(HTML.indexOf('id="mkSofr"') < HTML.indexOf('id="mkNetLiq"'), 'next to the SOFR tile');
  assert.match(HTML, /data-sec="btGrpNl"/);
  assert.match(HTML, /tabId === 'backtestTab' && typeof window\.btNetLiqActivate === 'function'/);
  assert.ok(HTML.indexOf('id="rsNote"') < HTML.indexOf('id="btGrpNl"'), 'after the bank-reserves backtest');
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'netliq-history': netliqHistory/);
  // plain words: no trader jargon on the tile
  const tile = HTML.slice(HTML.indexOf('id="nlCard"'), HTML.indexOf('id="mkNetLiqZone"'));
  assert.doesNotMatch(tile, /ยอดรอบ|สัญญาณยอด|สภาพคล่องสุทธิ/);
});

test('TradingView link subtracts the three series as they are (TradingView keeps all of them in dollars)', () => {
  assert.match(HTML, /symbol=FRED%3AWALCL-FRED%3AWTREGEN-FRED%3ARRPONTSYD&amp;interval=W"/);
  assert.doesNotMatch(HTML, /WTREGEN%29%2F1000/);
});
