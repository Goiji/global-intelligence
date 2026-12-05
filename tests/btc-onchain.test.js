// On-chain section of the BTC tab (cost basis & MVRV, holders, power law, Strategy) and the two
// functions behind it. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const holders = require('../netlify/functions/btc-holders.js');
const treasury = require('../netlify/functions/btc-treasury.js');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000;
const START = Date.UTC(2011, 5, 1);
const GENESIS = Date.UTC(2009, 0, 3);
const N = 5650; // ~ Jun 2011 → Nov 2026
const THAI = /[฀-๿]/;

// BGeometrics-shaped files. Price follows an exact power law (slope 5.8) with a slow wiggle; LTH
// supply falls over the last 30 days while STH supply rises (= distribution).
function rawFiles() {
  const rows = (from, f) => { const out = []; for (let i = from; i < N; i++) out.push([START + i * DAY, f(i)]); return out; };
  const age = (i) => (START + i * DAY - GENESIS) / DAY;
  const price = (i) => 1.0e-17 * Math.pow(age(i), 5.8) * Math.pow(10, 0.2 * Math.sin(i / 25));
  return {
    price: rows(0, price),
    rp: rows(0, (i) => price(i) * 0.7),
    lrp: [[START, null]].concat(rows(200, (i) => price(i) * 0.5)),
    srp: rows(N - 1460, (i) => price(i) * 1.1),
    ls: rows(940, (i) => 14e6 + (i < N - 30 ? i * 100 : (N - 30) * 100 - (i - (N - 30)) * 5000)),
    ss: rows(940, (i) => 5e6 + (i < N - 30 ? 0 : (i - (N - 30)) * 4000))
  };
}

test('btc-holders: build aligns every file onto one daily index and keeps nulls for gaps', () => {
  const d = holders.__test.build(rawFiles());
  assert.equal(d.start, '2011-06-01');
  assert.equal(d.days, N);
  for (const k of ['price', 'rp', 'lrp', 'srp', 'ls', 'ss']) assert.equal(d[k].length, N, k);
  assert.equal(d.lrp[0], null);
  assert.equal(d.srp[N - 1461], null);
  assert.ok(d.srp[N - 1] > 0);
  assert.equal(d.ls[N - 1], Math.round(d.ls[N - 1]));
  assert.throws(() => holders.__test.build({ price: [[START, 1]], rp: [], ls: [] }), /too little history/);
});

test('btc-holders handler: 200 with the aligned payload, last good copy when the source is down', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; holders.__test._clearCache(); });
  const raw = rawFiles(), seen = [];
  const byFile = Object.fromEntries(Object.entries(holders.__test.FILES).map(([k, f]) => [f, raw[k]]));
  global.fetch = async (url) => { seen.push(url); const f = url.split('/').pop().replace('.json', ''); return { ok: true, status: 200, text: async () => JSON.stringify(byFile[f]) }; };
  holders.__test._clearCache();
  const r = await holders.handler({});
  assert.equal(r.statusCode, 200);
  assert.equal(JSON.parse(r.body).days, N);
  assert.ok(seen.every((u) => u.startsWith('https://charts.bgeometrics.com/files/')));
  global.fetch = async () => ({ ok: false, status: 503 });
  holders.__test._clearCache();
  assert.equal((await holders.handler({})).statusCode, 502);
});

const CG = {
  entity: { name: 'Strategy', m_nav: 0.82, holdings: [{ coin_id: 'bitcoin', amount: 851305, percentage_of_total_supply: 4.054, current_value_usd: 50.6e9, total_entry_value_usd: 64.2e9, average_entry_value_usd: 75446, unrealized_pnl: -13.6e9 }] },
  history: { transactions: [
    { date: Date.UTC(2026, 10, 23), coin_id: 'bitcoin', type: 'buy', holding_net_change: 457, transaction_value_usd: 29658386, holding_balance: 851305, source_url: 'https://example.com/form-8-k_11-23-2026.pdf' },
    { date: Date.UTC(2026, 7, 10), coin_id: 'bitcoin', type: 'sell', holding_net_change: -1690, transaction_value_usd: 108602780, holding_balance: 850848, source_url: 'javascript:alert(1)' },
    { date: Date.UTC(2020, 7, 11), coin_id: 'bitcoin', type: 'buy', holding_net_change: 21454, transaction_value_usd: 250000000, holding_balance: 21454 }
  ] },
  list: { total_holdings: 1287588, companies: [{ name: 'Strategy', symbol: 'MSTR.US', country: 'US', total_holdings: 851305, total_entry_value_usd: 64.2e9 }, { name: 'Twenty One', symbol: 'XXI.US', total_holdings: 43514, total_entry_value_usd: 0 }] }
};

