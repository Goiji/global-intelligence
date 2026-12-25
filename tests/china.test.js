// 🇨🇳 China tab: data function (Investing.com release month rules, Yahoo markets) and the tab's cards. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/china.js');
const T = fn.__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

// Beijing 09:30 = 01:30 UTC
const bj = (y, m, d) => Date.UTC(y, m - 1, d, 1, 30);

test('refOf: NBS PMI on the last day counts for its own month, others for the month before, GDP for last quarter', () => {
  assert.equal(T.refOf(bj(2026, 11, 30), 'auto'), '2026-11-01');   // NBS Nov PMI, 30 Nov
  assert.equal(T.refOf(bj(2025, 1, 27), 'auto'), '2025-01-01');    // Jan PMI moved early for Chinese New Year
  assert.equal(T.refOf(bj(2026, 12, 1), 'auto'), '2026-11-01');    // RatingDog Nov PMI, 1 Dec
  assert.equal(T.refOf(bj(2026, 12, 9), 'auto'), '2026-11-01');    // CPI
  assert.equal(T.refOf(bj(2026, 1, 9), 'auto'), '2025-12-01');     // across the year end
  assert.equal(T.refOf(bj(2026, 3, 16), 'auto'), '2026-02-01');    // Jan+Feb retail sales as one
  assert.equal(T.refOf(bj(2026, 10, 19), 'quarter'), '2026-07-01'); // GDP Q3
  assert.equal(T.refOf(bj(2026, 1, 19), 'quarter'), '2025-10-01'); // GDP Q4 of last year
  assert.equal(T.refOf(bj(2026, 12, 22), 'same'), '2026-12-01');   // LPR
  // 23:30 UTC on 30 Nov is already 1 Dec in Beijing
  assert.equal(T.refOf(Date.UTC(2026, 10, 30, 23, 30), 'auto'), '2026-11-01');
});

const sb = (rows) => JSON.stringify({ data: rows.map((r) => [r[0], r[1], 'No']), attr: rows.map((r) => ({ timestamp: r[0], actual: r[1], forecast: r[2] })) });

test('parseSbcharts + summarize: latest, previous, same month a year ago, a 12-month chart', () => {
  const rows = [];
  for (let i = 0; i < 16; i++) {
    const t = Date.UTC(2025, 8 + i, 14, 8); // loans: mid-month, for the month before
    rows.push([t, 100 + i * 10, 100 + i * 10 - 5]);
  }
  rows.push([Date.UTC(2026, 11, 20), null, 300]); // a row without an actual yet is ignored
  const s = T.summarize('loans', T.parseSbcharts(sb(rows), 'auto'));
  assert.equal(s.date, '2026-11-01');
  assert.equal(s.value, 250);
  assert.equal(s.forecast, 245);
  assert.deepEqual(s.prev, { value: 240, date: '2026-10-01' });
  assert.deepEqual(s.yearAgo, { value: 130, date: '2025-11-01' });
  assert.equal(s.hist.length, 13);
  assert.deepEqual(s.hist[0], ['2025-11-01', 130]);
  assert.deepEqual(s.hist[12], ['2026-11-01', 250]);
  assert.equal(s.releaseDate, '2026-12-14');
  // out-of-range prints are skipped
  assert.throws(() => T.summarize('pmiMfg', T.parseSbcharts(sb([[bj(2026, 11, 30), 5, null]]), 'auto')), /no printed value/);
  // GDP keeps 8 quarters
  const q = [];
  for (let i = 0; i < 12; i++) q.push([Date.UTC(2024, 0 + i * 3, 17, 2), 5 + i / 10, null]);
  const g = T.summarize('gdp', T.parseSbcharts(sb(q), 'quarter'));
  assert.equal(g.hist.length, 8);
  assert.equal(g.date, '2026-07-01');
});

test('marketSummary: 1-day, 1-month and 1-year change, chart = last year', () => {
  const d0 = Date.UTC(2025, 0, 1), rows = [];
  for (let i = 0; i < 600; i++) rows.push([new Date(d0 + i * 86400000).toISOString().slice(0, 10), i < 599 ? 100 : 110]);
  const s = T.marketSummary(rows);
  assert.equal(s.v, 110);
  assert.equal(s.ch1d, 10);
  assert.equal(s.ch1m, 10);
  assert.equal(s.ch1y, 10);
  assert.ok(s.hist.length >= 366 && s.hist.length <= 367);
  assert.throws(() => T.marketSummary(rows.slice(0, 10)), /too little history/);
});

