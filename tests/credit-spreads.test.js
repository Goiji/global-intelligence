// 🧯 Bond spreads by credit rating: data function, card wiring and its asset-tilt vote. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/credit-spreads.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000, d0 = Date.UTC(2024, 0, 1);
const iso = (i) => new Date(d0 + i * DAY).toISOString().slice(0, 10);
const N = 200;
const rows = (f, skip) => Array.from({ length: N }, (_, i) => [iso(i), f(i)]).filter((_, i) => !(skip && skip(i)));

test('build joins the five series on their dates and works out the 1-month change', () => {
  const d = T.build({
    ccc: rows((i) => 10 + i * 0.01), b: rows(() => 3), bb: rows((i) => 2 + (i >= 180 ? 0.6 : 0)),
    bbb: rows(() => 1.1, (i) => i === 199), hy: rows(() => 3.5)
  });
  assert.equal(d.dates.length, N);
  assert.equal(d.series.bbb[199], null);
  assert.equal(d.latest.bbb.date, iso(198));
  assert.equal(d.latest.bb.v, 2.6);
  assert.equal(d.latest.bb.ch1m, 0.6);
  assert.equal(d.latest.ccc.ch1m, 0.3);
  assert.equal(d.asOf, iso(199));
  assert.throws(() => T.build({ ccc: rows(() => 10) }), /BB and BBB both missing/);
  assert.throws(() => T.build({ bb: rows(() => 2).slice(0, 10) }), /too little history/);
});

test('handler: FRED CSV for all five ids; one failing series is left out; 502 when all fail', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const csv = (r) => 'date,v\n' + r.map((x) => x.join(',')).join('\n');
  let down = new Set();
  const seen = [];
  global.fetch = async (url) => {
    const id = (String(url).match(/id=([A-Z0-9]+)/) || [])[1];
    seen.push(id);
    if (!id || down.has(id)) return { ok: false, status: 503, text: async () => '' };
    return { ok: true, status: 200, text: async () => csv(rows(() => 2)) };
  };
  T._clearCache();
  down = new Set(['BAMLH0A3HYC']);
  let b = JSON.parse((await fn.handler({})).body);
  for (const id of Object.values(T.IDS)) assert.ok(seen.includes(id), id + ' requested');
  assert.deepEqual(Object.keys(b.series).sort(), ['b', 'bb', 'bbb', 'ccc', 'hy']);
  assert.ok(b.series.ccc.every((v) => v == null));
  assert.equal(b.latest.ccc, undefined);
  assert.equal(b.latest.bbb.v, 2);
  T._clearCache();
  down = new Set(Object.values(T.IDS));
  const r = await fn.handler({});
  assert.equal(r.statusCode, 502);
});

test('card: on the Overview after US Markets, chart library vendored, route registered, script loaded', () => {
  const i = HTML.indexOf('id="creditCard"');
  assert.ok(i > 0);
  const ov = HTML.indexOf('<section id="newsTab"'), mk = HTML.indexOf('<section id="marketsTab"');
  assert.ok(i > ov && i < mk, 'card sits in the Overview tab');
  assert.ok(i > HTML.indexOf('id="mktNote"'), 'after the US Markets card');
  for (const id of ['csVerdict', 'csChips', 'csRange', 'csScale', 'csChart', 'csHover', 'csWarn', 'csNote']) assert.match(HTML, new RegExp(`id="${id}"`));
  assert.match(HTML, /not real time|ไม่ใช่เรียลไทม์/);
  const root = path.join(__dirname, '..');
  assert.ok(fs.existsSync(path.join(root, 'js/vendor/lightweight-charts-4.2.3.js')));
  assert.match(fs.readFileSync(path.join(root, 'js/credit-spreads.js'), 'utf8'), /js\/vendor\/lightweight-charts-4\.2\.3\.js/);
  assert.match(fs.readFileSync(path.join(root, 'functions/[[path]].js'), 'utf8'), /'credit-spreads': creditSpreads/);
});

