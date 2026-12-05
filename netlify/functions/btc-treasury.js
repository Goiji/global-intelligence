// Netlify Function: Strategy (MSTR) bitcoin holdings, cost and purchase history, plus the largest
// public-company holders, for the BTC tab.
//
//   GET /.netlify/functions/btc-treasury
//   → { strategy: { holdings, cost, avgCost, value, pnl, mnav, pctSupply },
//       tx: [{ date, type, btc, usd, balance, url }, ...]  (oldest first),
//       top: [{ name, symbol, country, btc, avgCost }, ...],
//       holders: [{ name, btc }, ...]  (largest 40 companies, for the 🔔 buy/sell alerts in js/alerts.js),
//       gov: { total, pct, list: [{ name, country, btc, pct }, ...] (largest first) } | null, fetchedAt }
//
// Source: CoinGecko's public treasury endpoints (free, no key). Cached 3 hours (filings come weekly
// at most); the page calls CoinGecko itself if this function is down.

const TIMEOUT_MS = 9000;
const TTL_S = 3 * 3600;
const API = 'https://api.coingecko.com/api/v3/';

let memCache = { data: null, expiresAt: 0, lastGood: null };

async function getJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return JSON.parse(await r.text());
  } finally {
    clearTimeout(timer);
  }
}

const num = (v) => { const n = Number(v); return isFinite(n) ? n : null; };

// CoinGecko answers → the compact shape above. Pure, so it is unit-tested.
function shape(entity, history, list) {
  const h = ((entity && entity.holdings) || []).find((x) => x && x.coin_id === 'bitcoin');
  if (!h || !(num(h.amount) > 0)) throw new Error('no bitcoin holdings in the answer');
  const strategy = {
    holdings: num(h.amount),
    cost: num(h.total_entry_value_usd),
    avgCost: num(h.average_entry_value_usd),
    value: num(h.current_value_usd),
    pnl: num(h.unrealized_pnl),
    mnav: num(entity.m_nav),
    pctSupply: num(h.percentage_of_total_supply)
  };
  const tx = ((history && history.transactions) || [])
    .filter((t) => t && t.coin_id === 'bitcoin' && num(t.date) && num(t.holding_net_change) != null)
    .map((t) => ({
      date: new Date(Number(t.date)).toISOString().slice(0, 10),
      type: t.type === 'sell' ? 'sell' : 'buy',
      btc: Math.abs(num(t.holding_net_change)),
      usd: num(t.transaction_value_usd),
      balance: num(t.holding_balance),
      url: /^https:\/\//.test(String(t.source_url || '')) ? String(t.source_url) : null
    }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const top = ((list && list.companies) || []).slice(0, 8).map((c) => ({
    name: String(c.name || ''),
    symbol: String(c.symbol || ''),
    country: String(c.country || ''),
    btc: num(c.total_holdings),
    avgCost: num(c.total_entry_value_usd) > 0 && num(c.total_holdings) > 0 ? c.total_entry_value_usd / c.total_holdings : null
  }));
  const holders = ((list && list.companies) || []).slice(0, 40)
    .map((c) => ({ name: String((c && c.name) || ''), btc: num(c && c.total_holdings) }))
    .filter((c) => c.name && c.btc != null && c.btc >= 0);
  return { strategy, tx, top, holders, totalCompanies: num(list && list.total_holdings) };
}

// CoinGecko governments list → { total, pct, list } (largest first; 0 = sold everything, kept for context)
function shapeGov(g) {
  const list = ((g && g.governments) || [])
    .map((x) => ({ name: String((x && x.name) || ''), country: String((x && x.country) || '').toUpperCase().slice(0, 2), btc: num(x && x.total_holdings), pct: num(x && x.percentage_of_total_supply) }))
    .filter((x) => x.name && x.btc != null && x.btc >= 0)
    .sort((a, b) => b.btc - a.btc);
  if (!list.some((x) => x.btc > 0)) return null;
  const total = num(g.total_holdings) || list.reduce((a, x) => a + x.btc, 0);
  return { total, pct: list.reduce((a, x) => a + (x.pct || 0), 0), list };
}

// The list goes back to the first purchase (holdings then = that purchase), not a truncated page.
const complete = (tx) => Array.isArray(tx) && tx.length > 0 && Math.abs((tx[0].balance || 0) - tx[0].btc) < 1;
// …and reaches today's holdings: the newest filing's balance equals the current total. When CoinGecko has already
// added a new 8-K to the total but the history call was rate-limited, the saved list stops one filing short.
const current = (tx, holdings) => complete(tx) && Math.abs((tx[tx.length - 1].balance || 0) - (holdings || 0)) < 1;
const lastDate = (tx) => (Array.isArray(tx) && tx.length ? tx[tx.length - 1].date : '');

async function load() {
  const [entity, history, list, gov] = await Promise.all([
    getJson(API + 'public_treasury/strategy'),
    getJson(API + 'public_treasury/strategy/transaction_history?per_page=250')
      .catch(() => new Promise((r) => setTimeout(r, 1500)).then(() => getJson(API + 'public_treasury/strategy/transaction_history?page=1&per_page=250')))
      .catch(() => null),
    getJson(API + 'companies/public_treasury/bitcoin').catch(() => null),
    getJson(API + 'governments/public_treasury/bitcoin').catch(() => null)
  ]);
  return { ...shape(entity, history, list), gov: shapeGov(gov) };
}

const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'btc-treasury:lastGood';

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=1800, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = { ...(await load()), source: 'coingecko', fetchedAt: new Date(now).toISOString() };
    const holdings = data.strategy.holdings;
    if (!data.gov) data.gov = (memCache.lastGood && memCache.lastGood.gov) || ((await kvGetGood(event, KV_KEY, 30 * 86400000)) || {}).gov || null;
    if (!current(data.tx, holdings)) {
      // CoinGecko often rate-limits the history call from shared server IPs (or answers a short page that misses
      // the early buys): fall back to whichever full list is newest. The page fetches the history itself when the
      // list is still a filing behind (txBehind), so it shows the new buy right away.
      const prev = (memCache.lastGood && memCache.lastGood.tx) || ((await kvGetGood(event, KV_KEY, 30 * 86400000)) || {}).tx;
      const best = [data.tx, prev].filter(complete).sort((a, b) => (lastDate(b) > lastDate(a) ? 1 : lastDate(b) < lastDate(a) ? -1 : 0))[0];
      if (best) data.tx = best;
    }
    const ok = current(data.tx, holdings);
    if (!ok) data.txBehind = true;   // list is a filing behind the total: cache only briefly so the next call picks it up
    memCache = { data, expiresAt: now + (ok ? TTL_S : 300) * 1000, lastGood: complete(data.tx) ? data : (memCache.lastGood || data) };
    if (complete(data.tx)) await kvPutGood(event, KV_KEY, data);
    const h = ok ? headers : { ...headers, 'Cache-Control': 'public, max-age=120, s-maxage=300' };
    return { statusCode: 200, headers: h, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 14 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { shape, shapeGov, complete, current, _expire: () => { memCache.expiresAt = 0; }, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; } };
