// Gold in the Backtest tab: shared daily gold helper, the data functions that carry it, and the
// sections that show it next to BTC and the S&P 500. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { goldOn, goldMap } = require('../netlify/lib/gold-daily.js');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000, iso = (ms) => new Date(ms).toISOString().slice(0, 10);
function yahoo(days, f) { return JSON.stringify({ chart: { result: [{ timestamp: days.map((d) => d / 1000 + 50000), indicators: { quote: [{ close: days.map(f) }] } }] } }); }

test('goldOn: Yahoo GC=F closes carried onto the given days; null when Yahoo fails', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  const days = []; for (let ms = Date.UTC(2020, 0, 6); ms < Date.UTC(2021, 0, 1); ms += DAY) { const w = new Date(ms).getUTCDay(); if (w > 0 && w < 6) days.push(ms); }
  let urls = [];
  global.fetch = async (url) => { urls.push(url); return { ok: true, status: 200, text: async () => yahoo(days, (_, i) => 1500 + i) }; };
  const dates = []; for (let ms = Date.UTC(2020, 0, 1); ms < Date.UTC(2020, 2, 1); ms += DAY) dates.push(iso(ms));
  const g = await goldOn(dates);
  assert.ok(urls[0].includes('GC%3DF'));
  assert.equal(g.length, dates.length); assert.equal(g[0], null, 'before the first bar');
  assert.equal(g[dates.indexOf('2020-01-11')], g[dates.indexOf('2020-01-10')], 'Saturday carries Friday');
  global.fetch = async () => ({ ok: false, status: 503, text: async () => '' });
  assert.equal(await goldOn(dates), null); assert.equal(await goldMap('2020-01-01'), null);
});

test('every backtest section has a gold button, and the gold line / columns follow it', async () => {
  for (const id of ['ihToggles', 'btToggles', 'bdvToggles', 'hrToggles', 'ycToggles', 'sfToggles', 'rsToggles', 'nlToggles', 'fcToggles']) {
    const i = HTML.indexOf('id="' + id + '"'); assert.ok(i > 0, id);
    assert.match(HTML.slice(i, i + 900), /data-k="gold"/, id);
  }
  assert.match(HTML, /id="rsGold"/);
  const sb = await runAllScripts(makeSandbox());
  // DVOL: gold returns next to BTC
  const n = 900, dates = [], dvol = [], btc = [], gold = [];
  for (let i = 0; i < n; i++) { dates.push(iso(Date.UTC(2021, 2, 1) + i * DAY)); dvol.push(50 + 20 * Math.sin(i / 40)); btc.push(30000 + 10000 * Math.sin(i / 90)); gold.push(1800 + i); }
  const S = sb.bdvStats({ dates, dvol, btc, gold }, sb.BDV_FALLS);
  assert.equal(S.hasGold, true); assert.ok(S.all.gold.med90 > 0, 'gold rises in this payload');
  assert.equal(sb.bdvStats({ dates, dvol, btc }, sb.BDV_FALLS).hasGold, false);
});
