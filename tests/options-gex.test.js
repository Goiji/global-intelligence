// BTC options positioning (dealer GEX, zero gamma, hedge flow, 25Δ risk reversal).
// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fn = require('../netlify/functions/options-gex.js');
const T = fn.__test;
const { HTML, SCRIPTS, makeSandbox } = require('./dom-stub.js');

const NOW = Date.UTC(2026, 10, 25, 1, 0);
// a small synthetic Deribit book: two expiries, strikes 40k–80k, spot/forward 60k
// calls sit mostly above spot and puts below (as on a real book), puts heavier by default
function book({ putIv = 0.6, callIv = 0.45, callOi = 300, putOi = 450 } = {}) {
  const rows = [];
  for (const exp of ['4DEC26', '25DEC26']) {
    for (let k = 40000; k <= 80000; k += 2000) {
      rows.push({ instrument_name: `BTC-${exp}-${k}-C`, open_interest: k >= 60000 ? callOi : 20, mark_iv: (k >= 60000 ? callIv : 0.5) * 100, underlying_price: 60000, estimated_delivery_price: 60000 });
      rows.push({ instrument_name: `BTC-${exp}-${k}-P`, open_interest: k <= 60000 ? putOi : 20, mark_iv: (k <= 60000 ? putIv : 0.5) * 100, underlying_price: 60000, estimated_delivery_price: 60000 });
    }
  }
  return JSON.stringify({ jsonrpc: '2.0', result: rows });
}

test('Black-76 greeks: ATM call delta ≈ 0.5, put = call − 1, gamma positive and largest at the money', () => {
  const g = T.greeks(60000, 60000, 0.5, 30 / 365);
  assert.ok(Math.abs(g.callDelta - 0.5) < 0.03);
  assert.ok(Math.abs(g.putDelta - (g.callDelta - 1)) < 1e-12);
  assert.ok(g.gamma > T.greeks(60000, 80000, 0.5, 30 / 365).gamma);
  assert.ok(Math.abs(T.ncdf(1.96) - 0.975) < 1e-4);
  assert.equal(T.greeks(0, 1, 1, 1), null);
});

test('instrument names → expiry at 08:00 UTC, strike, type', () => {
  assert.deepEqual(T.parseInstrument('BTC-26MAR27-85000-P'), { expiry: Date.UTC(2027, 2, 26, 8), strike: 85000, type: 'P', code: '26MAR27' });
  assert.equal(T.parseInstrument('BTC-PERPETUAL'), null);
  assert.equal(T.parseInstrument('ETH-26MAR27-3000-C'), null);
});

test('GEX: put-heavy book is negative gamma at spot, zero gamma sits above, hedge flow follows the move', () => {
  const d = T.compute(book(), NOW);
  const g = d.gex;
  assert.equal(d.spot, 60000);
  assert.ok(g.total < 0, 'total ' + g.total);
  assert.ok(g.zeroGamma > 60000 && g.zeroGamma < 78000, 'zero gamma ' + g.zeroGamma);
  // negative gamma below the flip → dealers sell into a fall
  const by = Object.fromEntries(g.flows.map((f) => [f.move, f]));
  assert.ok(by['-0.1'].btc < 0 && by['-0.05'].btc < 0, JSON.stringify(g.flows));
  assert.ok(Math.abs(by['-0.1'].btc) > Math.abs(by['-0.05'].btc));
  assert.ok(g.callWall >= 60000 && g.putWall <= 60000);
  assert.ok(g.byStrike.every((r) => r.call >= 0 && r.put <= 0 && r.net === r.call + r.put));
  assert.ok(g.curve.length > 100);
});

test('GEX: put wall stays at the biggest put strike after price falls below it', () => {
  const now = NOW, exp = now + 20 * 86400000, F = 56500, yrs = (exp - now) / (365.25 * 86400000);
  const opt = (strike, type, oi) => ({ strike, type, oi, F, iv: 0.6, T: yrs, expiry: exp, code: 'X' });
  const opts = [opt(58000, 'P', 13000), opt(56000, 'P', 4000), opt(55000, 'P', 3000), opt(60000, 'C', 9000), opt(62000, 'C', 2000)];
  const g = T.computeGex(opts, 56500);
  assert.equal(g.putWall, 58000);
  assert.equal(g.callWall, 60000);
});