test('handler: one source down is reported missing, the rest still answers', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const ts = Array.from({ length: 400 }, (_, i) => Date.UTC(2025, 10, 1) / 1000 + i * 86400);
  const yahoo = JSON.stringify({ chart: { result: [{ meta: { gmtoffset: 28800 }, timestamp: ts, indicators: { quote: [{ close: ts.map(() => 3600) }] } }] } });
  const pmi = sb([[bj(2026, 10, 31), 49.3, 49.9], [bj(2026, 11, 30), 49.4, 49.4]]);
  const other = sb([[bj(2026, 11, 14), 4.8, 5], [bj(2026, 12, 15), 5, 5]]);
  const seen = [];
  global.fetch = async (url) => {
    url = String(url); seen.push(url);
    if (/events_charts\/us\/1060\.json/.test(url)) return { ok: false, status: 503, text: async () => '' };
    if (/sbcharts/.test(url)) return { ok: true, status: 200, text: async () => (/\/(594|831|753)\.json/.test(url) ? pmi : other) };
    if (/HG%3DF|HG=F/.test(url)) return { ok: false, status: 500, text: async () => '' };
    return { ok: true, status: 200, text: async () => yahoo };
  };
  T._clearCache();
  const res = await fn.handler({});
  const b = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  for (const k of Object.keys(T.MACRO)) assert.ok(seen.some((u) => u.endsWith('/' + T.MACRO[k].id + '.json')), k + ' requested');
  assert.deepEqual(b.missing.sort(), ['macro.loans', 'markets.copper']);
  assert.equal(b.macro.pmiMfg.value, 49.4);
  assert.equal(b.macro.pmiMfg.date, '2026-11-01');
  assert.equal(b.markets.sse.v, 3600);
  assert.match(res.headers['Cache-Control'], /s-maxage=120/);
});

test('page: China tab button, #china link, lazy load, route, cache list, news entry', () => {
  assert.match(HTML, /data-tab="chinaTab" data-en="🇨🇳 China">🇨🇳 จีน</);
  assert.match(HTML, /<section id="chinaTab" class="tabpage">/);
  assert.match(HTML, /#chinaTab \.metric\{position:relative/);   // (i) explainer stays inside its card
  assert.match(HTML, /if\(h === 'china' \|\| h === 'chinatab' \|\| h === 'cn'\) return 'chinaTab'/);
  assert.match(HTML, /us-gainers\|china\)/);
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'functions/[[path]].js'), 'utf8'), /'capital-markets': capitalMarkets, china,/);
  assert.match(fs.readFileSync(path.join(root, 'js/site-news.js'), 'utf8'), /go: 'cnGroups'/);
});

