// 🔔 "What changed" card (js/alerts.js) — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const reading = (key, now, nowWhy, next = {}, nextWhy = '') => ({ key, go: key + 'Card', name: key.toUpperCase(), txt: '1', now, next, nowWhy, nextWhy });
const rows = (tilts) => Object.entries(tilts).map(([k, t]) => ({ asset: { k, name: k }, now: { tilt: t } }));

test('a rule whose vote changes is listed once, with the old and new reason', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const first = A.diff({ readings: [reading('vix', { spx: 1 }, 'calm'), reading('hy', {}, 'normal')], rows: rows({ spx: 'ow1' }), used: 2, total: 2 }, null);
  assert.equal(first.changes.length, 0, 'nothing to compare on the first visit');
  const second = A.diff({ readings: [reading('vix', { spx: -1, gold: 1 }, 'heavy fear'), reading('hy', {}, 'normal')], rows: rows({ spx: 'uw1' }), used: 2, total: 2 }, first);
  const vix = second.changes.find((c) => c.key === 'vix');
  assert.equal(vix.from, 'calm');
  assert.equal(vix.to, 'heavy fear');
  assert.equal(vix.col, 'now');
  assert.equal(second.changes.filter((c) => c.key === 'hy').length, 0, 'unchanged rules are not listed');
  const t = second.changes.find((c) => c.key === 'tilt:spx');
  assert.ok(t, 'overall tilt change listed');
  assert.equal(t.dir, -1);
});

test('missing indicators keep their old state; the overall tilt is only compared with every indicator loaded', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const a = A.diff({ readings: [reading('vix', { spx: 1 }, 'calm'), reading('pi', {}, 'far')], rows: rows({ btc: 'ow1' }), used: 2, total: 2 }, null);
  const b = A.diff({ readings: [reading('vix', { spx: 1 }, 'calm')], rows: rows({ btc: 'mix' }), used: 1, total: 2 }, a);
  assert.equal(b.changes.length, 0);
  assert.ok(b.snap.pi, 'pi kept');
  assert.equal(b.tilt.btc, 'ow1', 'partial load does not overwrite the tilt');
});

test('bell in the tab bar next to the language switch opens the list; the list lives in the bar so every tab has it', () => {
  const nav = HTML.slice(HTML.indexOf('<nav class="tabbar">'), HTML.indexOf('</nav>'));
  assert.match(nav, /id="alertsBell"[^>]*aria-controls="alertsCard"/);
  assert.match(nav, /id="alertsBadge" hidden/);
  assert.match(nav, /<section class="card al-pop" id="alertsCard" hidden/, 'closed until the bell is pressed');
  assert.ok(nav.indexOf('id="alertsBell"') < nav.indexOf('class="lang-toggle"'), 'bell sits just before the language switch');
  assert.match(nav, /id="alertsList"/);
  assert.match(nav, /id="alertsNotify" hidden/);
  assert.ok(HTML.indexOf('js/alerts.js') < HTML.indexOf('js/allocation.js'));
});

test('badge counts only items newer than the last time the list was opened', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  sb.GI_NEWS = [];
  sb.localStorage.setItem(A.KEY + ':seen', String(now - 60000));
  A.badge([{ t: now - 1000 }, { t: now - 2000 }, { t: now - 120000 }]);
  const b = sb.document.getElementById('alertsBadge');
  assert.equal(b.hidden, false);
  assert.equal(b.textContent, '2');
  A.badge([{ t: now - 120000 }]);
  assert.equal(b.hidden, true);
});

