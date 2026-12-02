// Gold daily closes (Yahoo GC=F, the front-month COMEX gold future, USD per ounce, from Aug 2000)
// for the Backtest tab, so every section can show gold next to BTC and the S&P 500. Optional
// everywhere: when Yahoo fails the caller leaves `gold` out and the page disables the gold button.
// Futures roll a few dollars each contract month; next to gold's yearly moves that is noise.

const { getText } = require('./fred.js');
const { parseYahoo, carry } = require('./spx-daily.js');
const YAHOO = 'https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=1d';
const FROM = '2000-08-30';

// → Map(YYYY-MM-DD → close) from `from` (not before Aug 2000), or null when Yahoo is unreachable
async function goldMap(from) {
  const p1 = Math.floor(Date.parse((from && from > FROM ? from : FROM) + 'T00:00:00Z') / 1000) - 10 * 86400, p2 = Math.floor(Date.now() / 1000);
  const url = `${YAHOO}&period1=${p1}&period2=${p2}`;
  try {
    const m = parseYahoo(await getText(url).catch(() => getText(url.replace('//query1.', '//query2.'))));
    return m.size > 100 ? m : null;
  } catch (e) {
    return null;
  }
}

// dates (sorted YYYY-MM-DD) → gold array of the same length (days with no bar carry the last close;
// days before the first bar are null), or null
async function goldOn(dates) {
  if (!dates.length) return null;
  const m = await goldMap(dates[0]);
  if (!m) return null;
  const a = carry(dates, m);
  return a.some((v) => v != null) ? a : null;
}

module.exports = { goldMap, goldOn, GOLD_FROM: FROM };