test('GEX: call-heavy book is positive gamma, dealers hedge against the move', () => {
  const g = T.compute(book({ callOi: 450, putOi: 200 }), NOW).gex;
  assert.ok(g.total > 0);
  const up = g.flows.find((f) => f.move === 0.05), dn = g.flows.find((f) => f.move === -0.05);
  assert.ok(up.btc < 0 && dn.btc > 0);
});

test('25Δ risk reversal: puts dearer → negative, constant 7/30/90-day values interpolated', () => {
  const rr = T.compute(book(), NOW).rr;
  assert.equal(rr.expiries.length, 2);
  for (const e of rr.expiries) {
    assert.ok(Math.abs(e.put25 - 60) < 0.5 && Math.abs(e.call25 - 45) < 0.5, JSON.stringify(e));
    assert.ok(Math.abs(e.rr - (e.call25 - e.put25)) < 0.02);
  }
  assert.ok(rr.cm[30].rr < -14 && rr.cm[7].rr < -14);
  assert.deepEqual(rr.cm[90].from, ['25DEC26']); // beyond the last expiry → flat extrapolation
  const flipped = T.compute(book({ putIv: 0.45, callIv: 0.6 }), NOW).rr;
  assert.ok(flipped.cm[30].rr > 14);
});

test('RR history keeps one point per ~3h for 30 days', () => {
  const H = 3600000;
  let h = T.addHist([], NOW, -5);
  h = T.addHist(h, NOW + H, -6);                // too soon → skipped
  h = T.addHist(h, NOW + 3 * H, -7);
  assert.deepEqual(h.map((p) => p[1]), [-5, -7]);
  h = T.addHist(h, NOW + 31 * 86400000, -1);    // old points age out
  assert.deepEqual(h.map((p) => p[1]), [-1]);
  assert.deepEqual(T.addHist(h, NOW + 32 * 86400000, null).length, 1);
});

test('handler: computes from Deribit, serves the last good copy when Deribit fails, 502 with nothing', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clear(); });
  // The fixture's expiries are 4 Dec and 25 Dec 2026: pin the clock before them so the 30-day
  // risk reversal still has expiries to read (the test started failing on the real clock in late Dec).
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 10, 20, 12) });
  T._clear();
  const candles = JSON.stringify({ result: { ticks: [...Array(20).keys()].map((i) => Date.UTC(2026, 10, 1 + i)), open: Array(20).fill(60000), high: Array(20).fill(61000), low: Array(20).fill(59000), close: Array(20).fill(60500) } });
  global.fetch = async (url) => {
    if (/get_tradingview_chart_data/.test(url)) return { ok: true, status: 200, text: async () => candles };
    assert.match(url, /get_book_summary_by_currency\?currency=BTC&kind=option/);
    return { ok: true, status: 200, text: async () => book() };
  };
  let res = await fn.handler({});
  let body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.candles.length, 20);
  assert.equal(body.daily.length, 1); assert.equal(body.daily[0].d, body.at.slice(0, 10));
  assert.ok(body.gex.maxPain && body.gex.maxPain.all > 0);
  assert.ok(body.gex.zeroGamma && body.rr.cm[30] && Array.isArray(body.rr.hist));
  assert.equal(body.source, 'deribit');

  global.fetch = async () => ({ ok: false, status: 503 });
  T._clear();
  res = await fn.handler({});
  assert.equal(res.statusCode, 502);
  assert.match(JSON.parse(res.body).error, /HTTP 503/);
  assert.throws(() => T.parseBook(JSON.stringify({ result: [] }), NOW), /too few options/);
  assert.throws(() => T.parseBook(JSON.stringify({ error: { message: 'x' } }), NOW), /deribit: x/);
});

test('max pain: the strike where expiring options pay holders least; next sizeable expiry and all', () => {
  const o = (strike, type, oi, code = 'A', expiry = 1) => ({ strike, type, oi, code, expiry });
  // calls pile at 70k, puts at 50k → max pain between them
  const opts = [o(50000, 'P', 100), o(60000, 'P', 10), o(60000, 'C', 10), o(70000, 'C', 100)];
  assert.equal(T.maxPainOf(opts), 60000);
  assert.equal(T.maxPainOf([o(50000, 'C', 5), o(70000, 'C', 50)]), 50000, 'all calls → lowest strike');
  const mp = T.computeMaxPain([o(55000, 'C', 5, 'NEAR', 1), o(65000, 'P', 5, 'NEAR', 1), ...opts.map((x) => ({ ...x, code: 'BIG', expiry: 2, oi: x.oi * 20 }))]);
  assert.equal(mp.next.code, 'BIG', 'a tiny first expiry is skipped');
  assert.equal(mp.next.k, 60000);
});

