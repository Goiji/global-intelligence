// 🧮 BTC option simulator card (js/btc-greeks.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400e3;
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const THAI = /[฀-๿]/;

// Deribit-style name for the 08:00 UTC expiry n days from now
function expName(n) {
  const d = new Date(Date.now() + n * DAY);
  return { ms: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8), code: d.getUTCDate() + MON[d.getUTCMonth()] + String(d.getUTCFullYear()).slice(2) };
}

// A small fake book: 3 expiries, strikes 40k–60k, IV 50% at the money with a little skew
function fakeBook(api) {
  const F = 50000, rows = [];
  for (const n of [3, 10, 40]) {
    const e = expName(n);
    for (let K = 40000; K <= 60000; K += 2000) {
      for (const t of ['C', 'P']) {
        const iv = 0.5 + (F - K) / F * 0.2 + (n < 5 ? 0.1 : 0);  // short expiry carries an event premium
        const T = (e.ms - Date.now()) / (365 * DAY);
        const p = api.b76(F, K, T, iv, t === 'C').price;
        rows.push({ instrument_name: `BTC-${e.code}-${K}-${t}`, underlying_price: F, mark_iv: iv * 100, mark_price: p / F, bid_price: p / F * 0.97, ask_price: p / F * 1.03, open_interest: 100, estimated_delivery_price: F * 0.999 });
      }
    }
  }
  return { result: rows };
}

function fetchStub(getApi) {
  return async (url) => {
    const u = String(url);
    const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => '' });
    if (u.includes('get_book_summary_by_currency')) return ok(fakeBook(getApi()));
    if (u.includes('/.netlify/functions/dvol')) return ok({ hist: Array.from({ length: 40 }, (_, i) => ['2026-11-' + String(i % 28 + 1).padStart(2, '0'), i < 39 ? 45 : 52]) });
    if (u.includes('get_tradingview_chart_data')) return ok({ result: { close: Array.from({ length: 40 }, (_, i) => 50000 * Math.exp(0.02 * Math.sin(i))) } });
    if (u.includes('/.netlify/functions/calendar')) return ok({ events: [{ key: 'cpi', label: 'CPI', at: new Date(Date.now() + 1.5 * DAY).toISOString() }, { key: 'oil', at: new Date(Date.now() + DAY).toISOString() }] });
    return { ok: false, status: 503, json: async () => ({}), text: async () => '' };
  };
}

async function load(lang) {
  let sb;
  sb = makeSandbox({ fetchImpl: fetchStub(() => sb.__osimTest) });
  if (lang) sb.localStorage.setItem('gi-lang', lang);
  await runAllScripts(sb);
  return sb;
}

test('card, sub-nav button, script and Deribit link are on the BTC tab', () => {
  assert.match(HTML, /id="optSimPanel"/);
  assert.match(HTML, /data-sec="optSimPanel"/);
  assert.ok(HTML.indexOf('id="optSimPanel"') > HTML.indexOf('id="btcSecOpt"'), 'sits after the GEX card');
  assert.ok(HTML.indexOf('id="optSimPanel"') < HTML.indexOf('id="vpPanel"'), 'and before the POC card');
  assert.match(HTML, /deribit\.com\/options\/BTC/);
});