test('cards: built on first open, numbers, colours and TradingView links match the data', async () => {
  const sample = {
    macro: {
      pmiMfg: { value: 49.4, date: '2026-11-01', releaseDate: '2026-11-30', prev: { value: 49.3, date: '2026-10-01' }, forecast: 49.4, hist: [['2025-11-01', 49.2], ['2026-11-01', 49.4]] },
      loans: { value: 220, date: '2026-11-01', releaseDate: '2026-12-14', prev: { value: -100, date: '2026-10-01' }, forecast: 220, yearAgo: { value: 390, date: '2025-11-01' }, hist: [['2025-11-01', 390], ['2026-11-01', 220]] },
      exports: { value: 30.2, date: '2026-11-01', releaseDate: '2026-12-08', prev: { value: 35.2, date: '2026-10-01' }, forecast: 30.5, hist: [['2025-11-01', 5.9], ['2026-11-01', 30.2]] },
      trade: { value: 117.54, date: '2026-11-01', hist: [] },
      gdp: { value: 4.5, date: '2026-07-01', prev: { value: 4.3, date: '2026-04-01' }, hist: [['2024-10-01', 5.4], ['2026-07-01', 4.5]] }
    },
    markets: { cny: { v: 6.6796, date: '2026-12-24', ch1d: -0.38, ch1m: -1.2, ch1y: -6.1, hist: [['2025-12-24', 7.1], ['2026-12-24', 6.6796]] } },
    asOf: '2026-12-25T02:00:00Z'
  };
  const w = makeSandbox({ fetchImpl: async (url) => ({ ok: /china/.test(String(url)), status: /china/.test(String(url)) ? 200 : 503, json: async () => (/china/.test(String(url)) ? sample : {}), text: async () => '' }) });
  await runAllScripts(w);
  await w.chinaActivate();
  const E = w.__elements;
  const groups = E.get('cnGroups').innerHTML;
  for (const k of Object.keys(w.chinaCards)) assert.match(groups, new RegExp('id="cn_' + k + '"'), k);
  for (const s of ['ECONOMICS%3ACNBCOI&amp;interval=1M', 'ECONOMICS%3ACNGDPYY&amp;interval=3M', 'ECONOMICS%3ACNIRYY', 'ECONOMICS%3ACNPPIYY', 'ECONOMICS%3ACNINTR', 'ECONOMICS%3ACNHPI', 'SSE%3A000001', 'HSI%3AHSI', 'FX_IDC%3AUSDCNY', 'COMEX%3AHG1!'])
    assert.ok(groups.includes(s), s);
  assert.equal(E.get('cn_pmiMfg').innerHTML, '49.4');
  assert.match(E.get('cn_pmiMfg').className, /tone-bad/);
  assert.match(E.get('cn_pmiMfgInfo').innerHTML, /หดตัว/);
  assert.equal(E.get('cn_loans').innerHTML, '¥220 bn');
  assert.match(E.get('cn_loansInfo').innerHTML, /น้อยกว่าเดือนเดียวกันปีก่อน/);
  assert.match(E.get('cn_loansInfo').innerHTML, /ปีก่อน ¥390 bn/);
  assert.match(E.get('cn_exportsInfo').innerHTML, /ได้ดุลการค้า <b>\$117\.5 bn<\/b>/);
  assert.match(E.get('cn_gdpInfo').innerHTML, /Q3 2026/);
  assert.match(E.get('cn_cny').className, /tone-good/);   // yuan 1.2% stronger in a month
  // charts: one per card with data, coloured like the verdict, labelled with the real span
  assert.match(E.get('sp_cn_pmiMfg').innerHTML, /stroke="var\(--bad\)"/);
  assert.match(E.get('sp_cn_pmiMfg').innerHTML, /พ\.ย\. 25 – พ\.ย\. 26/);
  assert.match(E.get('sp_cn_gdp').innerHTML, /Q4 2024 – Q3 2026/);
  assert.match(E.get('sp_cn_cny').innerHTML, /7\.1000 → 6\.6796/);
  assert.match(E.get('cn_retailInfo').textContent, /ดึงไม่สำเร็จ/);
});

test('verdicts: thresholds', async () => {
  const w = await runAllScripts(makeSandbox());
  const v = w.chinaVerdicts;
  assert.equal(v.pmi(51).dot, '🟢'); assert.equal(v.pmi(50).dot, '🟡'); assert.equal(v.pmi(49.9).dot, '🔴');
  assert.equal(v.cpi(-0.1).dot, '🔴'); assert.equal(v.cpi(0.6).dot, '🟡'); assert.equal(v.cpi(2).dot, '🟢'); assert.equal(v.cpi(3.5).dot, '🟡');
  assert.equal(v.ppi(5.3).dot, '🟡'); assert.equal(v.ppi(-2).dot, '🔴'); assert.equal(v.ppi(1).dot, '🟢');
  assert.equal(v.lpr(3, 3).dot, '🟡'); assert.equal(v.lpr(3, 3.1).dot, '🟢'); assert.equal(v.lpr(3.1, 3).dot, '🔴');
  assert.equal(v.house(-2.2).dot, '🟡'); assert.equal(v.house(-3).dot, '🔴'); assert.equal(v.house(0.1).dot, '🟢');
  assert.equal(v.cny(1).dot, '🔴'); assert.equal(v.cny(-1).dot, '🟢'); assert.equal(v.cny(0.5).dot, '🟡');
});