test('daily snapshots: one per UTC day, the latest that day wins; candles parsed', () => {
  const snap = (at, spot) => ({ at, spot, gex: { zeroGamma: 1, callWall: 2, putWall: 3, total: 4, maxPain: { all: 5, next: { k: 6 } } } });
  let d = T.addDaily([], snap('2026-11-29T01:00:00Z', 100));
  d = T.addDaily(d, snap('2026-11-29T09:00:00Z', 110));
  d = T.addDaily(d, snap('2026-11-30T01:00:00Z', 120));
  assert.equal(d.length, 2); assert.equal(d[0].spot, 110); assert.equal(d[0].mp, 5); assert.equal(d[0].mpN, 6);
  const c = T.parseCandles(JSON.stringify({ result: { ticks: [1, 2], open: [1, 0], high: [2, 2], low: [1, 1], close: [2, 2] } }));
  assert.equal(c.length, 1, 'a bad candle is dropped');
});

async function page() {
  const sandbox = makeSandbox();
  SCRIPTS.forEach((src) => vm.runInNewContext(src, sandbox, { filename: 'index.html' }));
  await new Promise((resolve) => setImmediate(resolve));
  const api = sandbox.window.__optTest;
  assert.ok(api, '__optTest helpers missing');
  return api;
}

test('RR term bars: a hover box per expiry with RR, put/call IV and what it means', async () => {
  const { rrTipHtml, rrTermSvg } = await page();
  const rows = [{ code: '27NOV26', days: 2.4, rr: -10.8, put25: 55.4, call25: 44.6 }, { code: '24SEP27', days: 303, rr: 1, put25: 48, call25: 49 }];
  const svg = rrTermSvg(rows);
  assert.equal((svg.match(/<rect /g) || []).length, 2);
  assert.ok(!/<title>/.test(svg), 'native title replaced by the hover box');
  assert.match(svg, /<div class="etf-tip" hidden><\/div>/);
  const h = rrTipHtml(rows[0]);
  assert.match(h, /<b>27NOV26<\/b> · อีก 2 วัน/);
  assert.match(h, /RR <b style="color:var\(--red\)">−10\.8<\/b>/);
  assert.match(h, /put 25Δ IV 55\.4% · call 25Δ IV 44\.6%/);
  assert.match(h, /🔴 put แพงกว่ามาก/);
  assert.ok(!/IV/.test(rrTipHtml({ code: 'X', days: 1, rr: 0 })), 'no IV line when the legs are missing');
});

test('RR zones and GEX meaning read the right way round', async () => {
  const { rrZone, gexMeaning } = await page();
  assert.equal(rrZone(-9)[0], '🔴');
  assert.equal(rrZone(-3)[0], '🟠');
  assert.equal(rrZone(0)[0], '🟡');
  assert.equal(rrZone(4)[0], '🔵');
  assert.equal(rrZone(8)[0], '🟢');
  assert.equal(gexMeaning({ total: -1e8, zeroGamma: 66000 }, 60000)[0], 'neg');
  assert.match(gexMeaning({ total: -1e8, zeroGamma: 66000 }, 60000)[1], /\$66,000/);
  assert.equal(gexMeaning({ total: 1e8, zeroGamma: null }, 60000)[0], 'pos');
});

