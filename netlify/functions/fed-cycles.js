// Netlify Function: the Fed's first hike and first cut of each rate cycle since 1980, with monthly
// average prices of the S&P 500, gold and BTC, for the Backtest tab's "Fed first move" section.
//
//   GET /.netlify/functions/fed-cycles            (add ?moves=1 to also get every target change since 1982)
//   → { months: [YYYY-MM], ff: [%], y2: [%|null], rec: [0|1|null], spx: [avg|null], gold: [avg|null],
//       btc: [avg|null], partial: true when the last month is still running,
//       events: [{ month: YYYY-MM, date?: YYYY-MM-DD, type: 'hike'|'cut', from: 'list'|'fred' }],
//       latest: { month, ff, target? }, source }
//
// events: up to 2008 the list below (FOMC history, checked against FRED DFEDTAR from Sept 1982; the
//   1980s target also moved in tiny 1/16–1/8-point back-and-forth steps, e.g. Sept 1983, early 1985,
//   Jan and Jul 1987, which are not counted as new cycles, so a fixed list is clearer than a rule). From
//   2009 on they are found in FRED DFEDTARU (the top of the target range): a change in the opposite
//   direction to the change before it starts a new cycle. If DFEDTARU fails, the same moves come
//   from FALLBACK.
// ff: FRED FEDFUNDS (monthly effective rate) · y2: GS2 (2-year Treasury, monthly) · rec: USREC (NBER)
// spx: Yahoo ^GSPC daily → monthly average · btc: blockchain.com daily → monthly average (from 2010)
// gold: datahub.io gold-prices monthly (a monthly average, the London price) — optional.
// Monthly averages, like the X post that prompted this section, so one bad day does not decide a result.

const TTL_S = 6 * 3600;
const FROM = '1979-01';
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d';
const { btcPriceText, hasBtc, SHORT_S } = require('../lib/btc-daily.js'); // blockchain.com + Kraken for the newest days
const GOLD_URL = 'https://raw.githubusercontent.com/datasets/gold-prices/main/data/monthly.csv';
const { fredSeries, getText } = require('../lib/fred.js');
const { parseYahoo } = require('../lib/spx-daily.js');
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'fed-cycles:lastGood';

// first move of each cycle up to 2008 (month of the FOMC / discount-rate decision)
const LIST = [
  ['1980-05', 'cut'], ['1980-09', 'hike'], ['1981-11', 'cut'], ['1983-03', 'hike'], ['1984-09', 'cut'],
  ['1987-04', 'hike'], ['1987-11', 'cut'], ['1988-03', 'hike'], ['1989-06', 'cut'], ['1994-02', 'hike'],
  ['1995-07', 'cut'], ['1997-03', 'hike'], ['1998-09', 'cut'], ['1999-06', 'hike'], ['2001-01', 'cut'],
  ['2004-06', 'hike'], ['2007-09', 'cut']
].map(([month, type]) => ({ month, type, from: 'list' }));
const FALLBACK = [
  ['2015-12-16', 'hike'], ['2019-07-31', 'cut'], ['2022-03-16', 'hike'], ['2024-09-18', 'cut']
].map(([date, type]) => ({ month: date.slice(0, 7), date, type, from: 'list' }));
const RANGE_FROM = '2008-12-16';   // DFEDTARU starts here (0–0.25%)

let memCache = { data: null, expiresAt: 0, lastGood: null };

// [[date, v]] → list of target changes { date, from, to }
function changes(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i++) if (Math.abs(rows[i][1] - rows[i - 1][1]) > 1e-9) out.push({ date: rows[i][0], from: rows[i - 1][1], to: rows[i][1] });
  return out;
}
// target changes → the first move of each cycle (a change opposite to the one before it; the very
// first change counts when `prevDir` says which way the cycle before it went)
function firstMoves(ch, prevDir) {
  const out = []; let dir = prevDir || 0;
  // DFEDTARU changes the day after the FOMC decision, so the decision is one day earlier
  const dayBefore = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
  ch.forEach((c) => { const d = Math.sign(c.to - c.from); if (d && d !== dir) { const date = dayBefore(c.date); out.push({ month: date.slice(0, 7), date, type: d > 0 ? 'hike' : 'cut', from: 'fred' }); } if (d) dir = d; });
  return out;
}

// Map(date → value) or [[date, v]] → Map(YYYY-MM → average)
function monthlyAvg(entries) {
  const s = new Map();
  for (const [d, v] of entries) { const m = d.slice(0, 7), a = s.get(m) || [0, 0]; a[0] += v; a[1]++; s.set(m, a); }
  const out = new Map(); s.forEach((a, m) => out.set(m, Number((a[0] / a[1]).toPrecision(6)))); return out;
}
const monthly = (rows) => new Map(rows.map(([d, v]) => [d.slice(0, 7), v]));