test('site news: listed in the bell, new ones counted on the badge, first-time visitors only see the last week as new', async () => {
  const sb = makeSandbox();
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  await runAllScripts(sb);
  const A = sb.__alertsTest;
  sb.GI_NEWS = [
    { at: iso(now - 3600000), th: 'ใหม่ล่าสุด', go: 'gdp' },
    { at: iso(now - 10 * 86400000), th: 'สิบวันก่อน' },
    { at: iso(now - 40 * 86400000), th: 'เก่าเกินแสดง' }
  ];
  assert.equal(A.news().length, 2, 'older than 30 days is not shown');
  const b = sb.document.getElementById('alertsBadge');
  A.badge([]);
  assert.equal(b.textContent, '1', 'never opened the bell: only the last 7 days count');
  sb.localStorage.setItem(A.KEY + ':seen', String(now - 20 * 86400000));
  A.badge([]);
  assert.equal(b.textContent, '2', 'everything since the last look counts');
  A.setOpen(true);
  assert.match(sb.document.getElementById('alertsNewsList').innerHTML, /class="n new" data-go="gdp"/, 'still marked new in the box that was just opened');
  A.badge([]);
  assert.equal(b.hidden, true, 'opening the bell clears the count');
});

test('opening the bell clears the count even for a news entry timed a little in the future', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  sb.GI_NEWS = [{ at: new Date(now + 30 * 60000).toISOString(), th: 'ตั้งเวลาล่วงหน้า', en: 'ahead' }];
  sb.localStorage.setItem(A.KEY + ':seen', String(now - 86400000));
  const b = sb.document.getElementById('alertsBadge');
  A.badge([]);
  assert.equal(b.textContent, '1');
  A.setOpen(true);
  A.badge([]);
  assert.equal(b.hidden, true, 'badge gone after opening');
});

test('every site-news entry has a valid time, Thai text, and points at a real element', () => {
  const fs = require('node:fs'), path = require('node:path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'site-news.js'), 'utf8');
  const win = {}; new Function('window', src)(win);
  assert.ok(win.GI_NEWS.length > 0);
  let prev = Infinity;
  for (const n of win.GI_NEWS) {
    const t = Date.parse(n.at);
    assert.ok(isFinite(t) && /[+-]\d\d:\d\d$|Z$/.test(n.at), n.at + ' has a time zone');
    assert.ok(t <= prev, 'newest first: ' + n.at); prev = t;
    assert.ok(n.th && n.en, 'Thai and English text');
    if (n.go) assert.ok(HTML.includes('id="' + n.go + '"'), n.go + ' exists in index.html');
  }
});

test('calendar: a release shows in the bell once its number is out (Investing.com print, or the card changing after release time)', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  const card = sb.document.getElementById('cpiYoy');
  const ev = (cons) => [{ key: 'cpi', date: '2026-12-10', at: new Date(now - 60000).toISOString(), name: 'CPI', go: 'cpiYoy', cons }];
  // seen before release time with last month's number on the card
  card.textContent = '3.0%';
  let st = { cal2: A.calCheck([{ key: 'cpi', date: '2026-12-10', at: new Date(now + 3600000).toISOString(), name: 'CPI', go: 'cpiYoy', cons: null }], {}, now).cal };
  assert.equal(st.cal2['cpi|2026-12-10'].base, '3.0%');
  // just after release: card still old, no Investing print → nothing yet
  let r = A.calCheck(ev(null), st, now + 2 * 3600000);
  assert.equal(r.changes.length, 0);
  // card moves to the new number → one alert
  card.textContent = '3.2%';
  r = A.calCheck(ev(null), st, now + 2 * 3600000);
  assert.equal(r.changes.length, 1);
  assert.equal(r.changes[0].to, '3.2%');
  assert.equal(r.changes[0].col, 'cal');
  assert.equal(A.calCheck(ev(null), { cal2: r.cal }, now + 2 * 3600000).changes.length, 0, 'only once per release');
});

test('calendar: first visit after a release alerts only with an Investing.com print for that date, and old releases are dropped', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  sb.document.getElementById('nfp').textContent = '+150K';
  const past = new Date(now - 3600000).toISOString();
  assert.equal(A.calCheck([{ key: 'jobs', date: '2026-12-04', at: past, name: 'NFP', go: 'nfp', cons: null }], {}, now).changes.length, 0, 'no baseline and no print → no guess');
  const r = A.calCheck([{ key: 'jobs', date: '2026-12-04', at: past, name: 'NFP', go: 'nfp', cons: { actual: 'NFP +150K jobs', forecast: 'NFP +120K jobs' } }], {}, now);
  assert.equal(r.changes.length, 1);
  assert.match(r.changes[0].txt, /120K/);
  const old = A.calCheck([], { cal2: { 'x|2026-11-01': { at: now - 5 * 86400000, done: 1 } } }, now);
  assert.equal(Object.keys(old.cal).length, 0);
});

