(function(){
  // ---------- Bank-reserves backtest: sharp drops in BTC / the S&P 500, split by reserves ----------
  // Data from /.netlify/functions/reserves-history, loaded when the Backtest tab is first opened.
  // A sharp drop is a close at least RS_DROP[asset] below the close two weeks (14 calendar days)
  // earlier; after one, the next can only start RS_COOL days later. Reserves are "rising" when the
  // latest FRED WRESBAL value published before that day is above the value four weeks earlier.
  // Each drop is then judged by whether the price H calendar days later was higher.
  const RS_DROP = { btc: 0.15, spx: 0.07 }, RS_LOOK = 14, RS_COOL = 30, RS_H = [30, 90, 180], RS_WEEKS = 4, RS_RECENT = 8;

  const DAY = 86400000;
  const dnum = s => Math.round(Date.parse(s + 'T00:00:00Z') / DAY);
  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const tally = rows => { const r = rows.filter(x => x != null); return { n: r.length, up: r.filter(x => x > 0).length, share: r.length ? r.filter(x => x > 0).length / r.length : null, med: median(r) }; };

  // res: [[date, $bn]] weekly; P: { dates, px } daily → every sharp drop with its reserves reading
  // and outcome at each horizon, plus each day's forward returns and reserves direction
  function rsStats(res, P, asset){
    const n = P.dates.length, dn = P.dates.map(dnum), px = P.px, th = RS_DROP[asset];
    const rd = res.map(r => dnum(r[0]));
    // reserves direction known on each day: latest weekly value strictly before the day vs RS_WEEKS earlier
    const dir = new Array(n), lvl = new Array(n), chg = new Array(n);
    let r = -1;
    for(let i = 0; i < n; i++){
      while(r + 1 < res.length && rd[r + 1] < dn[i]) r++;
      if(r >= RS_WEEKS){ lvl[i] = res[r][1]; chg[i] = res[r][1] / res[r - RS_WEEKS][1] - 1; dir[i] = chg[i] > 0 ? 'rise' : 'fall'; }
      else { lvl[i] = null; chg[i] = null; dir[i] = null; }
    }
    // index of the first day on or after day number t (null past the end)
    const firstAt = t => { let lo = 0, hi = n - 1; if(dn[hi] < t) return null; while(lo < hi){ const m = (lo + hi) >> 1; if(dn[m] < t) lo = m + 1; else hi = m; } return lo; };
    const fwd = H => { const o = new Array(n); let k = 0; for(let i = 0; i < n; i++){ const t = dn[i] + H; while(k < n && dn[k] < t) k++; o[i] = k < n && px[i] && px[k] ? px[k] / px[i] - 1 : null; } return o; };
    const F = {}; RS_H.forEach(h => { F[h] = fwd(h); });

    const ev = [];
    let j = 0, nextOk = -Infinity;
    for(let i = 0; i < n; i++){
      while(j + 1 < i && dn[j + 1] <= dn[i] - RS_LOOK) j++;
      if(dn[i] - dn[j] < RS_LOOK || dn[i] < nextOk || !px[j] || !px[i]) continue;
      const drop = px[i] / px[j] - 1;
      if(drop > -th || !dir[i]) continue;
      const out = {};
      RS_H.forEach(h => { const k = firstAt(dn[i] + h); out[h] = k == null ? null : { k, ret: px[k] / px[i] - 1 }; });
      ev.push({ i, from: j, date: P.dates[i], px: px[i], drop, dir: dir[i], lvl: lvl[i], chg: chg[i], out });
      nextOk = dn[i] + RS_COOL;
    }
    return { asset, n, dates: P.dates, px, dn, dir, lvl, chg, F, ev, first: P.dates[0], last: P.dates[n - 1] };
  }

  // the numbers for one period (all history, or the last RS_RECENT years) and one horizon
  function rsSummary(S, recent){
    const s0 = recent ? Math.max(0, S.dn.findIndex(d => d >= S.dn[S.n - 1] - Math.round(RS_RECENT * 365.25))) : 0;
    const ev = S.ev.filter(e => e.i >= s0), out = { s0, ev, h: {} };
    RS_H.forEach(h => {
      const after = (d) => tally(ev.filter(e => e.dir === d).map(e => e.out[h] ? e.out[h].ret : null));
      const days = (d) => { const a = []; for(let i = s0; i < S.n; i++) if(!d || S.dir[i] === d) a.push(S.F[h][i]); return tally(a); };
      out.h[h] = { rise: after('rise'), fall: after('fall'), pending: ev.filter(e => !e.out[h]).length, allRise: days('rise'), allFall: days('fall'), all: days(null) };
    });
    return out;
  }

  async function rsLoad(){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 25000);
    try{
      const r = await fetch('/.netlify/functions/reserves-history', { signal: ctrl.signal });
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if(!d || !Array.isArray(d.res) || d.res.length < 300) throw new Error('bad payload');
      return d;
    }finally{ clearTimeout(t); }
  }
  window.rsStats = rsStats; window.rsSummary = rsSummary;   // tests

  const tr = window.tr || ((th) => th);
  const pct = (x, d) => { if(x == null) return '–'; const t = (x * 100).toFixed(d == null ? 0 : d); return +t === 0 ? '0%' : (x > 0 ? '+' : '') + t + '%'; };
  const pc = x => x == null ? '–' : Math.round(x * 100) + '%';
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const tn = x => '$' + (x / 1000).toFixed(2) + tr(' ล้านล้าน', 'T');
  const C = { up: '#45d483', down: '#ff6577', px: '#5d6a85', grid: '#1b2540', mut: '#8e9bb5', txt: '#eef3ff' };
  const NAME = { btc: 'BTC', spx: 'S&P 500' };
  const ofn = (t) => t.up + tr(' จาก ', ' of ') + t.n;

  const view = { btc: true, spx: true }, opt = { h: 90, recent: true };   // 8 years by default, like the original
  let DATA = null, STATS = {}, tog = null;
  const has = k => !!STATS[k];
  const on = k => view[k] && has(k);

  function rsRender(D){
    DATA = D; STATS = {};
    ['btc', 'spx'].forEach(k => { if(D[k] && D[k].dates && D[k].dates.length > 500) STATS[k] = rsStats(D.res, D[k], k); });
    const el = id => document.getElementById(id);
    if(!el('rsPanels')) return;
    if(el('rsStatus')) el('rsStatus').style.display = 'none';
    if(!tog && window.btToggles) tog = window.btToggles('rsToggles', view, rsDraw);
    if(tog){ tog.avail('btc', has('btc'), tr('ยังโหลดข้อมูล BTC ไม่ได้', 'BTC data has not loaded')); tog.avail('spx', has('spx'), tr('ยังโหลดข้อมูล S&P 500 ไม่ได้', 'S&P 500 data has not loaded')); }
    const radio = (id, key, parse) => { const box = el(id), btns = box && box.querySelectorAll ? Array.from(box.querySelectorAll('button')) : [];
      const sync = () => btns.forEach(b => b.setAttribute('aria-pressed', String(parse(b.getAttribute('data-v')) === opt[key])));
      btns.forEach(b => { b.onclick = () => { opt[key] = parse(b.getAttribute('data-v')); sync(); rsDraw(); }; }); sync(); };
    radio('rsHorizon', 'h', v => +v); radio('rsPeriod', 'recent', v => v === 'recent');

    // ---- now ----
    const R = D.res, L = R[R.length - 1], P4 = R[R.length - 1 - RS_WEEKS], c = L[1] / P4[1] - 1;
    const recent = ['btc', 'spx'].filter(has).map(k => { const e = STATS[k].ev[STATS[k].ev.length - 1]; return e && dnum(STATS[k].last) - dnum(e.date) <= 180 ? { k, e } : null; }).filter(Boolean);
    el('rsNow').innerHTML = '<div class="hr-now ' + (c > 0 ? 'ok' : 'cap') + '"><b>' + tr('ตอนนี้: เงินสำรองแบงก์ ', 'Now: bank reserves are ') + (c > 0 ? tr('กำลังเพิ่ม', 'rising') : tr('กำลังลด', 'falling')) + ' (' + pct(c, 1) + tr(' จาก 4 สัปดาห์ก่อน', ' vs 4 weeks earlier') + ')</b><span>'
      + 'WRESBAL ' + tn(L[1]) + ' · ' + tr('ข้อมูลสัปดาห์ ', 'week of ') + dm(L[0])
      + recent.map(r => ' · ' + tr(NAME[r.k] + ' ร่วงแรงล่าสุด ', 'latest sharp ' + NAME[r.k] + ' drop ') + dm(r.e.date) + ' (' + pct(r.e.drop, 0) + ', ' + (r.e.dir === 'rise' ? tr('ตอนเงินสำรองเพิ่ม', 'reserves rising') : tr('ตอนเงินสำรองลด', 'reserves falling')) + ')').join('')
      + '</span></div>';

    el('rsNote').innerHTML = tr('เงินสำรอง: FRED WRESBAL รายสัปดาห์ (ยอดวันพุธ) ใช้ค่าที่ออกก่อนวันที่ราคาลง เทียบกับ ' + RS_WEEKS + ' สัปดาห์ก่อนหน้า · BTC: blockchain.com ตั้งแต่ ' + (has('btc') ? STATS.btc.first.slice(0, 4) : '2013') + ' · S&P 500: Yahoo ^GSPC ตั้งแต่ ' + (has('spx') ? STATS.spx.first.slice(0, 4) : '2002') + ' ไม่รวมเงินปันผล · ร่วงแรง = ราคาปิดต่ำกว่าราคาปิด 14 วันก่อน ' + pc(RS_DROP.btc) + ' ขึ้นไปสำหรับ BTC และ ' + pc(RS_DROP.spx) + ' สำหรับ S&P 500 (หุ้นแกว่งน้อยกว่ามาก) หลังเกิดแล้วนับครั้งใหม่ได้เมื่อผ่านไป ' + RS_COOL + ' วัน · ระยะเวลานับเป็นวันปฏิทิน · ครั้งที่ยังไม่ครบกำหนดแสดงเป็น ? และไม่นับในผล · แนวคิดจาก BitcoinAddict Thailand แต่คำนวณเองจากข้อมูลข้างต้น ตัวเลขจึงอาจต่างจากต้นฉบับ · อดีตไม่ได้บอกอนาคต',
      'Reserves: FRED WRESBAL, weekly (Wednesday level), using the value published before the drop day against ' + RS_WEEKS + ' weeks earlier · BTC: blockchain.com since ' + (has('btc') ? STATS.btc.first.slice(0, 4) : '2013') + ' · S&P 500: Yahoo ^GSPC since ' + (has('spx') ? STATS.spx.first.slice(0, 4) : '2002') + ', price only · Sharp drop = a close at least ' + pc(RS_DROP.btc) + ' below the close 14 days earlier for BTC and ' + pc(RS_DROP.spx) + ' for the S&P 500 (stocks swing far less); a new one can start ' + RS_COOL + ' days later · Horizons are calendar days · Drops that have not reached the horizon show as ? and are left out · Idea from BitcoinAddict Thailand, computed here from the data above, so the numbers can differ from theirs · The past does not predict the future');
    rsDraw();
  }

  function rsDraw(){
    const el = id => document.getElementById(id);
    ['btc', 'spx'].forEach(k => { const box = el(k === 'btc' ? 'rsBtc' : 'rsSpx'); if(!box) return; box.style.display = on(k) ? '' : 'none'; box.innerHTML = on(k) ? rsPanel(STATS[k]) : ''; if(on(k)) rsHover(box, STATS[k]); });
    if(el('rsOff')) el('rsOff').innerHTML = on('btc') || on('spx') ? '' : '<p class="muted">' + tr('เปิด BTC หรือ S&P 500 ด้านบนเพื่อดูกราฟ', 'Turn on BTC or the S&P 500 above to see the chart') + '</p>';
    rsChecks(); rsPoints();
  }

  // one asset's chart in the style of the original: price coloured by the outcome after each drop,
  // and two lanes below (reserves rising / falling) with ▲ / ▼ per drop and the count on the right
  let GEO = {};
  function rsPanel(S){
    const h = opt.h, U = rsSummary(S, opt.recent), s0 = U.s0, H = U.h[h], name = NAME[S.asset];
    const n = S.n - s0, W = 1100, L = 150, R = 210, T = 14, PB = 300, xr = W - R;
    const x = i => L + (xr - L) * (i - s0) / Math.max(1, n - 1);
    const vals = S.px.slice(s0).filter(v => v > 0), lo = Math.log(Math.min.apply(null, vals) * 0.92), hi = Math.log(Math.max.apply(null, vals) * 1.06);
    const y = v => T + (PB - T) * (1 - (Math.log(v) - lo) / (hi - lo));
    GEO[S.asset] = { W, H: PB, L, R, T, B: 0, n, x: k => x(k + s0), y, s0 };
    const g = [];
    // grid: price ticks and years
    const ticks = S.asset === 'btc' ? [100, 300, 1000, 3000, 10000, 20000, 50000, 100000] : [800, 1000, 1500, 2000, 3000, 4000, 5000, 7000];
    ticks.forEach(v => { const yy = y(v); if(yy < T + 4 || yy > PB - 4) return; g.push('<line x1="' + L + '" x2="' + xr + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="' + C.grid + '"/><text x="' + (L - 8) + '" y="' + (yy + 4).toFixed(1) + '" fill="' + C.mut + '" font-size="12" font-weight="700" text-anchor="end">' + (S.asset === 'btc' ? '$' : '') + v.toLocaleString('en-US') + '</text>'); });
    const y0 = +S.dates[s0].slice(0, 4), y1 = +S.last.slice(0, 4), step = y1 - y0 > 14 ? 2 : 1;
    for(let yr = y0 + 1; yr <= y1 + 1; yr++){ if((yr - y0) % step) continue; const t = dnum(yr + '-01-01'), xx = L + (xr - L) * (t - S.dn[s0]) / (S.dn[S.n - 1] - S.dn[s0]); if(xx > xr + 30) continue; g.push('<text x="' + xx.toFixed(1) + '" y="' + (PB + 18) + '" fill="' + C.mut + '" font-size="12" font-weight="700" text-anchor="middle">' + yr + '</text>'); }
    // price: grey, then the H days after each drop in green (higher) or red (lower)
    const seg = (a, b) => { let d = ''; for(let i = a; i <= b; i++) if(S.px[i]) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(S.px[i]).toFixed(1); return d; };
    g.push('<path d="' + seg(s0, S.n - 1) + '" fill="none" stroke="' + C.px + '" stroke-width="1.6"/>');
    U.ev.forEach(e => { const o = e.out[h]; if(o) g.push('<path d="' + seg(e.i, o.k) + '" fill="none" stroke="' + (o.ret > 0 ? C.up : C.down) + '" stroke-width="2.6" stroke-linejoin="round"/>'); });
    // lanes
    const LY = { rise: [PB + 34, PB + 104], fall: [PB + 112, PB + 182] }, HH = PB + 192;
    ['rise', 'fall'].forEach(d => {
      const [a, b] = LY[d], t = H[d], col = d === 'rise' ? C.up : C.down;
      g.push('<rect x="4" y="' + a + '" width="' + (W - 8) + '" height="' + (b - a) + '" rx="12" fill="rgba(255,255,255,.045)" stroke="rgba(255,255,255,.08)"/>');
      g.push('<text x="18" y="' + (a + 30) + '" fill="' + col + '" font-size="15" font-weight="800">' + (d === 'rise' ? tr('เงินสำรองกำลังเพิ่ม', 'Reserves rising') : tr('เงินสำรองกำลังลด', 'Reserves falling')) + '</text>');
      g.push('<text x="18" y="' + (a + 50) + '" fill="' + C.mut + '" font-size="12">' + U.ev.filter(e => e.dir === d).length + tr(' ครั้ง', ' drops') + '</text>');
      g.push('<text x="' + (W - 18) + '" y="' + (a + 34) + '" text-anchor="end" fill="' + col + '"><tspan font-size="30" font-weight="800">' + t.up + '</tspan><tspan font-size="14" font-weight="700" dx="6">' + tr('จาก ', 'of ') + t.n + tr(' ครั้ง', '') + '</tspan></text>');
      g.push('<text x="' + (W - 18) + '" y="' + (a + 54) + '" text-anchor="end" fill="' + C.mut + '" font-size="12">' + tr('ราคาสูงกว่าเดิม (' + pc(t.share) + ')', 'ended higher (' + pc(t.share) + ')') + '</text>');
    });
    // markers: dotted line from the drop down to its lane, staggered when drops sit close together
    const last = { rise: { x: -99, lv: 0 }, fall: { x: -99, lv: 0 } };
    U.ev.forEach(e => {
      const o = e.out[h], xx = x(e.i), yy = y(e.px), ln = last[e.dir], lv = xx - ln.x < 22 ? (ln.lv + 1) % 2 : 0; last[e.dir] = { x: xx, lv };
      const my = LY[e.dir][0] + 36 + (lv ? -16 : 6), col = !o ? C.mut : o.ret > 0 ? C.up : C.down;
      g.push('<line x1="' + xx.toFixed(1) + '" x2="' + xx.toFixed(1) + '" y1="' + (yy + 6).toFixed(1) + '" y2="' + (my - 12) + '" stroke="' + C.mut + '" stroke-opacity=".55" stroke-dasharray="2 3"/>');
      g.push('<circle cx="' + xx.toFixed(1) + '" cy="' + yy.toFixed(1) + '" r="5.5" fill="#0b1020" stroke="' + (o ? col : C.txt) + '" stroke-width="2.4"/>');
      if(!o) g.push('<circle cx="' + xx.toFixed(1) + '" cy="' + my + '" r="11" fill="none" stroke="#d4b26a" stroke-width="1.6" stroke-dasharray="3 3"/><text x="' + xx.toFixed(1) + '" y="' + (my + 5) + '" fill="#d4b26a" font-size="13" font-weight="800" text-anchor="middle">?</text>');
      else g.push('<circle cx="' + xx.toFixed(1) + '" cy="' + my + '" r="11" fill="' + col + '"/><path d="' + (o.ret > 0 ? 'M' + (xx - 5).toFixed(1) + ' ' + (my + 3.5) + 'L' + (xx + 5).toFixed(1) + ' ' + (my + 3.5) + 'L' + xx.toFixed(1) + ' ' + (my - 5) + 'Z' : 'M' + (xx - 5).toFixed(1) + ' ' + (my - 3.5) + 'L' + (xx + 5).toFixed(1) + ' ' + (my - 3.5) + 'L' + xx.toFixed(1) + ' ' + (my + 5) + 'Z') + '" fill="#0b1020"/>');
    });

    const yrs = Math.round((S.dn[S.n - 1] - S.dn[s0]) / 365.25);
    const thin = H.rise.n < 3 || H.fall.n < 3, gap = thin ? 0 : H.rise.share - H.fall.share;
    const verdict = thin ? tr('ตัวอย่างน้อยเกินจะสรุป', 'too few cases to say') : gap >= 0.25 ? tr('ต่างกันที่ ' + h + ' วัน', 'differ at ' + h + ' days')
      : gap <= -0.25 ? tr('กลับกันที่ ' + h + ' วัน (ตอนลดดีกว่า)', 'reversed at ' + h + ' days (falling did better)') : tr('แทบไม่ต่างกันที่ ' + h + ' วัน', 'barely differ at ' + h + ' days');
    const others = RS_H.filter(k => k !== h).map(k => tr('ถ้าดู ' + k + ' วัน: ', 'At ' + k + ' days: ') + tr('เพิ่ม ', 'rising ') + ofn(U.h[k].rise) + tr(' ครั้ง กับ ลด ', ', falling ') + ofn(U.h[k].fall) + tr(' ครั้ง', ''));
    return '<div class="rs-head"><h3>' + tr('หลัง ' + name + ' ร่วงแรง เงินสำรองแบงก์เพิ่มหรือลด ', 'After a sharp ' + name + ' drop, rising vs falling reserves ') + '<em class="' + (thin || Math.abs(gap) < 0.25 ? 'flat' : gap < 0 ? 'rev' : '') + '">' + verdict + '</em></h3>'
      + '<p>' + yrs + tr(' ปี · ' + name + ' ลงเกิน ' + pc(RS_DROP[S.asset]) + ' ใน 2 สัปดาห์ มา ' + U.ev.length + ' ครั้ง · ไล่ดูทีละครั้งว่าอีก ' + h + ' วันราคาอยู่ตรงไหน', ' years · ' + name + ' fell more than ' + pc(RS_DROP[S.asset]) + ' in 2 weeks ' + U.ev.length + ' times · where was the price ' + h + ' days after each one?') + '</p>'
      + '<div class="rs-leg"><span><i style="background:' + C.up + '"></i>' + tr('อีก ' + h + ' วัน ราคาสูงกว่าวันที่ลง', h + ' days later, above the drop day') + '</span><span><i style="background:' + C.down + '"></i>' + tr('ต่ำกว่าวันที่ลง', 'below it') + '</span><span><i style="background:' + C.px + '"></i>' + tr('ราคา ' + name + ' (สเกลลอการิทึม)', name + ' price (log scale)') + '</span></div></div>'
      + '<div class="bt-chart bt-scroll rs-chart"><svg viewBox="0 0 ' + W + ' ' + HH + '" role="img" aria-label="' + tr('การร่วงแรงของ ' + name + ' แยกตามเงินสำรองแบงก์เพิ่มหรือลด', 'Sharp ' + name + ' drops split by rising or falling bank reserves') + '">' + g.join('') + '</svg></div>'
      + '<div class="rs-foot"><b>' + tr('อีก ' + h + ' วัน ราคาสูงกว่าเดิม: เงินสำรองเพิ่ม ' + ofn(H.rise) + ' ครั้ง (' + pc(H.rise.share) + ') · ลด ' + ofn(H.fall) + ' ครั้ง (' + pc(H.fall.share) + ')', 'Higher ' + h + ' days later: reserves rising ' + ofn(H.rise) + ' (' + pc(H.rise.share) + '), falling ' + ofn(H.fall) + ' (' + pc(H.fall.share) + ')') + '</b><b>' + tr('เทียบ: วันทั่วไป ราว ' + pc(H.all.share) + ' ของวัน ราคาอีก ' + h + ' วันสูงกว่าเดิม', 'Compare: on a typical day, the price was higher ' + h + ' days later ' + pc(H.all.share) + ' of the time') + '</b><span>' + others.join(' · ') + (H.pending ? ' · ' + tr('ยังไม่รู้ผล ' + H.pending + ' ครั้ง', H.pending + ' still pending') : '') + '</span></div>';
  }

  function rsHover(box, S){
    const G = GEO[S.asset], wrap = box.querySelector && box.querySelector('.rs-chart');
    if(!window.btHover || !wrap) return;
    const s0 = G.s0, sl = a => a.slice(s0);
    const evAt = {}; S.ev.forEach(e => { evAt[e.i - s0] = e; });
    window.btHover(wrap, { W: G.W, H: G.H, L: G.L, R: G.R, T: G.T, B: 0, n: G.n, x: G.x,
      label: i => dm(S.dates[i + s0]),
      bands: S.ev.filter(e => e.i >= s0).map(e => ({ from: Math.max(0, e.from - s0), to: e.i - s0, name: tr('ร่วง ', 'Fell ') + pct(e.drop, 0) + tr(' ใน 2 สัปดาห์', ' in 2 weeks') + (e.out[opt.h] ? ' → ' + pct(e.out[opt.h].ret, 0) + tr(' อีก ' + opt.h + ' วัน', ' ' + opt.h + ' days on') : '') })),
      series: [{ name: NAME[S.asset], color: '#d9e0ef', values: sl(S.px), y: G.y, fmt: v => (S.asset === 'btc' ? '$' : '') + Math.round(v).toLocaleString('en-US') }],
      extra: i => S.lvl[i + s0] == null ? '' : '<div class="d">' + tr('เงินสำรอง ', 'Reserves ') + tn(S.lvl[i + s0]) + ' (' + pct(S.chg[i + s0], 1) + tr(' ใน 4 สัปดาห์', ' in 4 wks') + ')</div>' });
  }

  // the same split at every horizon, against all days with reserves rising / falling
  function rsChecks(){
    const el = document.getElementById('rsChecks'); if(!el) return;
    const as = ['btc', 'spx'].filter(on);
    if(!as.length){ el.innerHTML = window.btNoAsset ? window.btNoAsset() : ''; return; }
    const cell = (t, drop) => '<td class="' + (t.share == null ? '' : t.share >= 0.5 ? 'pos' : 'neg') + '">' + pc(t.share) + '<small>' + (drop ? ofn(t) + tr(' ครั้ง', '') : tr('ค่ากลาง ', 'median ') + pct(t.med, 0)) + '</small></td>';
    const row = (label, k, U, drop) => '<tr' + (drop ? '' : ' class="bt-normal"') + '><td><b>' + label + '</b></td>' + RS_H.map(h => cell(U.h[h][k], drop)).join('') + '</tr>';
    el.innerHTML = '<thead><tr><th>' + tr('กลุ่ม', 'Group') + '</th>' + RS_H.map(h => '<th>' + tr('อีก ' + h + ' วัน', h + ' days on') + '<small>' + tr('% ที่ราคาสูงกว่าเดิม', 'share higher') + '</small></th>').join('') + '</tr></thead>'
      + as.map(k => { const U = rsSummary(STATS[k], opt.recent);
        return '<tbody><tr><th colspan="' + (RS_H.length + 1) + '" style="text-align:left;color:' + (k === 'btc' ? '#f7931a' : '#d4b26a') + '">' + NAME[k] + ' · ' + (opt.recent ? tr(RS_RECENT + ' ปีล่าสุด', 'last ' + RS_RECENT + ' years') : tr('ตั้งแต่ ', 'since ') + STATS[k].first.slice(0, 4)) + '</th></tr>'
          + row(tr('หลังร่วงแรง · เงินสำรองเพิ่ม', 'After a drop · reserves rising'), 'rise', U, true)
          + row(tr('หลังร่วงแรง · เงินสำรองลด', 'After a drop · reserves falling'), 'fall', U, true)
          + row(tr('ทุกวันที่เงินสำรองเพิ่ม', 'Every day, reserves rising'), 'allRise', U, false)
          + row(tr('ทุกวันที่เงินสำรองลด', 'Every day, reserves falling'), 'allFall', U, false)
          + row(tr('ทุกวัน', 'Every day'), 'all', U, false) + '</tbody>'; }).join('');
  }

  function rsPoints(){
    const el = document.getElementById('rsPoints'); if(!el) return;
    const pts = [];
    ['btc', 'spx'].filter(has).forEach(k => {
      const S = STATS[k], A = rsSummary(S, false), Rc = rsSummary(S, true), nm = NAME[k];
      const g = (U, h) => U.h[h].rise.n >= 3 && U.h[h].fall.n >= 3 ? U.h[h].rise.share - U.h[h].fall.share : null;
      const line = (U, h) => tr('เพิ่ม ' + ofn(U.h[h].rise) + ' กับ ลด ' + ofn(U.h[h].fall), 'rising ' + ofn(U.h[h].rise) + ', falling ' + ofn(U.h[h].fall));
      if(k === 'btc') pts.push(tr('BTC ' + RS_RECENT + ' ปีล่าสุด (ช่วงเดียวกับต้นฉบับ) ที่ 90 วัน: ' + line(Rc, 90) + ' ส่วนทั้งหมดตั้งแต่ ' + S.first.slice(0, 4) + ': ' + line(A, 90),
        'BTC, last ' + RS_RECENT + ' years (the original\'s window), at 90 days: ' + line(Rc, 90) + '. Since ' + S.first.slice(0, 4) + ': ' + line(A, 90) + '.'));
      else pts.push(tr('S&P 500 ตั้งแต่ ' + S.first.slice(0, 4) + ' (ร่วงเกิน ' + pc(RS_DROP.spx) + ' ใน 2 สัปดาห์ ' + A.ev.length + ' ครั้ง) ที่ 90 วัน: ' + line(A, 90),
        'S&P 500 since ' + S.first.slice(0, 4) + ' (' + A.ev.length + ' drops of ' + pc(RS_DROP.spx) + '+ in 2 weeks), at 90 days: ' + line(A, 90) + '.'));
      const gs = RS_H.map(h => g(A, h)), same = gs.every(v => v != null && v > 0.1);
      pts.push(tr(nm + ' ส่วนต่างระหว่างสองกลุ่ม (% ที่ขึ้น) ที่ 30/90/180 วัน: ' + gs.map(v => v == null ? '–' : (v > 0 ? '+' : '') + Math.round(v * 100) + ' จุด').join(' / ') + (same ? ' ไปทางเดียวกันทุกช่วง' : ' ไม่ไปทางเดียวกันทุกช่วง จึงยังเชื่อไม่ได้เต็มที่'),
        nm + ': gap between the groups (share higher) at 30/90/180 days: ' + gs.map(v => v == null ? '–' : (v > 0 ? '+' : '') + Math.round(v * 100) + ' pts').join(' / ') + (same ? ', the same direction at every horizon.' : ', not the same at every horizon, so treat it with caution.')));
      const fy = {}; A.ev.filter(e => e.dir === 'fall').forEach(e => { const y = e.date.slice(0, 4); fy[y] = (fy[y] || 0) + 1; });
      const top = Object.keys(fy).sort((a, b) => fy[b] - fy[a]).slice(0, 2), nf = A.ev.filter(e => e.dir === 'fall').length;
      if(nf) pts.push(tr(nm + ' ร่วงแรงตอนเงินสำรองลด ' + nf + ' ครั้ง มาจากปี ' + top.map(y => y + ' (' + fy[y] + ')').join(' และ ') + ' เป็นหลัก ผลจึงขึ้นกับไม่กี่ช่วงเวลา',
        nm + ': ' + nf + ' drops came with falling reserves, mostly in ' + top.map(y => y + ' (' + fy[y] + ')').join(' and ') + ', so the result rests on a few periods.'));
      const ar = A.h[90].allRise, af = A.h[90].allFall;
      pts.push(tr(nm + ' ทุกวัน (ไม่ต้องรอร่วง) ตอนเงินสำรองเพิ่ม อีก 90 วันสูงกว่าเดิม ' + pc(ar.share) + ' ตอนลด ' + pc(af.share) + ' ' + (Math.abs(ar.share - af.share) < 0.05 ? 'แทบไม่ต่างกัน' : 'ต่างกัน ' + Math.round(Math.abs(ar.share - af.share) * 100) + ' จุด'),
        nm + ' on every day (no drop needed): higher 90 days later ' + pc(ar.share) + ' of the time with reserves rising, ' + pc(af.share) + ' with them falling' + (Math.abs(ar.share - af.share) < 0.05 ? ', barely different.' : ', a ' + Math.round(Math.abs(ar.share - af.share) * 100) + '-point gap.')));
    });
    pts.push(tr('ตัวอย่างน้อยและเป็นการมองย้อนหลัง ใช้ประกอบการดูสภาพคล่อง ไม่ใช่สัญญาณซื้อขาย', 'Few cases, all in hindsight: use it as context on liquidity, not as a trading signal.'));
    el.innerHTML = pts.map(s => '<li>' + s + '</li>').join('');
  }

  let started = false;
  window.btReservesActivate = async function(){
    if(started) return; started = true;
    try{ rsRender(await rsLoad()); }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('rsStatus');
      if(s) s.textContent = tr('ดึงข้อมูลเงินสำรองแบงก์ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the bank-reserves data. Open this tab again to retry.');
    }
  };
  window.__rsTest = { rsRender, rsLoad, view, opt };
})();
