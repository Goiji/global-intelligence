// 🏦 US bank stocks (BKX): data function, card wiring and its asset-tilt vote. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/bank-stocks.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000, d0 = Date.UTC(2024, 0, 1);
const iso = (i) => new Date(d0 + i * DAY).toISOString().slice(0, 10);
const N = 400;
const rows = (f) => Array.from({ length: N }, (_, i) => [iso(i), f(i)]);

test('build: 200-day average, 1-month change vs the S&P 500, distance from the 1-year high', () => {
  // BKX flat at 100, then drops to 90 for the last 10 days; S&P flat
  const d = T.build({ bkx: rows((i) => (i >= N - 10 ? 90 : i === 300 ? 110 : 100)), kre: rows(() => 50), spx: rows(() => 5000) });
  assert.equal(d.dates.length, N);
  assert.equal(d.ma200[198], null);
  assert.equal(d.ma200[250], 100);
  assert.equal(d.ma200[300], 100.05);
  const b = d.latest.bkx;
  assert.equal(b.v, 90);
  assert.equal(b.ch1m, -10);
  assert.equal(b.hi52, 110);
  assert.equal(b.dd, -18.18);
  assert.equal(d.latest.bkx.ma200, 99.55);
  assert.equal(d.rel1m, -10);
  assert.equal(d.latest.spx.ch1m, 0);
  assert.equal(d.asOf, iso(N - 1));
  assert.throws(() => T.build({ bkx: rows(() => 1).slice(0, 100) }), /too little BKX history/);
});

test('parseYahoo: closes by trading day, live price appended', () => {
  const t0 = Date.UTC(2026, 11, 10, 14, 30) / 1000;
  const j = { chart: { result: [{ meta: { gmtoffset: -18000, regularMarketPrice: 131.5, regularMarketTime: t0 + 2 * 86400 + 3600 },
    timestamp: [t0, t0 + 86400], indicators: { quote: [{ close: [130, null] }] } }] } };
  assert.deepEqual(T.parseYahoo(JSON.stringify(j)), [['2026-12-10', 130], ['2026-12-12', 131.5]]);
});

test('handler: asks Yahoo for all three, KRE failing is left out, 502 when BKX is gone', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const ts = Array.from({ length: N }, (_, i) => (d0 + i * DAY) / 1000 + 14 * 3600);
  const body = (v) => JSON.stringify({ chart: { result: [{ meta: {}, timestamp: ts, indicators: { quote: [{ close: ts.map(() => v) }] } }] } });
  let down = new Set();
  const seen = [];
  global.fetch = async (url) => {
    const sym = decodeURIComponent((String(url).match(/chart\/([^?]+)/) || [])[1] || '');
    seen.push(sym);
    if (down.has(sym)) return { ok: false, status: 503, text: async () => '' };
    return { ok: true, status: 200, text: async () => body(100) };
  };
  T._clearCache();
  down = new Set(['KRE']);
  const b = JSON.parse((await fn.handler({})).body);
  for (const s of Object.values(T.SYMBOLS)) assert.ok(seen.includes(s), s + ' requested');
  assert.deepEqual(b.missing, ['kre']);
  assert.equal(b.latest.bkx.v, 100);
  T._clearCache();
  down = new Set(['^BKX']);
  assert.equal((await fn.handler({})).statusCode, 502);
});

test('card: on the Overview after the bond spreads card, in the subnav, route registered, news entry', () => {
  const i = HTML.indexOf('id="bankCard"');
  assert.ok(i > HTML.indexOf('id="creditCard"') && i < HTML.indexOf('<section id="marketsTab"'));
  for (const id of ['bkVerdict', 'bkTiles', 'bkView', 'bkRange', 'bkLegend', 'bkChart', 'bkHover', 'bkWarn', 'bkNote']) assert.match(HTML, new RegExp(`id="${id}"`));
  assert.match(HTML, /data-sec="bankCard"/);
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'functions/[[path]].js'), 'utf8'), /'bank-stocks': bankStocks/);
  assert.match(fs.readFileSync(path.join(root, 'js/site-news.js'), 'utf8'), /go: 'bankCard'/);
});

test('the card summary and the asset-tilt rule agree', async () => {
  const w = await runAllScripts(makeSandbox());
  const { assess } = w.__bkTest;
  const rule = w.__allocTest.RULES.find((r) => r.key === 'banks');
  assert.ok(rule, 'banks rule in RULES');
  const read = (x) => JSON.parse(JSON.stringify(rule.read(w.__allocTest.normalize({ banks: x }).banks)));
  const X = (o) => Object.assign({ v: 120, ma: 110, dd: -3, rel: 0, kre: 0 }, o);

  let x = X({});
  assert.equal(assess(x).cls, 'g');
  assert.deepEqual(read(x).now, { spx: 1 });
  assert.equal(read(x).next, undefined);
  // lagging the market and below the average → red, votes against risk
  x = X({ v: 100, rel: -6 });
  assert.equal(assess(x).cls, 'r');
  assert.deepEqual(read(x).now, { spx: -1, tech: -1, btc: -1 });
  assert.deepEqual(read(x).next, { spx: -1, tech: -1, btc: -1, bond: 1 });
  // lagging but still above the average → amber
  x = X({ rel: -5.5 });
  assert.equal(assess(x).cls, 'w');
  assert.deepEqual(read(x).next, { spx: -1, tech: -1, btc: -1, bond: 1 });
  // below the average only → amber, "now" against risk
  x = X({ v: 105 });
  assert.equal(assess(x).cls, 'w');
  assert.deepEqual(read(x).now, { spx: -1, tech: -1, btc: -1 });
  // 20%+ off the high, or KRE crash → red
  assert.equal(assess(X({ dd: -22 })).cls, 'r');
  assert.deepEqual(read(X({ dd: -22 })).now, { spx: -1, tech: -1, btc: -1 });
  assert.equal(assess(X({ kre: -16 })).cls, 'r');
  assert.deepEqual(read(X({ kre: -16 })).now, { spx: -1, tech: -1, btc: -1 });
  // beating the market → green, risk up
  x = X({ rel: 6 });
  assert.equal(assess(x).cls, 'g');
  assert.deepEqual(read(x).next, { spx: 1, tech: 1, btc: 1, bond: -1 });
});
