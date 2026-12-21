// 🧮 จำลองราคา Option BTC (#optSimPanel แท็บ Bitcoin ต่อจากการ์ด GEX)
// เลือก option ของ Deribit หนึ่งตัว แล้วตั้งว่า BTC ขยับเท่าไร (dS) ผ่านไปกี่วัน (dDays) IV เปลี่ยนกี่จุด (dVol)
// แยกกำไร/ขาดทุนเป็น Delta·dS + ½Gamma·dS² + Theta·dDays + Vega·dVol แล้วเทียบกับราคาที่คิดใหม่เต็ม ๆ ด้วย Black-76
// ส่วนล่าง = เช็ค vol crush: IV ของรุ่นนี้เทียบ DVOL เฉลี่ย 30 วัน + ข่าวใหญ่สหรัฐฯ ก่อนวันหมดอายุ
// ข้อมูล: Deribit public API ดึงจากเบราว์เซอร์โดยตรง (ส่ง CORS มา ใช้ได้จากเน็ตไทย) · ปฏิทินข่าวจาก /.netlify/functions/calendar
// ไม่มี Rho: option BTC คิดจากราคา forward (r = 0) ผลของดอกเบี้ยจึงแทบเป็นศูนย์
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const API = 'https://www.deribit.com/api/v2/public/';
  const DAY = 86400e3, YEAR = 365 * DAY;
  const MIN_LEFT = 3600e3;               // ไม่เอารุ่นที่จะหมดอายุภายใน 1 ชม.
  const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  const GRID_DS = [-10, -5, -2, 0, 2, 5, 10];   // % ที่ BTC ขยับ (คอลัมน์)
  const GRID_DV = [10, 5, 0, -5, -10, -20];     // จุด IV ที่เปลี่ยน (แถว)
  // ข่าวสหรัฐฯ ที่มักทำให้ IV ของ BTC พองก่อนประกาศแล้วร่วงหลังประกาศ
  const EVENTS = {
    fomc: { th: 'FOMC ประกาศดอกเบี้ย', en: 'FOMC rate decision', big: true },
    cpi: { th: 'เงินเฟ้อ CPI', en: 'CPI inflation', big: true },
    jobs: { th: 'ตัวเลขจ้างงาน (Non-farm)', en: 'Jobs report (non-farm)', big: true },
    pce: { th: 'เงินเฟ้อ PCE', en: 'PCE inflation' },
    ppi: { th: 'ราคาผู้ผลิต PPI', en: 'PPI' },
    gdp: { th: 'GDP', en: 'GDP' }
  };

  // ---------- คณิตศาสตร์ ----------
  // N(x) แบบ Abramowitz–Stegun 7.1.26 (คลาดไม่เกิน ~1e-7)
  function ncdf(x){
    const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
    const y = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x / 2);
    return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
  }
  const npdf = (x) => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);

  // Black-76 บนราคา forward (r = 0) ราคาเป็น USD ต่อ 1 BTC
  // greeks: delta ต่อ $1 ของ BTC, gamma ต่อ $1, vega ต่อ IV 1 จุด, theta ต่อ 1 วันปฏิทิน
  function b76(F, K, T, sig, isCall){
    if(!(F > 0) || !(K > 0)) return null;
    if(!(T > 0) || !(sig > 0)){
      const itm = isCall ? F > K : F < K;
      return { price: Math.max(0, isCall ? F - K : K - F), delta: itm ? (isCall ? 1 : -1) : 0, gamma: 0, vega: 0, theta: 0 };
    }
    const sq = sig * Math.sqrt(T);
    const d1 = (Math.log(F / K) + sig * sig * T / 2) / sq, d2 = d1 - sq;
    const nd1 = npdf(d1);
    const price = isCall ? F * ncdf(d1) - K * ncdf(d2) : K * ncdf(-d2) - F * ncdf(-d1);
    return {
      price: Math.max(0, price),
      delta: isCall ? ncdf(d1) : ncdf(d1) - 1,
      gamma: nd1 / (F * sq),
      vega: F * nd1 * Math.sqrt(T) / 100,
      theta: -F * nd1 * sig / (2 * Math.sqrt(T)) / 365
    };
  }

  // ---------- ข้อมูล Deribit ----------
  // 'BTC-26MAR27-82000-C' → { exp (ms, 08:00 UTC), strike, type }
  function parseName(name){
    const m = /^BTC-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:\.\d+)?)-([CP])$/.exec(String(name || ''));
    if(!m || MON[m[2]] == null) return null;
    return { exp: Date.UTC(2000 + Number(m[3]), MON[m[2]], Number(m[1]), 8), strike: Number(m[4]), type: m[5] };
  }

  // get_book_summary_by_currency → [{ exp, ms, strikes: [{ K, C: row, P: row }], F, atmIv }] เรียงตามวันหมดอายุ
  function parseBook(j, now){
    const rows = (j && j.result) || [];
    const byExp = new Map();
    rows.forEach((r) => {
      const p = parseName(r && r.instrument_name);
      if(!p || p.exp - now < MIN_LEFT) return;
      const F = Number(r.underlying_price), iv = Number(r.mark_iv) / 100, mark = Number(r.mark_price);
      if(!(F > 0) || !(iv > 0) || !(iv < 5)) return;
      const row = { name: r.instrument_name, F, iv, markUsd: isNum(mark) ? mark * F : null,
        bidUsd: r.bid_price > 0 ? r.bid_price * F : null, askUsd: r.ask_price > 0 ? r.ask_price * F : null,
        oi: Number(r.open_interest) || 0, index: Number(r.estimated_delivery_price) || null };
      let e = byExp.get(p.exp);
      if(!e){ e = { ms: p.exp, k: new Map() }; byExp.set(p.exp, e); }
      let s = e.k.get(p.strike);
      if(!s){ s = { K: p.strike }; e.k.set(p.strike, s); }
      s[p.type] = row;
    });
    return Array.from(byExp.values()).sort((a, b) => a.ms - b.ms).map((e) => {
      const strikes = Array.from(e.k.values()).sort((a, b) => a.K - b.K);
      const any = strikes.map((s) => s.C || s.P).filter(Boolean);
      const F = any.length ? any.reduce((a, r) => a + r.F, 0) / any.length : null;
      return { ms: e.ms, strikes, F, atmIv: atmIv(strikes, F) };
    }).filter((e) => e.F > 0 && e.strikes.length);
  }

  // IV ที่ราคา forward: เทียบเส้นตรงระหว่าง strike สองตัวที่คร่อม F (ใช้ค่าเฉลี่ย call/put ของแต่ละ strike)
  function atmIv(strikes, F){
    const pts = strikes.map((s) => {
      const v = [s.C, s.P].filter(Boolean).map((r) => r.iv);
      return v.length ? { K: s.K, iv: v.reduce((a, b) => a + b, 0) / v.length } : null;
    }).filter(Boolean);
    if(!pts.length || !(F > 0)) return null;
    let lo = null, hi = null;
    pts.forEach((p) => { if(p.K <= F && (!lo || p.K > lo.K)) lo = p; if(p.K >= F && (!hi || p.K < hi.K)) hi = p; });
    if(lo && hi) return hi.K === lo.K ? lo.iv : lo.iv + (hi.iv - lo.iv) * (F - lo.K) / (hi.K - lo.K);
    return (lo || hi).iv;
  }

  // DVOL รายวัน [[YYYY-MM-DD, close]] → { now, avg30 }
  function dvolStats(hist){
    const v = (hist || []).map((x) => Number(x && x[1])).filter((x) => x > 5 && x < 400);
    if(!v.length) return null;
    const last30 = v.slice(-30);
    return { now: v[v.length - 1], avg30: last30.reduce((a, b) => a + b, 0) / last30.length };
  }
  // แท่งรายวัน (ค่าปิด) → ความผันผวนจริง 30 วัน ต่อปี (%)
  function realizedVol(closes){
    const c = (closes || []).filter((x) => x > 0).slice(-31);
    if(c.length < 10) return null;
    const r = [];
    for(let i = 1; i < c.length; i++) r.push(Math.log(c[i] / c[i - 1]));
    const m = r.reduce((a, b) => a + b, 0) / r.length;
    const v = r.reduce((a, b) => a + (b - m) * (b - m), 0) / (r.length - 1);
    return Math.sqrt(v * 365) * 100;
  }

  // ---------- จำลอง ----------
  // pos = { F, K, T (ปี), iv (สัดส่วน), call, side (+1 ซื้อ / −1 ขาย), qty }
  // sc = { ds (%), days, dv (จุด IV) } → แยกส่วนตามสูตร + ราคาใหม่แบบเต็ม คูณจำนวนและฝั่งแล้ว
  function simulate(pos, sc){
    const g0 = b76(pos.F, pos.K, pos.T, pos.iv, pos.call);
    if(!g0) return null;
    const dS = pos.F * (sc.ds || 0) / 100, days = Math.max(0, sc.days || 0), dv = sc.dv || 0;
    const g1 = b76(pos.F + dS, pos.K, Math.max(0, pos.T - days / 365), Math.max(0.01, pos.iv + dv / 100), pos.call);
    const m = (pos.side || 1) * (pos.qty || 1);
    const parts = { delta: g0.delta * dS * m, gamma: 0.5 * g0.gamma * dS * dS * m, theta: g0.theta * days * m, vega: g0.vega * dv * m };
    const approx = parts.delta + parts.gamma + parts.theta + parts.vega;
    const exact = (g1.price - g0.price) * m;
    return { g0, g1, dS, parts, approx, exact, rest: exact - approx, cost: g0.price * (pos.qty || 1), pct: g0.price > 0 ? (g1.price - g0.price) / g0.price * (pos.side || 1) : null };
  }

  // ต้องขยับเท่าไร (%) ราคาใหม่ถึงจะกลับมาเท่าเดิม หลังผ่านไป days วันและ IV เป็น iv1 (ฝั่งซื้อ: call ขึ้น / put ลง)
  function breakevenMove(pos, days, iv1){
    const p0 = b76(pos.F, pos.K, pos.T, pos.iv, pos.call).price;
    const T1 = Math.max(0, pos.T - days / 365);
    const val = (x) => b76(pos.F * (1 + (pos.call ? x : -x)), pos.K, T1, iv1, pos.call).price - p0;
    if(val(0) >= 0) return 0;
    let lo = 0, hi = 0.6;
    if(val(hi) < 0) return null;
    for(let i = 0; i < 50; i++){ const mid = (lo + hi) / 2; if(val(mid) >= 0) hi = mid; else lo = mid; }
    return hi * 100;
  }

  // ข่าวใหญ่ระหว่างตอนนี้ถึงวันหมดอายุ (เรียงตามเวลา)
  function eventsBefore(events, now, exp){
    return (events || []).map((e) => {
      const at = Date.parse(e && (e.at || (e.date ? e.date + 'T13:30:00Z' : '')));
      return EVENTS[e && e.key] && isNum(at) ? { key: e.key, at, big: !!EVENTS[e.key].big, label: tr(EVENTS[e.key].th, EVENTS[e.key].en) } : null;
    }).filter((e) => e && e.at > now && e.at < exp).sort((a, b) => a.at - b.at);
  }

  // vol crush: ถ้า IV ของรุ่นนี้ลดลงไปเท่า DVOL ระดับปกติ (ค่าต่ำกว่าระหว่าง DVOL ตอนนี้กับเฉลี่ย 30 วัน)
  // หลังข่าวใหญ่ตัวถัดไปก่อนหมดอายุ ราคาจะหายไปเท่าไร · ทั้ง surface ลดตามสัดส่วนเดียวกัน (skew คงเดิม)
  function crush(pos, exp, dvol, evs, now){
    if(!dvol || !(exp.atmIv > 0)) return null;
    const target = Math.min(dvol.now, dvol.avg30) / 100;
    const scale = Math.min(1, target / exp.atmIv);
    const last = evs.find((e) => e.big) || evs[0] || null;   // ข่าวใหญ่ตัวถัดไป (ไม่มีข่าวใหญ่ใช้ข่าวแรก)
    const dte = (exp.ms - now) / DAY;
    let days = last ? (last.at - now) / DAY + 0.25 : 1;     // หลังข่าวออกราว 6 ชม.
    days = Math.max(0, Math.min(dte - 1 / 24, Math.round(days * 10) / 10));
    const iv1 = pos.iv * scale, dv = Math.round((iv1 - pos.iv) * 1000) / 10;
    const sim = simulate(pos, { ds: 0, days, dv });
    const simT = simulate(pos, { ds: 0, days, dv: 0 });   // แค่เวลาผ่านไป ไม่มี crush
    return {
      target: target * 100, atm: exp.atmIv * 100, scale, iv1: iv1 * 100, dv, days, last,
      sim, timeOnly: simT,
      crushOnly: sim && simT ? sim.exact - simT.exact : null,
      be: pos.side > 0 ? breakevenMove(pos, days, iv1) : null,
      sigma: pos.iv * Math.sqrt(Math.max(days, 1 / 24) / 365) * 100
    };
  }

  // ---------- แสดงผล ----------
  const fmtUsd = (v, sign) => {
    if(!isNum(v)) return '–';
    const a = Math.abs(v), s = v < 0 ? '−' : (sign && v > 0 ? '+' : '');
    return s + '$' + a.toLocaleString('en-US', { maximumFractionDigits: a < 10 ? 2 : a < 100 ? 1 : 0, minimumFractionDigits: a < 10 ? 2 : 0 });
  };
  const fmtPct = (v, d) => isNum(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d == null ? 1 : d) + '%' : '–';
  const fmtNum = (v, d) => isNum(v) ? (v < 0 ? '−' : '') + Math.abs(v).toFixed(d) : '–';
  const fmtDays = (d) => (d < 3 && d % 1 ? d.toFixed(1) : String(Math.round(d))) + tr(' วัน', d === 1 ? ' day' : ' days');
  const fmtDate = (ms, withTime) => new Date(ms).toLocaleString(window.GI_LOCALE || 'th-TH', Object.assign({ day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok' }, withTime ? { weekday: 'short', hour: '2-digit', minute: '2-digit' } : {}));
  const tone = (v) => v > 0 ? 'var(--green)' : v < 0 ? 'var(--red)' : 'var(--sub)';

  let book = null, dvol = null, rv30 = null, events = null, loadedAt = 0, busy = false, started = false, err = '';
  const st = { exp: null, K: null, type: 'C', side: 1, qty: 1, ds: 0, days: 0, dv: 0 };

  const curExp = () => book && (book.find((e) => e.ms === st.exp) || null);
  function curPos(now){
    const e = curExp(); if(!e) return null;
    const s = e.strikes.find((x) => x.K === st.K);
    const row = s && s[st.type]; if(!row) return null;
    return { e, row, F: row.F, K: s.K, T: (e.ms - now) / YEAR, iv: row.iv, call: st.type === 'C', side: st.side, qty: st.qty };
  }

  function pickDefault(now){
    const e = book.find((x) => x.ms - now >= 7 * DAY) || book[0];
    st.exp = e.ms; st.K = nearestK(e, e.F);
  }
  function nearestK(e, F){
    const ks = e.strikes.filter((s) => s[st.type]);
    let best = (ks[0] || e.strikes[0]).K;
    ks.forEach((s) => { if(Math.abs(s.K - F) < Math.abs(best - F)) best = s.K; });
    return best;
  }

  function fillSelects(now){
    const se = el('osimExp'), sk = el('osimStrike'); if(!se || !sk || !book) return;
    se.innerHTML = book.map((e) => '<option value="' + e.ms + '"' + (e.ms === st.exp ? ' selected' : '') + '>' +
      esc(fmtDate(e.ms) + ' · ' + fmtDays(Math.max(0, (e.ms - now) / DAY))) + '</option>').join('');
    const e = curExp(); if(!e) return;
    sk.innerHTML = e.strikes.filter((s) => s[st.type] && s.K >= e.F * 0.4 && s.K <= e.F * 2.2).map((s) => '<option value="' + s.K + '"' + (s.K === st.K ? ' selected' : '') + '>' +
      esc(s.K.toLocaleString('en-US') + (s.K === nearestK(e, e.F) ? ' · ATM' : '')) + '</option>').join('');
  }

  // ช่วงของแถบ "ผ่านไปกี่วัน" ตามวันที่เหลือของรุ่นที่เลือก
  function syncDaysSlider(now){
    const s = el('osimDays'), e = curExp(); if(!s || !e) return;
    const dte = Math.max(0, (e.ms - now) / DAY);
    const step = dte < 3 ? 0.1 : 1;
    const max = Math.max(step, Math.floor(dte / step) * step);
    s.step = String(step); s.max = String(Math.round(max * 10) / 10);
    if(st.days > max) st.days = Math.round(max * 10) / 10;
    s.value = String(st.days);
  }

  function setSeg(id, v){
    const g = el(id); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === String(v))));
  }

  function tile(k, v, sub){ return '<div class="gx"><span class="k">' + k + '</span><b>' + v + '</b><small>' + (sub || '') + '</small></div>'; }

  function renderNow(pos){
    const box = el('osimNow'); if(!box) return;
    if(!pos){ box.innerHTML = ''; return; }
    const g = b76(pos.F, pos.K, pos.T, pos.iv, pos.call);
    const r = pos.row, q = st.qty;
    const spread = r.bidUsd && r.askUsd ? 'bid ' + fmtUsd(r.bidUsd) + ' / ask ' + fmtUsd(r.askUsd) : tr('ไม่มี bid/ask ตอนนี้', 'no bid/ask right now');
    box.innerHTML =
      tile(tr('ราคา option (ต่อ 1 BTC)', 'Option price (per 1 BTC)'), fmtUsd(g.price), 'IV ' + (pos.iv * 100).toFixed(1) + '% · ' + spread) +
      tile(tr('ราคา forward ของรุ่นนี้', 'Forward for this expiry'), fmtUsd(pos.F), tr('เหลือ ', '') + fmtDays(pos.T * 365) + tr('', ' left') + ' · ' + (pos.call ? 'Call' : 'Put') + ' ' + pos.K.toLocaleString('en-US')) +
      tile('Delta · Gamma', fmtNum(g.delta * st.side, 3) + ' · ' + fmtNum(g.gamma * pos.F * 0.01 * st.side, 4),
        tr('BTC ขึ้น $100 → ', 'BTC +$100 → ') + fmtUsd(g.delta * 100 * q * st.side, true) + tr(' · gamma = delta เปลี่ยนต่อราคา 1%', ' · gamma = delta change per 1% move')) +
      tile('Theta · Vega', fmtUsd(g.theta * q * st.side, true) + tr('/วัน', '/day') + ' · ' + fmtUsd(g.vega * q * st.side, true),
        tr('เวลาผ่าน 1 วัน · IV ขึ้น 1 จุด (ทั้งหมด ', '1 day passing · IV +1 point (all ') + q + ' BTC)');
  }

  function renderResult(pos){
    const res = el('osimResult'), bars = el('osimBars'); if(!res || !bars) return;
    const sim = simulate(pos, st);
    if(!sim){ res.textContent = tr('คำนวณไม่ได้', 'Cannot compute'); bars.innerHTML = ''; return; }
    const sideTh = st.side > 0 ? 'ซื้อ' : 'ขาย', sideEn = st.side > 0 ? 'Buy' : 'Sell';
    res.className = 'gex-meaning ' + (sim.exact > 0 ? 'pos' : sim.exact < 0 ? 'neg' : 'mid');
    res.innerHTML = '<b>' + tr(sideTh, sideEn) + ' ' + st.qty + ' BTC: ' + (st.ds ? tr('ถ้า BTC ', 'if BTC moves ') + fmtPct(st.ds) + ' (' + fmtUsd(sim.dS, true) + ')' : tr('ถ้า BTC ไม่ขยับ', 'if BTC stays flat')) +
      tr(', ผ่านไป ', ', ') + fmtDays(st.days) + tr('', ' pass') + tr(' และ IV ', ' and IV ') + (st.dv > 0 ? '+' : st.dv < 0 ? '−' : '±') + Math.abs(st.dv) + tr(' จุด', ' pts') + '</b><br>' +
      tr('ราคา option ', 'Option price ') + fmtUsd(sim.g0.price) + ' → ' + fmtUsd(sim.g1.price) +
      ' · ' + tr('กำไร/ขาดทุน ', 'P&L ') + '<b style="color:' + tone(sim.exact) + '">' + fmtUsd(sim.exact, true) + '</b>' +
      (isNum(sim.pct) ? ' (' + fmtPct(sim.pct * 100) + tr(' ของค่า premium', ' of the premium') + ')' : '');
    const rows = [
      ['Delta·dS', sim.parts.delta], ['½·Gamma·dS²', sim.parts.gamma], ['Theta·dDays', sim.parts.theta], ['Vega·dVol', sim.parts.vega],
      [tr('ส่วนที่สูตรไม่จับ', 'Left over (higher order)'), sim.rest]
    ];
    const mx = Math.max(1e-9, ...rows.map((r) => Math.abs(r[1])), Math.abs(sim.exact));
    const bar = (v) => {
      const w = Math.abs(v) / mx * 50;
      return '<div class="tr"><div class="br" style="' + (v >= 0 ? 'left:50%' : 'right:50%') + ';width:' + w.toFixed(2) + '%;background:' + tone(v) + '"></div></div>';
    };
    bars.innerHTML = rows.map((r) => '<span class="nm">' + r[0] + '</span>' + bar(r[1]) + '<span class="v" style="color:' + tone(r[1]) + '">' + fmtUsd(r[1], true) + '</span>').join('') +
      '<span class="nm tot">' + tr('รวม (ราคาใหม่จริง)', 'Total (full reprice)') + '</span><div class="tot">' + bar(sim.exact) + '</div><span class="v tot" style="color:' + tone(sim.exact) + '">' + fmtUsd(sim.exact, true) + '</span>';
  }

  function renderGrid(pos){
    const t = el('osimGrid'); if(!t) return;
    const ttl = el('osimGridTitle');
    if(ttl) ttl.textContent = tr('กำไร/ขาดทุน ถ้า BTC และ IV ขยับ (ผ่านไป ', 'Profit or loss if BTC and IV move (after ') + fmtDays(st.days) + ')';
    const cells = GRID_DV.map((dv) => GRID_DS.map((ds) => simulate(pos, { ds, days: st.days, dv }).exact));
    const mx = Math.max(1e-9, ...cells.flat().map(Math.abs));
    const near = (arr, v) => arr.reduce((b, x) => Math.abs(x - v) < Math.abs(b - v) ? x : b, arr[0]);
    const cds = near(GRID_DS, st.ds), cdv = near(GRID_DV, st.dv);
    t.innerHTML = '<thead><tr><th>' + tr('IV \\ BTC', 'IV \\ BTC') + '</th>' + GRID_DS.map((d) => '<th>' + fmtPct(d, 0) + '</th>').join('') + '</tr></thead><tbody>' +
      GRID_DV.map((dv, i) => '<tr><th>' + (dv > 0 ? '+' : dv < 0 ? '−' : '±') + Math.abs(dv) + tr(' จุด', ' pts') + '</th>' + cells[i].map((v, j) => {
        const a = Math.round(Math.min(1, Math.abs(v) / mx) * 38 + (v ? 6 : 0));
        return '<td' + (GRID_DS[j] === cds && dv === cdv ? ' class="cur"' : '') + ' style="background:color-mix(in srgb, ' + tone(v) + ' ' + a + '%, transparent)">' + fmtUsd(v, true) + '</td>';
      }).join('') + '</tr>').join('') + '</tbody>';
  }

  let lastCrush = null;
  function renderCrush(pos, now){
    const box = el('osimCrush'), ul = el('osimEvents'); if(!box || !ul) return;
    const evs = eventsBefore(events, now, pos.e.ms);
    ul.innerHTML = evs.slice(0, 6).map((e) => '<li><span class="d">' + esc(fmtDate(e.at, true)) + '</span><span>' + (e.big ? '⚠️ ' : '') + esc(e.label) + '</span></li>').join('') +
      (evs.length > 6 ? '<li><span class="d">…</span><span>' + tr('และอีก ', 'and ') + (evs.length - 6) + tr(' รายการ', ' more') + '</span></li>' : '');
    const c = crush(pos, pos.e, dvol, evs, now);
    lastCrush = c;
    const ctx = [];
    if(isNum(pos.e.atmIv)) ctx.push(tr('IV ของรุ่นนี้ (ATM) ', 'This expiry\'s ATM IV ') + (pos.e.atmIv * 100).toFixed(1) + '%');
    if(dvol) ctx.push('DVOL ' + dvol.now.toFixed(1) + tr(' · เฉลี่ย 30 วัน ', ' · 30-day avg ') + dvol.avg30.toFixed(1));
    if(isNum(rv30)) ctx.push(tr('ราคาแกว่งจริง 30 วัน ', '30-day realised vol ') + rv30.toFixed(1) + '%');
    const evLine = evs.length ? tr('ก่อนหมดอายุมีข่าว ', 'News before expiry: ') + evs.length + tr(' รายการ', ' items') + (evs.some((e) => e.big) ? tr(' (มีข่าวใหญ่)', ' (incl. big ones)') : '')
      : tr('ไม่มีข่าวใหญ่สหรัฐฯ ก่อนวันหมดอายุ', 'No big US releases before expiry');
    if(!c){
      box.className = 'gex-meaning mid';
      box.innerHTML = ctx.join(' · ') + (ctx.length ? '<br>' : '') + evLine + '<br><span class="muted">' + tr('ยังไม่มีข้อมูล DVOL จึงประเมิน vol crush ไม่ได้', 'No DVOL data yet, so the vol-crush estimate is not available') + '</span>';
      return;
    }
    const lossPct = c.sim && isNum(c.sim.pct) ? c.sim.pct * 100 : null;
    const crushPct = c.sim && c.sim.cost > 0 && isNum(c.crushOnly) ? c.crushOnly / c.sim.cost * 100 : 0;
    const when = c.last ? tr('หลัง' + c.last.label + ' (' + fmtDate(c.last.at) + ')', 'after the ' + c.last.label + ' (' + fmtDate(c.last.at) + ')') : tr('ภายใน 1 วัน', 'within a day');
    let head, cls;
    if(c.scale >= 0.97){
      cls = 'pos';
      head = tr('🟢 IV ของรุ่นนี้ไม่ได้สูงกว่าระดับปกติ: ความเสี่ยง vol crush ต่ำ', '🟢 This expiry\'s IV is not above its usual level: low vol-crush risk');
    }else{
      const big = Math.abs(crushPct) >= 15, mid = Math.abs(crushPct) >= 5;
      cls = st.side > 0 ? (big ? 'neg' : mid ? 'mid' : 'pos') : 'pos';
      head = (big ? '🔴 ' : mid ? '🟡 ' : '🟢 ') + (st.side > 0
        ? tr('ถ้า IV ร่วงกลับระดับปกติ' + when + ' ราคา option จะหาย ' + fmtPct(Math.abs(crushPct)).replace('+', '') + ' จาก IV อย่างเดียว',
             'If IV falls back to normal ' + when + ', the option loses ' + fmtPct(Math.abs(crushPct)).replace('+', '') + ' from IV alone')
        : tr('ฝั่งขายได้ประโยชน์ถ้า IV ร่วงกลับระดับปกติ' + when + ': ราว ' + fmtPct(Math.abs(crushPct)).replace('+', '') + ' ของ premium',
             'Sellers gain if IV falls back to normal ' + when + ': about ' + fmtPct(Math.abs(crushPct)).replace('+', '') + ' of the premium'));
    }
    box.className = 'gex-meaning ' + cls;
    let detail = '';
    if(c.scale < 0.97){
      detail = '<br>' + tr('สมมติ IV ทั้งรุ่นลดตามสัดส่วนจน ATM เท่า ', 'Assumes the whole expiry\'s IV drops in proportion until ATM equals ') + c.target.toFixed(1) +
        tr(' (DVOL ที่ต่ำกว่าระหว่างตอนนี้กับเฉลี่ย 30 วัน): IV ตัวนี้ ', ' (the lower of DVOL now and its 30-day average): this option\'s IV ') + (pos.iv * 100).toFixed(1) + '% → ' + c.iv1.toFixed(1) + '%' +
        tr(' · รวมค่าเวลา ', ' · with time decay ') + fmtDays(c.days) + tr(' ถ้า BTC ไม่ขยับ: ', ', if BTC stays flat: ') + '<b style="color:' + tone(c.sim.exact) + '">' + fmtUsd(c.sim.exact, true) + '</b>' + (isNum(lossPct) ? ' (' + fmtPct(lossPct) + ')' : '');
      if(st.side > 0){
        detail += '<br>' + (isNum(c.be)
          ? tr('BTC ต้องวิ่ง' + (pos.call ? 'ขึ้น ' : 'ลง ') + c.be.toFixed(1) + '% ถึงจะเท่าทุน ขณะที่ IV ตอนนี้คาดว่าจะแกว่ง ±' + c.sigma.toFixed(1) + '% ในช่วงนั้น',
               'BTC must move ' + (pos.call ? 'up ' : 'down ') + c.be.toFixed(1) + '% to break even, while today\'s IV expects about ±' + c.sigma.toFixed(1) + '% over that time') +
            (c.be > c.sigma ? tr(' → ต้องวิ่งมากกว่าที่ตลาดคาด', ' → more than the market expects') : '')
          : tr('BTC ต้องวิ่งเกิน 60% ถึงจะเท่าทุน', 'BTC would need to move more than 60% to break even'));
      }
    }
    if(isNum(rv30) && isNum(pos.e.atmIv)){
      const ratio = pos.e.atmIv * 100 / rv30;
      if(ratio >= 1.25) detail += '<br>' + tr('IV แพงกว่าราคาที่แกว่งจริง ' + ratio.toFixed(1) + ' เท่า: ฝั่งซื้อจ่ายแพง', 'IV is ' + ratio.toFixed(1) + '× realised vol: buyers are paying up');
      else if(ratio <= 0.85) detail += '<br>' + tr('IV ถูกกว่าราคาที่แกว่งจริง: ฝั่งซื้อได้เปรียบเรื่องราคา', 'IV is below realised vol: buyers are getting a cheap price');
    }
    box.innerHTML = '<b>' + head + '</b>' + detail + '<br><span class="muted">' + ctx.join(' · ') + ' · ' + evLine + '</span>';
  }

  function renderOutputs(){
    const now = Date.now();
    ['osimDsV', 'osimDaysV', 'osimDvV'].forEach((id, i) => {
      const o = el(id); if(!o) return;
      o.textContent = i === 0 ? fmtPct(st.ds) : i === 1 ? fmtDays(st.days) : (st.dv > 0 ? '+' : st.dv < 0 ? '−' : '') + Math.abs(st.dv) + tr(' จุด', ' pts');
    });
    if(!book){
      const r = el('osimResult'); if(r){ r.className = 'gex-meaning'; r.textContent = err || tr('กำลังโหลด…', 'Loading…'); }
      return;
    }
    const pos = curPos(now); if(!pos) return;
    const ln = el('osimLink'); if(ln) ln.href = 'https://www.deribit.com/options/BTC/' + pos.row.name;
    renderNow(pos); renderResult(pos); renderGrid(pos); renderCrush(pos, now);
  }

  // ---------- โหลด ----------
  async function getJson(url, ms){
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const t = setTimeout(() => { if(ac) ac.abort(); }, ms || 10000);
    try{
      const r = await fetch(url, ac ? { signal: ac.signal } : undefined);
      if(!r || !r.ok) throw new Error('HTTP ' + (r && r.status));
      return await r.json();
    }finally{ clearTimeout(t); }
  }
  async function loadDvol(now){
    const pub = window.GI_SIG && window.GI_SIG.dvol;
    if(pub && pub.hist && pub.hist.length) return dvolStats(pub.hist);
    try{ const j = await getJson('/.netlify/functions/dvol', 8000); if(j && j.hist) return dvolStats(j.hist); }catch(e){}
    const j = await getJson(API + 'get_volatility_index_data?currency=BTC&resolution=1D&start_timestamp=' + (now - 40 * DAY) + '&end_timestamp=' + now, 10000);
    const rows = (j && j.result && j.result.data) || [];
    return dvolStats(rows.map((c) => [c[0], c[4]]));
  }
  async function loadRv(now){
    const j = await getJson(API + 'get_tradingview_chart_data?instrument_name=BTC-PERPETUAL&resolution=1D&start_timestamp=' + (now - 45 * DAY) + '&end_timestamp=' + now, 10000);
    const c = j && j.result && j.result.close;
    return Array.isArray(c) ? realizedVol(c.slice(0, -1).map(Number)) : null;   // ไม่เอาแท่งวันนี้ที่ยังไม่ปิด
  }
  async function loadEvents(){
    const j = await getJson('/.netlify/functions/calendar?v=2', 12000);
    return (j && j.events) || [];
  }

  async function load(){
    if(busy) return; busy = true;
    const now = Date.now();
    const [b, d, r, ev] = await Promise.all([
      getJson(API + 'get_book_summary_by_currency?currency=BTC&kind=option', 12000).then((j) => parseBook(j, now)).catch(() => null),
      loadDvol(now).catch(() => null), loadRv(now).catch(() => null), loadEvents().catch(() => null)
    ]);
    busy = false;
    if(d) dvol = d; if(isNum(r)) rv30 = r; if(ev) events = ev;
    if(b && b.length){
      book = b; loadedAt = Date.now(); err = '';
      const e = curExp();
      if(!e) pickDefault(now);
      else if(!e.strikes.some((s) => s.K === st.K)) st.K = nearestK(e, e.F);
      fillSelects(now); syncDaysSlider(now);
    }else if(!book){
      err = tr('ดึงข้อมูล option จาก Deribit ไม่สำเร็จ ลองใหม่อีกครั้งภายหลัง', 'Could not load options from Deribit. Try again later.');
    }
    renderOutputs();
  }

  // ---------- ปุ่มและแถบเลื่อน ----------
  function applyPreset(p){
    const now = Date.now(), pos = curPos(now); if(!pos) return;
    const dte = pos.T * 365;
    if(p === 'reset'){ st.ds = 0; st.days = 0; st.dv = 0; }
    else if(p === 'week'){ st.ds = 0; st.dv = 0; st.days = Math.min(7, Math.floor(dte * 10) / 10); }
    else if(p === 'up' || p === 'dn'){
      if(!(st.days > 0)) st.days = Math.min(7, Math.floor(dte * 10) / 10);
      const sig = pos.iv * Math.sqrt(st.days / 365) * 100;
      st.ds = Math.max(-30, Math.min(30, Math.round(sig * 2) / 2 * (p === 'up' ? 1 : -1)));
      st.dv = 0;
    }else if(p === 'crush'){
      const c = lastCrush || crush(pos, pos.e, dvol, eventsBefore(events, now, pos.e.ms), now);
      st.ds = 0; st.days = c ? c.days : Math.min(1, Math.floor(dte * 10) / 10);
      // IV สูงกว่าปกติ → ลดกลับระดับปกติ · ไม่สูง → ใช้ −5 จุด (ขนาดที่มักเห็นหลังข่าว) เป็นตัวอย่าง
      st.dv = c && c.scale < 0.97 ? Math.max(-40, Math.min(-1, Math.round(c.dv))) : -5;
    }
    const s = (id, v) => { const x = el(id); if(x) x.value = String(v); };
    s('osimDs', st.ds); s('osimDv', st.dv); syncDaysSlider(now);
    renderOutputs();
  }

  function wire(){
    const on = (id, ev, fn) => { const x = el(id); if(x && x.addEventListener) x.addEventListener(ev, fn); };
    const segClick = (id, fn) => on(id, 'click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-v]') : null; if(!b) return;
      fn(b.getAttribute('data-v')); setSeg(id, b.getAttribute('data-v')); renderOutputs();
    });
    segClick('osimSide', (v) => { st.side = Number(v) < 0 ? -1 : 1; });
    segClick('osimType', (v) => {
      st.type = v === 'P' ? 'P' : 'C';
      const e = curExp();
      if(e && !e.strikes.some((s) => s.K === st.K && s[st.type])) st.K = nearestK(e, st.K);
      fillSelects(Date.now());
    });
    on('osimExp', 'change', (e) => {
      const now = Date.now(), ms = Number(e.target.value), old = curExp();
      const x = book && book.find((b) => b.ms === ms); if(!x) return;
      // เปลี่ยนรุ่นแล้วรักษาระยะห่างจาก ATM ไว้ (moneyness เดิม)
      const m = old && st.K ? st.K / old.F : 1;
      st.exp = ms; st.K = nearestK(x, x.F * m);
      fillSelects(now); syncDaysSlider(now); renderOutputs();
    });
    on('osimStrike', 'change', (e) => { st.K = Number(e.target.value); renderOutputs(); });
    on('osimQty', 'input', (e) => { const q = parseFloat(e.target.value); if(q > 0 && q < 1e5){ st.qty = q; renderOutputs(); } });
    on('osimDs', 'input', (e) => { st.ds = Number(e.target.value) || 0; renderOutputs(); });
    on('osimDays', 'input', (e) => { st.days = Number(e.target.value) || 0; renderOutputs(); });
    on('osimDv', 'input', (e) => { st.dv = Number(e.target.value) || 0; renderOutputs(); });
    on('osimPresets', 'click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-p]') : null; if(!b) return;
      applyPreset(b.getAttribute('data-p'));
    });
  }

  // โหลดตอนการ์ดใกล้เข้าจอครั้งแรก แล้วรีเฟรชทุก 5 นาทีขณะเปิดแท็บ Bitcoin
  function start(){ if(started) return; started = true; load(); }
  function whenVisible(){
    const box = el('optSimPanel'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(start, 2000); return; }
    const io = new IntersectionObserver((ents) => {
      if(ents.some((e) => e.isIntersecting)){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(box);
  }
  const due = () => started && document.body.classList.contains('theme-btc') && !document.hidden && Date.now() - loadedAt >= 290e3;

  wire();
  window.__osimTest = { ncdf, b76, parseName, parseBook, atmIv, dvolStats, realizedVol, simulate, breakevenMove, eventsBefore, crush, st, setData: (b, d, r, ev) => { book = b; dvol = d; rv30 = r; events = ev; }, pickDefault, renderOutputs, applyPreset };
  if(typeof fetch === 'function' && el('optSimPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 60e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
