// ⚖️ Long/Short Ratio ของ BTC (#lsrPanel แท็บ Bitcoin ต่อจากสัดส่วนล้างพอร์ต)
// ข้อมูล: Binance Futures public data (BTCUSDT perp) ดึงจากเบราว์เซอร์โดยตรง (fapi ส่ง CORS * มา
// แต่ตอบ 403 กับเซิร์ฟเวอร์ Cloudflare จึงทำเป็น function ไม่ได้) · Binance เก็บย้อนหลังแค่ 30 วัน
// ไม่มีโหวตในตาราง asset tilt (js/allocation.js) เพราะข้อมูล 30 วันยัง backtest ไม่ได้
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const LIB = 'js/vendor/lightweight-charts-4.2.3.js';
  const API = 'https://fapi.binance.com/futures/data/';

  const LINES = [
    { k: 'topPos', ep: 'topLongShortPositionRatio', name: tr('รายใหญ่ ตามขนาดเงิน', 'Top traders, by size'), c: giC('#d4b26a') },
    { k: 'topAcc', ep: 'topLongShortAccountRatio', name: tr('รายใหญ่ ตามจำนวนบัญชี', 'Top traders, by accounts'), c: giC('#5aa7e0') },
    { k: 'all', ep: 'globalLongShortAccountRatio', name: tr('ทุกบัญชี', 'All accounts'), c: giC('#c9c3b4'), dashed: true }
  ];
  // จำนวนแท่งต่อช่วง: ให้ได้ราว 30 วัน (1 ชม. ได้สูงสุด 500 แท่ง ≈ 21 วัน)
  const LIMIT = { '1h': 500, '4h': 180, '1d': 30 };
  const STEP_MS = { '1h': 3600e3, '4h': 4 * 3600e3, '1d': 86400e3 };

  // Binance rows → [{ t (ms), r, lp (long share 0–1) }] เรียงตามเวลา ทิ้งแถวเสีย
  function parseRows(j){
    if(!Array.isArray(j)) return [];
    return j.map((x) => ({ t: Number(x.timestamp), r: parseFloat(x.longShortRatio), lp: parseFloat(x.longAccount) }))
      .filter((x) => isNum(x.t) && isNum(x.r) && x.r > 0)
      .sort((a, b) => a.t - b.t);
  }

  // ค่าล่าสุดอยู่ตรงไหนของช่วง 30 วัน (0 = ต่ำสุด, 1 = สูงสุด) และเทียบกับ 24 ชม. ก่อน
  function stats(rows, step){
    if(!rows.length) return null;
    const last = rows[rows.length - 1];
    let lo = Infinity, hi = -Infinity;
    rows.forEach((x) => { if(x.r < lo) lo = x.r; if(x.r > hi) hi = x.r; });
    const below = rows.filter((x) => x.r < last.r).length;
    const pos = rows.length > 1 ? below / (rows.length - 1) : 0.5;
    const ago = rows.filter((x) => x.t <= last.t - 86400e3 + step / 2);
    const prev = ago.length ? ago[ago.length - 1] : null;
    return { last, lo, hi, pos, ch24: prev ? last.r - prev.r : null };
  }

  // ข้อความสรุปจาก "รายใหญ่ ตามขนาดเงิน" (ตรงกับภาพบน TradingView ที่คนดูกัน) + เทียบรายใหญ่กับทุกบัญชี
  function assess(S){
    const a = S.topPos, g = S.all, b = S.topAcc;
    const main = a || b || g;
    if(!main) return null;
    const p = Math.round(main.pos * 100);
    let cls, head, why;
    if(main.pos >= 0.8){
      cls = 'w'; head = tr('Long แน่นกว่าปกติ', 'Longs more crowded than usual');
      why = tr('สูงกว่า ' + p + '% ของช่วง 30 วัน · ถ้าราคาลง คนถือ Long อาจโดนบังคับขายต่อกัน', 'higher than ' + p + '% of the last 30 days · if price falls, longs may be forced to sell one after another');
    }else if(main.pos <= 0.2){
      cls = 'w'; head = tr('Short แน่นกว่าปกติ', 'Shorts more crowded than usual');
      why = tr('ต่ำกว่า ' + (100 - p) + '% ของช่วง 30 วัน · ถ้าราคาขึ้น คนถือ Short อาจต้องซื้อคืนพร้อมกัน', 'lower than ' + (100 - p) + '% of the last 30 days · if price rises, shorts may have to buy back together');
    }else{
      cls = 'g'; head = tr('อยู่ในช่วงปกติของเดือนนี้', 'Within this month\'s usual range');
      why = tr('ยังไม่เอียงสุดทางฝั่งไหน', 'not stretched to either side');
    }
    let vs = '';
    if(a && g){
      const lpA = a.last.lp, lpG = g.last.lp;
      if(isNum(lpA) && isNum(lpG)){
        if(lpG - lpA >= 0.05) vs = tr('รายย่อยมองขึ้นมากกว่ารายใหญ่', 'small traders are more bullish than the big ones');
        else if(lpA - lpG >= 0.05) vs = tr('รายใหญ่มองขึ้นมากกว่ารายย่อย', 'big traders are more bullish than small ones');
        else vs = tr('รายใหญ่กับรายย่อยเอียงพอ ๆ กัน', 'big and small traders lean about the same way');
      }
    }
    return { cls, head, why, vs };
  }

  const pct = (lp) => isNum(lp) ? Math.round(lp * 100) : null;
  function chipHtml(x, s, on){
    const v = s ? s.last.r.toFixed(2) : '–';
    const lp = s ? pct(s.last.lp) : null;
    const side = lp == null ? '' : 'Long ' + lp + '% · Short ' + (100 - lp) + '%';
    const ch = s && isNum(s.ch24) ? s.ch24 : null;
    const d = ch == null ? '' : (ch > 0 ? '+' : ch < 0 ? '−' : '±') + Math.abs(ch).toFixed(2) + tr(' ใน 24 ชม.', ' in 24h');
    return '<button type="button" class="cs-chip" data-k="' + x.k + '" aria-pressed="' + on + '" style="--c:' + x.c + '">'
      + '<span class="k">' + esc(x.name) + '</span><span class="v">' + v + '</span>'
      + '<span class="d">' + esc(side) + '</span>' + (d ? '<span class="d">' + esc(d) + '</span>' : '') + '</button>';
  }

  let period = '4h', D = {}, S = {}, chart = null, series = {}, libP = null, loadedAt = 0, busy = false, started = false;
  const hidden = {};
  try{ const p = localStorage.getItem('gi-lsr-period'); if(LIMIT[p]) period = p; }catch(e){}

  function renderTop(){
    const ch = el('lsrChips');
    if(ch) ch.innerHTML = LINES.map((x) => chipHtml(x, S[x.k], !hidden[x.k])).join('');
    const v = el('lsrVerdict');
    const A = assess(S);
    if(v){
      if(A){
        v.className = 'cs-verdict ' + A.cls;
        v.innerHTML = '<b>' + esc(A.head) + '</b><span>' + esc(tr('รายใหญ่ ตามขนาดเงิน: ', 'Top traders by size: ') + A.why) + '</span>' + (A.vs ? '<small>' + esc(A.vs) + '</small>' : '');
      }else{
        v.className = 'cs-verdict';
        v.textContent = tr('ดึงข้อมูลจาก Binance ไม่ได้ ลองใหม่ภายหลัง หรือกดดูบน Binance', 'Could not load data from Binance. Try later, or open it on Binance');
      }
    }
    const at = el('lsrAt');
    const lastT = Math.max.apply(null, LINES.map((x) => (S[x.k] ? S[x.k].last.t : 0)));
    if(at){
      at.textContent = lastT > 0 ? 'LIVE · ' + tr('ข้อมูลถึง ', 'data to ') + new Date(lastT).toLocaleString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
      at.classList.toggle('off', !(lastT > 0));
    }
  }

  // Lightweight Charts แสดงเวลาเป็น UTC → เลื่อนเป็นเวลาท้องถิ่นของผู้ชม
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
  function hoverHtml(param){
    if(!param || !param.time || !param.seriesData) return '';
    const rows = LINES.filter((x) => series[x.k] && !hidden[x.k]).map((x) => {
      const p = param.seriesData.get(series[x.k]);
      return p && isNum(p.value) ? '<div style="--c:' + x.c + '"><i></i><span>' + esc(x.name) + '</span> ' + p.value.toFixed(2) + '</div>' : '';
    }).join('');
    if(!rows) return '';
    const d = new Date(param.time * 1000).toLocaleString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
    return '<div class="t">' + esc(d) + '</div>' + rows;
  }
  function draw(LW){
    const box = el('lsrChart'); if(!box) return;
    if(!chart){
      chart = LW.createChart(box, {
        autoSize: true,
        layout: { background: { type: 'solid', color: giC('#080b12') }, textColor: giC('#8d95a6'), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
        grid: { vertLines: { color: giC('rgba(28,35,49,.55)') }, horzLines: { color: giC('rgba(28,35,49,.55)') } },
        rightPriceScale: { borderColor: giC('#1c2331'), scaleMargins: { top: 0.08, bottom: 0.06 } },
        timeScale: { borderColor: giC('#1c2331'), rightOffset: 2, timeVisible: true, secondsVisible: false },
        crosshair: { mode: 0, vertLine: { color: giC('rgba(212,178,106,.55)'), labelBackgroundColor: giC('#3a3220') }, horzLine: { color: giC('rgba(212,178,106,.35)'), labelBackgroundColor: giC('#3a3220') } },
        localization: { locale: window.GI_LOCALE || 'th-TH', priceFormatter: (v) => v.toFixed(2) },
        handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
        handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }
      });
      LINES.forEach((x) => {
        const s = chart.addLineSeries({ color: x.c, lineWidth: x.dashed ? 1 : 2, lineStyle: x.dashed ? 2 : 0, priceLineVisible: false, lastValueVisible: true, visible: !hidden[x.k], crosshairMarkerRadius: 3 });
        series[x.k] = s;
      });
      // เส้นประที่ 1.00 = Long เท่ากับ Short
      series.topPos.createPriceLine({ price: 1, color: giC('rgba(141,149,166,.6)'), lineWidth: 1, lineStyle: 1, axisLabelVisible: false, title: tr('Long = Short', 'Long = Short') });
      const hv = el('lsrHover');
      chart.subscribeCrosshairMove((param) => {
        if(!hv) return;
        const h = hoverHtml(param);
        if(h){ hv.innerHTML = h; hv.hidden = false; } else hv.hidden = true;
      });
    }
    LINES.forEach((x) => series[x.k].setData((D[x.k] || []).map((p) => ({ time: toTime(p.t), value: p.r }))));
    chart.timeScale().fitContent();
  }

  async function getJson(url){
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 9000) : 0;
    try{
      const r = await fetch(url, ctl ? { signal: ctl.signal } : {});
      if(!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    }finally{ clearTimeout(t); }
  }
  async function load(){
    if(busy) return;
    busy = true; loadedAt = Date.now();
    const p = period;
    const got = await Promise.all(LINES.map((x) => getJson(API + x.ep + '?symbol=BTCUSDT&period=' + p + '&limit=' + LIMIT[p]).then(parseRows).catch(() => null)));
    busy = false;
    if(p !== period) return load();
    const nD = {}, nS = {};
    LINES.forEach((x, i) => { if(got[i] && got[i].length){ nD[x.k] = got[i]; nS[x.k] = stats(got[i], STEP_MS[p]); } });
    if(!Object.keys(nD).length && Object.keys(D).length) return; // ดึงไม่ได้รอบนี้: เก็บของเดิมไว้
    D = nD; S = nS;
    renderTop();
    if(Object.keys(D).length) loadLib().then(draw).catch(() => {});
  }

  function setPressed(){
    const g = el('lsrPeriod'); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-p') === period)));
  }
  function wire(){
    const pg = el('lsrPeriod'), ch = el('lsrChips');
    if(pg && pg.addEventListener) pg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-p]') : null; if(!b) return;
      const p = b.getAttribute('data-p'); if(!LIMIT[p] || p === period) return;
      period = p; setPressed();
      try{ localStorage.setItem('gi-lsr-period', p); }catch(err){}
      load();
    });
    if(ch && ch.addEventListener) ch.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.cs-chip') : null; if(!b) return;
      const k = b.getAttribute('data-k');
      hidden[k] = !hidden[k];
      if(LINES.every((x) => hidden[x.k])) hidden[k] = false; // อย่างน้อยต้องเหลือหนึ่งเส้น
      b.setAttribute('aria-pressed', String(!hidden[k]));
      if(series[k]) series[k].applyOptions({ visible: !hidden[k] });
    });
  }
  // โหลดตอนการ์ดใกล้เข้าจอครั้งแรก แล้วรีเฟรชทุก 5 นาทีขณะเปิดแท็บ Bitcoin
  function start(){ if(started) return; started = true; load(); }
  function whenVisible(){
    const box = el('lsrPanel'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(start, 2000); return; }
    const io = new IntersectionObserver((ents) => {
      if(ents.some((e) => e.isIntersecting)){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(box);
  }
  const due = () => started && document.body.classList.contains('theme-btc') && !document.hidden && Date.now() - loadedAt >= 290e3;

  wire(); setPressed();
  window.__lsrTest = { parseRows, stats, assess, chipHtml, LINES, LIMIT };
  if(typeof fetch === 'function' && el('lsrPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 60e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
