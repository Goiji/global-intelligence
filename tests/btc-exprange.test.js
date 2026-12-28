// 🎯 BTC expected daily range card (js/btc-exprange.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400e3;
const T0 = Date.UTC(2026, 0, 1);
const api = async () => (await runAllScripts(makeSandbox())).__erTest;

test('card sits on the BTC tab after the GEX card and before POC, with period buttons, (i) tooltip and sub-nav button', () => {
  for (const id of ['erPanel', 'erDays', 'erToday', 'erNow', 'erPrev', 'erOut', 'erMeaning', 'erChart', 'erHover', 'erYears', 'erSrc']) assert.match(HTML, new RegExp(`id="${id}"`), `missing #${id}`);
  assert.ok(HTML.indexOf('id="btcSecOpt"') < HTML.indexOf('id="erPanel"') && HTML.indexOf('id="erPanel"') < HTML.indexOf('id="vpPanel"'));
  assert.match(HTML, /data-sec="erPanel"/);
  assert.match(HTML, /aria-label="กรอบนี้คิดยังไง" data-en-aria="How is this range worked out\?"/);
  for (const d of [30, 90, 180, 365]) assert.match(HTML, new RegExp(`data-days="${d}"`));
});

test('DVOL rows parse to open/close by day; bad rows dropped', async () => {
  const { parseDvol } = await api();
  const m = parseDvol([[T0, 62, 63, 60, 61], [T0 + DAY, 'x', 1, 1, 1], [T0 + 2 * DAY, 500, 1, 1, 1]]);
  assert.equal(m.size, 1);
  assert.deepEqual({ ...m.get(T0) }, { o: 62, c: 61 });
});

test('each day: band = DVOL at the open ÷ √365, out = which side it left the band', async () => {
  const { parseDvol, buildDays } = await api();
  const iv = 365 ** 0.5 * 3; // → ±3% a day
  const dv = parseDvol([[T0, iv, iv, iv, iv], [T0 + DAY, iv, iv, iv, iv]]);
  const cs = [
    { t: T0, o: 100, h: 105, l: 99, c: 104 },          // +4% → above
    { t: T0 + DAY, o: 104, h: 105, l: 100, c: 103 },   // −1% → inside
    { t: T0 + 2 * DAY, o: 103, h: 103, l: 95, c: 96 }  // no DVOL open that day → uses yesterday's close; −6.8% → below
  ];
  const ds = buildDays(cs, dv, T0 + 2 * DAY + 3600e3);
  assert.equal(ds.length, 3);
  assert.ok(Math.abs(ds[0].band - 0.03) < 1e-9);
  assert.equal(ds.map((d) => d.out).join(), "1,0,-1");
  assert.equal(ds.map((d) => d.done).join(), "true,true,false");
});

test('stats count only finished days; verdict compares with ~32%', async () => {
  const { stats, verdict, byYear } = await api();
  const mk = (n, outs) => Array.from({ length: n }, (_, i) => ({ t: T0 + i * DAY, band: 0.03, move: i < outs ? 0.05 : 0.01, out: i < outs ? 1 : 0, done: true }));
  const s = stats(mk(100, 30).concat([{ t: T0 + 200 * DAY, band: 0.03, move: 0.2, out: 1, done: false }]));
  assert.equal(s.n, 100); assert.equal(s.outN, 30); assert.equal(s.up, 30); assert.equal(s.down, 0);
  assert.equal(verdict(s).cls, 'pos');
  assert.equal(verdict(stats(mk(100, 10))).cls, 'mid');
  assert.equal(verdict(stats(mk(100, 50))).cls, 'neg');
  assert.match(verdict(stats(mk(30, 8))).text, /30 วันยังน้อย/);
  assert.doesNotMatch(verdict(s).text, /ยังน้อย/);
  assert.equal(stats([]), null);
  assert.equal(JSON.stringify(byYear(mk(3, 1)).map((r) => [r.year, r.n, r.outN])), "[[2026,3,1]]");
});

test('today: share of the band used and the price range', async () => {
  const { todayState } = await api();
  const st = todayState({ t: T0, o: 50000, band: 0.032, move: 0.016 }, T0 + 6 * 3600e3);
  assert.ok(Math.abs(st.used - 0.5) < 1e-9);
  assert.equal(Math.round(st.left), 18);
  assert.equal(Math.round(st.lo), 48400); assert.equal(Math.round(st.hi), 51600);
});

test('chart draws the band, one stick per day, orange for days outside, arrow when off the scale', async () => {
  const { chartSvg } = await api();
  const vs = [
    { t: T0, o: 1, c: 1, band: 0.03, move: 0.01, out: 0, done: true },
    { t: T0 + DAY, o: 1, c: 1, band: 0.03, move: -0.05, out: -1, done: true },
    { t: T0 + 2 * DAY, o: 1, c: 1, band: 0.03, move: 0.4, out: 1, done: true },
    { t: T0 + 3 * DAY, o: 1, c: 1, band: 0.03, move: 0.0, out: 0, done: false }
  ];
  const svg = chartSvg(vs, 600);
  assert.match(svg, /class="er-band"/);
  assert.equal((svg.match(/class="er-stick/g) || []).length, 4);
  assert.equal((svg.match(/er-stick out/g) || []).length, 2);
  assert.match(svg, /<path class="er-dot out"/); // clipped +40%
  assert.match(svg, /er-dot in live/);
  assert.equal(chartSvg([], 600), '');
});

test('options dear or cheap: DVOL ÷ last 30 days real movement, ranked against past days', async () => {
  const { richness, richText } = await api();
  const days = [];
  for (let i = 0; i < 200; i++) {
    const r = (i % 2 ? 1 : -1) * 0.02; // ±2% a day → real ≈ 38 a year
    days.push({ t: T0 + i * DAY, o: 100, c: 100 * Math.exp(r), iv: i < 199 ? 40 + (i % 20) : 70, done: i < 199 });
  }
  const r = richness(days);
  assert.ok(Math.abs(r.rv - 0.02 * Math.sqrt(365) * 100) < 1e-6);
  assert.equal(r.iv, 70); assert.equal(r.pct, 1); assert.equal(r.level, 1);
  assert.match(richText(r), /option ตอนนี้แพงกว่าปกติ/); assert.match(richText(r), /แพงที่สุดตั้งแต่ปี 2021/);
  assert.doesNotMatch(richText(r), /ไม่กี่วัน/);
  days[199].iv = 30;
  assert.match(richText(richness(days)), /ถูกกว่าปกติ/);
  // one huge day in the window → most real movement from a few days
  days[190] = { ...days[190], c: 130 };
  assert.match(richText(richness(days)), /มาจากไม่กี่วันที่ขยับแรง/);
  assert.equal(richness(days.slice(0, 60)), null, 'too little history');
});