test('index.html: GEX panel and RR tile on the BTC tab, wired to their data', () => {
  for (const id of ['gexZero', 'gexTotal', 'gexWalls', 'gexChart', 'gexFlows', 'gexRanges', 'rrNum', 'rrZone', 'rrCm', 'rrTerm']) {
    assert.match(HTML, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  const btc = HTML.indexOf('<section id="btcTab"');
  assert.ok(btc > 0 && HTML.indexOf('id="dvolNum"') < HTML.indexOf('id="rrNum"') && HTML.indexOf('id="rrNum"') < HTML.indexOf('id="stableNum"'));
  assert.ok(HTML.indexOf('id="rektGrid"') < HTML.indexOf('id="gexChart"') && HTML.indexOf('id="gexChart"') < HTML.indexOf('id="halvingDays"'));
  assert.ok(btc < HTML.indexOf('id="gexChart"'));
  assert.match(HTML, /fetchOptionsGex\(force\), fetchRekt\(\), fetchMining\(\)\]/);
  assert.match(HTML, /\/\.netlify\/functions\/options-gex/);
  assert.match(HTML, /aria-label="GEX คืออะไร" data-en-aria="What is GEX\?"/);
  const fs = require('node:fs');
  assert.match(fs.readFileSync(require.resolve('../functions/[[path]].js'), 'utf8'), /'options-gex': optionsGex/);
});

// ---- the whole market: OKX, Bybit and Binance pooled with Deribit ----
const EXP = Date.UTC(2026, 11, 25, 8); // 25DEC26
function okxBook() {
  const data = [], oi = [];
  for (let k = 50000; k <= 70000; k += 2000) for (const t of ['C', 'P']) {
    const id = `BTC-USD-261225-${k}-${t}`;
    data.push({ instId: id, markVol: '0.5', fwdPx: '60100' });
    oi.push({ instId: id, oi: '1000', oiCcy: '10' });
  }
  return [{ code: '0', data }, { code: '0', data: oi }];
}
function bybitBook() {
  const list = [];
  for (let k = 50000; k <= 70000; k += 2000) for (const t of ['C', 'P']) list.push({ symbol: `BTC-25DEC26-${k}-${t}${k % 4000 ? '-USDT' : ''}`, markIv: '0.5', openInterest: '20', underlyingPrice: '60050', indexPrice: '59990' });
  return { retCode: 0, result: { list } };
}
function binanceBook() {
  const mark = [{ symbol: 'ETH-261225-3000-C', markIV: '0.5' }], oi = [];
  for (let k = 50000; k <= 70000; k += 2000) for (const t of ['C', 'P']) {
    mark.push({ symbol: `BTC-261225-${k}-${t}`, markIV: '0.5', riskFreeInterest: '0.04' });
    oi.push({ symbol: `BTC-261225-${k}-${t}`, sumOpenInterest: '5' });
  }
  return { mark, index: { indexPrice: '60000' }, oi: { 261225: oi } };
}

test('exchange parsers: OKX, Bybit and Binance rows share Deribit expiry codes and BTC open interest', () => {
  assert.equal(T.codeOf(EXP), '25DEC26');
  assert.equal(T.codeOf(Date.UTC(2026, 11, 4, 8)), '4DEC26');
  assert.deepEqual(T.parseYmd('BTC-USD-261225-100000-C'), { expiry: EXP, strike: 100000, type: 'C', code: '25DEC26' });
  assert.deepEqual(T.parseYmd('BTC-261225-85000-P'), { expiry: EXP, strike: 85000, type: 'P', code: '25DEC26' });
  assert.equal(T.parseYmd('ETH-261225-3000-C'), null);
  assert.equal(T.parseInstrument('BTC-25DEC26-60000-C-USDT').code, '25DEC26');

  const [s, o] = okxBook();
  const okx = T.parseOkx(s, o, NOW).options;
  assert.equal(okx.length, 22); assert.ok(okx.every((r) => r.oi === 10 && r.F === 60100 && r.iv === 0.5 && r.ex === 'okx' && r.code === '25DEC26'));
  assert.throws(() => T.parseOkx({ code: '50011', msg: 'too many' }, null, NOW), /okx: too many/);

  const by = T.parseBybit(bybitBook(), NOW);
  assert.equal(by.options.length, 22); assert.equal(by.spot, 59990);
  assert.ok(by.options.every((r) => r.oi === 20 && r.F === 60050 && r.ex === 'bybit'));
  assert.throws(() => T.parseBybit({ retCode: 10001, retMsg: 'nope' }, NOW), /bybit: nope/);

  const b = binanceBook();
  assert.deepEqual(T.binanceExpiries(b.mark), ['261225']);
  const bn = T.parseBinance(b.mark, b.index, b.oi, NOW);
  assert.equal(bn.options.length, 22); assert.equal(bn.spot, 60000);
  assert.ok(bn.options.every((r) => r.oi === 5 && r.F > 60000 && r.F < 60300), 'forward = index × e^(rT)');
  assert.throws(() => T.parseBinance(b.mark, {}, b.oi, NOW), /no index/);
});

test('pooled market: OI adds up by strike, shares per exchange, a failed exchange is listed and skipped', () => {
  const deribit = { ex: 'deribit', ...T.parseBook(book(), NOW) };
  const [s, o] = okxBook();
  const okx = { ex: 'okx', ...T.parseOkx(s, o, NOW) };
  const alone = T.compute([deribit], NOW, {});
  const both = T.compute([deribit, okx], NOW, { bybit: 'HTTP 403', binance: 'timeout' });
  const row = (d, k) => d.gex.byStrike.find((r) => r.k === k);
  assert.ok(Math.abs(row(both, 60000).callOi - row(alone, 60000).callOi - 10) < 0.2, 'OKX adds 10 BTC of calls at 60k');
  assert.equal(both.spot, 60000); assert.equal(both.spotSrc, 'deribit');
  assert.equal(both.rr.src, 'deribit');
  assert.deepEqual(both.sources.map((x) => [x.ex, x.ok]), [['deribit', true], ['okx', true], ['bybit', false], ['binance', false]]);
  assert.equal(both.sources[2].err, 'HTTP 403');
  assert.ok(Math.abs(both.sources[0].share + both.sources[1].share - 100) < 0.2);
  // Deribit down → spot and RR come from the next exchange that has them
  const noDer = T.compute([okx, { ex: 'bybit', ...T.parseBybit(bybitBook(), NOW) }], NOW, { deribit: 'HTTP 500' });
  assert.equal(noDer.spotSrc, 'bybit'); assert.equal(noDer.spot, 59990); assert.equal(noDer.rr.src, 'okx');
  // same contract on two exchanges → one pooled row
  const pooled = T.poolRows([...okx.options, ...okx.options]);
  assert.equal(pooled.length, okx.options.length); assert.ok(pooled.every((r) => r.oi === 20 && Math.abs(r.iv - 0.5) < 1e-12));
  // daily row records which exchanges went in
  const d = T.addDaily([], { ...both, at: '2026-11-30T01:00:00Z' });
  assert.deepEqual(d[0].ex, ['deribit', 'okx']);
  assert.equal(T.BASIS_SINCE, '2026-11-30');
});

test('handler: pools every exchange that answers; one failing does not stop the card', async (t) => {
  t.mock.method(Date, 'now', () => NOW); // fixtures expire 25 Dec 2026; keep the clock before that
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clear(); });
  T._clear();
  const [s, o] = okxBook(), b = binanceBook();
  const reply = (x) => ({ ok: true, status: 200, text: async () => (typeof x === 'string' ? x : JSON.stringify(x)) });
  const seen = [];
  global.fetch = async (url) => {
    seen.push(url);
    if (/get_book_summary/.test(url)) return reply(book());
    if (/get_tradingview/.test(url)) return { ok: false, status: 500 };
    if (/opt-summary/.test(url)) return reply(s);
    if (/okx.com.*open-interest/.test(url)) return reply(o);
    if (/bybit/.test(url)) return { ok: false, status: 403 };
    if (/eapi\/v1\/mark/.test(url)) return reply(b.mark);
    if (/eapi\/v1\/index/.test(url)) return reply(b.index);
    if (/eapi\/v1\/openInterest/.test(url)) { assert.match(url, /expiration=261225/); return reply(b.oi[261225]); }
    throw new Error('unexpected ' + url);
  };
  const res = await fn.handler({});
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(body.source, 'deribit+okx+binance');
  assert.deepEqual(body.sources.filter((x) => !x.ok).map((x) => x.ex), ['bybit']);
  assert.match(body.sources.find((x) => x.ex === 'bybit').err, /HTTP 403/);
  assert.deepEqual(body.daily[0].ex, ['deribit', 'okx', 'binance']);
  assert.equal(body.basisSince, '2026-11-30');
  assert.ok(seen.some((u) => /bybit/.test(u)));
});