test('the card summary and the asset-tilt rule agree', async () => {
  const w = await runAllScripts(makeSandbox());
  const { assess } = w.__csTest;
  const rule = w.__allocTest.RULES.find((r) => r.key === 'credit');
  assert.ok(rule, 'credit rule in RULES');
  const L = (ccc, b, bb, bbb, bbbV) => ({ ccc: { v: 12, ch1m: ccc }, b: { v: 4, ch1m: b }, bb: { v: 2.2, ch1m: bb }, bbb: { v: bbbV == null ? 1.1 : bbbV, ch1m: bbb } });
  const read = (l) => JSON.parse(JSON.stringify(rule.read(w.__allocTest.normalize({ credit: l }).credit)));

  // stress spreading to BB and BBB → red card, stocks/BTC down, bonds up
  let l = L(1.5, 0.9, 0.6, 0.3);
  assert.equal(assess(l).cls, 'r');
  assert.deepEqual(read(l).next, { spx: -1, tech: -1, btc: -1, bond: 1 });
  // only CCC → amber card, no vote
  l = L(1.4, 0.2, 0.1, 0.05);
  assert.equal(assess(l).cls, 'w');
  assert.equal(read(l).next, undefined);
  assert.match(read(l).nextWhy, /CCC/);
  // BBB at 2% or more → red card and "now" votes against stocks/BTC
  l = L(0, 0, 0, 0, 2.3);
  assert.equal(assess(l).cls, 'r');
  assert.deepEqual(read(l).now, { spx: -1, tech: -1, btc: -1 });
  // easing → green, stocks/BTC up
  l = L(-1, -0.6, -0.6, -0.3);
  assert.equal(assess(l).cls, 'g');
  assert.deepEqual(read(l).next, { spx: 1, tech: 1, btc: 1, bond: -1 });
  // calm
  l = L(0.1, 0.05, 0.02, 0.01);
  assert.equal(assess(l).cls, 'g');
  assert.equal(read(l).now, undefined);
  assert.equal(read(l).next, undefined);
});

test('handler: a failed series is filled from the last good copy, cached briefly, and never stored as the good copy', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const csv = (r) => 'date,v\n' + r.map((x) => x.join(',')).join('\n');
  let down = new Set();
  global.fetch = async (url) => {
    const id = (String(url).match(/id=([A-Z0-9]+)/) || [])[1];
    if (!id || down.has(id)) return { ok: false, status: 503, text: async () => '' };
    return { ok: true, status: 200, text: async () => csv(rows(() => 2)) };
  };
  T._clearCache();
  let r = await fn.handler({});
  assert.match(r.headers['Cache-Control'], /s-maxage=21600/);
  // CCC fails next time → filled from the copy above, marked stale, short cache
  down = new Set(['BAMLH0A3HYC']);
  T._clearCache({ keepGood: true });
  r = await fn.handler({});
  let b = JSON.parse(r.body);
  assert.deepEqual(b.staleFields, ['ccc']);
  assert.equal(b.latest.ccc.v, 2);
  assert.equal(b.missing, undefined);
  assert.match(r.headers['Cache-Control'], /s-maxage=900\b/);
  // no good copy at all → series left out, listed as missing, retried within 2 minutes
  T._clearCache();
  r = await fn.handler({});
  b = JSON.parse(r.body);
  assert.deepEqual(b.missing, ['ccc']);
  assert.match(r.headers['Cache-Control'], /s-maxage=120\b/);
});

test('card: lines whose date lags, or that were refilled or missing, are named under the chart', async () => {
  const w = await runAllScripts(makeSandbox());
  const { lineNotes } = w.__csTest;
  assert.equal(lineNotes({ asOf: '2026-12-10', latest: { bb: { date: '2026-12-10' }, bbb: { date: '2026-12-10' } } }), '');
  const s = lineNotes({ asOf: '2026-12-10', latest: { ccc: { date: '2026-11-10' }, bb: { date: '2026-12-10' }, b: { date: '2026-12-10' } }, staleFields: ['b'], missing: ['hy'] });
  assert.match(s, /CCC/);
  assert.match(s, /B .*ค่าเดิม|B .*last copy/);
  assert.match(s, /HY/);
  assert.doesNotMatch(s, /BB /);
});
