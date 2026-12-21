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

async function btcPriceText() {
  const [b, k] = await Promise.all([getText(BLOCKCHAIN_PRICE), getText(KRAKEN_DAILY).catch(() => null)]);
  return topUp(b, k);
}

module.exports = { btcPriceText, topUp, parseKraken, BLOCKCHAIN_PRICE, KRAKEN_DAILY };
