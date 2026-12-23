// Netlify Function: BTC options positioning from the whole listed market (Deribit, OKX, Bybit,
// Binance), for the ₿ tab.
//
//   GET /.netlify/functions/options-gex
//   → { at, spot, gex: { total, byStrike, zeroGamma, callWall, putWall, maxPain, outlook, xp, curve, flows, expiries },
//       candles: [[day ms, open, high, low, close], ...] (BTC-PERPETUAL daily, ~180 days, optional),
//       daily: [{ d, spot, zg, cw, pw, mp, tot, pcr }, ...] (one snapshot per UTC day, last 180 days;
//       ?daily=all also has xp: [{ e, mp, f, mv, oi }] per expiry, saved from 2026-12-23),
//       rr: { cm: { '7': {...}, '30': {...}, '90': {...} }, expiries: [...], hist: [[ts, rr30], ...], src },
//       sources: [{ ex, ok, n, oi, share, err? }], spotSrc, source }
//   POST { deribit: [book rows] }                  → the same, with Deribit's book from the page pooled in
//   POST { deribit: [book rows], only: 'deribit' } → Deribit alone (market: 'deribit'), not stored
//
// Every exchange is read from its free public API (no key) and turned into the same option rows
// (expiry, strike, type, open interest in BTC, mark IV, forward). The rows are pooled, so GEX by
// strike, zero gamma, walls, hedge flow and max pain cover all of them together. An exchange that
// fails is left out for that run and listed in `sources` with ok: false; only all failing is an error.
//   Deribit  get_book_summary_by_currency: OI, mark IV, forward (underlying_price), index
//   OKX      opt-summary (markVol, fwdPx) + open-interest (oiCcy = BTC)
//   Bybit    tickers category=option (markIv, openInterest, underlyingPrice); USDT-settled too
//   Binance  eapi mark (markIV, riskFreeInterest) + openInterest per expiry + index; F = S·e^(rT)
// Derive is left out: its book is tiny next to these and needs one call per expiry.
// Greeks come from Black-76 on each row's forward with its mark IV (r = 0 on the forward).
// The 25Δ risk reversal stays on one exchange's smile (Deribit, the biggest; the next one up if
// Deribit is down) so different exchanges' IV quirks are not mixed into one curve.
//
// GEX uses the standard convention (SqueezeMetrics / SpotGamma): customers mostly sell calls
// (covered calls, yield) and buy puts (protection), so dealers are LONG calls and SHORT puts.
// Call gamma counts +, put gamma counts −. It is a model of who holds what, not a ledger.
//   GEX($ per 1% move) = Σ sign × gamma × OI(BTC) × F² × 0.01
// Zero gamma = the spot where total GEX changes sign: above it dealers hedge against the move
// (sell rallies, buy dips, damping); below it they hedge with the move (amplifying).
// Hedge flow for a ±x% move = −(dealer delta after − dealer delta now), BTC and USD (+ = dealers buy).
//
// 25-delta risk reversal per expiry = IV(25Δ call) − IV(25Δ put), read off each expiry's smile;
// constant 7/30/90-day values are interpolated in time. Negative = puts cost more (downside cover
// in demand), positive = calls cost more. A small history (one point per ~3h, 30 days) is kept in
// the last-good store so the card can show the change.
//
// Max pain = the strike at which every option expiring together would pay holders the least
// (Σ call OI × max(0, K − k) + put OI × max(0, k − K)); given for the next sizeable expiry and for
// all expiries pooled. A daily snapshot of the levels (spot, zero gamma, walls, max pain, total GEX)
// is kept in its own store key so the levels can be backtested once enough days have built up;
// nobody offers a free history of these. ?daily=all returns every stored day. Rows up to 2026-11-29
// are Deribit only; from BASIS_SINCE they are the pooled market and carry `ex` (exchanges used).

const TIMEOUT_MS = 8000;
const TTL_S = 300;
const URL_BOOK = 'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option';
const YEAR_MS = 365 * 86400000;
const MIN_T_MS = 3600000;          // skip options expiring within the hour (gamma blows up, OI about to vanish)
const STRIKE_BAND = 0.35;          // byStrike: strikes within ±35% of spot
const CURVE = [-0.3, 0.3, 0.005];  // zero-gamma sweep: spot −30%…+30% in 0.5% steps
const FLOW_MOVES = [-0.10, -0.05, 0.05, 0.10];
const CM_DAYS = [7, 30, 90];
const HIST_EVERY_MS = 3 * 3600000;
const HIST_KEEP_MS = 30 * 86400000;
const URL_CANDLES = 'https://www.deribit.com/api/v2/public/get_tradingview_chart_data?instrument_name=BTC-PERPETUAL&resolution=1D';
const CANDLE_DAYS = 180;
const DAILY_KEEP = 1500, DAILY_SHOW = 180;
const MP_NEXT_MIN_OI = 1000;       // next expiry for max pain: the first with at least this many BTC of OI
const BASIS_SINCE = '2026-11-30'; // daily rows from this UTC day on are the pooled market
const EXCHANGES = ['deribit', 'okx', 'bybit', 'binance'];
const URL_OKX_SUM = 'https://www.okx.com/api/v5/public/opt-summary?uly=BTC-USD';
const URL_OKX_OI = 'https://www.okx.com/api/v5/public/open-interest?instType=OPTION&uly=BTC-USD';
const URL_BYBIT = 'https://api.bybit.com/v5/market/tickers?category=option&baseCoin=BTC';
const URL_BN_MARK = 'https://eapi.binance.com/eapi/v1/mark';
const URL_BN_INDEX = 'https://eapi.binance.com/eapi/v1/index?underlying=BTCUSDT';
const URL_BN_OI = 'https://eapi.binance.com/eapi/v1/openInterest?underlyingAsset=BTC&expiration=';
const MIN_ROWS = 10;               // a non-Deribit exchange with fewer usable rows than this is treated as failed
const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

