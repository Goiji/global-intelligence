// 🏦 หุ้นธนาคารสหรัฐ (#bankCard, แท็บภาพรวม ต่อจากการ์ดส่วนต่างหุ้นกู้)
// ข้อมูล: /.netlify/functions/bank-stocks (Yahoo: ^BKX ดัชนีหุ้นธนาคาร KBW, KRE ธนาคารภูมิภาค, ^GSPC S&P 500 รายวัน 5 ปี)
// กราฟ: TradingView Lightweight Charts (js/vendor/, ตัวเดียวกับการ์ดหุ้นกู้) โหลดตอนการ์ดใกล้เข้าจอเท่านั้น
// ข้อมูลโหลดทันทีที่เปิดหน้า เพราะตารางน้ำหนักสินทรัพย์ใช้โหวต "banks" (GI_SIG.banks → js/allocation.js)
// เกณฑ์ข้อความสรุปบนการ์ด (assess) ใช้ตัวเลขเดียวกับกฎ banks ใน RULES ของ js/allocation.js (T ด้านล่าง)
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const LIB = 'js/vendor/lightweight-charts-4.2.3.js';

  // rel = แพ้/ชนะ S&P 500 ใน 1 เดือน (จุด %) · dd = ต่ำกว่าจุดสูงสุด 1 ปี (%) · kre = ธนาคารภูมิภาคลงใน 1 เดือน (%)
  const T = { rel: 5, dd: 20, kre: 15 };
  const LINES = [
    { k: 'bkx', name: 'BKX', sub: tr('ธนาคารใหญ่', 'big banks'), c: giC('#f08a4b') },
    { k: 'kre', name: 'KRE', sub: tr('ธนาคารภูมิภาค', 'regional banks'), c: giC('#5aa7e0') },
    { k: 'spx', name: 'S&P 500', sub: tr('ทั้งตลาด', 'whole market'), c: giC('#c9c3b4'), dashed: true }
  ];
  const MA_C = giC('#e8c25a');

  const pc = (x, d) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d == null ? 1 : d) + '%';
  const pt = (x) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(1) + tr(' จุด', ' pts');

  // x = { v, ma, dd, rel, kre } (รูปเดียวกับที่ allocation.js normalize ส่งให้กฎ banks) → { cls: g|w|r, head, why }
  function assess(x){
    if(!x || !isNum(x.v)) return null;
    const below = isNum(x.ma) && x.v < x.ma;
    if(isNum(x.dd) && x.dd <= -T.dd)
      return { cls: 'r', head: tr('หุ้นธนาคารร่วงหนัก', 'Bank stocks have fallen hard'), why: tr('BKX ต่ำกว่าจุดสูงสุดในรอบ 1 ปี ' + Math.abs(x.dd).toFixed(1) + '% (ลงเกิน ' + T.dd + '%) ตลาดกังวลเรื่องหนี้เสียหรือเงินฝากไหลออก', 'BKX is ' + Math.abs(x.dd).toFixed(1) + '% below its 1-year high (more than ' + T.dd + '%): the market is worried about bad loans or deposits leaving') };
    if(isNum(x.kre) && x.kre <= -T.kre)
      return { cls: 'r', head: tr('ธนาคารขนาดกลางและเล็กร่วงแรง', 'Smaller banks are dropping fast'), why: tr('KRE ลง ' + Math.abs(x.kre).toFixed(1) + '% ใน 1 เดือน คล้ายช่วงที่แบงก์สหรัฐล้มในปี 2023', 'KRE fell ' + Math.abs(x.kre).toFixed(1) + '% in a month, like the 2023 US bank failures') };
    if(isNum(x.rel) && x.rel <= -T.rel && below)
      return { cls: 'r', head: tr('หุ้นธนาคารอ่อนแอ ตลาดเริ่มกังวล', 'Banks are weak: the market is getting nervous'), why: tr('แพ้ S&P 500 ' + Math.abs(x.rel).toFixed(1) + ' จุดใน 1 เดือน และหลุดเส้นเฉลี่ย 200 วัน', 'lagging the S&P 500 by ' + Math.abs(x.rel).toFixed(1) + ' points over the month and below the 200-day average') };
    if(isNum(x.rel) && x.rel <= -T.rel)
      return { cls: 'w', head: tr('หุ้นธนาคารเริ่มแพ้ตลาด', 'Banks are starting to lag the market'), why: tr('แพ้ S&P 500 ' + Math.abs(x.rel).toFixed(1) + ' จุดใน 1 เดือน แต่ยังอยู่เหนือเส้นเฉลี่ย 200 วัน', 'lagging the S&P 500 by ' + Math.abs(x.rel).toFixed(1) + ' points over the month, still above the 200-day average') };
    if(below)
      return { cls: 'w', head: tr('หุ้นธนาคารอยู่ใต้เส้นเฉลี่ย 200 วัน', 'Banks are below their 200-day average'), why: tr('แนวโน้มระยะยาวยังอ่อน แต่ 1 เดือนนี้ไม่ได้แพ้ตลาดชัดเจน', 'the long trend is weak, but they have not clearly lagged the market this month') };
    if(isNum(x.rel) && x.rel >= T.rel)
      return { cls: 'g', head: tr('หุ้นธนาคารแข็งกว่าตลาด', 'Banks are beating the market'), why: tr('ชนะ S&P 500 ' + x.rel.toFixed(1) + ' จุดใน 1 เดือน และอยู่เหนือเส้นเฉลี่ย 200 วัน', 'ahead of the S&P 500 by ' + x.rel.toFixed(1) + ' points over the month and above the 200-day average') };
    return { cls: 'g', head: tr('หุ้นธนาคารยังแข็งแรง', 'Banks look healthy'), why: tr('อยู่เหนือเส้นเฉลี่ย 200 วัน และวิ่งพอ ๆ กับตลาด', 'above the 200-day average and moving with the market') };
  }
  // payload ของฟังก์ชัน → รูปที่ assess / กฎ banks อ่าน
  function sig(D){
    const b = D && D.latest && D.latest.bkx;
    if(!b || !isNum(b.v)) return null;
    const k = D.latest.kre;
    return { v: b.v, ma: isNum(b.ma200) ? b.ma200 : null, dd: isNum(b.dd) ? b.dd : null, rel: isNum(D.rel1m) ? D.rel1m : null,
      kre: k && isNum(k.ch1m) ? k.ch1m : null, w1: isNum(b.ch1w) ? b.ch1w : null, date: b.date };
  }

  const fmtDay = (iso, y) => new Date(iso + 'T00:00:00Z').toLocaleDateString(window.GI_LOCALE || 'th-TH', y ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });

  function renderTop(D){
    const L = D.latest || {}, s = sig(D), a = assess(s), box = el('bkVerdict');
    if(box && a){
      box.className = 'cs-verdict ' + a.cls;
      box.innerHTML = '<b>' + esc(a.head) + '</b><span>' + esc(a.why) + '</span>';
    }
    const tiles = el('bkTiles');
    if(tiles){
      const b = L.bkx || {}, k = L.kre || {};
      const cls = (x, good) => (isNum(x) ? (x > 0 === good ? 'pos' : x < 0 === good ? 'neg' : '') : '');
      const tile = (key, label, val, d, dcls, c) => '<div class="cs-chip" style="--c:' + c + '"><span class="k">' + esc(label) + '</span><span class="v">' + val + '</span><span class="d ' + (dcls || '') + '">' + d + '</span></div>';
      tiles.innerHTML = [
        tile('bkx', 'BKX', isNum(b.v) ? b.v.toFixed(2) : '–', isNum(b.ch1w) ? esc(tr('1 สัปดาห์ ', '1 week ') + pc(b.ch1w)) : '–', cls(b.ch1w, true), LINES[0].c),
        tile('rel', tr('เทียบ S&P 500 (1 เดือน)', 'vs S&P 500 (1 month)'), isNum(D.rel1m) ? esc(pt(D.rel1m)) : '–',
          isNum(b.ch1m) && L.spx && isNum(L.spx.ch1m) ? esc('BKX ' + pc(b.ch1m) + ' · S&P ' + pc(L.spx.ch1m)) : '–', cls(D.rel1m, true), giC('#c9c3b4')),
        tile('ma', tr('เส้นเฉลี่ย 200 วัน', '200-day average'), isNum(b.ma200) ? b.ma200.toFixed(2) : '–',
          isNum(b.ma200) && isNum(b.v) ? esc((b.v >= b.ma200 ? tr('ราคาอยู่เหนือ ', 'price above by ') : tr('ราคาอยู่ใต้ ', 'price below by ')) + Math.abs((b.v / b.ma200 - 1) * 100).toFixed(1) + '%') : '–',
          isNum(b.ma200) && isNum(b.v) ? (b.v >= b.ma200 ? 'pos' : 'neg') : '', MA_C),
        tile('dd', tr('ห่างจุดสูงสุด 1 ปี', 'Below 1-year high'), isNum(b.dd) ? esc(pc(b.dd)) : '–', isNum(b.hi52) ? esc(tr('สูงสุด ', 'high ') + b.hi52.toFixed(2)) : '–', isNum(b.dd) && b.dd <= -10 ? 'neg' : '', LINES[0].c),
        tile('kre', tr('ธนาคารภูมิภาค KRE (1 เดือน)', 'Regional banks KRE (1 month)'), isNum(k.ch1m) ? esc(pc(k.ch1m)) : '–', isNum(k.v) ? esc('$' + k.v.toFixed(2)) : '–', cls(k.ch1m, true), LINES[1].c)
      ].join('');
    }
    const warn = el('bkWarn');
    if(warn){
      const notes = [];
      (Array.isArray(D.staleFields) ? D.staleFields : []).forEach((k) => notes.push((LINES.find((x) => x.k === k) || { name: k }).name + tr(' ดึงใหม่ไม่ได้ ใช้ค่าเดิม', ' could not refresh, last copy')));
      (Array.isArray(D.missing) ? D.missing : []).forEach((k) => notes.push((LINES.find((x) => x.k === k) || { name: k }).name + tr(' โหลดไม่ได้ตอนนี้', ' could not load right now')));
      warn.textContent = (D.asOf ? tr('ราคาถึงวันที่ ', 'Prices up to ') + fmtDay(D.asOf, true) + tr(' · ช้ากว่าตลาดราว 15 นาทีขึ้นไป ไม่ใช่เรียลไทม์', ' · at least ~15 min behind the market, not real time') : '')
        + (D.stale ? tr(' · ดึงใหม่ไม่ได้ ใช้ข้อมูลล่าสุดที่มี', ' · could not refresh, showing the last copy') : '')
        + (notes.length ? ' · ' + notes.join(' · ') : '');
    }
  }

  // ---------- กราฟ ----------
  let D = null, chart = null, series = {}, libP = null, range = '1y', view = 'price';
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
  const back = (iso, months) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCMonth(t.getUTCMonth() - months); return t.toISOString().slice(0, 10); };
  function applyRange(){
    if(!chart || !D) return;
    const last = D.dates[D.dates.length - 1];
    const m = { '3m': 3, '6m': 6, '1y': 12, '3y': 36 }[range];
    if(!m || back(last, m) <= D.dates[0]) chart.timeScale().fitContent();
    else chart.timeScale().setVisibleRange({ from: back(last, m), to: last });
  }
  // ราคา = BKX + เส้นเฉลี่ย 200 วัน · เทียบตลาด = BKX, KRE, S&P 500 เป็น % จากขอบซ้ายของกราฟ
  const shown = (k) => (view === 'price' ? k === 'bkx' || k === 'ma' : k !== 'ma');
  function applyView(){
    if(!chart) return;
    Object.keys(series).forEach((k) => series[k].applyOptions({ visible: shown(k) }));
    chart.priceScale('right').applyOptions({ mode: view === 'price' ? 0 : 2 });
    const lg = el('bkLegend');
    if(lg) lg.innerHTML = (view === 'price'
      ? [{ name: 'BKX', c: LINES[0].c }, { name: tr('เส้นเฉลี่ย 200 วัน', '200-day average'), c: MA_C, dashed: true }]
      : LINES).map((x) => '<span style="--c:' + x.c + '"><i' + (x.dashed ? ' class="dash"' : '') + '></i>' + esc(x.name) + '</span>').join('');
  }
  function hoverHtml(param){
    if(!param || !param.time || !param.seriesData) return '';
    const rows = ['bkx', 'ma', 'kre', 'spx'].filter((k) => series[k] && shown(k)).map((k) => {
      const p = param.seriesData.get(series[k]);
      const x = k === 'ma' ? { name: tr('เฉลี่ย 200 วัน', '200-day avg'), c: MA_C } : LINES.find((l) => l.k === k);
      return p && isNum(p.value) ? '<div style="--c:' + x.c + '"><i></i><span>' + esc(x.name) + '</span> ' + p.value.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + '</div>' : '';
    }).join('');
    if(!rows) return '';
    const t = typeof param.time === 'string' ? param.time : param.time.year + '-' + String(param.time.month).padStart(2, '0') + '-' + String(param.time.day).padStart(2, '0');
    return '<div class="t">' + esc(fmtDay(t, true)) + '</div>' + rows;
  }
  function pts(a){
    const out = [];
    for(let i = 0; i < a.length; i++) if(isNum(a[i])) out.push({ time: D.dates[i], value: a[i] });
    return out;
  }
  function draw(LW){
    const box = el('bkChart'); if(!box || chart || !D) return;
    chart = LW.createChart(box, {
      autoSize: true,
      layout: { background: { type: 'solid', color: giC('#080b12') }, textColor: giC('#8d95a6'), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
      grid: { vertLines: { color: giC('rgba(28,35,49,.55)') }, horzLines: { color: giC('rgba(28,35,49,.55)') } },
      rightPriceScale: { borderColor: giC('#1c2331'), mode: 0, scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: { borderColor: giC('#1c2331'), rightOffset: 4, minBarSpacing: 0.05 },
      crosshair: { mode: 0, vertLine: { color: giC('rgba(212,178,106,.55)'), labelBackgroundColor: giC('#3a3220') }, horzLine: { color: giC('rgba(212,178,106,.35)'), labelBackgroundColor: giC('#3a3220') } },
      localization: { locale: window.GI_LOCALE || 'th-TH' },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }
    });
    LINES.forEach((x) => {
      const p = pts(D.series[x.k] || []);
      if(!p.length) return;
      const s = chart.addLineSeries({ color: x.c, lineWidth: x.k === 'bkx' ? 2 : x.dashed ? 1 : 2, lineStyle: x.dashed ? 2 : 0, priceLineVisible: false, lastValueVisible: true, title: x.name, crosshairMarkerRadius: 3 });
      s.setData(p);
      series[x.k] = s;
    });
    const mp = pts(D.ma200 || []);
    if(mp.length){
      series.ma = chart.addLineSeries({ color: MA_C, lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      series.ma.setData(mp);
    }
    const hv = el('bkHover');
    chart.subscribeCrosshairMove((param) => {
      if(!hv) return;
      const h = hoverHtml(param);
      if(h){ hv.innerHTML = h; hv.hidden = false; } else hv.hidden = true;
    });
    applyView();
    applyRange();
  }
  function startChart(){
    if(chart || !D) return;
    loadLib().then(draw).catch(() => {
      const w = el('bkWarn'); if(w) w.textContent = tr('โหลดตัววาดกราฟไม่สำเร็จ ลองรีเฟรชหน้า', 'Could not load the chart, try refreshing the page');
    });
  }
  function whenVisible(){
    const box = el('bkChart'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(startChart, 1500); return; }
    const io = new IntersectionObserver((ents) => {
      if(ents.some((e) => e.isIntersecting)){ io.disconnect(); startChart(); }
    }, { rootMargin: '400px 0px' });
    io.observe(box);
  }

  function setPressed(group, attr, val){
    const g = el(group); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === String(val))));
  }
  function wire(){
    const rg = el('bkRange'), vw = el('bkView');
    if(rg && rg.addEventListener) rg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-r]') : null; if(!b) return;
      range = b.getAttribute('data-r'); setPressed('bkRange', 'data-r', range); applyRange();
    });
    if(vw && vw.addEventListener) vw.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-v]') : null; if(!b) return;
      view = b.getAttribute('data-v'); setPressed('bkView', 'data-v', view); applyView();
    });
  }

  function load(){
    return fetch('/.netlify/functions/bank-stocks').then((r) => r.json()).then((j) => {
      if(!j || !Array.isArray(j.dates) || !j.series) throw new Error((j && j.error) || 'no data');
      D = j;
      renderTop(D);
      try{ (window.GI_SIG = window.GI_SIG || {}).banks = sig(D); if(window.giAllocUpdate) window.giAllocUpdate('banks'); }catch(e){}
      whenVisible();
    }).catch(() => {
      const v = el('bkVerdict'); if(v){ v.className = 'cs-verdict'; v.textContent = tr('ดึงราคาหุ้นธนาคารไม่ได้ ลองใหม่ภายหลัง', 'Could not load bank stock prices, try again later'); }
    });
  }

  wire();
  window.__bkTest = { assess, sig, T, load };
  if(typeof fetch === 'function') load();
})();
