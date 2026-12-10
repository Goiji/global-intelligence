// US oil stocks card (EIA weekly inventories): econ-extra payload, calendar schedule, card render,
// crude forecast from /consensus, and its vote in the asset tilt table.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../netlify/functions/econ-extra.js').__test;
const cal = require('../netlify/functions/calendar.js').__test;
const { EVENTS } = require('../netlify/functions/consensus.js').__test || {};
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

// weekly FRED-like series, newest first, thousand barrels
function weekly(latest, step, n, end = '2026-12-04') {
  const t = Date.parse(end + 'T00:00:00Z');
  return Array.from({ length: n }, (_, i) => ({ date: new Date(t - i * 7 * 86400000).toISOString().slice(0, 10), value: latest - i * step }));
}

test('oilStocksSummary: weekly change per product, 3-product total, 4-week total, crude vs 5-year average', () => {
  // the latest week jumps by the headline numbers; older weeks drift down 100k a week
  const jump = (latest, ch) => weekly(latest, 100, 280, '2026-12-11').map((o, i) => (i === 0 ? o : { date: o.date, value: o.value - ch + 100 }));
  const s = T.oilStocksSummary({
    crude: jump(430400, 2400),
    gasoline: jump(220000, 4400),
    distillates: jump(120000, 5900)
  });
  assert.equal(s.date, '2026-12-11');
  assert.deepEqual(s.products.crude, { level: 430.4, change: 2.4 });
  assert.equal(s.products.gasoline.change, 4.4);
  assert.equal(s.products.distillates.change, 5.9);
  assert.equal(s.value, 12.7);
  assert.equal(s.total4w, 13.6);   // 12.7 this week + 3 × 0.3 the weeks before
  assert.ok(s.crudeAvg5 < 430.4 && s.crudeVsAvg5Pct > 0);
  assert.ok(s.hist.length >= 50 && s.hist.length <= 54, 'about a year of weekly points');
  assert.equal(s.hist[s.hist.length - 1][0], '2026-12-11');
  assert.equal(s.hist[s.hist.length - 1][1], 770.4);
});

test('oilStocksSummary: a missing week never shows up as a weekly change', () => {
  const crude = weekly(430000, 1000, 20).filter((o) => o.date !== '2026-11-27');
  const s = T.oilStocksSummary({ crude, gasoline: weekly(220000, 1000, 20), distillates: weekly(120000, 1000, 20) });
  assert.equal(s.products.crude.change, null);
  assert.equal(s.value, null);
  assert.equal(s.crudeVsAvg5Pct, null, 'no 5 years of history → no average');
  assert.throws(() => T.oilStocksSummary({ crude: [{ date: '2026-12-04', value: 5 }] }), /not enough/);
});

test('calendar: EIA report on Wednesday 10:30 ET, Thursday 11:00 ET after a Monday–Wednesday holiday', () => {
  const a = cal.oilEvents(new Date('2026-12-10T12:00:00Z'));
  assert.deepEqual(a.map((e) => e.date), ['2026-12-16', '2026-12-23']);
  assert.equal(a[0].at, '2026-12-16T15:30:00.000Z');
  assert.equal(a[0].key, 'oil');
  // Labor Day 2026-09-07 → Thursday 2026-09-10 11:00 EDT
  const b = cal.oilEvents(new Date('2026-09-07T00:00:00Z'));
  assert.equal(b[0].date, '2026-09-10');
  assert.equal(b[0].at, '2026-09-10T15:00:00.000Z');
  // MLK day 2027-01-18
  assert.equal(cal.oilEvents(new Date('2027-01-16T00:00:00Z'))[0].date, '2027-01-21');
  assert.ok(cal.isFederalHoliday(2026, 12, 25));
  assert.ok(cal.isFederalHoliday(2026, 7, 3), 'July 4 on Saturday is observed Friday');
  assert.ok(!cal.isFederalHoliday(2026, 12, 16));
});

