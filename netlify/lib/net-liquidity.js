// Fed net liquidity, the usual analyst gauge of how much Fed money is actually loose in the system:
//   Fed balance sheet (FRED WALCL, $ millions, Wednesday level)
//   − Treasury General Account (WTREGEN, $ millions, Wednesday level)
//   − overnight reverse repo (RRPONTSYD, $ billions, daily)
// Each WALCL Wednesday is paired with the TGA of that week (at most 6 days earlier) and the ON RRP of
// that day or the last day before it (at most 6 days). Before Sept 2013 FRED only lists days with an
// operation, so a week with none counts as 0 (the facility barely existed). Weeks without a TGA match are skipped.

const DAY = 86400000;
const dnum = (s) => Math.round(Date.parse(s + 'T00:00:00Z') / DAY);
const RRP_DAILY = '2013-09-23';   // ON RRP reported every business day from here on
const r1 = (v) => Math.round(v * 10) / 10;

// rows: [[YYYY-MM-DD, value]] oldest first → [{ date, value, walcl, tga, rrp }] in $ billions
function netLiqWeekly(walcl, tga, rrp) {
  const W = walcl.filter(([, v]) => isFinite(v) && v >= 3e5 && v <= 2e7);
  const T = tga.filter(([, v]) => isFinite(v) && v >= 0);
  const R = rrp.filter(([, v]) => isFinite(v) && v >= 0);
  const rFirst = R.length ? dnum(R[0][0]) : Infinity;
  const out = [];
  let t = -1, r = -1;
  for (const [d, w] of W) {
    const dn = dnum(d);
    while (t + 1 < T.length && dnum(T[t + 1][0]) <= dn) t++;
    while (r + 1 < R.length && dnum(R[r + 1][0]) <= dn) r++;
    if (t < 0 || dn - dnum(T[t][0]) > 6) continue;
    let rv;
    if (dn < rFirst) rv = 0;
    else if (r >= 0 && dn - dnum(R[r][0]) <= 6) rv = R[r][1];
    else if (d < RRP_DAILY) rv = 0;   // before Sept 2013 FRED only lists days with an operation
    else continue;
    const wb = w / 1000, tb = T[t][1] / 1000;
    out.push({ date: d, value: r1(wb - tb - rv), walcl: r1(wb), tga: r1(tb), rrp: r1(rv) });
  }
  return out;
}

// change vs `weeks` weeks earlier (by row; the series is weekly) → { abs ($bn), pct, from }
function changeOver(rows, weeks, at = rows.length - 1) {
  const a = rows[at], b = rows[at - weeks];
  if (!a || !b || !b.value) return null;
  return { abs: r1(a.value - b.value), pct: Math.round((a.value / b.value - 1) * 10000) / 100, from: b.date };
}

module.exports = { netLiqWeekly, changeOver };
