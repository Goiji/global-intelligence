// 🧯 ส่วนต่างหุ้นกู้ตามเรตติ้ง (#creditCard, แท็บภาพรวม ต่อจากตลาดสหรัฐฯ)
// ข้อมูล: /.netlify/functions/credit-spreads (FRED ICE BofA OAS รายวัน: CCC, B, BB, BBB, HY ทั้งดัชนี)
// กราฟ: TradingView Lightweight Charts (js/vendor/, Apache-2.0) โหลดตอนการ์ดใกล้เข้าจอเท่านั้น
// ข้อมูลโหลดทันทีที่เปิดหน้า เพราะตารางน้ำหนักสินทรัพย์ใช้โหวต "credit" (GI_SIG.credit → js/allocation.js)
// เกณฑ์ข้อความสรุปบนการ์ด (assess) ใช้ตัวเลขเดียวกับกฎ credit ใน RULES ของ js/allocation.js
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const LIB = 'js/vendor/lightweight-charts-4.2.3.js';

  // ขอบเขต (จุด % ใน 1 เดือน หรือระดับ %) — ตรงกับกฎ credit ใน js/allocation.js
  const T = { bbbHigh: 2, bbUp: 0.5, bbbUp: 0.25, cccUp: 1, bUp: 0.75 };
  const LINES = [
    { k: 'ccc', name: 'CCC', sub: tr('อ่อนแอมาก', 'very weak'), c: giC('#ff5c6c') },
    { k: 'b',   name: 'B',   sub: tr('เสี่ยงสูง', 'high risk'), c: giC('#f08a4b') },
    { k: 'bb',  name: 'BB',  sub: tr('เสี่ยงบ้าง', 'some risk'), c: giC('#e8c25a') },
    { k: 'bbb', name: 'BBB', sub: tr('เกรดลงทุน', 'inv. grade'), c: giC('#5aa7e0') },
    { k: 'hy',  name: 'HY',  sub: tr('รวม', 'all junk'), c: giC('#c9c3b4'), dashed: true }
  ];

  const bp = (x) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(Math.round(x * 100)) + ' bp';

  // latest = { ccc: { v, ch1m }, ... } → { cls: g|w|r, head, why }
  function assess(L){
    const ch = (k) => (L[k] && isNum(L[k].ch1m) ? L[k].ch1m : null);
    const v = (k) => (L[k] && isNum(L[k].v) ? L[k].v : null);
    const bb = ch('bb'), bbb = ch('bbb'), ccc = ch('ccc'), b = ch('b');
    if(isNum(bb) && isNum(bbb) && bb >= T.bbUp && bbb >= T.bbbUp)
      return { cls: 'r', head: tr('ความเสี่ยงลามถึงบริษัทที่แข็งแรงแล้ว', 'Stress is reaching stronger companies'), why: tr('BB และ BBB ถ่างขึ้นพร้อมกันใน 1 เดือน บริษัทที่ฐานะดีกว่าก็เริ่มกู้แพงขึ้น', 'BB and BBB both widened over the month: better-off companies are paying more to borrow too') };
    if(isNum(v('bbb')) && v('bbb') >= T.bbbHigh)
      return { cls: 'r', head: tr('บริษัทเกรดลงทุนก็กู้แพงแล้ว', 'Even investment-grade companies pay up'), why: tr('BBB อยู่ที่ ' + v('bbb').toFixed(2) + '% (2% ขึ้นไป) สูงแบบที่เห็นในช่วงตลาดตึงเครียด', 'BBB is at ' + v('bbb').toFixed(2) + '% (2% or more), a level seen in stressed markets') };
    if((isNum(ccc) && ccc >= T.cccUp) || (isNum(b) && b >= T.bUp))
      return { cls: 'w', head: tr('ตึงเฉพาะกลุ่มอ่อนแอ ยังไม่ลาม', 'Tight in weak companies only, not spreading yet'), why: tr('CCC หรือ B ถ่างขึ้นแรงใน 1 เดือน แต่ BB และ BBB ยังไม่ตาม', 'CCC or B widened sharply over the month, but BB and BBB have not followed') };
    if(isNum(bb) && isNum(bbb) && bb <= -T.bbUp && bbb <= -T.bbbUp)
      return { cls: 'g', head: tr('คลายตัว บริษัทกลับมากู้ง่ายขึ้น', 'Easing: borrowing is getting easier'), why: tr('BB และ BBB แคบลงพร้อมกันใน 1 เดือน', 'BB and BBB both narrowed over the month') };
    return { cls: 'g', head: tr('ยังสงบ ไม่มีสัญญาณลาม', 'Calm, no sign of spreading'), why: tr('ไม่มีกลุ่มไหนถ่างขึ้นแรงใน 1 เดือน', 'no group widened sharply over the month') };
  }

  // เส้นที่วันที่ไม่ตรงกับ "ข้อมูลถึงวันที่" / ใช้ค่าเดิมเพราะดึงใหม่ไม่ได้ / โหลดไม่ได้เลย — บอกรายเส้น
  // ไม่ให้วันที่รวมวันเดียวทำให้เข้าใจว่าทุกเส้นใหม่เท่ากัน
  function lineNotes(D){
    const L = D.latest || {}, name = (k) => (LINES.find((x) => x.k === k) || { name: k.toUpperCase() }).name;
    const day = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const stale = Array.isArray(D.staleFields) ? D.staleFields : [];
    const out = [];
    LINES.forEach((x) => {
      const p = L[x.k];
      if(p && D.asOf && p.date < D.asOf) out.push(x.name + tr(' ถึง ', ' to ') + day(p.date) + (stale.includes(x.k) ? tr(' (ดึงใหม่ไม่ได้ ใช้ค่าเดิม)', ' (could not refresh, last copy)') : ''));
      else if(p && stale.includes(x.k)) out.push(x.name + tr(' ดึงใหม่ไม่ได้ ใช้ค่าเดิม', ' could not refresh, last copy'));
    });
    (Array.isArray(D.missing) ? D.missing : []).forEach((k) => out.push(name(k) + tr(' โหลดไม่ได้ตอนนี้', ' could not load right now')));
    return out.length ? ' · ' + out.join(' · ') : '';
  }

  function renderTop(D){
    const L = D.latest || {};
    const a = assess(L), box = el('csVerdict');
    if(box){
      box.className = 'cs-verdict ' + a.cls;
      const moves = LINES.filter((x) => L[x.k] && isNum(L[x.k].ch1m)).map((x) => x.name + ' ' + bp(L[x.k].ch1m)).join(' · ');
      box.innerHTML = '<b>' + esc(a.head) + '</b><span>' + esc(a.why) + '</span>' + (moves ? '<small>' + esc(tr('1 เดือน: ', '1 month: ') + moves) + '</small>' : '');
    }
    const chips = el('csChips');
    if(chips){
      chips.innerHTML = LINES.map((x) => {
        const p = L[x.k];
        const d = p && isNum(p.ch1m) ? '<span class="d ' + (p.ch1m > 0 ? 'up' : p.ch1m < 0 ? 'dn' : '') + '">' + esc(tr('1 เดือน ', '1M ') + bp(p.ch1m)) + '</span>' : '<span class="d">–</span>';
        return '<button type="button" class="cs-chip" data-k="' + x.k + '" aria-pressed="' + (hidden[x.k] ? 'false' : 'true') + '" style="--c:' + x.c + '"' + (p ? '' : ' disabled') + '>'
          + '<span class="k">' + x.name + '<small>' + esc(x.sub) + '</small></span><span class="v">' + (p ? p.v.toFixed(2) + '%' : '–') + '</span>' + d + '</button>';
      }).join('');
    }
    const note = el('csNote');
    if(note && D.asOf) note.setAttribute('data-asof', D.asOf);
    const warn = el('csWarn');
    if(warn){
      const lat = D.asOf ? new Date(D.asOf + 'T00:00:00Z').toLocaleDateString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
      warn.textContent = (lat ? tr('ข้อมูลถึงวันที่ ', 'Data up to ') + lat + tr(' · อัปเดตวันละครั้ง ไม่ใช่เรียลไทม์', ' · updated once a day, not real time') : '')
        + (D.stale ? tr(' · ดึงใหม่ไม่ได้ ใช้ข้อมูลล่าสุดที่มี', ' · could not refresh, showing the last copy') : '')
        + lineNotes(D);
    }
  }

  // ---------- กราฟ ----------
  let D = null, chart = null, series = {}, libP = null, range = '1y', scale = 0;
  const hidden = {};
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
  function hoverHtml(param){
    if(!param || !param.time || !param.seriesData) return '';
    const rows = LINES.filter((x) => series[x.k] && !hidden[x.k]).map((x) => {
      const p = param.seriesData.get(series[x.k]);
      return p && isNum(p.value) ? '<div style="--c:' + x.c + '"><i></i><span>' + x.name + '</span>' + p.value.toFixed(2) + '%</div>' : '';
    }).join('');
    if(!rows) return '';
    const t = typeof param.time === 'string' ? param.time : param.time.year + '-' + String(param.time.month).padStart(2, '0') + '-' + String(param.time.day).padStart(2, '0');
    const d = new Date(t + 'T00:00:00Z').toLocaleDateString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    return '<div class="t">' + esc(d) + '</div>' + rows;
  }
  function draw(LW){
    const box = el('csChart'); if(!box || chart || !D) return;
    chart = LW.createChart(box, {
      autoSize: true,
      layout: { background: { type: 'solid', color: giC('#080b12') }, textColor: giC('#8d95a6'), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
      grid: { vertLines: { color: giC('rgba(28,35,49,.55)') }, horzLines: { color: giC('rgba(28,35,49,.55)') } },
      rightPriceScale: { borderColor: giC('#1c2331'), mode: scale, scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: { borderColor: giC('#1c2331'), rightOffset: 4, minBarSpacing: 0.05 },
      crosshair: { mode: 0, vertLine: { color: giC('rgba(212,178,106,.55)'), labelBackgroundColor: giC('#3a3220') }, horzLine: { color: giC('rgba(212,178,106,.35)'), labelBackgroundColor: giC('#3a3220') } },
      localization: { locale: window.GI_LOCALE || 'th-TH', priceFormatter: (v) => v.toFixed(2) + '%' },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
      handleScroll: { mouseWheel: false, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false }
    });
    LINES.forEach((x) => {
      const a = D.series[x.k] || [];
      const pts = [];
      for(let i = 0; i < a.length; i++) if(isNum(a[i])) pts.push({ time: D.dates[i], value: a[i] });
      if(!pts.length) return;
      const s = chart.addLineSeries({ color: x.c, lineWidth: x.dashed ? 1 : 2, lineStyle: x.dashed ? 2 : 0, priceLineVisible: false, lastValueVisible: true, title: x.name, visible: !hidden[x.k], crosshairMarkerRadius: 3 });
      s.setData(pts);
      series[x.k] = s;
    });
    const hv = el('csHover');
    chart.subscribeCrosshairMove((param) => {
      if(!hv) return;
      const h = hoverHtml(param);
      if(h){ hv.innerHTML = h; hv.hidden = false; } else hv.hidden = true;
    });
    applyRange();
  }
  function startChart(){
    if(chart || !D) return;
    loadLib().then(draw).catch(() => {
      const w = el('csWarn'); if(w) w.textContent = tr('โหลดตัววาดกราฟไม่สำเร็จ ลองรีเฟรชหน้า', 'Could not load the chart, try refreshing the page');
    });
  }
  function whenVisible(){
    const box = el('csChart'); if(!box) return;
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
    const rg = el('csRange'), sc = el('csScale'), ch = el('csChips');
    if(rg && rg.addEventListener) rg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-r]') : null; if(!b) return;
      range = b.getAttribute('data-r'); setPressed('csRange', 'data-r', range); applyRange();
    });
    if(sc && sc.addEventListener) sc.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-s]') : null; if(!b) return;
      scale = Number(b.getAttribute('data-s')); setPressed('csScale', 'data-s', scale);
      if(chart) chart.priceScale('right').applyOptions({ mode: scale });
    });
    if(ch && ch.addEventListener) ch.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('.cs-chip') : null; if(!b) return;
      const k = b.getAttribute('data-k');
      hidden[k] = !hidden[k];
      if(LINES.every((x) => hidden[x.k] || !series[x.k])) hidden[k] = false; // อย่างน้อยต้องเหลือหนึ่งเส้น
      b.setAttribute('aria-pressed', String(!hidden[k]));
      if(series[k]) series[k].applyOptions({ visible: !hidden[k] });
    });
  }

  function load(){
    return fetch('/.netlify/functions/credit-spreads').then((r) => r.json()).then((j) => {
      if(!j || !Array.isArray(j.dates) || !j.series) throw new Error((j && j.error) || 'no data');
      D = j;
      renderTop(D);
      try{ (window.GI_SIG = window.GI_SIG || {}).credit = D.latest; if(window.giAllocUpdate) window.giAllocUpdate('credit'); }catch(e){}
      whenVisible();
    }).catch(() => {
      const v = el('csVerdict'); if(v){ v.className = 'cs-verdict'; v.textContent = tr('ดึงข้อมูลส่วนต่างหุ้นกู้ไม่ได้ ลองใหม่ภายหลัง', 'Could not load the bond spreads, try again later'); }
    });
  }

  wire();
  window.__csTest = { lineNotes, assess, T, LINES, load };
  if(typeof fetch === 'function') load();
})();
