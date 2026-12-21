// Daily BTC price for the backtest functions, as text in blockchain.com's { values: [{ x: unix s, y }] }
// shape, so each function's own parseBtc keeps working.
//
// blockchain.com's market-price chart stopped adding days after 2026-12-09 while still answering, so
// every backtest showed BTC frozen at that day. Days after blockchain.com's last point are now filled
// from Kraken's daily closes (last 720 days, no key; Kraken answers Cloudflare's servers). blockchain.com
// stays the base for the long history: if it fails, this throws and the callers leave BTC out as before.

const { getText } = require('./fred.js');

const BLOCKCHAIN_PRICE = 'https://api.blockchain.info/charts/market-price?timespan=all&format=json&sampled=false';
const KRAKEN_DAILY = 'https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1440';
const DAY = 86400;

const dayStart = (s) => Math.floor(Number(s) / DAY) * DAY;

// Kraken { result: { XXBTZUSD: [[open time s, o, h, l, close, …]] } } → [{ x: day start, y: close }]
function parseKraken(text) {
  const j = JSON.parse(text), out = [];
  for (const k of Object.keys((j && j.result) || {})) {
    if (!Array.isArray(j.result[k])) continue;
    for (const row of j.result[k]) {
      const x = Number(row && row[0]), y = Number(row && row[4]);
      if (isFinite(x) && x > 0 && isFinite(y) && y > 0) out.push({ x: dayStart(x), y });
    }
  }
  return out;
}

// blockchain.com values + Kraken rows → blockchain.com values with Kraken's later days appended
function topUp(baseText, krakenText) {
  const values = ((JSON.parse(baseText) || {}).values || []).filter((v) => v && Number(v.y) > 0 && isFinite(Number(v.x)));
  if (!values.length) throw new Error('blockchain.com: no BTC prices');
  let last = 0;
  for (const v of values) if (Number(v.x) > last) last = Number(v.x);
  const lastDay = dayStart(last);
  if (krakenText) {
    try {
      for (const r of parseKraken(krakenText)) if (r.x > lastDay) values.push(r);
    } catch (e) { /* Kraken optional */ }
  }
  values.sort((a, b) => Number(a.x) - Number(b.x));
  return JSON.stringify({ values });
}

// All backtest functions run in one worker, so the merged text is shared for 30 minutes: one
// blockchain.com download instead of seven at once (seven at once got some of them refused).
const MEMO_MS = 30 * 60 * 1000;
let memo = { text: null, at: 0, pending: null };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchMerged() {
  const k = getText(KRAKEN_DAILY).catch(() => null);
  let b;
  try { b = await getText(BLOCKCHAIN_PRICE); } catch (e) { await wait(1500); b = await getText(BLOCKCHAIN_PRICE); }
  return topUp(b, await k);
}

async function btcPriceText() {
  if (memo.text && Date.now() - memo.at < MEMO_MS) return memo.text;
  if (!memo.pending) {
    memo.pending = fetchMerged()
      .then((text) => { memo = { text, at: Date.now(), pending: null }; return text; })
      .catch((e) => { memo.pending = null; throw e; });
  }
  return memo.pending;
}

// a payload whose BTC series came back empty (source down) is served briefly and not kept as the
// last good copy, so the next visit tries again instead of showing no BTC for hours
function hasBtc(data) {
  const b = data && data.btc;
  if (Array.isArray(b)) return b.some((v) => v != null);
  return !!(b && Array.isArray(b.dates) && b.dates.length);
}
const SHORT_S = 600;

module.exports = { btcPriceText, hasBtc, SHORT_S, topUp, _clearMemo: () => { memo = { text: null, at: 0, pending: null }; }, parseKraken, BLOCKCHAIN_PRICE, KRAKEN_DAILY };