test('Black-76 matches a Deribit mark, put–call parity holds and greeks match finite differences', async () => {
  const { b76, ncdf } = (await load()).__osimTest;
  assert.ok(Math.abs(ncdf(0) - 0.5) < 1e-7 && Math.abs(ncdf(1.96) - 0.975) < 1e-4);
  // BTC-26MAR27-82000-C on Deribit: F 45,831.97, IV 62.03%, 95.14 days → mark 0.00545442 BTC × F = $250.0
  assert.ok(Math.abs(b76(45831.97, 82000, 95.14 / 365, 0.6203, true).price - 250.0) < 0.5);
  const F = 50000, K = 52000, T = 30 / 365, s = 0.55;
  const c = b76(F, K, T, s, true), p = b76(F, K, T, s, false);
  assert.ok(Math.abs(c.price - p.price - (F - K)) < 1e-6, 'C − P = F − K');
  const h = 1;
  assert.ok(Math.abs(c.delta - (b76(F + h, K, T, s, true).price - b76(F - h, K, T, s, true).price) / (2 * h)) < 1e-5);
  assert.ok(Math.abs(c.gamma - (b76(F + 10, K, T, s, true).delta - b76(F - 10, K, T, s, true).delta) / 20) < 1e-8);
  assert.ok(Math.abs(c.vega - (b76(F, K, T, s + 0.005, true).price - b76(F, K, T, s - 0.005, true).price)) < 0.01);
  assert.ok(Math.abs(c.theta - (b76(F, K, T - 1 / 365, s, true).price - c.price)) < 0.5);
  assert.ok(c.theta < 0 && p.delta < 0 && c.delta > 0);
  // expired: intrinsic value only
  assert.equal(b76(F, 45000, 0, s, true).price, 5000);
  assert.equal(b76(F, 45000, 0, s, false).price, 0);
});

test('parseName and parseBook group rows by expiry with the at-the-money IV', async () => {
  const api = (await load()).__osimTest;
  assert.deepEqual({ ...api.parseName('BTC-26MAR27-82000-C') }, { exp: Date.UTC(2027, 2, 26, 8), strike: 82000, type: 'C' });
  assert.equal(api.parseName('BTC-PERPETUAL'), null);
  assert.equal(api.parseName('ETH-26MAR27-82000-C'), null);
  const book = api.parseBook(fakeBook(api), Date.now());
  assert.equal(book.length, 3);
  assert.ok(book[0].ms < book[1].ms);
  assert.equal(book[0].strikes.length, 11);
  assert.ok(book[0].strikes[0].C && book[0].strikes[0].P);
  assert.ok(Math.abs(book[1].atmIv - 0.5) < 1e-9, 'ATM IV at F = 50,000');
  assert.ok(Math.abs(book[0].atmIv - 0.6) < 1e-9);
  // an expiry within the hour is left out
  assert.equal(api.parseBook({ result: [{ instrument_name: 'BTC-1JAN20-50000-C', underlying_price: 50000, mark_iv: 50, mark_price: 0.01 }] }, Date.now()).length, 0);
});

test('simulate: the greeks sum is close to the full reprice for small moves; the leftover grows with big ones', async () => {
  const { simulate } = (await load()).__osimTest;
  const pos = { F: 50000, K: 50000, T: 30 / 365, iv: 0.5, call: true, side: 1, qty: 1 };
  const small = simulate(pos, { ds: 1, days: 1, dv: -1 });
  assert.ok(Math.abs(small.rest) < Math.abs(small.exact) * 0.05 + 1, 'small move: formula ≈ exact');
  assert.ok(small.parts.delta > 0 && small.parts.gamma > 0 && small.parts.theta < 0 && small.parts.vega < 0);
  assert.ok(Math.abs(small.parts.delta + small.parts.gamma + small.parts.theta + small.parts.vega + small.rest - small.exact) < 1e-9);
  const big = simulate(pos, { ds: 20, days: 0, dv: 0 });
  assert.ok(Math.abs(big.rest) > Math.abs(small.rest));
  // selling flips the sign; size scales it
  const sold = simulate({ ...pos, side: -1, qty: 2 }, { ds: 1, days: 1, dv: -1 });
  assert.ok(Math.abs(sold.exact + 2 * small.exact) < 1e-9);
  // vol crush with no move: a long loses, a short gains
  assert.ok(simulate(pos, { ds: 0, days: 0, dv: -10 }).exact < 0);
});

