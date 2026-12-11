// Netlify Function: US Treasury coupon auction results (2/3/5/7/10/20/30-year notes and bonds) for the
// Overview's "Treasury auctions" card: how much demand each auction met, graded against the last six
// auctions of the same maturity.
//
//   GET /.netlify/functions/treasury-auctions
//   → { auctions: [{ date, term, years, desc, type, reopening, cusip, yield, median, btc, offering,
//                    dealerPct, directPct, indirectPct, avg: { btc, dealerPct, indirectPct, n },
//                    parts: { btc, dealer, indirect }, score, grade }],   newest first, last ~120 days
//       upcoming: [{ date, at, term, years, desc, type, reopening, offering }],
//       overall: { score, grade, n, from }, asOf, source }
//
// Source: TreasuryDirect's public auction API (no key):
//   www.treasurydirect.gov/TA_WS/securities/auctioned?format=json&type=Note|Bond&days=450
//   www.treasurydirect.gov/TA_WS/securities/upcoming?format=json
// Shares are of the competitive amount awarded (the usual way the press quotes them): primary dealers
// (banks that must bid and take what is left), direct bidders (US funds buying for themselves) and
// indirect bidders (foreign central banks and funds bidding through a dealer).
// Grade vs the previous 6 auctions of the same maturity (reopenings included):
//   bid-to-cover ≥ +0.10 → +1, ≤ −0.10 → −1 · dealer share ≤ −2 pts → +1, ≥ +2 pts → −1 ·
//   indirect share ≥ +3 pts → +1, ≤ −3 pts → −1.   score ≥ 2 strong · ≤ −2 weak · else normal.
// overall = mean score of the auctions in the last 30 days: ≥ +1 strong · ≤ −1 weak · else normal.
// The tail (auction yield vs the market yield just before 1 pm) is not shown: the pre-auction
// "when-issued" yield is not published for free.

const TTL_S = 3 * 3600;
const TIMEOUT_MS = 9000;
const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'treasury-auctions:lastGood';
// TreasuryDirect refuses Cloudflare's servers (HTTP 525 / time-outs), so when the direct request fails
// the function reads the copy a GitHub Action keeps (.github/workflows/treasury-auctions.yml,
// tools/fetch-auctions.js), refreshed every 20 min around 1 pm New York on weekdays and every 6 h otherwise.
const BASES = ['https://www.treasurydirect.gov/TA_WS/securities/'];
const GH_COPY = 'https://raw.githubusercontent.com/Goiji/global-intelligence/data-auctions/treasury-auctions.json';
let baseOk = 0;   // index of the host that answered last, tried first next time
const YEARS = [2, 3, 5, 7, 10, 20, 30];
const LOOKBACK = 6;
const KEEP_DAYS = 120;
const T = { btc: 0.10, dealer: 2, indirect: 3 };

let memCache = { data: null, expiresAt: 0, lastGood: null };

async function fetchJson(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

const num = (v) => { const n = parseFloat(v); return isFinite(n) ? n : null; };
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);
const r2 = (x) => Math.round(x * 100) / 100;
const r1 = (x) => Math.round(x * 10) / 10;

// maturity in whole years from what is being sold now ("9-Year 11-Month" reopening → 10), so a 2-year
// auction that reopens an old 5-year note is still compared with the other 2-year auctions
function yearsOf(x) {
  const m = String(x.securityTerm || '').match(/(\d+)-Year(?:\s+(\d+)-Month)?/);
  const y = m ? Math.round(+m[1] + (+m[2] || 0) / 12) : null;
  return y && YEARS.includes(y) ? y : null;
}

// one TreasuryDirect record → our shape (null when it is not a finished coupon auction we track)
function parse(x) {
  if (!x || !(x.type === 'Note' || x.type === 'Bond')) return null;
  const years = yearsOf(x);
  const term = years + '-Year';
  const date = day(x.auctionDate || x.competitiveAuctionCloseDate);
  const btc = num(x.bidToCoverRatio), y = num(x.highYield);
  if (!years || !date || btc == null || y == null) return null;
  const pd = num(x.primaryDealersCompetitiveParAwarded) || 0, dir = num(x.directBiddersCompetitiveParAwarded) || 0, ind = num(x.indirectBiddersCompetitiveParAwarded) || 0;
  const comp = pd + dir + ind;
  if (!(comp > 0)) return null;
  return {
    date, term, years, desc: String(x.securityTerm || term), type: x.type, reopening: x.reopening === 'Yes', cusip: x.cusip || '',
    yield: y, median: num(x.medianYield), btc, offering: num(x.offeringAmount),
    dealerPct: r1(pd / comp * 100), directPct: r1(dir / comp * 100), indirectPct: r1(ind / comp * 100)
  };
}

const sign = (d, t, good) => (d == null ? 0 : good * d >= t ? 1 : good * d <= -t ? -1 : 0);
const gradeOf = (s, cut) => (s >= cut ? 'strong' : s <= -cut ? 'weak' : 'normal');

