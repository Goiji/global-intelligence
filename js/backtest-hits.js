(function(){
  // ---------- 🎯 Indicator hit rate: how often each asset-tilt vote was followed by the move it pointed to ----------
  // The votes are the asset tilt table's own RULES (js/allocation.js, window.__allocTest.RULES), replayed on
  // every week of history, so the score matches what the table says today. Only indicators with free
  // history are tested (IH_HAVE); the rest are listed as "not testable yet".
  // Data: /.netlify/functions/indicator-history (weekly) + DVOL daily → weekly via window.bdvLoad (js/backtest-btc.js),
  // which adds the days the server copy is missing (Deribit refuses Cloudflare, so that copy can stop updating).
  // For each indicator, column (now = today's level, next = 1-month direction) and asset:
  //   up signal (vote +1) is right when the price is higher H weeks later; down signal (−1) when it is not.
  //   "Guessing" = how often the price rose (or fell) over H weeks anyway, on the same weeks the indicator had data.
  //   Edge = hit rate − that normal rate, in percentage points ("จุด").
  const IH_H = [4, 13, 26], IH_LAG = 4, IH_MIN_N = 26, IH_MIN_RUNS = 4, IH_GOOD = 5;
  // Weekly readings overlap: a 3-month look-ahead from one week shares 12 of its 13 weeks with the next,
  // so 46 signal weeks can be one or two real events. Two counts fix that:
  //   eps   = separate times it happened (a new time after more than IH_EP_GAP weeks without it)
  //   indep = signal weeks whose look-ahead windows do not overlap (taken H weeks apart) = how many
  //           independent checks the hit rate really rests on, used by the chance test below
  const IH_EP_GAP = 13, IH_P = 0.025;
  // chance of k or more hits out of n if each hit had probability p (binomial upper tail)
  function binomTail(k, n, p){
    if(k <= 0) return 1; if(k > n) return 0;
    if(p <= 0) return 0; if(p >= 1) return 1;
    let lc = 0, sum = 0;   // lc = log C(n, i)
    for(let i = 0; i <= n; i++){
      if(i > 0) lc += Math.log(n - i + 1) - Math.log(i);
      if(i >= k) sum += Math.exp(lc + i * Math.log(p) + (n - i) * Math.log(1 - p));
    }
    return Math.min(1, sum);
  }
  // p-value that the hit rate is this far from normal by luck alone, on m independent checks
  function chanceP(hit, base, m){
    if(!m || hit == null) return 1;
    const k = Math.round(hit * m);
    return hit >= base ? binomTail(k, m, base) : binomTail(m - k, m, 1 - base);
  }
  const IH_ASSETS = ['btc', 'spx', 'gold'];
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
    const s = { 1: { n: 0, ok: 0, runs: 0, eps: 0, indep: 0, lastI: -1e9, nextI: -1e9 }, '-1': { n: 0, ok: 0, runs: 0, eps: 0, indep: 0, lastI: -1e9, nextI: -1e9 } };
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
      if(v){
        const g = s[v]; g.n++; if((v > 0 && f > 0) || (v < 0 && f <= 0)) g.ok++; if(prev !== v) g.runs++;
        if(i - g.lastI > IH_EP_GAP) g.eps++;
        g.lastI = i;
        if(i >= g.nextI){ g.indep++; g.nextI = i + H; }
      }
      prev = v;
    }
    if(!n) return null;
    const base = up / n;
    const side = (g, b) => g.n ? { n: g.n, runs: g.runs, eps: g.eps, indep: g.indep, hit: g.ok / g.n, base: b, edge: g.ok / g.n - b, p: chanceP(g.ok / g.n, b, g.indep) }
      : { n: 0, runs: 0, eps: 0, indep: 0, hit: null, base: b, edge: null, p: 1 };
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
  window.__ihTest = { binomTail, chanceP, ihTests, ihMissing, ihVote, ihStat, ihToday, ihMergeDvol, ihMergeNl, ihAll, IH_INPUT };

  // ---------- drawing ----------
  const tr = window.tr || ((th) => th);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const pc = (x) => (x == null ? '–' : Math.round(x * 100) + '%');
  const NAME = { btc: 'BTC', spx: 'S&P 500', gold: tr('ทองคำ', 'Gold') };
  const HLBL = { 4: tr('1 เดือน', '1 month'), 13: tr('3 เดือน', '3 months'), 26: tr('6 เดือน', '6 months') };
  const yr = (d) => (d ? d.slice(0, 4) : '');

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
  // one card per situation ("when X happens"): the price after it vs what normally happens
  const IH_SIDE_N = 13, IH_SIDE_RUNS = 3;
  // ✅ / ❌ only when the gap from normal is big AND unlikely to be luck on the independent checks;
  // a big gap that could still be luck is 'luck' (shown as ➖ with its own words)
  function sitGrade(g){
    if(g.n < IH_SIDE_N || (g.eps != null ? g.eps : g.runs) < IH_SIDE_RUNS) return 'thin';
    const big = g.edge >= IH_GOOD / 100 ? 'good' : g.edge <= -IH_GOOD / 100 ? 'bad' : null;
    if(!big) return 'meh';
    return g.p != null && g.p < IH_P ? big : 'luck';
  }
  const VERDICT = {
    good: tr('✅ ใช้ได้: เกิดบ่อยกว่าปกติ', '✅ Useful: happens more often than normal'),
    meh: tr('➖ ช่วยได้น้อย: พอ ๆ กับปกติ', '➖ Barely helps: about the same as normal'),
    luck: tr('➖ ยังบอกไม่ได้: ต่างจากปกติ แต่เกิดไม่กี่ครั้ง อาจเป็นความบังเอิญ', '➖ Not proven: differs from normal, but too few separate times to rule out luck'),
    bad: tr('❌ ใช้ไม่ได้: เกิดน้อยกว่าปกติ', '❌ Not useful: happens less often than normal'),
    thin: tr('⚠️ เคยเกิดไม่กี่ครั้ง ยังสรุปไม่ได้', '⚠️ Only happened a few times, too early to tell')
  };
  // rows (one per rule/column) → situations (one per side that has happened), in the fixed RULES order
  // so a card stays in the same spot when the horizon changes. keep = 'name|kind' keys that happened at
  // any horizon: a side with no finished weeks at this horizon still gets its card (shown as thin).
  function ihSituations(rows, keep){
    const out = [];
    rows.forEach(x => ['up', 'down'].forEach(kind => {
      const g = x.s[kind], when = ruleTxt(x.t, kind) === undefined ? tr('เข้าเกณฑ์ชี้' + (kind === 'up' ? 'ขึ้น' : 'ลง'), 'it points ' + kind) : ruleTxt(x.t, kind);
      const key = x.t.rule.key + ':' + x.t.col + '|' + kind;
      if(!g || when === null || !(g.n || (keep && keep.has(key)))) return;
      out.push({ t: x.t, kind, g, when, s: x.s, key, grade: g.n ? sitGrade(g) : 'thin', active: x.today === (kind === 'up' ? 1 : -1) });
    }));
    return out;
  }
  // keys of the situations that happened at any horizon
  function ihKeep(data, RULES, asset){
    const k = new Set();
    IH_H.forEach(h => ihSituations(ihAll(data, RULES, h).filter(x => x.t.asset === asset)).forEach(x => k.add(x.key)));
    return k;
  }
  window.__ihTest.ihKeep = ihKeep;
  window.__ihTest.ihSituations = ihSituations;
  const moveWord = (kind) => (kind === 'up' ? tr('สูงกว่าเดิม', 'higher') : tr('ต่ำกว่าเดิม', 'lower'));
  function card(x){
    const g = x.g, a = NAME[x.t.asset];
    if(!g.n) return '<div class="ih-card thin' + (x.active ? ' active' : '') + '">'
      + '<div class="ih-c-top"><b>' + esc(x.t.rule.name) + '</b>' + (x.active ? '<span class="ih-live">' + esc(tr('● ตอนนี้เข้าเกณฑ์นี้', '● Happening now')) + '</span>' : '') + '</div>'
      + '<p class="ih-c-when">' + esc(tr('เมื่อ ', 'When ') + x.when) + '</p>'
      + '<p class="ih-c-head">' + esc(tr('ยังไม่มีครั้งไหนผ่านมาครบ ' + HLBL[H], 'No case is ' + HLBL[H] + ' old yet')) + '</p>'
      + '<p class="ih-verdict">' + esc(VERDICT.thin) + '</p></div>';
    const hit = Math.round(g.hit * 100), base = Math.round(g.base * 100);
    const col = (v, lbl, cls) => '<div class="ih-col ' + cls + '"><b>' + v + '</b><span class="ih-bar"><i style="height:' + Math.max(3, v) + '%"></i></span><small>' + esc(lbl) + '</small></div>';
    return '<div class="ih-card ' + x.grade + (x.active ? ' active' : '') + '">'
      + '<div class="ih-c-top"><b>' + esc(x.t.rule.name) + '</b>' + (x.active ? '<span class="ih-live">' + esc(tr('● ตอนนี้เข้าเกณฑ์นี้', '● Happening now')) + '</span>' : '') + '</div>'
      + '<p class="ih-c-when">' + esc(tr('เมื่อ ', 'When ') + x.when) + '</p>'
      + '<div class="ih-c-body"><p class="ih-c-head">' + esc(tr(HLBL[H] + 'ต่อมา ' + a + ' ', HLBL[H] + ' later ' + a + ' ')) + '<b class="' + x.kind + '">' + esc(moveWord(x.kind)) + '</b>'
      + esc(tr(' ' + hit + ' จาก 100 ครั้ง', ' ' + hit + ' times out of 100')) + '<span>' + esc(tr('ช่วงปกติ ' + base + ' จาก 100 ครั้ง', 'normally ' + base + ' out of 100')) + '</span></p>'
      + '<div class="ih-cmp">' + col(hit, tr('หลังเกิด', 'after it'), x.kind) + col(base, tr('ปกติ', 'normal'), 'base') + '</div></div>'
      + '<p class="ih-verdict">' + esc(VERDICT[x.grade]) + '</p>'
      + '<small class="ih-c-foot">' + esc(tr('เคยเกิด ' + g.eps + ' ครั้ง (รวม ' + g.n + ' สัปดาห์) · ข้อมูล ' + yr(x.s.first) + '–' + yr(x.s.last), 'happened ' + g.eps + (g.eps === 1 ? ' time' : ' times') + ' (' + g.n + ' weeks in all) · data ' + yr(x.s.first) + '–' + yr(x.s.last))) + '</small></div>';
  }
  function nowList(sits, asset){
    const on = sits.filter(x => x.active && x.g.n);
    if(!on.length) return '<p class="ih-nowbox none">' + esc(tr('ตอนนี้ยังไม่มีตัวชี้วัดไหนเข้าเกณฑ์สำหรับ ' + NAME[asset], 'No indicator is giving a signal for ' + NAME[asset] + ' right now')) + '</p>';
    return '<div class="ih-nowbox"><b>' + esc(tr('ตอนนี้กำลังเกิด', 'Happening now')) + '</b><ul>' + on.map(x => '<li class="' + x.grade + '"><span class="' + x.kind + '">' + (x.kind === 'up' ? '▲' : '▼') + '</span> '
      + esc(x.t.rule.name + ': ' + x.when + tr(' → ที่ผ่านมา ' + NAME[asset] + ' ' + moveWord(x.kind) + ' ' + Math.round(x.g.hit * 100) + ' จาก 100 ครั้ง (ช่วงปกติ ' + Math.round(x.g.base * 100) + ')', ' → in the past ' + NAME[asset] + ' ' + moveWord(x.kind) + ' ' + Math.round(x.g.hit * 100) + '% of the time (normally ' + Math.round(x.g.base * 100) + '%)'))
      + ' <em>' + esc(VERDICT[x.grade].split(':')[0]) + '</em></li>').join('') + '</ul></div>';
  }

  let DATA = null, H = 13, tog = null;
  const view = { btc: true, spx: true, gold: true };
  const el = (id) => document.getElementById(id);

  function summary(sits, asset){
    const ok = sits.filter(x => x.grade !== 'thin');
    if(!ok.length) return tr('ยังมีข้อมูลไม่พอ', 'Not enough data yet');
    const nGood = ok.filter(x => x.grade === 'good').length;
    return tr('เช็กราคา ' + HLBL[H] + 'ต่อมา: ใช้ได้ ' + nGood + ' จาก ' + ok.length + ' สัญญาณ', 'Price checked ' + HLBL[H] + ' later: ' + nGood + ' of ' + ok.length + ' signals useful');
  }

  function render(){
    const box = el('ihPanels'); if(!box || !DATA) return;
    const RULES = (window.__allocTest && window.__allocTest.RULES) || [];
    const miss = ihMissing(RULES);
    const parts = IH_ASSETS.filter(a => view[a] && DATA[a]).map(a => {
      const sits = ihSituations(ihAll(DATA, RULES, H).filter(x => x.t.asset === a), ihKeep(DATA, RULES, a));
      const m = (miss[a] || []).map(r => r.name);
      return '<div class="ih-asset ' + a + '"><h3>' + esc(NAME[a]) + '<small>' + esc(summary(sits, a)) + '</small></h3>'
        + nowList(sits, a)
        + '<div class="ih-grid">' + sits.map(card).join('') + '</div>'
        + (m.length ? '<p class="ih-miss">' + esc(tr('ยังวัดไม่ได้ (ไม่มีข้อมูลย้อนหลังฟรีพอ): ', 'Not testable yet (no free history long enough): ') + m.join(' · ')) + '</p>' : '') + '</div>';
    });
    box.innerHTML = parts.length ? parts.join('') : '<p class="muted">' + esc(tr('เลือก BTC, S&P 500 หรือทองคำ ด้านบน', 'Pick BTC, the S&P 500 or gold above')) + '</p>';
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
    const [d, dv, nl] = await Promise.all([getJson('/.netlify/functions/indicator-history?v=g1', 30000), (window.bdvLoad ? window.bdvLoad() : getJson('/.netlify/functions/dvol-history?v=g1', 20000)).catch(() => null),
      getJson('/.netlify/functions/netliq-history?v=g1', 25000).catch(() => null)]);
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