let memCache = { data: null, expiresAt: 0, lastGood: null };
let histMem = null; // [[ts, rr30], ...] — loaded from the store once per instance
let dailyMem = null; // [{ d, ... }, ...] — loaded from the store once per instance

function ncdf(x) {
  // Abramowitz–Stegun 7.1.26 via erf, |error| < 1.5e-7
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}
const npdf = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);

// Black-76 on the forward: call delta, put delta, gamma (per 1 USD of forward)
function greeks(F, K, sigma, T) {
  if (!(F > 0 && K > 0 && sigma > 0 && T > 0)) return null;
  const sT = sigma * Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sT * sT) / sT;
  const nd = ncdf(d1);
  return { callDelta: nd, putDelta: nd - 1, gamma: npdf(d1) / (F * sT) };
}

// "BTC-26MAR27-85000-P" → { expiry: ms at 08:00 UTC, strike, type: 'C'|'P', code: '26MAR27' }
function parseInstrument(name) {
  const m = /^BTC-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])(?:-USDT|-USDC)?$/.exec(String(name || ''));
  if (!m || !(m[2] in MON)) return null;
  return { expiry: Date.UTC(2000 + Number(m[3]), MON[m[2]], Number(m[1]), 8), strike: Number(m[4]), type: m[5], code: m[1] + m[2] + m[3] };
}

const MON_NAMES = Object.keys(MON);
// one expiry code for every exchange, Deribit style: ms → '4DEC26'
function codeOf(ms) { const d = new Date(ms); return d.getUTCDate() + MON_NAMES[d.getUTCMonth()] + String(d.getUTCFullYear()).slice(2); }

// "BTC-USD-261225-100000-C" (OKX) / "BTC-261225-85000-C" (Binance) → same shape as parseInstrument
function parseYmd(name) {
  const m = /^BTC-(?:USD-)?(\d{2})(\d{2})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/.exec(String(name || ''));
  if (!m) return null;
  const expiry = Date.UTC(2000 + Number(m[1]), Number(m[2]) - 1, Number(m[3]), 8);
  if (!isFinite(expiry)) return null;
  return { expiry, strike: Number(m[4]), type: m[5], code: codeOf(expiry) };
}

// common row filter: not about to expire, sane forward and IV
function optRow(p, F, iv, oi, now, ex) {
  if (!p) return null;
  const T = (p.expiry - now) / YEAR_MS;
  if (!(T * YEAR_MS > MIN_T_MS) || !(F > 0) || !(iv > 0.05 && iv < 5)) return null;
  return { ...p, T, F, iv, oi: oi > 0 ? oi : 0, ex };
}
const asJson = (t) => (typeof t === 'string' ? JSON.parse(t) : t);

// OKX: summary (markVol, fwdPx) joined to open interest (oiCcy is in BTC)
function parseOkx(sumText, oiText, now) {
  const sum = asJson(sumText), oi = asJson(oiText);
  if (!sum || String(sum.code) !== '0' || !Array.isArray(sum.data)) throw new Error('okx: ' + ((sum && sum.msg) || 'bad summary'));
  const oiBy = new Map(((oi && oi.data) || []).map((r) => [r.instId, Number(r.oiCcy)]));
  const out = [];
  for (const r of sum.data) {
    const o = optRow(parseYmd(r.instId), Number(r.fwdPx), Number(r.markVol), oiBy.get(r.instId), now, 'okx');
    if (o) out.push(o);
  }
  if (out.length < MIN_ROWS) throw new Error('okx: too few options (' + out.length + ')');
  return { options: out };
}

// Bybit: one call; markIv is a fraction, openInterest in BTC, underlyingPrice is the expiry's forward
function parseBybit(text, now) {
  const j = asJson(text);
  if (!j || Number(j.retCode) !== 0) throw new Error('bybit: ' + ((j && j.retMsg) || 'bad reply'));
  const out = [];
  let spot = 0;
  for (const r of (j.result && j.result.list) || []) {
    const F = Number(r.underlyingPrice) || Number(r.indexPrice);
    if (Number(r.indexPrice) > 0) spot = Number(r.indexPrice);
    const o = optRow(parseInstrument(r.symbol), F, Number(r.markIv), Number(r.openInterest), now, 'bybit');
    if (o) out.push(o);
  }
  if (out.length < MIN_ROWS) throw new Error('bybit: too few options (' + out.length + ')');
  return { options: out, spot };
}

