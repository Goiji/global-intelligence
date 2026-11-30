// CFTC Commitments of Traders for CME Bitcoin futures (5 BTC a contract), weekly since Apr 2018.
// Source: CFTC Public Reporting (Socrata, no key), "Traders in Financial Futures – futures only" (gpe5-46if),
// contract code 133741. Positions are as of each Tuesday; the CFTC publishes them the Friday after.
// Used by netlify/functions/cot-btc.js (the BTC tab card) and indicator-history.js (hit-rate backtest).

const { getText } = require('./fred.js');

const COT_URL = 'https://publicreporting.cftc.gov/resource/gpe5-46if.json';
const COT_CODE = '133741';
const BTC_PER_CONTRACT = 5;
// Sep–Oct 2024: the CFTC moved some large traders between groups (asset managers → other → dealers).
// Any change measured across these weeks is a relabelling, not trading, so it is left blank.
const COT_RECLASS = ['2024-09-10', '2024-10-15'];
const AM_WEEKS = 13; // asset managers' 3-month change, as % of all open contracts (the asset-tilt rule)

const FIELDS = ['report_date_as_yyyy_mm_dd', 'open_interest_all',
  'dealer_positions_long_all', 'dealer_positions_short_all', 'asset_mgr_positions_long', 'asset_mgr_positions_short',
  'lev_money_positions_long', 'lev_money_positions_short', 'other_rept_positions_long', 'other_rept_positions_short'];

function cotUrl() {
  const q = { cftc_contract_market_code: COT_CODE, $select: FIELDS.join(','), $order: 'report_date_as_yyyy_mm_dd', $limit: '5000' };
  return COT_URL + '?' + Object.keys(q).map((k) => k + '=' + encodeURIComponent(q[k])).join('&');
}

// true when a change from week a to week b (dates, a < b) spans the 2024 relabelling
function cotCrossesReclass(a, b) {
  return a <= COT_RECLASS[1] && b >= COT_RECLASS[0];
}

// CFTC rows → weekly arrays, oldest first, in BTC (net = long − short; spread positions left out)
function cotShape(rows) {
  const n = (v) => { const x = Number(v); return isFinite(x) ? x * BTC_PER_CONTRACT : null; };
  const net = (l, s) => (l == null || s == null ? null : l - s);
  const seen = new Set();
  const list = (Array.isArray(rows) ? rows : [])
    .map((r) => ({ d: String((r && r.report_date_as_yyyy_mm_dd) || '').slice(0, 10), r }))
    .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.d) && !seen.has(x.d) && seen.add(x.d))
    .sort((a, b) => (a.d < b.d ? -1 : 1));
  if (list.length < 100) throw new Error('too little COT history: ' + list.length + ' weeks');
  const out = { dates: [], oi: [], dealer: [], am: [], lev: [], other: [], amLong: [], amShort: [], levLong: [], levShort: [] };
  for (const { d, r } of list) {
    out.dates.push(d);
    out.oi.push(n(r.open_interest_all));
    out.dealer.push(net(n(r.dealer_positions_long_all), n(r.dealer_positions_short_all)));
    out.am.push(net(n(r.asset_mgr_positions_long), n(r.asset_mgr_positions_short)));
    out.lev.push(net(n(r.lev_money_positions_long), n(r.lev_money_positions_short)));
    out.other.push(net(n(r.other_rept_positions_long), n(r.other_rept_positions_short)));
    out.amLong.push(n(r.asset_mgr_positions_long)); out.amShort.push(n(r.asset_mgr_positions_short));
    out.levLong.push(n(r.lev_money_positions_long)); out.levShort.push(n(r.lev_money_positions_short));
  }
  out.am13 = cotAm13(out);
  out.reclass = COT_RECLASS.slice();
  return out;
}

// asset managers' net change over 13 reports ÷ this week's open interest, in % (1 decimal)
function cotAm13(c) {
  return c.dates.map((d, i) => {
    if (i < AM_WEEKS) return null;
    const a = c.am[i - AM_WEEKS], b = c.am[i], oi = c.oi[i];
    if (a == null || b == null || !oi || cotCrossesReclass(c.dates[i - AM_WEEKS], d)) return null;
    return Math.round(((b - a) / oi) * 1000) / 10;
  });
}

// the CFTC API sometimes stalls or answers 503 for a moment: one retry
async function loadCot() {
  try { return cotShape(JSON.parse(await getText(cotUrl()))); }
  catch (e) { return cotShape(JSON.parse(await getText(cotUrl()))); }
}

module.exports = { FIELDS, COT_URL, COT_CODE, loadCot, cotShape, cotAm13, cotUrl, cotCrossesReclass, COT_RECLASS, BTC_PER_CONTRACT };
