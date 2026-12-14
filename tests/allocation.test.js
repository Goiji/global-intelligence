// ⚖️ Asset tilt table (js/allocation.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeSandbox, runAllScripts } = require('./dom-stub.js');

let A;
test.before(async () => { A = (await runAllScripts(makeSandbox())).__allocTest; });

const days = (end, n, f) => Array.from({ length: n }, (_, i) => {
  const d = new Date(Date.parse(end + 'T00:00:00Z') - (n - 1 - i) * 86400000).toISOString().slice(0, 10);
  return [d, f(i, n)];
});
const ser = (end, from, to) => { const hist = days(end, 60, (i, n) => from + (to - from) * i / (n - 1)); return { latest: to, date: end, hist }; };
const row = (res, k) => res.rows.find((r) => r.asset.k === k);

test('no data: every cell is "na" and nothing is counted', () => {
  const res = A.compute({});
  assert.equal(res.used, 0);
  res.rows.forEach((r) => { assert.equal(r.now.tilt, 'na'); assert.equal(r.next.tilt, 'na'); });
});

test('tilt thresholds: strong needs a 2-vote lead and 30% of the cell', () => {
  assert.equal(A.tilt(2, 0, 5), 'ow2');
  assert.equal(A.tilt(2, 0, 7), 'ow1');   // 2/7 < 0.3
  assert.equal(A.tilt(3, 1, 7), 'ow1');   // net 2 but 2/7 < 0.3
  assert.equal(A.tilt(1, 0, 3), 'ow1');
  assert.equal(A.tilt(0, 2, 3), 'uw2');
  assert.equal(A.tilt(1, 1, 3), 'mix');
  assert.equal(A.tilt(0, 0, 3), 'flat');
  assert.equal(A.tilt(0, 0, 0), 'na');
});

test('a risk-off mix turns stocks/BTC red and bonds/gold green, and every vote says why', () => {
  const end = '2026-11-27';
  const G = {
    markets: {
      vix: ser(end, 22, 34), hyOas: ser(end, 4.4, 5.6), us10y: ser(end, 4.6, 4.2), us2y: ser(end, 4.5, 4.4),
      cape: { latest: 36 }, buffett: { latest: 200 }, sofrSpread: { latest: 9 }, move: { latest: 125 }, netLiq: { latest: 5600, chg13w: { pct: -4.2 }, chg4w: { abs: -160 } },
      dollar: ser(end, 100, 102), spxew: { rel1m: -2.1 }, usjp10y: Object.assign(ser(end, 3.0, 2.6), { chg1m: -0.4 })
    },
    extra: { ry10: { value: 2.1, change1m: -0.3 }, be10: { value: 2.6 }, ism: { value: 48.5 },
      gdp: { value: -0.6, date: '2026-07-01' }, jolts: { value: 6200, perUnemployed: 0.82 }, sahm: { value: 0.6, change: 0.15 }, umich: { value: 52 }, oil: { value: 8.1, total4w: 14 } },
    btcScore: { v: 3.2 }, dvol: ser(end, 50, 82), etf: { sum5: -900 }, gex: { total: -5e6 }, stable: { key: 'out', p30: -2 },
    pi: { v: 0.95, ch: 0.08, sinceCross: null }, cot: { pct: -4, am: 9000 },
    credit: { ccc: { v: 12.5, ch1m: 1.6 }, b: { v: 5.2, ch1m: 0.9 }, bb: { v: 2.9, ch1m: 0.6 }, bbb: { v: 1.6, ch1m: 0.3 } },
    auction: { overall: { score: 0.25, n: 8 }, latest: { years: 30, btc: 2.57 } },
    banks: { v: 98, ma: 110, dd: -14, rel: -7, kre: -9 }
  };
  const res = A.compute(G);
  assert.equal(res.used, res.total);
  assert.match(row(res, 'spx').now.tilt, /^uw/);
  assert.match(row(res, 'tech').now.tilt, /^uw/);
  assert.equal(row(res, 'btc').now.tilt, 'uw2');
  assert.match(row(res, 'bond').now.tilt, /^ow/);
  assert.match(row(res, 'gold').now.tilt, /^ow/);
  assert.match(row(res, 'usd').now.tilt, /^ow/);
  // curve 10Y−2Y = −0.2 → inverted: votes against stocks, for bonds
  const curve = row(res, 'spx').now.list.find((v) => v.key === 'curve');
  assert.equal(curve.d, -1);
  res.rows.forEach((r) => ['now', 'next'].forEach((c) => r[c].list.forEach((v) => {
    assert.ok(v.name && v.txt !== undefined && v.why, `${r.asset.k}.${c}.${v.key} has a name, reading and reason`);
    assert.ok(v.go, `${v.key} links to its card`);
  })));
});

test('1-month direction drives the "shifting toward" column', () => {
  const end = '2026-11-27';
  const res = A.compute({
    markets: { vix: ser(end, 38, 27), hyOas: ser(end, 5.2, 4.4), dollar: ser(end, 106, 101.5) },
    extra: { ry10: { value: 1.5, change1m: -0.4 } }
  });
  assert.equal(row(res, 'gold').next.tilt, 'ow2');   // real yield falling + dollar falling
  assert.match(row(res, 'btc').next.tilt, /^ow/);
  assert.equal(row(res, 'usd').next.tilt, 'uw1');
  const vix = row(res, 'spx').next.list.find((v) => v.key === 'vix');
  assert.equal(vix.d, 1);   // VIX ≥ 25 but below last month = fear easing
});

test('every element the card writes to exists, and the script is loaded after overview.js', () => {
  const { HTML } = require('./dom-stub.js');
  ['allocCard', 'allocTable', 'allocSummary', 'allocCoverage'].forEach((id) => assert.match(HTML, new RegExp(`id="${id}"`)));
  A.RULES.forEach((r) => assert.match(HTML, new RegExp(`id="${r.go}"`), `${r.key} → #${r.go} exists`));
  const fs = require('node:fs'), raw = fs.readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(raw.indexOf('id="allocCard"') > raw.indexOf('id="aiBrief"'), 'tilt card is the last card of the Overview tab');
  assert.ok(raw.indexOf('id="allocCard"') < raw.indexOf('id="marketsTab"'));
  assert.ok(raw.indexOf('src="js/overview.js') < raw.indexOf('src="js/allocation.js'));
});

test('Pi Cycle Top only ever votes against BTC: near/just crossed = −1, far = no vote', () => {
  const pi = (x) => row(A.compute({ pi: x }), 'btc').now.list.find((v) => v.key === 'pi');
  assert.equal(pi({ v: 0.95 }).d, -1);
  assert.equal(pi({ v: 0.6, sinceCross: 40 }).d, -1, 'a cross in the last 3 months still counts');
  assert.ok(!pi({ v: 0.8 }).d, '0.75–0.9 is a warning, not a vote');
  assert.ok(!pi({ v: 0.38, ch: -0.01, sinceCross: 2000 }).d);
  assert.match(pi({ v: 0.38 }).why, /75%/);
  assert.equal(pi({ v: 0.38 }).go, 'ocPiPanel');
});