test('btc-treasury: shape keeps bitcoin holdings, sorts filings oldest first, drops unsafe links', () => {
  const d = treasury.__test.shape(CG.entity, CG.history, CG.list);
  assert.equal(d.strategy.holdings, 851305);
  assert.equal(d.strategy.mnav, 0.82);
  assert.deepEqual(d.tx.map((t) => t.date), ['2020-08-11', '2026-08-10', '2026-11-23']);
  assert.equal(d.tx[1].type, 'sell');
  assert.equal(d.tx[1].btc, 1690);
  assert.equal(d.tx[1].url, null, 'non-https source links are dropped');
  assert.equal(d.top[1].avgCost, null, 'a company with no disclosed cost has no average');
  assert.ok(d.holders.length >= d.top.length && d.holders.every((h) => h.name && typeof h.btc === 'number'), 'holders list for the bell alerts');
  assert.throws(() => treasury.__test.shape({ holdings: [] }, null, null), /no bitcoin holdings/);
});

test('btc-treasury handler: asks for the full filing history; 502 when CoinGecko is down', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; treasury.__test._clearCache(); });
  const seen = [];
  global.fetch = async (url) => {
    seen.push(url);
    const body = url.includes('transaction_history') ? CG.history : url.includes('companies/') ? CG.list : CG.entity;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  treasury.__test._clearCache();
  const r = JSON.parse((await treasury.handler({})).body);
  assert.equal(r.tx.length, 3);
  assert.ok(seen.some((u) => /transaction_history\?per_page=250$/.test(u)));
  global.fetch = async () => ({ ok: false, status: 503 });
  treasury.__test._clearCache();
  assert.equal((await treasury.handler({})).statusCode, 502);
});

test('btc-treasury handler: a rate-limited history call keeps the last filings list instead of blanking it', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; treasury.__test._clearCache(); });
  let limited = false;
  global.fetch = async (url) => {
    if (limited && url.includes('transaction_history')) return { ok: false, status: 429 };
    const body = url.includes('transaction_history') ? CG.history : url.includes('companies/') ? CG.list : CG.entity;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  treasury.__test._clearCache();
  assert.equal(JSON.parse((await treasury.handler({})).body).tx.length, 3);
  limited = true;
  treasury.__test._expire();
  const r = JSON.parse((await treasury.handler({})).body);
  assert.equal(r.tx.length, 3, 'filings from the previous good answer');
  // a short page that misses the early buys is not used either
  limited = false;
  const full = CG.history;
  CG.history = { transactions: full.transactions.slice(0, 2) };
  t.after(() => { CG.history = full; });
  treasury.__test._expire();
  assert.equal(JSON.parse((await treasury.handler({})).body).tx.length, 3);
  CG.history = full;
  assert.equal(treasury.__test.complete([{ btc: 457, balance: 851305 }]), false);
  assert.equal(treasury.__test.complete([{ btc: 21454, balance: 21454 }]), true);
});

async function page(lang, tweak) {
  const raw = rawFiles();
  if (tweak) tweak(raw);
  const payload = holders.__test.build(raw);
  const tre = treasury.__test.shape(CG.entity, CG.history, CG.list);
  const sb = makeSandbox({
    fetchImpl: async (url) => {
      const u = String(url);
      const body = u.includes('/btc-holders') ? payload : u.includes('/btc-treasury') ? tre : null;
      return body ? { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } : { ok: false, status: 503, json: async () => ({}), text: async () => '' };
    }
  });
  if (lang) sb.localStorage.setItem('gi-lang', lang);
  await runAllScripts(sb);
  sb.ocActivate();
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  return sb;
}
const html = (sb, id) => String(sb.document.getElementById(id).innerHTML || '') + ' ' + String(sb.document.getElementById(id).textContent || '');