test('consensus reads the EIA crude event from Investing.com', () => {
  const src = fs.readFileSync(path.join(__dirname, '../netlify/functions/consensus.js'), 'utf8');
  assert.match(src, /crude: \{ slug: 'eia-crude-oil-inventories-75'/);
  if (EVENTS) assert.ok(EVENTS.crude);
});

function oilPayload(extra = {}) {
  return {
    items: {
      oilStocks: Object.assign({
        value: 12.7, date: '2026-12-04', total4w: 6.2, crudeAvg5: 440.1, crudeVsAvg5Pct: -2.2,
        products: { crude: { level: 430.4, change: 2.4 }, gasoline: { level: 220, change: 4.4 }, distillates: { level: 120, change: 5.9 } },
        hist: [['2026-11-27', 757.7], ['2026-12-04', 770.4]]
      }, extra)
    },
    ttl: 1800
  };
}
function stub(payload, consensus) {
  return async (url) => {
    const u = String(url);
    const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) });
    if (u.includes('/.netlify/functions/econ-extra')) return ok(payload);
    if (consensus && u.includes('/.netlify/functions/consensus')) return ok(consensus);
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
  };
}
const txt = (sb, id) => String(sb.document.getElementById(id).innerHTML || '') + ' ' + String(sb.document.getElementById(id).textContent || '');

test('card: big number = 3-product total, green for a build, each product listed with crude forecast', async () => {
  const cons = { events: { crude: { actual: 2.4e6, forecast: -1.5e6, previous: 0.6e6, releaseDate: '2026-12-09' } }, ttl: 3600 };
  const sb = makeSandbox({ fetchImpl: stub(oilPayload(), cons) });
  await runAllScripts(sb);
  await new Promise((r) => setTimeout(r, 30));
  assert.match(txt(sb, 'oilStocks'), /\+12\.7M/);
  assert.match(sb.document.getElementById('oilStocks').className, /tone-good/);
  assert.match(txt(sb, 'oilStocksInfo'), /🟢 ของล้น ราคาน้ำมันมักอ่อน เงินเฟ้อเบาลง/);
  assert.match(txt(sb, 'oilStocksInfo'), /4 สัปดาห์/);
  const parts = txt(sb, 'oilStocksParts');
  assert.match(parts, /น้ำมันดิบ/);
  assert.match(parts, /เบนซิน/);
  assert.match(parts, /ดีเซล/);
  assert.match(parts, /\+5\.9M/);
  assert.match(parts, /คาด −1\.5M, สูงกว่าคาด/);
  assert.match(parts, /ต่ำกว่าค่าเฉลี่ย 5 ปีช่วงเดียวกัน 2\.2%/);
});

test('card: a newer Investing.com crude print is shown until FRED catches up; English has no Thai', async () => {
  const cons = { events: { crude: { actual: -3.1e6, forecast: -1e6, releaseDate: '2026-12-16' } }, ttl: 3600 };
  const sb = makeSandbox({ fetchImpl: stub(oilPayload({ value: -4.2 }), cons) });
  sb.localStorage.setItem('gi-lang', 'en');
  await runAllScripts(sb);
  await new Promise((r) => setTimeout(r, 30));
  assert.match(sb.document.getElementById('oilStocks').className, /tone-bad/);
  assert.match(txt(sb, 'oilStocksInfo'), /Tight supply/);
  assert.match(txt(sb, 'oilStocksParts'), /🆕 Released .*crude <b>−3\.1M<\/b> \(forecast −1\.0M\)/);
  const THAI = /[฀-๿]/;
  for (const id of ['oilStocks', 'oilStocksInfo', 'oilStocksParts']) assert.ok(!THAI.test(txt(sb, id)), `#${id} has Thai`);
});

test('verdict thresholds: ±3M barrels a week', async () => {
  const sb = makeSandbox({ fetchImpl: stub(oilPayload()) });
  await runAllScripts(sb);
  const V = sb.window.extraVerdicts;
  assert.equal(V.oilStocks(3).dot, '🟢');
  assert.equal(V.oilStocks(2.9).dot, '🟡');
  assert.equal(V.oilStocks(-3).dot, '🔴');
});