// Binance: mark (markIV, riskFreeInterest) + index; OI comes per expiry ({ '261225': [...] })
function binanceExpiries(markText) {
  const rows = asJson(markText);
  if (!Array.isArray(rows)) throw new Error('binance: bad mark reply');
  return [...new Set(rows.map((r) => /^BTC-(\d{6})-/.exec(r && r.symbol)).filter(Boolean).map((m) => m[1]))];
}
function parseBinance(markText, indexText, oiByExp, now) {
  const rows = asJson(markText), idx = Number((asJson(indexText) || {}).indexPrice);
  if (!Array.isArray(rows)) throw new Error('binance: bad mark reply');
  if (!(idx > 0)) throw new Error('binance: no index');
  const oiBy = new Map();
  for (const list of Object.values(oiByExp || {})) for (const r of (Array.isArray(list) ? list : [])) oiBy.set(r.symbol, Number(r.sumOpenInterest));
  const out = [];
  for (const r of rows) {
    const p = parseYmd(r && r.symbol);
    if (!p) continue;
    const rf = Number(r.riskFreeInterest), T = (p.expiry - now) / YEAR_MS;
    const F = idx * Math.exp((isFinite(rf) ? rf : 0) * Math.max(0, T));
    const o = optRow(p, F, Number(r.markIV), oiBy.get(r.symbol), now, 'binance');
    if (o) out.push(o);
  }
  if (out.length < MIN_ROWS) throw new Error('binance: too few options (' + out.length + ')');
  return { options: out, spot: idx };
}

// Deribit rows → usable options (OI > 0, sane IV, not about to expire)
function parseBook(text, now) {
  const j = typeof text === 'string' ? JSON.parse(text) : text;
  if (j && j.error) throw new Error('deribit: ' + (j.error.message || JSON.stringify(j.error)));
  const rows = (j && j.result) || [];
  const out = [];
  let spot = 0;
  for (const r of rows) {
    const p = parseInstrument(r && r.instrument_name);
    if (!p) continue;
    const T = (p.expiry - now) / YEAR_MS;
    const F = Number(r.underlying_price), iv = Number(r.mark_iv) / 100, oi = Number(r.open_interest);
    const idx = Number(r.estimated_delivery_price);
    if (idx > 0) spot = idx;
    if (!(T * YEAR_MS > MIN_T_MS) || !(F > 0) || !(iv > 0.05 && iv < 5)) continue;
    out.push({ ...p, T, F, iv, oi: oi > 0 ? oi : 0, ex: 'deribit' });
  }
  if (out.length < 20) throw new Error('too few options (' + out.length + ')');
  if (!(spot > 0)) spot = out.reduce((a, o) => (o.T < a.T ? o : a)).F;
  return { options: out, spot };
}

// Dealer net gamma ($ per 1% move) and dealer delta (BTC) with every forward scaled by f
function dealerAt(options, f) {
  let gex = 0, delta = 0;
  for (const o of options) {
    if (!o.oi) continue;
    const F = o.F * f, g = greeks(F, o.strike, o.iv, o.T);
    if (!g) continue;
    const sign = o.type === 'C' ? 1 : -1; // dealers long calls, short puts
    gex += sign * g.gamma * o.oi * F * F * 0.01;
    delta += sign * (o.type === 'C' ? g.callDelta : g.putDelta) * o.oi;
  }
  return { gex, delta };
}

// strike where the options in `opts` pay holders the least at expiry
function maxPainOf(opts) {
  const ks = [...new Set(opts.filter((o) => o.oi > 0).map((o) => o.strike))].sort((a, b) => a - b);
  if (!ks.length) return null;
  let best = null, bestPay = Infinity;
  for (const k of ks) {
    let pay = 0;
    for (const o of opts) { if (!o.oi) continue; pay += o.oi * (o.type === 'C' ? Math.max(0, k - o.strike) : Math.max(0, o.strike - k)); }
    if (pay < bestPay) { bestPay = pay; best = k; }
  }
  return best;
}

// max pain for the next expiry with real size and for every expiry together
function computeMaxPain(options) {
  const byCode = new Map();
  for (const o of options) { const e = byCode.get(o.code) || { code: o.code, expiry: o.expiry, opts: [], oi: 0 }; e.opts.push(o); e.oi += o.oi; byCode.set(o.code, e); }
  const exps = [...byCode.values()].sort((a, b) => a.expiry - b.expiry);
  const next = exps.find((e) => e.oi >= MP_NEXT_MIN_OI) || exps.reduce((a, e) => (!a || e.oi > a.oi ? e : a), null);
  return {
    all: maxPainOf(options),
    next: next ? { code: next.code, expiry: new Date(next.expiry).toISOString(), k: maxPainOf(next.opts), oi: Math.round(next.oi) } : null
  };
}