test('power law fit recovers the slope of a clean power-law series', async () => {
  const sb = await page();
  const M = sb.__oc.fitPowerLaw(sb.__oc.prep(holders.__test.build(rawFiles())));
  assert.ok(Math.abs(M.b - 5.8) < 0.15, 'slope ' + M.b);
  const b = M.at(Date.UTC(2026, 10, 25));
  assert.ok(b.lo95 < b.lo68 && b.lo68 < b.fair && b.fair < b.hi68 && b.hi68 < b.hi95);
});

test('holder verdict: LTH down + STH up over 30 days reads as distribution', async () => {
  const sb = await page();
  const v = sb.__oc.holderVerdict(sb.__oc.prep(holders.__test.build(rawFiles())));
  assert.equal(v.kind, 'distribution');
  assert.ok(v.dL < 0 && v.dS > 0);
});

test('Pi Cycle Top: 111-day vs 2× 350-day averages, crosses and ratio', async () => {
  const sb = await page();
  const { sma, piCycle, piZone } = sb.__oc;
  assert.deepEqual(Array.from(sma([1, 2, 3, 4], 2)), [null, 1.5, 2.5, 3.5]);
  // flat price, then a 10× rally: the 111-day average overtakes 2× the 350-day one once
  const price = Array.from({ length: 1200 }, (_, i) => (i < 900 ? 100 : 100 * Math.min(10, 1 + (i - 900) / 20)));
  const P = piCycle(price);
  assert.equal(P.crosses.length, 1);
  const c = P.crosses[0];
  assert.ok(P.a[c] >= P.b[c] && P.a[c - 1] < P.b[c - 1]);
  assert.ok(Math.abs(P.r[899] - 0.5) < 1e-9, 'flat price: ratio is 1/2');
  assert.equal(P.j, 1199);
  assert.equal(P.sinceCross, 1199 - c);
  assert.equal(piZone(0.5), 'far'); assert.equal(piZone(0.8), 'mid'); assert.equal(piZone(0.9), 'near');
  assert.equal(piCycle([1, 2, 3]), null, 'too short for a 350-day average');
});

test('btc-holders ?only=price trims the payload to the daily price', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; holders.__test._clearCache(); });
  const raw = rawFiles();
  const byFile = Object.fromEntries(Object.entries(holders.__test.FILES).map(([k, f]) => [f, raw[k]]));
  global.fetch = async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify(byFile[url.split('/').pop().replace('.json', '')]) });
  holders.__test._clearCache();
  const d = JSON.parse((await holders.handler({ queryStringParameters: { only: 'price' } })).body);
  assert.deepEqual(Object.keys(d).sort(), ['days', 'price', 'source', 'start']);
  assert.equal(d.price.length, N);
  const full = JSON.parse((await holders.handler({})).body);
  assert.ok(Array.isArray(full.rp) && full.cached, 'the full answer comes from the same cache');
});

test('Strategy average cost: a sale keeps the average, holdings follow the filings', async () => {
  const sb = await page();
  const tx = [{ date: '2026-01-01', type: 'buy', btc: 10, usd: 1000 }, { date: '2026-01-03', type: 'buy', btc: 10, usd: 3000 }, { date: '2026-01-05', type: 'sell', btc: 5, usd: 1500 }];
  const m = sb.__oc.mstrSeries(tx, Date.UTC(2026, 0, 1), Date.UTC(2026, 0, 6));
  assert.equal(m.avg[0], 100);
  assert.equal(m.avg[2], 200);
  assert.equal(m.avg[4], 200);
  assert.equal(m.bal[5], 15);
});

test('the section renders tiles, verdicts and tables from the two functions (Thai)', async () => {
  const sb = await page();
  assert.match(html(sb, 'ocCostTiles'), /MVRV/);
  assert.match(html(sb, 'ocCostPoints'), /<li>/);
  assert.match(html(sb, 'ocHoldVerdict'), /คนถือยาวกำลังขาย/);
  assert.match(html(sb, 'ocPlProj'), /<tr/);
  assert.match(html(sb, 'ocMstrTiles'), /851,305/);
  assert.match(html(sb, 'ocMstrPoints'), /ขาย BTC 1 ครั้ง/);
  assert.match(html(sb, 'ocMstrTx'), /8-K/);
  assert.match(html(sb, 'ocCostChart'), /<svg/);
  assert.match(html(sb, 'ocPlChart'), /<path/);
  assert.match(html(sb, 'ocPiTiles'), /111/);
  assert.match(html(sb, 'ocPiVerdict'), /🟢|🟡|🔴/);
  assert.match(html(sb, 'ocPiChart'), /<path/);
  assert.ok(sb.GI_SIG && sb.GI_SIG.pi && typeof sb.GI_SIG.pi.v === 'number', 'Pi Cycle is published for the asset tilt table');
});

