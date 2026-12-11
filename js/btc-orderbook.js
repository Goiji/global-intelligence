// 🧱 คำสั่งซื้อขาย BTC ที่รออยู่ (Order Book Heatmap) — #obPanel แท็บ Bitcoin ต่อจาก Liquidation Heatmap
// ข้อมูล: สมุดคำสั่ง (order book) สาธารณะจากตลาดกลาง (CEX) และ DEX หลายแห่ง (ดู SOURCES) ดึงจากเบราว์เซอร์โดยตรง
// (OKX/Bybit ถูกบล็อกจากเน็ตไทย) · ไม่มีตลาดไหนให้ประวัติสมุดคำสั่งฟรี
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

  // ทุกแหล่งส่ง CORS ให้เบราว์เซอร์ (เช็กจากเน็ตไทย 2026-12-08) · OKX, Bybit, KuCoin, MEXC, Gemini, Bitfinex ดึงไม่ได้
  // แปลงทุกแหล่งเป็น [[ราคา, จำนวน BTC]] · slow = ไฟล์ใหญ่ ดึงทุก 60 วินาที
  const pairs = (l) => l;
  const objs = (l, p, q) => l.map((x) => [x[p], x[q]]);
  const HL = 'https://api.hyperliquid.xyz/info';
  const SOURCES = [
    { k: 'bnSpot', name: 'Binance', kind: 'cex', url: 'https://api.binance.com/api/v3/depth?symbol=BTCUSDT&limit=5000', parse: (j) => [pairs(j.bids), pairs(j.asks)] },
    { k: 'bnUsdc', name: 'Binance USDC', kind: 'cex', url: 'https://api.binance.com/api/v3/depth?symbol=BTCUSDC&limit=5000', parse: (j) => [j.bids, j.asks] },
    { k: 'bnFd', name: 'Binance FDUSD', kind: 'cex', url: 'https://api.binance.com/api/v3/depth?symbol=BTCFDUSD&limit=5000', parse: (j) => [j.bids, j.asks] },
    { k: 'bnPerp', name: 'Binance Futures', kind: 'cex', url: 'https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT&limit=1000', parse: (j) => [j.bids, j.asks] },
    // Coin-M: 1 สัญญา = $100
    { k: 'bnCoinM', name: 'Binance Coin-M', kind: 'cex', url: 'https://dapi.binance.com/dapi/v1/depth?symbol=BTCUSD_PERP&limit=1000', parse: (j) => [j.bids.map((x) => [x[0], x[1] * 100 / x[0]]), j.asks.map((x) => [x[0], x[1] * 100 / x[0]])] },
    { k: 'bnUs', name: 'Binance.US', kind: 'cex', url: 'https://api.binance.us/api/v3/depth?symbol=BTCUSD&limit=5000', parse: (j) => [j.bids, j.asks] },
    { k: 'cb', name: 'Coinbase', kind: 'cex', url: 'https://api.exchange.coinbase.com/products/BTC-USD/book?level=2', parse: (j) => [j.bids, j.asks], slow: true },
    { k: 'kr', name: 'Kraken', kind: 'cex', url: 'https://api.kraken.com/0/public/Depth?pair=XBTUSD&count=500', parse: (j) => { const x = j && j.result && Object.values(j.result)[0]; return x ? [x.bids, x.asks] : null; } },
    { k: 'bs', name: 'Bitstamp', kind: 'cex', url: 'https://www.bitstamp.net/api/v2/order_book/btcusd/', parse: (j) => [j.bids, j.asks], slow: true },
    { k: 'gate', name: 'Gate', kind: 'cex', url: 'https://api.gateio.ws/api/v4/spot/order_book?currency_pair=BTC_USDT&limit=1000', parse: (j) => [j.bids, j.asks] },
    { k: 'bg', name: 'Bitget', kind: 'cex', url: 'https://api.bitget.com/api/v2/spot/market/orderbook?symbol=BTCUSDT&type=step0&limit=150', parse: (j) => [j.data.bids, j.data.asks] },
    { k: 'cdc', name: 'Crypto.com', kind: 'cex', url: 'https://api.crypto.com/exchange/v1/public/get-book?instrument_name=BTC_USDT&depth=150', parse: (j) => { const d = j.result.data[0]; return [d.bids, d.asks]; } },
    // Deribit perp: amount เป็นดอลลาร์
    { k: 'der', name: 'Deribit', kind: 'cex', url: 'https://www.deribit.com/api/v2/public/get_order_book?instrument_name=BTC-PERPETUAL&depth=10000', parse: (j) => [j.result.bids.map((x) => [x[0], x[1] / x[0]]), j.result.asks.map((x) => [x[0], x[1] / x[0]])] },
    // Hyperliquid ให้แค่ 20 ระดับ: ขอแบบละเอียด ($10) สำหรับใกล้ราคา + แบบหยาบ ($100) สำหรับไกลออกไป แล้วต่อกันไม่ให้นับซ้ำ
    { k: 'hl', name: 'Hyperliquid', kind: 'dex', url: HL, body: { type: 'l2Book', coin: 'BTC', nSigFigs: 4 }, body2: { type: 'l2Book', coin: 'BTC', nSigFigs: 3 },
      parse: (j, j2) => {
        const f = (l) => objs(l || [], 'px', 'sz');
        const nb = f(j.levels[0]), na = f(j.levels[1]);
        if(!j2 || !j2.levels) return [nb, na];
        const bEdge = nb.length ? Number(nb[nb.length - 1][0]) : Infinity, aEdge = na.length ? Number(na[na.length - 1][0]) : -Infinity;
        // ระดับหยาบเป็นช่อง $100 (ราคาที่ให้มาคือขอบช่อง) ใช้เฉพาะช่องที่อยู่นอกช่วงละเอียดทั้งช่อง
        return [nb.concat(f(j2.levels[0]).filter((x) => Number(x[0]) + 100 <= bEdge)), na.concat(f(j2.levels[1]).filter((x) => Number(x[0]) - 100 >= aEdge))];
      } },
    { k: 'dydx', name: 'dYdX', kind: 'dex', url: 'https://indexer.dydx.trade/v4/orderbooks/perpetualMarket/BTC-USD', parse: (j) => [objs(j.bids, 'price', 'size'), objs(j.asks, 'price', 'size')] }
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
      const m = (Number(b.bids[0][0]) + Number(b.asks[0][0])) / 2;
      if(!(Math.abs(m / mid - 1) < 0.01)) return; // ราคาเพี้ยนจากตลาดหลักเกิน 1% = ข้อมูลเสีย ข้าม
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

  // บันไดราคา: รวมช่องเป็นราว 40 ขั้นในช่วง ±range (ขั้นเป็นเลขกลม ๆ) · ขั้นที่มีราคาปัจจุบันอยู่ ไม่นับเป็นฝั่งไหน
  function ladder(snap, range){
    if(!snap) return null;
    const { mid, step, i0, v } = snap;
    const raw = mid * range * 2 / 40, pw = Math.pow(10, Math.floor(Math.log10(raw)));
    const rs = Math.max(step, [1, 2, 2.5, 5, 10].map((m) => m * pw).find((x) => x >= raw));
    const lo = Math.floor(mid * (1 - range) / rs) * rs, hi = Math.ceil(mid * (1 + range) / rs) * rs;
    const n = Math.round((hi - lo) / rs), rows = [];
    for(let k = 0; k < n; k++){
      const a = lo + k * rs;
      rows.push({ lo: a, hi: a + rs, usd: 0, side: a + rs <= mid ? 'bid' : a >= mid ? 'ask' : 'mid' });
    }
    v.forEach((u, i) => {
      const p = (i0 + i + 0.5) * step, k = Math.floor((p - lo) / rs);
      if(k >= 0 && k < n) rows[k].usd += u * 1000;
    });
    return { rs, lo, hi, rows, mid };
  }

  // กำแพงใหญ่สุดแต่ละฝั่ง (ขั้นที่มีคำสั่งรอมากสุด) + สัดส่วนคำสั่งซื้อทั้งช่วง
  function walls(L){
    if(!L) return null;
    let bid = null, ask = null, bSum = 0, aSum = 0;
    L.rows.forEach((r) => {
      if(r.side === 'bid'){ bSum += r.usd; if(!bid || r.usd > bid.usd) bid = r; }
      else if(r.side === 'ask'){ aSum += r.usd; if(!ask || r.usd > ask.usd) ask = r; }
    });
    const pack = (r, side) => r && r.usd > 0 ? { p: side === 'bid' ? r.hi : r.lo, lo: r.lo, hi: r.hi, usd: r.usd, d: ((side === 'bid' ? r.hi : r.lo) - L.mid) / L.mid } : null;
    const tot = bSum + aSum;
    return { bid: pack(bid, 'bid'), ask: pack(ask, 'ask'), bidUsd: bSum, askUsd: aSum, buyShare: tot > 0 ? bSum / tot : null };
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
  let view = 'now', hist = [], cur = null, range = 0.02, started = false, busy = false, lastAt = 0, lastSave = 0, slowBooks = {}, usedN = 0, failed = [];
  try{
    const r = Number(localStorage.getItem('gi-ob-range')); if([0.01, 0.02, 0.05].includes(r)) range = r;
    const h = JSON.parse(localStorage.getItem(LS_KEY) || '[]');
    if(Array.isArray(h)) hist = h.filter((s) => s && isNum(s.t) && Date.now() - s.t < KEEP_MS && Array.isArray(s.v));
  }catch(e){}

  async function getJson(url, body){
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), 10000) : 0;
    try{
      const opt = ctl ? { signal: ctl.signal } : {};
      if(body){ opt.method = 'POST'; opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(body); }
      const r = await fetch(url, opt);
      if(!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    }finally{ clearTimeout(t); }
  }

  async function load(){
    if(busy) return;
    busy = true; lastAt = Date.now();
    const now = Date.now();
    const got = await Promise.all(SOURCES.map(async (s) => {
      const old = slowBooks[s.k];
      if(s.slow && old && now - old.at < 55e3) return old;
      try{
        const [j, j2] = await Promise.all([getJson(s.url, s.body), s.body2 ? getJson(s.url, s.body2).catch(() => null) : null]);
        const pr = s.parse(j, j2);
        if(!pr || !Array.isArray(pr[0]) || !Array.isArray(pr[1]) || !pr[0].length || !pr[1].length) return null;
        const b = { k: s.k, bids: pr[0], asks: pr[1], at: now };
        if(s.slow) slowBooks[s.k] = b;
        return b;
      }catch(e){ return s.slow && old && now - old.at < 180e3 ? old : null; }
    }));
    usedN = got.filter(Boolean).length;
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
  function draw(){ geo = null; if(view === 'hist') drawHist(); else drawNow(); }
  function drawHist(){
    const cv = el('obCanvas'); if(!cv || !cv.getContext || !cur) return;
    const wrap = cv.parentNode;
    const W = wrap.clientWidth || 600, H = wrap.clientHeight || 360;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = giC('#0b0e14'); g.fillRect(0, 0, W, H);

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
    g.strokeStyle = giC('#f2efe6'); g.lineWidth = 1.5; g.beginPath();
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
      g.fillStyle = p0 + rStep / 2 < mid ? giC('rgba(76,194,120,.85)') : giC('rgba(232,92,92,.85)');
      g.fillRect(bx, yT, Math.max(1, u / mx * bw), hh);
    });

    // แกนราคา + ป้ายราคาปัจจุบัน
    g.fillStyle = giC('#8d95a6'); g.font = '10px system-ui, sans-serif'; g.textBaseline = 'middle'; g.textAlign = 'left';
    const tick = niceStep((pHi - pLo) / 6);
    for(let p = Math.ceil(pLo / tick) * tick; p <= pHi; p += tick){
      const yy = y(p); if(yy < 8 || yy > plotH - 8) continue;
      g.fillText(Math.round(p).toLocaleString('en-US'), hmW + 4, yy);
      g.fillStyle = giC('rgba(141,149,166,.12)'); g.fillRect(0, yy, hmW, 1); g.fillStyle = giC('#8d95a6');
    }
    g.fillStyle = giC('#f2efe6'); g.fillRect(hmW + 1, y(mid) - 8, axW - 2, 16);
    g.fillStyle = giC('#0b0e14'); g.fillText(Math.round(mid).toLocaleString('en-US'), hmW + 4, y(mid));
    // แกนเวลา
    g.fillStyle = giC('#8d95a6'); g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const tt = (tEnd - tStart) > 3 * 3600e3 ? 3600e3 : (tEnd - tStart) > 3600e3 ? 30 * 60e3 : 10 * 60e3;
    for(let t = Math.ceil(tStart / tt) * tt; t <= tEnd; t += tt){ const xx = x(t); if(xx > 20 && xx < hmW - 40) g.fillText(hhmm(t), xx, H - 5); }
    g.textAlign = 'right'; g.fillText(tr('ตอนนี้', 'now'), hmW - 2, H - 5);
    g.textAlign = 'center'; g.fillText(tr('รออยู่ตอนนี้', 'waiting now'), bx + bw / 2, H - 5);
    geo = { kind: 'hist', hmW, plotH, pLo, pHi, tStart, tEnd, bx, rows, rStep, agg, snaps };
  }

  // ภาพหลัก "ตอนนี้": บันไดราคา แท่งยาว = คนรอเยอะ · ป้ายบอกกำแพงใหญ่สุดของแต่ละฝั่งบนภาพเลย
  function drawNow(){
    const cv = el('obCanvas'); if(!cv || !cv.getContext || !cur) return;
    const wrap = cv.parentNode;
    const W = wrap.clientWidth || 600, H = wrap.clientHeight || 360;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = giC('#0b0e14'); g.fillRect(0, 0, W, H);
    const L = ladder(cur, range), w = walls(L);
    const padT = 26, padB = 26, labW = 64, x0 = labW + 8, x1 = W - 12;
    const plotH = H - padT - padB;
    const y = (p) => padT + (L.hi - p) / (L.hi - L.lo) * plotH;
    const mx = Math.max(1, ...L.rows.map((r) => r.usd));
    const small = W < 520;
    g.font = (small ? '10px' : '11px') + ' system-ui, sans-serif'; g.textBaseline = 'middle';

    // หัว/ท้ายภาพ: บอกว่าครึ่งบนคือคนรอขาย ครึ่งล่างคือคนรอซื้อ
    g.textAlign = 'left';
    g.fillStyle = giC('rgba(232,92,92,.9)'); g.fillText(tr('▲ คนรอขาย (ถ้าราคาขึ้นไปจะเจอ)', '▲ Sellers waiting (price meets them if it rises)'), x0, 13);
    g.fillStyle = giC('rgba(76,194,120,.95)'); g.fillText(tr('▼ คนรอซื้อ (ถ้าราคาลงมาจะเจอ)', '▼ Buyers waiting (price meets them if it falls)'), x0, H - 12);

    const big = new Set([w.bid && w.bid.lo, w.ask && w.ask.lo].filter((v) => v != null));
    L.rows.forEach((r, k) => {
      const yT = y(r.hi), yB = y(r.lo), hh = Math.max(1, yB - yT - 2);
      if(k % 2 === 0){ g.fillStyle = giC('rgba(255,255,255,.025)'); g.fillRect(x0, yT, x1 - x0, yB - yT); }
      if(r.usd > 0 && r.side !== 'mid'){
        const isBig = big.has(r.lo);
        const len = Math.max(2, r.usd / mx * (x1 - x0) * (small ? 0.62 : 0.72));
        const col = r.side === 'bid' ? [76, 194, 120] : [232, 92, 92];
        g.fillStyle = 'rgba(' + col.join(',') + ',' + (isBig ? 1 : 0.55) + ')';
        g.beginPath();
        if(g.roundRect) g.roundRect(x0, yT + 1, len, hh, 3); else g.rect(x0, yT + 1, len, hh);
        g.fill();
        if(isBig && hh >= 6){
          g.fillStyle = giC('#f2efe6'); g.textAlign = 'left';
          g.font = '600 ' + (small ? '10px' : '12px') + ' system-ui, sans-serif';
          const lbl = (r.side === 'bid' ? tr('กำแพงซื้อ ', 'Buy wall ') : tr('กำแพงขาย ', 'Sell wall ')) + fmtUsd(r.usd);
          g.fillText(lbl, Math.min(x0 + len + 8, x1 - g.measureText(lbl).width), yT + hh / 2 + 1);
          g.font = (small ? '10px' : '11px') + ' system-ui, sans-serif';
        }
      }
    });
    // ป้ายราคา: ทุก ~4 ขั้น + ขั้นที่เป็นกำแพง
    g.textAlign = 'right';
    const every = Math.max(1, Math.round(L.rows.length / 8));
    L.rows.forEach((r, k) => {
      const isBig = big.has(r.lo);
      if(!(isBig || k % every === 0)) return;
      g.fillStyle = isBig ? giC('#f2efe6') : giC('#8d95a6');
      g.fillText(fmtPx(r.side === 'bid' ? r.hi : r.lo), labW, (y(r.hi) + y(r.lo)) / 2);
    });
    // เส้นราคาปัจจุบัน
    const ym = y(cur.mid);
    g.strokeStyle = giC('#d4b26a'); g.lineWidth = 1.5; g.setLineDash([5, 4]);
    g.beginPath(); g.moveTo(x0, ym); g.lineTo(x1, ym); g.stroke(); g.setLineDash([]);
    const pill = tr('ราคาตอนนี้ ', 'Price now ') + fmtPx(cur.mid);
    g.font = '600 11px system-ui, sans-serif';
    const pw = g.measureText(pill).width + 14;
    g.fillStyle = giC('#d4b26a');
    g.beginPath(); if(g.roundRect) g.roundRect(x1 - pw, ym - 10, pw, 20, 10); else g.rect(x1 - pw, ym - 10, pw, 20); g.fill();
    g.fillStyle = giC('#0b0e14'); g.textAlign = 'center'; g.fillText(pill, x1 - pw / 2, ym + 1);
    geo = { kind: 'now', L, y, padT, plotH, x0 };
  }

  function hoverAt(mx, my){
    const hv = el('obHover'); if(!hv || !geo) return;
    if(geo.kind === 'now'){
      const L = geo.L, p = L.hi - (my - geo.padT) / geo.plotH * (L.hi - L.lo);
      const r = L.rows.find((z) => p >= z.lo && p < z.hi);
      if(!r || r.side === 'mid'){ hv.hidden = true; return; }
      hv.innerHTML = '<b>' + fmtPx(r.lo) + '–' + fmtPx(r.hi) + '</b><br>' + (r.side === 'bid' ? tr('คนรอซื้อ ', 'Buyers waiting ') : tr('คนรอขาย ', 'Sellers waiting ')) + fmtUsd(r.usd)
        + '<br>' + fmtPct(((r.side === 'bid' ? r.hi : r.lo) - cur.mid) / cur.mid) + tr(' จากราคาตอนนี้', ' from price now');
      hv.hidden = false;
      const W0 = el('obWrap') ? el('obWrap').clientWidth : 600;
      hv.style.left = Math.min(Math.max(4, mx + 12), W0 - 190) + 'px'; hv.style.top = Math.max(4, my - 50) + 'px';
      return;
    }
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
    const w = walls(ladder(cur, range)), a = assess(w);
    const sum = el('obSum');
    if(sum && w){
      const r = Math.round(range * 100), bs = Math.round(w.buyShare * 100);
      const side = (x, up) => x
        ? '<div class="ob-card ' + (up ? 'r' : 'g') + '"><span>' + (up ? tr('▲ ถ้าราคาขึ้น จะเจอคนรอขายหนาสุดที่', '▲ If price rises, the most sellers wait at') : tr('▼ ถ้าราคาลง จะเจอคนรอซื้อหนาสุดที่', '▼ If price falls, the most buyers wait at')) + '</span>'
          + '<b>' + fmtPx(x.p) + '</b><i>' + (up ? tr('สูงกว่าตอนนี้ ', 'above now by ') : tr('ต่ำกว่าตอนนี้ ', 'below now by ')) + Math.abs(x.d * 100).toFixed(1) + '% · ' + tr('รออยู่ ', 'waiting ') + fmtUsd(x.usd) + '</i></div>'
        : '';
      sum.innerHTML = '<div class="ob-cards">' + side(w.ask, true) + side(w.bid, false) + '</div>'
        + '<div class="ob-bal"><div class="ob-bal-top"><span>' + tr('คนรอซื้อ ', 'Buyers ') + '<b>' + bs + '%</b> · ' + fmtUsd(w.bidUsd) + '</span><span>' + fmtUsd(w.askUsd) + ' · <b>' + (100 - bs) + '%</b>' + tr(' คนรอขาย', ' sellers') + '</span></div>'
        + '<div class="ob-bal-bar"><i style="width:' + bs + '%"></i></div>'
        + (a ? '<div class="ob-verdict"><b>' + a.head + '</b> · ' + a.why + tr(' (นับช่วง ±' + r + '% จากราคา)', ' (within ±' + r + '% of price)') + '</div>' : '') + '</div>';
    }
    const src = el('obSrc');
    if(src){
      const mins = hist.length ? Math.round((cur.t - hist[0].t) / 60e3) : 0;
      const span = mins >= 60 ? tr(Math.floor(mins / 60) + ' ชม. ' + (mins % 60) + ' นาที', Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm') : tr(mins + ' นาที', mins + ' min');
      const names = (kind) => SOURCES.filter((x) => x.kind === kind && !failed.includes(x.name)).map((x) => x.name).join(', ');
      src.textContent = tr('รวม ' + usedN + ' แหล่ง · ตลาดกลาง (CEX): ' + names('cex') + ' · DEX: ' + names('dex') + ' · อัปเดต ' + hhmm(cur.t) + ' น. · ภาพย้อนหลัง ' + span + ' (เก็บในเครื่องนี้ สูงสุด 6 ชม.)',
        usedN + ' venues · exchanges (CEX): ' + names('cex') + ' · DEX: ' + names('dex') + ' · updated ' + hhmm(cur.t) + ' · history ' + span + ' (kept on this device, up to 6h)')
        + (failed.length ? tr(' · ดึงไม่ได้รอบนี้: ', ' · not loaded this time: ') + failed.join(', ') : '');
    }
    const note = el('obNew');
    if(note) note.hidden = view !== 'hist' || hist.length >= 10;
  }

  function setPressed(){
    const g = el('obRanges'); if(!g || !g.querySelectorAll) return;
    Array.prototype.forEach.call(g.querySelectorAll('button'), (b) => b.classList.toggle('on', Number(b.getAttribute('data-r')) === range));
    const v = el('obView');
    if(v && v.querySelectorAll) Array.prototype.forEach.call(v.querySelectorAll('button'), (b) => b.classList.toggle('on', b.getAttribute('data-v') === view));
  }
  function wire(){
    const rg = el('obRanges');
    if(rg && rg.addEventListener) rg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-r]') : null; if(!b) return;
      range = Number(b.getAttribute('data-r')); setPressed();
      try{ localStorage.setItem('gi-ob-range', String(range)); }catch(err){}
      render();
    });
    const vg = el('obView');
    if(vg && vg.addEventListener) vg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-v]') : null; if(!b) return;
      view = b.getAttribute('data-v') === 'hist' ? 'hist' : 'now'; setPressed();
      const hv = el('obHover'); if(hv) hv.hidden = true;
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
  window.__obTest = { niceStep, combine, bucketize, ladder, walls, assess, pushHist, fmtUsd, SOURCES };
  if(typeof fetch === 'function' && el('obPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 5e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