test('wired: calendar row jumps to the card, tilt table has the oil vote, site news entry', () => {
  const JS = fs.readFileSync(path.join(__dirname, '../js/overview.js'), 'utf8');
  assert.match(JS, /oil:'oilStocks'/);
  assert.match(JS, /\['nextOilStocks','crude'\]/);
  const AL = fs.readFileSync(path.join(__dirname, '../js/allocation.js'), 'utf8');
  assert.match(AL, /key: 'oil', go: 'oilStocks'/);
  assert.match(HTML, /สต็อกน้ำมัน · เงินเฟ้อที่ตลาดคาด/);
  const NEWS = fs.readFileSync(path.join(__dirname, '../js/site-news.js'), 'utf8');
  assert.match(NEWS, /go: 'oilStocks'/);
});

test('parseEiaWeekly reads EIA history rows (both quote styles, January week in a December row)', () => {
  const row = (label, cells, q = "'") => `<tr>\r <td class=${q}B6${q}>&nbsp;&nbsp;${label}</td>` + cells.map(([d, v]) => `\r <td class=${q}B5${q}>${d}&nbsp;</td>\r <td class=${q}B3${q}>${v}&nbsp;&nbsp;&nbsp;</td>`).join('') + '</tr>';
  const html = row('2025-Dec', [['12/26', '420,100'], ['01/02', '421,000'], ['&nbsp;', '&nbsp;']]) +
    row('2026-Nov', [['11/27', '422,194']], '"') + row('2026-Dec', [['12/04', '424,555']], '"');
  const obs = T.parseEiaWeekly(html);
  assert.deepEqual(obs.map((o) => o.date), ['2026-12-04', '2026-11-27', '2026-01-02', '2025-12-26']);
  assert.equal(obs[0].value, 424555);
  assert.throws(() => T.parseEiaWeekly('<html>Access Restricted</html>'), /no weekly rows/);
});

test('parseEiaSummary: 6-week table fills a product whose history page failed', () => {
  const th = ['10/30/26', '11/06/26', '11/13/26', '11/20/26', '11/27/26', '12/04/26'].map((d) => `<th class="Series5">${d}</th>`).join('\r\n');
  const row = (id, vals) => `<tr class="DataRow"><td class="DataStub"><table><tr><td class="DataStub1">x</td></tr></table></td>`
    + vals.map((v, i) => `<td width="76" class="${i === vals.length - 1 ? 'Current2' : 'DataB'}">${v}</td>`).join('')
    + `<td class="DataHist"><a href="./hist/LeafHandler.ashx?n=PET&s=${id}&f=W">1982-2026</a></td></tr>`;
  const html = `<tr>${th}</tr>` + row('WCESTUS1', ['409,760', '414,417', '417,797', '418,906', '422,194', '424,555'])
    + row('WD0ST_NUS_1', ['1', '2', '3', '4', '5', '6']) + row('WDISTUS1', ['99,259', '103,330', '104,901', '105,616', '106,809', '112,703']);
  const r = T.parseEiaSummary(html, ['WCESTUS1', 'WGTSTUS1', 'WDISTUS1']);
  assert.equal(r.WDISTUS1[0].date, '2026-12-04');
  assert.equal(r.WDISTUS1[0].value, 112703);
  assert.equal(r.WCESTUS1.length, 6);
  assert.equal(r.WGTSTUS1, undefined);
  const m = T.mergeWeekly([{ date: '2026-11-27', value: 1 }, { date: '2026-11-20', value: 0 }], r.WCESTUS1);
  assert.equal(m[0].date, '2026-12-04');
  assert.equal(m.find((o) => o.date === '2026-11-27').value, 422194);
  assert.equal(m[m.length - 1].date, '2026-10-30');
});
