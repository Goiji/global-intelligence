(function(){
  // ---------- Fed first move backtest: S&P 500, gold and BTC after the first hike / first cut of each cycle ----------
  // Monthly data from /.netlify/functions/fed-cycles (loaded when the Backtest tab is first opened).
  // Return over h months = average price of the month h months after the move ÷ average price of the
  // move's month − 1, the same way as the X post that prompted this section. Cuts are split by whether
  // a US recession (NBER) was under way or started within 12 months of the cut. The baseline is every
  // month since 1980 measured the same way (BTC: every month since its data starts).
  const FC_H = [3, 6, 12], FC_REC = 12, BASE_FROM = '1980-01';
  const ASSETS = ['spx', 'gold', 'btc'];

  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const tally = a => { const r = a.filter(x => x != null); return { n: r.length, up: r.filter(x => x > 0).length, med: median(r), worst: r.length ? Math.min.apply(null, r) : null, best: r.length ? Math.max.apply(null, r) : null }; };

  // D: the fed-cycles payload → each event with its returns, and the group / baseline tallies
  function fcStats(D){
    const M = D.months, n = M.length, idx = new Map(M.map((m, i) => [m, i]));
    const lastFull = D.partial ? n - 2 : n - 1;   // a month still running is never the end of a result
    const fwd = (a, i, h) => a && i + h <= lastFull && a[i] != null && a[i + h] != null ? a[i + h] / a[i] - 1 : null;
    const ev = D.events.slice().sort((a, b) => a.month < b.month ? -1 : 1).filter(e => e.month >= BASE_FROM && idx.has(e.month)).map(e => {
      const i = idx.get(e.month), r = {};
      ASSETS.forEach(k => { r[k] = {}; FC_H.forEach(h => { r[k][h] = fwd(D[k], i, h); }); });
      let rec = null;
      // a recession under way or starting within FC_REC months; unknown while that window is still open
      if(D.rec){ const w = D.rec.slice(i, i + FC_REC + 1); rec = w.some(v => v === 1) ? true : i + FC_REC < n && D.rec[i + FC_REC] != null ? false : null; }
      const y2 = D.y2 && i >= 6 && D.y2[i] != null && D.y2[i - 6] != null ? D.y2[i] - D.y2[i - 6] : null;
      return { month: e.month, date: e.date || null, type: e.type, i, r, rec, y2, ff: D.ff[i], full: i + 12 <= lastFull };
    });
    const grp = (test, k, h) => tally(ev.filter(test).map(e => e.r[k][h]));
    const G = { hike: e => e.type === 'hike', cutNo: e => e.type === 'cut' && e.rec === false, cutRec: e => e.type === 'cut' && e.rec === true, cut: e => e.type === 'cut' };
    const out = { ev, groups: {}, base: {}, from: {}, lastFull: M[lastFull], first: M[0] };
    ASSETS.forEach(k => {
      const a = D[k]; if(!a || !a.some(v => v != null)) return;
      const s = Math.max(idx.get(BASE_FROM) || 0, a.findIndex(v => v != null));
      out.from[k] = M[s];
      out.groups[k] = {}; Object.keys(G).forEach(g => { out.groups[k][g] = {}; FC_H.forEach(h => { out.groups[k][g][h] = grp(G[g], k, h); }); });
      out.base[k] = {}; FC_H.forEach(h => { const f = []; for(let i = s; i < n; i++) f.push(fwd(a, i, h)); out.base[k][h] = tally(f); });
    });
    const last = ev[ev.length - 1];
    out.now = last ? { ev: last, ff: D.latest && D.latest.ff, target: D.latest && D.latest.target } : null;
    return out;
  }
  window.fcStats = fcStats;   // tests

  async function fcLoad(){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 25000);
    try{
      const r = await fetch('/.netlify/functions/fed-cycles?v=2', { signal: ctrl.signal });
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if(!d || !Array.isArray(d.months) || d.months.length < 400 || !Array.isArray(d.ff) || !Array.isArray(d.events) || d.events.length < 10) throw new Error('bad payload');
      return d;
    }finally{ clearTimeout(t); }
  }

  const tr = window.tr || ((th) => th);
  const pct = (x, d) => { if(x == null) return '–'; const t = (x * 100).toFixed(d == null ? 0 : d); return +t === 0 ? '0%' : (x > 0 ? '+' : '') + t + '%'; };
  const cls = x => x == null ? '' : x < 0 ? 'neg' : 'pos';
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const my = s => { const [y, m] = s.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString(loc, { month: 'short', year: 'numeric' }); };
  const pp = x => x == null ? '–' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(2) + tr(' จุด%', ' pts');
  const usd = x => x >= 100 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + x.toFixed(2);
  const C = { spx: giC('#d4b26a'), gold: giC('#fff176'), btc: giC('#f7931a'), ff: giC('#ff8a65'), hike: giC('#ff6577'), cut: giC('#45d483') };
  const NAME = { spx: 'S&P 500', gold: tr('ทองคำ', 'Gold'), btc: 'BTC' };
  const hlab = h => h + tr(' เดือน', h === 1 ? ' month' : ' months');
  const typ = e => e.type === 'hike' ? tr('▲ ขึ้นดอกเบี้ยครั้งแรก', '▲ First hike') : tr('▼ ลดดอกเบี้ยครั้งแรก', '▼ First cut');

  const view = { spx: true, gold: true, btc: true };
  const opt = { h: 12 };
  let DATA = null, STATS = null, tog = null;
  const has = k => !!(STATS && STATS.groups[k]);
  const on = k => view[k] && has(k);

  function fcRender(D){
    DATA = D; STATS = fcStats(D);
    const S = STATS, el = id => document.getElementById(id);
    if(!el('fcChart')) return;
    if(!tog && window.btToggles) tog = window.btToggles('fcToggles', view, fcDraw);
    if(tog) ASSETS.forEach(k => tog.avail(k, has(k), tr('ยังโหลดข้อมูล ' + NAME[k] + ' ไม่ได้', NAME[k] + ' data has not loaded')));
    const box = el('fcHorizon'), btns = box && box.querySelectorAll ? Array.from(box.querySelectorAll('button')) : [];
    const sync = () => btns.forEach(b => b.setAttribute('aria-pressed', String(+b.getAttribute('data-v') === opt.h)));
    btns.forEach(b => { b.onclick = () => { opt.h = +b.getAttribute('data-v'); sync(); fcDraw(); }; }); sync();

    const N = S.now;
    if(N && el('fcNow')){
      const e = N.ev, cur = e.type === 'cut' ? tr('รอบลดดอกเบี้ย', 'a cutting cycle') : tr('รอบขึ้นดอกเบี้ย', 'a hiking cycle');
      el('fcNow').innerHTML = '<div class="hr-now ' + (e.type === 'cut' ? 'ok' : 'cap') + '"><b>' + tr('ตอนนี้อยู่ใน', 'Now in ') + cur + tr(' ที่เริ่ม ', ' that began ') + my(e.month) + '</b><span>'
        + (N.target != null ? tr('ดอกเบี้ยนโยบาย Fed (เพดาน) ', 'Fed target (top of range) ') + N.target.toFixed(2) + '%' : tr('ดอกเบี้ย Fed เฉลี่ยเดือนล่าสุด ', 'Fed funds, latest month ') + (N.ff != null ? N.ff.toFixed(2) + '%' : '–'))
        + (e.full ? '' : tr(' · รอบนี้ยังไม่ครบ 12 เดือน จึงยังไม่นับในผล 12 เดือน', ' · this cycle is not 12 months old yet, so it is left out of the 12-month results'))
        + '</span></div>';
    }
    el('fcNote').innerHTML = tr('วันที่เริ่มรอบ: ประวัติการประชุม FOMC (ปี 1980–81 ใช้การปรับอัตราส่วนลดของ Fed เพราะช่วงนั้น Fed ยังไม่ได้ประกาศเป้าดอกเบี้ย และไม่นับการขยับเล็ก ๆ 1/8 จุดในยุค 80) ตั้งแต่ปี 2009 หาเองจาก FRED DFEDTARU · ครั้งแรกของรอบ = การปรับดอกเบี้ยที่สวนทางกับครั้งก่อนหน้า · ผลตอบแทน = ราคาเฉลี่ยของเดือนที่อีก 3, 6 หรือ 12 เดือน ÷ ราคาเฉลี่ยของเดือนที่ Fed ขยับ − 1 · ไม่รวมเงินปันผล · S&P 500: Yahoo ^GSPC · ทองคำ: ราคาลอนดอนเฉลี่ยรายเดือนจาก datahub.io · BTC: blockchain.com ตั้งแต่ ' + (S.from.btc ? S.from.btc.slice(0, 4) : '2010') + ' · มี recession = เศรษฐกิจสหรัฐถดถอยอยู่แล้ว หรือเริ่มถดถอยภายใน ' + FC_REC + ' เดือนหลังลดดอก (NBER ผ่าน FRED USREC) · 2Y = บอนด์ยิลด์ 2 ปี (FRED GS2) เปลี่ยนไปเท่าไรใน 6 เดือนก่อน Fed ขยับ · ทุกเดือน = เริ่มนับจากทุกเดือนตั้งแต่ ม.ค. 1980 ด้วยวิธีเดียวกัน · รอบที่ยังไม่ครบระยะเวลาแสดงเป็น – และไม่นับในผล · แนวคิดจากโพสต์บน X แต่คำนวณเองจากข้อมูลข้างต้น ตัวเลขจึงอาจต่างจากต้นฉบับ · อดีตไม่ได้บอกอนาคต',
      'Cycle start dates: FOMC history (1980–81 use the Fed\'s discount-rate changes, since the Fed did not announce a rate target then; tiny 1/8-point tweaks in the 1980s are not counted); from 2009 found in FRED DFEDTARU · First move of a cycle = a rate change opposite to the one before it · Return = average price of the month 3, 6 or 12 months later ÷ average price of the month the Fed moved − 1 · Price only, no dividends · S&P 500: Yahoo ^GSPC · Gold: London price, monthly average, from datahub.io · BTC: blockchain.com since ' + (S.from.btc ? S.from.btc.slice(0, 4) : '2010') + ' · With recession = a US recession was under way or began within ' + FC_REC + ' months of the cut (NBER, via FRED USREC) · 2Y = how much the 2-year Treasury yield (FRED GS2) moved in the 6 months before the Fed\'s move · Every month = starting from every month since Jan 1980, measured the same way · Cycles that have not reached a horizon show – and are left out · Idea from a post on X, computed here from the data above, so the numbers can differ from the post · The past does not predict the future');
    fcDraw();
  }

  function fcDraw(){ fcSummary(); fcChart(); fcTable(); fcPoints(); }

  // groups × assets for the chosen horizon
  function fcSummary(){
    const t = document.getElementById('fcSum'); if(!t) return;
    const as = ASSETS.filter(on), h = opt.h;
    if(!as.length){ t.innerHTML = '<tbody><tr><td class="hr-why">' + tr('เปิด S&P 500, ทองคำ หรือ BTC ด้านบนเพื่อดูผลตอบแทน', 'Turn on the S&P 500, gold or BTC above to see returns') + '</td></tr></tbody>'; return; }
    const cell = g => !g || !g.n ? '<td class="hr-why">' + tr('ยังไม่มีรอบ', 'no cycle yet') + '</td>'
      : '<td class="' + cls(g.med) + '">' + pct(g.med, 1) + '<small>' + tr('บวก ', 'up ') + g.up + '/' + g.n + tr(' รอบ', ' cycles') + '</small></td>';
    const row = (label, sub, key, base) => '<tr' + (base ? ' class="bt-normal"' : '') + '><td><b>' + label + '</b><small>' + sub + '</small></td>'
      + as.map(k => { if(base){ const b = STATS.base[k][h]; return '<td class="' + cls(b.med) + '">' + pct(b.med, 1) + '<small>' + tr('บวก ', 'up ') + Math.round(b.up / b.n * 100) + '% ' + tr('ของ ', 'of ') + b.n + tr(' เดือน', ' months') + '</small></td>'; }
        return cell(STATS.groups[k][key][h]); }).join('') + '</tr>';
    t.innerHTML = '<thead><tr><th>' + tr('เริ่มนับจาก', 'Starting from') + '<small>' + tr('ค่ากลางของผลตอบแทน อีก ', 'median return, ') + hlab(h) + tr('', ' later') + '</small></th>'
      + as.map(k => '<th style="color:' + C[k] + '">' + NAME[k] + (k === 'btc' ? '<small>' + tr('ตั้งแต่ ', 'since ') + STATS.from.btc.slice(0, 4) + '</small>' : '') + '</th>').join('') + '</tr></thead><tbody>'
      + row(tr('▲ ขึ้นดอกเบี้ยครั้งแรกของรอบ', '▲ First hike of a cycle'), tr('Fed เริ่มขึ้นดอกเบี้ย', 'the Fed starts raising rates'), 'hike')
      + row(tr('▼ ลดดอกครั้งแรก ไม่มี recession', '▼ First cut, no recession'), tr('ลดเพื่อประคองเศรษฐกิจที่ยังโตอยู่', 'cutting while the economy keeps growing'), 'cutNo')
      + row(tr('▼ ลดดอกครั้งแรก มี recession', '▼ First cut, with recession'), tr('เศรษฐกิจถดถอยอยู่แล้ว หรือถดถอยตามมาภายใน ' + FC_REC + ' เดือน', 'a recession under way or within ' + FC_REC + ' months'), 'cutRec')
      + row(tr('▼ ลดดอกครั้งแรก ทั้งหมด', '▼ Every first cut'), tr('รวมสองแบบด้านบน', 'both kinds above'), 'cut')
      + row(tr('ทุกเดือน (ไว้เทียบ)', 'Every month (to compare)'), tr('ซื้อเดือนไหนก็ได้ตั้งแต่ปี 1980', 'buying in any month since 1980'), null, true) + '</tbody>';
  }

  function fcChart(){
    const D = DATA, S = STATS, box = document.getElementById('fcChart'); if(!box) return;
    const i0 = Math.max(0, D.months.indexOf(BASE_FROM)), M = D.months.slice(i0), n = M.length;
    const W = 900, H = 380, L = 46, R = 50, T = 18, B = 22;
    const x = i => L + (W - L - R) * i / (n - 1);
    const ff = D.ff.slice(i0), hi = Math.ceil(Math.max.apply(null, ff.filter(v => v != null)) / 2) * 2;
    const yF = v => T + (H - T - B) * (hi - v) / hi;
    const cut = a => a ? a.slice(i0) : null;
    const logScale = arr => { const v = arr.filter(z => z != null); const a = Math.log(Math.min.apply(null, v) * 0.85), b = Math.log(Math.max.apply(null, v) * 1.08); return z => T + (H - T - B) * (1 - (Math.log(z) - a) / (b - a)); };
    const ser = {}; ASSETS.forEach(k => { if(has(k)){ const a = cut(D[k]); ser[k] = { a, y: logScale(a) }; } });
    const g = [];
    // recessions
    if(D.rec){ const rc = cut(D.rec); let s = -1; for(let i = 0; i <= n; i++){ const r = i < n && rc[i] === 1; if(r && s < 0) s = i; if(!r && s >= 0){ g.push('<rect x="' + x(s).toFixed(1) + '" y="' + T + '" width="' + Math.max(2, x(i - 1) - x(s)).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(142,155,181,.16)') + '"/>')); s = -1; } } }
    M.forEach((m, i) => { if(m.slice(5) === '01' && +m.slice(0, 4) % 5 === 0) g.push('<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#1b2540') + '"/><text x="') + x(i).toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + m.slice(0, 4) + '</text>'); });
    for(let v = 0; v <= hi; v += hi > 12 ? 4 : 2) g.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yF(v).toFixed(1) + '" y2="' + yF(v).toFixed(1) + ('" stroke="' + giC('#24304a') + '" stroke-dasharray="3 4"/><text x="') + (W - R + 4) + '" y="' + (yF(v) + 3).toFixed(1) + '" fill="' + C.ff + '" font-size="10">' + v + '%</text>');
    const path = (arr, fy) => { let d = '', pen = false; arr.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + fy(v).toFixed(1); pen = true; }); return d; };
    ['spx', 'gold', 'btc'].filter(on).forEach(k => g.push('<path d="' + path(ser[k].a, ser[k].y) + '" fill="none" stroke="' + C[k] + '" stroke-width="1.5" stroke-opacity=".9"/>'));
    g.push('<path d="' + path(ff, yF) + '" fill="none" stroke="' + C.ff + '" stroke-width="2.2"/>');
    // first moves: ▲ hike above the rate line, ▼ cut below it
    S.ev.forEach(e => { const i = e.i - i0; if(i < 0 || i >= n || ff[i] == null) return; const px = x(i), py = yF(ff[i]);
      g.push(e.type === 'hike'
        ? '<path d="M' + px.toFixed(1) + ' ' + (py - 15).toFixed(1) + 'l-5.5 9h11z" fill="' + C.hike + ('" stroke="' + giC('#0b1020') + '" stroke-width="1"/>')
        : '<path d="M' + px.toFixed(1) + ' ' + (py + 15).toFixed(1) + 'l-5.5 -9h11z" fill="' + C.cut + ('" stroke="' + giC('#0b1020') + '" stroke-width="1"/>')); });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('กราฟดอกเบี้ย Fed กับจุดที่เริ่มขึ้นและเริ่มลดดอกเบี้ย เทียบ S&P 500 ทองคำ และ BTC', 'Fed funds rate with the first hikes and cuts, against the S&P 500, gold and BTC') + '">' + g.join('') + '</svg>';

    const series = [{ name: tr('ดอกเบี้ย Fed', 'Fed funds'), color: C.ff, values: ff, y: yF, fmt: v => v.toFixed(2) + '%' }];
    ['spx', 'gold', 'btc'].filter(on).forEach(k => series.push({ name: NAME[k], color: C[k], values: ser[k].a, y: ser[k].y, fmt: k === 'spx' ? v => v.toLocaleString('en-US', { maximumFractionDigits: 0 }) : usd }));
    const evAt = new Map(S.ev.map(e => [e.i - i0, e]));
    const recBands = []; if(D.rec){ const rc = cut(D.rec); let s = -1; for(let i = 0; i <= n; i++){ const r = i < n && rc[i] === 1; if(r && s < 0) s = i; if(!r && s >= 0){ recBands.push({ from: s, to: i - 1, name: tr('เศรษฐกิจสหรัฐถดถอย (NBER)', 'US recession (NBER)') }); s = -1; } } }
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x, label: i => my(M[i]) + tr(' (เฉลี่ยทั้งเดือน)', ' (monthly average)'), bands: recBands, series,
      extra: i => { const e = evAt.get(i); return e ? '<div class="cr">' + typ(e) + '</div>' : ''; } });
  }

  function fcTable(){
    const t = document.getElementById('fcEvents'); if(!t) return;
    const as = ASSETS.filter(on), h = opt.h;
    const recTxt = e => e.type !== 'cut' ? '<td class="hr-why">–</td>' : e.rec === true ? '<td class="neg">' + tr('มี', 'yes') + '</td>' : e.rec === false ? '<td class="pos">' + tr('ไม่มี', 'no') + '</td>' : '<td class="hr-why">' + tr('ยังไม่รู้', 'too early') + '</td>';
    t.innerHTML = '<thead><tr><th>' + tr('เดือนที่ Fed ขยับ', 'Month the Fed moved') + '</th><th>' + tr('ดอกเบี้ย Fed', 'Fed funds') + '</th><th>' + tr('2Y ช่วง 6 เดือนก่อน', '2Y over the 6 months before') + '</th><th>Recession</th>'
      + as.map(k => '<th style="color:' + C[k] + '">' + NAME[k] + '<small>' + tr('อีก ', '') + hlab(h) + tr('', ' later') + '</small></th>').join('') + '</tr></thead><tbody>'
      + STATS.ev.slice().reverse().map(e => '<tr><td><b style="color:' + (e.type === 'hike' ? C.hike : C.cut) + '">' + typ(e) + '</b><small>' + my(e.month) + '</small></td>'
        + '<td>' + (e.ff != null ? e.ff.toFixed(2) + '%' : '–') + '</td>'
        + '<td>' + pp(e.y2) + '</td>' + recTxt(e)
        + as.map(k => { const v = e.r[k][h]; return v == null ? '<td class="hr-why">' + (DATA[k] && DATA[k][e.i] == null ? tr('ยังไม่มีข้อมูล', 'no data yet') : tr('ยังไม่ครบ', 'not yet')) + '</td>' : '<td class="' + cls(v) + '">' + pct(v, 1) + '</td>'; }).join('') + '</tr>').join('') + '</tbody>';
  }

  function fcPoints(){
    const el = document.getElementById('fcPoints'); if(!el) return;
    const S = STATS, pts = [], h = 12;
    if(has('spx')){
      const G = S.groups.spx, b = S.base.spx[h], f = g => pct(g.med, 1) + tr(' (บวก ' + g.up + '/' + g.n + ' รอบ)', ' (up in ' + g.up + ' of ' + g.n + ')');
      pts.push(tr('S&P 500 อีก 12 เดือน: หลังขึ้นดอกครั้งแรก ' + f(G.hike[h]) + ' · หลังลดดอกครั้งแรกที่ไม่มี recession ' + f(G.cutNo[h]) + ' · ที่มี recession ' + f(G.cutRec[h]) + ' · เทียบกับซื้อเดือนไหนก็ได้ ' + pct(b.med, 1) + ' (บวก ' + Math.round(b.up / b.n * 100) + '% ของเดือน)',
        'S&P 500 12 months on: after a first hike ' + f(G.hike[h]) + ' · after a first cut with no recession ' + f(G.cutNo[h]) + ' · with a recession ' + f(G.cutRec[h]) + ' · against any month ' + pct(b.med, 1) + ' (up in ' + Math.round(b.up / b.n * 100) + '% of months).'));
    }
    if(has('spx')){
      // is the recession split visible in the numbers? say what the data shows, not what the post found
      const G = S.groups.spx, gap = G.cutNo[h].med != null && G.cutRec[h].med != null ? (G.cutNo[h].med - G.cutRec[h].med) * 100 : null;
      const bad = S.ev.filter(e => e.type === 'cut' && e.r.spx[h] != null && e.r.spx[h] <= -0.05);
      const badTxt = bad.map(e => e.month.slice(0, 4) + ' ' + pct(e.r.spx[h], 0)).join(' · ');
      const allRec = bad.length && bad.every(e => e.rec === true);
      if(gap != null && gap >= 5) pts.push(tr('สิ่งที่ตัดสินคือ "ลดเพราะอะไร": ลดดอกตอนเศรษฐกิจยังโต ค่ากลางดีกว่ารอบที่มี recession ' + Math.round(gap) + ' จุด วันลดดอกครั้งแรกจึงไม่ใช่ก้นเสมอไป',
        'What matters is why the Fed cuts: cuts while the economy keeps growing beat cuts with a recession by ' + Math.round(gap) + ' points at the median. The first cut is not always the bottom.'));
      else if(bad.length) pts.push(tr('ค่ากลางของลดดอกสองแบบต่างกันไม่มาก แต่รอบที่หุ้นลงหนักหลังลดดอกครั้งแรก (' + badTxt + ')' + (allRec ? ' มาพร้อม recession ทุกรอบ' : '') + ' วันลดดอกครั้งแรกจึงไม่ใช่ก้นเสมอไป',
        'The two kinds of cut have similar medians, but the cycles where stocks fell hard after the first cut (' + badTxt + ')' + (allRec ? ' all came with a recession' : '') + '. The first cut is not always the bottom.'));
      const hb = S.ev.filter(e => e.type === 'hike' && e.r.spx[h] != null), hUp = hb.filter(e => e.r.spx[h] > 0).length;
      const lower = G.hike[h].med != null && G.hike[h].med < S.base.spx[h].med;
      if(hb.length) pts.push(tr('ขึ้นดอกครั้งแรกก็ไม่ใช่ยอดเสมอไป: อีก 12 เดือน S&P 500 ยังสูงกว่าเดิม ' + hUp + ' จาก ' + hb.length + ' รอบ' + (lower ? ' แต่ค่ากลางต่ำกว่าการซื้อเดือนไหนก็ได้' : ''),
        'The first hike is not always the top either: 12 months later the S&P 500 was higher in ' + hUp + ' of ' + hb.length + ' cycles' + (lower ? ', though the median trails buying in any month.' : '.')));
    }
    if(has('gold')){
      const G = S.groups.gold, b = S.base.gold[h];
      pts.push(tr('ทองคำอีก 12 เดือน: หลังขึ้นดอกครั้งแรก ค่ากลาง ' + pct(G.hike[h].med, 1) + ' · หลังลดดอกครั้งแรก ' + pct(G.cut[h].med, 1) + ' (มี recession ' + pct(G.cutRec[h].med, 1) + ') · ทุกเดือน ' + pct(b.med, 1),
        'Gold 12 months on: median ' + pct(G.hike[h].med, 1) + ' after a first hike · ' + pct(G.cut[h].med, 1) + ' after a first cut (' + pct(G.cutRec[h].med, 1) + ' with a recession) · any month ' + pct(b.med, 1) + '.'));
    }
    if(has('btc')){
      const list = S.ev.filter(e => e.r.btc[h] != null).map(e => (e.type === 'hike' ? '▲ ' : '▼ ') + e.month.slice(0, 4) + ' ' + pct(e.r.btc[h], 0));
      if(list.length) pts.push(tr('BTC มีให้ดูแค่ ' + list.length + ' รอบ: ' + list.join(' · ') + ' น้อยเกินจะสรุปอะไรได้ ดูไว้เป็นข้อมูลเท่านั้น',
        'BTC has only ' + list.length + ' cycles to look at: ' + list.join(' · ') + '. Far too few to conclude anything; for reference only.'));
    }
    const y = S.ev.filter(e => e.y2 != null), cuts = y.filter(e => e.type === 'cut'), hikes = y.filter(e => e.type === 'hike');
    if(cuts.length && hikes.length){
      const fell = cuts.filter(e => e.y2 < 0).length, rose = hikes.filter(e => e.y2 > 0).length;
      pts.push(tr('ตลาดมักรู้ก่อน Fed: ใน 6 เดือนก่อนลดดอกครั้งแรก บอนด์ยิลด์ 2 ปีลดลงไปก่อนแล้ว ' + fell + ' จาก ' + cuts.length + ' รอบ และก่อนขึ้นดอกครั้งแรกยิลด์ขึ้นไปก่อน ' + rose + ' จาก ' + hikes.length + ' รอบ ราคาจึงมักสะท้อนไปบางส่วนก่อนวันประกาศ',
        'Markets usually move first: in the 6 months before a first cut the 2-year yield had already fallen in ' + fell + ' of ' + cuts.length + ' cycles, and before a first hike it had already risen in ' + rose + ' of ' + hikes.length + '. Prices often reflect part of the move before the announcement.'));
    }
    pts.push(tr('⚠️ ตัวอย่างน้อยมาก: แต่ละกลุ่มมีแค่ราว 5–9 รอบ แค่รอบเดียวพลิกก็เปลี่ยนค่ากลางได้มาก ใช้เป็นภาพประกอบ ไม่ใช่สัญญาณซื้อขาย',
      '⚠️ Very small sample: each group has only about 5–9 cycles, so a single cycle can swing the median a lot. Use it as context, not as a trading signal.'));
    el.innerHTML = pts.map(s => '<li>' + s + '</li>').join('');
  }

  let started = false;
  window.btFedActivate = async function(){
    if(started) return; started = true;
    try{ fcRender(await fcLoad()); }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('fcStatus');
      if(s) s.textContent = tr('ดึงข้อมูลรอบดอกเบี้ย Fed ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the Fed rate-cycle data. Open this tab again to retry.');
    }
  };
  window.__fcTest = { fcRender, fcLoad, view, opt };
})();