// ATM implied vol of one expiry: out-of-the-money IVs (puts below the forward, calls above) at the two
// strikes around the forward, interpolated in strike. Pooled rows carry an OI-weighted IV per contract.
function atmIvOf(opts, F) {
  let lo = null, hi = null;
  for (const o of opts) {
    if (!(o.iv > 0)) continue;
    if (o.type === 'P' && o.strike <= F && (!lo || o.strike > lo.strike)) lo = o;
    if (o.type === 'C' && o.strike >= F && (!hi || o.strike < hi.strike)) hi = o;
  }
  if (lo && hi) return hi.strike === lo.strike ? (lo.iv + hi.iv) / 2 : lo.iv + (hi.iv - lo.iv) * (F - lo.strike) / (hi.strike - lo.strike);
  return (lo || hi) ? (lo || hi).iv : null;
}

// Put/call ratio (open interest, every expiry) and, for a few key expiries, the price range the
// options are priced for: forward × e^(±ATM IV × √T), about a 68% chance (one standard deviation)
// of finishing inside if IV is right. Key expiries: the next one, the biggest of this month and the
// next two (crypto's monthly expiry is the last Friday), and the next quarterly if not already in.
const OUTLOOK_MIN_OI = 200;  // an expiry with less open interest than this (BTC) is skipped as too thin
function computeOutlook(options, now) {
  let callOi = 0, putOi = 0;
  const byCode = new Map();
  for (const o of options) {
    if (!o.oi) continue;
    if (o.type === 'C') callOi += o.oi; else putOi += o.oi;
    const e = byCode.get(o.code) || { code: o.code, expiry: o.expiry, T: o.T, opts: [], c: 0, p: 0, fw: 0 };
    e.opts.push(o); if (o.type === 'C') e.c += o.oi; else e.p += o.oi; e.fw += o.F * o.oi;
    byCode.set(o.code, e);
  }
  const exps = [...byCode.values()].filter((e) => e.c + e.p >= OUTLOOK_MIN_OI).sort((a, b) => a.expiry - b.expiry);
  const pick = new Map();
  const add = (e, tag) => { if (e && !pick.has(e.code)) pick.set(e.code, tag); };
  add(exps.find((e) => e.expiry - now >= 12 * 3600000), 'next');
  const monthKey = (ms) => { const d = new Date(ms); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  // ties go to the later expiry (the monthly one is the month's last Friday)
  const biggestIn = (key) => exps.filter((e) => monthKey(e.expiry) === key).reduce((a, e) => (!a || e.c + e.p >= a.c + a.p ? e : a), null);
  const m0 = monthKey(now);
  for (let m = 0; m < 3; m++) add(biggestIn(m0 + m), 'month');
  const qe = exps.find((e) => monthKey(e.expiry) >= m0 + 3 && monthKey(e.expiry) % 12 % 3 === 2);
  if (qe) add(biggestIn(monthKey(qe.expiry)), 'quarter');
  const ranges = [];
  for (const [code, tag] of pick) {
    const e = byCode.get(code), F = e.fw / (e.c + e.p), iv = atmIvOf(e.opts, F);
    if (!(iv > 0) || !(e.T > 0)) continue;
    const m = iv * Math.sqrt(e.T);
    ranges.push({ code, tag, expiry: new Date(e.expiry).toISOString(), days: Math.round((e.expiry - now) / 864e5 * 10) / 10,
      f: Math.round(F), iv: r2(iv * 100), move: r2(m * 100), lo: Math.round(F * Math.exp(-m)), hi: Math.round(F * Math.exp(m)),
      pcr: e.c > 0 ? r2(e.p / e.c) : null, oi: Math.round(e.c + e.p), mp: maxPainOf(e.opts) });
  }
  ranges.sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
  return { pcr: callOi > 0 ? r2(putOi / callOi) : null, callOi: Math.round(callOi), putOi: Math.round(putOi), ranges };
}

// Every expiry with real size: max pain, forward, the ±1σ move it is priced for (%) and its open interest.
// Saved in the daily row (xp) so a later backtest can check whether price moves toward max pain by expiry.
const XP_MIN_OI = 100, XP_MAX_DAYS = 400;
function expiryLevels(options, now) {
  const byCode = new Map();
  for (const o of options) {
    if (!o.oi) continue;
    const e = byCode.get(o.code) || { expiry: o.expiry, T: o.T, opts: [], oi: 0, fw: 0 };
    e.opts.push(o); e.oi += o.oi; e.fw += o.F * o.oi;
    byCode.set(o.code, e);
  }
  return [...byCode.values()].filter((e) => e.oi >= XP_MIN_OI && e.expiry > now && e.expiry - now <= XP_MAX_DAYS * 864e5)
    .sort((a, b) => a.expiry - b.expiry)
    .map((e) => {
      const F = e.fw / e.oi, iv = atmIvOf(e.opts, F);
      return { e: new Date(e.expiry).toISOString().slice(0, 10), mp: maxPainOf(e.opts), f: Math.round(F), mv: iv > 0 && e.T > 0 ? r2(iv * Math.sqrt(e.T) * 100) : null, oi: Math.round(e.oi) };
    });
}

function computeGex(options, spot, now = Date.now()) {
  const byK = new Map();
  for (const o of options) {
    if (!o.oi || Math.abs(o.strike / spot - 1) > STRIKE_BAND) continue;
    const g = greeks(o.F, o.strike, o.iv, o.T);
    if (!g) continue;
    const v = g.gamma * o.oi * o.F * o.F * 0.01;
    const row = byK.get(o.strike) || { k: o.strike, call: 0, put: 0, callOi: 0, putOi: 0 };
    if (o.type === 'C') { row.call += v; row.callOi += o.oi; } else { row.put -= v; row.putOi += o.oi; }
    byK.set(o.strike, row);
  }
  const byStrike = [...byK.values()].sort((a, b) => a.k - b.k).map((r) => ({ k: r.k, call: Math.round(r.call), put: Math.round(r.put), net: Math.round(r.call) + Math.round(r.put), callOi: Math.round(r.callOi * 10) / 10, putOi: Math.round(r.putOi * 10) / 10 }));

  const curve = [];
  for (let m = CURVE[0]; m <= CURVE[1] + 1e-9; m += CURVE[2]) {
    const mv = Math.round(m * 1000) / 1000;
    curve.push([Math.round(spot * (1 + mv)), Math.round(dealerAt(options, 1 + mv).gex)]);
  }
  // zero gamma: the sign change in the curve closest to spot, linearly interpolated
  let zeroGamma = null, best = Infinity;
  for (let i = 1; i < curve.length; i++) {
    const [p0, g0] = curve[i - 1], [p1, g1] = curve[i];
    if (g0 === 0 || (g0 < 0) === (g1 < 0)) continue;
    const z = p0 + (p1 - p0) * (g0 / (g0 - g1));
    if (Math.abs(z - spot) < best) { best = Math.abs(z - spot); zeroGamma = Math.round(z); }
  }

  const now0 = dealerAt(options, 1);
  const flows = FLOW_MOVES.map((mv) => {
    const d = dealerAt(options, 1 + mv).delta - now0.delta;
    const btc = -d; // the hedge moves against the dealer's delta change
    return { move: mv, price: Math.round(spot * (1 + mv)), btc: Math.round(btc), usd: Math.round(btc * spot * (1 + mv)) };
  });

  // walls (SpotGamma convention): the strike with the most call gamma and the one with the most put gamma,
  // wherever spot is. Limiting them to one side of spot made the put wall slide down with price after a
  // drop (spot 56.5k: shown 56k although 58k held far more put gamma), so a broken floor never showed.
  const cw = byStrike.reduce((a, r) => (!a || r.call > a.call ? r : a), null);
  const pw = byStrike.reduce((a, r) => (!a || r.put < a.put ? r : a), null);

  // how much of today's gamma each expiry carries (top 6)
  const byExp = new Map();
  for (const o of options) {
    if (!o.oi) continue;
    const g = greeks(o.F, o.strike, o.iv, o.T);
    if (!g) continue;
    const v = (o.type === 'C' ? 1 : -1) * g.gamma * o.oi * o.F * o.F * 0.01;
    const e = byExp.get(o.code) || { code: o.code, expiry: o.expiry, net: 0, abs: 0, oi: 0 };
    e.net += v; e.abs += Math.abs(v); e.oi += o.oi;
    byExp.set(o.code, e);
  }
  const absAll = [...byExp.values()].reduce((s, e) => s + e.abs, 0) || 1;
  const expiries = [...byExp.values()].sort((a, b) => b.abs - a.abs).slice(0, 6)
    .map((e) => ({ code: e.code, expiry: new Date(e.expiry).toISOString(), net: Math.round(e.net), share: Math.round(e.abs / absAll * 1000) / 10, oi: Math.round(e.oi) }));

  return {
    total: Math.round(now0.gex),
    dealerDelta: Math.round(now0.delta),
    zeroGamma,
    callWall: cw && cw.call > 0 ? cw.k : null,
    putWall: pw && pw.put < 0 ? pw.k : null,
    maxPain: computeMaxPain(options),
    outlook: computeOutlook(options, now),
    xp: expiryLevels(options, now),
    byStrike, curve, flows, expiries
  };
}

// IV at a target delta on one side of one expiry's smile (linear in delta between listed strikes)
function ivAtDelta(points, target) {
  const pts = points.filter((p) => isFinite(p.d)).sort((a, b) => a.d - b.d);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (target >= a.d && target <= b.d) return b.d === a.d ? a.iv : a.iv + (b.iv - a.iv) * (target - a.d) / (b.d - a.d);
  }
  return null;
}