test('breakevenMove, realised vol, DVOL stats and the events before expiry', async () => {
  const api = (await load()).__osimTest;
  const pos = { F: 50000, K: 50000, T: 10 / 365, iv: 0.7, call: true, side: 1, qty: 1 };
  const be = api.breakevenMove(pos, 1, 0.5);
  assert.ok(be > 0 && be < 60);
  const atBe = api.simulate(pos, { ds: be, days: 1, dv: -20 }).exact;
  assert.ok(Math.abs(atBe) < 1, 'P&L ≈ 0 at the break-even move');
  assert.equal(api.breakevenMove(pos, 0, 0.7), 0);
  assert.ok(Math.abs(api.realizedVol(Array.from({ length: 31 }, () => 100)) - 0) < 1e-9);
  assert.equal(api.realizedVol([1, 2]), null);
  assert.deepEqual({ ...api.dvolStats([['a', 40], ['b', 60]]) }, { now: 60, avg30: 50 });
  assert.equal(api.dvolStats([]), null);
  const now = Date.now();
  const evs = api.eventsBefore([
    { key: 'fomc', at: new Date(now + 2 * DAY).toISOString() },
    { key: 'cpi', date: new Date(now + DAY).toISOString().slice(0, 10) },
    { key: 'oil', at: new Date(now + DAY).toISOString() },
    { key: 'jobs', at: new Date(now + 20 * DAY).toISOString() }
  ], now, now + 10 * DAY);
  assert.deepEqual([...evs.map((e) => e.key)], ['cpi', 'fomc']);
  assert.ok(evs[1].big);
});

test('crush: IV above its usual level shows a loss after the next big release; normal IV shows none', async () => {
  const api = (await load()).__osimTest;
  const now = Date.now();
  const exp = { ms: now + 5 * DAY, atmIv: 0.65 };
  const pos = { F: 50000, K: 50000, T: 5 / 365, iv: 0.65, call: true, side: 1, qty: 1 };
  const evs = [{ key: 'ppi', at: now + DAY, big: false, label: 'PPI' }, { key: 'cpi', at: now + 2 * DAY, big: true, label: 'CPI' }, { key: 'fomc', at: now + 4 * DAY, big: true, label: 'FOMC' }];
  const c = api.crush(pos, exp, { now: 50, avg30: 45 }, evs, now);
  assert.ok(Math.abs(c.target - 45) < 1e-9);
  assert.ok(Math.abs(c.iv1 - 45) < 0.01);
  assert.ok(Math.abs(c.days - 2.3) < 1e-9, 'about 6 hours after the release');
  assert.ok(c.crushOnly < 0 && c.sim.exact < c.timeOnly.exact);
  assert.ok(c.be > 0);
  const calm = api.crush({ ...pos, iv: 0.4 }, { ...exp, atmIv: 0.4 }, { now: 50, avg30: 45 }, [], now);
  assert.equal(calm.scale, 1);
  assert.equal(calm.dv, 0);
  assert.equal(api.crush(pos, exp, null, evs, now), null);
});

test('page load fills the card; presets move the sliders; English mode has no Thai left', async () => {
  const sb = await load();
  const t = (id) => String(sb.document.getElementById(id).innerHTML || '') + String(sb.document.getElementById(id).textContent || '');
  assert.match(t('osimExp'), /<option/);
  assert.match(t('osimStrike'), /ATM/);
  assert.match(t('osimNow'), /Delta/);
  assert.match(t('osimBars'), /Vega·dVol/);
  assert.match(t('osimGrid'), /<td/);
  assert.match(t('osimCrush'), /DVOL/);
  assert.match(t('osimEvents'), /CPI/);
  const api = sb.__osimTest;
  assert.ok(api.st.exp > Date.now() + 7 * DAY, 'default expiry is at least a week out');
  api.applyPreset('up');
  assert.ok(api.st.ds > 0 && api.st.days === 7);
  api.applyPreset('crush');
  assert.ok(api.st.ds === 0 && api.st.dv <= 0);
  api.applyPreset('reset');
  assert.deepEqual([api.st.ds, api.st.days, api.st.dv], [0, 0, 0]);

  const en = await load('en');
  for (const id of ['osimExp', 'osimNow', 'osimResult', 'osimBars', 'osimGrid', 'osimCrush', 'osimEvents', 'osimGridTitle']) {
    const e = en.document.getElementById(id);
    assert.ok(!THAI.test(String(e.innerHTML || '') + String(e.textContent || '')), id + ' has Thai in English mode');
  }
});

test('a failed Deribit call leaves a clear message instead of throwing', async () => {
  const sb = makeSandbox();
  await runAllScripts(sb);
  assert.match(String(sb.document.getElementById('osimResult').textContent), /Deribit/);
});