test('calendar alert line: name, actual, forecast and how far above/below', async () => {
  const sb = await runAllScripts(makeSandbox());
  const f = sb.__calLineTest;
  assert.equal(f('nfp', -6000, 92000), 'จ้างงานใหม่ (NFP) −6,000 ตำแหน่ง · คาด +92,000 → ต่ำกว่าคาด 98,000');
  assert.equal(f('unrate', 4.0, 4.1), 'อัตราว่างงาน 4.0% · คาด 4.1% → ต่ำกว่าคาด 0.1%');
  assert.equal(f('ismSvc', 55.8, 54.6), 'ISM ภาคบริการ 55.8 · คาด 54.6 → สูงกว่าคาด 1.2');
  assert.equal(f('fed', 4, 4), 'ดอกเบี้ย Fed (ขอบบน) 4.00% · คาด 4.00% → ตรงกับที่คาด');
  assert.equal(f('claims', 181000, null), 'คนขอรับสวัสดิการว่างงาน 181K');
});

test('company BTC buys and sells: listed once the holdings change by 1 BTC or more; the first look only remembers', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  const first = A.coCheck([{ name: 'Strategy', btc: 852500 }, { name: 'Metaplanet', btc: 44000 }], {}, now);
  assert.equal(first.changes.length, 0, 'nothing to compare on the first look');
  assert.equal(first.co.Metaplanet, 44000);
  const second = A.coCheck([{ name: 'Strategy', btc: 860000 }, { name: 'Metaplanet', btc: 24959 }, { name: 'New Co', btc: 5000 }, { name: 'Bad', btc: null }], { co: first.co }, now);
  assert.equal(second.changes.length, 2, 'a newcomer with no earlier number is not listed');
  const mp = second.changes.find((c) => c.name === 'Metaplanet');
  assert.equal(mp.dir, -1);
  assert.match(mp.to, /19,041/);
  assert.match(mp.txt, /24,959/);
  assert.equal(mp.go, 'ocMstrTop');
  assert.ok(sb.document.getElementById('ocMstrTop') || /id="ocMstrTop"/.test(HTML), 'jump target exists');
  assert.equal(second.changes.find((c) => c.name === 'Strategy').dir, 1);
  assert.equal(A.coCheck([{ name: 'Strategy', btc: 860000.4 }], { co: second.co }, now).changes.length, 0, 'rounding noise is ignored');
});

test('the indicator check keeps the remembered company holdings', async () => {
  const sb = await runAllScripts(makeSandbox());
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'js', 'alerts.js'), 'utf8');
  assert.match(src, /co: st\.co, coAt: st\.coAt, at: now/);
});

test('items newer than the last look are tagged new, with a divider before the ones seen before, and stay tagged in the box just opened', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  sb.GI_NEWS = [];
  const mk = (key, t) => ({ key, go: key + 'Card', name: key.toUpperCase(), col: 'now', from: 'a', to: 'b', dir: 1, t });
  sb.localStorage.setItem(A.KEY, JSON.stringify({ at: now, firstAt: now - 86400000, log: [mk('vix', now - 60000), mk('hy', now - 120000), mk('pi', now - 3 * 3600000)] }));
  sb.localStorage.setItem(A.KEY + ':seen', String(now - 3600000));
  A.setOpen(true);
  const html = sb.document.getElementById('alertsList').innerHTML;
  assert.equal((html.match(/class="g new"/g) || []).length, 2, 'two items newer than the last look');
  assert.equal((html.match(/class="ac-new"/g) || []).length, 2);
  assert.match(html, /ac-div-new">ใหม่ 2 รายการ/);
  assert.ok(html.indexOf('class="ac-div">') > html.indexOf('data-go="hyCard"') && html.indexOf('class="ac-div">') < html.indexOf('data-go="piCard"'), 'divider sits between new and seen items');
  assert.equal(sb.document.getElementById('alertsBadge').hidden, true, 'opening clears the badge');
  A.setOpen(false); A.setOpen(true);
  assert.doesNotMatch(sb.document.getElementById('alertsList').innerHTML, /new|ac-div/, 'reopening: nothing new any more');
});

