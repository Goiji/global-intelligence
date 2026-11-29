// BTC / S&P 500 show-hide buttons on every Backtest section, and the S&P 500 data the BTC backtests
// now carry. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../netlify/lib/spx-daily.js');
const hashFn = require('../netlify/functions/hash-history.js');
const dvolFn = require('../netlify/functions/dvol-history.js');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000;
const t0 = Date.UTC(2021, 2, 24);
const iso = (i) => new Date(t0 + i * DAY).toISOString().slice(0, 10);
const yahooOf = (n, f) => {
  const ts = [], close = [];
  for (let i = 0; i < n; i++) { const dow = new Date(t0 + i * DAY).getUTCDay(); if (dow === 0 || dow === 6) continue; ts.push((t0 + i * DAY) / 1000 + 14.5 * 3600); close.push(f(i)); }
  return { chart: { result: [{ timestamp: ts, indicators: { quote: [{ close }] } }] } };
};

test('carry fills weekends with the last close and leaves days before the first bar empty', () => {
  const m = lib.parseYahoo(JSON.stringify(yahooOf(10, (i) => 4000 + i)));
  assert.ok(!m.has(iso(3)), 'Saturday 27 Mar 2021 has no bar');
  const s = lib.carry([iso(-1), iso(2), iso(3), iso(4), iso(5)], m);
  assert.deepEqual(s, [null, 4002, 4002, 4002, 4005]);
});

test('hash-history and dvol-history add an S&P 500 series, and still work without Yahoo', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; hashFn.__test._clearCache(); dvolFn.__test._clearCache(); });
  const n = 1100, ok = (o) => ({ ok: true, status: 200, text: async () => JSON.stringify(o) });
  let yahooDown = false;
  global.fetch = async (url) => {
    if (url.includes('GSPC')) return yahooDown ? { ok: false, status: 429, text: async () => '' } : ok(yahooOf(n, (i) => 4000 + i));
    if (url.includes('get_tradingview_chart_data')) return ok({ result: { ticks: Array.from({ length: 500 }, (_, i) => t0 + i * DAY), close: Array.from({ length: 500 }, () => 30000) } });
    if (url.includes('get_volatility_index_data')) return ok({ result: { data: Array.from({ length: 500 }, (_, i) => [t0 + i * DAY, 1, 1, 1, 60]), continuation: null } });
    return ok({ values: Array.from({ length: n }, (_, i) => ({ x: (t0 + i * DAY) / 1000, y: url.includes('hash-rate') ? 5e8 : 30000 })) });
  };
  hashFn.__test._clearCache(); dvolFn.__test._clearCache();
  const h = JSON.parse((await hashFn.handler({})).body), d = JSON.parse((await dvolFn.handler({})).body);
  assert.equal(h.spx.length, h.dates.length); assert.equal(d.spx.length, d.dates.length);
  assert.equal(h.spx[0], 4000); assert.equal(h.spx[3], 4002, 'Saturday carries Friday');
  yahooDown = true; hashFn.__test._clearCache(); dvolFn.__test._clearCache();
  const h2 = JSON.parse((await hashFn.handler({})).body), d2 = JSON.parse((await dvolFn.handler({})).body);
  assert.equal(h2.spx, undefined); assert.equal(d2.spx, undefined);
  assert.equal(h2.dates.length, n);
});

test('every backtest section has BTC and S&P 500 buttons above its chart', () => {
  for (const [tg, chart] of [['btToggles', 'btChart'], ['bdvToggles', 'bdvChart'], ['hrToggles', 'hrChart'], ['ycToggles', 'ycChart']]) {
    const i = HTML.indexOf('id="' + tg + '"');
    assert.ok(i > 0 && i < HTML.indexOf('id="' + chart + '"'), tg);
    const box = HTML.slice(i, HTML.indexOf('</div>', i));
    assert.match(box, /data-k="spx"/); assert.match(box, /data-k="btc"/);
  }
  assert.match(HTML, /tabId === 'backtestTab' && typeof window\.btSpxActivate === 'function'/);
});

// --- S&P 500 · VIX section with monthly BTC ---
function btcDaily() {
  const dates = [], btc = [];
  for (let ms = Date.UTC(2010, 7, 1); ms < Date.UTC(2026, 10, 20); ms += DAY) { const k = (ms - Date.UTC(2010, 7, 1)) / DAY; dates.push(new Date(ms).toISOString().slice(0, 10)); btc.push(0.1 * Math.exp(k / 450)); }
  return { dates, btc };
}