// list of parsed auctions (any order) → newest first, each graded against its own maturity's history
function grade(list, now = Date.now()) {
  const seen = new Set();
  const all = list.filter(Boolean).filter((a) => { const k = a.cusip + '|' + a.date; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.date.localeCompare(a.date) || b.years - a.years);
  const cut = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
  const out = [];
  all.forEach((a, i) => {
    if (a.date < cut) return;
    const prev = all.slice(i + 1).filter((b) => b.years === a.years).slice(0, LOOKBACK);
    const mean = (k) => (prev.length ? prev.reduce((s, b) => s + b[k], 0) / prev.length : null);
    const avg = prev.length >= 3 ? { btc: r2(mean('btc')), dealerPct: r1(mean('dealerPct')), indirectPct: r1(mean('indirectPct')), n: prev.length } : null;
    const parts = avg ? {
      btc: sign(r2(a.btc - avg.btc), T.btc, 1),
      dealer: sign(r1(a.dealerPct - avg.dealerPct), T.dealer, -1),
      indirect: sign(r1(a.indirectPct - avg.indirectPct), T.indirect, 1)
    } : null;
    const score = parts ? parts.btc + parts.dealer + parts.indirect : null;
    out.push({ ...a, avg, parts, score, grade: score == null ? null : gradeOf(score, 2) });
  });
  return out;
}

function overall(auctions, now = Date.now()) {
  const from = new Date(now - 30 * 86400000).toISOString().slice(0, 10);
  const g = auctions.filter((a) => a.date >= from && a.score != null);
  if (!g.length) return null;
  const score = r2(g.reduce((s, a) => s + a.score, 0) / g.length);
  return { score, grade: gradeOf(score, 1), n: g.length, from };
}

// 1:00 pm New York on that date → ISO UTC
function nyOnePm(date) {
  const probe = new Date(date + 'T17:00:00Z');
  const h = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' }).format(probe);
  return new Date(Date.parse(date + 'T13:00:00Z') + (17 - h) * 3600e3).toISOString();
}

function parseUpcoming(rows, today = new Date().toISOString().slice(0, 10)) {
  return (Array.isArray(rows) ? rows : []).map((x) => {
    if (!x || !(x.type === 'Note' || x.type === 'Bond')) return null;
    const years = yearsOf(x);
    const term = years + '-Year';
    const date = day(x.auctionDate || x.competitiveAuctionCloseDate);
    if (!years || !date || date < today) return null;
    return { date, at: nyOnePm(date), term, years, desc: String(x.securityTerm || term), type: x.type, reopening: x.reopening === 'Yes', offering: num(x.offeringAmount) };
  }).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date) || a.years - b.years);
}

// GET a TreasuryDirect path, trying each host in turn
async function td(pathQuery) {
  let err;
  for (let k = 0; k < BASES.length; k++) {
    const i = (baseOk + k) % BASES.length;
    try { const j = await fetchJson(BASES[i] + pathQuery); baseOk = i; return j; }
    catch (e) { err = e; }
  }
  throw err;
}

function build(notes, bonds, up) {
  const auctions = grade([].concat(notes || [], bonds || []).map(parse));
  if (!auctions.length) throw new Error('treasury auctions: no results');
  return { auctions, upcoming: parseUpcoming(up), overall: overall(auctions), asOf: new Date().toISOString() };
}

// the GitHub copy: { fetchedAt, notes, bonds, upcoming }
async function ghCopy() {
  const j = await fetchJson(GH_COPY);
  if (!j || !Array.isArray(j.notes) || !j.notes.length) throw new Error('GitHub copy empty');
  return j;
}

// the GitHub copy first (Cloudflare's direct request hangs or fails); straight from TreasuryDirect
// when the copy is missing or more than 2 days old (e.g. on Netlify or the dev server, where it works)
async function load() {
  let c = null;
  try { c = await ghCopy(); } catch (e) { /* fall through to TreasuryDirect */ }
  const fresh = c && Date.now() - Date.parse(c.fetchedAt || 0) < 2 * 86400000;
  if (!fresh) {
    try {
      const notes = await td('auctioned?format=json&type=Note&days=450');
      const [bonds, up] = await Promise.all([
        td('auctioned?format=json&type=Bond&days=450').catch(() => []),
        td('upcoming?format=json').catch(() => [])
      ]);
      return { ...build(notes, bonds, up), source: 'TreasuryDirect' };
    } catch (e) { if (!c) throw e; }
  }
  return { ...build(c.notes, c.bonds, c.upcoming), fetchedAt: c.fetchedAt || null, source: 'TreasuryDirect (copy kept by GitHub Actions)' };
}

// upcoming list for the calendar: the GitHub copy, else direct
async function upcomingRows() {
  try { return (await ghCopy()).upcoming; }
  catch (e) { return await td('upcoming?format=json'); }
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=900, s-maxage=${TTL_S}, stale-while-revalidate=86400`
  };
  const now = Date.now();
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  try {
    const data = await load();
    memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
    await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = memCache.lastGood || (await kvGetGood(event, KV_KEY, 21 * 86400000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { td, upcomingRows, GH_COPY, BASES, parse, grade, overall, parseUpcoming, nyOnePm, T, YEARS, yearsOf, _clearCache: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; } };