test('time line: when the source put the number out, not when this browser noticed', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now(), H = 3600000;
  // calendar release time wins
  const rel = A.whenText({ t: now, prev: now - 48 * H, at: now - 3 * H, pub: now - 5 * H, pubKind: 'rel', col: 'now', date: '2026-12-12' });
  assert.equal(rel, 'ประกาศ ' + A.clock(now - 3 * H) + ' · ข้อมูลวันที่ 12 ธ.ค.');
  // source schedule / close / live quote time
  assert.equal(A.whenText({ t: now, prev: now - 48 * H, pub: now - 5 * H, pubKind: 'rel', col: 'now', date: '2026-12-09' }), 'ประกาศ ' + A.clock(now - 5 * H) + ' · ข้อมูลวันที่ 9 ธ.ค.');
  assert.equal(A.whenText({ t: now, prev: now - 48 * H, pub: now - 9 * H, pubKind: 'close', col: 'next', date: '2026-12-16' }), 'ราคาปิด ' + A.clock(now - 9 * H) + ' · ข้อมูลวันที่ 16 ธ.ค.');
  assert.equal(A.whenText({ t: now, prev: now - 48 * H, pub: now - H, pubKind: 'live', col: 'next', date: '2026-12-17' }), 'ราคา ณ ' + A.clock(now - H));
  // no publish time known (live BTC numbers) → the window it changed in
  // no publish time known (live BTC numbers, old entries) → "x min ago" as before
  assert.equal(A.whenText({ t: now - 3 * 60000, prev: now - 48 * H, col: 'now' }), '3 นาทีที่แล้ว');
  assert.equal(A.whenText({ t: now - 60000, col: 'now' }), '1 นาทีที่แล้ว');
});

test('old bell entries borrow the publish time of the current data when the indicator is still in the state it changed to', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  sb.giAlertsSeen({ readings: [{ key: 'oil', nowWhy: 'ทรงตัว', nextWhy: '', date: '2026-12-12', rel: '2026-12-17', pub: 123, pubKind: 'rel' }], rows: [], used: 1, total: 1 });
  assert.equal(A.withPub({ key: 'oil', col: 'now', to: 'ทรงตัว', t: 1 }).pub, 123);
  assert.equal(A.withPub({ key: 'oil', col: 'now', to: 'อย่างอื่น', t: 1 }).pub, undefined, 'state moved on: that time would be wrong');
});

test('release time is looked up from remembered calendar rows for the same card inside the window', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const cal = { 'oil|2026-12-10': { go: 'oilStocks', at: 1000 }, 'oil|2026-12-17': { go: 'oilStocks', at: 5000 }, 'ism|x': { go: 'ismMfg', at: 4000 } };
  assert.equal(A.releaseAt(cal, 'oilStocks', 2000, 9000), 5000);
  assert.equal(A.releaseAt(cal, 'oilStocks', 6000, 9000), null, 'release before the last check is not this change');
  assert.equal(A.releaseAt(cal, 'mkVix', 0, 9000), null);
});

test('readings carry the data date (and release day when known) to the bell', async () => {
  const sb = await runAllScripts(makeSandbox());
  sb.GI_SIG = { markets: { vix: { latest: 24, date: '2026-12-16', monthAgo: 19, hist: [] } }, extra: { oil: { value: 1.7, total4w: 23.5, date: '2026-12-11', releaseDate: '2026-12-16' } } };
  const res = sb.__allocTest.compute(sb.GI_SIG);
  const vix = res.readings.find((r) => r.key === 'vix'), oil = res.readings.find((r) => r.key === 'oil');
  assert.equal(vix.date, '2026-12-16');
  assert.equal(oil.date, '2026-12-11');
  assert.equal(oil.rel, '2026-12-16');
  assert.equal(oil.pubKind, 'rel');
  assert.equal(vix.pubKind, 'close');
});

