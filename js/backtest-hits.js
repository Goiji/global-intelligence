(function(){
  // ---------- 🎯 Indicator hit rate: how often each asset-tilt vote was followed by the move it pointed to ----------
  // The votes are the asset tilt table's own RULES (js/allocation.js, window.__allocTest.RULES), replayed on
  // every week of history, so the score matches what the table says today. Only indicators with free
  // history are tested (IH_HAVE); the rest are listed as "not testable yet".
  // Data: /.netlify/functions/indicator-history (weekly) + /.netlify/functions/dvol-history (daily → weekly).
  // For each indicator, column (now = today's level, next = 1-month direction) and asset:
  //   up signal (vote +1) is right when the price is higher H weeks later; down signal (−1) when it is not.
  //   "Guessing" = how often the price rose (or fell) over H weeks anyway, on the same weeks the indicator had data.
  //   Edge = hit rate − that normal rate, in percentage points ("จุด").
  const IH_H = [4, 13, 26], IH_LAG = 4, IH_MIN_N = 26, IH_MIN_RUNS = 4, IH_GOOD = 5;
  const IH_ASSETS = ['btc', 'spx'];
  const isNum = (v) => typeof v === 'number' && isFinite(v);

  // week i → the input object a rule's read() expects (null = no reading that week)
  const lag = (a, i) => (a && i >= IH_LAG && isNum(a[i - IH_LAG]) ? a[i - IH_LAG] : null);
  const IH_INPUT = {
    ry:     (D, i) => ({ v: D.ry[i], ch: lag(D.ry, i) == null ? null : D.ry[i] - lag(D.ry, i) }),
    curve:  (D, i) => ({ v: D.curve[i] }),
    vix:    (D, i) => ({ v: D.vix[i], m: lag(D.vix, i) }),
    hy:     (D, i) => ({ v: D.hy[i], ch: lag(D.hy, i) == null ? null : D.hy[i] - lag(D.hy, i) }),
    dollar: (D, i) => ({ v: D.dollar[i], pct: lag(D.dollar, i) ? (D.dollar[i] / lag(D.dollar, i) - 1) * 100 : null }),
    sofr:   (D, i) => ({ v: D.sofr[i] }),
    pi:     (D, i) => ({ v: D.pi[i], sinceCross: D.piCross && isNum(D.piCross[i]) ? D.piCross[i] : null }),
    dvol:   (D, i) => ({ v: D.dvol[i], ch: lag(D.dvol, i) == null ? null : D.dvol[i] - lag(D.dvol, i) }),
    cot:    (D, i) => ({ pct: D.cot[i] }),
    nl:     (D, i) => ({ v: D.nl[i], p13: i >= 13 && D.nl[i - 13] ? (D.nl[i] / D.nl[i - 13] - 1) * 100 : null, c4: lag(D.nl, i) == null ? null : D.nl[i] - lag(D.nl, i) })
  };
  // the field a "1-month direction" reading needs (a week without it has no reading in that column)
  const IH_LAGF = { ry: 'ch', vix: 'm', hy: 'ch', dollar: 'pct', dvol: 'ch', nl: 'c4' };
  // the field a "today's level" reading needs, where the level itself is a change
  const IH_NOWF = { nl: 'p13', cot: 'pct' };
  const IH_HAVE = Object.keys(IH_INPUT);

  // one row per (rule, column, asset) the rule votes on
  function ihTests(RULES){
    const out = [];
    (RULES || []).forEach(r => {
      if(IH_HAVE.indexOf(r.key) < 0) return;
      ['now', 'next'].forEach(col => r.watch[col].forEach(a => { if(IH_ASSETS.indexOf(a) >= 0) out.push({ rule: r, key: r.key, col, asset: a }); }));
    });
    return out;
  }
  function ihMissing(RULES){
    const seen = {};
    (RULES || []).forEach(r => {
      if(IH_HAVE.indexOf(r.key) >= 0) return;
      IH_ASSETS.forEach(a => { if(r.watch.now.indexOf(a) >= 0 || r.watch.next.indexOf(a) >= 0) (seen[a] = seen[a] || []).push(r); });
    });
    return seen;
  }

  // vote of one test on week i: +1 / −1 / 0, or null when there is no reading
  function ihVote(D, t, i){
    const a = D[t.key];
    if(!a || !isNum(a[i])) return null;
    const x = IH_INPUT[t.key](D, i);
    if(t.col === 'next' && IH_LAGF[t.key] && !isNum(x[IH_LAGF[t.key]])) return null;
    if(t.col === 'now' && IH_NOWF[t.key] && !isNum(x[IH_NOWF[t.key]])) return null;
    let o; try{ o = t.rule.read(x); }catch(e){ return null; }
    return (o && o[t.col] && o[t.col][t.asset]) || 0;
  }

  // hit rate of one test at horizon H (weeks)
  function ihStat(D, t, H){
    const px = D[t.asset]; if(!px) return null;
    let n = 0, up = 0;
    const s = { 1: { n: 0, ok: 0, runs: 0 }, '-1': { n: 0, ok: 0, runs: 0 } };
    let prev = 0, first = null, last = null;
    for(let i = 0; i < D.weeks.length; i++){
      const v = ihVote(D, t, i);
      if(v == null){ prev = 0; continue; }
      const j = i + H;
      const f = j < D.weeks.length && isNum(px[i]) && isNum(px[j]) && px[i] > 0 ? px[j] / px[i] - 1 : null;
      if(f == null){ prev = v; continue; }
      if(first == null) first = D.weeks[i];
      last = D.weeks[i];
      n++; if(f > 0) up++;
      if(v){ const g = s[v]; g.n++; if((v > 0 && f > 0) || (v < 0 && f <= 0)) g.ok++; if(prev !== v) g.runs++; }
      prev = v;
    }
    if(!n) return null;
    const base = up / n;
    const side = (g, b) => g.n ? { n: g.n, runs: g.runs, hit: g.ok / g.n, base: b, edge: g.ok / g.n - b } : { n: 0, runs: 0, hit: null, base: b, edge: null };
    const U = side(s[1], base), Dn = side(s[-1], 1 - base);
    const m = U.n + Dn.n;
    const edge = m ? ((U.n ? U.n * U.edge : 0) + (Dn.n ? Dn.n * Dn.edge : 0)) / m : null;
    const thin = m < IH_MIN_N || (U.runs + Dn.runs) < IH_MIN_RUNS;
    return { n, base, up: U, down: Dn, edge, signals: m, thin, first, last };
  }

  // today's vote: the latest week with a reading
  function ihToday(D, t){
    for(let i = D.weeks.length - 1; i >= Math.max(0, D.weeks.length - 8); i--){ const v = ihVote(D, t, i); if(v != null) return v; }
    return null;
  }

  // daily DVOL → weekly last close on D.weeks
  function ihMergeDvol(D, dv){
    if(!dv || !Array.isArray(dv.dates) || !Array.isArray(dv.dvol)) return D;
    const m = new Map();
    dv.dates.forEach((d, i) => {
      const v = dv.dvol[i]; if(!isNum(v)) return;
      const ms = Date.parse(d + 'T00:00:00Z'), dow = new Date(ms).getUTCDay();
      m.set(new Date(ms + ((5 - dow + 7) % 7) * 86400000).toISOString().slice(0, 10), v);
    });
    D.dvol = D.weeks.map(w => (m.has(w) ? m.get(w) : null));
    if(!D.dvol.some(isNum)) delete D.dvol;
    return D;
  }

  // weekly Fed net liquidity (same Friday weeks) → D.nl
  function ihMergeNl(D, nl){
    if(!nl || !Array.isArray(nl.weeks) || !Array.isArray(nl.nl)) return D;
    const m = new Map(); nl.weeks.forEach((w, i) => { if(isNum(nl.nl[i])) m.set(w, nl.nl[i]); });
    D.nl = D.weeks.map(w => (m.has(w) ? m.get(w) : null));
    if(!D.nl.some(isNum)) delete D.nl;
    return D;
  }

  function ihAll(D, RULES, H){
    return ihTests(RULES).map(t => ({ t, s: ihStat(D, t, H), today: ihToday(D, t) })).filter(x => x.s);
  }
  window.__ihTest = { ihTests, ihMissing, ihVote, ihStat, ihToday, ihMergeDvol, ihMergeNl, ihAll, IH_INPUT };

  // ---------- drawing ----------
  const tr = window.tr || ((th) => th);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const pc = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
  const pts = (x) => { if(x == null) return '–'; const v = Math.round(x * 100); return (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v); };
  const NAME = { btc: 'BTC', spx: 'S&P 500' };
  const HLBL = { 4: tr('1 เดือน', '1 month'), 13: tr('3 เดือน', '3 months'), 26: tr('6 เดือน', '6 months') };
  const COL = { now: tr('ดูตัวเลขตอนนั้นว่าสูงหรือต่ำ', 'is the number high or low right then'), next: tr('ดูว่าเดือนที่ผ่านมาตัวเลขขยับขึ้นหรือลงเร็วแค่ไหน', 'how fast the number moved over the past month') };
  const COLX = { 'nl:now': tr('ดูว่า 3 เดือนที่ผ่านมาเงินเพิ่มขึ้นหรือลดลง', 'whether it grew or shrank over the past 3 months'),
    'cot:now': tr('ดูว่า 3 เดือนที่ผ่านมาตัวเลขเพิ่มขึ้นหรือลดลง', 'whether it grew or shrank over the past 3 months') };
  // short tag next to the name, so the two cards of one indicator (high or low / moving fast) tell apart at a glance
  const TAG = { now: tr('ดูว่าสูงหรือต่ำ', 'high or low?'), next: tr('ดูว่าขยับเร็วแค่ไหน', 'moving fast?') };
  const TAGX = { 'nl:now': tr('ดูว่าเพิ่มหรือลดใน 3 เดือน', 'up or down over 3 months?'), 'cot:now': tr('ดูว่าเพิ่มหรือลดใน 3 เดือน', 'up or down over 3 months?') };
  const yr = (d) => (d ? d.slice(0, 4) : '');
  const grade = (s) => (s.thin || s.edge == null ? 'thin' : s.edge >= IH_GOOD / 100 ? 'good' : s.edge <= -IH_GOOD / 100 ? 'bad' : 'meh');
  const GRADE = { good: tr('ชี้ถูกบ่อยกว่าปกติ', 'Better than normal'), meh: tr('พอ ๆ กับปกติ', 'About normal'), bad: tr('แย่กว่าปกติ', 'Worse than normal'), thin: tr('ตัวอย่างน้อย ยังสรุปไม่ได้', 'Too few cases to tell') };

  // ring: the arc = how often it was right, the white notch = the normal rate
  function ring(g, kind){
    const R = 19, C = 2 * Math.PI * R, cx = 24, cy = 24;
    if(g.hit == null) return '<svg class="ih-ring" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="' + R + '" class="tr"/><text x="24" y="28" text-anchor="middle" class="na">–</text></svg>';
    const a = g.base * 2 * Math.PI - Math.PI / 2, x1 = cx + Math.cos(a) * (R - 6), y1 = cy + Math.sin(a) * (R - 6), x2 = cx + Math.cos(a) * (R + 6), y2 = cy + Math.sin(a) * (R + 6);
    const cls = g.edge >= IH_GOOD / 100 ? 'good' : g.edge <= -IH_GOOD / 100 ? 'bad' : 'meh';
    return '<svg class="ih-ring ' + kind + '" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="' + R + '" class="tr"/>'
      + '<circle cx="24" cy="24" r="' + R + '" class="arc ' + cls + '" stroke-dasharray="' + (g.hit * C).toFixed(2) + ' ' + C.toFixed(2) + '" transform="rotate(-90 24 24)"/>'
      + '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" class="base"/>'
      + '<text x="24" y="28" text-anchor="middle">' + Math.round(g.hit * 100) + '</text></svg>';
  }
  // each card's rule in plain words (same thresholds as RULES in js/allocation.js) · null = the rule never points that way
  const RT = (th, en) => tr(th, en);
  const IH_RULE_TXT = {
    'ry:now':      { up: RT('ต่ำกว่า 1%', 'below 1%'), down: RT('2% ขึ้นไป', '2% or more') },
    'ry:next':     { up: RT('ลดลง 0.25 ขึ้นไปใน 1 เดือน', 'down 0.25 or more in a month'), down: RT('เพิ่มขึ้น 0.25 ขึ้นไปใน 1 เดือน', 'up 0.25 or more in a month') },
    'curve:now':   { up: null, down: RT('ติดลบ (กลับหัว)', 'below 0 (inverted)') },
    'vix:now':     { up: RT('ต่ำกว่า 20 (ตลาดนิ่ง)', 'below 20 (calm)'), down: RT('30 ขึ้นไป (กลัวหนัก)', '30 or more (heavy fear)') },
    'vix:next':    { up: RT('ยังสูง 25 ขึ้นไป แต่ลดลงจากเดือนก่อน', 'still 25+ but lower than a month ago'), down: RT('พุ่งขึ้น 25% ขึ้นไปจากเดือนก่อน', 'up 25% or more on a month ago') },
    'hy:now':      { up: RT('ต่ำกว่า 3.5% (บริษัทกู้เงินง่าย)', 'below 3.5% (companies borrow easily)'), down: RT('5% ขึ้นไป (บริษัทกู้เงินยาก)', '5% or more (borrowing is hard)') },
    'hy:next':     { up: RT('แคบลง 0.5% ขึ้นไปใน 1 เดือน', 'narrower by 0.5% or more in a month'), down: RT('กว้างขึ้น 0.5% ขึ้นไปใน 1 เดือน', 'wider by 0.5% or more in a month') },
    'dollar:next': { up: RT('ดอลลาร์อ่อนลง 1.5% ขึ้นไปใน 1 เดือน', 'dollar down 1.5% or more in a month'), down: RT('ดอลลาร์แข็งขึ้น 1.5% ขึ้นไปใน 1 เดือน', 'dollar up 1.5% or more in a month') },
    'sofr:now':    { up: RT('ติดลบ (เงินสดล้นระบบ)', 'below 0 (plenty of cash)'), down: RT('เกิน +5 bp (เงินสดตึง)', 'above +5 bp (cash is tight)'), spxUp: null },
    'pi:now':      { up: null, down: RT('เส้นแดงสูงถึง 90% ของเส้นฟ้า หรือเพิ่งแตะกันใน 3 เดือน', 'red line at 90%+ of the blue one, or they touched in the last 3 months') },
    'dvol:now':    { up: null, down: RT('80 ขึ้นไป (ตื่นตระหนก)', '80 or more (panic)') },
    'dvol:next':   { up: RT('ลดลง 10 จุดขึ้นไปใน 1 เดือน', 'down 10 pts or more in a month'), down: RT('เพิ่มขึ้น 10 จุดขึ้นไปใน 1 เดือน', 'up 10 pts or more in a month') },
    'nl:now':      { up: RT('3 เดือนล่าสุดเพิ่มขึ้น 3% ขึ้นไป', 'up 3% or more over 3 months'), down: RT('3 เดือนล่าสุดลดลง 3% ขึ้นไป', 'down 3% or more over 3 months') },
    'nl:next':     { up: RT('4 สัปดาห์เพิ่มขึ้น $100 พันล้านขึ้นไป', 'up $100 bn or more in 4 weeks'), down: RT('4 สัปดาห์ลดลง $100 พันล้านขึ้นไป', 'down $100 bn or more in 4 weeks') },
    'cot:now':     { up: RT('กองทุนระยะยาวใน CME เพิ่มการถือซื้อ 3% ของสัญญาทั้งหมดขึ้นไปใน 3 เดือน', 'asset managers on CME added 3%+ of all contracts to their net long in 3 months'), down: RT('กองทุนระยะยาวใน CME ลดการถือซื้อ 3% ของสัญญาทั้งหมดขึ้นไปใน 3 เดือน', 'asset managers on CME cut their net long by 3%+ of all contracts in 3 months') }
  };
  function ruleTxt(t, kind){
    const r = IH_RULE_TXT[t.key + ':' + t.col]; if(!r) return undefined;
    if(t.asset === 'spx' && kind === 'up' && 'spxUp' in r) return r.spxUp;
    return r[kind];
  }
  function side(g, kind, t){
    const lbl = kind === 'up' ? tr('▲ ชี้ขึ้น', '▲ Says up') : tr('▼ ชี้ลง', '▼ Says down');
    const when = ruleTxt(t, kind);
    const whenHtml = when ? '<em class="ih-when">' + esc(tr('เมื่อ ', 'when ') + when) + '</em>' : '';
    if(when === null) return '<div class="ih-side off"><b>' + lbl + '</b><span class="muted">' + esc(kind === 'up' ? tr('ตัวนี้ใช้เตือนขาลงอย่างเดียว ไม่มีเกณฑ์ชี้ขึ้น', 'only warns of falls, has no up rule') : tr('ตัวนี้ไม่มีเกณฑ์ชี้ลง', 'has no down rule')) + '</span></div>';
    if(!g.n) return '<div class="ih-side off"><div><b>' + lbl + '</b>' + whenHtml + '<span class="muted">' + esc(tr('ช่วงที่มีข้อมูล ยังไม่เคยเข้าเกณฑ์นี้', 'never happened in the data we have')) + '</span></div></div>';
    const what = kind === 'up' ? tr('ขึ้น', 'up') : tr('ลง', 'down'), norm = kind === 'up' ? tr('ขึ้นเอง', 'rises') : tr('ลงเอง', 'falls');
    return '<div class="ih-side ' + kind + '">' + ring(g, kind) + '<div><b>' + lbl + '</b>' + whenHtml
      + '<span>' + esc(tr(HLBL[H] + 'ต่อมา ราคา' + what + ' ' + pc(g.hit) + ' ของครั้ง', HLBL[H] + ' later the price was ' + what + ' ' + pc(g.hit) + ' of the time')) + '</span>'
      + '<span class="muted">' + esc(tr('ปกติราคา' + norm + ' ' + pc(g.base) + ' ของเวลา', 'normally ' + norm + ' ' + pc(g.base) + ' of the time')) + '</span>'
      + '<small>' + esc(tr(g.n + ' สัปดาห์ · ' + g.runs + ' ช่วง', g.n + ' weeks · ' + g.runs + (g.runs === 1 ? ' stretch' : ' stretches'))) + '</small></div></div>';
  }
  function tile(x){
    const s = x.s, t = x.t, g = grade(s);
    const today = x.today == null ? '' : x.today > 0 ? '<span class="ih-now g">' + esc(tr('ตอนนี้ชี้ขึ้น', 'Now: up')) + '</span>'
      : x.today < 0 ? '<span class="ih-now r">' + esc(tr('ตอนนี้ชี้ลง', 'Now: down')) + '</span>' : '<span class="ih-now">' + esc(tr('ตอนนี้ไม่ชี้ทาง', 'Now: no signal')) + '</span>';
    return '<div class="ih-tile ' + g + '">'
      + '<div class="ih-top"><div><b>' + esc(t.rule.name) + ' <span class="ih-tag ' + t.col + '">' + esc(TAGX[t.key + ':' + t.col] || TAG[t.col]) + '</span></b><small>' + esc(COLX[t.key + ':' + t.col] || COL[t.col]) + ' · ' + esc(tr('ข้อมูล ', 'data ') + yr(s.first) + '–' + yr(s.last)) + '</small></div>'
      + '<div class="ih-score"><b>' + (s.edge == null ? '–' : pts(s.edge)) + '</b><small>' + esc(tr('จุด', 'pts')) + '</small></div></div>'
      + '<div class="ih-grade">' + esc(GRADE[g]) + today + '</div>'
      + '<div class="ih-sides">' + side(s.up, 'up', t) + side(s.down, 'down', t) + '</div></div>';
  }

  let DATA = null, H = 13, tog = null;
  const view = { btc: true, spx: true };
  const el = (id) => document.getElementById(id);

  function summary(rows, asset){
    const ok = rows.filter(x => !x.s.thin && x.s.edge != null).sort((a, b) => b.s.edge - a.s.edge);
    if(!ok.length) return tr('ยังมีข้อมูลไม่พอ', 'Not enough data yet');
    const best = ok[0], worst = ok[ok.length - 1], nGood = ok.filter(x => x.s.edge >= IH_GOOD / 100).length;
    const nm = (x) => x.t.rule.name + ' ' + pts(x.s.edge);
    return tr(NAME[asset] + ' เช็กราคา ' + HLBL[H] + 'ต่อมา: ชี้ถูกบ่อยกว่าปกติ ' + nGood + ' จาก ' + ok.length + ' ตัว · ดีสุด ' + nm(best) + (worst !== best && worst.s.edge < 0 ? ' · แย่สุด ' + nm(worst) : ''),
      NAME[asset] + ', ' + HLBL[H] + ' ahead: ' + nGood + ' of ' + ok.length + ' better than normal · best ' + nm(best) + (worst !== best && worst.s.edge < 0 ? ' · worst ' + nm(worst) : ''));
  }

  function render(){
    const box = el('ihPanels'); if(!box || !DATA) return;
    const RULES = (window.__allocTest && window.__allocTest.RULES) || [];
    const miss = ihMissing(RULES);
    const parts = IH_ASSETS.filter(a => view[a] && DATA[a]).map(a => {
      const rows = ihAll(DATA, RULES, H).filter(x => x.t.asset === a)
        .sort((p, q) => (p.s.thin - q.s.thin) || ((q.s.edge == null ? -9 : q.s.edge) - (p.s.edge == null ? -9 : p.s.edge)));
      const m = (miss[a] || []).map(r => r.name);
      return '<div class="ih-asset ' + a + '"><h3>' + esc(NAME[a]) + '<small>' + esc(summary(rows, a)) + '</small></h3>'
        + '<div class="ih-grid">' + rows.map(tile).join('') + '</div>'
        + (m.length ? '<p class="ih-miss">' + esc(tr('ยังวัดไม่ได้ (ไม่มีข้อมูลย้อนหลังฟรีพอ): ', 'Not testable yet (no free history long enough): ') + m.join(' · ')) + '</p>' : '') + '</div>';
    });
    box.innerHTML = parts.length ? parts.join('') : '<p class="muted">' + esc(tr('เลือก BTC หรือ S&P 500 ด้านบน', 'Pick BTC or the S&P 500 above')) + '</p>';
    const st = el('ihStatus'); if(st) st.style.display = 'none';
  }

  function horizonButtons(){
    const box = el('ihHorizon'); if(!box || !box.querySelectorAll) return;
    const btns = Array.from(box.querySelectorAll('button'));
    const sync = () => btns.forEach(b => b.setAttribute('aria-pressed', String(+b.getAttribute('data-v') === H)));
    btns.forEach(b => { b.onclick = () => { H = +b.getAttribute('data-v'); sync(); render(); }; });
    sync();
  }

  async function getJson(url, ms){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), ms);
    try{ const r = await fetch(url, { signal: ctrl.signal }); if(!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
    finally{ clearTimeout(t); }
  }
  async function load(){
    const [d, dv, nl] = await Promise.all([getJson('/.netlify/functions/indicator-history', 30000), getJson('/.netlify/functions/dvol-history', 20000).catch(() => null),
      getJson('/.netlify/functions/netliq-history', 25000).catch(() => null)]);
    if(!d || !Array.isArray(d.weeks) || d.weeks.length < 100) throw new Error('bad payload');
    return ihMergeNl(ihMergeDvol(d, dv), nl);
  }

  let started = false;
  window.btHitsActivate = async function(){
    if(started) return; started = true;
    try{
      DATA = await load();
      if(!tog && window.btToggles) tog = window.btToggles('ihToggles', view, render);
      if(tog) IH_ASSETS.forEach(a => tog.avail(a, !!DATA[a], tr('ดึงราคาไม่สำเร็จ', 'price unavailable')));
      horizonButtons();
      render();
    }catch(e){
      started = false;
      const s = el('ihStatus');
      if(s) s.textContent = tr('ดึงข้อมูลย้อนหลังของตัวชี้วัดไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the indicator history. Open this tab again to retry.');
    }
  };
  window.__ihTest.render = render;
  window.__ihTest.setData = (d, h) => { DATA = d; if(h) H = h; };
})();