function parseBtc(text) {
  const out = [];
  for (const v of (JSON.parse(text).values || [])) { const y = Number(v && v.y); if (isFinite(y) && y > 0) out.push([new Date(Number(v.x) * 1000).toISOString().slice(0, 10), y]); }
  return out;
}
function parseGold(text) {
  const m = new Map();
  for (const line of String(text).trim().split(/\r?\n/).slice(1)) { const [d, v] = line.split(','); const x = parseFloat(v); if (/^\d{4}-\d{2}$/.test(d) && isFinite(x) && x > 0) m.set(d, x); }
  return m;
}
function monthsBetween(a, b) {
  const out = []; let [y, m] = a.split('-').map(Number); const [by, bm] = b.split('-').map(Number);
  while (y < by || (y === by && m <= bm)) { out.push(y + '-' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

async function spxText() {
  const p1 = Math.floor(Date.parse(FROM + '-01T00:00:00Z') / 1000), p2 = Math.floor(Date.now() / 1000);
  const url = `${YAHOO}&period1=${p1}&period2=${p2}`;
  return getText(url).catch(() => getText(url.replace('//query1.', '//query2.')));
}

// the pieces → payload
function build({ ff, y2, rec, tgt, spx, btc, gold, now, moves }) {
  if (!ff || ff.size < 400) throw new Error('FEDFUNDS: too little history');
  const thisMonth = (now || new Date().toISOString()).slice(0, 7);
  const lastFf = [...ff.keys()].sort().pop();
  const end = [lastFf, spx ? [...spx.keys()].sort().pop() : lastFf].sort().pop();
  const months = monthsBetween(FROM, end > thisMonth ? thisMonth : end);
  const col = (m) => (m ? months.map((k) => (m.has(k) ? m.get(k) : null)) : null);
  let events = LIST.slice(), target = null;
  if (tgt && tgt.length > 1 && tgt[0][0] <= '2009-01-31') {
    const fm = firstMoves(changes(tgt.filter(([d]) => d >= RANGE_FROM)), -1);
    events = events.concat(fm); target = tgt[tgt.length - 1][1];
  } else events = events.concat(FALLBACK);
  const d = { months, ff: col(ff), y2: col(y2), rec: col(rec), spx: col(spx), gold: col(gold), btc: col(btc), events,
    latest: { month: lastFf, ff: ff.get(lastFf), target } };
  if (months[months.length - 1] === thisMonth) d.partial = true;
  ['spx', 'gold', 'btc', 'y2', 'rec'].forEach((k) => { if (!d[k] || !d[k].some((v) => v != null)) delete d[k]; });
  if (moves) d.moves = moves;
  return d;
}

async function load(wantMoves) {
  const opt = (p) => p.catch(() => null);
  const [ff, y2, rec, tgt, old, s, b, g] = await Promise.all([
    fredSeries('FEDFUNDS'), opt(fredSeries('GS2')), opt(fredSeries('USREC')), opt(fredSeries('DFEDTARU')),
    wantMoves ? opt(fredSeries('DFEDTAR')) : null,
    opt(spxText()), opt(btcPriceText()), opt(getText(GOLD_URL))]);
  let spx = null, btc = null, gold = null;
  if (s) { try { spx = monthlyAvg(parseYahoo(s)); } catch (e) { /* optional */ } }
  if (b) { try { btc = monthlyAvg(parseBtc(b).filter(([d]) => d >= '2010-08-01')); } catch (e) { /* optional */ } }
  if (g) { try { gold = parseGold(g); } catch (e) { /* optional */ } }
  const moves = wantMoves ? changes((old || []).concat(tgt || [])).map((c) => c.date + ' ' + c.from + '→' + c.to) : null;
  return build({ ff: monthly(ff), y2: y2 && monthly(y2), rec: rec && monthly(rec), tgt, spx, btc, gold, moves });
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=3600, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const wantMoves = !!(event && event.queryStringParameters && event.queryStringParameters.moves);
  const now = Date.now();
  if (!wantMoves && memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = { ...(await load(wantMoves)), source: 'FRED FEDFUNDS · DFEDTARU · GS2 · USREC + Yahoo ^GSPC + blockchain.com + datahub.io gold' };
    if (wantMoves) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify(data) };
    if (!hasBtc(data)) {
      memCache = { data, expiresAt: now + SHORT_S * 1000, lastGood: memCache.lastGood };
      return { statusCode: 200, headers: { ...headers, 'Cache-Control': `public, max-age=${SHORT_S}, s-maxage=${SHORT_S}` }, body: JSON.stringify(data) };
    }
    memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
    await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 7 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { LIST, FALLBACK, changes, firstMoves, monthlyAvg, parseGold, parseBtc, monthsBetween, build, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; require('../lib/btc-daily.js')._clearMemo(); } };