function computeRr(options, now) {
  const groups = new Map();
  for (const o of options) {
    const g = greeks(o.F, o.strike, o.iv, o.T);
    if (!g) continue;
    const e = groups.get(o.code) || { code: o.code, expiry: o.expiry, T: o.T, F: o.F, calls: [], puts: [] };
    (o.type === 'C' ? e.calls : e.puts).push({ k: o.strike, d: o.type === 'C' ? g.callDelta : g.putDelta, iv: o.iv * 100 });
    groups.set(o.code, e);
  }
  const rows = [];
  for (const e of [...groups.values()].sort((a, b) => a.expiry - b.expiry)) {
    const days = (e.expiry - now) / 86400000;
    if (days < 1.5 || e.calls.length < 4 || e.puts.length < 4) continue;
    const c25 = ivAtDelta(e.calls, 0.25), p25 = ivAtDelta(e.puts, -0.25);
    const atm = ivAtDelta(e.calls, 0.5);
    if (c25 == null || p25 == null) continue;
    rows.push({ code: e.code, expiry: new Date(e.expiry).toISOString(), days: Math.round(days * 10) / 10, call25: r2(c25), put25: r2(p25), atm: atm == null ? null : r2(atm), rr: r2(c25 - p25) });
  }
  const cm = {};
  for (const d of CM_DAYS) {
    let lo = null, hi = null;
    for (const r of rows) { if (r.days <= d) lo = r; if (r.days >= d && !hi) hi = r; }
    const a = lo || hi, b = hi || lo;
    if (!a) continue;
    const w = a === b || b.days === a.days ? 0 : (d - a.days) / (b.days - a.days);
    const mix = (k) => (a[k] == null || b[k] == null ? null : r2(a[k] + (b[k] - a[k]) * w));
    cm[d] = { rr: mix('rr'), call25: mix('call25'), put25: mix('put25'), atm: mix('atm'), from: a === b ? [a.code] : [a.code, b.code] };
  }
  return { cm, expiries: rows };
}
function r2(x) { return Math.round(x * 100) / 100; }