test('GEX card: says which exchanges went in and which could not be loaded, in plain words', async () => {
  const api = await page();
  const txt = api.gexSourcesText([{ ex: 'deribit', ok: true, share: 70.2 }, { ex: 'okx', ok: true, share: 20 }, { ex: 'binance', ok: true, share: 9.8 }, { ex: 'bybit', ok: false, err: 'HTTP 403' }]);
  assert.match(txt, /3 กระดาน: Deribit 70% · OKX 20% · Binance 10%/);
  assert.match(txt, /ดึง Bybit ไม่ได้ จึงใช้กระดานที่เหลือ/);
  assert.match(api.gexSourcesText(null), /Deribit/);
  assert.match(HTML, /id="gexSrc"/);
  assert.match(HTML, /Deribit, OKX, Bybit และ Binance/);
});

test('POST: Deribit rows fetched by the browser are pooled with the other exchanges; bad ones refused', async (t) => {
  t.mock.method(Date, 'now', () => NOW); // fixtures expire 25 Dec 2026; keep the clock before that
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clear(); });
  T._clear();
  const [s, o] = okxBook();
  const reply = (x) => ({ ok: true, status: 200, text: async () => (typeof x === 'string' ? x : JSON.stringify(x)) });
  global.fetch = async (url) => {
    if (/deribit/.test(url)) return { ok: false, status: 403 };
    if (/opt-summary/.test(url)) return reply(s);
    if (/okx.com.*open-interest/.test(url)) return reply(o);
    return { ok: false, status: 403 };
  };
  // GET first: Deribit missing
  const g = JSON.parse((await fn.handler({})).body);
  assert.equal(g.sources.find((x) => x.ex === 'deribit').ok, false);
  assert.deepEqual(g.daily[g.daily.length - 1].ex, ['okx']);
  // the page posts Deribit's book → pooled, today's daily row now includes Deribit
  const rows = JSON.parse(book()).result;
  const res = await fn.handler({ httpMethod: 'POST', body: JSON.stringify({ deribit: rows }) });
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(body.source, 'deribit+okx');
  assert.equal(body.deribitVia, 'browser');
  assert.deepEqual(body.daily[body.daily.length - 1].ex, ['deribit', 'okx']);
  // a later server run without Deribit does not replace the fuller daily row
  assert.deepEqual(T.addDaily(body.daily, { ...g, at: body.at }).slice(-1)[0].ex, ['deribit', 'okx']);
  // refused: not JSON, wrong shape, too few rows, spot far from the other exchanges
  for (const b of ['nope', '{}', JSON.stringify({ deribit: rows.slice(0, 3) }), JSON.stringify({ deribit: rows.map((r) => ({ ...r, estimated_delivery_price: 99000 })) })]) {
    const r = await fn.handler({ httpMethod: 'POST', body: b });
    assert.equal(r.statusCode, 400, b.slice(0, 30));
  }
});

