// 📊 BTC Volume Profile / POC card (js/btc-vprofile.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400e3;
const api = async () => (await runAllScripts(makeSandbox())).__vpTest;

test('card sits on the BTC tab after the GEX card, with D/W buttons, (i) tooltip and sub-nav button', () => {
  for (const id of ['vpPanel', 'vpRanges', 'vpPx', 'vpPoc', 'vpVah', 'vpVal', 'vpMeaning', 'vpChart', 'vpHover', 'vpSrc']) assert.match(HTML, new RegExp(`id="${id}"`), `missing #${id}`);
  const btc = HTML.indexOf('<section id="btcTab"');
  assert.ok(btc > 0 && btc < HTML.indexOf('id="gexChart"') && HTML.indexOf('id="gexChart"') < HTML.indexOf('id="vpPanel"') && HTML.indexOf('id="vpPanel"') < HTML.indexOf('id="cotPanel"'));
  assert.match(HTML, /data-tf="D"[^>]*>D · วัน</);
  assert.match(HTML, /data-tf="W"[^>]*>W · สัปดาห์</);
  assert.match(HTML, /data-sec="vpPanel"/);
  assert.match(HTML, /aria-label="POC คืออะไร" data-en-aria="What is POC\?"/);
  assert.match(HTML, /api\.binance\.com/);
});

test('volume profile: POC at the busiest price, value area holds ≥70% around it', async () => {
  const { buildVolumeProfile } = await api();
  const cs = [];
  for (let i = 0; i < 50; i++) cs.push({ t: i, h: 60100, l: 59900, c: 60000, vol: 1e8, buy: 6e7 });
  for (let i = 0; i < 10; i++) cs.push({ t: 50 + i, h: 64000, l: 63000, c: 63500, vol: 1e7, buy: 5e6 });
  cs.push({ t: 99, h: 57000, l: 56500, c: 56800, vol: 1e7, buy: 1e6 });
  const p = buildVolumeProfile(cs, 70);
  assert.ok(Math.abs(p.poc - 60000) <= p.step, 'poc ' + p.poc);
  assert.ok(p.val <= 59900 && p.vah >= 60100 && p.vah < 63000, p.val + '–' + p.vah);
  const inside = p.bins.slice(p.vaLo, p.vaHi + 1).reduce((s, b) => s + b.vol, 0);
  assert.ok(inside >= 0.7 * p.total);
  assert.ok(Math.abs(p.bins.reduce((s, b) => s + b.vol, 0) - p.total) < 1);
  assert.equal(p.last, 56800);
  assert.ok(p.buyKnown);
  assert.equal(buildVolumeProfile(cs.slice(0, 2)), null);
});

test('Binance and Deribit candles parse to the same shape; bad rows dropped', async () => {
  const { parseBinance, parseDeribit, mergeCandles } = await api();
  const b = parseBinance([[1000, '1', '3', '0.5', '2', '10', 1999, '20', 5, '4', '12', '0'], [2000, 'x', '1', '1', '1', '1', 0, '1', 0, '0', '0', '0']]);
  assert.deepEqual(JSON.parse(JSON.stringify(b)), [{ t: 1000, o: 1, h: 3, l: 0.5, c: 2, vol: 20, buy: 12 }]);
  const d = parseDeribit({ result: { ticks: [1, 2], open: [1, 0], high: [2, 2], low: [1, 1], close: [2, 2], cost: [50, 9] } });
  assert.equal(d.length, 1);
  assert.equal(d[0].vol, 50);
  assert.equal(d[0].buy, null);
  const m = mergeCandles([{ t: 2, c: 1 }, { t: 1, c: 1 }], [{ t: 2, c: 9 }]);
  assert.equal(JSON.stringify(m.map((k) => [k.t, k.c])), '[[1,1],[2,9]]');
});

test('daily candles roll up into Monday-start weeks', async () => {
  const { toWeekly } = await api();
  const mon = Date.UTC(2026, 10, 23); // Monday
  const days = [];
  for (let i = -1; i < 8; i++) days.push({ t: mon + i * DAY, o: 100 + i, h: 110 + i, l: 90 - i, c: 101 + i, vol: 10, buy: 4 });
  const w = toWeekly(days);
  assert.equal(w.length, 3);
  assert.equal(w[1].t, mon);
  assert.equal(w[1].o, 100);
  assert.equal(w[1].c, 107);
  assert.equal(w[1].h, 116);
  assert.equal(w[1].l, 84);
  assert.equal(w[1].vol, 70);
  assert.equal(w[1].buy, 28);
});

test('profile source: weekly uses daily candles; daily uses 4h where it has them, daily before', async () => {
  const { profileSource } = await api();
  const t0 = Date.UTC(2026, 0, 1);
  const daily = Array.from({ length: 10 }, (_, i) => ({ t: t0 + i * DAY, src: 'd' }));
  const fine = Array.from({ length: 30 }, (_, i) => ({ t: t0 + 5 * DAY + i * 4 * 3600e3, src: 'f' }));
  const w = profileSource('W', daily, fine, t0, t0 + 10 * DAY);
  assert.equal(w.length, 10);
  const d = profileSource('D', daily, fine, t0 + 2 * DAY, t0 + 8 * DAY);
  assert.deepEqual([...new Set(d.map((k) => k.src))], ['d', 'f']);
  assert.equal(d.filter((k) => k.src === 'd').length, 3); // days 2, 3, 4 (day 5 is covered by 4h)
  assert.equal(d.filter((k) => k.src === 'f').length, 18); // 3 days × 6
  assert.equal(profileSource('D', daily, [], t0, t0 + 3 * DAY).length, 3);
});

test('Binance pages cover all daily history and ~1,000 days of 4h candles', async () => {
  const { dailyStarts, fineStarts } = await api();
  const now = Date.UTC(2026, 11, 1);
  const ds = dailyStarts(now);
  assert.equal(ds[0], Date.UTC(2017, 7, 17));
  assert.ok(ds[ds.length - 1] + 1000 * DAY >= now);
  const fs = fineStarts(now);
  assert.equal(fs.length, 6);
  assert.ok(now - fs[0] >= 999 * DAY);
});

test('verdict text: above / inside / below the busy zone, in plain words', async () => {
  const { meaning } = await api();
  const p = { poc: 90000, vah: 95000, val: 85000 };
  assert.equal(meaning(p, 100000)[0], 'pos');
  assert.equal(meaning(p, 90000)[0], 'mid');
  assert.equal(meaning(p, 80000)[0], 'neg');
  assert.match(meaning(p, 80000)[1], /\$90,000/);
  assert.ok(!/value area/.test(meaning(p, 90000)[1]));
});
