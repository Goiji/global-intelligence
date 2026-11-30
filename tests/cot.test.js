// BTC COT card: CFTC Commitments of Traders for CME Bitcoin futures (netlify/lib/cot.js,
// netlify/functions/cot-btc.js), the card in the BTC tab, its asset-tilt vote and hit-rate input.
// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const cot = require('../netlify/lib/cot.js');
const fn = require('../netlify/functions/cot-btc.js');
const holders = require('../netlify/functions/btc-holders.js');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const THAI = /[฀-๿]/;

// N Tuesdays from 10 Apr 2018. Asset managers' long grows by 40 contracts a week from week 300;
// leveraged funds always short; open interest 4 000 contracts.
function rows(N) {
  const out = [];
  for (let w = 0; w < N; w++) {
    const d = Date.UTC(2018, 3, 10) + w * 7 * DAY;
    out.push({
      report_date_as_yyyy_mm_dd: iso(d) + 'T00:00:00.000', open_interest_all: '4000',
      dealer_positions_long_all: '500', dealer_positions_short_all: '600',
      asset_mgr_positions_long: String(1000 + Math.max(0, w - 300) * 40), asset_mgr_positions_short: '200',
      lev_money_positions_long: '800', lev_money_positions_short: '2000',
      other_rept_positions_long: '300', other_rept_positions_short: '100'
    });
  }
  return out;
}

test('cotShape: net positions in BTC (5 a contract), oldest first, duplicates dropped', () => {
  const r = rows(200);
  const c = cot.cotShape(r.slice().reverse().concat([r[5]]));
  assert.equal(c.dates.length, 200);
  assert.equal(c.dates[0], '2018-04-10');
  assert.equal(c.oi[0], 20000);
  assert.equal(c.am[0], (1000 - 200) * 5);
  assert.equal(c.lev[0], (800 - 2000) * 5);
  assert.equal(c.dealer[0], -500);
  assert.equal(c.other[0], 1000);
  assert.deepEqual(c.reclass, ['2024-09-10', '2024-10-15']);
  assert.throws(() => cot.cotShape(r.slice(0, 20)), /too little/);
  assert.match(cot.cotUrl(), /cftc_contract_market_code=133741/);
});

test('am13: 3-month change of the asset managers as % of open interest, blank across the 2024 regrouping', () => {
  const c = cot.cotShape(rows(450));
  assert.equal(c.am13[12], null);
  assert.equal(c.am13[13], 0);
  // week 330: grew 13 × 40 contracts = 520 of 4 000 = 13%
  assert.equal(c.am13[330], 13);
  const k = c.dates.indexOf('2024-10-15');
  assert.ok(k > 0);
  assert.equal(c.am13[k], null);
  assert.equal(c.am13[k + 12], null, 'still spans the regrouping');
  assert.equal(c.am13[k + 13], null, 'starts on the last regrouped week');
  assert.ok(typeof c.am13[k + 14] === 'number', 'clear of it after that');
  assert.equal(cot.cotCrossesReclass('2024-08-01', '2024-11-01'), true);
  assert.equal(cot.cotCrossesReclass('2024-10-22', '2025-01-21'), false);
});

test('cot-btc handler: 200 with the weekly arrays, last good copy when the CFTC is down, 502 with none', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; fn.__test._clearCache(); });
  let down = false;
  global.fetch = async () => (down ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, text: async () => JSON.stringify(rows(300)) });
  fn.__test._clearCache();
  const r = await fn.handler({});
  assert.equal(r.statusCode, 200);
  const d = JSON.parse(r.body);
  assert.equal(d.dates.length, 300);
  assert.equal(d.source, 'CFTC');
  down = true;
  fn.__test._clearCache();
  assert.equal((await fn.handler({})).statusCode, 502);
});

let TILT;
test.before(async () => { TILT = (await runAllScripts(makeSandbox())).__allocTest; });

test('asset tilt: COT votes on BTC "now" at ±3% of open interest over 3 months', async () => {
  const A = TILT;
  const v = (x) => A.compute({ cot: x }).rows.find((r) => r.asset.k === 'btc').now.list.find((q) => q.key === 'cot');
  assert.equal(v({ pct: 4.2, am: 12000 }).d, 1);
  assert.equal(v({ pct: -3, am: 12000 }).d, -1);
  assert.ok(!v({ pct: -2.3, am: 11425 }).d);
  assert.match(v({ pct: -2.3, am: 11425 }).txt, /11,425 BTC/);
  assert.equal(v({ pct: 1 }).go, 'cotPanel');
  const rule = A.RULES.find((r) => r.key === 'cot');
  assert.deepEqual(Array.from(rule.watch.now), ['btc']);
  assert.deepEqual(Array.from(rule.watch.next), []);
});

