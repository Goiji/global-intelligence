// 📊 Volume Profile + POC ของ BTC (#vpPanel แท็บ Bitcoin ต่อจากการ์ด GEX)
// กราฟแท่งเทียนรายวัน/รายสัปดาห์ (TradingView Lightweight Charts) + แถบ volume ตามระดับราคาทางขวา
// คิดจากช่วงที่เห็นบนกราฟ (เลื่อน/ซูมแล้วคิดใหม่) แบบ "Visible Range Volume Profile" ของ TradingView
// ข้อมูล: Binance BTCUSDT spot (สำรองด้วย data-api.binance.vision แล้ว Deribit BTC-PERPETUAL) ดึงจากเบราว์เซอร์
// volume ของแถบ: กราฟวันใช้แท่ง 4 ชม. (ย้อนหลัง ~1,000 วัน ส่วนที่เก่ากว่าใช้แท่งวัน) · กราฟสัปดาห์ใช้แท่งวัน
// แต่ละแท่งเกลี่ย volume เท่า ๆ กันตลอด high–low ของแท่ง
// เส้น Anchored VWAP: ราคาเฉลี่ยถ่วงด้วยจำนวน BTC ที่ซื้อขาย นับตั้งแต่วันที่เลือก (ยอดสูงสุด / ต่ำสุดหลังยอด / ต้นปี / halving / คลิกเลือกเอง) คิดจากแท่งวัน
// ไม่มีโหวตในตาราง asset tilt (js/allocation.js) เพราะอยู่แท็บ Bitcoin
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const LIB = 'js/vendor/lightweight-charts-4.2.3.js';
  const DAY = 86400e3, H4 = 4 * 3600e3;
  const BINANCE_START = Date.UTC(2017, 7, 17); // แท่งแรกของ BTCUSDT spot
  const FINE_DAYS = 1000; // แท่ง 4 ชม. ย้อนหลังกี่วัน (6 หน้า × 1,000 แท่ง)
  const COL = { av: giC('#b388ff'), poc: giC('#f4c95d'), va: giC('#5aa7e0'), out: giC('#3a4356'), up: giC('#5ac492'), down: giC('#e46a72') };
  const TF = {
    D: { bar: DAY, show: 180, th: 'กราฟวัน', en: 'daily chart', srcTh: 'แท่ง 4 ชม.', srcEn: '4-hour candles' },
    W: { bar: 7 * DAY, show: 0, th: 'กราฟสัปดาห์', en: 'weekly chart', srcTh: 'แท่งวัน', srcEn: 'daily candles' }
  };

  const fmtPx = (v) => isNum(v) ? '$' + Math.round(v).toLocaleString('en-US') : '–';
  const fmtPct = (x) => isNum(x) ? (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x * 100).toFixed(1) + '%' : '–';
  function fmtUsd(v){
    if(!isNum(v)) return '–';
    const a = Math.abs(v);
    return a >= 1e12 ? '$' + (v / 1e12).toFixed(2) + ' tn' : a >= 1e9 ? '$' + (v / 1e9).toFixed(1) + ' bn' : '$' + (v / 1e6).toFixed(0) + ' m';
  }
  const fmtDate = (ms, withYear) => new Date(ms).toLocaleDateString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: withYear === false ? undefined : '2-digit', timeZone: 'UTC' });

  // ---------- data ----------
  // Binance kline → { t, o, h, l, c, vol (USD), buy (USD ที่ฝั่งซื้อเป็นคนกดซื้อ) }
  function parseBinance(rows){
    return (Array.isArray(rows) ? rows : []).map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], vol: +k[7], buy: +k[10], qty: +k[5] }))
      .filter((k) => isNum(k.t) && k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0 && k.h >= k.l && isNum(k.vol));
  }
  // Deribit chart data (column arrays; cost = USD volume) → รูปเดียวกัน (ไม่รู้ฝั่งซื้อ/ขาย)
  function parseDeribit(j){
    const r = (j && j.result) || {};
    return (r.ticks || []).map((t, i) => ({ t: +t, o: +r.open[i], h: +r.high[i], l: +r.low[i], c: +r.close[i], vol: +(r.cost && r.cost[i]) || 0, buy: null, qty: +(r.volume && r.volume[i]) || null }))
      .filter((k) => isNum(k.t) && k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0 && k.h >= k.l);
  }
  // รวมหลายชุด เรียงตามเวลา แท่งเวลาซ้ำใช้ตัวที่มาทีหลัง (ข้อมูลใหม่กว่า)
  function mergeCandles(){
    const m = new Map();
    Array.prototype.forEach.call(arguments, (arr) => (arr || []).forEach((k) => m.set(k.t, k)));
    return [...m.values()].sort((a, b) => a.t - b.t);
  }
  // แท่งวัน → แท่งสัปดาห์ (เริ่มวันจันทร์ 00:00 UTC เหมือน Binance/TradingView)
  function toWeekly(days){
    const out = [];
    let cur = null;
    days.forEach((k) => {
      const wd = (new Date(k.t).getUTCDay() + 6) % 7, wk = k.t - wd * DAY;
      if(!cur || cur.t !== wk){
        cur = { t: wk, o: k.o, h: k.h, l: k.l, c: k.c, vol: 0, buy: isNum(k.buy) ? 0 : null };
        out.push(cur);
      }
      cur.h = Math.max(cur.h, k.h); cur.l = Math.min(cur.l, k.l); cur.c = k.c; cur.vol += k.vol;
      if(cur.buy != null) cur.buy = isNum(k.buy) ? cur.buy + k.buy : null;
    });
    return out;
  }

  function niceStep(raw){
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  }
  // candles → ช่องราคากว้างเท่ากัน · volume ของแต่ละแท่งเกลี่ยเท่า ๆ กันตลอด high–low
  // POC = ช่องที่ volume มากสุด · value area = ขยายจาก POC ไปฝั่งที่ volume มากกว่าจนครบ 70%
  function buildVolumeProfile(candles, target){
    const cs = (candles || []).filter((k) => k.h > 0 && k.l > 0 && k.h >= k.l && k.vol > 0);
    if(cs.length < 3) return null;
    let lo = Infinity, hi = -Infinity, tot = 0;
    cs.forEach((k) => { if(k.l < lo) lo = k.l; if(k.h > hi) hi = k.h; });
    const step = niceStep(Math.max(hi - lo, hi * 0.001) / (target || 70));
    const base = Math.floor(lo / step) * step, n = Math.max(1, Math.ceil((hi - base) / step) || 1);
    const bins = Array.from({ length: n }, (_, i) => ({ lo: base + i * step, hi: base + (i + 1) * step, vol: 0, buy: 0 }));
    let buyKnown = false;
    cs.forEach((k) => {
      const bShare = isNum(k.buy) && k.vol > 0 ? Math.max(0, Math.min(1, k.buy / k.vol)) : null;
      if(bShare != null) buyKnown = true;
      const i0 = Math.min(n - 1, Math.floor((k.l - base) / step)), i1 = Math.min(n - 1, Math.floor((k.h - base) / step));
      const span = k.h - k.l;
      for(let i = i0; i <= i1; i++){
        const part = span > 0 ? (Math.min(k.h, bins[i].hi) - Math.max(k.l, bins[i].lo)) / span : 1 / (i1 - i0 + 1);
        if(part <= 0) continue;
        const v = k.vol * part;
        bins[i].vol += v; if(bShare != null) bins[i].buy += v * bShare;
      }
      tot += k.vol;
    });
    let poc = 0; bins.forEach((b, i) => { if(b.vol > bins[poc].vol) poc = i; });
    let a = poc, b = poc, inside = bins[poc].vol;
    while(inside < tot * 0.7 && (a > 0 || b < n - 1)){
      const up = b < n - 1 ? bins[b + 1].vol : -1, dn = a > 0 ? bins[a - 1].vol : -1;
      if(up >= dn){ b++; inside += up; } else { a--; inside += dn; }
    }
    return { bins, step, poc: (bins[poc].lo + bins[poc].hi) / 2, pocIdx: poc, vaLo: a, vaHi: b, vah: bins[b].hi, val: bins[a].lo, total: tot, buyKnown, last: cs[cs.length - 1].c, from: cs[0].t, to: cs[cs.length - 1].t };
  }

  // แท่งที่ใช้คิด volume ของช่วง [t0, t1): กราฟสัปดาห์ = แท่งวัน · กราฟวัน = แท่ง 4 ชม. ส่วนที่ไม่มีใช้แท่งวัน
  function profileSource(tf, daily, fine, t0, t1){
    const inR = (k) => k.t >= t0 && k.t < t1;
    if(tf === 'W' || !fine || !fine.length) return daily.filter(inR);
    const f0 = fine[0].t;
    return daily.filter((k) => inR(k) && k.t + DAY <= f0).concat(fine.filter(inR));
  }

  // ---------- Anchored VWAP ----------
  const HALVING = Date.UTC(2024, 3, 20); // halving ล่าสุด (ครั้งถัดไปราวปี 2028)
  const AV = {
    off: { th: 'ปิด', en: 'Off' },
    ath: { th: 'ยอดสูงสุด (ATH)', en: 'All-time high' },
    low: { th: 'ต่ำสุดหลัง ATH', en: 'Low since ATH' },
    ytd: { th: 'ต้นปี', en: 'Start of year' },
    halv: { th: 'Halving 2024', en: '2024 halving' },
    pick: { th: '📍 เลือกวันเอง', en: '📍 Pick a day' }
  };
  // วันเริ่มนับของแต่ละปุ่ม (เวลา UTC ของแท่งวัน) · pick ใช้วันที่คลิกบนกราฟ
  function anchorTime(mode, days, picked){
    if(!days || !days.length) return null;
    if(mode === 'pick') return isNum(picked) ? picked : null;
    if(mode === 'ytd') return Date.UTC(new Date(days[days.length - 1].t).getUTCFullYear(), 0, 1);
    if(mode === 'halv') return HALVING;
    if(mode !== 'ath' && mode !== 'low') return null;
    let hi = 0;
    days.forEach((k, i) => { if(k.h > days[hi].h) hi = i; });
    if(mode === 'ath') return days[hi].t;
    let lo = hi;
    for(let i = hi; i < days.length; i++) if(days[i].l < days[lo].l) lo = i;
    return days[lo].t;
  }
  // แท่งวันตั้งแต่วันที่ anchor อยู่ → [{ t, v }] · v = Σ(ราคากลางแท่ง × BTC) / Σ BTC · ราคากลาง = (สูง+ต่ำ+ปิด)/3
  // ไม่รู้จำนวน BTC (ข้อมูลสำรองบางแท่ง) ใช้ volume ดอลลาร์ ÷ ราคากลางแทน
  function anchoredVwap(days, t0){
    const out = [];
    if(!isNum(t0)) return out;
    let pv = 0, q = 0;
    (days || []).forEach((k) => {
      if(k.t + DAY <= t0) return;
      const tp = (k.h + k.l + k.c) / 3;
      const qty = isNum(k.qty) && k.qty > 0 ? k.qty : (isNum(k.vol) && k.vol > 0 && tp > 0 ? k.vol / tp : 0);
      pv += tp * qty; q += qty;
      if(q > 0) out.push({ t: k.t, v: pv / q });
    });
    return out;
  }
  // เส้นรายวัน → จุดบนกราฟสัปดาห์ (ค่า ณ วันสุดท้ายของแต่ละสัปดาห์ · สัปดาห์เริ่มวันจันทร์)
  function vwapWeekly(pts){
    const m = new Map();
    pts.forEach((p) => { const wd = (new Date(p.t).getUTCDay() + 6) % 7; m.set(p.t - wd * DAY, p.v); });
    return [...m.entries()].map(([t, v]) => ({ t, v }));
  }
  function avMeaning(v, px){
    const d = fmtPct(px / v - 1);
    if(px >= v) return ['pos', tr('ราคาอยู่เหนือเส้น ' + d + ' · คนที่ซื้อตั้งแต่วันนั้น โดยเฉลี่ยยังกำไร · ถ้าราคาย่อลงมา เส้นนี้มักเป็นแนวรับ', 'Price is ' + d + ' above the line · people who bought since that day are, on average, in profit · on a dip the line often acts as support')];
    return ['neg', tr('ราคาอยู่ใต้เส้น ' + d + ' · คนที่ซื้อตั้งแต่วันนั้น โดยเฉลี่ยยังขาดทุน · ถ้าราคาขึ้นไปใกล้เส้น มักเจอแรงขายคืนทุน (แนวต้าน)', 'Price is ' + d + ' below the line · people who bought since that day are, on average, at a loss · near the line, sellers getting out at break-even often push back (resistance)')];
  }

  // ราคาเทียบกับ POC / โซนหนาแน่น เป็นภาษาง่าย ๆ
  function meaning(p, px){
    const toPoc = fmtPct(p.poc / px - 1);
    if(px > p.vah) return ['pos', '🟢 <b>' + tr('ราคาอยู่เหนือโซนที่ซื้อขายกันหนาแน่น', 'Price is above the busy trading zone') + '</b>: ' + tr('ตลาดยอมจ่ายแพงขึ้นกว่าที่คนส่วนใหญ่เคยซื้อ · ถ้ายืนเหนือ ' + fmtPx(p.vah) + ' ได้ ระดับนี้มักกลายเป็นแนวรับ · ถ้าหลุดกลับลงมา มักย้อนไปหา POC ' + fmtPx(p.poc) + ' (' + toPoc + ')', 'buyers are paying more than most people did in this window · if it holds above ' + fmtPx(p.vah) + ', that level often turns into support · if it slips back, it often heads to the POC at ' + fmtPx(p.poc) + ' (' + toPoc + ')')];
    if(px < p.val) return ['neg', '🔴 <b>' + tr('ราคาอยู่ใต้โซนที่ซื้อขายกันหนาแน่น', 'Price is below the busy trading zone') + '</b>: ' + tr('คนส่วนใหญ่ในช่วงนี้ซื้อแพงกว่าราคาตอนนี้ · ' + fmtPx(p.val) + ' มักกลายเป็นแนวต้าน · ถ้ากลับขึ้นไปยืนได้ มักวิ่งไปหา POC ' + fmtPx(p.poc) + ' (' + toPoc + ')', 'most people in this window bought higher than today · ' + fmtPx(p.val) + ' often becomes resistance · if price gets back above it, it often runs to the POC at ' + fmtPx(p.poc) + ' (' + toPoc + ')')];
    return ['mid', '🔵 <b>' + tr('ราคาอยู่ในโซนที่ซื้อขายกันหนาแน่น', 'Price is inside the busy trading zone') + '</b>: ' + tr('ตลาดค่อนข้างสมดุล มักแกว่งระหว่าง ' + fmtPx(p.val) + ' ถึง ' + fmtPx(p.vah) + ' · POC ' + fmtPx(p.poc) + ' (' + toPoc + ') มักดึงราคาเข้าหา · ถ้าหลุดขอบไหนแล้วยืนได้ มักวิ่งต่อไปทางนั้น', 'a fairly balanced market that tends to swing between ' + fmtPx(p.val) + ' and ' + fmtPx(p.vah) + ' · the POC at ' + fmtPx(p.poc) + ' (' + toPoc + ') tends to pull price back · a break that holds outside either edge tends to keep going')];
  }

  // ---------- fetching ----------
  async function getJson(url){
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 12000) : 0;
    try{
      const r = await fetch(url, ctl ? { signal: ctl.signal } : {});
      if(!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    }finally{ clearTimeout(t); }
  }
  const BINANCE_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
  // หน้า 1,000 แท่งของ Binance เริ่มที่ startTime ต่าง ๆ (ยิงพร้อมกัน)
  async function binancePages(host, interval, starts){
    const pages = await Promise.all(starts.map((s) => getJson(host + '/api/v3/klines?symbol=BTCUSDT&interval=' + interval + '&limit=1000&startTime=' + s).then(parseBinance)));
    return mergeCandles.apply(null, pages);
  }
  function dailyStarts(now){ const out = []; for(let s = BINANCE_START; s < now; s += 1000 * DAY) out.push(s); return out; }
  function fineStarts(now){ const out = [], s0 = Math.floor((now - FINE_DAYS * DAY) / H4) * H4; for(let s = s0; s < now; s += 1000 * H4) out.push(s); return out; }
  async function deribit(res, from, to){
    return parseDeribit(await getJson('https://www.deribit.com/api/v2/public/get_tradingview_chart_data?instrument_name=BTC-PERPETUAL&resolution=' + res + '&start_timestamp=' + from + '&end_timestamp=' + to));
  }
  // full = โหลดทั้งหมด · ไม่ full = แค่แท่งล่าสุดไว้อัปเดต
  async function loadData(full){
    const now = Date.now();
    for(const host of BINANCE_HOSTS){
      try{
        const daily = await binancePages(host, '1d', full ? dailyStarts(now) : [now - 5 * DAY]);
        if(daily.length < (full ? 300 : 1)) throw new Error('short');
        let fine = [];
        try{ fine = await binancePages(host, '4h', full ? fineStarts(now) : [now - 2 * DAY]); }catch(e){}
        return { daily, fine, src: 'Binance BTCUSDT spot', fineSrc: '4h', buy: true };
      }catch(e){}
    }
    // Deribit: ได้ทีละ ~5,000 แท่ง · แท่งวันตั้งแต่ 2018 · แท่ง 6 ชม. ย้อนหลัง 1,000 วัน
    const daily = await deribit('1D', full ? Date.UTC(2018, 0, 1) : now - 5 * DAY, now);
    if(daily.length < (full ? 300 : 1)) throw new Error('no candles');
    let fine = [];
    try{ fine = await deribit('360', full ? now - FINE_DAYS * DAY : now - 2 * DAY, now); }catch(e){}
    return { daily, fine, src: 'Deribit BTC-PERPETUAL', fineSrc: '6h', buy: false };
  }

  // ---------- chart ----------
  let av = 'low', avPicked = null, picking = false, avS = null, avNow = null;
  let tf = 'D', data = null, chart = null, candleS = null, volS = null, libP = null, prof = null, lines = [], prim = null, raf = 0, busy = false, started = false, loadedAt = 0, lastKey = '';
  try{ const v = localStorage.getItem('gi-vp-tf'); if(TF[v]) tf = v; }catch(e){}
  try{
    const a = localStorage.getItem('gi-vp-av') || '';
    if(/^d:\d+$/.test(a)){ av = 'pick'; avPicked = +a.slice(2); } else if(AV[a] && a !== 'pick') av = a;
  }catch(e){}

  function loadLib(){
    if(window.LightweightCharts) return Promise.resolve(window.LightweightCharts);
    if(libP) return libP;
    libP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = LIB; s.async = true;
      s.onload = () => (window.LightweightCharts ? res(window.LightweightCharts) : rej(new Error('no lib')));
      s.onerror = () => { libP = null; rej(new Error('lib failed')); };
      document.head.appendChild(s);
    });
    return libP;
  }
  const chartCandles = () => (!data ? [] : tf === 'W' ? data.weekly : data.daily);
  const toTime = (ms) => Math.floor(ms / 1000); // แท่งวัน/สัปดาห์ใช้เวลา UTC ตรง ๆ

  // แถบ volume ทางขวาของกราฟ วาดเป็น series primitive ให้ขยับตามแกนราคาเอง
  function makePrimitive(){
    const P = { _series: null, _req: null };
    const renderer = {
      draw(target){
        if(!prof || !P._series) return;
        target.useMediaCoordinateSpace((scope) => {
          const ctx = scope.context, W = scope.mediaSize.width;
          const maxV = Math.max.apply(null, prof.bins.map((b) => b.vol)) || 1;
          const wMax = Math.max(60, W * (W < 520 ? 0.34 : 0.28));
          prof.bins.forEach((b, i) => {
            const yTop = P._series.priceToCoordinate(b.hi), yBot = P._series.priceToCoordinate(b.lo);
            if(yTop == null || yBot == null) return;
            const h = Math.max(1, yBot - yTop - (yBot - yTop > 3 ? 1 : 0)), w = b.vol / maxV * wMax;
            const isPoc = i === prof.pocIdx, inVa = i >= prof.vaLo && i <= prof.vaHi;
            ctx.globalAlpha = isPoc ? 0.95 : inVa ? 0.5 : 0.55;
            ctx.fillStyle = isPoc ? COL.poc : inVa ? COL.va : COL.out;
            ctx.fillRect(W - w, yTop, w, h);
          });
          ctx.globalAlpha = 1;
        });
      }
    };
    const view = { renderer: () => renderer, zOrder: () => 'bottom' };
    P.attached = (p) => { P._series = p.series; P._req = p.requestUpdate; };
    P.detached = () => { P._series = null; };
    P.updateAllViews = () => {};
    P.paneViews = () => [view];
    P.update = () => { if(P._req) P._req(); };
    return P;
  }

  function setLines(){
    lines.forEach((l) => candleS.removePriceLine(l));
    lines = [];
    if(!prof) return;
    lines.push(candleS.createPriceLine({ price: prof.poc, color: COL.poc, lineWidth: 2, lineStyle: 0, axisLabelVisible: true, title: 'POC' }));
    lines.push(candleS.createPriceLine({ price: prof.vah, color: COL.va, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'VAH' }));
    lines.push(candleS.createPriceLine({ price: prof.val, color: COL.va, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'VAL' }));
  }

  function renderStats(){
    const cs = chartCandles();
    if(!prof || !cs.length) return;
    const px = cs[cs.length - 1].c, T = TF[tf];
    el('vpPx').textContent = fmtPx(px);
    el('vpPxSub').textContent = tr(T.th + ' · ช่วงที่เห็น ' + fmtDate(prof.from) + ' – ' + fmtDate(prof.to), T.en + ' · in view ' + fmtDate(prof.from) + ' – ' + fmtDate(prof.to));
    el('vpPoc').textContent = fmtPx(prof.poc); el('vpPocSub').textContent = fmtPct(prof.poc / px - 1) + tr(' จากราคา', ' from price');
    el('vpVah').textContent = fmtPx(prof.vah); el('vpVahSub').textContent = fmtPct(prof.vah / px - 1) + tr(' จากราคา', ' from price');
    el('vpVal').textContent = fmtPx(prof.val); el('vpValSub').textContent = fmtPct(prof.val / px - 1) + tr(' จากราคา', ' from price');
    const m = meaning(prof, px), me = el('vpMeaning');
    me.className = 'gex-meaning ' + m[0]; me.innerHTML = m[1];
    el('vpSrc').textContent = data.src + ' · ' + tr('แถบ volume คิดจาก', 'bars from') + ' ' + (tf === 'W' ? tr('แท่งวัน', 'daily candles') : (data.fineSrc === '4h' ? tr('แท่ง 4 ชม.', '4-hour candles') : tr('แท่ง 6 ชม.', '6-hour candles'))) + ' · ' + tr('ช่องละ ', 'row ') + fmtPx(prof.step) + ' · volume ' + fmtUsd(prof.total);
  }

  // คิด profile ใหม่จากช่วงที่เห็น (เรียกผ่าน requestAnimationFrame ไม่ให้คิดถี่เกินตอนลาก)
  function recompute(){
    raf = 0;
    if(!chart || !data) return;
    const cs = chartCandles(), lr = chart.timeScale().getVisibleLogicalRange();
    if(!cs.length) return;
    const i0 = Math.max(0, Math.ceil(lr ? lr.from : 0)), i1 = Math.min(cs.length - 1, Math.floor(lr ? lr.to : cs.length - 1));
    if(i1 < i0) return;
    const key = tf + i0 + ':' + i1 + ':' + cs[cs.length - 1].c + ':' + cs.length;
    if(key === lastKey) return;
    lastKey = key;
    const t0 = cs[i0].t, t1 = cs[i1].t + TF[tf].bar;
    const box = el('vpChart'), rows = Math.max(40, Math.min(110, Math.round(((box && box.clientHeight) || 420) / 5)));
    const p = buildVolumeProfile(profileSource(tf, data.daily, data.fine, t0, t1), rows);
    if(!p) return;
    p.from = t0; p.to = cs[i1].t;
    prof = p;
    setLines(); renderStats();
    if(prim) prim.update();
  }
  const schedule = () => { if(!raf) raf = (window.requestAnimationFrame || ((f) => setTimeout(f, 16)))(recompute); };

  function hoverHtml(param){
    if(!param || !param.time || !param.point || !candleS) return '';
    const k = param.seriesData && param.seriesData.get(candleS);
    const price = candleS.coordinateToPrice(param.point.y);
    let s = '';
    if(k) s += '<div class="t">' + esc(fmtDate(param.time * 1000)) + (tf === 'W' ? tr(' (สัปดาห์)', ' (week)') : '') + '</div>'
      + '<div>' + tr('เปิด ', 'O ') + fmtPx(k.open) + ' · ' + tr('สูง ', 'H ') + fmtPx(k.high) + '</div><div>' + tr('ต่ำ ', 'L ') + fmtPx(k.low) + ' · ' + tr('ปิด ', 'C ') + fmtPx(k.close) + '</div>';
    const a = avS && param.seriesData && param.seriesData.get(avS);
    if(a && isNum(a.value)) s += '<div><span style="color:' + COL.av + '">Anchored VWAP ' + fmtPx(a.value) + '</span></div>';
    if(prof && isNum(price)){
      const b = prof.bins.find((x) => price >= x.lo && price < x.hi);
      if(b && b.vol > 0){
        s += '<div class="vp-row"><b>' + fmtPx(b.lo) + ' – ' + fmtPx(b.hi) + '</b></div><div>Volume ' + fmtUsd(b.vol) + ' (' + (b.vol / prof.total * 100).toFixed(1) + tr('% ของช่วงที่เห็น', '% of view') + ')</div>';
        if(prof.buyKnown) s += '<div><span style="color:var(--green)">' + tr('ซื้อ ', 'Buy ') + Math.round(b.buy / b.vol * 100) + '%</span> · <span style="color:var(--red)">' + tr('ขาย ', 'Sell ') + Math.round(100 - b.buy / b.vol * 100) + '%</span></div>';
      }
    }
    return s;
  }

  function draw(LW){
    const box = el('vpChart'); if(!box || !data) return;
    if(!chart){
      chart = LW.createChart(box, {
        autoSize: true,
        layout: { background: { type: 'solid', color: giC('#080b12') }, textColor: giC('#8d95a6'), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
        grid: { vertLines: { color: giC('rgba(28,35,49,.55)') }, horzLines: { color: giC('rgba(28,35,49,.55)') } },
        rightPriceScale: { borderColor: giC('#1c2331'), scaleMargins: { top: 0.06, bottom: 0.2 } },
        timeScale: { borderColor: giC('#1c2331'), rightOffset: 4, timeVisible: false },
        crosshair: { mode: 0, vertLine: { color: giC('rgba(212,178,106,.55)'), labelBackgroundColor: giC('#3a3220') }, horzLine: { color: giC('rgba(212,178,106,.45)'), labelBackgroundColor: giC('#3a3220') } },
        localization: { locale: window.GI_LOCALE || 'th-TH', priceFormatter: (v) => (v < 0 ? '' : Math.round(v).toLocaleString('en-US')) },
        handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
        handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }
      });
      volS = chart.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
      chart.priceScale('vol').applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      candleS = chart.addCandlestickSeries({ upColor: COL.up, downColor: COL.down, borderVisible: false, wickUpColor: COL.up, wickDownColor: COL.down, priceLineColor: giC('#ece6d8'), priceLineStyle: 2 });
      avS = chart.addLineSeries({ color: COL.av, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: 'AVWAP', crosshairMarkerVisible: false });
      chart.subscribeClick((param) => {
        if(!picking || !param || !param.time) return;
        avPicked = param.time * 1000; picking = false;
        try{ localStorage.setItem('gi-vp-av', 'd:' + avPicked); }catch(e){}
        setAnchorPressed(); setVwap();
      });
      prim = makePrimitive();
      candleS.attachPrimitive(prim);
      chart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
      const hv = el('vpHover');
      chart.subscribeCrosshairMove((param) => {
        if(!hv) return;
        const h = hoverHtml(param);
        if(h){ hv.innerHTML = h; hv.hidden = false; } else hv.hidden = true;
      });
    }
    setSeries(true);
  }
  function setSeries(resetView){
    const cs = chartCandles();
    candleS.setData(cs.map((k) => ({ time: toTime(k.t), open: k.o, high: k.h, low: k.l, close: k.c })));
    volS.setData(cs.map((k) => ({ time: toTime(k.t), value: k.vol, color: k.c >= k.o ? giC('rgba(90,196,146,.35)') : giC('rgba(228,106,114,.35)') })));
    setVwap();
    lastKey = '';
    if(resetView){
      const n = TF[tf].show;
      if(n && cs.length > n) chart.timeScale().setVisibleLogicalRange({ from: cs.length - n, to: cs.length - 1 + 4 });
      else chart.timeScale().fitContent();
    }
    schedule();
  }

  // วาดเส้น Anchored VWAP ตามปุ่มที่เลือก + บรรทัดสรุปใต้ปุ่ม
  function setVwap(){
    const note = el('vpAvNote');
    if(!avS || !data) return;
    const t0 = av === 'off' ? null : anchorTime(av, data.daily, avPicked);
    const pts = anchoredVwap(data.daily, t0);
    const shown = tf === 'W' ? vwapWeekly(pts) : pts;
    avS.setData(shown.map((p) => ({ time: toTime(p.t), value: p.v })));
    avNow = pts.length ? pts[pts.length - 1].v : null;
    if(!note) return;
    if(picking){ note.className = 'vp-av-note'; note.textContent = tr('👆 คลิกหรือแตะแท่งเทียนบนกราฟ เพื่อเลือกวันเริ่มนับ', '👆 Click or tap a candle on the chart to pick the start day'); return; }
    if(av === 'off'){ note.className = 'vp-av-note'; note.textContent = tr('ปิดเส้นอยู่ · เลือกวันเริ่มนับด้านบนเพื่อแสดงเส้นสีม่วง', 'Line is off · pick a start above to show the purple line'); return; }
    if(!isNum(avNow)){ note.className = 'vp-av-note'; note.textContent = av === 'pick' ? tr('ยังไม่ได้เลือกวัน · กดปุ่ม "เลือกวันเอง" แล้วคลิกแท่งเทียน', 'No day picked yet · press "Pick a day" then click a candle') : '–'; return; }
    const px = data.daily[data.daily.length - 1].c, m = avMeaning(avNow, px);
    note.className = 'vp-av-note ' + m[0];
    note.innerHTML = (m[0] === 'pos' ? '🟢 ' : '🔴 ') + '<b>' + tr('เริ่มนับ ', 'From ') + esc(fmtDate(pts[0].t)) + '</b> (' + esc(tr(AV[av].th, AV[av].en).replace('📍 ', '').replace(' (ATH)', '')) + ') · Anchored VWAP <b>' + fmtPx(avNow) + '</b> · ' + esc(m[1]);
  }
  function setAnchorPressed(){
    const g = el('vpAnchors'); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-av') === av)));
  }

  async function load(){
    if(busy) return;
    busy = true; loadedAt = Date.now();
    try{
      if(!data){
        const d = await loadData(true);
        data = d; data.weekly = toWeekly(d.daily);
        loadLib().then(draw).catch(() => { el('vpMeaning').textContent = tr('โหลดตัววาดกราฟไม่สำเร็จ ลองรีเฟรชหน้า', 'Could not load the chart. Try reloading the page.'); });
      }else{
        const d = await loadData(false);
        data.daily = mergeCandles(data.daily, d.daily); data.fine = mergeCandles(data.fine, d.fine); data.weekly = toWeekly(data.daily);
        if(chart) setSeries(false);
      }
    }catch(e){
      if(!data) el('vpMeaning').textContent = tr('ดึงแท่งเทียนจาก Binance/Deribit ไม่สำเร็จ ลองใหม่ภายหลัง', 'Could not load candles from Binance or Deribit. Try again later.');
    }finally{ busy = false; }
  }

  function setPressed(){
    const g = el('vpRanges'); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-tf') === tf)));
  }
  function wire(){
    const g = el('vpRanges');
    if(g && g.addEventListener) g.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-tf]') : null; if(!b) return;
      const v = b.getAttribute('data-tf'); if(!TF[v]) return;
      tf = v; setPressed(); // กดปุ่มเดิมซ้ำ = กลับไปมุมมองเริ่มต้น
      try{ localStorage.setItem('gi-vp-tf', v); }catch(err){}
      if(chart && data) setSeries(true);
    });
    const ag = el('vpAnchors');
    if(ag && ag.addEventListener) ag.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-av]') : null; if(!b) return;
      const v = b.getAttribute('data-av'); if(!AV[v]) return;
      av = v; picking = v === 'pick';
      if(v !== 'pick'){ try{ localStorage.setItem('gi-vp-av', v); }catch(err){} }
      setAnchorPressed(); setVwap();
    });
    const box = el('vpChart'), hv = el('vpHover');
    if(box && box.addEventListener && hv) box.addEventListener('mouseleave', () => { hv.hidden = true; });
  }
  function start(){ if(started) return; started = true; load(); }
  function whenVisible(){
    const box = el('vpPanel'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(start, 2000); return; }
    const io = new IntersectionObserver((ents) => {
      if(ents.some((e) => e.isIntersecting)){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(box);
  }
  const due = () => started && data && document.body.classList.contains('theme-btc') && !document.hidden && Date.now() - loadedAt >= 290e3;

  wire(); setPressed(); setAnchorPressed();
  window.__vpTest = { parseBinance, parseDeribit, mergeCandles, toWeekly, buildVolumeProfile, profileSource, meaning, niceStep, dailyStarts, fineStarts, TF, anchorTime, anchoredVwap, vwapWeekly, avMeaning, AV };
  if(typeof fetch === 'function' && el('vpPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 60e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