test('English mode: the on-chain section has no Thai left', async () => {
  const sb = await page('en');
  for (const id of ['ocCostAsOf', 'ocCostTiles', 'ocCostPoints', 'ocHoldVerdict', 'ocHoldTiles', 'ocPlTiles', 'ocPlPoints', 'ocPlProj', 'ocPiAsOf', 'ocPiTiles', 'ocPiVerdict', 'ocPiPoints', 'ocPiLegend', 'ocPiChart', 'ocMstrTiles', 'ocMstrPoints', 'ocMstrTx', 'ocMstrTop', 'ocNote', 'ocStatus', 'ocCostChart', 'ocPlChart', 'ocMstrChart']) {
    assert.ok(!THAI.test(html(sb, id)), `#${id} has Thai in English mode: ${html(sb, id).slice(0, 160)}`);
  }
});

test('section is wired: inside the BTC tab, lazy load on tab open, Cloudflare routes', () => {
  const btc = HTML.slice(HTML.indexOf('<section id="btcTab"'));
  for (const id of ['ocCostChart', 'ocLthChart', 'ocSthChart', 'ocRcChart', 'ocPlChart', 'ocPiChart', 'ocMstrChart', 'ocMstrTx']) assert.match(btc, new RegExp('id="' + id + '"'));
  assert.match(HTML, /tabId === 'btcTab' && typeof window\.ocActivate === 'function'/);
  const cf = require('fs').readFileSync(require('path').join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'btc-holders': btcHolders/);
  assert.match(cf, /'btc-treasury': btcTreasury/);
});

test('btc-treasury handler: a list one filing behind the total is cached briefly, not for 3 hours', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; treasury.__test._clearCache(); });
  const hist = CG.history.transactions.filter((x) => x.coin_id === 'bitcoin');
  const newest = hist.reduce((a, b) => (Number(a.date) > Number(b.date) ? a : b));
  const entity = JSON.parse(JSON.stringify(CG.entity));
  entity.holdings.find((x) => x.coin_id === 'bitcoin').amount = Number(newest.holding_balance) + 1195;   // a new 8-K in the total only
  global.fetch = async (url) => {
    const body = url.includes('transaction_history') ? CG.history : url.includes('companies/') ? CG.list : entity;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  treasury.__test._clearCache();
  const res = await treasury.handler({});
  const r = JSON.parse(res.body);
  assert.equal(r.txBehind, true);
  assert.match(res.headers['Cache-Control'], /s-maxage=300/);
  // once the history has the filing, it is current and cached normally
  entity.holdings.find((x) => x.coin_id === 'bitcoin').amount = Number(newest.holding_balance);
  treasury.__test._expire();
  const res2 = await treasury.handler({});
  assert.equal(JSON.parse(res2.body).txBehind, undefined);
  assert.match(res2.headers['Cache-Control'], /s-maxage=10800/);
  assert.equal(treasury.__test.current([{ btc: 21454, balance: 21454 }, { btc: 457, balance: 851305 }], 852500), false);
  assert.equal(treasury.__test.current([{ btc: 21454, balance: 21454 }, { btc: 1195, balance: 852500 }], 852500), true);
});

test('btc-onchain: mNAV zones read cheap below 1, normal 1–2, expensive from 2', async () => {
  const sb = await page();
  const { mnavZone } = sb.__oc;
  assert.equal(mnavZone(0.82).zone, 'cheap');
  assert.equal(mnavZone(1).zone, 'normal');
  assert.equal(mnavZone(1.99).zone, 'normal');
  assert.equal(mnavZone(2).zone, 'rich');
  assert.match(mnavZone(0.82).point, /0\.82×/);
  assert.match(mnavZone(2.5).tile, /🔴/);
});