test('hit-rate backtest: COT is scored from indicator-history and blank weeks are skipped', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'backtest-hits.js'), 'utf8');
  assert.match(src, /cot:\s+\(D, i\) => \(\{ pct: D\.cot\[i\] \}\)/);
  assert.match(src, /IH_NOWF = \{[^}]*cot: 'pct'/);
  const ih = fs.readFileSync(path.join(__dirname, '..', 'netlify', 'functions', 'indicator-history.js'), 'utf8');
  assert.match(ih, /S\.cot = cot\.dates\.map/);
  assert.match(ih, /k !== 'cot'/);
});

// BTC tab with real-shaped prices (btc-holders) and 450 weeks of COT
async function page(lang) {
  const N = 5650, START = Date.UTC(2011, 5, 1);
  const px = (i) => 1 + i * 20 + 3000 * Math.sin(i / 60) + 4000;
  const raw = { price: [], rp: [], lrp: [], srp: [], ls: [], ss: [] };
  for (let i = 0; i < N; i++) { const t = START + i * DAY; raw.price.push([t, px(i)]); raw.rp.push([t, px(i) * 0.7]); raw.lrp.push([t, px(i) * 0.5]); raw.srp.push([t, px(i) * 1.1]); if (i > 940) { raw.ls.push([t, 14e6]); raw.ss.push([t, 5e6]); } }
  const hold = holders.__test.build(raw);
  const c = cot.cotShape(rows(450));
  const sb = makeSandbox({
    fetchImpl: async (url) => {
      const u = String(url);
      const body = u.includes('/btc-holders') ? hold : u.includes('/cot-btc') ? c : null;
      return body ? { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } : { ok: false, status: 503, json: async () => ({}), text: async () => '' };
    }
  });
  if (lang) sb.localStorage.setItem('gi-lang', lang);
  await runAllScripts(sb);
  sb.ocActivate();
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  return sb;
}
const html = (sb, id) => String(sb.document.getElementById(id).innerHTML || '') + ' ' + String(sb.document.getElementById(id).textContent || '');

test('the COT card renders tiles, verdict, points and both charts, and publishes its vote (Thai)', async () => {
  const sb = await page();
  assert.match(html(sb, 'cotTiles'), /กองทุนระยะยาว/);
  assert.match(html(sb, 'cotTiles'), /BTC/);
  assert.match(html(sb, 'cotVerdict'), /🟢|🟡|🔴/);
  assert.match(html(sb, 'cotPoints'), /ส่วนต่าง/);
  assert.match(html(sb, 'cotChart'), /<path/);
  assert.match(html(sb, 'cotPxChart'), /<path/);
  assert.match(html(sb, 'cotAsOf'), /วันอังคาร/);
  assert.ok(sb.GI_SIG && sb.GI_SIG.cot && typeof sb.GI_SIG.cot.pct === 'number', 'COT is published for the asset tilt table');
  assert.doesNotMatch(html(sb, 'cotPoints') + html(sb, 'cotVerdict'), /อินดี้|เดา/);
});

test('English mode: the COT card has no Thai left', async () => {
  const sb = await page('en');
  for (const id of ['cotAsOf', 'cotTiles', 'cotVerdict', 'cotPoints', 'cotLegend', 'cotChart', 'cotPxChart']) {
    assert.ok(!THAI.test(html(sb, id)), `#${id} has Thai in English mode: ${html(sb, id).slice(0, 160)}`);
  }
});

test('COT is wired: in the BTC tab with a subnav button, Cloudflare route, step arrays on the price grid', async () => {
  const btc = HTML.slice(HTML.indexOf('<section id="btcTab"'));
  for (const id of ['cotPanel', 'cotChart', 'cotPxChart', 'cotTiles', 'cotRange']) assert.match(btc, new RegExp('id="' + id + '"'));
  assert.match(btc, /data-sec="cotPanel"/);
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'cot-btc': cotBtc/);
  const sb = await page();
  const c = cot.cotShape(rows(200));
  const G = sb.__oc.cotPrep(c, null);
  assert.equal(G.first, 0);
  assert.equal(G.am[0], c.am[0]);
  assert.equal(G.am[6], c.am[0], 'held until the next report');
  assert.equal(G.am[7], c.am[1]);
});

test('the page shapes raw CFTC rows the same way as the function (fallback when it is down)', async () => {
  const sb = await page();
  const r = rows(450), a = cot.cotShape(r), b = sb.__oc.cotShapeRaw(r);
  for (const k of ['dates', 'oi', 'dealer', 'am', 'lev', 'other', 'am13']) assert.deepEqual(Array.from(b[k]), a[k], k);
});
