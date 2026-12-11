// 🛒 ใครกำลังซื้อ ใครกำลังขาย BTC — #flowPanel แท็บ Bitcoin ต่อจาก Long/Short Ratio
// 1) แรงซื้อสุทธิ (CVD): ยอดที่คนกดซื้อทันที − ยอดที่คนกดขายทันที สะสมไปเรื่อย ๆ แยกตลาดจริง (Binance spot)
//    กับตลาดกู้เงินเทรด (Binance USDT futures) · มาจากช่อง taker buy ของแท่งเทียน Binance
// 2) ส่วนต่างราคา Coinbase (Coinbase Premium): ราคา BTC-USD บน Coinbase เทียบ BTCUSDT บน Binance
// 3) ราคาเทียบราคาเฉลี่ยตามปริมาณซื้อขาย (VWAP) 1 / 7 / 30 วัน จากแท่ง 1 ชม. ของ Binance spot
// ดึงจากเบราว์เซอร์โดยตรง (ทั้งสองตลาดส่ง CORS มา) · ไม่มีโหวตในตาราง asset tilt: การ์ดนี้อยู่แท็บ BTC ไม่ใช่ Overview
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const LIB = 'js/vendor/lightweight-charts-4.2.3.js';
  const SPOT = 'https://api.binance.com/api/v3/klines?symbol=BTCUSDT';
  const PERP = 'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT';
  const CB = 'https://api.exchange.coinbase.com/products/BTC-USD/candles';
  const CBU = 'https://api.exchange.coinbase.com/products/USDT-USD/candles';
  // แท่งละ → interval ของ Binance + granularity ของ Coinbase (วินาที) · ดึง 300 แท่ง (Coinbase ให้สูงสุด 300)
  const PERIODS = { '15m': { bn: '15m', cb: 900 }, '1h': { bn: '1h', cb: 3600 }, '1d': { bn: '1d', cb: 86400 } };
  const N = 300;
  const PREM_TH = 0.0005; // ±0.05% = ส่วนต่างที่เริ่มมีความหมาย

  // แท่ง Binance → { t (ms), c (ปิด), q (มูลค่าซื้อขาย $), net (กดซื้อ − กดขาย $) }
  function parseBn(j){
    if(!Array.isArray(j)) return [];
    return j.map((k) => {
      const q = Number(k[7]), qb = Number(k[10]);
      return { t: Number(k[0]), c: Number(k[4]), h: Number(k[2]), l: Number(k[3]), q, net: 2 * qb - q };
    }).filter((x) => isNum(x.t) && x.c > 0 && isNum(x.q) && isNum(x.net));
  }
  // แท่ง Coinbase [time(วินาที), low, high, open, close, vol] ใหม่สุดก่อน → { t (ms), c } เรียงเก่า → ใหม่
  function parseCb(j){
    if(!Array.isArray(j)) return [];
    return j.map((k) => ({ t: Number(k[0]) * 1000, c: Number(k[4]) })).filter((x) => isNum(x.t) && x.c > 0).sort((a, b) => a.t - b.t);
  }
  // สะสมแรงซื้อสุทธิ → [{ t, v ($) }]
  function cvd(rows){
    let s = 0;
    return rows.map((x) => { s += x.net; return { t: x.t, v: s }; });
  }
  // ส่วนต่าง Coinbase (USD) เทียบ Binance (USDT) แท่งต่อแท่ง (เวลาเปิดแท่งตรงกัน) → [{ t, p (สัดส่วน) }]
  // แปลง USDT เป็นดอลลาร์ด้วยราคา USDT-USD ของ Coinbase ก่อน ไม่งั้นส่วนต่างติดลบตลอดเพราะ USDT ซื้อขายต่ำกว่า $1 นิดหน่อย
  function premium(cb, bn, usdt){
    const m = new Map(bn.map((x) => [x.t, x.c]));
    const u = new Map((usdt || []).map((x) => [x.t, x.c]));
    let lastU = 1;
    return cb.filter((x) => m.has(x.t)).map((x) => {
      if(u.has(x.t)) lastU = u.get(x.t);
      return { t: x.t, p: x.c / (m.get(x.t) * lastU) - 1 };
    });
  }
  // VWAP ของ n แท่งท้าย: Σ(ราคากลางแท่ง × มูลค่า) ÷ Σ มูลค่า (ใช้มูลค่า $ เป็นน้ำหนัก)
  function vwap(rows, n){
    const r = rows.slice(-n);
    let pv = 0, v = 0;
    r.forEach((x) => { const tp = (x.h + x.l + x.c) / 3; pv += tp * x.q; v += x.q; });
    return v > 0 ? pv / v : null;
  }
  const sumNet = (rows, n) => rows.slice(-n).reduce((s, x) => s + x.net, 0);

  // สรุปจาก 24 ชม. ล่าสุด (แท่ง 1 ชม.)
  function assess(S){
    if(!S || !isNum(S.priceCh) || !isNum(S.spot24)) return null;
    const up = S.priceCh >= 0, sp = S.spot24 > 0, pp = isNum(S.perp24) && S.perp24 > 0;
    let cls, head, why;
    if(up && sp){ cls = 'g'; head = tr('ราคาขึ้น เพราะมีคนซื้อของจริง', 'Price is up on real buying'); why = tr('ตลาดจริง (spot) มีคนกดซื้อมากกว่ากดขาย ใน 24 ชม.', 'spot buyers outpaced sellers over 24h'); }
    else if(up && pp){ cls = 'w'; head = tr('ราคาขึ้น แต่มาจากคนเทรดกู้เงินเป็นหลัก', 'Price is up, mostly from leveraged traders'); why = tr('ตลาดจริงยังขายมากกว่าซื้อ ถ้าไม่มีคนซื้อของจริงตามมา ราคามักย่อกลับ', 'spot is still net selling; without real buyers following, price often pulls back'); }
    else if(up){ cls = 'w'; head = tr('ราคาขึ้น แต่คนขายยังมากกว่า', 'Price is up, but sellers still lead'); why = tr('ทั้งตลาดจริงและ futures กดขายมากกว่ากดซื้อ ใน 24 ชม.', 'both spot and futures were net selling over 24h'); }
    else if(sp){ cls = 'g'; head = tr('ราคาลง แต่มีคนซื้อของจริงเข้ามารับ', 'Price is down, but real buyers are stepping in'); why = tr('ตลาดจริง (spot) กดซื้อมากกว่ากดขาย ใน 24 ชม.', 'spot buyers outpaced sellers over 24h'); }
    else { cls = 'r'; head = tr('ราคาลง พร้อมคนขายของจริง', 'Price is down with real selling'); why = tr('ตลาดจริง (spot) กดขายมากกว่ากดซื้อ ใน 24 ชม.', 'spot sellers outpaced buyers over 24h'); }
    let prem = '';
    if(isNum(S.prem24)){
      if(S.prem24 >= PREM_TH) prem = tr('Coinbase แพงกว่า = ฝั่งอเมริกากำลังซื้อ', 'Coinbase trades higher = US buyers are active');
      else if(S.prem24 <= -PREM_TH) prem = tr('Coinbase ถูกกว่า = ฝั่งอเมริกากำลังขาย', 'Coinbase trades lower = US sellers are active');
      else prem = tr('Coinbase ราคาพอ ๆ กับ Binance', 'Coinbase is in line with Binance');
    }
    return { cls, head, why, prem };
  }

  const fmtM = (x) => !isNum(x) ? '–' : (x > 0 ? '+' : x < 0 ? '−' : '') + '$' + (Math.abs(x) >= 1e9 ? (Math.abs(x) / 1e9).toFixed(2) + ' bn' : (Math.abs(x) / 1e6).toFixed(0) + 'M');
  const fmtP = (p, dp) => !isNum(p) ? '–' : (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p * 100).toFixed(dp == null ? 2 : dp) + '%';

  function tilesHtml(S){
    const tile = (c, k, v, d, cls) => '<div class="cs-chip fl-tile" style="--c:' + c + '"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span><span class="d' + (cls ? ' ' + cls : '') + '">' + esc(d) + '</span></div>';
    const side = (x) => !isNum(x) ? '' : x > 0 ? tr('กดซื้อมากกว่ากดขาย', 'more buying than selling') : tr('กดขายมากกว่ากดซื้อ', 'more selling than buying');
    const sc = (x) => !isNum(x) ? '' : x > 0 ? 'pos' : 'neg';
    const prem = S.prem24;
    const premD = !isNum(prem) ? '' : prem >= PREM_TH ? tr('แพงกว่า = ฝั่งอเมริกาซื้อ', 'higher = US buying') : prem <= -PREM_TH ? tr('ถูกกว่า = ฝั่งอเมริกาขาย', 'lower = US selling') : tr('พอ ๆ กัน', 'about the same');
    const vw = S.vw7 ? S.price / S.vw7 - 1 : null;
    const vwD = !isNum(vw) ? '' : vw < 0 ? tr('ถูกกว่าราคาเฉลี่ย 7 วัน', 'below the 7-day average') : tr('แพงกว่าราคาเฉลี่ย 7 วัน', 'above the 7-day average');
    const vwOther = [S.vw1 ? tr('1 วัน ', '1d ') + fmtP(S.price / S.vw1 - 1, 1) : '', S.vw30 ? tr('30 วัน ', '30d ') + fmtP(S.price / S.vw30 - 1, 1) : ''].filter(Boolean).join(' · ');
    return tile(giC('#5aa7e0'), tr('คนซื้อของจริง (spot) 24 ชม.', 'Spot buyers − sellers, 24h'), fmtM(S.spot24), side(S.spot24), sc(S.spot24))
      + tile(giC('#d4b26a'), tr('คนเทรดกู้เงิน (futures) 24 ชม.', 'Futures buyers − sellers, 24h'), fmtM(S.perp24), side(S.perp24), sc(S.perp24))
      + tile(giC('#c9c3b4'), tr('ราคา Coinbase เทียบ Binance', 'Coinbase vs Binance price'), fmtP(prem, 3), premD + tr(' (เฉลี่ย 24 ชม.)', ' (24h avg)'), isNum(prem) && Math.abs(prem) >= PREM_TH ? sc(prem) : '')
      + tile(giC('#9b8cff'), tr('ราคาเทียบราคาเฉลี่ยตามปริมาณ (VWAP)', 'Price vs volume-weighted average (VWAP)'), fmtP(vw, 1), vwD + (vwOther ? ' · ' + vwOther : ''), isNum(vw) ? (vw < 0 ? 'pos' : 'neg') : '');
  }

  // ---------- state ----------
  let period = '1h', started = false, busy = false, loadedAt = 0, libP = null, chart = null, pchart = null, series = {}, D = null, S = null;
  try{ const p = localStorage.getItem('gi-flow-period'); if(PERIODS[p]) period = p; }catch(e){}

  async function getJson(url){
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 9000) : 0;
    try{
      const r = await fetch(url, ctl ? { signal: ctl.signal } : {});
      if(!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    }finally{ clearTimeout(t); }
  }
  const safe = (p) => p.catch(() => null);

  async function load(){
    if(busy) return;
    busy = true; loadedAt = Date.now();
    const p = period, P = PERIODS[p];
    // ชุด 1 ชม. ใช้ทำตัวเลขสรุป (24 ชม. / VWAP 30 วัน) เสมอ · ชุดของช่วงที่เลือกใช้วาดกราฟ
    const [s1, f1, c1, u1, sP, fP, cP, uP] = await Promise.all([
      safe(getJson(SPOT + '&interval=1h&limit=720')), safe(getJson(PERP + '&interval=1h&limit=' + N)), safe(getJson(CB + '?granularity=3600')), safe(getJson(CBU + '?granularity=3600')),
      p === '1h' ? null : safe(getJson(SPOT + '&interval=' + P.bn + '&limit=' + N)),
      p === '1h' ? null : safe(getJson(PERP + '&interval=' + P.bn + '&limit=' + N)),
      p === '1h' ? null : safe(getJson(CB + '?granularity=' + P.cb)),
      p === '1h' ? null : safe(getJson(CBU + '?granularity=' + P.cb))
    ]);
    busy = false;
    if(p !== period) return load();
    const spot1 = parseBn(s1), perp1 = parseBn(f1), cb1 = parseCb(c1), us1 = parseCb(u1);
    if(!spot1.length && D) return; // ดึงไม่ได้รอบนี้: เก็บของเดิมไว้
    const pr1 = premium(cb1.slice(-24), spot1, us1);
    const last = spot1[spot1.length - 1], ago = spot1[spot1.length - 25];
    S = {
      price: last ? last.c : null,
      priceCh: last && ago ? last.c / ago.c - 1 : null,
      spot24: spot1.length >= 24 ? sumNet(spot1, 24) : null,
      perp24: perp1.length >= 24 ? sumNet(perp1, 24) : null,
      prem24: pr1.length ? pr1.reduce((s, x) => s + x.p, 0) / pr1.length : null,
      vw1: vwap(spot1, 24), vw7: vwap(spot1, 168), vw30: spot1.length >= 700 ? vwap(spot1, 720) : null
    };
    const spot = p === '1h' ? spot1.slice(-N) : parseBn(sP), perp = p === '1h' ? perp1 : parseBn(fP), cb = p === '1h' ? cb1 : parseCb(cP), us = p === '1h' ? us1 : parseCb(uP);
    // กราฟเริ่มที่จุดเดียวกันทุกเส้น: ตัดให้เหลือช่วงที่ spot กับ futures มีทั้งคู่
    const perpFull = perp;
    const t0 = Math.max(spot.length ? spot[0].t : 0, perpFull.length ? perpFull[0].t : 0);
    D = { spot: cvd(spot.filter((x) => x.t >= t0)), perp: cvd(perpFull.filter((x) => x.t >= t0)), price: spot.filter((x) => x.t >= t0).map((x) => ({ t: x.t, v: x.c })), prem: premium(cb, spot, us) };
    renderTop();
    loadLib().then(draw).catch(() => {});
  }

  function renderTop(){
    const v = el('flowVerdict'), A = assess(S);
    if(v){
      if(A){
        v.className = 'cs-verdict ' + A.cls;
        v.innerHTML = '<b>' + esc(A.head) + '</b><span>' + esc(A.why) + '</span>' + (A.prem ? '<small>' + esc(A.prem) + '</small>' : '');
      }else{
        v.className = 'cs-verdict';
        v.textContent = tr('ดึงข้อมูลจาก Binance ไม่ได้ ลองใหม่ภายหลัง', 'Could not load data from Binance. Try again later');
      }
    }
    const t = el('flowTiles'); if(t && S) t.innerHTML = tilesHtml(S);
    const at = el('flowAt');
    if(at){ at.textContent = S && S.price ? 'LIVE · ' + tr('อัปเดต ', 'updated ') + new Date().toLocaleTimeString(window.GI_LOCALE || 'th-TH', { hour: '2-digit', minute: '2-digit' }) : ''; at.classList.toggle('off', !(S && S.price)); }
  }

  const toTime = (ms) => Math.floor(ms / 1000) - new Date(ms).getTimezoneOffset() * 60;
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
  const baseOpts = () => ({
    autoSize: true,
    layout: { background: { type: 'solid', color: giC('#080b12') }, textColor: giC('#8d95a6'), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
    grid: { vertLines: { color: giC('rgba(28,35,49,.55)') }, horzLines: { color: giC('rgba(28,35,49,.55)') } },
    timeScale: { borderColor: giC('#1c2331'), rightOffset: 2, timeVisible: true, secondsVisible: false },
    crosshair: { mode: 0, vertLine: { color: giC('rgba(212,178,106,.55)'), labelBackgroundColor: giC('#3a3220') }, horzLine: { color: giC('rgba(212,178,106,.35)'), labelBackgroundColor: giC('#3a3220') } },
    handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }
  });
  function hoverHtml(param){
    if(!param || !param.time || !param.seriesData) return '';
    const g = (k) => { const p = series[k] && param.seriesData.get(series[k]); return p && isNum(p.value) ? p.value : null; };
    const pr = g('price'), sp = g('spot'), pe = g('perp');
    if(pr == null && sp == null) return '';
    const d = new Date(param.time * 1000).toLocaleString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    const row = (c, n, v) => v == null ? '' : '<div style="--c:' + c + '"><i></i><span>' + esc(n) + '</span> ' + v + '</div>';
    return '<div class="t">' + esc(d) + '</div>' + row(giC('#8d95a6'), tr('ราคา BTC', 'BTC price'), pr == null ? null : '$' + Math.round(pr).toLocaleString('en-US'))
      + row(giC('#5aa7e0'), tr('สะสม spot', 'Spot net'), sp == null ? null : fmtM(sp * 1e6)) + row(giC('#d4b26a'), tr('สะสม futures', 'Futures net'), pe == null ? null : fmtM(pe * 1e6));
  }
  function draw(LW){
    const box = el('flowChart'), pbox = el('flowPrem'); if(!box || !D) return;
    if(!chart){
      chart = LW.createChart(box, Object.assign(baseOpts(), {
        rightPriceScale: { borderColor: giC('#1c2331'), scaleMargins: { top: 0.08, bottom: 0.06 } },
        leftPriceScale: { visible: true, borderColor: giC('#1c2331'), scaleMargins: { top: 0.08, bottom: 0.06 } },
        localization: { locale: window.GI_LOCALE || 'th-TH' }
      }));
      const usdFmt = { type: 'custom', minMove: 1, formatter: (v) => '$' + Math.round(v).toLocaleString('en-US') };
      const mFmt = { type: 'custom', minMove: 0.1, formatter: (v) => fmtM(v * 1e6) };
      series.price = chart.addLineSeries({ priceScaleId: 'left', color: giC('rgba(201,195,180,.55)'), lineWidth: 1, priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 2, priceFormat: usdFmt });
      series.spot = chart.addLineSeries({ color: giC('#5aa7e0'), lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 3, priceFormat: mFmt });
      series.perp = chart.addLineSeries({ color: giC('#d4b26a'), lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerRadius: 3, priceFormat: mFmt });
      series.spot.createPriceLine({ price: 0, color: giC('rgba(141,149,166,.5)'), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
      const hv = el('flowHover');
      chart.subscribeCrosshairMove((param) => { if(!hv) return; const h = hoverHtml(param); if(h){ hv.innerHTML = h; hv.hidden = false; } else hv.hidden = true; });
      if(pbox){
        pchart = LW.createChart(pbox, Object.assign(baseOpts(), {
          rightPriceScale: { borderColor: giC('#1c2331'), scaleMargins: { top: 0.1, bottom: 0.1 } },
          localization: { locale: window.GI_LOCALE || 'th-TH' }
        }));
        series.prem = pchart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'custom', minMove: 0.001, formatter: (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(3) + '%' } });
        // เลื่อนสองกราฟไปด้วยกัน
        let sync = false;
        const link = (a, b) => a.timeScale().subscribeVisibleLogicalRangeChange((r) => { if(sync || !r) return; sync = true; b.timeScale().setVisibleLogicalRange(r); sync = false; });
        link(chart, pchart); link(pchart, chart);
      }
    }
    series.price.setData(D.price.map((x) => ({ time: toTime(x.t), value: x.v })));
    series.spot.setData(D.spot.map((x) => ({ time: toTime(x.t), value: x.v / 1e6 })));
    series.perp.setData(D.perp.map((x) => ({ time: toTime(x.t), value: x.v / 1e6 })));
    if(series.prem){
      // ให้แท่งตรงกับเวลาของกราฟบน: ช่วงที่ไม่มีข้อมูล Coinbase ใส่ช่องว่าง
      const pm = new Map(D.prem.map((x) => [x.t, x.p]));
      series.prem.setData(D.price.map((x) => pm.has(x.t)
        ? { time: toTime(x.t), value: pm.get(x.t) * 100, color: pm.get(x.t) >= 0 ? giC('rgba(76,194,120,.85)') : giC('rgba(232,92,92,.85)') }
        : { time: toTime(x.t) }));
    }
    chart.timeScale().fitContent();
    if(pchart) pchart.timeScale().fitContent();
  }

  function setPressed(){
    const g = el('flowPeriod'); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-p') === period)));
  }
  function wire(){
    const pg = el('flowPeriod');
    if(pg && pg.addEventListener) pg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-p]') : null; if(!b) return;
      const p = b.getAttribute('data-p'); if(!PERIODS[p] || p === period) return;
      period = p; setPressed();
      try{ localStorage.setItem('gi-flow-period', p); }catch(err){}
      load();
    });
  }
  function start(){ if(started) return; started = true; load(); }
  function whenVisible(){
    const box = el('flowPanel'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(start, 2000); return; }
    const io = new IntersectionObserver((ents) => { if(ents.some((e) => e.isIntersecting)){ io.disconnect(); start(); } }, { rootMargin: '600px 0px' });
    io.observe(box);
  }
  const due = () => started && document.body.classList.contains('theme-btc') && !document.hidden && Date.now() - loadedAt >= 120e3;

  wire(); setPressed();
  window.__flowTest = { parseBn, parseCb, cvd, premium, vwap, sumNet, assess, tilesHtml, PERIODS };
  if(typeof fetch === 'function' && el('flowPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 30e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
