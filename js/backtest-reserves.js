(function(){
  // ---------- Bank-reserves backtest: sharp drops in BTC / the S&P 500, split by reserves ----------
  // Data from /.netlify/functions/reserves-history, loaded when the Backtest tab is first opened.
  // A sharp drop is a close at least RS_DROP[asset] below the close two weeks (14 calendar days)
  // earlier; after one, the next can only start RS_COOL days later. Reserves are "rising" when the
  // latest FRED WRESBAL value published before that day is above the value four weeks earlier.
  // Each drop is then judged by whether the price H calendar days later was higher.
  const RS_DROP = { btc: 0.15, spx: 0.07, gold: 0.06 }, RS_LOOK = 14, RS_COOL = 30, RS_H = [30, 90, 180], RS_WEEKS = 4, RS_RECENT = 8;

  const DAY = 86400000;
  const dnum = s => Math.round(Date.parse(s + 'T00:00:00Z') / DAY);
  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const tally = rows => { const r = rows.filter(x => x != null); return { n: r.length, up: r.filter(x => x > 0).length, share: r.length ? r.filter(x => x > 0).length / r.length : null, med: median(r) }; };

  // res: [[date, $bn]] weekly; P: { dates, px } daily → every sharp drop with its reserves reading
  // and outcome at each horizon, plus each day's forward returns and reserves direction
  function rsStats(res, P, asset){
    const n = P.dates.length, dn = P.dates.map(dnum), px = P.px, th = RS_DROP[asset];
    const rd = res.map(r => dnum(r[0]));
    // reserves direction known on each day: the Wednesday level comes out Thursday 4:30 pm New York time,
    // after that day's close, so a level is used from the Friday after it (2 days later) vs RS_WEEKS earlier
    const dir = new Array(n), lvl = new Array(n), chg = new Array(n);
    let r = -1;
    for(let i = 0; i < n; i++){
      while(r + 1 < res.length && rd[r + 1] + 2 <= dn[i]) r++;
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
      const r = await fetch('/.netlify/functions/reserves-history?v=g1', { signal: ctrl.signal });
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
  const C = { up: giC('#45d483'), down: giC('#ff6577'), px: giC('#5d6a85'), grid: giC('#1b2540'), mut: giC('#8e9bb5'), txt: giC('#eef3ff') };
  const NAME = { btc: 'BTC', spx: 'S&P 500', gold: tr('ทองคำ', 'Gold') };
  const COL = { btc: giC('#f7931a'), spx: giC('#d4b26a'), gold: giC('#fff176') }, BOX = { btc: 'rsBtc', spx: 'rsSpx', gold: 'rsGold' };
  const ofn = (t) => t.up + tr(' จาก ', ' of ') + t.n;

  const view = { btc: true, spx: true, gold: true }, opt = { h: 90, recent: true };   // 8 years by default, like the original
  let DATA = null, STATS = {}, tog = null;
  const has = k => !!STATS[k];
  const on = k => view[k] && has(k);

  function rsRender(D){
    DATA = D; STATS = {};
    ['btc', 'spx', 'gold'].forEach(k => { if(D[k] && D[k].dates && D[k].dates.length > 500) STATS[k] = rsStats(D.res, D[k], k); });
    const el = id => document.getElementById(id);
    if(!el('rsPanels')) return;
    if(el('rsStatus')) el('rsStatus').style.display = 'none';
    if(!tog && window.btToggles) tog = window.btToggles('rsToggles', view, rsDraw);
    if(tog){ tog.avail('btc', has('btc'), tr('ยังโหลดข้อมูล BTC ไม่ได้', 'BTC data has not loaded')); tog.avail('spx', has('spx'), tr('ยังโหลดข้อมูล S&P 500 ไม่ได้', 'S&P 500 data has not loaded')); tog.avail('gold', has('gold'), tr('ยังโหลดข้อมูลทองคำไม่ได้', 'Gold data has not loaded')); }
    const radio = (id, key, parse) => { const box = el(id), btns = box && box.querySelectorAll ? Array.from(box.querySelectorAll('button')) : [];
      const sync = () => btns.forEach(b => b.setAttribute('aria-pressed', String(parse(b.getAttribute('data-v')) === opt[key])));
      btns.forEach(b => { b.onclick = () => { opt[key] = parse(b.getAttribute('data-v')); sync(); rsDraw(); }; }); sync(); };
    radio('rsHorizon', 'h', v => +v); radio('rsPeriod', 'recent', v => v === 'recent');

    // ---- now ----
    const R = D.res, L = R[R.length - 1], P4 = R[R.length - 1 - RS_WEEKS], c = L[1] / P4[1] - 1;
    const recent = ['btc', 'spx', 'gold'].filter(has).map(k => { const e = STATS[k].ev[STATS[k].ev.length - 1]; return e && dnum(STATS[k].last) - dnum(e.date) <= 180 ? { k, e } : null; }).filter(Boolean);
    el('rsNow').innerHTML = '<div class="hr-now ' + (c > 0 ? 'ok' : 'cap') + '"><b>' + tr('ตอนนี้: เงินสำรองแบงก์ ', 'Now: bank reserves are ') + (c > 0 ? tr('กำลังเพิ่ม', 'rising') : tr('กำลังลด', 'falling')) + ' (' + pct(c, 1) + tr(' จาก 4 สัปดาห์ก่อน', ' vs 4 weeks earlier') + ')</b><span>'
      + 'WRESBAL ' + tn(L[1]) + ' · ' + tr('ข้อมูลสัปดาห์ ', 'week of ') + dm(L[0])
      + recent.map(r => ' · ' + tr(NAME[r.k] + ' ร่วงแรงล่าสุด ', 'latest sharp ' + NAME[r.k] + ' drop ') + dm(r.e.date) + ' (' + pct(r.e.drop, 0) + ', ' + (r.e.dir === 'rise' ? tr('ตอนเงินสำรองเพิ่ม', 'reserves rising') : tr('ตอนเงินสำรองลด', 'reserves falling')) + ')').join('')
      + '</span></div>';

    el('rsNote').innerHTML = tr('เงินสำรอง: FRED WRESBAL รายสัปดาห์ (ยอดวันพุธ) ใช้ค่าที่ออกก่อนวันที่ราคาลง เทียบกับ ' + RS_WEEKS + ' สัปดาห์ก่อนหน้า · BTC: blockchain.com ตั้งแต่ ' + (has('btc') ? STATS.btc.first.slice(0, 4) : '2013') + ' · S&P 500: Yahoo ^GSPC ตั้งแต่ ' + (has('spx') ? STATS.spx.first.slice(0, 4) : '2002') + ' ไม่รวมเงินปันผล · ทองคำ: Yahoo GC=F ตั้งแต่ ' + (has('gold') ? STATS.gold.first.slice(0, 4) : '2002') + ' · ร่วงแรง = ราคาปิดต่ำกว่าราคาปิด 14 วันก่อน ' + pc(RS_DROP.btc) + ' ขึ้นไปสำหรับ BTC, ' + pc(RS_DROP.spx) + ' สำหรับ S&P 500 และ ' + pc(RS_DROP.gold) + ' สำหรับทองคำ (หุ้นและทองแกว่งน้อยกว่ามาก) หลังเกิดแล้วนับครั้งใหม่ได้เมื่อผ่านไป ' + RS_COOL + ' วัน · ระยะเวลานับเป็นวันปฏิทิน · ครั้งที่ยังไม่ครบกำหนดแสดงเป็น ? และไม่นับในผล · แนวคิดจาก BitcoinAddict Thailand แต่คำนวณเองจากข้อมูลข้างต้น ตัวเลขจึงอาจต่างจากต้นฉบับ · อดีตไม่ได้บอกอนาคต',
      'Reserves: FRED WRESBAL, weekly (Wednesday level), using the value published before the drop day against ' + RS_WEEKS + ' weeks earlier · BTC: blockchain.com since ' + (has('btc') ? STATS.btc.first.slice(0, 4) : '2013') + ' · S&P 500: Yahoo ^GSPC since ' + (has('spx') ? STATS.spx.first.slice(0, 4) : '2002') + ', price only · Gold: Yahoo GC=F since ' + (has('gold') ? STATS.gold.first.slice(0, 4) : '2002') + ' · Sharp drop = a close at least ' + pc(RS_DROP.btc) + ' below the close 14 days earlier for BTC, ' + pc(RS_DROP.spx) + ' for the S&P 500 and ' + pc(RS_DROP.gold) + ' for gold (stocks and gold swing far less); a new one can start ' + RS_COOL + ' days later · Horizons are calendar days · Drops that have not reached the horizon show as ? and are left out · Idea from BitcoinAddict Thailand, computed here from the data above, so the numbers can differ from theirs · The past does not predict the future');
    rsDraw();
  }

  function rsDraw(){
    const el = id => document.getElementById(id);
    ['btc', 'spx', 'gold'].forEach(k => { const box = el(BOX[k]); if(!box) return; box.style.display = on(k) ? '' : 'none'; box.innerHTML = ''; if(on(k)) rsPanel(box, STATS[k]); });
    if(el('rsOff')) el('rsOff').innerHTML = on('btc') || on('spx') || on('gold') ? '' : '<p class="muted">' + tr('เปิด BTC, S&P 500 หรือทองคำ ด้านบนเพื่อดูกราฟ', 'Turn on BTC, the S&P 500 or gold above to see the chart') + '</p>';
    rsChecks(); rsPoints();
  }

  // one asset's chart in the style of the original (shared renderer in js/backtest-lanes.js)
  function rsPanel(box, S){
    if(!window.btLanes) return;
    const h = opt.h, U = rsSummary(S, opt.recent), name = NAME[S.asset];
    const yrs = Math.round((S.dn[S.n - 1] - S.dn[U.s0]) / 365.25);
    window.btLanes(box, { dates: S.dates, px: S.px, s0: U.s0, hs: RS_H, h, name, prefix: S.asset === 'spx' ? '' : '$',
      ticks: S.asset === 'btc' ? [100, 300, 1000, 3000, 10000, 20000, 50000, 100000] : S.asset === 'gold' ? [300, 500, 1000, 1500, 2000, 3000, 4000, 5000] : [800, 1000, 1500, 2000, 3000, 4000, 5000, 7000],
      events: S.ev.map(e => ({ i: e.i, from: e.from, lane: e.dir === 'rise' ? 0 : 1, note: tr('ร่วง ', 'Fell ') + pct(e.drop, 0) + tr(' ใน 2 สัปดาห์', ' in 2 weeks') })),
      lanes: [{ label: tr('เงินสำรองกำลังเพิ่ม', 'Reserves rising'), short: tr('เงินสำรองเพิ่ม', 'reserves rising') }, { label: tr('เงินสำรองกำลังลด', 'Reserves falling'), short: tr('ตอนลด', 'falling') }],
      title: tr('หลัง ' + name + ' ร่วงแรง เงินสำรองแบงก์เพิ่มหรือลด', 'After a sharp ' + name + ' drop, rising vs falling reserves'),
      sub: yrs + tr(' ปี · ' + name + ' ลงเกิน ' + pc(RS_DROP[S.asset]) + ' ใน 2 สัปดาห์ มา ' + U.ev.length + ' ครั้ง · ไล่ดูทีละครั้งว่าอีก ' + h + ' วันราคาอยู่ตรงไหน', ' years · ' + name + ' fell more than ' + pc(RS_DROP[S.asset]) + ' in 2 weeks ' + U.ev.length + ' times · where was the price ' + h + ' days after each one?'),
      aria: tr('การร่วงแรงของ ' + name + ' แยกตามเงินสำรองแบงก์เพิ่มหรือลด', 'Sharp ' + name + ' drops split by rising or falling bank reserves'),
      extra: i => S.lvl[i] == null ? '' : '<div class="d">' + tr('เงินสำรอง ', 'Reserves ') + tn(S.lvl[i]) + ' (' + pct(S.chg[i], 1) + tr(' ใน 4 สัปดาห์', ' in 4 wks') + ')</div>' });
  }

  // the same split at every horizon, against all days with reserves rising / falling
  function rsChecks(){
    const el = document.getElementById('rsChecks'); if(!el) return;
    const as = ['btc', 'spx', 'gold'].filter(on);
    if(!as.length){ el.innerHTML = window.btNoAsset ? window.btNoAsset() : ''; return; }
    const cell = (t, drop) => '<td class="' + (t.share == null ? '' : t.share >= 0.5 ? 'pos' : 'neg') + '">' + pc(t.share) + '<small>' + (drop ? ofn(t) + tr(' ครั้ง', '') : tr('ค่ากลาง ', 'median ') + pct(t.med, 0)) + '</small></td>';
    const row = (label, k, U, drop) => '<tr' + (drop ? '' : ' class="bt-normal"') + '><td><b>' + label + '</b></td>' + RS_H.map(h => cell(U.h[h][k], drop)).join('') + '</tr>';
    el.innerHTML = '<thead><tr><th>' + tr('กลุ่ม', 'Group') + '</th>' + RS_H.map(h => '<th>' + tr('อีก ' + h + ' วัน', h + ' days on') + '<small>' + tr('% ที่ราคาสูงกว่าเดิม', 'share higher') + '</small></th>').join('') + '</tr></thead>'
      + as.map(k => { const U = rsSummary(STATS[k], opt.recent);
        return '<tbody><tr><th colspan="' + (RS_H.length + 1) + '" style="text-align:left;color:' + COL[k] + '">' + NAME[k] + ' · ' + (opt.recent ? tr(RS_RECENT + ' ปีล่าสุด', 'last ' + RS_RECENT + ' years') : tr('ตั้งแต่ ', 'since ') + STATS[k].first.slice(0, 4)) + '</th></tr>'
          + row(tr('หลังร่วงแรง · เงินสำรองเพิ่ม', 'After a drop · reserves rising'), 'rise', U, true)
          + row(tr('หลังร่วงแรง · เงินสำรองลด', 'After a drop · reserves falling'), 'fall', U, true)
          + row(tr('ทุกวันที่เงินสำรองเพิ่ม', 'Every day, reserves rising'), 'allRise', U, false)
          + row(tr('ทุกวันที่เงินสำรองลด', 'Every day, reserves falling'), 'allFall', U, false)
          + row(tr('ทุกวัน', 'Every day'), 'all', U, false) + '</tbody>'; }).join('');
  }

  function rsPoints(){
    const el = document.getElementById('rsPoints'); if(!el) return;
    const pts = [];
    ['btc', 'spx', 'gold'].filter(has).forEach(k => {
      const S = STATS[k], A = rsSummary(S, false), Rc = rsSummary(S, true), nm = NAME[k];
      const g = (U, h) => U.h[h].rise.n >= 3 && U.h[h].fall.n >= 3 ? U.h[h].rise.share - U.h[h].fall.share : null;
      const line = (U, h) => tr('เพิ่ม ' + ofn(U.h[h].rise) + ' กับ ลด ' + ofn(U.h[h].fall), 'rising ' + ofn(U.h[h].rise) + ', falling ' + ofn(U.h[h].fall));
      if(k === 'btc') pts.push(tr('BTC ' + RS_RECENT + ' ปีล่าสุด (ช่วงเดียวกับต้นฉบับ) ที่ 90 วัน: ' + line(Rc, 90) + ' ส่วนทั้งหมดตั้งแต่ ' + S.first.slice(0, 4) + ': ' + line(A, 90),
        'BTC, last ' + RS_RECENT + ' years (the original\'s window), at 90 days: ' + line(Rc, 90) + '. Since ' + S.first.slice(0, 4) + ': ' + line(A, 90) + '.'));
      else pts.push(tr(nm + ' ตั้งแต่ ' + S.first.slice(0, 4) + ' (ร่วงเกิน ' + pc(RS_DROP[k]) + ' ใน 2 สัปดาห์ ' + A.ev.length + ' ครั้ง) ที่ 90 วัน: ' + line(A, 90),
        nm + ' since ' + S.first.slice(0, 4) + ' (' + A.ev.length + ' drops of ' + pc(RS_DROP[k]) + '+ in 2 weeks), at 90 days: ' + line(A, 90) + '.'));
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
