// 🧱 คำสั่งซื้อขาย BTC ที่รออยู่ (Order Book Heatmap) — #obPanel แท็บ Bitcoin ต่อจาก Liquidation Heatmap
// ข้อมูล: สมุดคำสั่ง (order book) สาธารณะของ Binance spot + futures, Coinbase และ Kraken ดึงจากเบราว์เซอร์
// โดยตรง (ทุกตลาดส่ง CORS มา · OKX/Bybit ถูกบล็อกจากเน็ตไทย จึงไม่ได้ใช้) · ไม่มีตลาดไหนให้ประวัติสมุดคำสั่งฟรี
// เว็บจึงถ่ายภาพทุก 30 วินาทีตอนเปิดการ์ดนี้ เก็บไว้ใน localStorage ของเครื่องคนดู ย้อนหลังสูงสุด 6 ชม.
// ไม่มีโหวตในตาราง asset tilt (js/allocation.js): ข้อมูลเปลี่ยนทุกวินาทีและไม่มีประวัติให้ backtest
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);

  const SPAN = 0.05;            // เก็บคำสั่งในช่วง ±5% จากราคากลาง
  const KEEP_MS = 6 * 3600e3;   // ประวัติย้อนหลังสูงสุด 6 ชม.
  const SAVE_EVERY = 60e3;      // เก็บภาพลงประวัติทุก 1 นาที
  const POLL = 30e3;            // ดึงใหม่ทุก 30 วินาที (Coinbase ทุก 60 วินาที เพราะไฟล์ใหญ่)
  const LS_KEY = 'gi-ob-hist-v1';

  const SOURCES = [
    { k: 'bnSpot', name: 'Binance', url: 'https://api.binance.com/api/v3/depth?symbol=BTCUSDT&limit=5000', parse: (j) => [j.bids, j.asks] },
    { k: 'bnPerp', name: 'Binance Futures', url: 'https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT&limit=1000', parse: (j) => [j.bids, j.asks] },
    { k: 'cb', name: 'Coinbase', url: 'https://api.exchange.coinbase.com/products/BTC-USD/book?level=2', parse: (j) => [j.bids, j.asks], slow: true },
    { k: 'kr', name: 'Kraken', url: 'https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=500', parse: (j) => { const x = j && j.result && Object.values(j.result)[0]; return x ? [x.bids, x.asks] : null; } }
  ];

  // ขนาดช่องราคาแบบเลขกลม ๆ ราว ๆ 0.05% ของราคา (BTC 47,000 → ช่องละ $25)
  function niceStep(raw){
    if(!(raw > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const m = raw / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10) * p;
  }

  // แถวจากหลายตลาด → { mid, bids:[[p,usd]], asks:[[p,usd]] } ตัดคำสั่งที่ไกลเกิน ±SPAN
  function combine(books){
    const ok = books.filter((b) => b && b.bids && b.asks && b.bids.length && b.asks.length);
    if(!ok.length) return null;
    // ราคากลางจากตลาด spot ใหญ่สุดที่มี (Binance spot ก่อน) กันตลาดเล็กราคาเพี้ยน
    const ref = ok[0];
    const mid = (Number(ref.bids[0][0]) + Number(ref.asks[0][0])) / 2;
    if(!(mid > 0)) return null;
    const lo = mid * (1 - SPAN), hi = mid * (1 + SPAN);
    const bids = [], asks = [];
    ok.forEach((b) => {
      b.bids.forEach((x) => { const p = Number(x[0]), q = Number(x[1]); if(p >= lo && p <= mid && q > 0) bids.push([p, p * q]); });
      b.asks.forEach((x) => { const p = Number(x[0]), q = Number(x[1]); if(p <= hi && p >= mid && q > 0) asks.push([p, p * q]); });
    });
    return { mid, bids, asks };
  }

  // รวมเป็นช่องราคา → { t, mid, step, i0, v:[usd หน่วยพันดอลลาร์ ปัดเป็นจำนวนเต็ม] }
  function bucketize(book, t){
    const step = niceStep(book.mid * 0.0005);
    const i0 = Math.floor(book.mid * (1 - SPAN) / step);
    const n = Math.ceil(book.mid * (1 + SPAN) / step) - i0 + 1;
    const v = new Array(n).fill(0);
    const add = (p, usd) => { const i = Math.floor(p / step) - i0; if(i >= 0 && i < n) v[i] += usd / 1000; };
    book.bids.forEach((x) => add(x[0], x[1]));
    book.asks.forEach((x) => add(x[0], x[1]));
    return { t, mid: Math.round(book.mid * 100) / 100, step, i0, v: v.map((x) => Math.round(x)) };
  }

  // กำแพงใหญ่สุดแต่ละฝั่ง (รวม 2 ช่องติดกัน ≈ 0.1%) + สัดส่วนคำสั่งซื้อในช่วง ±range
  function walls(snap, range){
    if(!snap) return null;
    const { mid, step, i0, v } = snap;
    let bid = null, ask = null, bSum = 0, aSum = 0;
    for(let i = 0; i < v.length; i++){
      const p = (i0 + i + 0.5) * step;
      const d = (p - mid) / mid;
      if(Math.abs(d) > range) continue;
      const pair = v[i] + (v[i + 1] || 0);
      if(p < mid){
        bSum += v[i];
        if(!bid || pair * 1000 > bid.usd) bid = { p: (i0 + i + ((v[i + 1] || 0) > v[i] ? 1 : 0)) * step, usd: pair * 1000, d };
      }else{
        aSum += v[i];
        if(!ask || pair * 1000 > ask.usd) ask = { p: (i0 + i + ((v[i + 1] || 0) > v[i] ? 1 : 0)) * step, usd: pair * 1000, d };
      }
    }
    const tot = bSum + aSum;
    return { bid, ask, bidUsd: bSum * 1000, askUsd: aSum * 1000, buyShare: tot > 0 ? bSum / tot : null };
  }

  function assess(w){
    if(!w || w.buyShare == null) return null;
    const s = w.buyShare;
    if(s >= 0.6) return { cls: 'g', head: tr('🟢 คำสั่งซื้อที่รอรับ หนากว่าคำสั่งขาย', '🟢 More buy orders waiting than sell orders'),
      why: tr('ถ้าราคาลง มีคนตั้งรอซื้อไว้มากกว่า', 'if price dips, more buyers are waiting below') };
    if(s <= 0.4) return { cls: 'r', head: tr('🔴 คำสั่งขายที่รอ หนากว่าคำสั่งซื้อ', '🔴 More sell orders waiting than buy orders'),
      why: tr('ถ้าราคาขึ้น มีคนตั้งรอขายไว้มากกว่า', 'if price rises, more sellers are waiting above') };
    return { cls: 'y', head: tr('🟡 คำสั่งซื้อกับขายที่รอ พอ ๆ กัน', '🟡 Buy and sell orders waiting are about even'),
      why: tr('ยังไม่มีฝั่งไหนรอหนากว่าชัดเจน', 'neither side clearly outweighs the other') };
  }

  // ประวัติ: ตัดของเก่ากว่า 6 ชม. และกันภาพซ้ำในนาทีเดียวกัน
  function pushHist(hist, snap){
    const out = hist.filter((s) => s && isNum(s.t) && snap.t - s.t < KEEP_MS && s.t < snap.t);
    if(out.length && snap.t - out[out.length - 1].t < SAVE_EVERY * 0.8) out.pop();
    out.push(snap);
    return out;
  }

  const fmtUsd = (x) => !isNum(x) ? '–' : x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + ' bn' : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + 'M' : '$' + Math.round(x / 1e3) + 'K';
  const fmtPx = (p) => '$' + Math.round(p).toLocaleString('en-US');
  const fmtPct = (d) => (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d * 100).toFixed(1) + '%';
  const hhmm = (t) => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

  // ---------- state ----------
  let kl = [], klAt = 0;
  let hist = [], cur = null, range = 0.02, started = false, busy = false, lastAt = 0, lastSave = 0, cbBook = null, cbAt = 0, failed = [];
  try{
    const r = Number(localStorage.getItem('gi-ob-range')); if([0.01, 0.02, 0.05].includes(r)) range = r;
    const h = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
    if(Array.isArray(h)) hist = h.filter((s) => s && isNum(s.t) && Date.now() - s.t < KEEP_MS && Array.isArray(s.v));
  }catch(e){}

  async function getJson(url){
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 10000) : 0;
    try{
      const r = await fetch(url, ctl ? { signal: ctl.signal } : {});
      if(!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    }finally{ clearTimeout(t); }
  }

  async function load(){
    if(busy) return;
    busy = true; lastAt = Date.now();
    const now = Date.now();
    const got = await Promise.all(SOURCES.map(async (s) => {
      if(s.slow && cbBook && now - cbAt < 55e3) return cbBook;
      try{
        const pr = s.parse(await getJson(s.url));
        if(!pr || !Array.isArray(pr[0]) || !Array.isArray(pr[1])) return null;
        const b = { k: s.k, bids: pr[0], asks: pr[1] };
        if(s.slow){ cbBook = b; cbAt = now; }
        return b;
      }catch(e){ return s.slow && cbBook && now - cbAt < 180e3 ? cbBook : null; }
    }));
    if(now - klAt >= 55e3){
      try{
        const j = await getJson('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=360');
        if(Array.isArray(j)){ kl = j.map((k) => [Number(k[0]), Number(k[4])]).filter((k) => isNum(k[0]) && k[1] > 0); klAt = now; }
      }catch(e){}
    }
    busy = false;
    failed = SOURCES.filter((s, i) => !got[i]).map((s) => s.name);
    const book = combine(got);
    if(!book){ render(); return; }
    cur = bucketize(book, now);
    if(now - lastSave >= SAVE_EVERY * 0.8){
      hist = pushHist(hist, cur); lastSave = now;
      try{ localStorage.setItem(LS_KEY, JSON.stringify(hist)); }catch(e){
        hist = hist.slice(Math.floor(hist.length / 2)); // เต็ม: ทิ้งครึ่งเก่า
        try{ localStorage.setItem(LS_KEY, JSON.stringify(hist)); }catch(e2){}
      }
    }
    render();
  }

  // ---------- drawing ----------
  let geo = null;
  function draw(){
    const cv = el('obCanvas'); if(!cv || !cv.getContext || !cur) return;
    const wrap = cv.parentNode;
    const W = wrap.clientWidth || 600, H = wrap.clientHeight || 360;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b0e14'; g.fillRect(0, 0, W, H);

    const barW = Math.max(70, Math.round(W * 0.2)), axW = 54, botH = 18;
    const hmX = 0, hmW = W - barW - axW, plotH = H - botH;
    const mid = cur.mid, pLo = mid * (1 - range), pHi = mid * (1 + range);
    const y = (p) => (pHi - p) / (pHi - pLo) * plotH;
    const snaps = hist.length && hist[hist.length - 1].t >= cur.t - 5e3 ? hist.slice() : hist.concat([cur]);
    const tEnd = cur.t + SAVE_EVERY, tStart = Math.min(snaps[0].t, tEnd - 30 * 60e3);
    const x = (t) => hmX + (t - tStart) / (tEnd - tStart || 1) * hmW;

    // สเกลสี: ค่าที่ 97% ของช่องทั้งหมดที่มองเห็น = เข้มสุด
    const vis = [];
    snaps.forEach((s) => s.v.forEach((u, i) => { const p = (s.i0 + i) * s.step; if(u > 0 && p >= pLo && p <= pHi) vis.push(u); }));
    vis.sort((a, b) => a - b);
    const ref = vis.length ? vis[Math.floor(vis.length * 0.97)] || vis[vis.length - 1] : 1;
    const alpha = (u) => Math.min(1, Math.sqrt(u / ref)) * 0.95;

    g.save(); g.beginPath(); g.rect(0, 0, hmW, plotH); g.clip();
    // heatmap: เขียว = คำสั่งซื้อ (ใต้ราคา), แดง = คำสั่งขาย (เหนือราคา)
    snaps.forEach((s, k) => {
      const nx = k + 1 < snaps.length ? snaps[k + 1].t : tEnd;
      const x0 = x(s.t), x1 = x(Math.min(nx, s.t + 2 * SAVE_EVERY));
      const w = Math.max(1, x1 - x0 + 0.5);
      s.v.forEach((u, i) => {
        if(!u) return;
        const p = (s.i0 + i) * s.step;
        if(p + s.step < pLo || p > pHi) return;
        const a = alpha(u); if(a < 0.03) return;
        g.fillStyle = (p + s.step / 2 < s.mid ? 'rgba(76,194,120,' : 'rgba(232,92,92,') + a.toFixed(3) + ')';
        const yT = y(p + s.step), yB = y(p);
        g.fillRect(x0, yT, w, Math.max(1, yB - yT));
      });
    });
    // เส้นราคา: แท่ง 1 นาทีของ Binance (มีครบแม้เพิ่งเริ่มเก็บภาพ) ถ้าไม่มีใช้ราคากลางของแต่ละภาพ
    const pts = (kl.length ? kl.filter((k) => k[0] >= tStart).map((k) => [k[0] + 30e3, k[1]]) : snaps.map((s) => [s.t, s.mid])).concat([[cur.t, mid]]);
    g.strokeStyle = '#f2efe6'; g.lineWidth = 1.5; g.beginPath();
    pts.forEach((q, k) => {
      const px = x(q[0]), py = y(q[1]);
      if(!k || q[0] - pts[k - 1][0] > 2.5 * SAVE_EVERY) g.moveTo(px, py); else g.lineTo(px, py);
    });
    g.stroke();
    g.restore();

    // แท่งด้านขวา: คำสั่งที่รออยู่ตอนนี้ รวมเป็นราว 60 แถว
    const rows = 60, rStep = (pHi - pLo) / rows, agg = new Array(rows).fill(0);
    cur.v.forEach((u, i) => { const p = (cur.i0 + i + 0.5) * cur.step; const r = Math.floor((p - pLo) / rStep); if(r >= 0 && r < rows) agg[r] += u; });
    const mx = Math.max(1, ...agg), bx = hmW + axW + 4, bw = barW - 8;
    agg.forEach((u, r) => {
      if(!u) return;
      const p0 = pLo + r * rStep, yT = y(p0 + rStep), hh = Math.max(1, y(p0) - yT - 1);
      g.fillStyle = p0 + rStep / 2 < mid ? 'rgba(76,194,120,.85)' : 'rgba(232,92,92,.85)';
      g.fillRect(bx, yT, Math.max(1, u / mx * bw), hh);
    });

    // แกนราคา + ป้ายราคาปัจจุบัน
    g.fillStyle = '#8d95a6'; g.font = '10px system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    const tick = niceStep((pHi - pLo) / 6);
    for(let p = Math.ceil(pLo / tick) * tick; p <= pHi; p += tick){
      const yy = y(p); if(yy < 8 || yy > plotH - 8) continue;
      g.fillText(Math.round(p).toLocaleString('en-US'), hmW + 4, yy);
      g.fillStyle = 'rgba(141,149,166,.12)'; g.fillRect(0, yy, hmW, 1); g.fillStyle = '#8d95a6';
    }
    g.fillStyle = '#f2efe6'; g.fillRect(hmW + 1, y(mid) - 8, axW - 2, 16);
    g.fillStyle = '#0b0e14'; g.fillText(Math.round(mid).toLocaleString('en-US'), hmW + 4, y(mid));
    // แกนเวลา
    g.fillStyle = '#8d95a6'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const tt = (tEnd - tStart) > 3 * 3600e3 ? 3600e3 : (tEnd - tStart) > 3600e3 ? 30 * 60e3 : 10 * 60e3;
    for(let t = Math.ceil(tStart / tt) * tt; t <= tEnd; t += tt){ const xx = x(t); if(xx > 20 && xx < hmW - 40) g.fillText(hhmm(t), xx, H - 5); }
    g.textAlign = 'right'; g.fillText(tr('ตอนนี้', 'now'), hmW - 2, H - 5);
    g.textAlign = 'center'; g.fillText(tr('รออยู่ตอนนี้', 'waiting now'), bx + bw / 2, H - 5);
    geo = { hmW, plotH, pLo, pHi, tStart, tEnd, bx, rows, rStep, agg, snaps };
  }

  function hoverAt(mx, my){
    const hv = el('obHover'); if(!hv || !geo) return;
    if(my < 0 || my > geo.plotH){ hv.hidden = true; return; }
    const p = geo.pHi - my / geo.plotH * (geo.pHi - geo.pLo);
    let html = '';
    if(mx <= geo.hmW){
      const t = geo.tStart + mx / geo.hmW * (geo.tEnd - geo.tStart);
      let s = null; geo.snaps.forEach((z) => { if(z.t <= t + 30e3) s = z; });
      if(!s){ hv.hidden = true; return; }
      const i = Math.floor(p / s.step) - s.i0, u = (s.v[i] || 0) * 1000;
      html = '<b>' + hhmm(s.t) + '</b> · ' + tr('ราคา BTC ', 'BTC ') + fmtPx(s.mid) + '<br>'
        + fmtPx(p) + ': ' + (p < s.mid ? tr('รอซื้อ ', 'buy orders ') : tr('รอขาย ', 'sell orders ')) + fmtUsd(u);
    }else if(mx >= geo.bx){
      const r = Math.floor((p - geo.pLo) / geo.rStep), u = (geo.agg[r] || 0) * 1000;
      const a = geo.pLo + r * geo.rStep;
      html = '<b>' + fmtPx(a) + '–' + fmtPx(a + geo.rStep) + '</b><br>' + (a + geo.rStep / 2 < cur.mid ? tr('รอซื้อ ', 'buy orders ') : tr('รอขาย ', 'sell orders ')) + fmtUsd(u);
    }else{ hv.hidden = true; return; }
    hv.innerHTML = html; hv.hidden = false;
    const wrap = el('obWrap'), W = wrap ? wrap.clientWidth : 600;
    hv.style.left = Math.min(Math.max(4, mx + 12), W - 190) + 'px';
    hv.style.top = Math.max(4, my - 44) + 'px';
  }

  function render(){
    const msg = el('obMsg');
    if(!cur){ if(msg){ msg.hidden = false; msg.textContent = tr('ดึงสมุดคำสั่งไม่ได้ตอนนี้ จะลองใหม่อัตโนมัติ', 'Could not load the order books right now; will retry automatically'); } return; }
    if(msg) msg.hidden = true;
    draw();
    const w = walls(cur, range), a = assess(w);
    const sum = el('obSum');
    if(sum && w){
      const r = Math.round(range * 100);
      sum.innerHTML = (a ? '<div class="ob-verdict ' + a.cls + '"><b>' + a.head + '</b> · ' + a.why + '</div>' : '')
        + '<div class="ob-tiles">'
        + '<div class="ob-tile"><span>' + tr('กำแพงซื้อใหญ่สุด', 'Biggest buy wall') + '</span><b>' + (w.bid ? fmtPx(w.bid.p) : '–') + '</b><i>' + (w.bid ? fmtUsd(w.bid.usd) + ' · ' + fmtPct(w.bid.d) + tr(' จากราคา', ' from price') : '') + '</i></div>'
        + '<div class="ob-tile"><span>' + tr('กำแพงขายใหญ่สุด', 'Biggest sell wall') + '</span><b>' + (w.ask ? fmtPx(w.ask.p) : '–') + '</b><i>' + (w.ask ? fmtUsd(w.ask.usd) + ' · ' + fmtPct(w.ask.d) + tr(' จากราคา', ' from price') : '') + '</i></div>'
        + '<div class="ob-tile"><span>' + tr('รอซื้อ vs รอขาย (±' + r + '%)', 'Buy vs sell waiting (±' + r + '%)') + '</span><b>' + Math.round(w.buyShare * 100) + '% / ' + (100 - Math.round(w.buyShare * 100)) + '%</b><i>' + fmtUsd(w.bidUsd) + ' / ' + fmtUsd(w.askUsd) + '</i></div>'
        + '</div>';
    }
    const src = el('obSrc');
    if(src){
      const mins = hist.length ? Math.round((cur.t - hist[0].t) / 60e3) : 0;
      const span = mins >= 60 ? tr(Math.floor(mins / 60) + ' ชม. ' + (mins % 60) + ' นาที', Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm') : tr(mins + ' นาที', mins + ' min');
      src.textContent = tr('Binance (spot + futures), Coinbase, Kraken · อัปเดต ' + hhmm(cur.t) + ' น. · ภาพย้อนหลัง ' + span + ' (เก็บในเครื่องนี้ตอนเปิดการ์ด สูงสุด 6 ชม.)',
        'Binance (spot + futures), Coinbase, Kraken · updated ' + hhmm(cur.t) + ' · history ' + span + ' (kept on this device while the card is open, up to 6h)')
        + (failed.length ? tr(' · ดึงไม่ได้รอบนี้: ', ' · not loaded this time: ') + failed.join(', ') : '');
    }
    const note = el('obNew');
    if(note) note.hidden = hist.length >= 10;
  }

  function setPressed(){
    const g = el('obRanges'); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.classList.toggle('on', Number(b.getAttribute('data-r')) === range));
  }
  function wire(){
    const rg = el('obRanges');
    if(rg && rg.addEventListener) rg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-r]') : null; if(!b) return;
      range = Number(b.getAttribute('data-r')); setPressed();
      try{ localStorage.setItem('gi-ob-range', String(range)); }catch(err){}
      render();
    });
    const cv = el('obCanvas');
    if(cv && cv.addEventListener){
      const pos = (e) => { const r = cv.getBoundingClientRect(); const t = e.touches ? e.touches[0] : e; return [t.clientX - r.left, t.clientY - r.top]; };
      cv.addEventListener('mousemove', (e) => { const p = pos(e); hoverAt(p[0], p[1]); });
      cv.addEventListener('mouseleave', () => { const hv = el('obHover'); if(hv) hv.hidden = true; });
      cv.addEventListener('touchstart', (e) => { const p = pos(e); hoverAt(p[0], p[1]); }, { passive: true });
    }
    if(typeof window.addEventListener === 'function') window.addEventListener('resize', () => { if(cur) draw(); });
  }

  function start(){ if(started) return; started = true; load(); }
  function whenVisible(){
    const box = el('obPanel'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(start, 2000); return; }
    const io = new IntersectionObserver((ents) => {
      if(ents.some((e) => e.isIntersecting)){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(box);
  }
  const due = () => started && document.body.classList.contains('theme-btc') && !document.hidden && Date.now() - lastAt >= POLL - 1e3;

  wire(); setPressed();
  window.__obTest = { niceStep, combine, bucketize, walls, assess, pushHist, fmtUsd, SOURCES };
  if(typeof fetch === 'function' && el('obPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 5e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