// the same contract listed on several exchanges → one row: OI added, IV and forward OI-weighted.
// Keeps the zero-gamma sweep at roughly one exchange's cost (Cloudflare caps CPU time per request).
function poolRows(options) {
  const by = new Map();
  for (const o of options) {
    if (!o.oi) continue;
    const key = o.code + '|' + o.strike + '|' + o.type;
    const r = by.get(key);
    if (!r) { by.set(key, { ...o, ex: undefined, _w: o.oi, _iv: o.iv * o.oi, _F: o.F * o.oi }); continue; }
    r.oi += o.oi; r._w += o.oi; r._iv += o.iv * o.oi; r._F += o.F * o.oi;
  }
  return [...by.values()].map(({ _w, _iv, _F, ex, ...r }) => ({ ...r, iv: _iv / _w, F: _F / _w }));
}

// sets: [{ ex, options, spot? }] from the exchanges that answered (a Deribit book string also works).
// errors: { ex: message } for the ones that did not. Spot: Deribit's index, else the next one that has it.
function compute(sets, now, errors = {}) {
  if (typeof sets === 'string') sets = [{ ex: 'deribit', ...parseBook(sets, now) }];
  sets = sets.filter((s) => s && s.options && s.options.length);
  if (!sets.length) throw new Error('no exchange answered');
  const options = [].concat(...sets.map((s) => s.options));
  const bySpot = EXCHANGES.map((ex) => sets.find((s) => s.ex === ex && s.spot > 0)).find(Boolean);
  const spot = bySpot ? bySpot.spot : options.reduce((a, o) => (o.T < a.T ? o : a)).F;
  const oiAll = options.reduce((a, o) => a + o.oi, 0) || 1;
  const sources = EXCHANGES.map((ex) => {
    const s = sets.find((x) => x.ex === ex);
    if (!s) return { ex, ok: false, err: String(errors[ex] || 'no data').slice(0, 120) };
    const oi = s.options.reduce((a, o) => a + o.oi, 0);
    return { ex, ok: true, n: s.options.length, oi: Math.round(oi), share: Math.round(oi / oiAll * 1000) / 10 };
  });
  const rrSet = EXCHANGES.map((ex) => sets.find((s) => s.ex === ex)).find(Boolean);
  const rr = computeRr(rrSet.options, now);
  rr.src = rrSet.ex;
  return { at: new Date(now).toISOString(), spot: Math.round(spot), spotSrc: bySpot ? bySpot.ex : null, count: options.length, gex: computeGex(poolRows(options), spot, now), rr, sources };
}

// keep one rr30 point per HIST_EVERY_MS for HIST_KEEP_MS
function addHist(hist, now, rr30) {
  const h = (Array.isArray(hist) ? hist : []).filter((p) => Array.isArray(p) && now - p[0] <= HIST_KEEP_MS && isFinite(p[1]));
  if (rr30 == null || !isFinite(rr30)) return h;
  if (!h.length || now - h[h.length - 1][0] >= HIST_EVERY_MS) h.push([now, rr30]);
  return h;
}

// today's snapshot replaces any earlier one from the same UTC day
function addDaily(daily, data) {
  const g = data.gex, d = data.at.slice(0, 10);
  const row = { d, spot: data.spot, zg: g.zeroGamma, cw: g.callWall, pw: g.putWall, mp: g.maxPain && g.maxPain.all, mpN: g.maxPain && g.maxPain.next && g.maxPain.next.k, tot: g.total };
  if (g.outlook && g.outlook.pcr != null) row.pcr = g.outlook.pcr;
  if (Array.isArray(g.xp) && g.xp.length) row.xp = g.xp;
  if (Array.isArray(data.sources)) row.ex = data.sources.filter((x) => x.ok).map((x) => x.ex);
  const prev = (Array.isArray(daily) ? daily : []).find((r) => r && r.d === d);
  const hasDb = (r) => !r.ex || r.ex.includes('deribit');
  if (prev && hasDb(prev) && !hasDb(row)) return daily.slice(-DAILY_KEEP); // keep the fuller snapshot
  const out = (Array.isArray(daily) ? daily : []).filter((r) => r && r.d && r.d !== d);
  out.push(row);
  out.sort((a, b) => (a.d < b.d ? -1 : 1));
  return out.slice(-DAILY_KEEP);
}

