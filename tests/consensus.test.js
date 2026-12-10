// Unit tests for consensus.js — run with:  npm test
//
// The fixtures below reproduce the markup the Investing.com event pages actually render, in both
// the Thai and the English variants, including the two traps that bit the first version:
//   • Nonfarm Payrolls is reported in thousands ("162.00 พัน" / "162K"), not as a raw count
//   • the Thai release date comes with a stray space inside the month abbreviation ("ก.ย. 2026")
// A parser failure here is not fatal in production (the page falls back to the baked-in
// consensus), which is exactly why it has to be covered by tests instead of by users.

const test = require('node:test');
const assert = require('node:assert/strict');
const { __test } = require('../netlify/functions/consensus.js');

const { parseEventPage, parseNumber, parseDate, toText, EVENTS } = __test;

const THAI_CPI = `
<div class="summary">
  <h1>ดัชนีราคาผู้บริโภค (CPI) สหรัฐอเมริกา</h1>
  <div class="bold">ประกาศล่าสุด</div><div>11 ก.ย. 2026</div>
  <div class="bold">ตามจริง</div><div>3.4%</div>
  <div class="bold">คาดการณ์</div><div>3.4%</div>
  <div class="bold">ก่อนหน้า</div><div>3.4%</div>
</div>
<table>
  <tr><td>11 ก.ย. 2026 ( ส.ค.)</td><td>08:30</td><td>3.4%</td><td>3.4%</td><td>3.4%</td></tr>
  <tr><td>12 ส.ค. 2026 ( ก.ค.)</td><td>08:30</td><td>3.4%</td><td>3.4%</td><td>3.5%</td></tr>
</table>`;

const THAI_NFP = `
<div class="summary">
  <h1>การจ้างงานนอกภาคการเกษตร สหรัฐอเมริกา</h1>
  <div>ประกาศล่าสุด</div><div>04 ก.ย. 2026</div>
  <div>ตามจริง</div><div>162.00 พัน</div>
  <div>คาดการณ์</div><div>55.00 พัน</div>
  <div>ก่อนหน้า</div><div>21.00 พัน</div>
</div>`;

const EN_CORE_CPI = `
<div class="summary">
  <h2>U.S. Core Consumer Price Index (CPI) YoY</h2>
  <dl>
    <dt>Latest Release</dt><dd>Sep 11, 2026</dd>
    <dt>Actual</dt><dd>2.4%</dd>
    <dt>Forecast</dt><dd>2.4%</dd>
    <dt>Previous</dt><dd>2.5%</dd>
  </dl>
</div>`;

test('toText strips scripts/styles/tags and collapses whitespace', () => {
  const text = toText('<style>a{}</style><div>กาแฟ  &amp; ชา</div><script>x=1</script>');
  assert.equal(text, 'กาแฟ & ชา');
});

test('parseNumber understands percent, Thai thousands and K/M suffixes', () => {
  assert.deepEqual(parseNumber('3.4% 3.4% ก่อนหน้า'), { value: 3.4, unit: '%' });
  assert.deepEqual(parseNumber('162.00 พัน'), { value: 162000, unit: 'พัน' });
  assert.deepEqual(parseNumber('55.00 พัน'), { value: 55000, unit: 'พัน' });
  assert.deepEqual(parseNumber('-23.00 พัน'), { value: -23000, unit: 'พัน' });
  assert.deepEqual(parseNumber('162K'), { value: 162000, unit: 'K' });
  assert.equal(parseNumber('ไม่มีข้อมูล'), null);
  assert.equal(parseNumber(''), null);
});

test('parseDate handles Thai and English release dates', () => {
  assert.equal(parseDate('11 ก.ย. 2026'), '2026-09-11');
  assert.equal(parseDate('04 ก.ย. 2026'), '2026-09-04');
  assert.equal(parseDate('02 ต.ค. 2026 (ก.ย.)'), '2026-10-02');
  assert.equal(parseDate('Sep 11, 2026'), '2026-09-11');
  assert.equal(parseDate('Dec 18, 2025'), '2025-12-18');
  assert.equal(parseDate('ไม่มี'), null);
});

test('parseEventPage reads the Thai CPI page', () => {
  assert.deepEqual(parseEventPage(THAI_CPI), {
    actual: 3.4,
    forecast: 3.4,
    previous: 3.4,
    unit: '%',
    releaseDate: '2026-09-11',
    upcoming: null, // every row in the table already has an Actual
    hasAnyValue: true
  });
});

test('parseEventPage scales Nonfarm Payrolls from thousands to jobs', () => {
  const p = parseEventPage(THAI_NFP);
  assert.equal(p.actual, 162000);
  assert.equal(p.forecast, 55000);
  assert.equal(p.previous, 21000);
  assert.equal(p.releaseDate, '2026-09-04');
});

test('parseEventPage reads the English Core CPI page', () => {
  const p = parseEventPage(EN_CORE_CPI);
  assert.deepEqual([p.actual, p.forecast, p.previous], [2.4, 2.4, 2.5]);
  assert.equal(p.releaseDate, '2026-09-11');
});

test('parseEventPage is honest about pages it cannot read', () => {
  const p = parseEventPage('<html><body><h1>Just a moment…</h1><p>Checking your browser</p></body></html>');
  assert.equal(p.hasAnyValue, false, 'a Cloudflare challenge page must not look like data');
  assert.equal(p.actual, null);
  assert.equal(p.forecast, null);
});