test('Buy Score inputs use the newest whole-market cost even when the short-term holder file is older', async () => {
  const sb = await page(null, (raw) => { raw.srp = raw.srp.slice(0, -6); });
  const g = sb.giBtcSignals;
  assert.ok(g && g.mvrv > 0, 'signals published');
  const lastDay = START + (N - 1) * DAY;
  assert.equal(g.asOf, lastDay, 'MVRV uses the newest realized price, not the date of the oldest file');
  const rows = rawFiles();
  const rp = rows.rp[rows.rp.length - 1][1];
  assert.ok(Math.abs(g.mvrv - g.price / rp) / g.mvrv < 0.01, 'MVRV = live price ÷ latest realized price');
  assert.ok(Math.abs(g.nupl - (1 - 1 / g.mvrv)) < 1e-9);
  assert.ok(g.sthRatio > 0, 'STH ratio still uses its own latest value');
  assert.match(html(sb, 'ocCostAsOf'), /คนถือยาว\/สั้น ณ/);
});

const GOVS = { total_holdings: 619463.88, governments: [
  { name: 'China', country: 'CN', total_holdings: 190000, percentage_of_total_supply: 0.905 },
  { name: 'United States', country: 'US', total_holdings: 329693, percentage_of_total_supply: 1.57 },
  { name: 'Germany', country: 'DE', total_holdings: 0, percentage_of_total_supply: 0 },
  { name: 'Texas', country: 'us', total_holdings: 57.47, percentage_of_total_supply: 0 },
  { name: '', country: 'XX', total_holdings: 5 }
] };

test('btc-treasury: shapeGov sorts largest first, keeps sold-out countries, drops nameless rows', () => {
  const g = treasury.__test.shapeGov(GOVS);
  assert.deepEqual(g.list.map((x) => x.name), ['United States', 'China', 'Texas', 'Germany']);
  assert.equal(g.total, 619463.88);
  assert.equal(g.list[2].country, 'US');
  assert.equal(treasury.__test.shapeGov({ governments: [] }), null);
  assert.equal(treasury.__test.shapeGov(null), null);
});

test('btc-treasury handler: includes governments; keeps the last list when that call fails', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; treasury.__test._clearCache(); });
  let govDown = false;
  global.fetch = async (url) => {
    if (url.includes('governments/')) return govDown ? { ok: false, status: 429 } : { ok: true, status: 200, text: async () => JSON.stringify(GOVS) };
    const body = url.includes('transaction_history') ? CG.history : url.includes('companies/') ? CG.list : CG.entity;
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  treasury.__test._clearCache();
  assert.equal(JSON.parse((await treasury.handler({})).body).gov.list[0].btc, 329693);
  govDown = true;
  treasury.__test._expire();
  assert.equal(JSON.parse((await treasury.handler({})).body).gov.list[0].name, 'United States');
});

test('government card renders Thai and English, US first, sold-out row last', async () => {
  for (const lang of [null, 'en']) {
    const raw = rawFiles();
    const payload = holders.__test.build(raw);
    const tre = { ...treasury.__test.shape(CG.entity, CG.history, CG.list), gov: treasury.__test.shapeGov(GOVS) };
    const sb = makeSandbox({ fetchImpl: async (url) => {
      const u = String(url), body = u.includes('/btc-holders') ? payload : u.includes('/btc-treasury') ? tre : null;
      return body ? { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) } : { ok: false, status: 503, json: async () => ({}), text: async () => '' };
    } });
    if (lang) sb.localStorage.setItem('gi-lang', lang);
    await runAllScripts(sb);
    sb.ocActivate();
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
    const tiles = html(sb, 'ocGovTiles'), table = html(sb, 'ocGovTable');
    assert.match(tiles, /329,693/);
    assert.match(tiles, /619,464/);
    assert.ok(table.indexOf('329,693') < table.indexOf('190,000'));
    assert.match(table, lang ? /Germany/ : /เยอรมนี/);
    assert.match(table, /oc-gsold/);
    if (lang) for (const id of ['ocGovAsOf', 'ocGovTiles', 'ocGovPoints', 'ocGovTable']) assert.ok(!THAI.test(html(sb, id)), `#${id} has Thai in English mode: ${html(sb, id).slice(0, 160)}`);
    else assert.match(html(sb, 'ocGovPoints'), /สหรัฐฯ ถือมากที่สุด/);
  }
  const sb = await page();
  assert.equal(sb.__oc.flag('US'), '🇺🇸');
});