function parseCandles(text) {
  const r = (JSON.parse(text) || {}).result || {};
  const t = r.ticks || [], o = r.open || [], h = r.high || [], l = r.low || [], c = r.close || [];
  const out = [];
  for (let i = 0; i < t.length; i++) if ([o[i], h[i], l[i], c[i]].every((v) => v > 0)) out.push([t[i], o[i], h[i], l[i], c[i]]);
  return out;
}

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(timer); }
}

const getJson = async (url) => JSON.parse(await fetchText(url));
const FETCHERS = {
  deribit: async (now) => parseBook(await fetchText(URL_BOOK), now),
  okx: async (now) => { const [a, b] = await Promise.all([getJson(URL_OKX_SUM), getJson(URL_OKX_OI)]); return parseOkx(a, b, now); },
  bybit: async (now) => parseBybit(await getJson(URL_BYBIT), now),
  binance: async (now) => {
    const [mark, index] = await Promise.all([getJson(URL_BN_MARK), getJson(URL_BN_INDEX)]);
    const exps = binanceExpiries(mark);
    const lists = await Promise.all(exps.map((e) => getJson(URL_BN_OI + e).catch(() => [])));
    const oiByExp = Object.fromEntries(exps.map((e, i) => [e, lists[i]]));
    if (!lists.some((l) => Array.isArray(l) && l.length)) throw new Error('binance: no open interest');
    return parseBinance(mark, index, oiByExp, now);
  }
};

const { kvGetGood, kvPutGood } = require('../lib/last-good.js');
const KV_KEY = 'options-gex:lastGood';
const KV_DAILY = 'options-gex:daily';

// Deribit answers HTTP 403 to Cloudflare's servers since 2026-12-04 but still serves browsers
// (with CORS). So when a GET came back without Deribit, the page fetches Deribit's book itself and
// POSTs the rows here ({ deribit: [{ instrument_name, underlying_price, mark_iv, open_interest,
// estimated_delivery_price }, ...] }). The rows go through parseBook and must agree with the other
// exchanges' spot (±3%), then are pooled exactly like a server-side fetch.
const POST_MAX_BYTES = 1500000;
const POST_SPOT_TOL = 0.03;
let otherMem = null; // { at, sets, errors } — the non-Deribit exchanges from this isolate's last run

async function otherSets(now) {
  if (otherMem && now - otherMem.at < TTL_S * 1000) return otherMem;
  const exs = EXCHANGES.filter((ex) => ex !== 'deribit');
  const results = await Promise.allSettled(exs.map((ex) => FETCHERS[ex](now)));
  const sets = [], errors = {};
  results.forEach((r, i) => { if (r.status === 'fulfilled') sets.push({ ex: exs[i], ...r.value }); else errors[exs[i]] = (r.reason && r.reason.message) || String(r.reason); });
  otherMem = { at: now, sets, errors };
  return otherMem;
}

function postedBook(body, now) {
  if (typeof body !== 'string' || !body || body.length > POST_MAX_BYTES) throw new Error('bad body');
  const j = JSON.parse(body);
  if (!j || !Array.isArray(j.deribit)) throw new Error('bad body');
  return parseBook({ result: j.deribit }, now);
}

function isDeribitOnly(body) {
  try { return JSON.parse(body).only === 'deribit'; } catch (e) { return false; }
}

