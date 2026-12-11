(function(){
  // ---------- Fed net liquidity backtest: BTC and the S&P 500 while net liquidity rises or falls ----------
  // Weekly data from /.netlify/functions/netliq-history (Fed balance sheet − TGA − ON RRP, since Dec 2002),
  // loaded when the Backtest tab is first opened. Each week is read with the same rules as the Overview
  // card and the asset-tilt table: the 13-week change in % (window.NL_PCT, 3% by default) for the colour,
  // and the 4-week change in $ bn (NL_4W) for "money coming in / leaving". Then: was the price higher
  // 1, 3 and 6 months later? The latest week may still be trading, so it never counts as a result.
  const NL_H = [4, 13, 26], NL_4W = 100;
  const PCT = () => window.NL_PCT || 3;

  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const tally = a => { const r = a.filter(x => x != null); return { n: r.length, up: r.filter(x => x > 0).length, share: r.length ? r.filter(x => x > 0).length / r.length : null, med: median(r) }; };

  // D: { weeks, nl, spx?, btc? } → each week's zone and the returns that followed, grouped
  function nlStats(D){
    const n = D.weeks.length, nl = D.nl, P = PCT();
    const c13 = nl.map((v, i) => i >= 13 && nl[i - 13] ? v / nl[i - 13] - 1 : null);
    const c4 = nl.map((v, i) => i >= 4 ? v - nl[i - 4] : null);
    const zone = c13.map(c => c == null ? null : c * 100 >= P ? 1 : c * 100 <= -P ? -1 : 0);
    const mo = c4.map(c => c == null ? null : c >= NL_4W ? 1 : c <= -NL_4W ? -1 : 0);
    const fwd = (a, i, h) => a && i + h < n - 1 && a[i] != null && a[i + h] != null ? a[i + h] / a[i] - 1 : null;
    const grp = (a, test) => { const o = {}; NL_H.forEach(h => { const f = []; for(let i = 0; i < n; i++) if(test(i)) f.push(fwd(a, i, h)); o[h] = tally(f); }); return o; };
    const asset = k => { const a = D[k]; if(!a || !a.some(v => v != null)) return null;
      const from = a.findIndex(v => v != null), has = i => i >= from && a[i] != null;
      return { from, first: D.weeks[from],
        z: { up: grp(a, i => has(i) && zone[i] === 1), flat: grp(a, i => has(i) && zone[i] === 0), down: grp(a, i => has(i) && zone[i] === -1) },
        m: { up: grp(a, i => has(i) && mo[i] === 1), down: grp(a, i => has(i) && mo[i] === -1) },
        all: grp(a, i => has(i) && zone[i] != null) };
    };
    // stretches of the same colour (for the chart shading and the longest "money flowing out" run)
    const runs = []; let s = -1;
    for(let i = 0; i <= n; i++){
      const z = i < n ? zone[i] : null;
      if(s >= 0 && z !== zone[s]){ runs.push({ a: s, b: i - 1, z: zone[s] }); s = -1; }
      if(s < 0 && z != null && z !== 0) s = i;
    }
    const last = n - 1;
    // how many weeks the current colour has lasted
    let since = last; while(since > 0 && zone[since - 1] === zone[last]) since--;
    return { n, c13, c4, zone, mo, runs, spx: asset('spx'), btc: asset('btc'), gold: asset('gold'), first: D.weeks[0], last: D.weeks[last],
      now: { v: nl[last], c13: c13[last], c4: c4[last], zone: zone[last], since } };
  }

  async function nlLoad(){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 25000);
    try{
      const r = await fetch('/.netlify/functions/netliq-history?v=g1', { signal: ctrl.signal });
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if(!d || !Array.isArray(d.weeks) || d.weeks.length < 500 || !Array.isArray(d.nl) || d.nl.length !== d.weeks.length) throw new Error('bad payload');
      return d;
    }finally{ clearTimeout(t); }
  }
  window.nlStats = nlStats;   // tests

  const tr = window.tr || ((th) => th);
  const pct = (x, d) => { if(x == null) return '–'; const t = (x * 100).toFixed(d == null ? 0 : d); return +t === 0 ? '0%' : (x > 0 ? '+' : '') + t + '%'; };
  const pc = x => x == null ? '–' : Math.round(x * 100) + '%';
  const cls = x => x == null ? '' : x < 0 ? 'neg' : 'pos';
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const my = s => { const [y, m] = s.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString(loc, { month: 'short', year: 'numeric' }); };
  const tn = x => '$' + (x / 1000).toFixed(2) + ' tn';
  const bn = x => x == null ? '–' : (x > 0 ? '+' : x < 0 ? '−' : '') + '$' + Math.abs(Math.round(x)).toLocaleString('en-US') + ' bn';
  const usd = x => x >= 100 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + x.toFixed(2);
  const hlab = h => h === 4 ? tr('1 เดือน', '1 month') : h === 13 ? tr('3 เดือน', '3 months') : tr('6 เดือน', '6 months');
  const C = { nl: giC('#4dd0e1'), spx: giC('#d4b26a'), btc: giC('#f7931a'), gold: giC('#fff176'), up: giC('#45d483'), down: giC('#ff6577') };
  const NAME = { spx: 'S&P 500', btc: 'BTC', gold: tr('ทองคำ', 'Gold') };

  const view = { btc: true, spx: true, gold: true };
  let DATA = null, STATS = null, tog = null;
  const has = k => !!(STATS && STATS[k]);
  const on = k => view[k] && has(k);

  function nlRender(D){
    DATA = D; STATS = nlStats(D);
    const S = STATS, el = id => document.getElementById(id), N = S.now, P = PCT();
    if(!el('nlChart')) return;
    if(!tog && window.btToggles) tog = window.btToggles('nlToggles', view, nlDraw);
    if(tog){ tog.avail('btc', has('btc'), tr('ยังโหลดข้อมูล BTC ไม่ได้', 'BTC data has not loaded')); tog.avail('spx', has('spx'), tr('ยังโหลดข้อมูล S&P 500 ไม่ได้', 'S&P 500 data has not loaded'));  tog.avail('gold', has('gold'), tr('ยังโหลดข้อมูลทองคำไม่ได้', 'Gold data has not loaded')); }

    const zl = N.zone === 1 ? tr('เงินไหลเข้าระบบ', 'money flowing in') : N.zone === -1 ? tr('เงินไหลออกจากระบบ', 'money flowing out') : tr('เงินในระบบทรงตัว', 'money in the system steady');
    el('nlNow').innerHTML = '<div class="hr-now ' + (N.zone === -1 ? 'cap' : N.zone === 1 ? 'ok' : '') + '"><b>' + tr('ตอนนี้: ', 'Now: ') + (N.zone === 1 ? '🟢 ' : N.zone === -1 ? '🔴 ' : '🟡 ') + zl
      + ' (' + tr('3 เดือน ', '3 months ') + pct(N.c13, 1) + ')</b><span>' + tn(N.v) + tr(' · 4 สัปดาห์ ', ' · 4 weeks ') + bn(N.c4)
      + tr(' · เป็นแบบนี้มา ', ' · like this for ') + (S.n - S.now.since) + tr(' สัปดาห์', ' weeks') + tr(' · ยอดวันที่ ', ' · as of ') + dm(D.latest && D.latest.date || S.last) + '</span></div>';

    el('nlNote').innerHTML = tr('เงินในระบบจาก Fed = งบดุล Fed (FRED WALCL) ลบ บัญชีรัฐบาลสหรัฐที่ Fed (WTREGEN) ลบ Reverse Repo ข้ามคืน (RRPONTSYD) ยอดของวันพุธ ประกาศบ่ายวันพฤหัส จึงเริ่มนับราคาจากราคาปิดวันศุกร์ของสัปดาห์นั้น · ก่อน ก.พ. 2003 ยังไม่มีข้อมูล Reverse Repo นับเป็น 0 · S&P 500: Yahoo ^GSPC ไม่รวมเงินปันผล · BTC: blockchain.com ตั้งแต่ 2013 · ทองคำ: Yahoo GC=F (สัญญาทองล่วงหน้าเดือนใกล้สุด) ราคาปิดวันศุกร์ · สีใช้เกณฑ์เดียวกับการ์ดในแท็บภาพรวม (3 เดือนเพิ่มหรือลด ' + P + '% ขึ้นไป) · 4 สัปดาห์ใช้เกณฑ์เดียวกับตารางน้ำหนักสินทรัพย์ ($' + NL_4W + ' bn) · นับทุกสัปดาห์ สัปดาห์ติดกันซ้อนทับกันมาก ตัวอย่างที่เป็นอิสระจริงจึงน้อยกว่าจำนวนที่เห็น · อดีตไม่ได้บอกอนาคต',
      'Fed net liquidity = the Fed balance sheet (FRED WALCL) minus the US government\'s account at the Fed (WTREGEN) minus overnight reverse repo (RRPONTSYD). The Wednesday level comes out Thursday afternoon, so returns start from that week\'s Friday close · Before Feb 2003 there is no reverse-repo data; it counts as 0 · S&P 500: Yahoo ^GSPC, price only · BTC: blockchain.com since 2013 · Gold: Yahoo GC=F (front-month gold future), Friday close · Colours use the same rule as the Overview card (up or down ' + P + '% or more over 3 months) · The 4-week rows use the asset-tilt table\'s rule ($' + NL_4W + ' bn) · Every week is counted and neighbouring weeks overlap a lot, so there are fewer truly independent cases than the counts suggest · The past does not predict the future');
    nlDraw();
  }

  function nlDraw(){ nlChart(); nlTable(); nlPoints(); }

  function nlChart(){
    const D = DATA, S = STATS, box = document.getElementById('nlChart'); if(!box) return;
    const n = S.n, W = 900, H = 380, L = 46, R = 50, T = 12, B = 22;
    const x = i => L + (W - L - R) * i / (n - 1);
    const nl = D.nl.map(v => v / 1000);
    const lo = Math.floor(Math.min.apply(null, nl)), hi = Math.ceil(Math.max.apply(null, nl));
    const yN = v => T + (H - T - B) * (hi - v) / (hi - lo);
    const logScale = arr => { const v = arr.filter(z => z != null); const a = Math.log(Math.min.apply(null, v) * 0.85), b = Math.log(Math.max.apply(null, v) * 1.08); return z => T + (H - T - B) * (1 - (Math.log(z) - a) / (b - a)); };
    const yX = has('spx') ? logScale(D.spx) : null, yB = has('btc') ? logScale(D.btc) : null, yG = has('gold') ? logScale(D.gold) : null;
    const g = [];
    // colour stretches: green = money flowing in, red = flowing out (13-week rule)
    S.runs.forEach(r => g.push('<rect x="' + x(r.a).toFixed(1) + '" y="' + T + '" width="' + Math.max(1.5, x(r.b) - x(r.a)).toFixed(1) + '" height="' + (H - T - B) + '" fill="' + (r.z > 0 ? giC('rgba(69,212,131,.10)') : giC('rgba(255,101,119,.13)')) + '"/>'));
    let lastY = null;
    D.weeks.forEach((w, i) => { const y = +w.slice(0, 4); if(y !== lastY){ if(lastY != null && y % 2 === 0) g.push('<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#1b2540') + '"/><text x="') + x(i).toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + y + '</text>'); lastY = y; } });
    // net liquidity on the right axis ($ tn)
    const step = hi - lo > 6 ? 2 : 1;
    for(let v = lo; v <= hi; v += step) g.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yN(v).toFixed(1) + '" y2="' + yN(v).toFixed(1) + ('" stroke="' + giC('#24304a') + '" stroke-dasharray="3 4"/><text x="') + (W - R + 4) + '" y="' + (yN(v) + 3).toFixed(1) + '" fill="' + C.nl + '" font-size="10">$' + v + 'T</text>');
    const path = (arr, fy) => { let d = '', pen = false; arr.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + fy(v).toFixed(1); pen = true; }); return d; };
    const ticks = (vals, fy, col, xx, fmt) => vals.forEach(v => { const y = fy(v); if(y > T + 4 && y < H - B - 4) g.push('<text x="' + xx + '" y="' + (y + 3).toFixed(1) + '" fill="' + col + '" font-size="10" text-anchor="end">' + fmt(v) + '</text>'); });
    const kfmt = v => v >= 1000 ? (v / 1000) + 'k' : String(v);
    if(on('spx')){ ticks([500, 1000, 2000, 4000, 7000], yX, C.spx, L - 4, kfmt); g.push('<path d="' + path(D.spx, yX) + '" fill="none" stroke="' + C.spx + '" stroke-width="1.6"/>'); }
    if(on('btc')){ ticks([100, 1000, 10000, 100000], yB, C.btc, on('spx') ? W - R - 4 : L - 4, v => '$' + kfmt(v)); g.push('<path d="' + path(D.btc, yB) + '" fill="none" stroke="' + C.btc + '" stroke-width="1.5"/>'); }
    if(on('gold')) g.push('<path d="' + path(D.gold, yG) + '" fill="none" stroke="' + C.gold + '" stroke-width="1.4"/>');
    g.push('<path d="' + path(nl, yN) + '" fill="none" stroke="' + C.nl + '" stroke-width="2.2"/>');
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('กราฟเงินในระบบจาก Fed เทียบ S&P 500 และ BTC', 'Fed net liquidity against the S&P 500 and BTC') + '">' + g.join('') + '</svg>';

    const series = [{ name: tr('เงินในระบบ', 'Net liquidity'), color: C.nl, values: nl, y: yN, fmt: v => '$' + v.toFixed(2) + 'T' }];
    if(on('spx')) series.push({ name: 'S&P 500', color: C.spx, values: D.spx, y: yX, fmt: v => v.toLocaleString('en-US', { maximumFractionDigits: 0 }) });
    if(on('btc')) series.push({ name: 'BTC', color: C.btc, values: D.btc, y: yB, fmt: usd });
    if(on('gold')) series.push({ name: NAME.gold, color: C.gold, values: D.gold, y: yG, fmt: usd });
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x,
      label: i => tr('สัปดาห์ถึง ', 'Week to ') + dm(D.weeks[i]),
      bands: S.runs.map(r => ({ from: r.a, to: r.b, name: r.z > 0 ? tr('🟢 เงินไหลเข้าระบบ', '🟢 Money flowing in') : tr('🔴 เงินไหลออกจากระบบ', '🔴 Money flowing out') })),
      series,
      extra: i => S.c13[i] == null ? '' : '<div class="d">' + tr('3 เดือน ', '3 months ') + pct(S.c13[i], 1) + (S.c4[i] == null ? '' : tr(' · 4 สัปดาห์ ', ' · 4 weeks ') + bn(S.c4[i])) + '</div>' });
  }

  function nlTable(){
    const t = document.getElementById('nlChecks'); if(!t) return;
    const as = ['btc', 'spx', 'gold'].filter(on), P = PCT();
    if(!as.length){ t.innerHTML = window.btNoAsset ? window.btNoAsset() : ''; return; }
    const cell = g => '<td class="' + (g.share == null ? '' : g.share >= 0.5 ? 'pos' : 'neg') + '">' + pc(g.share) + '<small>' + tr('ค่ากลาง ', 'median ') + pct(g.med, 1) + ' · ' + g.n + tr(' สัปดาห์', ' wks') + '</small></td>';
    const row = (label, G, base) => '<tr' + (base ? ' class="bt-normal"' : '') + '><td><b>' + label + '</b></td>' + NL_H.map(h => cell(G[h])).join('') + '</tr>';
    t.innerHTML = '<thead><tr><th>' + tr('สัปดาห์ที่', 'Weeks when') + '</th>' + NL_H.map(h => '<th>' + tr('อีก ', '') + hlab(h) + tr('', ' later') + '<small>' + tr('% ที่ราคาสูงกว่าเดิม', 'share higher') + '</small></th>').join('') + '</tr></thead>'
      + as.map(k => { const A = STATS[k];
        return '<tbody><tr><th colspan="' + (NL_H.length + 1) + '" style="text-align:left;color:' + C[k] + '">' + NAME[k] + ' · ' + tr('ตั้งแต่ ', 'since ') + my(A.first) + '</th></tr>'
          + row(tr('🟢 3 เดือนเพิ่ม ' + P + '% ขึ้นไป', '🟢 Up ' + P + '%+ over 3 months'), A.z.up)
          + row(tr('🟡 3 เดือนเปลี่ยนไม่ถึง ' + P + '%', '🟡 Changed less than ' + P + '% over 3 months'), A.z.flat)
          + row(tr('🔴 3 เดือนลด ' + P + '% ขึ้นไป', '🔴 Down ' + P + '%+ over 3 months'), A.z.down)
          + row(tr('4 สัปดาห์เพิ่ม $' + NL_4W + ' bn ขึ้นไป', '4 weeks: up $' + NL_4W + ' bn or more'), A.m.up)
          + row(tr('4 สัปดาห์ลด $' + NL_4W + ' bn ขึ้นไป', '4 weeks: down $' + NL_4W + ' bn or more'), A.m.down)
          + row(tr('ทุกสัปดาห์', 'Every week'), A.all, true) + '</tbody>'; }).join('');
  }

  function nlPoints(){
    const el = document.getElementById('nlPoints'); if(!el) return;
    const S = STATS, D = DATA, pts = [], P = PCT();
    ['btc', 'spx', 'gold'].filter(has).forEach(k => {
      const A = S[k], nm = NAME[k], u = A.z.up[13], d = A.z.down[13], a = A.all[13];
      const gap = u.share != null && d.share != null ? Math.round((u.share - d.share) * 100) : null;
      pts.push(tr(nm + ' อีก 3 เดือน: สัปดาห์ที่ 🟢 เงินไหลเข้า ราคาสูงกว่าเดิม ' + pc(u.share) + ' (ค่ากลาง ' + pct(u.med, 1) + ') สัปดาห์ที่ 🔴 เงินไหลออก ' + pc(d.share) + ' (ค่ากลาง ' + pct(d.med, 1) + ') เทียบกับทุกสัปดาห์ ' + pc(a.share)
          + (gap == null ? '' : Math.abs(gap) < 5 ? ' แทบไม่ต่างกัน' : gap > 0 ? ' ช่วงเงินไหลเข้าดีกว่า ' + gap + ' จุด' : ' กลับกัน ช่วงเงินไหลออกดีกว่า ' + (-gap) + ' จุด'),
        nm + ' 3 months later: in 🟢 money-in weeks it was higher ' + pc(u.share) + ' of the time (median ' + pct(u.med, 1) + '), in 🔴 money-out weeks ' + pc(d.share) + ' (median ' + pct(d.med, 1) + '), against ' + pc(a.share) + ' for every week'
          + (gap == null ? '.' : Math.abs(gap) < 5 ? ', barely different.' : gap > 0 ? ', ' + gap + ' points better when money was coming in.' : ', the reverse: ' + (-gap) + ' points better when money was leaving.')));
      const mu = A.m.up[4], md = A.m.down[4];
      pts.push(tr(nm + ' อีก 1 เดือน หลัง 4 สัปดาห์ที่เงินเพิ่ม $' + NL_4W + ' bn ขึ้นไป สูงกว่าเดิม ' + pc(mu.share) + ' หลังเงินลดเท่ากัน ' + pc(md.share) + ' (ทุกสัปดาห์ ' + pc(A.all[4].share) + ')',
        nm + ' 1 month later: after 4 weeks with $' + NL_4W + ' bn+ coming in it was higher ' + pc(mu.share) + ' of the time, after the same amount leaving ' + pc(md.share) + ' (every week ' + pc(A.all[4].share) + ').'));
    });
    // 2008: the Fed poured money in while stocks were still crashing, which blurs the full-history split
    if(has('spx') && D.weeks[0] < '2010-01-01'){
      const i0 = D.weeks.findIndex(w => w >= '2010-01-01'), cut = a => a ? a.slice(i0) : a;
      const R = nlStats({ weeks: D.weeks.slice(i0), nl: D.nl.slice(i0), spx: cut(D.spx), btc: null }).spx;
      if(R){ const u = R.z.up[13], d = R.z.down[13];
        pts.push(tr('S&P 500 ตั้งแต่ปี 2010 (ไม่นับวิกฤตปี 2008 ที่ Fed อัดเงินตอนหุ้นยังร่วงอยู่): อีก 3 เดือน หลังสัปดาห์ 🟢 สูงกว่าเดิม ' + pc(u.share) + ' หลังสัปดาห์ 🔴 ' + pc(d.share) + ' (ทุกสัปดาห์ ' + pc(R.all[13].share) + ')',
          'S&P 500 since 2010 (leaving out 2008, when the Fed poured money in while stocks were still falling): 3 months later it was higher ' + pc(u.share) + ' of the time after 🟢 weeks and ' + pc(d.share) + ' after 🔴 weeks (every week ' + pc(R.all[13].share) + ').')); }
    }
    // the longest "money flowing out" stretch, and what prices did during it
    const outs = S.runs.filter(r => r.z < 0).sort((a, b) => (b.b - b.a) - (a.b - a.a));
    if(outs.length){
      const r = outs[0], ch = a => a && a[r.a] != null && a[r.b] != null ? a[r.b] / a[r.a] - 1 : null;
      const parts = ['spx', 'btc', 'gold'].filter(k => ch(D[k]) != null).map(k => NAME[k] + ' ' + pct(ch(D[k]), 0));
      pts.push(tr('ช่วงเงินไหลออกนานที่สุด: ' + my(D.weeks[r.a]) + ' – ' + my(D.weeks[r.b]) + ' (' + (r.b - r.a + 1) + ' สัปดาห์' + (parts.length ? ' ระหว่างนั้น ' + parts.join(' · ') : '') + ')',
        'Longest money-out stretch: ' + my(D.weeks[r.a]) + ' – ' + my(D.weeks[r.b]) + ' (' + (r.b - r.a + 1) + ' weeks' + (parts.length ? '; over it ' + parts.join(' · ') : '') + ').'));
    }
    pts.push(tr('ก่อนปี 2008 เงินในระบบแทบไม่ขยับ สัปดาห์สีเขียวและแดงส่วนใหญ่จึงมาจากปี 2008 เป็นต้นมา ซึ่งมีไม่กี่รอบใหญ่ (QE 2008–14, โควิด 2020–21, QT 2022–) ใช้ดูทิศทางของเงินในระบบประกอบ ไม่ใช่สัญญาณซื้อขาย',
      'Before 2008 net liquidity barely moved, so most green and red weeks come from 2008 on, a handful of big cycles (QE 2008–14, COVID 2020–21, QT from 2022). Use it as context on where money is heading, not as a trading signal.'));
    el.innerHTML = pts.map(s => '<li>' + s + '</li>').join('');
  }

  let started = false;
  window.btNetLiqActivate = async function(){
    if(started) return; started = true;
    try{ nlRender(await nlLoad()); }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('nlStatus');
      if(s) s.textContent = tr('ดึงข้อมูลเงินในระบบจาก Fed ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the Fed net-liquidity data. Open this tab again to retry.');
    }
  };
  window.__nlTest = { nlRender, nlLoad, view };
})();
