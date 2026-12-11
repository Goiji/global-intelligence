(function(){
  // ---------- BTC cycle timing: how many days from each cycle high to its low, and from the low to the next high ----------
  // Uses the daily BTC price (plus S&P 500 and gold on the same days) that the Hash Ribbons section
  // already loads (window.btHashLoad). Each high / low is the highest / lowest daily price inside a
  // fixed search window around the known turning points, so the exact day comes from the data.
  // The current cycle's high is the highest price since the 2024 halving and its low the lowest price
  // since that high, so both move if the price makes a new one. Projections take the shortest and
  // longest spans of the last three full cycles (2015, 2018, 2022 lows) and lay them on the current
  // cycle. 2011–2013 is shown but not used: the market was tiny and that cycle was much shorter.
  const TOP_WIN = [['2011-05-01', '2011-08-01'], ['2013-10-01', '2014-01-31'], ['2017-11-01', '2018-01-31'], ['2021-03-01', '2021-12-31']];
  const BOT_WIN = [['2011-08-01', '2012-06-01'], ['2014-06-01', '2016-01-01'], ['2018-06-01', '2019-06-01'], ['2022-01-01', '2023-06-01']];
  const HALVINGS = ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20'];
  const NEXT_HALVING = '2028-04-15';            // estimate from block times (block 1,050,000)
  const SPANS = [210, 427, 365, 730];            // 210 / 427 days = the 30 / 61 weekly bars of the user's sketch
  const PROJ_SPANS = [210, 427];
  const ASSETS = ['btc', 'spx', 'gold'];

  const dn = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
  const ds = n => new Date(Math.round(n) * 864e5).toISOString().slice(0, 10);
  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const rng = a => { const v = a.filter(x => x != null); return v.length ? { min: Math.min.apply(null, v), max: Math.max.apply(null, v), med: median(v), n: v.length } : null; };

  // D: { dates, btc, spx?, gold? } daily, oldest first → cycles, the current cycle and projections
  // live: optional exchange daily candles [{ date, h, l, c }] since the 2024 halving. When present,
  // this cycle's high / low use their intraday high / low and the latest close, and the price line
  // runs on to today (blockchain.com's daily average can lag a day or two and smooths out spikes).
  function cyStats(D0, live){
    let D = D0;
    const LV = (live || []).filter(k => k && k.date >= HALVINGS[3] && k.h > 0 && k.l > 0 && k.c > 0);
    if(LV.length){
      const l0 = D0.dates[D0.dates.length - 1], extra = LV.filter(k => k.date > l0);
      D = { dates: D0.dates.concat(extra.map(k => k.date)), btc: D0.btc.concat(extra.map(k => k.c)) };
      ['spx', 'gold'].forEach(k => { if(D0[k]) D[k] = D0[k].concat(extra.map(() => null)); });
    }
    const dates = D.dates, P = D.btc, n = dates.length, last = dates[n - 1];
    // first index on or after day s, or -1 past the end
    const at = s => { let lo = 0, hi = n - 1; if(s > last) return -1; while(lo < hi){ const m = (lo + hi) >> 1; if(dates[m] < s) lo = m + 1; else hi = m; } return lo; };
    const ext = (a, b, max) => { let bi = -1; for(let i = Math.max(0, at(a)); i < n && dates[i] <= b; i++){ const p = P[i]; if(p == null) continue; if(bi < 0 || (max ? p > P[bi] : p < P[bi])) bi = i; } return bi < 0 ? null : { i: bi, date: dates[bi], p: P[bi] }; };
    const val = (k, i) => i >= 0 && D[k] && D[k][i] != null ? D[k][i] : null;
    const tops = TOP_WIN.map(w => ext(w[0], w[1], true)), bots = BOT_WIN.map(w => ext(w[0], w[1], false));
    let curTop = ext(HALVINGS[3], last, true);
    let curLow = curTop && curTop.date < last ? ext(ds(dn(curTop.date) + 1), last, false) : null;
    if(LV.length){
      let t = LV[0]; LV.forEach(k => { if(k.h > t.h) t = k; });
      curTop = { i: at(t.date), date: t.date, p: t.h, intraday: true };
      const after = LV.filter(k => k.date > t.date);
      if(after.length){ let b = after[0]; after.forEach(k => { if(k.l < b.l) b = k; }); curLow = { i: at(b.date), date: b.date, p: b.l, intraday: true }; }
      else curLow = null;
    }
    const tops2 = tops.concat([curTop]);
    const span = (from, h) => {
      const r = {}; const j = at(ds(dn(from.date) + h)); const ok = j >= 0 && dn(dates[j]) - dn(from.date) <= h + 3;
      ASSETS.forEach(k => { const a = k === 'btc' ? from.p : val(k, from.i), b = ok ? val(k, j) : null; r[k] = a != null && b != null ? b / a - 1 : null; });
      return r;
    };
    const cycles = bots.map((b, k) => {
      const pt = tops2[k], nt = tops2[k + 1], hv = HALVINGS[k];
      const c = { k, early: k === 0, prevTop: pt, bottom: b, nextTop: nt, halving: hv,
        topToBot: dn(b.date) - dn(pt.date), drop: b.p / pt.p - 1,
        botToTop: nt ? dn(nt.date) - dn(b.date) : null, gain: nt ? nt.p / b.p : null,
        halvToTop: nt ? dn(nt.date) - dn(hv) : null, botToHalv: dn(hv) - dn(b.date), r: {} };
      SPANS.forEach(h => { c.r[h] = span(b, h); });
      return c;
    });
    const ref = cycles.filter(c => !c.early);
    const R = {
      topToBot: rng(ref.map(c => c.topToBot)), drop: rng(ref.map(c => c.drop)),
      botToTop: rng(ref.map(c => c.botToTop)), gain: rng(ref.map(c => c.gain)),
      halvToTop: rng(ref.map(c => c.halvToTop)), span: {}
    };
    SPANS.forEach(h => { R.span[h] = {}; ASSETS.forEach(k => { R.span[h][k] = rng(ref.map(c => c.r[h][k])); }); });

    const lastP = LV.length ? LV[LV.length - 1].c : P[n - 1], today = dn(last);
    const now = curTop ? {
      top: curTop, low: curLow, last, lastP,
      dayFromTop: today - dn(curTop.date), dropNow: lastP / curTop.p - 1,
      dayFromLow: curLow ? today - dn(curLow.date) : null, lowDrop: curLow ? curLow.p / curTop.p - 1 : null, r: {}
    } : null;
    let proj = null;
    if(now){
      const T0 = dn(curTop.date);
      const bw = { from: ds(T0 + R.topToBot.min), to: ds(T0 + R.topToBot.max), pLo: curTop.p * (1 + R.drop.min), pHi: curTop.p * (1 + R.drop.max) };
      bw.status = now.dayFromTop > R.topToBot.max ? 'past' : now.dayFromTop >= R.topToBot.min ? 'in' : 'before';
      proj = { bottom: bw, spans: {}, nextTop: null, halvTop: { halving: NEXT_HALVING, from: ds(dn(NEXT_HALVING) + R.halvToTop.min), to: ds(dn(NEXT_HALVING) + R.halvToTop.max) } };
      if(curLow){
        const L0 = dn(curLow.date);
        proj.nextTop = { from: ds(L0 + R.botToTop.min), to: ds(L0 + R.botToTop.max) };
        SPANS.forEach(h => {
          now.r[h] = span(curLow, h);
          const s = R.span[h].btc;
          proj.spans[h] = { date: ds(L0 + h), done: now.dayFromLow >= h, actual: now.r[h].btc,
            pLo: s ? curLow.p * (1 + s.min) : null, pMed: s ? curLow.p * (1 + s.med) : null, pHi: s ? curLow.p * (1 + s.max) : null, rMin: s && s.min, rMed: s && s.med, rMax: s && s.max };
        });
      }
    }
    return { cycles, ref, R, now, proj, last, first: dates[0], hasSpx: !!D.spx, hasGold: !!D.gold, live: LV.length > 0, D };
  }
  window.cyStats = cyStats;

  const tr = window.tr || ((th) => th);
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const my = s => { const [y, m] = s.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString(loc, { month: 'short', year: 'numeric' }); };
  const usd = x => x == null ? '–' : x >= 1000 ? '$' + Math.round(x).toLocaleString('en-US') : x >= 100 ? '$' + Math.round(x) : '$' + x.toFixed(x >= 1 ? 2 : 3);
  const usdK = x => x == null ? '–' : x >= 1e5 ? '$' + Math.round(x / 1000) + 'k' : x >= 1e4 ? '$' + (x / 1000).toFixed(0) + 'k' : usd(x);
  const pct = x => { if(x == null) return '–'; const v = x * 100, t = Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(Math.abs(v) < 10 ? 1 : 0); return +v.toFixed(1) === 0 ? '0%' : (v > 0 ? '+' : '') + t + '%'; };
  const cls = x => x == null ? '' : x < 0 ? 'neg' : 'pos';
  const days = d => Math.round(d).toLocaleString('en-US') + tr(' วัน', ' days');
  const yrs = d => (d / 365.25).toFixed(1) + tr(' ปี', ' yrs');
  const times = x => '×' + (x >= 10 ? Math.round(x) : x.toFixed(1));
  const C = { btc: giC('#f7931a'), spx: giC('#d4b26a'), gold: giC('#fff176'), top: giC('#ff6577'), bot: giC('#45d483'), halv: giC('#b388ff'), proj: giC('#4cc9f0') };
  const CYC = [giC('#8e9bb5'), giC('#4cc9f0'), giC('#b388ff'), giC('#45d483')];
  const NAME = { btc: 'BTC', spx: 'S&P 500', gold: tr('ทองคำ', 'Gold') };
  const slab = h => h === 210 ? tr('210 วัน (30 สัปดาห์)', '210 days (30 weeks)') : h === 427 ? tr('427 วัน (61 สัปดาห์)', '427 days (61 weeks)') : h === 365 ? tr('1 ปี', '1 year') : tr('2 ปี', '2 years');
  const cname = c => tr('รอบต่ำสุด ', 'Low of ') + c.bottom.date.slice(0, 4);

  const view = { btc: true, spx: true, gold: true }, opt = { h: 210, anchor: 'top' };
  let DATA = null, S = null, tog = null;
  const on = k => view[k] && (k === 'btc' || (k === 'spx' ? S.hasSpx : S.hasGold));

  function cyRender(D, live){
    S = cyStats(D, live); DATA = S.D;
    const el = id => document.getElementById(id);
    if(!el('cyChart')) return;
    if(!tog && window.btToggles) tog = window.btToggles('cyToggles', view, cySpanTable);
    if(tog){ tog.avail('spx', S.hasSpx, tr('ยังโหลดข้อมูล S&P 500 ไม่ได้', 'S&P 500 data has not loaded')); tog.avail('gold', S.hasGold, tr('ยังโหลดข้อมูลทองคำไม่ได้', 'Gold data has not loaded')); }
    const pick = (id, key, num) => { const box = el(id), btns = box && box.querySelectorAll ? Array.from(box.querySelectorAll('button')) : [];
      const sync = () => btns.forEach(b => b.setAttribute('aria-pressed', String((num ? +b.getAttribute('data-v') : b.getAttribute('data-v')) === opt[key])));
      btns.forEach(b => { b.onclick = () => { opt[key] = num ? +b.getAttribute('data-v') : b.getAttribute('data-v'); sync(); cyDraw(); }; }); sync(); };
    pick('cySpan', 'h', true); pick('cyAnchor', 'anchor', false);
    cyNow(); cyProj(); cyCycleTable(); cyPoints();
    el('cyNote').innerHTML = tr('ราคา BTC รายวันจาก blockchain.com (ราคาเฉลี่ยของวัน จึงอาจต่างจากราคาสูงสุด/ต่ำสุดระหว่างวันในกราฟแท่งเทียน) · S&P 500 จาก Yahoo (วันหยุดใช้ราคาปิดล่าสุด) · ทองคำ: Yahoo GC=F · จุดสูงสุด/ต่ำสุดของแต่ละรอบ = ราคาสูงสุด/ต่ำสุดของวันในช่วงที่รู้กันว่าเป็นจุดกลับตัว · รอบนี้: จุดสูงสุด = ราคาสูงสุดตั้งแต่ halving เม.ย. 2024 และจุดต่ำสุด = ราคาต่ำสุดหลังจากนั้น ใช้ราคาสูงสุด/ต่ำสุดระหว่างวันและราคาล่าสุดจาก Binance (BTCUSDT แท่งวัน) ถ้าโหลดไม่ได้จะใช้ราคาเฉลี่ยรายวันแทน (ถ้าราคาลงต่ำกว่านี้ จุดเริ่มนับจะเลื่อนตาม) · ช่วงที่ใช้ฉาย = สั้นสุดถึงยาวสุดของ 3 รอบล่าสุด (จุดต่ำสุดปี 2015, 2018, 2022) · รอบ 2011–2013 แสดงไว้ให้ดูแต่ไม่นับ เพราะตลาดยังเล็กมากและรอบสั้นกว่ามาก · halving ครั้งหน้า (ราว เม.ย. 2028) เป็นค่าประมาณจากเวลาออกบล็อก · มีแค่ 3 รอบ อดีตไม่ได้บอกอนาคต',
      'Daily BTC price from blockchain.com (a daily average, so it can differ from intraday highs/lows on a candle chart) · S&P 500 from Yahoo (holidays carry the last close) · Gold: Yahoo GC=F · Each cycle high/low = the highest/lowest daily price inside the window known to hold that turning point · This cycle: high = highest price since the April 2024 halving, low = lowest price after it, using intraday highs/lows and the latest price from Binance (BTCUSDT daily candles), or the daily average if Binance does not load (if the price goes lower, the starting point moves with it) · Projection ranges = shortest to longest of the last 3 cycles (lows of 2015, 2018, 2022) · 2011–2013 is shown but not used: the market was tiny and that cycle was much shorter · The next halving (about April 2028) is an estimate from block times · Only 3 cycles; the past does not predict the future');
    cyDraw();
  }

  function cyDraw(){ cyChart(); cyOverlay(); cySpanTable(); }

  function cyNow(){
    const el = document.getElementById('cyNow'), N = S.now, R = S.R; if(!el || !N) return;
    const past = N.dayFromTop > R.topToBot.max;
    el.innerHTML = '<div class="hr-now ' + (past ? 'ok' : 'cap') + '"><b>' + tr('ตอนนี้: ผ่านจุดสูงสุด (' + dm(N.top.date) + ', ' + usd(N.top.p) + ') มาแล้ว ' + days(N.dayFromTop), 'Now: ' + days(N.dayFromTop) + ' since the high (' + dm(N.top.date) + ', ' + usd(N.top.p) + ')') + '</b><span>'
      + tr('ราคาล่าสุด ' + usd(N.lastP) + ' (' + pct(N.dropNow) + ' จากจุดสูงสุด)', 'Latest price ' + usd(N.lastP) + ' (' + pct(N.dropNow) + ' from the high)')
      + (N.low ? tr(' · ต่ำสุดหลังจากนั้น ' + usd(N.low.p) + ' เมื่อ ' + dm(N.low.date) + ' (' + pct(N.lowDrop) + ')', ' · lowest since then ' + usd(N.low.p) + ' on ' + dm(N.low.date) + ' (' + pct(N.lowDrop) + ')') : '')
      + tr(' · 3 รอบก่อน จุดต่ำสุดมาหลังจุดสูงสุด ' + R.topToBot.min + '–' + R.topToBot.max + ' วัน', ' · in the last 3 cycles the low came ' + R.topToBot.min + '–' + R.topToBot.max + ' days after the high')
      + (past ? tr(' รอบนี้เลยช่วงนั้นมาแล้ว', '; this cycle is already past that window') : '')
      + (S.live ? tr(' · ราคาอัปเดตอัตโนมัติทุก 5 นาที (ล่าสุด ', ' · price updates every 5 minutes (last ') + new Date().toLocaleTimeString(window.GI_LOCALE || 'th-TH', { hour: '2-digit', minute: '2-digit' }) + ')' : '') + '</span></div>';
  }

  // projection tiles: the low's window, +210 / +427 days from the latest low, the next high's window
  function cyProj(){
    const el = document.getElementById('cyProj'), P = S.proj, N = S.now, R = S.R; if(!el || !P) return;
    const tile = (cls2, head, big, sub) => '<div class="cy-tile ' + cls2 + '"><small>' + head + '</small><b>' + big + '</b><span>' + sub + '</span></div>';
    const b = P.bottom, t = [];
    t.push(tile('bot', tr('① จุดต่ำสุดของรอบนี้ (ถ้าเป็นแบบ 3 รอบก่อน)', '① This cycle\'s low (if like the last 3)'), dm(b.from) + ' – ' + dm(b.to),
      tr('ราคา ' + usdK(b.pLo) + ' – ' + usdK(b.pHi) + ' (ลง ' + Math.round(-R.drop.max * 100) + '–' + Math.round(-R.drop.min * 100) + '%)', 'price ' + usdK(b.pLo) + ' – ' + usdK(b.pHi) + ' (' + pct(R.drop.max) + ' to ' + pct(R.drop.min) + ')')
      + (b.status === 'past' ? tr(' · ช่วงนี้ผ่านไปแล้ว ต่ำสุดจริงตอนนี้ ' + usdK(N.low.p) + ' (' + pct(N.lowDrop) + ') ลงน้อยกว่าทุกรอบก่อน', ' · this window has passed; the actual low so far is ' + usdK(N.low.p) + ' (' + pct(N.lowDrop) + '), a smaller fall than any earlier cycle')
        : b.status === 'in' ? tr(' · ตอนนี้อยู่ในช่วงนี้', ' · we are inside this window now') : '')));
    if(N.low) PROJ_SPANS.forEach((h, j) => { const s = P.spans[h];
      t.push(tile('span', tr((j ? '③' : '②') + ' อีก ' + slab(h) + ' จากจุดต่ำสุดล่าสุด', (j ? '③' : '②') + ' ' + slab(h) + ' after the latest low'), dm(s.date),
        s.done ? tr('ถึงแล้ว: จริง ' + pct(s.actual) + ' · 3 รอบก่อน ' + pct(s.rMin) + ' ถึง ' + pct(s.rMax), 'reached: actual ' + pct(s.actual) + ' · last 3 cycles ' + pct(s.rMin) + ' to ' + pct(s.rMax))
          : tr('ถ้าขึ้นเท่า 3 รอบก่อน: ' + usdK(s.pLo) + ' – ' + usdK(s.pHi) + ' (ค่ากลาง ' + usdK(s.pMed) + ') · ' + pct(s.rMin) + ' ถึง ' + pct(s.rMax) + ' จาก ' + usdK(N.low.p), 'if it rises like the last 3: ' + usdK(s.pLo) + ' – ' + usdK(s.pHi) + ' (median ' + usdK(s.pMed) + ') · ' + pct(s.rMin) + ' to ' + pct(s.rMax) + ' from ' + usdK(N.low.p))));
    });
    if(P.nextTop) t.push(tile('nexthi', tr('④ จุดสูงสุดรอบหน้า (นับจากจุดต่ำสุดล่าสุด)', '④ Next cycle high (counted from the latest low)'), my(P.nextTop.from) + ' – ' + my(P.nextTop.to),
      tr('จุดต่ำสุดถึงจุดสูงสุดใหม่ใช้ ' + days(R.botToTop.min) + ' – ' + days(R.botToTop.max) + ' · นับจาก halving ครั้งหน้า (ราว ' + my(P.halvTop.halving) + ') + ' + R.halvToTop.min + '–' + R.halvToTop.max + ' วัน = ' + my(P.halvTop.from) + ' – ' + my(P.halvTop.to),
        'low to next high took ' + days(R.botToTop.min) + ' – ' + days(R.botToTop.max) + ' · counted from the next halving (about ' + my(P.halvTop.halving) + ') + ' + R.halvToTop.min + '–' + R.halvToTop.max + ' days = ' + my(P.halvTop.from) + ' – ' + my(P.halvTop.to))));
    el.innerHTML = '<div class="cy-tiles">' + t.join('') + '</div>' + (N.low ? '<p class="cy-caveat">' + tr('② ③ ④ นับจากจุดต่ำสุดล่าสุด (' + dm(N.low.date) + ') ถ้าราคาลงต่ำกว่านี้อีก วันที่และราคาจะเลื่อนตาม', '② ③ ④ count from the latest low (' + dm(N.low.date) + '). If the price goes lower, the dates and prices move with it.') + '</p>' : '');
  }

  // log BTC price 2011 → 2030 with highs ▲, lows ▼, halvings, past +h boxes and the projections
  function cyChart(){
    const box = document.getElementById('cyChart'); if(!box) return;
    const D = DATA, P = S.proj, N = S.now, h = opt.h;
    const start = dn('2011-01-07'), end = dn('2030-12-31'), step = 7, n = Math.floor((end - start) / step) + 1;
    const W = 900, H = 440, L = 52, R = 14, T = 16, B = 22;
    const x = i => L + (W - L - R) * i / (n - 1), xd = d => x((d - start) / step);
    const idx = new Map(D.dates.map((d, i) => [d, i]));
    const vals = []; for(let i = 0; i < n; i++){ const d = ds(start + i * step); const j = idx.get(d); vals.push(j != null && d <= S.last ? D.btc[j] : null); }
    let hiP = N ? N.top.p : 130000; if(P) PROJ_SPANS.concat([h]).forEach(k => { if(P.spans[k] && P.spans[k].pHi) hiP = Math.max(hiP, P.spans[k].pHi); });
    const lo = Math.log(0.2), hi = Math.log(hiP * 2.6), y = v => T + (H - T - B) * (1 - (Math.log(v) - lo) / (hi - lo));
    const g = [];
    for(let yy = 2011; yy <= 2030; yy++){ const px = xd(dn(yy + '-01-01')); g.push('<line x1="' + px.toFixed(1) + '" x2="' + px.toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#1b2540') + '"/>') + (yy % 2 ? '' : '<text x="' + px.toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + yy + '</text>')); }
    [1, 10, 100, 1000, 10000, 100000].forEach(v => { const py = y(v); g.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + py.toFixed(1) + '" y2="' + py.toFixed(1) + ('" stroke="' + giC('#24304a') + '" stroke-dasharray="3 4"/><text x="') + (L - 4) + '" y="' + (py + 3).toFixed(1) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="end">$') + (v >= 1000 ? v / 1000 + 'k' : v) + '</text>'); });
    // halvings
    HALVINGS.concat([NEXT_HALVING]).forEach((hv, k) => { const px = xd(dn(hv)), fut = k === HALVINGS.length; g.push('<line x1="' + px.toFixed(1) + '" x2="' + px.toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="' + C.halv + '" stroke-opacity=".7" stroke-dasharray="' + (fut ? '2 5' : '4 3') + '"/><text x="' + (px + 3).toFixed(1) + '" y="' + (T + 10) + '" fill="' + C.halv + '" font-size="10">H' + (fut ? '?' : '') + '</text>'); });
    // projected windows: the low (only while it is not past) and the next high
    if(P){
      if(P.bottom.status !== 'past'){ const a = xd(dn(P.bottom.from)), b = xd(dn(P.bottom.to)); g.push('<rect x="' + a.toFixed(1) + '" y="' + y(P.bottom.pHi).toFixed(1) + '" width="' + Math.max(3, b - a).toFixed(1) + '" height="' + (y(P.bottom.pLo) - y(P.bottom.pHi)).toFixed(1) + ('" fill="' + giC('rgba(69,212,131,.14)') + '" stroke="') + C.bot + '" stroke-dasharray="3 3"/>'); }
      if(P.nextTop){ const a = xd(dn(P.nextTop.from)), b = xd(dn(P.nextTop.to)); g.push('<rect x="' + a.toFixed(1) + '" y="' + T + '" width="' + Math.max(4, b - a).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(255,101,119,.13)') + '"/><text x="') + ((a + b) / 2).toFixed(1) + '" y="' + (T + 24) + ('" fill="' + giC('#ff8a98') + '" font-size="10" text-anchor="middle">') + tr('สูงสุดรอบหน้า?', 'next high?') + '</text>'); }
    }
    // past +h boxes from every low (like a measuring box on a price chart)
    const boxFor = (from, p0, p1, d1, col, label) => { const a = xd(dn(from)), b = xd(d1), y0 = y(p0), y1 = y(p1);
      g.push('<rect x="' + a.toFixed(1) + '" y="' + Math.min(y0, y1).toFixed(1) + '" width="' + (b - a).toFixed(1) + '" height="' + Math.max(2, Math.abs(y1 - y0)).toFixed(1) + '" fill="' + col + '" fill-opacity=".16" stroke="' + col + '" stroke-opacity=".8"/>'
        + '<text x="' + ((a + b) / 2).toFixed(1) + '" y="' + (Math.min(y0, y1) - 4).toFixed(1) + '" fill="' + col + '" font-size="10" font-weight="700" text-anchor="middle">' + label + '</text>'); };
    S.cycles.forEach(c => { const r = c.r[h].btc; if(r == null) return; boxFor(c.bottom.date, c.bottom.p, c.bottom.p * (1 + r), dn(c.bottom.date) + h, r >= 0 ? C.bot : C.top, pct(r)); });
    // now: from the latest low, the range the last 3 cycles would give
    if(N && N.low && P.spans[h]){ const s = P.spans[h], a = xd(dn(N.low.date)), b = xd(dn(N.low.date) + h);
      if(s.done) boxFor(N.low.date, N.low.p, N.low.p * (1 + s.actual), dn(N.low.date) + h, s.actual >= 0 ? C.bot : C.top, pct(s.actual));
      else if(s.pHi != null){ const yHi = y(s.pHi), yLo = y(s.pLo), yM = y(s.pMed);
        g.push('<rect x="' + a.toFixed(1) + '" y="' + yHi.toFixed(1) + '" width="' + (b - a).toFixed(1) + '" height="' + (yLo - yHi).toFixed(1) + ('" fill="' + giC('rgba(76,201,240,.14)') + '" stroke="') + C.proj + '" stroke-dasharray="4 3"/>'
          + '<line x1="' + a.toFixed(1) + '" x2="' + b.toFixed(1) + '" y1="' + yM.toFixed(1) + '" y2="' + yM.toFixed(1) + '" stroke="' + C.proj + '" stroke-width="1.5"/>'
          + '<text x="' + ((a + b) / 2).toFixed(1) + '" y="' + (yHi - 4).toFixed(1) + '" fill="' + C.proj + '" font-size="10" font-weight="700" text-anchor="middle">' + usdK(s.pLo) + '–' + usdK(s.pHi) + '</text>');
      } }
    // price line
    let d = '', pen = false; vals.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; });
    g.push('<path d="' + d + '" fill="none" stroke="' + C.btc + '" stroke-width="1.6"/>');
    // highs ▲ and lows ▼
    const mark = (pt, top) => { if(!pt) return; const px = xd(dn(pt.date)), py = y(pt.p);
      g.push(top ? '<path d="M' + px.toFixed(1) + ' ' + (py - 5).toFixed(1) + 'l-5 -9h10z" fill="' + C.top + ('" stroke="' + giC('#0b1020') + '" stroke-width="1"/><text x="') + px.toFixed(1) + '" y="' + (py - 17).toFixed(1) + ('" fill="' + giC('#ff8a98') + '" font-size="10" text-anchor="middle">') + usdK(pt.p) + '</text>'
        : '<path d="M' + px.toFixed(1) + ' ' + (py + 5).toFixed(1) + 'l-5 9h10z" fill="' + C.bot + ('" stroke="' + giC('#0b1020') + '" stroke-width="1"/><text x="') + px.toFixed(1) + '" y="' + (py + 26).toFixed(1) + ('" fill="' + giC('#7fe3a8') + '" font-size="10" text-anchor="middle">') + usdK(pt.p) + '</text>'); };
    S.cycles.forEach(c => { mark(c.prevTop, true); mark(c.bottom, false); });
    if(N){ mark(N.top, true); mark(N.low, false); const px = xd(dn(S.last)); g.push('<line x1="' + px.toFixed(1) + '" x2="' + px.toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#eef3ff') + '" stroke-opacity=".5" stroke-dasharray="2 3"/>')); }
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('กราฟราคา BTC กับจุดสูงสุดและต่ำสุดของแต่ละรอบ และช่วงเวลาที่ฉายไปข้างหน้า', 'BTC price with each cycle\'s high and low, and the projected windows') + '">' + g.join('') + '</svg>';
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x, label: i => dm(ds(start + i * step)), bands: [],
      series: [{ name: 'BTC', color: C.btc, values: vals, y, fmt: usd }] });
  }

  // every cycle on one chart, counted in days from its high (or from its low)
  function cyOverlay(){
    const box = document.getElementById('cyOver'); if(!box) return;
    const D = DATA, N = S.now, fromTop = opt.anchor === 'top', h = opt.h;
    const maxD = fromTop ? 1500 : 1200, step = 7, n = Math.floor(maxD / step) + 1;
    const W = 900, H = 340, L = 52, R = 14, T = 14, B = 22;
    const x = i => L + (W - L - R) * i / (n - 1), xd = dd => L + (W - L - R) * dd / maxD;
    const idx = new Map(D.dates.map((d, i) => [d, i]));
    const line = (from, stop) => { const out = []; for(let i = 0; i < n; i++){ const dd = dn(from.date) + i * step, s = ds(dd); const j = idx.get(s); out.push(j != null && s <= S.last && (!stop || s <= stop) ? D.btc[j] / from.p : null); } return out; };
    const sets = S.cycles.map((c, k) => ({ name: (fromTop ? tr('จากสูงสุด ', 'From high ') + c.prevTop.date.slice(0, 4) : tr('จากต่ำสุด ', 'From low ') + c.bottom.date.slice(0, 4)), color: CYC[k], w: 1.5, op: c.early ? 0.55 : 0.9,
      values: line(fromTop ? c.prevTop : c.bottom, fromTop ? null : c.nextTop && ds(dn(c.nextTop.date) + 120)) }));
    if(N){ const a = fromTop ? N.top : N.low; if(a) sets.push({ name: tr('รอบนี้', 'This cycle'), color: C.btc, w: 3, op: 1, values: line(a) }); }
    const all = []; sets.forEach(s => s.values.forEach(v => { if(v != null) all.push(v); }));
    const lo = Math.log(Math.min.apply(null, all) * 0.85), hi = Math.log(Math.max.apply(null, all) * 1.15), y = v => T + (H - T - B) * (1 - (Math.log(v) - lo) / (hi - lo));
    const g = [];
    const lab = v => v < 1 ? '−' + Math.round((1 - v) * 100) + '%' : v === 1 ? '0%' : '×' + v;
    [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].forEach(v => { const py = y(v); if(py < T + 2 || py > H - B - 2) return; g.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + py.toFixed(1) + '" y2="' + py.toFixed(1) + '" stroke="' + (v === 1 ? giC('#3a4766') : giC('#24304a')) + '" stroke-dasharray="' + (v === 1 ? '' : '3 4') + '"/><text x="' + (L - 4) + '" y="' + (py + 3).toFixed(1) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="end">') + lab(v) + '</text>'); });
    g.push('<text x="' + (W - R) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="end">') + tr('วัน', 'days') + '</text>');
    for(let dd = 0; dd < maxD; dd += 100) if(dd % 200 === 0) g.push('<text x="' + xd(dd).toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + dd + '</text>');
    if(fromTop){ const R0 = S.R.topToBot, a = xd(R0.min), b = xd(R0.max);
      g.push('<rect x="' + a.toFixed(1) + '" y="' + T + '" width="' + Math.max(3, b - a).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(69,212,131,.12)') + '"/><text x="') + ((a + b) / 2).toFixed(1) + '" y="' + (T + 10) + ('" fill="' + giC('#7fe3a8') + '" font-size="10" text-anchor="middle">') + tr('ช่วงที่เคยเป็นจุดต่ำสุด', 'where lows came') + '</text>');
      const R1 = S.R, c = xd(R1.topToBot.min + R1.botToTop.min), e = xd(Math.min(maxD, R1.topToBot.max + R1.botToTop.max));
      if(c < W - R) g.push('<rect x="' + c.toFixed(1) + '" y="' + T + '" width="' + Math.max(3, e - c).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(255,101,119,.1)') + '"/>'));
    } else {
      [h].forEach(dd => { const px = xd(dd); g.push('<line x1="' + px.toFixed(1) + '" x2="' + px.toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="' + C.proj + '" stroke-dasharray="4 3"/><text x="' + (px + 3).toFixed(1) + '" y="' + (T + 10) + '" fill="' + C.proj + '" font-size="10">' + h + tr(' วัน', ' d') + '</text>'); });
      const R1 = S.R.botToTop, a = xd(R1.min), b = xd(Math.min(maxD, R1.max));
      if(a < W - R) g.push('<rect x="' + a.toFixed(1) + '" y="' + T + '" width="' + Math.max(3, b - a).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(255,101,119,.12)') + '"/>'));
    }
    sets.forEach(s => { let d = '', pen = false; s.values.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1); pen = true; });
      g.push('<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="' + s.w + '" stroke-opacity="' + s.op + '"/>'); });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('ราคา BTC ของทุกรอบ นับวันจากจุดเริ่มเดียวกัน', 'BTC price of every cycle, counted in days from the same starting point') + '">' + g.join('') + '</svg>';
    const leg = document.getElementById('cyOverLeg');
    if(leg) leg.innerHTML = sets.map(s => '<span><i style="background:' + s.color + (s.w > 2 ? ';height:4px' : '') + '"></i>' + s.name + '</span>').join('')
      + (fromTop ? ('<span><i style="background:' + giC('rgba(69,212,131,.35)') + ';height:10px"></i>') + tr('ช่วงที่ 3 รอบก่อนเจอจุดต่ำสุด', 'where the last 3 lows came') + ('</span><span><i style="background:' + giC('rgba(255,101,119,.3)') + ';height:10px"></i>') + tr('ช่วงที่เคยเจอจุดสูงสุดใหม่', 'where new highs came') + '</span>'
        : '<span><i style="background:' + C.proj + '"></i>' + tr('ระยะที่เลือก', 'chosen span') + ('</span><span><i style="background:' + giC('rgba(255,101,119,.3)') + ';height:10px"></i>') + tr('ช่วงที่เคยเจอจุดสูงสุดใหม่', 'where new highs came') + '</span>');
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x, bands: [],
      label: i => tr('วันที่ ' + (i * step) + ' นับจาก' + (fromTop ? 'จุดสูงสุด' : 'จุดต่ำสุด'), 'Day ' + (i * step) + ' from the ' + (fromTop ? 'high' : 'low')),
      series: sets.map(s => ({ name: s.name, color: s.color, values: s.values, y, fmt: v => pct(v - 1) })) });
  }

  function cyCycleTable(){
    const t = document.getElementById('cyCycles'); if(!t) return;
    const N = S.now, R = S.R, rr = (a, f) => a ? f(a.min) + ' – ' + f(a.max) : '–';
    const row = c => '<tr' + (c.early ? ' class="hr-none"' : '') + '><td><b style="color:' + CYC[c.k] + '">' + cname(c) + '</b>' + (c.early ? '<small>' + tr('ไม่นับ (ตลาดยังเล็ก)', 'not used (tiny market)') + '</small>' : '') + '</td>'
      + '<td>' + usd(c.prevTop.p) + '<small>' + dm(c.prevTop.date) + '</small></td>'
      + '<td>' + usd(c.bottom.p) + '<small>' + dm(c.bottom.date) + '</small></td>'
      + '<td class="neg">' + pct(c.drop) + '</td><td><b>' + days(c.topToBot) + '</b></td>'
      + '<td>' + (c.nextTop ? usd(c.nextTop.p) + '<small>' + dm(c.nextTop.date) + '</small>' : '–') + '</td>'
      + '<td><b>' + (c.botToTop != null ? days(c.botToTop) : '–') + '</b>' + (c.botToTop != null ? '<small>' + yrs(c.botToTop) + '</small>' : '') + '</td>'
      + '<td class="pos">' + (c.gain != null ? times(c.gain) : '–') + '</td>'
      + '<td>' + (c.halvToTop != null ? days(c.halvToTop) : '–') + '<small>halving ' + dm(c.halving) + '</small></td></tr>';
    t.innerHTML = '<thead><tr><th>' + tr('รอบ', 'Cycle') + '</th><th>' + tr('จุดสูงสุดเดิม', 'Previous high') + '</th><th>' + tr('จุดต่ำสุด', 'Low') + '</th><th>' + tr('ลงไป', 'Fall') + '</th><th>' + tr('สูงสุด → ต่ำสุด', 'High → low') + '</th><th>' + tr('จุดสูงสุดใหม่', 'Next high') + '</th><th>' + tr('ต่ำสุด → สูงสุดใหม่', 'Low → next high') + '</th><th>' + tr('ขึ้นมา', 'Rise') + '</th><th>' + tr('Halving → สูงสุดใหม่', 'Halving → next high') + '</th></tr></thead><tbody>'
      + S.cycles.map(row).join('')
      + (N ? '<tr class="cy-now"><td><b style="color:' + C.btc + '">' + tr('รอบนี้', 'This cycle') + '</b><small>' + tr('ยังไม่จบ', 'still running') + '</small></td><td>' + usd(N.top.p) + '<small>' + dm(N.top.date) + '</small></td>'
        + '<td>' + (N.low ? usd(N.low.p) + '<small>' + tr('ต่ำสุดถึงตอนนี้ ', 'lowest so far, ') + dm(N.low.date) + '</small>' : '–') + '</td><td class="neg">' + pct(N.lowDrop) + '</td>'
        + '<td>' + (N.low ? days(dn(N.low.date) - dn(N.top.date)) : '–') + '<small>' + tr('ผ่านมาแล้ว ', 'so far ') + days(N.dayFromTop) + '</small></td>'
        + '<td class="hr-why">' + tr('ยังไม่ถึง', 'not yet') + '</td><td class="hr-why">' + tr('ยังไม่ถึง', 'not yet') + '</td><td class="hr-why">–</td><td class="hr-why">' + tr('halving ครั้งหน้า ราว ', 'next halving about ') + my(NEXT_HALVING) + '</td></tr>' : '')
      + '<tr class="bt-normal"><td><b>' + tr('ช่วงของ 3 รอบล่าสุด', 'Range, last 3 cycles') + '</b><small>' + tr('ใช้ฉายไปข้างหน้า', 'used for the projection') + '</small></td><td></td><td></td><td>' + rr(R.drop, pct) + '</td><td><b>' + rr(R.topToBot, v => v) + tr(' วัน', ' days') + '</b></td><td></td><td><b>' + rr(R.botToTop, v => v.toLocaleString('en-US')) + tr(' วัน', ' days') + '</b></td><td>' + rr(R.gain, times) + '</td><td>' + rr(R.halvToTop, v => v) + tr(' วัน', ' days') + '</td></tr></tbody>';
  }

  // returns h days after each low, BTC / S&P 500 / gold
  function cySpanTable(){
    const t = document.getElementById('cySpanTbl'); if(!t || !S) return;
    const as = ASSETS.filter(on), h = opt.h, N = S.now;
    if(!as.length){ t.innerHTML = window.btNoAsset ? window.btNoAsset() : ''; return; }
    const cell = v => v == null ? '<td class="hr-why">–</td>' : '<td class="' + cls(v) + '">' + pct(v) + '</td>';
    const rg = k => { const r = S.R.span[h][k]; return r ? '<td><b class="' + cls(r.med) + '">' + pct(r.med) + '</b><small>' + pct(r.min) + tr(' ถึง ', ' to ') + pct(r.max) + '</small></td>' : '<td class="hr-why">–</td>'; };
    t.innerHTML = '<thead><tr><th>' + tr('เริ่มนับจาก', 'Starting from') + '<small>' + tr('ราคาเปลี่ยนไปเท่าไร อีก ', 'change ') + slab(h) + tr('', ' later') + '</small></th>' + as.map(k => '<th style="color:' + C[k] + '">' + NAME[k] + '</th>').join('') + '</tr></thead><tbody>'
      + S.cycles.map(c => '<tr' + (c.early ? ' class="hr-none"' : '') + '><td><b style="color:' + CYC[c.k] + '">' + tr('จุดต่ำสุด BTC ', 'BTC low, ') + dm(c.bottom.date) + '</b><small>' + usd(c.bottom.p) + ' → ' + tr('ถึง ', '') + dm(ds(dn(c.bottom.date) + h)) + (c.early ? tr(' · ไม่นับ', ' · not used') : '') + '</small></td>' + as.map(k => cell(c.r[h][k])).join('') + '</tr>').join('')
      + '<tr class="bt-normal"><td><b>' + tr('ค่ากลางของ 3 รอบล่าสุด', 'Median, last 3 cycles') + '</b><small>' + tr('ตัวเล็ก = แย่สุด ถึง ดีสุด', 'small = worst to best') + '</small></td>' + as.map(rg).join('') + '</tr>'
      + (N && N.low ? '<tr class="cy-now"><td><b style="color:' + C.btc + '">' + tr('รอบนี้: จุดต่ำสุดล่าสุด ', 'This cycle: latest low, ') + dm(N.low.date) + '</b><small>' + usd(N.low.p) + ' → ' + tr('ถึง ', '') + dm(ds(dn(N.low.date) + h)) + '</small></td>'
        + as.map(k => N.dayFromLow >= h ? cell(N.r[h][k]) : '<td class="hr-why">' + tr('อีก ' + (h - N.dayFromLow) + ' วัน', 'in ' + (h - N.dayFromLow) + ' days') + '</td>').join('') + '</tr>' : '') + '</tbody>';
  }

  function cyPoints(){
    const el = document.getElementById('cyPoints'); if(!el) return;
    const R = S.R, N = S.now, ref = S.ref, pts = [], y4 = c => c.bottom.date.slice(0, 4);
    pts.push(tr('จากจุดสูงสุดลงไปถึงจุดต่ำสุดใช้เวลาใกล้กันมาก: ' + ref.map(c => y4(c) + ' ' + c.topToBot + ' วัน').join(' · ') + ' (ราว 1 ปี)',
      'From high down to low took a very similar time: ' + ref.map(c => y4(c) + ' ' + c.topToBot + ' days').join(' · ') + ' (about a year).'));
    pts.push(tr('จากจุดต่ำสุดขึ้นไปถึงจุดสูงสุดใหม่ก็ใกล้กันมาก: ' + ref.map(c => y4(c) + ' ' + c.botToTop.toLocaleString('en-US') + ' วัน').join(' · ') + ' (ราว ' + yrs(R.botToTop.med) + ')',
      'From low up to the next high was also very similar: ' + ref.map(c => y4(c) + ' ' + c.botToTop.toLocaleString('en-US') + ' days').join(' · ') + ' (about ' + yrs(R.botToTop.med) + ').'));
    pts.push(tr('จาก halving ถึงจุดสูงสุดใหม่: ' + ref.map(c => c.halving.slice(0, 4) + ' ' + c.halvToTop + ' วัน').join(' · ') + ' halving ครั้งหน้าน่าจะราว ' + my(NEXT_HALVING),
      'From halving to the next high: ' + ref.map(c => c.halving.slice(0, 4) + ' ' + c.halvToTop + ' days').join(' · ') + '. The next halving is expected around ' + my(NEXT_HALVING) + '.'));
    pts.push(tr('แต่ขนาดของรอบเล็กลงเรื่อย ๆ: ขึ้นจากจุดต่ำสุด ' + ref.map(c => times(c.gain)).join(' → ') + ' และลงจากจุดสูงสุด ' + ref.map(c => pct(c.drop)).join(' → ') + ' เวลาซ้ำเดิมได้ดีกว่าขนาด',
      'But each cycle is smaller: the rise from the low went ' + ref.map(c => times(c.gain)).join(' → ') + ' and the fall from the high ' + ref.map(c => pct(c.drop)).join(' → ') + '. Timing has repeated better than size.'));
    if(N && N.low){
      const past = N.dayFromTop > R.topToBot.max;
      pts.push(past ? tr('รอบนี้ผ่านจุดสูงสุดมา ' + N.dayFromTop + ' วัน เลยช่วง ' + R.topToBot.min + '–' + R.topToBot.max + ' วันที่เคยเจอจุดต่ำสุดแล้ว ต่ำสุดตอนนี้ ' + usd(N.low.p) + ' (' + pct(N.lowDrop) + ') ลงน้อยกว่ารอบก่อนมาก จะเป็นจุดต่ำสุดจริงหรือยังต้องรอดู',
          'This cycle is ' + N.dayFromTop + ' days past its high, beyond the ' + R.topToBot.min + '–' + R.topToBot.max + ' days where lows came before. The lowest so far, ' + usd(N.low.p) + ' (' + pct(N.lowDrop) + '), is a much smaller fall than before; whether it is the real low is still open.')
        : tr('รอบนี้ผ่านจุดสูงสุดมา ' + N.dayFromTop + ' วัน ถ้าเป็นแบบ 3 รอบก่อน จุดต่ำสุดจะอยู่ราว ' + dm(S.proj.bottom.from) + ' – ' + dm(S.proj.bottom.to),
          'This cycle is ' + N.dayFromTop + ' days past its high. If it follows the last 3, the low would come around ' + dm(S.proj.bottom.from) + ' – ' + dm(S.proj.bottom.to) + '.'));
    }
    const s210 = R.span[210].btc, s427 = R.span[427].btc;
    if(s210 && s427) pts.push(tr('หลังจุดต่ำสุด 210 วัน BTC ขึ้น ' + pct(s210.min) + ' ถึง ' + pct(s210.max) + ' และ 427 วัน ขึ้น ' + pct(s427.min) + ' ถึง ' + pct(s427.max) + ' ทุก 3 รอบเป็นบวก',
      '210 days after the low BTC was up ' + pct(s210.min) + ' to ' + pct(s210.max) + ', and 427 days after, up ' + pct(s427.min) + ' to ' + pct(s427.max) + '. All 3 cycles were positive.'));
    pts.push(tr('⚠️ มีให้ดูแค่ 3 รอบ และวันที่เป็นจุดต่ำสุดรู้ได้ก็ต่อเมื่อผ่านไปแล้ว ใช้เป็นภาพประกอบ ไม่ใช่สัญญาณซื้อขาย',
      '⚠️ Only 3 cycles, and a low is only known after the fact. Use this as context, not as a trading signal.'));
    el.innerHTML = pts.map(s => '<li>' + s + '</li>').join('');
  }

  // Binance BTCUSDT daily candles since the 2024 halving (one page of 1,000), for this cycle's
  // intraday high / low and today's price
  async function cyLive(){
    const start = Date.UTC(2024, 3, 20);
    for(const host of ['https://api.binance.com', 'https://data-api.binance.vision']){
      const ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl ? setTimeout(() => ctl.abort(), 12000) : 0;
      try{
        const r = await fetch(host + '/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000&startTime=' + start, ctl ? { signal: ctl.signal } : {});
        if(!r.ok) throw new Error('HTTP ' + r.status);
        const rows = await r.json(), out = cyParseKlines(rows);
        if(out.length > 300) return out;
      }catch(e){}
      finally{ clearTimeout(t); }
    }
    return null;
  }
  function cyParseKlines(rows){
    return (Array.isArray(rows) ? rows : []).map(k => ({ date: new Date(+k[0]).toISOString().slice(0, 10), h: +k[2], l: +k[3], c: +k[4] }))
      .filter(k => k.h > 0 && k.l > 0 && k.c > 0);
  }

  let started = false, HASH = null, liveAt = 0, refreshing = false;
  const REFRESH_MS = 5 * 60e3;
  window.btCycleActivate = async function(){
    if(started) return; started = true;
    try{
      if(!window.btHashLoad) throw new Error('no loader');
      const [D, live] = await Promise.all([window.btHashLoad(), cyLive().catch(() => null)]);
      HASH = D; liveAt = Date.now(); cyRender(D, live);
      // keep this cycle's price, high and low fresh while the page stays open
      const due = () => HASH && !refreshing && !(document.visibilityState === 'hidden') && Date.now() - liveAt >= REFRESH_MS;
      const refresh = async () => { if(!due()) return; refreshing = true;
        try{ const lv = await cyLive(); if(lv){ liveAt = Date.now(); cyRender(HASH, lv); } }catch(e){} finally{ refreshing = false; } };
      setInterval(refresh, 60e3);
      if(document.addEventListener) document.addEventListener('visibilitychange', refresh);
    }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('cyStatus');
      if(s) s.textContent = tr('ดึงราคา BTC ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the BTC price. Open this tab again to retry.');
    }
  };
  window.__cyTest = { cyRender, cyStats, cyParseKlines, view, opt };
})();