async function handlePost(event, now, headers) {
  const h = { ...headers, 'Cache-Control': 'no-store' };
  let book;
  try { book = postedBook(event.body, now); } catch (e) { return { statusCode: 400, headers: h, body: JSON.stringify({ error: e.message }) }; }
  if (isDeribitOnly(event.body)) {
    // the card's "Deribit only" view: Deribit's book alone, nothing stored or cached (its own request,
    // so the pooled run's CPU budget is not doubled)
    const data = { ...compute([{ ex: 'deribit', ...book }], now), market: 'deribit', source: 'deribit', deribitVia: 'browser' };
    return { statusCode: 200, headers: h, body: JSON.stringify(data) };
  }
  const other = await otherSets(now);
  // reference price: another exchange's index, else its nearest expiry's forward
  const refSet = other.sets.find((x) => x.spot > 0) || other.sets[0];
  const ref = refSet && (refSet.spot > 0 ? refSet.spot : refSet.options.reduce((a, o) => (o.T < a.T ? o : a)).F);
  if (!(ref > 0)) return { statusCode: 503, headers: h, body: JSON.stringify({ error: 'no other exchange to check against' }) };
  if (Math.abs(book.spot / ref - 1) > POST_SPOT_TOL) return { statusCode: 400, headers: h, body: JSON.stringify({ error: 'spot mismatch' }) };
  if (histMem == null) { const st = await kvGetGood(event, KV_KEY, 0); histMem = (st && st.rr && st.rr.hist) || []; }
  if (dailyMem == null) dailyMem = (await kvGetGood(event, KV_DAILY, 0)) || [];
  const sets = [{ ex: 'deribit', ...book }, ...other.sets];
  const data = { ...compute(sets, now, other.errors), basisSince: BASIS_SINCE, source: sets.map((x) => x.ex).join('+'), deribitVia: 'browser' };
  const prevCandles = (memCache.data && memCache.data.candles) || (memCache.lastGood && memCache.lastGood.candles);
  if (prevCandles) data.candles = prevCandles;
  const today = data.at.slice(0, 10), before = dailyMem.find((r) => r.d === today);
  const firstFull = !before || (before.ex && !before.ex.includes('deribit'));
  dailyMem = addDaily(dailyMem, data);
  data.daily = dailyMem.slice(-DAILY_SHOW).map(({ xp, ...r }) => r);
  await kvPutGood(event, KV_DAILY, dailyMem, { force: firstFull });
  const rr30 = data.rr.cm[30] && data.rr.cm[30].rr;
  histMem = addHist(histMem, now, rr30);
  data.rr.hist = histMem;
  memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
  await kvPutGood(event, KV_KEY, data);
  return { statusCode: 200, headers: h, body: JSON.stringify(data) };
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=${TTL_S}, s-maxage=${TTL_S}, stale-while-revalidate=900`
  };
  const now = Date.now();
  if (event && event.httpMethod === 'POST') {
    try { return await handlePost(event, now, headers); }
    catch (e) { return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) }; }
  }
  if (event && event.queryStringParameters && event.queryStringParameters.daily === 'all') {
    if (dailyMem == null) dailyMem = (await kvGetGood(event, KV_DAILY, 0)) || [];
    return { statusCode: 200, headers, body: JSON.stringify({ daily: dailyMem }) };
  }
  if (memCache.data && now < memCache.expiresAt) {
    return { statusCode: 200, headers, body: JSON.stringify({ ...memCache.data, cached: true }) };
  }
  let stored;
  if (histMem == null) { stored = await kvGetGood(event, KV_KEY, 0); histMem = (stored && stored.rr && stored.rr.hist) || []; }
  if (dailyMem == null) dailyMem = (await kvGetGood(event, KV_DAILY, 0)) || [];
  try {
    const candleUrl = URL_CANDLES + '&start_timestamp=' + (now - CANDLE_DAYS * 86400000) + '&end_timestamp=' + now;
    const [results, candleText] = await Promise.all([
      Promise.allSettled(EXCHANGES.map((ex) => FETCHERS[ex](now))),
      fetchText(candleUrl).catch(() => null)
    ]);
    const sets = [], errors = {};
    results.forEach((r, i) => { if (r.status === 'fulfilled') sets.push({ ex: EXCHANGES[i], ...r.value }); else errors[EXCHANGES[i]] = (r.reason && r.reason.message) || String(r.reason); });
    if (!sets.length) throw new Error(EXCHANGES.map((ex) => ex + ': ' + errors[ex]).join('; '));
    otherMem = { at: now, sets: sets.filter((x) => x.ex !== 'deribit'), errors: Object.fromEntries(Object.entries(errors).filter(([k]) => k !== 'deribit')) };
    const data = { ...compute(sets, now, errors), basisSince: BASIS_SINCE, source: sets.map((x) => x.ex).join('+') };
    if (candleText) { try { const c = parseCandles(candleText); if (c.length > 10) data.candles = c; } catch (e) { /* candles optional */ } }
    dailyMem = addDaily(dailyMem, data);
    data.daily = dailyMem.slice(-DAILY_SHOW).map(({ xp, ...r }) => r);
    await kvPutGood(event, KV_DAILY, dailyMem);
    const rr30 = data.rr.cm[30] && data.rr.cm[30].rr;
    histMem = addHist(histMem, now, rr30);
    data.rr.hist = histMem;
    memCache = { data, expiresAt: now + TTL_S * 1000, lastGood: data };
    await kvPutGood(event, KV_KEY, data);
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    const good = (memCache.lastGood && now - memCache.expiresAt < 21600000) ? memCache.lastGood
      : (stored !== undefined ? (stored && now - Date.parse(stored.at) < 21600000 ? stored : null) : await kvGetGood(event, KV_KEY, 21600000));
    if (good) return { statusCode: 200, headers: { ...headers, 'Cache-Control': 'public, max-age=60, s-maxage=60' }, body: JSON.stringify({ ...good, stale: true }) };
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { BASIS_SINCE, poolRows, codeOf, parseYmd, parseOkx, parseBybit, parseBinance, binanceExpiries, ncdf, greeks, parseInstrument, parseBook, dealerAt, computeGex, computeOutlook, expiryLevels, atmIvOf, maxPainOf, computeMaxPain, addDaily, parseCandles, ivAtDelta, computeRr, compute, addHist, postedBook, POST_SPOT_TOL, _clear: () => { memCache = { data: null, expiresAt: 0, lastGood: null }; histMem = null; dailyMem = null; otherMem = null; } };