test('POST only=deribit: Deribit alone, nothing stored, no other exchange fetched', async (t) => {
  t.mock.method(Date, 'now', () => NOW); // fixtures expire 25 Dec 2026; keep the clock before that
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clear(); });
  T._clear();
  const seen = [];
  global.fetch = async (url) => { seen.push(url); return { ok: false, status: 403 }; };
  const rows = JSON.parse(book()).result;
  const res = await fn.handler({ httpMethod: 'POST', body: JSON.stringify({ deribit: rows, only: 'deribit' }) });
  const body = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(body.market, 'deribit');
  assert.equal(body.source, 'deribit');
  assert.ok(body.gex && isFinite(body.gex.total));
  assert.equal(body.daily, undefined);
  assert.deepEqual(body.sources.filter((x) => x.ok).map((x) => x.ex), ['deribit']);
  assert.equal(seen.length, 0, 'no exchange or store call');
  // bad rows are still refused
  const bad = await fn.handler({ httpMethod: 'POST', body: JSON.stringify({ deribit: rows.slice(0, 3), only: 'deribit' }) });
  assert.equal(bad.statusCode, 400);
});

test('GEX card: market buttons (all / Deribit only) and a plain line for the Deribit view', async () => {
  assert.match(HTML, /id="gexMkt"[^>]*>.*data-mkt="all" class="on"[^>]*>ทุกตลาด<.*data-mkt="deribit"[^>]*>Deribit อย่างเดียว</);
  const api = await page();
  api.gexState.all = { sources: [{ ex: 'deribit', ok: true, share: 81.4 }] };
  const txt = api.gexSourcesText([{ ex: 'deribit', ok: true, share: 100 }], { market: 'deribit' });
  assert.match(txt, /เฉพาะ option บน Deribit \(ราว 81% ของสัญญาที่ค้างอยู่ทั้งตลาด\)/);
});

