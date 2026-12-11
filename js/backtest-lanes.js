(function(){
  // ---------- Event "lanes" chart shared by the backtests ----------
  // A price line (log scale) coloured green / red for the H calendar days after each event, by whether
  // the price was higher H days later; below it two lanes (one per kind of event) with ▲ / ▼ for each
  // event and the count on the right. Used by the bank-reserves, Hash Ribbons and SOFR sections.
  const DAY = 86400000;
  const dnum = s => Math.round(Date.parse(s + 'T00:00:00Z') / DAY);
  const C = { up: giC('#45d483'), down: giC('#ff6577'), px: giC('#5d6a85'), grid: giC('#1b2540'), mut: giC('#8e9bb5'), txt: giC('#eef3ff'), q: giC('#d4b26a') };
  const tr = (th, en) => (window.tr || (a => a))(th, en);
  const pc = x => x == null ? '–' : Math.round(x * 100) + '%';
  const pct = x => { if(x == null) return '–'; const t = (x * 100).toFixed(0); return +t === 0 ? '0%' : (x > 0 ? '+' : '') + t + '%'; };
  const loc = () => (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }); };

  // outcome of every event and every day at horizon h (calendar days); px may hold nulls
  function laneStats(o, h){
    const D = o.dates, px = o.px, n = D.length, dn = D.map(dnum), s0 = o.s0 || 0;
    const firstAt = t => { let lo = 0, hi = n - 1; if(dn[hi] < t) return null; while(lo < hi){ const m = (lo + hi) >> 1; if(dn[m] < t) lo = m + 1; else hi = m; } return lo; };
    const out = i => { if(px[i] == null) return null; let k = firstAt(dn[i] + h); while(k != null && k < n && px[k] == null) k++; return k == null || k >= n ? null : { k, ret: px[k] / px[i] - 1 }; };
    const ev = o.events.filter(e => e.i >= s0 && px[e.i] != null).map(e => Object.assign({}, e, { out: out(e.i) }));
    const t = [0, 1].map(l => { const d = ev.filter(e => e.lane === l && e.out); const up = d.filter(e => e.out.ret > 0).length; return { n: d.length, up, share: d.length ? up / d.length : null, all: ev.filter(e => e.lane === l).length }; });
    let a = 0, u = 0, k = 0;
    for(let i = s0; i < n; i++){ if(px[i] == null) continue; const t2 = dn[i] + h; while(k < n && (dn[k] < t2 || px[k] == null)) k++; if(k >= n) break; a++; if(px[k] > px[i]) u++; }
    return { ev, t, base: a ? u / a : null, pending: ev.filter(e => !e.out).length, dn };
  }

  // renders into `box`; o: { dates, px, s0, events:[{i, lane, from?, note?}], lanes:[{label, short}], hs, h,
  //   name, prefix, ticks, title, sub, aria, extra?(i) }
  function btLanes(box, o){
    if(!box) return null;
    const h = o.h, L0 = laneStats(o, h), s0 = o.s0 || 0, px = o.px, n = o.dates.length - s0, dn = L0.dn;
    const W = 1100, L = 150, R = 210, T = 14, PB = 300, xr = W - R;
    const x = i => L + (xr - L) * (i - s0) / Math.max(1, n - 1);
    const vals = px.slice(s0).filter(v => v != null && v > 0), lo = Math.log(Math.min.apply(null, vals) * 0.92), hi = Math.log(Math.max.apply(null, vals) * 1.06);
    const y = v => T + (PB - T) * (1 - (Math.log(v) - lo) / (hi - lo));
    const g = [];
    (o.ticks || []).forEach(v => { const yy = y(v); if(yy < T + 4 || yy > PB - 4) return; g.push('<line x1="' + L + '" x2="' + xr + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '" stroke="' + C.grid + '"/><text x="' + (L - 8) + '" y="' + (yy + 4).toFixed(1) + '" fill="' + C.mut + '" font-size="12" font-weight="700" text-anchor="end">' + (o.prefix || '') + v.toLocaleString('en-US') + '</text>'); });
    const y0 = +o.dates[s0].slice(0, 4), y1 = +o.dates[o.dates.length - 1].slice(0, 4), step = y1 - y0 > 14 ? 2 : 1, span = dn[dn.length - 1] - dn[s0];
    for(let yr = y0 + 1; yr <= y1 + 1; yr++){ if((yr - y0) % step) continue; const xx = L + (xr - L) * (dnum(yr + '-01-01') - dn[s0]) / span; if(xx > xr + 30) continue; g.push('<text x="' + xx.toFixed(1) + '" y="' + (PB + 18) + '" fill="' + C.mut + '" font-size="12" font-weight="700" text-anchor="middle">' + yr + '</text>'); }
    const seg = (a, b) => { let d = '', pen = false; for(let i = a; i <= b; i++){ if(px[i] == null || !(px[i] > 0)){ pen = false; continue; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(px[i]).toFixed(1); pen = true; } return d; };
    g.push('<path d="' + seg(s0, o.dates.length - 1) + '" fill="none" stroke="' + C.px + '" stroke-width="1.6"/>');
    L0.ev.forEach(e => { if(e.out) g.push('<path d="' + seg(e.i, e.out.k) + '" fill="none" stroke="' + (e.out.ret > 0 ? C.up : C.down) + '" stroke-width="2.6" stroke-linejoin="round"/>'); });
    const LY = [[PB + 34, PB + 104], [PB + 112, PB + 182]], HH = PB + 192;
    [0, 1].forEach(l => {
      const [a, b] = LY[l], t = L0.t[l], col = o.lanes[l].color || (l ? C.down : C.up);
      g.push('<rect x="4" y="' + a + '" width="' + (W - 8) + '" height="' + (b - a) + ('" rx="12" fill="' + giC('rgba(255,255,255,.045)') + '" stroke="' + giC('rgba(255,255,255,.08)') + '"/>'));
      g.push('<text x="18" y="' + (a + 30) + '" fill="' + col + '" font-size="15" font-weight="800">' + o.lanes[l].label + '</text>');
      g.push('<text x="18" y="' + (a + 50) + '" fill="' + C.mut + '" font-size="12">' + t.all + tr(' ครั้ง', ' events') + '</text>');
      g.push('<text x="' + (W - 18) + '" y="' + (a + 34) + '" text-anchor="end" fill="' + col + '"><tspan font-size="30" font-weight="800">' + t.up + '</tspan><tspan font-size="14" font-weight="700" dx="6">' + tr('จาก ', 'of ') + t.n + tr(' ครั้ง', '') + '</tspan></text>');
      g.push('<text x="' + (W - 18) + '" y="' + (a + 54) + '" text-anchor="end" fill="' + C.mut + '" font-size="12">' + tr('ราคาสูงกว่าเดิม (' + pc(t.share) + ')', 'ended higher (' + pc(t.share) + ')') + '</text>');
    });
    const last = [{ x: -99, lv: 0 }, { x: -99, lv: 0 }];
    L0.ev.forEach(e => {
      const ou = e.out, xx = x(e.i), yy = y(px[e.i]), ln = last[e.lane], lv = xx - ln.x < 22 ? (ln.lv + 1) % 2 : 0; last[e.lane] = { x: xx, lv };
      const my = LY[e.lane][0] + 36 + (lv ? -16 : 6), col = !ou ? C.mut : ou.ret > 0 ? C.up : C.down;
      g.push('<line x1="' + xx.toFixed(1) + '" x2="' + xx.toFixed(1) + '" y1="' + (yy + 6).toFixed(1) + '" y2="' + (my - 12) + '" stroke="' + C.mut + '" stroke-opacity=".55" stroke-dasharray="2 3"/>');
      g.push('<circle cx="' + xx.toFixed(1) + '" cy="' + yy.toFixed(1) + ('" r="5.5" fill="' + giC('#0b1020') + '" stroke="') + (ou ? col : C.txt) + '" stroke-width="2.4"/>');
      if(!ou) g.push('<circle cx="' + xx.toFixed(1) + '" cy="' + my + '" r="11" fill="none" stroke="' + C.q + '" stroke-width="1.6" stroke-dasharray="3 3"/><text x="' + xx.toFixed(1) + '" y="' + (my + 5) + '" fill="' + C.q + '" font-size="13" font-weight="800" text-anchor="middle">?</text>');
      else g.push('<circle cx="' + xx.toFixed(1) + '" cy="' + my + '" r="11" fill="' + col + '"/><path d="' + (ou.ret > 0 ? 'M' + (xx - 5).toFixed(1) + ' ' + (my + 3.5) + 'L' + (xx + 5).toFixed(1) + ' ' + (my + 3.5) + 'L' + xx.toFixed(1) + ' ' + (my - 5) + 'Z' : 'M' + (xx - 5).toFixed(1) + ' ' + (my - 3.5) + 'L' + (xx + 5).toFixed(1) + ' ' + (my - 3.5) + 'L' + xx.toFixed(1) + ' ' + (my + 5) + 'Z') + ('" fill="' + giC('#0b1020') + '"/>'));
    });

    const T0 = L0.t[0], T1 = L0.t[1], thin = T0.n < 3 || T1.n < 3, gap = thin ? 0 : T0.share - T1.share;
    const verdict = thin ? tr('ตัวอย่างน้อยเกินจะสรุป', 'too few cases to say') : gap >= 0.25 ? tr('ต่างกันที่ ' + h + ' วัน', 'differ at ' + h + ' days')
      : gap <= -0.25 ? tr('กลับกันที่ ' + h + ' วัน (' + o.lanes[1].short + 'ดีกว่า)', 'reversed at ' + h + ' days (' + o.lanes[1].short + ' did better)') : tr('แทบไม่ต่างกันที่ ' + h + ' วัน', 'barely differ at ' + h + ' days');
    const ofn = t => t.up + tr(' จาก ', ' of ') + t.n;
    const others = (o.hs || []).filter(k => k !== h).map(k => { const S = laneStats(o, k); return tr('ถ้าดู ' + k + ' วัน: ', 'At ' + k + ' days: ') + o.lanes[0].short + ' ' + ofn(S.t[0]) + tr(' กับ ', ', ') + o.lanes[1].short + ' ' + ofn(S.t[1]); });
    box.innerHTML = '<div class="rs-head"><h3>' + o.title + ' <em class="' + (thin || Math.abs(gap) < 0.25 ? 'flat' : gap < 0 ? 'rev' : '') + '">' + verdict + '</em></h3>'
      + '<p>' + o.sub + '</p>'
      + '<div class="rs-leg"><span><i style="background:' + C.up + '"></i>' + tr('อีก ' + h + ' วัน ราคาสูงกว่าวันนั้น', h + ' days later, above that day') + '</span><span><i style="background:' + C.down + '"></i>' + tr('ต่ำกว่าวันนั้น', 'below it') + '</span><span><i style="background:' + C.px + '"></i>' + tr('ราคา ' + o.name + ' (สเกลลอการิทึม)', o.name + ' price (log scale)') + '</span></div></div>'
      + '<div class="bt-chart bt-scroll rs-chart"><svg viewBox="0 0 ' + W + ' ' + HH + '" role="img" aria-label="' + (o.aria || o.name) + '">' + g.join('') + '</svg></div>'
      + '<div class="rs-foot"><b>' + tr('อีก ' + h + ' วัน ราคาสูงกว่าเดิม: ', 'Higher ' + h + ' days later: ') + o.lanes[0].short + ' ' + ofn(T0) + tr(' ครั้ง', '') + ' (' + pc(T0.share) + ') · ' + o.lanes[1].short + ' ' + ofn(T1) + tr(' ครั้ง', '') + ' (' + pc(T1.share) + ')</b>'
      + '<b>' + tr('เทียบ: วันทั่วไป ราว ' + pc(L0.base) + ' ของวัน ราคาอีก ' + h + ' วันสูงกว่าเดิม', 'Compare: on a typical day, the price was higher ' + h + ' days later ' + pc(L0.base) + ' of the time') + '</b>'
      + '<span>' + others.join(' · ') + (L0.pending ? ' · ' + tr('ยังไม่รู้ผล ' + L0.pending + ' ครั้ง', L0.pending + ' still pending') : '') + '</span></div>';

    const wrap = box.querySelector && box.querySelector('.rs-chart');
    if(window.btHover && wrap) window.btHover(wrap, { W, H: PB, L, R, T, B: 0, n, x: k => x(k + s0),
      label: i => dm(o.dates[i + s0]),
      bands: L0.ev.map(e => ({ from: Math.max(0, (e.from == null ? e.i : e.from) - s0), to: e.i - s0, name: (e.note || '') + (e.out ? ' → ' + pct(e.out.ret) + tr(' อีก ' + h + ' วัน', ' ' + h + ' days on') : '') })),
      series: [{ name: o.name, color: giC('#d9e0ef'), values: px.slice(s0), y: v => y(v), fmt: v => (o.prefix || '') + Math.round(v).toLocaleString('en-US') }],
      extra: o.extra ? i => o.extra(i + s0) : null });
    return L0;
  }

  // a self-contained block: horizon buttons + one panel per visible asset; call .draw() to redraw
  function btLaneBlock(rootId, cfg){
    const root = document.getElementById(rootId); if(!root) return null;
    const hs = cfg.hs || [30, 90, 180], st = { h: cfg.h || 90 };
    root.innerHTML = '<div class="yc-tg" role="group" aria-label="Horizon">' + hs.map(h => '<button type="button" data-v="' + h + ('" style="--c:' + giC('#eef3ff') + '">') + h + tr(' วัน', ' days') + '</button>').join('') + '</div><div class="bl-panels"></div>';
    const btns = root.querySelectorAll ? Array.from(root.querySelectorAll('button')) : [];
    const panels = root.querySelector ? root.querySelector('.bl-panels') : null;
    function draw(){
      btns.forEach(b => b.setAttribute('aria-pressed', String(+b.getAttribute('data-v') === st.h)));
      const as = cfg.assets();
      if(!panels) return;
      panels.innerHTML = as.length ? as.map((_, k) => '<div class="rs-panel" data-p="' + k + '"></div>').join('') : '<p class="muted">' + tr('เปิด BTC หรือ S&P 500 ด้านบนเพื่อดูกราฟ', 'Turn on BTC or the S&P 500 above to see the chart') + '</p>';
      const boxes = panels.querySelectorAll ? Array.from(panels.querySelectorAll('.rs-panel')) : [];
      as.forEach((a, k) => btLanes(boxes[k], Object.assign({ hs, h: st.h }, cfg.common || {}, a, { title: cfg.title(a), sub: cfg.sub(a, st.h) })));
    }
    btns.forEach(b => { b.onclick = () => { st.h = +b.getAttribute('data-v'); draw(); }; });
    draw();
    return { draw, state: st };
  }

  window.btLanes = btLanes; window.btLaneBlock = btLaneBlock; window.btLaneStats = laneStats;
})();
