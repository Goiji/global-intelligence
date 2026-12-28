// 🎯 กรอบราคารายวันที่ตลาด option คาด เทียบกับที่เกิดจริง (#erPanel แท็บ Bitcoin ต่อจากการ์ด GEX)
// กรอบของแต่ละวัน = ±1σ = DVOL ตอนเริ่มวัน ÷ √365 (DVOL = ความผันผวนที่ option BTC ของ Deribit คาดไว้ต่อปี)
// วัน = แท่งวันของ Binance 00:00–24:00 UTC (07:00–07:00 เวลาไทย) · เกิดจริง = ปิด ÷ เปิด − 1
// ถ้าราคาแกว่งตามที่คาดพอดี (กระจายแบบปกติ) จะหลุดกรอบ ±1σ ราว 32% ของวัน
// ข้อมูลดึงจากเบราว์เซอร์: DVOL จาก Deribit (มี CORS) · แท่งวัน BTCUSDT จาก Binance (สำรองด้วย data-api.binance.vision)
// ไม่มีโหวตในตาราง asset tilt (js/allocation.js) เพราะอยู่แท็บ Bitcoin
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const DAY = 86400e3;
  const START = Date.UTC(2021, 2, 24); // DVOL เริ่มมีค่า
  const EXPECT_OUT = 0.3173; // P(|Z| > 1)
  const PERIODS = [30, 90, 180, 365];
  const BINANCE_HOSTS = ['https://api.binance.com', 'https://data-api.binance.vision'];

  const fmtPx = (v) => isNum(v) ? '$' + Math.round(v).toLocaleString('en-US') : '–';
  const fmtPct = (x, d) => isNum(x) ? (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x * 100).toFixed(d == null ? 1 : d) + '%' : '–';
  const fmtBand = (s) => isNum(s) ? '±' + (s * 100).toFixed(1) + '%' : '–';
  const fmtDate = (ms, year) => new Date(ms).toLocaleDateString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short', year: year ? '2-digit' : undefined, timeZone: 'UTC' });

  // ---------- data ----------
  // Deribit DVOL แท่งวัน [ts 00:00 UTC, open, high, low, close] → Map(ts → { o, c })
  function parseDvol(rows){
    const m = new Map();
    (Array.isArray(rows) ? rows : []).forEach((r) => {
      const t = Number(r && r[0]), o = Number(r && r[1]), c = Number(r && r[4]);
      if(isFinite(t) && isFinite(o) && o > 5 && o < 400) m.set(t, { o, c: isFinite(c) && c > 5 && c < 400 ? c : o });
    });
    return m;
  }
  // Binance kline → { t, o, h, l, c }
  function parseBinance(rows){
    return (Array.isArray(rows) ? rows : []).map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }))
      .filter((k) => isNum(k.t) && k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0 && k.h >= k.l);
  }
  // แท่งวัน + DVOL → วัน { t, o, h, l, c, band, move, out (1 ขึ้น / −1 ลง / 0 ในกรอบ), done }
  // กรอบใช้ DVOL ตอนเปิดวัน (00:00 UTC) · ไม่มีค่านั้นใช้ค่าปิดของวันก่อน
  function buildDays(candles, dvol, now){
    const out = [];
    (candles || []).forEach((k) => {
      const d = dvol.get(k.t) || null, prev = dvol.get(k.t - DAY) || null;
      const iv = d ? d.o : prev ? prev.c : null;
      if(!isNum(iv)) return;
      const band = iv / 100 / Math.sqrt(365), move = k.c / k.o - 1;
      out.push({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, iv, band, move, out: move > band ? 1 : move < -band ? -1 : 0, done: k.t + DAY <= now });
    });
    return out.sort((a, b) => a.t - b.t);
  }
  // สถิติของวันที่จบแล้ว
  function stats(days){
    const ds = (days || []).filter((d) => d.done);
    const n = ds.length;
    if(!n) return null;
    const up = ds.filter((d) => d.out > 0).length, down = ds.filter((d) => d.out < 0).length;
    const used = ds.map((d) => Math.abs(d.move) / d.band).sort((a, b) => a - b);
    return { n, up, down, outN: up + down, outPct: (up + down) / n, avgBand: ds.reduce((s, d) => s + d.band, 0) / n, medUsed: used[Math.floor((n - 1) / 2)] };
  }
  function byYear(days){
    const m = new Map();
    (days || []).filter((d) => d.done).forEach((d) => { const y = new Date(d.t).getUTCFullYear(); if(!m.has(y)) m.set(y, []); m.get(y).push(d); });
    return [...m.entries()].sort((a, b) => b[0] - a[0]).map(([y, ds]) => ({ year: y, ...stats(ds) }));
  }
  // ข้อความสรุปของช่วงที่เลือก
  function verdict(s){
    if(!s) return { cls: '', text: tr('ยังไม่มีข้อมูลพอ', 'Not enough data yet') };
    const pct = Math.round(s.outPct * 100);
    const head = tr('ช่วง ' + s.n + ' วันนี้ ราคาหลุดกรอบ ' + s.outN + ' วัน (' + pct + '%) · ขึ้นเกินกรอบ ' + s.up + ' วัน ลงเกินกรอบ ' + s.down + ' วัน · ถ้าตลาดคาดได้พอดี จะหลุดราว 32%',
      'Over these ' + s.n + ' days price left the range on ' + s.outN + ' days (' + pct + '%) · above it ' + s.up + ', below it ' + s.down + ' · if the market guessed just right it would be about 32%');
    let cls, say;
    if(s.outPct < 0.24){ cls = 'mid'; say = tr('ราคาแกว่งน้อยกว่าที่ตลาด option คาดไว้', 'price moved less than the options market expected'); }
    else if(s.outPct > 0.40){ cls = 'neg'; say = tr('ราคาแกว่งแรงกว่าที่ตลาด option คาดไว้', 'price moved more than the options market expected'); }
    else { cls = 'pos'; say = tr('ตลาด option คาดการแกว่งได้ใกล้เคียงของจริง', 'the options market guessed the size of moves about right'); }
    const few = s.n < 90 ? tr(' · ' + s.n + ' วันยังน้อย ตัวเลขเปลี่ยนเร็ว ดูช่วงที่ยาวกว่าประกอบ', ' · ' + s.n + ' days is a small sample; check a longer period too') : '';
    return { cls, text: head + ' → ' + say + few };
  }
  // option แพงหรือถูก: DVOL ของวัน ÷ ความแกว่งจริง 30 วันก่อนหน้า (√(เฉลี่ย ln(ปิด/เปิด)²) × √365)
  // เทียบกับทุกวันในอดีต เพราะ DVOL มักสูงกว่าของจริงอยู่แล้ว · top3 = ส่วนของ 3 วันที่ขยับแรงสุดในความแกว่งจริง
  const RV_DAYS = 30;
  function richness(days){
    const ds = days || [], hist = [];
    let cur = null;
    for(let i = RV_DAYS; i < ds.length; i++){
      const win = ds.slice(i - RV_DAYS, i);
      if(!win.every((d) => d.done) || !isNum(ds[i].iv)) continue;
      const sq = win.map((d) => Math.pow(Math.log(d.c / d.o), 2));
      const sum = sq.reduce((a, b) => a + b, 0);
      if(!(sum > 0)) continue;
      const rv = Math.sqrt(sum / RV_DAYS * 365) * 100, ratio = ds[i].iv / rv;
      if(i === ds.length - 1){
        const top3 = sq.slice().sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0) / sum;
        cur = { iv: ds[i].iv, rv, ratio, top3, t: ds[i].t };
      }else hist.push(ratio);
    }
    if(!cur || hist.length < 60) return null;
    const sorted = hist.slice().sort((a, b) => a - b);
    cur.pct = hist.filter((x) => x < cur.ratio).length / hist.length;
    cur.med = sorted[Math.floor((sorted.length - 1) / 2)];
    cur.n = hist.length;
    cur.level = cur.pct >= 0.7 ? 1 : cur.pct <= 0.3 ? -1 : 0;
    return cur;
  }
  function richText(r){
    if(!r) return '';
    const lv = r.level > 0 ? tr('แพงกว่าปกติ', 'dearer than usual') : r.level < 0 ? tr('ถูกกว่าปกติ', 'cheaper than usual') : tr('ราคาปกติ', 'about usual');
    const x = (v) => v.toFixed(2), dear = r.pct >= 0.5, n = Math.round((dear ? r.pct : 1 - r.pct) * 100);
    const rank = n >= 100 ? (dear ? tr('แพงที่สุดตั้งแต่ปี 2021', 'the dearest since 2021') : tr('ถูกที่สุดตั้งแต่ปี 2021', 'the cheapest since 2021'))
      : (dear ? tr('แพงกว่า ', 'dearer than on ') : tr('ถูกกว่า ', 'cheaper than on ')) + n + tr('% ของวันตั้งแต่ปี 2021', '% of days since 2021');
    let t = '<b>' + tr('option ตอนนี้', 'Options now: ') + lv + '</b> · ' + tr('DVOL ' + r.iv.toFixed(0) + ' ขณะที่ 30 วันที่ผ่านมา BTC แกว่งจริง ' + r.rv.toFixed(0) + ' ต่อปี (DVOL เป็น ' + x(r.ratio) + ' เท่า · ปกติราว ' + x(r.med) + ' เท่า · ' + rank + ')',
      'DVOL ' + r.iv.toFixed(0) + ' while BTC really moved ' + r.rv.toFixed(0) + ' a year over the last 30 days (DVOL is ' + x(r.ratio) + '× · usually about ' + x(r.med) + '× · ' + rank + ')');
    if(r.top3 > 0.5) t += tr(' · ความแกว่งจริงช่วงนี้มาจากไม่กี่วันที่ขยับแรง วันอื่น ๆ แกว่งน้อยกว่านี้มาก', ' · most of the real movement came from a few big days; other days moved much less');
    return t;
  }
  // วันนี้ (ยังไม่จบ): ราคาตอนนี้เทียบราคาเปิดวัน ใช้กรอบไปกี่ %
  function todayState(d, now){
    if(!d) return null;
    const used = Math.abs(d.move) / d.band;
    const left = Math.max(0, d.t + DAY - now) / 3600e3;
    return { used, left, lo: d.o * (1 - d.band), hi: d.o * (1 + d.band) };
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
  // Deribit ส่งทีละ 1,000 แท่ง ใหม่สุดก่อน · ย้อนต่อด้วย continuation
  async function loadDvol(from, now){
    const rows = [];
    let end = now;
    for(let p = 0; p < 5 && end; p++){
      const j = await getJson('https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&resolution=1D&start_timestamp=' + from + '&end_timestamp=' + end);
      const r = (j && j.result) || {};
      rows.push(...(r.data || []));
      end = r.continuation && r.continuation < end ? r.continuation : null;
    }
    const m = parseDvol(rows);
    if(m.size < 2) throw new Error('no dvol');
    return m;
  }
  async function loadCandles(from, now){
    for(const host of BINANCE_HOSTS){
      try{
        const starts = [];
        for(let s = from; s < now; s += 1000 * DAY) starts.push(s);
        const pages = await Promise.all(starts.map((s) => getJson(host + '/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000&startTime=' + s).then(parseBinance)));
        const m = new Map();
        pages.forEach((p) => p.forEach((k) => m.set(k.t, k)));
        const out = [...m.values()].sort((a, b) => a.t - b.t);
        if(out.length >= 2) return out;
      }catch(e){}
    }
    throw new Error('no candles');
  }

  // ---------- drawing ----------
  let fails = 0, days = null, period = 90, hoverI = -1, loadedAt = 0, busy = false, started = false, dvolMap = null;
  try{ const v = +localStorage.getItem('gi-er-days'); if(PERIODS.includes(v)) period = v; }catch(e){}

  function view(){ return days ? days.slice(-(period + (days.length && !days[days.length - 1].done ? 1 : 0))) : []; }

  function chartSvg(vs, W){
    const H = 230, padL = 44, padR = 8, padT = 10, padB = 24, iw = W - padL - padR, ih = H - padT - padB;
    if(!vs.length || iw < 50) return '';
    const maxBand = Math.max(...vs.map((d) => d.band));
    const absMoves = vs.map((d) => Math.abs(d.move)).sort((a, b) => a - b);
    const cap = Math.min(Math.max(maxBand * 1.25, absMoves[absMoves.length - 1] * 1.05), maxBand * 2.2);
    const step = [0.005, 0.01, 0.02, 0.025, 0.05, 0.1].find((s) => cap / s <= 4) || 0.1;
    const lim = Math.ceil(cap / step) * step;
    const y = (v) => padT + ih / 2 - Math.max(-1, Math.min(1, v / lim)) * ih / 2;
    const sw = iw / vs.length, x = (i) => padL + (i + 0.5) * sw;
    let g = '';
    for(let v = -lim; v <= lim + 1e-9; v += step){
      const yy = y(v).toFixed(1);
      g += '<line class="er-grid' + (Math.abs(v) < 1e-9 ? ' zero' : '') + '" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + yy + '" y2="' + yy + '"/>';
      g += '<text class="er-ax" x="' + (padL - 6) + '" y="' + (+yy + 3.5) + '" text-anchor="end">' + (v > 1e-9 ? '+' : v < -1e-9 ? '−' : '') + Math.round(Math.abs(v) * 1000) / 10 + '%</text>';
    }
    // กรอบที่คาด = พื้นที่ขั้นบันได ±σ ต่อเนื่องกันทุกวัน
    let top = '', bot = '';
    vs.forEach((d, i) => {
      const x0 = (padL + i * sw).toFixed(1), x1 = (padL + (i + 1) * sw).toFixed(1);
      top += (i ? 'L' : 'M') + x0 + ' ' + y(d.band).toFixed(1) + 'L' + x1 + ' ' + y(d.band).toFixed(1);
      bot = 'L' + x1 + ' ' + y(-d.band).toFixed(1) + 'L' + x0 + ' ' + y(-d.band).toFixed(1) + bot;
    });
    g += '<path class="er-band" d="' + top + bot + 'Z"/>';
    g += '<path class="er-edge" d="' + top + '"/><path class="er-edge" d="M' + bot.slice(1) + '"/>';
    // ที่เกิดจริง = ก้านจาก 0 ถึงค่าที่ขยับ · ส้ม = หลุดกรอบ
    const r = Math.max(1.4, Math.min(3.4, sw * 0.32));
    vs.forEach((d, i) => {
      const cls = d.out ? 'out' : 'in', xx = x(i).toFixed(1), y0 = y(0).toFixed(1), y1 = y(d.move).toFixed(1);
      const clip = Math.abs(d.move) > lim;
      g += '<line class="er-stick ' + cls + '" x1="' + xx + '" x2="' + xx + '" y1="' + y0 + '" y2="' + y1 + '" style="stroke-width:' + Math.max(1, Math.min(2.4, sw * 0.4)).toFixed(1) + '"/>';
      if(clip) g += '<path class="er-dot ' + cls + '" d="M' + (+xx - 4) + ' ' + y1 + 'L' + (+xx + 4) + ' ' + y1 + 'L' + xx + ' ' + (d.move > 0 ? +y1 - 6 : +y1 + 6) + 'Z"/>';
      else g += '<circle class="er-dot ' + cls + (d.done ? '' : ' live') + '" cx="' + xx + '" cy="' + y1 + '" r="' + r.toFixed(1) + '"/>';
    });
    if(hoverI >= 0 && hoverI < vs.length) g = '<rect class="er-hl" x="' + (padL + hoverI * sw).toFixed(1) + '" y="' + padT + '" width="' + Math.max(1, sw).toFixed(1) + '" height="' + ih + '"/>' + g;
    const lab = (i, anchor) => '<text class="er-ax" x="' + (anchor === 'start' ? padL : anchor === 'end' ? W - padR : x(i)).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '">' + esc(fmtDate(vs[i].t, period > 180)) + '</text>';
    g += lab(0, 'start') + (vs.length > 20 ? lab(Math.floor(vs.length / 2), 'middle') : '') + lab(vs.length - 1, 'end');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="' + esc(tr('กรอบที่คาดกับการขยับจริงรายวัน', 'Expected range and actual move each day')) + '">' + g + '</svg>';
  }

  function hoverHtml(d){
    const lo = d.o * (1 - d.band), hi = d.o * (1 + d.band);
    const st = !d.done ? tr('วันนี้ ยังไม่จบวัน', 'today, not over yet') : d.out > 0 ? tr('หลุดกรอบขึ้น', 'above the range') : d.out < 0 ? tr('หลุดกรอบลง', 'below the range') : tr('อยู่ในกรอบ', 'inside the range');
    return '<div class="t">' + esc(fmtDate(d.t, true)) + tr(' (07:00 ถึง 07:00 น.)', ' (00:00–24:00 UTC)') + '</div>'
      + '<div><span>' + tr('คาด', 'Expected') + '</span> ' + fmtBand(d.band) + ' · ' + fmtPx(lo) + ' – ' + fmtPx(hi) + '</div>'
      + '<div><span>' + tr('จริง', 'Actual') + '</span> <b class="' + (d.out ? 'o' : '') + '">' + fmtPct(d.move) + '</b> · ' + fmtPx(d.o) + ' → ' + fmtPx(d.c) + '</div>'
      + '<div class="s">' + esc(st) + tr(' · ใช้กรอบไป ', ' · used ') + Math.round(Math.abs(d.move) / d.band * 100) + '%</div>';
  }

  function render(){
    if(!days) return;
    const box = el('erChart'), vs = view();
    if(box){
      const W = Math.max(280, Math.round(box.clientWidth || 600));
      const svg = box.querySelector('.er-svg');
      if(svg) svg.innerHTML = chartSvg(vs, W);
      const hv = el('erHover');
      if(hv){
        if(hoverI >= 0 && vs[hoverI]){
          hv.innerHTML = hoverHtml(vs[hoverI]); hv.hidden = false;
          const sw = (W - 52) / vs.length, cx = 44 + (hoverI + 0.5) * sw;
          // จอแคบ: กล่องอยู่ใต้กราฟ (CSS) ไม่บังก้าน · จอกว้าง: ลอยข้างวันที่ชี้
          hv.style.left = W < 600 ? '' : (cx > W / 2 ? Math.max(4, cx - 16 - (hv.offsetWidth || 220)) : cx + 16) + 'px';
        }else hv.hidden = true;
      }
    }
    const s = stats(vs), v = verdict(s);
    const m = el('erMeaning');
    if(m){ m.textContent = v.text; m.className = 'gex-meaning' + (v.cls ? ' ' + v.cls : ''); }
    if(el('erOut')) el('erOut').textContent = s ? s.outN + tr(' จาก ', ' of ') + s.n + tr(' วัน', ' days') : '–';
    if(el('erOutSub')) el('erOutSub').textContent = s ? Math.round(s.outPct * 100) + tr('% ของวัน · ถ้าคาดพอดี ≈ 32%', '% of days · if spot on ≈ 32%') : '';
    document.querySelectorAll('#erDays button').forEach((b) => b.classList.toggle('on', +b.dataset.days === period));
  }

  function renderTiles(){
    const now = Date.now(), last = days[days.length - 1], prevDone = days.filter((d) => d.done).slice(-1)[0];
    const today = last && !last.done ? last : null;
    if(today){
      const st = todayState(today, now);
      el('erToday').textContent = fmtBand(today.band);
      el('erTodaySub').textContent = fmtPx(st.lo) + ' – ' + fmtPx(st.hi) + tr(' · เปิดวัน ', ' · day open ') + fmtPx(today.o);
      el('erNow').textContent = fmtPct(today.move);
      el('erNow').className = today.out ? 'o' : '';
      el('erNowSub').textContent = (today.out ? (today.out > 0 ? tr('หลุดกรอบขึ้นแล้ว', 'already above the range') : tr('หลุดกรอบลงแล้ว', 'already below the range')) : tr('ใช้กรอบไป ', 'used ') + Math.round(st.used * 100) + tr('%', '% of the range')) + tr(' · เหลืออีก ', ' · ') + Math.floor(st.left) + tr(' ชม.', 'h left');
    }
    if(prevDone){
      el('erPrev').textContent = fmtPct(prevDone.move);
      el('erPrev').className = prevDone.out ? 'o' : '';
      el('erPrevSub').textContent = (prevDone.out ? (prevDone.out > 0 ? tr('หลุดกรอบขึ้น', 'above the range') : tr('หลุดกรอบลง', 'below the range')) : tr('อยู่ในกรอบ', 'inside the range')) + ' ' + fmtBand(prevDone.band) + ' · ' + fmtDate(prevDone.t);
    }
    const rc = el('erRich'); if(rc) rc.innerHTML = richText(richness(days));
    const ys = el('erYears');
    if(ys){
      const all = stats(days), rows = byYear(days);
      const row = (lab, s) => '<tr><td>' + esc(lab) + '</td><td>' + s.n + '</td><td><b>' + Math.round(s.outPct * 100) + '%</b></td><td>' + s.up + '</td><td>' + s.down + '</td><td>' + fmtBand(s.avgBand) + '</td></tr>';
      ys.innerHTML = '<table class="er-tbl"><thead><tr><th>' + tr('ปี', 'Year') + '</th><th>' + tr('วัน', 'Days') + '</th><th>' + tr('หลุดกรอบ', 'Outside') + '</th><th>' + tr('ขึ้นเกิน', 'Above') + '</th><th>' + tr('ลงเกิน', 'Below') + '</th><th>' + tr('กรอบเฉลี่ย', 'Avg range') + '</th></tr></thead><tbody>'
        + rows.map((r) => row(String(r.year), r)).join('') + (all ? row(tr('ทั้งหมด', 'All'), all).replace('<tr>', '<tr class="all">') : '') + '</tbody></table>';
    }
    const src = el('erSrc');
    if(src) src.textContent = tr('DVOL ของ Deribit · แท่งวัน BTCUSDT ของ Binance · ตัดวันตอน 07:00 น. เวลาไทย (00:00 UTC) · ตั้งแต่ ', 'Deribit DVOL · Binance BTCUSDT daily candles · days cut at 00:00 UTC (07:00 Thai time) · since ') + fmtDate(days[0].t, true);
  }

  async function load(){
    if(busy) return;
    busy = true;
    try{
      const now = Date.now();
      // DVOL โหลดเต็มครั้งแรก แล้วเติมเฉพาะ 5 วันล่าสุด
      const fresh = await loadDvol(dvolMap ? now - 5 * DAY : START, now);
      if(!dvolMap) dvolMap = fresh; else fresh.forEach((v, k) => dvolMap.set(k, v));
      const candles = await loadCandles(days ? now - 5 * DAY : START, now);
      const nd = buildDays(candles, dvolMap, now);
      if(days){ const m = new Map(days.map((d) => [d.t, d])); nd.forEach((d) => m.set(d.t, d)); days = [...m.values()].sort((a, b) => a.t - b.t); }
      else days = nd;
      if(!days.length) throw new Error('no days');
      loadedAt = now;
      renderTiles(); render();
    }catch(e){
      if(!days){
        const m = el('erMeaning'); if(m) m.textContent = tr('ดึงข้อมูลไม่สำเร็จ ลองใหม่ภายหลัง', 'Could not load data. Try again later');
        if(++fails <= 3) setTimeout(load, 15e3 * fails); // ลองใหม่เองอีก 3 ครั้ง
      }
    }finally{ busy = false; }
  }

  function wire(){
    const seg = el('erDays');
    if(seg && seg.addEventListener) seg.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-days]') : null;
      if(!b) return;
      period = +b.dataset.days; hoverI = -1;
      try{ localStorage.setItem('gi-er-days', String(period)); }catch(err){}
      render();
    });
    const box = el('erChart');
    if(box && box.addEventListener){
      const pick = (clientX) => {
        const vs = view(), rc = box.getBoundingClientRect(), W = Math.max(280, Math.round(box.clientWidth || 600));
        const i = Math.floor((clientX - rc.left - 44) / ((W - 52) / vs.length));
        const ni = i >= 0 && i < vs.length ? i : -1;
        if(ni !== hoverI){ hoverI = ni; render(); }
      };
      box.addEventListener('mousemove', (e) => pick(e.clientX));
      box.addEventListener('click', (e) => pick(e.clientX));
      box.addEventListener('mouseleave', () => { hoverI = -1; render(); });
    }
    let rt = 0;
    if(window.addEventListener) window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });
  }
  function start(){ if(started) return; started = true; load(); }
  function whenVisible(){
    const box = el('erPanel'); if(!box) return;
    if(typeof IntersectionObserver !== 'function'){ setTimeout(start, 2000); return; }
    const io = new IntersectionObserver((ents) => {
      if(ents.some((e) => e.isIntersecting)){ io.disconnect(); start(); }
    }, { rootMargin: '600px 0px' });
    io.observe(box);
  }
  const due = () => started && days && document.body.classList.contains('theme-btc') && !document.hidden && Date.now() - loadedAt >= 55e3;

  wire();
  window.__erTest = { richness, richText, parseDvol, parseBinance, buildDays, stats, byYear, verdict, todayState, chartSvg, hoverHtml, EXPECT_OUT };
  if(typeof fetch === 'function' && el('erPanel')){
    whenVisible();
    setInterval(() => { if(due()) load(); }, 60e3);
    document.addEventListener('visibilitychange', () => { if(due()) load(); });
  }
})();