test('the event table points at the pages the dashboard needs', () => {
  assert.deepEqual(Object.keys(EVENTS).sort(), ['claims', 'coreCpi', 'cpi', 'crude', 'fed', 'homeSales', 'ismMfg', 'ismSvc', 'nfp', 'ppi', 'retail', 'unrate']);
  for (const [key, spec] of Object.entries(EVENTS)) {
    assert.match(spec.slug, /-\d+$/, `${key} must end with the Investing.com event id`);
    assert.ok(Array.isArray(spec.range) && spec.range.length === 2, `${key} needs a sanity range`);
  }
  assert.equal(EVENTS.cpi.slug, 'cpi-733');            // the page the user linked
  assert.equal(EVENTS.coreCpi.slug.endsWith('-736'), true);
  assert.equal(EVENTS.nfp.slug, 'nonfarm-payrolls-227');
  assert.equal(EVENTS.ppi.slug, 'ppi-238');            // U.S. PPI MoM
  assert.equal(EVENTS.claims.slug, 'initial-jobless-claims-294');
});

// The PPI MoM page as it looked before the 10 Sep 2026 release: the summary block still describes the
// August print, and the history table already lists the next release with a Forecast but no Actual.
const EN_PPI_BEFORE_RELEASE = `
<div class="summary">
  <h1>United States Producer Price Index (PPI) MoM</h1>
  <dl>
    <dt>Latest Release</dt><dd>Aug 13, 2026</dd>
    <dt>Actual</dt><dd>0.0%</dd>
    <dt>Forecast</dt><dd>0.2%</dd>
    <dt>Previous</dt><dd>-0.1%</dd>
  </dl>
</div>
<table class="genTbl">
  <thead><tr><th>Release Date</th><th>Time</th><th>Actual</th><th>Forecast</th><th>Previous</th></tr></thead>
  <tbody>
    <tr><td class="left">Oct 15, 2026 (Sep)</td><td>12:30</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>
    <tr><td class="left">Sep 10, 2026 (Aug)</td><td>12:30</td><td class="noWrap"><span></span>&nbsp;</td><td class="noWrap">0.4%</td><td class="noWrap">0.0%</td></tr>
    <tr><td class="left">Aug 13, 2026 (Jul)</td><td>12:30</td><td class="noWrap">0.0%</td><td class="noWrap">0.2%</td><td class="noWrap">-0.1%</td></tr>
    <tr><td class="left">Jul 15, 2026 (Jun)</td><td>12:30</td><td class="noWrap">-0.3%</td><td class="noWrap">0.0%</td><td class="noWrap">0.6%</td></tr>
  </tbody>
</table>`;

test('parseEventPage reads the next release forecast before the number is out', () => {
  const p = parseEventPage(EN_PPI_BEFORE_RELEASE);
  assert.deepEqual([p.actual, p.forecast, p.previous], [0, 0.2, -0.1]);
  // the row without a forecast yet (Oct) is skipped; the Sep 10 row is the next release
  assert.deepEqual(p.upcoming, { releaseDate: '2026-09-10', forecast: 0.4, previous: 0 });
});

test('a "forecasts" mention above the summary block does not hide the forecast (Oct 2026 regression)', () => {
  const page = `<div class="cta">Trade based on real-time economic data and forecasts.</div>
    <div>Latest Release</div><div>Oct 14, 2026</div>
    <div>Actual</div><div>3.7%</div><div>Forecast</div><div>3.6%</div><div>Previous</div><div>3.4%</div>`;
  const p = parseEventPage(page);
  assert.deepEqual([p.actual, p.forecast, p.previous, p.releaseDate], [3.7, 3.6, 3.4, '2026-10-14']);
});

test('the forecast falls back to the history row of the same release', () => {
  const page = `<div>Latest Release</div><div>Oct 15, 2026</div><div>Actual</div><div>1.3%</div>
    <div>Forecast</div><div>&nbsp;</div><div>Previous</div><div>0.5%</div>
    <table><tr><td>Oct 15, 2026 (Sep)</td><td>12:30</td><td>1.3%</td><td>0.6%</td><td>0.5%</td></tr></table>`;
  const p = parseEventPage(page);
  assert.equal(p.forecast, 0.6);
  assert.equal(p.upcoming, null);
});

test('parseUpcoming handles the Thai page and payrolls in thousands', () => {
  const { parseUpcoming } = __test;
  const thaiNfp = `<table>
    <tr><td>06 พ.ย. 2026 ( ต.ค.)</td><td>19:30</td><td>&nbsp;</td><td>70.00 พัน</td><td>90.00 พัน</td></tr>
    <tr><td>02 ต.ค. 2026 ( ก.ย.)</td><td>19:30</td><td>90.00 พัน</td><td>60.00 พัน</td><td>162.00 พัน</td></tr>
  </table>`;
  assert.deepEqual(parseUpcoming(thaiNfp), { releaseDate: '2026-11-06', forecast: 70000, previous: 90000 });
  assert.equal(parseUpcoming(THAI_CPI), null, 'released rows are never "upcoming"');
  assert.equal(parseUpcoming('<p>Just a moment…</p>'), null);
});

test('consensus cache is short around a release and never outlives the 12:25 UTC window', () => {
  const { consensusTtlMs } = __test;
  const H = 60 * 60 * 1000;
  assert.equal(consensusTtlMs(new Date('2026-10-21T13:00:00Z')), 3 * H);         // quiet day
  assert.equal(consensusTtlMs(new Date('2026-10-14T13:00:00Z')), 3 * 60 * 1000);  // CPI day, first hours after release
  assert.equal(consensusTtlMs(new Date('2026-10-14T16:00:00Z')), 10 * 60 * 1000); // CPI day, later
  assert.equal(consensusTtlMs(new Date('2026-10-14T12:00:00Z')), 25 * 60 * 1000); // CPI day, until 12:25
  assert.equal(consensusTtlMs(new Date('2026-10-14T21:00:00Z')), 3 * H);         // evening
});
