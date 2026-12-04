// Netlify Function: Bitcoin dominance (BTC's share of the whole crypto market cap) for the ₿ tab.
//
//   GET /.netlify/functions/btc-dominance
//   → { latest, date, ch7, ch30, hist: [[YYYY-MM-DD, %], ...], source, liveSource? }
//     ch7 / ch30 are changes in percentage points vs 7 / 30 days earlier.
//
// Sources (no key needed):
//   • history  CoinMarketCap's public chart API (data-api/v3/global-metrics/quotes/historical, one row a day,
//              `btcDominance` in %), the same series as TradingView's CRYPTOCAP:BTC.D up to small differences.
//   • backup   CoinGecko /global (market_cap_percentage.btc) → CoinPaprika /global, only when the history fails:
//              each site counts a different set of coins (CoinGecko reads ~3 points lower than CoinMarketCap),
//              so mixing them would show a change that did not happen. The backup has no 7/30-day change.
// Dominance moves slowly, so the answer is cached for 30 minutes.

const TIMEOUT_MS = 8000;
const TTL_S = 30 * 60;
const HIST_DAYS = 366;
const CMC_HIST = 'https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical?format=chart&interval=1d';
const COINGECKO_GLOBAL = 'https://api.coingecko.com/api/v3/global';
const COINPAPRIKA_GLOBAL = 'https://api.coinpaprika.com/v1/global';

let memCache = { data: null, expiresAt: 0 };

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)', Accept: 'application/json' }
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

const round2 = (v) => Math.round(v * 100) / 100;
const ok = (v) => typeof v === 'number' && isFinite(v) && v > 20 && v < 95;

// CoinMarketCap chart rows → [[YYYY-MM-DD, %], ...] oldest-first, one per day.
function parseCmcHistory(text) {
  const j = typeof text === 'string' ? JSON.parse(text) : text;
  const rows = (j && j.data && j.data.quotes) || [];
  const byDay = new Map();
  for (const r of rows) {
    const d = String((r && r.timestamp) || '').slice(0, 10);
    const v = Number(r && r.btcDominance);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && ok(v)) byDay.set(d, round2(v));
  }
  const out = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (out.length < 2) throw new Error('no dominance rows');
  return out;
}

// CoinGecko or CoinPaprika /global → BTC share in %
function parseLive(text, kind) {
  const j = typeof text === 'string' ? JSON.parse(text) : text;
  const v = kind === 'paprika' ? Number(j && j.bitcoin_dominance_percentage) : Number(j && j.data && j.data.market_cap_percentage && j.data.market_cap_percentage.btc);
  if (!ok(v)) throw new Error(`${kind}: implausible dominance ${v}`);
  return round2(v);
}

// Change in points vs `n` days before the newest day (or the closest earlier day).
function changeOver(hist, n) {
  if (hist.length < 2) return null;
  const last = hist[hist.length - 1];
  const target = Date.parse(last[0] + 'T00:00:00Z') - n * 86400000;
  for (let i = hist.length - 2; i >= 0; i--) {
    if (Date.parse(hist[i][0] + 'T00:00:00Z') <= target) return round2(last[1] - hist[i][1]);
  }
  return null;
}

// history (one source) → the payload · with no history, the backup value alone
function combine(hist, live, today) {
  let h = Array.isArray(hist) ? hist.slice(-HIST_DAYS) : [];
  if (!h.length && ok(live)) h = [[today, live]];
  if (!h.length) throw new Error('no dominance data');
  const last = h[h.length - 1];
  return { latest: last[1], date: last[0], ch7: changeOver(h, 7), ch30: changeOver(h, 30), hist: h };
}

async function loadLive() {
  try { return { v: parseLive(await fetchText(COINGECKO_GLOBAL), 'coingecko'), source: 'CoinGecko' }; }
  catch (e) { return { v: parseLive(await fetchText(COINPAPRIKA_GLOBAL), 'paprika'), source: 'CoinPaprika' }; }
}

async function buildPayload(now = Date.now()) {
  const start = Math.floor(now / 1000 - (HIST_DAYS + 2) * 86400);
  const [hist] = await Promise.allSettled([
    fetchText(`${CMC_HIST}&timeStart=${start}&timeEnd=${Math.floor(now / 1000)}`).then(parseCmcHistory)
  ]);
  const [live] = hist.status === 'fulfilled' ? [{ status: 'rejected', reason: new Error('not needed') }] : await Promise.allSettled([loadLive()]);
  if (hist.status !== 'fulfilled' && live.status !== 'fulfilled') {
    throw new Error(`history: ${hist.reason && hist.reason.message} | live: ${live.reason && live.reason.message}`);
  }
  const today = new Date(now).toISOString().slice(0, 10);
  const data = combine(hist.status === 'fulfilled' ? hist.value : [], live.status === 'fulfilled' ? live.value.v : null, today);
  data.source = hist.status === 'fulfilled' ? 'CoinMarketCap' : (live.value.source);
  if (hist.status !== 'fulfilled') data.historyError = String(hist.reason && hist.reason.message);
  return data;
}

exports.handler = async function () {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=${TTL_S}, s-maxage=${TTL_S}, stale-while-revalidate=7200`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = await buildPayload(now);
    // only a short cache when the history part failed, so the sparkline comes back soon
    const ttl = data.historyError ? 300 : TTL_S;
    memCache = { data, expiresAt: now + ttl * 1000 };
    const h = data.historyError ? { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' } : headers;
    return { statusCode: 200, headers: h, body: JSON.stringify(data) };
  } catch (e) {
    if (memCache.data && now - memCache.expiresAt < 2 * 86400000) {
      return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...memCache.data, stale: true }) };
    }
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: 'dominance unavailable', detail: e.message }) };
  }
};

module.exports.__test = { parseCmcHistory, parseLive, changeOver, combine, buildPayload, _clearCache: () => { memCache = { data: null, expiresAt: 0 }; } };