test('outlook: put/call ratio, ATM IV and the expected range for key expiries', () => {
  const d = T.compute(book(), NOW);
  const o = d.gex.outlook;
  // per expiry: calls 300 × 11 strikes + 20 × 10, puts 450 × 11 + 20 × 10
  assert.equal(o.callOi, 2 * (300 * 11 + 20 * 10));
  assert.equal(o.putOi, 2 * (450 * 11 + 20 * 10));
  assert.equal(o.pcr, Math.round(o.putOi / o.callOi * 100) / 100);
  assert.deepEqual(o.ranges.map((r) => r.code), ['4DEC26', '25DEC26']);
  assert.deepEqual(o.ranges.map((r) => r.tag), ['next', 'month']);
  const r = o.ranges[1];
  // ATM: put IV 0.6 just below 60k, call IV 0.45 just above → at 60k exactly both strikes are 60k
  assert.ok(r.iv >= 45 && r.iv <= 60, 'ATM IV between the two sides: ' + r.iv);
  const m = r.iv / 100 * Math.sqrt((Date.UTC(2026, 11, 25, 8) - NOW) / (365 * 86400000));
  assert.ok(Math.abs(r.move - m * 100) < 0.02);
  assert.ok(Math.abs(r.lo - 60000 * Math.exp(-m)) <= 1 && Math.abs(r.hi - 60000 * Math.exp(m)) <= 1);
  assert.ok(r.lo < 60000 && r.hi > 60000 && o.ranges[0].hi - o.ranges[0].lo < r.hi - r.lo, 'later expiry, wider range');
  assert.equal(r.mp, T.maxPainOf(T.poolRows(T.parseBook(book(), NOW).options).filter((x) => x.code === '25DEC26')));
  assert.equal(T.addDaily([], d)[0].pcr, o.pcr, 'daily row keeps the put/call ratio');
});

test('outlook: biggest expiry per month, next quarter-end, thin expiries skipped', () => {
  const now = Date.UTC(2026, 11, 23, 5);
  const mk = (y, m, dd, oi) => { const e = Date.UTC(y, m, dd, 8), T0 = (e - now) / (365 * 86400000); return ['C', 'P'].map((type) => ({ expiry: e, code: T.codeOf(e), strike: 88000, type, T: T0, F: 88000, iv: 0.5, oi })); };
  const opts = [].concat(mk(2026, 11, 24, 80), mk(2026, 11, 25, 5000), mk(2027, 0, 8, 800), mk(2027, 0, 29, 3000), mk(2027, 1, 26, 2000), mk(2027, 2, 26, 4000), mk(2027, 5, 25, 4000));
  const o = T.computeOutlook(opts, now);
  assert.deepEqual(o.ranges.map((r) => r.code + ':' + r.tag), ['25DEC26:next', '29JAN27:month', '26FEB27:month', '26MAR27:quarter']);
  assert.equal(T.atmIvOf([{ type: 'P', strike: 80, iv: 0.6 }, { type: 'C', strike: 100, iv: 0.4 }], 90), 0.5);
});

test('page: put/call zone words, range rows, IV Rank', async () => {
  const { pcrZone, gexOutlookHtml, dvolRank, dvolRankText } = await page();
  assert.match(pcrZone(0.4)[1], /call ค้างอยู่มากกว่า put/);
  assert.match(pcrZone(1)[1], /พอ ๆ กัน/);
  assert.match(pcrZone(1.2)[1], /put ค้างอยู่มากกว่า call/);
  const h = gexOutlookHtml({ pcr: 0.71, callOi: 279710, putOi: 199805, ranges: [{ code: '25DEC26', tag: 'month', expiry: '2026-12-25T08:00:00.000Z', days: 2.1, lo: 45162, hi: 49404, move: 4.49, pcr: 0.59, mp: 60000 }] }, 47217);
  assert.match(h, /ทุก call 100 สัญญา มี put 71 สัญญา/); assert.match(h, /บอกไม่ได้ว่าใครซื้อใครขาย/);
  assert.match(h, /\$45,162 – \$49,404/);
  assert.match(h, /±4\.5%/);
  assert.match(h, /อีก 2 วัน/);
  assert.equal(gexOutlookHtml(null, 1), '');
  const hist = Array.from({ length: 365 }, (_, i) => ['d' + i, 40 + (i % 41)]); // 40…80
  assert.deepEqual(JSON.parse(JSON.stringify(dvolRank(hist, 50))), { rank: 25, lo: 40, hi: 80, days: 365 });
  assert.equal(dvolRank(hist.slice(0, 100), 50), null, 'too little history');
  assert.match(dvolRankText({ rank: 10, lo: 40, hi: 80 }), /IV Rank 10 จาก 100 · 🟢/);
});