test('publish time from the source schedule, in New York time with daylight saving', async () => {
  const sb = await runAllScripts(makeSandbox());
  const P = sb.__allocTest;
  // EIA oil: released Wednesday 10:30 New York (winter = UTC−5)
  assert.equal(new Date(P.pubAt('oil', '2026-12-12', '2026-12-17').t).toISOString(), '2026-12-17T15:30:00.000Z');
  assert.equal(new Date(P.pubAt('oil', '2026-12-12', null).t).toISOString(), '2026-12-17T15:30:00.000Z', 'week ending Friday + 5 days');
  // CFTC COT: Tuesday data out Friday 15:30, summer = UTC−4
  assert.equal(new Date(P.pubAt('cot', '2026-07-07').t).toISOString(), '2026-07-10T19:30:00.000Z');
  // VIX close 16:15; a live quote time wins
  assert.deepEqual(JSON.parse(JSON.stringify(P.pubAt('vix', '2026-12-16'))), { t: Date.parse('2026-12-16T21:15:00Z'), kind: 'close' });
  assert.equal(P.pubAt('vix', '2026-12-17', null, '2026-12-17T10:42:05').kind, 'live');
  assert.equal(new Date(P.pubAt('vix', '2026-12-17', null, '2026-12-17T10:42:05').t).toISOString(), '2026-12-17T15:42:00.000Z');
  // BTC daily candle closes 00:00 UTC; live BTC numbers have no publish time
  assert.equal(new Date(P.pubAt('pi', '2026-12-16').t).toISOString(), '2026-12-17T00:00:00.000Z');
  assert.equal(P.pubAt('dvol', '2026-12-16'), null);
  assert.equal(P.pubAt('ism', '2026-11-01', null), null, 'monthly survey without a release day: unknown');
});

test('a schedule time still in the future is dropped instead of shown (source published early)', async () => {
  const sb = await runAllScripts(makeSandbox());
  const today = new Date().toISOString().slice(0, 10);
  sb.GI_SIG = { cot: { pct: 1, am: 100, date: today } };
  const cot = sb.__allocTest.compute(sb.GI_SIG).readings.find((r) => r.key === 'cot');
  assert.equal(cot.pub, null);
  assert.equal(cot.date, today);
});

test('calendar: a whole card (bond auction) shows its short data-alert line in the bell, never the full card text', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const now = Date.now();
  const card = sb.document.getElementById('auctionCard');
  card.textContent = 'long explanation 1 2 3 '.repeat(40);
  card.dataset.alert = '🟢 คนแย่งซื้อ · ผลตอบแทน 5.459% · ยื่นซื้อ 2.64 เท่า (ปกติ 2.60)';
  const ev = (at) => [{ key: 'auction', date: '2026-12-22', at: new Date(at).toISOString(), name: '20y auction', go: 'auctionCard', cons: null }];
  const st = { cal2: A.calCheck(ev(now + 3600000), {}, now).cal };
  assert.equal(st.cal2['auction|2026-12-22'].base, card.dataset.alert);
  card.dataset.alert = '🟢 คนแย่งซื้อ · ผลตอบแทน 5.440% · ยื่นซื้อ 2.80 เท่า (ปกติ 2.64)';
  const r = A.calCheck(ev(now - 60000), st, now + 2 * 3600000);
  assert.equal(r.changes.length, 1);
  assert.equal(r.changes[0].to, card.dataset.alert);
  // an old saved baseline holding the whole card text is ignored
  const old = { cal2: { 'auction|2026-12-22': { at: now - 60000, go: 'auctionCard', base: 'x 1 '.repeat(200) } } };
  assert.equal(A.calCheck(ev(now - 60000), old, now).changes.length, 0);
});