test('S&P 500 · VIX: BTC month-end closes join the crises and VIX zones, and the toggles hide each asset', async () => {
  const sb = await runAllScripts(makeSandbox());
  const M = sb.btMonthly(btcDaily());
  assert.equal(M.length, sb.BT_DATA.spx.length);
  assert.equal(M[(2010 - 1990) * 12 + 6], null, 'no BTC in Jul 2010');
  assert.ok(M[(2010 - 1990) * 12 + 7] > 0);
  const S = sb.btStats(sb.BT_DATA, sb.BT_CRISES, M);
  const c = Object.fromEntries(S.crises.map((r) => [r.id, r]));
  assert.equal(c.gfc.btcFall, null); assert.ok(c.covid.btcFall > 0, 'this synthetic BTC only rises');
  assert.ok(S.zones[0].btc.counted > 0);
  assert.equal(S.btcFrom, '2010-08');
  // the original S&P 500 numbers are unchanged by adding BTC
  assert.equal(Math.round(c.gfc.drawdown * 1000), -526);

  sb.window.btHover = () => {};
  sb.__btTest.setBtc(btcDaily()); sb.__btTest.render();
  const el = (id) => sb.document.getElementById(id).innerHTML;
  assert.match(el('btCrisis'), /BTC/); assert.match(el('btZones'), /BTC/);
  assert.match(el('btChart'), /stroke="#f7931a"/); assert.match(el('btChart'), /stroke="#d4b26a"/);
  const v = sb.__btTest.view;
  v.btc = false; sb.__btTest.render();
  assert.doesNotMatch(el('btZones'), />BTC/); assert.doesNotMatch(el('btChart'), /stroke="#f7931a"/);
  v.spx = false; sb.__btTest.render();
  assert.match(el('btZones'), /Turn on|เปิด S&P 500/); assert.doesNotMatch(el('btChart'), /stroke="#d4b26a"/);
  assert.match(el('btChart'), /stroke="#ff6577"/, 'VIX stays');
  v.spx = true; v.btc = true;
});

// --- DVOL section with S&P 500 ---
function dvolSeries(n) {
  const btc = [], dvol = [], spx = [];
  for (let i = 0; i < n; i++) {
    btc.push(i < 200 ? 30000 + i * 100 : i < 300 ? 50000 - (i - 200) * 250 : 25000 + (i - 300) * 60);
    dvol.push(i >= 210 && i < 220 ? 120 : i < 200 ? 50 : 70);
    spx.push(i < 5 ? null : 4000 + i);
  }
  return { dates: btc.map((_, i) => iso(i)), dvol, btc, spx };
}

test('DVOL: S&P 500 columns follow the toggles, and the section works without S&P 500 data', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const S = sb.bdvStats(dvolSeries(500), sb.BDV_FALLS);
  assert.equal(S.hasSpx, true);
  assert.ok(S.falls.some((r) => r.spxFall != null));
  assert.ok(S.all.spx.med30 > 0);
  const el = (id) => sb.document.getElementById(id).innerHTML, v = sb.__bdvTest.view;
  sb.__bdvTest.bdvRender(dvolSeries(500));
  assert.match(el('bdvFalls'), /S&P 500/); assert.match(el('bdvZones'), /S&P 500/); assert.match(el('bdvChart'), /stroke="#d4b26a"/);
  v.spx = false; sb.__bdvTest.bdvRender(dvolSeries(500));
  assert.doesNotMatch(el('bdvFalls'), /S&P 500/); assert.doesNotMatch(el('bdvChart'), /stroke="#d4b26a"/);
  v.btc = false; sb.__bdvTest.bdvRender(dvolSeries(500));
  assert.match(el('bdvZones'), /Turn on|เปิด S&P 500/); assert.doesNotMatch(el('bdvChart'), /stroke="#f7931a"/);
  assert.match(el('bdvChart'), /stroke="#4cc9f0"/, 'DVOL stays');
  v.btc = true; v.spx = true;
  const D = dvolSeries(500); delete D.spx;
  sb.__bdvTest.bdvRender(D);
  assert.doesNotMatch(el('bdvFalls'), /S&P 500/, 'no S&P 500 data → no S&P 500 columns');
  assert.match(el('bdvFalls'), /BTC/);
});

// --- Hash Ribbons with S&P 500 ---
function hashSeries(n) {
  const hash = [], btc = [], spx = [];
  for (let i = 0; i < n; i++) {
    hash.push(i >= 400 && i < 460 ? 60 : 100);
    btc.push(i < 400 ? 10000 : i < 450 ? 10000 - (i - 400) * 100 : 5000 + (i - 450) * 50);
    spx.push(3000 + i);
  }
  const s0 = Date.UTC(2019, 0, 1);
  return { dates: hash.map((_, i) => new Date(s0 + i * DAY).toISOString().slice(0, 10)), hash, btc, spx };
}

test('Hash Ribbons: S&P 500 after each signal and vs every day; toggles hide each asset', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.window.btHover = null;
  const S = sb.hrStats(hashSeries(1200));
  const g = S.rows[0].signal;
  assert.ok(g.spx.every((x) => x > 0));
  assert.ok(S.eras[0].cmp[3].spx.sigN === 1 && S.eras[0].cmp[3].spx.allMed > 0);
  assert.ok(S.now.lastSignal.spxChange > 0);
  const el = (id) => sb.document.getElementById(id).innerHTML, v = sb.__hrTest.view;
  sb.__hrTest.hrRender(hashSeries(1200));
  assert.match(el('hrSignals'), /S&P 500/); assert.match(el('hrCompare'), /S&P 500/); assert.match(el('hrChart'), /stroke="#d4b26a"/);
  v.btc = false; sb.__hrTest.hrRender(hashSeries(1200));
  assert.doesNotMatch(el('hrCompare'), />BTC</); assert.doesNotMatch(el('hrChart'), /stroke="#f7931a"/);
  v.spx = false; sb.__hrTest.hrRender(hashSeries(1200));
  assert.match(el('hrSignals'), /Turn on|เปิด S&P 500/);
  v.btc = true; v.spx = true;
});