test('expiry levels: max pain, forward and ±1σ move of every sizeable expiry, saved in the daily row', () => {
  const now = Date.parse('2026-12-23T00:00:00Z'), exp = Date.parse('2026-12-25T08:00:00Z'), yrs = (exp - now) / 31536e6;
  const o = (type, strike, oi) => ({ code: '25DEC26', expiry: exp, T: yrs, F: 100, iv: 0.5, type, strike, oi });
  const opts = [o('C', 100, 80), o('P', 100, 60), o('C', 110, 30), o('P', 90, 40), { ...o('C', 100, 50), code: 'X', expiry: exp + 864e5 }];
  const xp = T.expiryLevels(opts, now);
  assert.equal(xp.length, 1, 'an expiry under 100 BTC open interest is left out');
  assert.equal(xp[0].e, '2026-12-25'); assert.equal(xp[0].mp, 100); assert.equal(xp[0].f, 100); assert.equal(xp[0].oi, 210);
  assert.ok(Math.abs(xp[0].mv - 50 * Math.sqrt(yrs)) < 0.01);
  const d = T.addDaily([], { at: '2026-12-23T01:00:00Z', spot: 100, gex: { maxPain: { all: 100 }, xp } });
  assert.deepEqual(d[0].xp, xp);
});

test('daily max pain file: one row per UTC day, sorted, a rerun replaces that day', () => {
  const { addRow } = require('../tools/fetch-maxpain.js');
  let rows = addRow([], { d: '2026-12-24', xp: [1] });
  rows = addRow(rows, { d: '2026-12-23', xp: [2] });
  rows = addRow(rows, { d: '2026-12-24', xp: [3] });
  assert.deepEqual(rows.map((r) => r.d), ['2026-12-23', '2026-12-24']);
  assert.deepEqual(rows[1].xp, [3]);
});

test('page: CPI/FOMC tags on expiry rows and the near-vs-far line', async () => {
  const { gexEventTags, gexTermLine, gexOutlookHtml } = await page();
  const now = Date.parse('2026-12-28T03:00:00Z');
  const big = [
    { key: 'fomc', date: '2027-01-27', at: '2027-01-27T19:00:00Z' },
    { key: 'cpi', date: '2027-01-15', at: null, estimated: true },
    { key: 'cpi', date: '2027-02-15', at: null, estimated: true },
    { key: 'fomc', date: '2026-12-09', at: '2026-12-09T19:00:00Z' } // already past
  ];
  assert.equal(gexEventTags('2026-12-29T08:00:00.000Z', big, now), '', 'no tag when nothing falls before the expiry');
  const jan = gexEventTags('2027-01-29T08:00:00.000Z', big, now);
  assert.match(jan, /คร่อม FOMC/); assert.match(jan, /คร่อม CPI กลาง /);
  assert.doesNotMatch(jan, /×/);
  assert.match(gexEventTags('2027-03-26T08:00:00.000Z', big, now), /CPI ×2/);
  assert.equal(gexEventTags('2027-01-29T08:00:00.000Z', null, now), '', 'no calendar yet → no tags');
  const rows = [
    { expiry: '2026-12-29T08:00:00.000Z', days: 1.2, iv: 80 },   // under 2 days → skipped
    { expiry: '2027-01-29T08:00:00.000Z', days: 32, iv: 60.4 },
    { expiry: '2027-03-26T08:00:00.000Z', days: 88, iv: 58.6 }
  ];
  assert.match(gexTermLine(rows), /พอ ๆ กัน/);
  assert.match(gexTermLine([rows[1], { ...rows[2], iv: 50 }]), /กังวลเรื่องที่ใกล้ตัว/);
  assert.match(gexTermLine([rows[1], { ...rows[2], iv: 70 }]), /ไม่ได้กังวลอะไรใกล้ตัว/);
  assert.equal(gexTermLine([rows[0]]), '');
  const h = gexOutlookHtml({ pcr: 1, callOi: 1, putOi: 1, ranges: rows.map((r) => ({ ...r, code: 'x', tag: 'month', lo: 1, hi: 2, move: 1, mp: 1 })) }, 1.5, big, now);
  assert.ok(h.indexOf('gex-term') < h.indexOf('gex-rng-head'), 'line sits above the expiry rows');
  assert.match(h, /gex-ev/);
});
