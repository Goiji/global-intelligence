// S&P 500 daily closes (Yahoo ^GSPC) lined up on another series' calendar days, so the BTC backtests
// (DVOL, Hash Ribbons) can show the S&P 500 next to BTC. Days with no S&P 500 bar (weekends,
// holidays) carry the last close; days before the first bar are null. Optional everywhere: when
// Yahoo fails the caller leaves `spx` out and the page hides the S&P 500 toggle.

const TIMEOUT_MS = 12000;
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/%5EGSPC?interval=1d';

async function getText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// Yahoo chart JSON → Map(YYYY-MM-DD → close). Bars are stamped at the US open, which is the same UTC day.
function parseYahoo(text) {
  const res = JSON.parse(text).chart.result[0];
  const close = res.indicators.quote[0].close, m = new Map();
  (res.timestamp || []).forEach((t, i) => { const v = close[i]; if (v != null && isFinite(v) && v > 0) m.set(new Date(t * 1000).toISOString().slice(0, 10), Number(v.toFixed(2))); });
  return m;
}

function carry(dates, m) {
  let last = null;
  return dates.map((d) => { if (m.has(d)) last = m.get(d); return last; });
}

// dates (sorted YYYY-MM-DD) → spx array of the same length, or null when Yahoo is unreachable
async function spxOn(dates) {
  if (!dates.length) return null;
  const p1 = Math.floor(Date.parse(dates[0] + 'T00:00:00Z') / 1000) - 10 * 86400, p2 = Math.floor(Date.now() / 1000);
  const url = `${YAHOO}&period1=${p1}&period2=${p2}`;
  try {
    const m = parseYahoo(await getText(url).catch(() => getText(url.replace('//query1.', '//query2.'))));
    if (m.size < 100) return null;
    return carry(dates, m);
  } catch (e) {
    return null;
  }
}

module.exports = { spxOn, parseYahoo, carry };
