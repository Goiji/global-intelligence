(function(){
  // ---------- Yield curve backtest: 10Y minus 2Y Treasury spread (FRED T10Y2Y) against the S&P 500 and BTC ----------
  // Weekly data since June 1976 from /.netlify/functions/yield-curve, loaded when the tab is first opened.
  // Two events per inversion: the first close below 0 ("inverts") and the first close back at 0 or
  // above ("back above 0"). A recession counts for an inversion when it starts after the inversion
  // began and no later than YC_WIN months after it ended.
  const YC_H = [13, 26, 52, 104], YC_WIN = 24;

  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const share = (a, f) => a.length ? a.filter(f).length / a.length : null;
  const mo = s => +s.slice(0, 4) * 12 + (+s.slice(5, 7)) - 1;   // YYYY-MM[-DD] → month number

  function ycStats(D){
    const W = D.weeks, n = W.length, wIx = {};
    W.forEach((w, i) => { wIx[w] = i; });
    const weekOf = d => { const ms = Date.parse(d.slice(0, 10) + 'T00:00:00Z'), dow = new Date(ms).getUTCDay(); return new Date(ms + ((5 - dow + 7) % 7) * 864e5).toISOString().slice(0, 10); };
    // a date → its week, or the nearest later week we have
    const ix = d => { const w = weekOf(d); if(w in wIx) return wIx[w]; for(let i = 0; i < n; i++) if(W[i] >= w) return i; return n - 1; };
    // the latest week may still be trading, so it never counts as a finished 'later' point
    const fwd = (a, i, h) => i + h < n - 1 && a[i] != null && a[i + h] != null ? a[i + h] / a[i] - 1 : null;
    const ddAfter = (a, i, h) => { if(a[i] == null) return null; let m = a[i]; const e = Math.min(n - 1, i + h); for(let k = i; k <= e; k++) if(a[k] != null && a[k] < m) m = a[k]; return { v: m / a[i] - 1, full: i + h < n - 1 }; };
    const lastMo = mo(D.latest.date);

    const recs = D.recessions.filter(r => r.to >= W[0].slice(0, 7)).map(r => {
      const end = new Date(Date.UTC(+r.to.slice(0, 4), +r.to.slice(5, 7), 0)).toISOString().slice(0, 10);
      return { from: r.from, to: r.to, a: ix(r.from + '-01'), b: ix(end), months: mo(r.to) - mo(r.from) + 1 };
    });

    const eps = D.episodes.map(e => {
      const r = { from: e.from, to: e.to, days: e.days, low: e.low, lowAt: e.lowAt, a: ix(e.from), b: e.to ? ix(e.to) : null, ongoing: !e.to };
      const rec = recs.filter(x => x.from >= e.from.slice(0, 7) && (!e.to || mo(x.from) - mo(e.to) <= YC_WIN))[0] || null;
      r.rec = rec;
      r.leadStart = rec ? mo(rec.from) - mo(e.from) : null;
      r.leadEnd = rec && e.to ? mo(rec.from) - mo(e.to) : null;
      // no recession yet, and the window after the un-inversion has not closed
      r.waiting = !rec && (!e.to || lastMo - mo(e.to) < YC_WIN);
      if(r.b != null) r.dd = ddAfter(D.spx, r.b, 104);
      return r;
    });

    const events = [];
    eps.forEach((e, k) => {
      events.push({ type: 'inv', ep: k, date: e.from, i: e.a });
      if(e.b != null) events.push({ type: 'un', ep: k, date: e.to, i: e.b });
    });
    events.forEach(ev => {
      ev.spx = YC_H.map(h => fwd(D.spx, ev.i, h));
      ev.btc = D.btc[ev.i] == null ? null : YC_H.map(h => fwd(D.btc, ev.i, h));
      ev.gold = !D.gold || D.gold[ev.i] == null ? null : YC_H.map(h => fwd(D.gold, ev.i, h));
      ev.dd = ddAfter(D.spx, ev.i, 104);
    });
    // S&P 500 worst fall within 2 years: after each kind of event vs from any week
    const ddMed = type => median(events.filter(e => e.type === type && e.dd.full).map(e => e.dd.v));
    const ddAll = []; for(let i = 0; i + 104 < n - 1; i++) ddAll.push(ddAfter(D.spx, i, 104).v);
    const base = a => YC_H.map(h => { const f = []; for(let i = 0; i < n; i++){ const v = fwd(a, i, h); if(v != null) f.push(v); } return { h, n: f.length, med: median(f), up: share(f, x => x > 0) }; });
    const grp = (type, key) => YC_H.map((h, k) => { const f = events.filter(e => e.type === type && e[key]).map(e => e[key][k]).filter(x => x != null); return { h, n: f.length, med: median(f), up: share(f, x => x > 0) }; });

    const last = eps[eps.length - 1];
    const now = { date: D.latest.date, spread: D.latest.spread, inverted: D.latest.spread < 0,
      since: last ? (last.ongoing ? last.from : last.to) : W[0], last };
    now.months = lastMo - mo(now.since);
    if(last && !last.ongoing) now.spxSince = D.spx[n - 1] / D.spx[last.b] - 1;
    if(last && !last.ongoing && D.btc[last.b] != null && D.btc[n - 1] != null) now.btcSince = D.btc[n - 1] / D.btc[last.b] - 1;

    return { n, first: W[0], last: W[n - 1], recs, eps, events, now,
      base: { spx: base(D.spx), btc: base(D.btc), gold: D.gold ? base(D.gold) : null },
      dd: { inv: ddMed('inv'), un: ddMed('un'), all: median(ddAll), allBig: share(ddAll, x => x <= -0.2) },
      groups: { inv: { spx: grp('inv', 'spx'), btc: grp('inv', 'btc'), gold: grp('inv', 'gold') }, un: { spx: grp('un', 'spx'), btc: grp('un', 'btc'), gold: grp('un', 'gold') } },
      btcFrom: D.btc.findIndex(v => v != null) };
  }

  async function ycLoad(){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 25000);
    try{
      const r = await fetch('/.netlify/functions/yield-curve?v=g1', { signal: ctrl.signal });
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if(!d || !d.weeks || d.weeks.length < 1000 || d.spread.length !== d.weeks.length || d.spx.length !== d.weeks.length) throw new Error('bad payload');
      return d;
    }finally{ clearTimeout(t); }
  }
  window.ycStats = ycStats;   // tests

  const tr = window.tr || ((th) => th);
  const pct = (x, d) => { if(x == null) return '–'; const t = (x * 100).toFixed(d == null ? 0 : d); return +t === 0 ? '0%' : (x > 0 ? '+' : '') + t + '%'; };
  const big = x => x == null ? '–' : (x > 0 ? '+' : '') + (Math.abs(x) >= 10 ? Math.round(x * 100).toLocaleString('en-US') : (x * 100).toFixed(0)) + '%';
  const pc = x => x == null ? '–' : Math.round(x * 100) + '%';
  const cls = x => x == null ? '' : x < 0 ? 'neg' : 'pos';
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +(d || 1)).toLocaleDateString(loc, d ? { day: 'numeric', month: 'short', year: 'numeric' } : { month: 'short', year: 'numeric' }); };
  const sp = v => (v > 0 ? '+' : '') + v.toFixed(2) + '%';
  const usd = x => x >= 100 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + x.toFixed(x >= 1 ? 2 : 3);
  const hlab = h => h === 13 ? tr('3 เดือน', '3 mo') : h === 26 ? tr('6 เดือน', '6 mo') : h === 52 ? tr('1 ปี', '1 yr') : tr('2 ปี', '2 yrs');
  const mlab = m => m + ' ' + tr('เดือน', m === 1 ? 'month' : 'months');
  const C = { sp: giC('#b388ff'), spx: giC('#d4b26a'), btc: giC('#f7931a'), gold: giC('#fff176'), inv: giC('#ff6577'), un: giC('#45d483') };

  const view = { spx: true, btc: true, gold: true, from2010: false };
  const hasGold = () => !!(DATA && DATA.gold && DATA.gold.some(v => v != null));
  const onG = () => view.gold && hasGold();
  let DATA = null, STATS = null;

  function ycRender(D){
    DATA = D; STATS = ycStats(D);
    const S = STATS, el = id => document.getElementById(id), N = S.now;
    document.querySelectorAll('#ycToggles button[data-k="gold"]').forEach(b => { b.disabled = !hasGold(); b.title = hasGold() ? '' : tr('ยังโหลดข้อมูลทองคำไม่ได้', 'Gold data has not loaded'); b.setAttribute('aria-pressed', String(onG())); });
    if(!el('ycChart')) return;

    const ended = S.eps.filter(e => !e.ongoing), hit = ended.filter(e => e.rec), miss = ended.filter(e => !e.rec && !e.waiting);
    const noRec = e => e.from.slice(0, 4) + (e.to && e.to.slice(0, 4) !== e.from.slice(0, 4) ? '–' + e.to.slice(2, 4) : '');
    el('ycNow').innerHTML = '<div class="hr-now ' + (N.inverted ? 'cap' : 'ok') + '"><b>' + tr('ตอนนี้: 10Y−2Y = ', 'Now: 10Y−2Y = ') + sp(N.spread) + (N.inverted ? tr(' (กลับหัว)', ' (inverted)') : tr(' (เป็นบวก)', ' (positive)')) + '</b><span>'
      + (N.inverted
        ? tr('กลับหัวมาตั้งแต่ ' + dm(N.since) + ' (' + mlab(N.months) + ')', 'Inverted since ' + dm(N.since) + ' (' + mlab(N.months) + ')')
        : tr('กลับมาเป็นบวกตั้งแต่ ' + dm(N.since) + ' (' + mlab(N.months) + ') หลังกลับหัว ' + N.last.days + ' วัน ซึ่งนานที่สุดในข้อมูล', 'Back above 0 since ' + dm(N.since) + ' (' + mlab(N.months) + ') after ' + N.last.days + ' days inverted, the longest on record')
          + (N.last.waiting ? tr(' · ยังไม่เกิด recession (นับถึง ' + YC_WIN + ' เดือนหลังกลับเป็นบวก)', ' · no recession so far (the window runs ' + YC_WIN + ' months after it turned positive)') : '')
          + ' · S&P 500 ' + tr('ตั้งแต่นั้น ', 'since then ') + '<b class="' + cls(N.spxSince) + '">' + pct(N.spxSince, 1) + '</b>'
          + (N.btcSince != null ? ' · BTC <b class="' + cls(N.btcSince) + '">' + pct(N.btcSince, 1) + '</b>' : ''))
      + '</span></div>';

    el('ycEps').innerHTML = '<thead><tr><th>' + tr('กลับหัว', 'Inversion') + '</th><th>' + tr('กลับเป็นบวก', 'Back above 0') + '</th><th>' + tr('ติดลบลึกสุด', 'Deepest') + '</th><th>Recession</th>'
      + '<th>' + tr('เริ่มกลับหัว → recession', 'Inverts → recession') + '</th><th>' + tr('กลับเป็นบวก → recession', 'Back above 0 → recession') + '</th><th>' + tr('S&P 500 ลงสุด', 'S&P 500 worst fall') + '<small>' + tr('ภายใน 2 ปีหลังกลับเป็นบวก', 'within 2 yrs of back above 0') + '</small></th></tr></thead><tbody>'
      + S.eps.slice().reverse().map(e => '<tr' + (e.rec ? '' : ' class="hr-none"') + '><td><b>' + dm(e.from) + '</b><small>' + e.days + ' ' + tr('วัน', 'days') + '</small></td>'
        + '<td>' + (e.to ? dm(e.to) : tr('ยังกลับหัวอยู่', 'still inverted')) + '</td><td class="neg">' + sp(e.low) + '<small>' + dm(e.lowAt) + '</small></td>'
        + (e.rec
          ? '<td><b>' + dm(e.rec.from) + '</b><small>' + mlab(e.rec.months) + '</small></td><td>' + mlab(e.leadStart) + '</td><td>' + (e.leadEnd == null ? '–' : e.leadEnd < 0 ? tr('เกิดก่อนกลับเป็นบวก', 'began while still inverted') : mlab(e.leadEnd)) + '</td>'
          : '<td colspan="3" class="hr-why">' + (e.waiting ? tr('ยังไม่เกิด (ยังไม่ครบ ' + YC_WIN + ' เดือนหลังกลับเป็นบวก)', 'none yet (' + YC_WIN + '-month window still open)') : tr('ไม่เกิด recession ภายใน ' + YC_WIN + ' เดือน', 'no recession within ' + YC_WIN + ' months')) + '</td>')
        + '<td class="' + (e.dd ? cls(e.dd.v) : '') + '">' + (e.dd ? pct(e.dd.v, 0) + (e.dd.full ? '' : '<small>' + tr('ยังไม่ครบ 2 ปี', '2 yrs not over') + '</small>') : '–') + '</td></tr>').join('') + '</tbody>';

    ycEventsTable();

    // ---- points ----
    const lead = a => a.length ? Math.min.apply(null, a) + '–' + Math.max.apply(null, a) + ' ' + tr('เดือน', 'months') + ' (' + tr('ค่ากลาง ', 'median ') + median(a) + ')' : '–';
    const ls = hit.map(e => e.leadStart), le = hit.filter(e => e.leadEnd >= 0).map(e => e.leadEnd), early = hit.filter(e => e.leadEnd < 0);
    const g12 = (t, k) => S.groups[t][k][2], b12 = k => S.base[k][2];
    const longest = S.eps.slice().sort((a, b) => b.days - a.days)[0];
    const recSet = new Set(hit.map(e => e.rec.from));
    const worstEvs = S.events.filter(e => e.dd.full).sort((a, b) => a.dd.v - b.dd.v).slice(0, 2), worstUn = worstEvs.every(e => e.type === 'un') ? worstEvs.slice().sort((a, b) => a.date < b.date ? -1 : 1) : [];
    const btcEps = S.eps.filter(e => DATA.btc[e.a] != null || (e.b != null && DATA.btc[e.b] != null));
    const pts = [
      tr('ตั้งแต่ ' + S.first.slice(0, 4) + ' curve กลับหัว ' + S.eps.length + ' ครั้ง ตามด้วย recession ' + hit.length + ' ครั้ง (เป็น recession ต่างกัน ' + recSet.size + ' ครั้ง' + (recSet.size === S.recs.length ? ' ทุก recession ในช่วงนี้มีการกลับหัวนำหน้า' : '') + ') ที่ไม่ตามมา: ' + miss.map(noRec).join(', ') + (S.eps.some(e => e.waiting) ? ' และรอบ ' + noRec(S.eps.filter(e => e.waiting)[0]) + ' ยังไม่เกิด' : ''),
        'Since ' + S.first.slice(0, 4) + ' the curve inverted ' + S.eps.length + ' times and a recession followed ' + hit.length + ' of them (' + recSet.size + ' different recessions' + (recSet.size === S.recs.length ? '; every recession in this period had an inversion first' : '') + '). No recession after: ' + miss.map(noRec).join(', ') + (S.eps.some(e => e.waiting) ? ', and none yet after ' + noRec(S.eps.filter(e => e.waiting)[0]) : '') + '.'),
      tr('ช่วงห่างกว้างมาก: จากวันเริ่มกลับหัวถึง recession ' + lead(ls) + ' จากวันกลับเป็นบวกถึง recession ' + lead(le) + (early.length ? ' และอีก ' + early.length + ' ครั้ง recession เริ่มก่อน curve จะกลับเป็นบวกด้วยซ้ำ' : '') + ' ใช้บอกว่าเศรษฐกิจกำลังเสี่ยงได้ แต่บอกจังหวะแม่น ๆ ไม่ได้',
        'The lead time varies a lot: from the first inversion to the recession ' + lead(ls) + ', from back above 0 to the recession ' + lead(le) + (early.length ? '; in ' + early.length + ' more it began before the curve even turned positive' : '') + '. It flags risk, not timing.'),
      tr('S&P 500 อีก 1 ปีหลังเหตุการณ์ไม่ได้แย่ถ้าดูค่ากลาง: หลังเริ่มกลับหัว ' + pct(g12('inv', 'spx').med, 1) + ' หลังกลับเป็นบวก ' + pct(g12('un', 'spx').med, 1) + ' เทียบกับสัปดาห์ไหนก็ได้ ' + pct(b12('spx').med, 1) + ' ความเสี่ยงอยู่ที่การร่วงระหว่างทาง: ลงสุดภายใน 2 ปี ค่ากลาง ' + pct(S.dd.inv, 0) + ' หลังเริ่มกลับหัว และ ' + pct(S.dd.un, 0) + ' หลังกลับเป็นบวก เทียบกับ ' + pct(S.dd.all, 0) + ' จากสัปดาห์ไหนก็ได้' + (worstUn.length ? ' สองครั้งที่ลงหนักสุด (' + worstUn.map(e => e.date.slice(0, 4) + ' ' + pct(e.dd.v, 0)).join(', ') + ') เริ่มหลัง curve กลับเป็นบวก' : ''),
        'A year later the S&P 500 was not weak on the median: ' + pct(g12('inv', 'spx').med, 1) + ' after the curve inverted and ' + pct(g12('un', 'spx').med, 1) + ' after it turned positive, against ' + pct(b12('spx').med, 1) + ' for any week. The risk is the fall along the way: the worst drop within 2 years had a median of ' + pct(S.dd.inv, 0) + ' after inverting and ' + pct(S.dd.un, 0) + ' after back above 0, against ' + pct(S.dd.all, 0) + ' from any week' + (worstUn.length ? '. The two deepest (' + worstUn.map(e => e.date.slice(0, 4) + ' ' + pct(e.dd.v, 0)).join(', ') + ') both began after the curve turned positive.' : '.')),
      tr('รอบ ' + noRec(longest) + ' กลับหัวนานที่สุด (' + longest.days + ' วัน ติดลบลึกสุด ' + sp(longest.low) + ') แต่ยังไม่เกิด recession ตามนิยามของ NBER' + (longest.to ? ' และ S&P 500 ไม่ได้ลงแรงหลังกลับเป็นบวก (ลงสุด ' + pct(longest.dd && longest.dd.v, 0) + ')' : '') + ' เป็นตัวอย่างว่าสัญญาณนี้พลาดได้',
        'The ' + noRec(longest) + ' inversion was the longest (' + longest.days + ' days, as deep as ' + sp(longest.low) + ') but no NBER recession has followed' + (longest.to ? ', and the S&P 500 did not fall hard after it turned positive (worst ' + pct(longest.dd && longest.dd.v, 0) + ')' : '') + '. The signal can miss.'),
      tr('BTC มีข้อมูลแค่ ' + btcEps.length + ' รอบ (' + btcEps.map(noRec).join(', ') + ') ตัวอย่างน้อยเกินกว่าจะสรุปอะไรได้ ดูไว้เป็นข้อมูลประกอบ',
        'BTC only overlaps ' + btcEps.length + ' inversions (' + btcEps.map(noRec).join(', ') + '), far too few to conclude anything; treat it as context.'),
      tr('ตัวอย่างน้อย: มี recession แค่ ' + S.recs.length + ' ครั้งในข้อมูล และ recession 2020 มาจากโควิด ไม่ได้มาจากวัฏจักรดอกเบี้ย', 'Small sample: only ' + S.recs.length + ' recessions in the data, and the 2020 one came from COVID, not the rate cycle.')
    ];
    if(hasGold() && g12('inv', 'gold').n && S.base.gold){
      pts.push(tr('ทองคำ (มีข้อมูลตั้งแต่ปี 2000) อีก 1 ปี: หลังเริ่มกลับหัว ค่ากลาง ' + pct(g12('inv', 'gold').med, 1) + ' (' + g12('inv', 'gold').n + ' ครั้ง) หลังกลับเป็นบวก ' + pct(g12('un', 'gold').med, 1) + ' (' + g12('un', 'gold').n + ' ครั้ง) เทียบกับซื้อสัปดาห์ไหนก็ได้ ' + pct(b12('gold').med, 1),
        'Gold (data from 2000) a year later: median ' + pct(g12('inv', 'gold').med, 1) + ' after the curve inverted (' + g12('inv', 'gold').n + ' cases) and ' + pct(g12('un', 'gold').med, 1) + ' after it turned positive (' + g12('un', 'gold').n + ' cases), against ' + pct(b12('gold').med, 1) + ' for any week.'));
    }
    el('ycPoints').innerHTML = pts.map(s => '<li>' + s + '</li>').join('');

    el('ycNote').innerHTML = tr('ข้อมูลรายสัปดาห์ (ราคาปิดวันสุดท้ายของสัปดาห์) ' + dm(S.first) + ' – ' + dm(S.last) + ' · 10Y−2Y: FRED T10Y2Y (รายวัน ใช้หาวันกลับหัว/กลับเป็นบวก) · Recession: FRED USREC (NBER รายเดือน) · S&P 500: Yahoo ^GSPC ไม่รวมเงินปันผล · BTC: blockchain.com ตั้งแต่ ส.ค. 2010 · ทองคำ: Yahoo GC=F (สัญญาทองล่วงหน้าเดือนใกล้สุด) ตั้งแต่ ส.ค. 2000 · กลับหัวซ้ำภายใน 120 วันนับเป็นรอบเดียวกัน · นับ recession ให้รอบที่ recession เริ่มหลังวันเริ่มกลับหัวและไม่เกิน ' + YC_WIN + ' เดือนหลังกลับเป็นบวก · สัปดาห์ล่าสุดยังไม่จบ ไม่นับเป็นผล · อดีตไม่ได้บอกอนาคต',
      'Weekly data (last close of each week) ' + dm(S.first) + ' – ' + dm(S.last) + ' · 10Y−2Y: FRED T10Y2Y (daily, used for the inversion and back-above-0 dates) · Recessions: FRED USREC (NBER, monthly) · S&P 500: Yahoo ^GSPC, price only · BTC: blockchain.com, since Aug 2010 · Gold: Yahoo GC=F (front-month gold future), since Aug 2000 · An inversion that returns within 120 days counts as the same one · A recession counts for an inversion when it starts after the inversion began and no later than ' + YC_WIN + ' months after it turned positive · The latest week is unfinished and not used as a result · The past does not predict the future');

    ycChart();
  }

  function ycEventsTable(){
    const S = STATS, t = document.getElementById('ycEvents'); if(!t) return;
    const assets = [view.spx && 'spx', view.btc && 'btc', onG() && 'gold'].filter(Boolean);
    if(!assets.length){ t.innerHTML = '<tbody><tr><td class="hr-why">' + tr('เปิด S&P 500, BTC หรือทองคำ ด้านบนเพื่อดูผลตอบแทน', 'Turn on the S&P 500, BTC or gold above to see returns') + '</td></tr></tbody>'; return; }
    const name = { spx: 'S&P 500', btc: 'BTC', gold: tr('ทองคำ', 'Gold') }, evName = { inv: tr('▼ เริ่มกลับหัว', '▼ Inverts'), un: tr('▲ กลับเป็นบวก', '▲ Back above 0') };
    const cell = x => '<td class="' + cls(x) + '">' + big(x) + '</td>';
    const sumCell = g => '<td class="' + cls(g.med) + '">' + big(g.med) + '<small>' + pc(g.up) + ' ' + tr('ขึ้น', 'up') + ' · ' + g.n + '</small></td>';
    t.innerHTML = '<thead><tr><th rowspan="2">' + tr('เหตุการณ์', 'Event') + '</th>' + assets.map(a => '<th colspan="4" style="text-align:center;color:' + C[a] + '">' + name[a] + '</th>').join('') + '</tr><tr>'
      + assets.map(() => YC_H.map(h => '<th style="text-align:right;min-width:0">' + hlab(h) + '</th>').join('')).join('') + '</tr></thead><tbody>'
      + S.events.slice().reverse().filter(ev => view.spx || ev.btc || (onG() && ev.gold)).map(ev => '<tr><td><b style="color:' + C[ev.type] + '">' + evName[ev.type] + '</b><small>' + dm(ev.date) + '</small></td>'
        + assets.map(a => ev[a] ? ev[a].map(cell).join('') : '<td colspan="4" class="hr-why">' + (a === 'gold' ? tr('ยังไม่มีข้อมูลทอง', 'before gold data') : tr('ยังไม่มี BTC', 'before BTC')) + '</td>').join('') + '</tr>').join('')
      + ['inv', 'un'].map(k => '<tr class="bt-normal"><td><b>' + tr('ค่ากลาง: ', 'Median: ') + evName[k] + '</b><small>' + tr('% ที่ขึ้น · จำนวนครั้ง', 'share up · cases') + '</small></td>' + assets.map(a => S.groups[k][a].map(sumCell).join('')).join('') + '</tr>').join('')
      + '<tr class="bt-normal"><td><b>' + tr('ซื้อสัปดาห์ไหนก็ได้', 'Any week') + '</b><small>' + tr('ค่ากลาง · % ที่ขึ้น', 'median · share up') + '</small></td>' + assets.map(a => S.base[a].map(sumCell).join('')).join('') + '</tr></tbody>';
  }

  function ycChart(){
    const D = DATA, S = STATS, box = document.getElementById('ycChart'); if(!box) return;
    const a0 = view.from2010 ? Math.max(0, S.btcFrom) : 0, n = D.weeks.length - a0;
    const sl = arr => arr.slice(a0);
    const weeks = sl(D.weeks), spread = sl(D.spread), spx = sl(D.spx), btc = sl(D.btc), gold = onG() ? sl(D.gold) : null;
    const W = 900, H = 380, L = 46, R = 46, T = 12, B = 22;
    const x = i => L + (W - L - R) * i / (n - 1);
    const smin = Math.min(-1, Math.floor(Math.min.apply(null, spread))), smax = Math.max(1, Math.ceil(Math.max.apply(null, spread)));
    const yS = v => T + (H - T - B) * (smax - v) / (smax - smin);
    const logScale = arr => { const v = arr.filter(z => z != null); const lo = Math.log(Math.min.apply(null, v) * 0.85), hi = Math.log(Math.max.apply(null, v) * 1.08); return z => T + (H - T - B) * (1 - (Math.log(z) - lo) / (hi - lo)); };
    const yX = logScale(spx), yB = btc.some(v => v != null) ? logScale(btc) : null, yG = gold && gold.some(v => v != null) ? logScale(gold) : null;
    const loc = i => i - a0;
    const g = [];
    // recessions
    S.recs.forEach(r => { const a = loc(r.a), b = loc(r.b); if(b < 0) return; g.push('<rect x="' + x(Math.max(0, a)).toFixed(1) + '" y="' + T + '" width="' + Math.max(2, x(b) - x(Math.max(0, a))).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(142,155,181,.22)') + '"/>')); });
    // year grid
    const step = view.from2010 ? 2 : 5;
    let lastY = null;
    weeks.forEach((w, i) => { const y = +w.slice(0, 4); if(y !== lastY){ if(lastY != null && y % step === 0) g.push('<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#1b2540') + '"/><text x="') + x(i).toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + y + '</text>'); lastY = y; } });
    // spread: right axis, filled to zero (purple above, red below)
    for(let v = smin; v <= smax; v++) g.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yS(v).toFixed(1) + '" y2="' + yS(v).toFixed(1) + '" stroke="' + (v ? giC('#24304a') : giC('#8e9bb5')) + '" stroke-dasharray="' + (v ? '3 4' : '0') + '" stroke-opacity="' + (v ? 1 : .6) + '"/><text x="' + (W - R + 4) + '" y="' + (yS(v) + 3).toFixed(1) + '" fill="' + C.sp + '" font-size="10">' + (v > 0 ? '+' : '') + v + '%</text>');
    { let up = '', dn = ''; const z = yS(0).toFixed(1);
      spread.forEach((v, i) => { if(v == null) return; const px = x(i).toFixed(1), py = yS(v).toFixed(1); if(v > 0) up += 'M' + px + ' ' + z + 'V' + py; else if(v < 0) dn += 'M' + px + ' ' + z + 'V' + py; });
      g.push('<path d="' + up + ('" stroke="' + giC('rgba(179,136,255,.28)') + '" stroke-width="1.4"/><path d="') + dn + ('" stroke="' + giC('rgba(255,101,119,.7)') + '" stroke-width="1.4"/>')); }
    const path = (arr, fy) => { let d = '', pen = false; arr.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + fy(v).toFixed(1); pen = true; }); return d; };
    g.push('<path d="' + path(spread, yS) + '" fill="none" stroke="' + C.sp + '" stroke-width="1.3"/>');
    // price axes: S&P 500 ticks on the left; BTC ticks inside the right edge (or on the left when alone)
    const ticks = (vals, fy, col, xx, anchor, fmt) => vals.forEach(v => { const y = fy(v); if(y > T + 4 && y < H - B - 4) g.push('<text x="' + xx + '" y="' + (y + 3).toFixed(1) + '" fill="' + col + '" font-size="10" text-anchor="' + anchor + '">' + fmt(v) + '</text>'); });
    const kfmt = v => v >= 1000 ? (v / 1000) + 'k' : String(v);
    if(view.spx){ ticks([100, 200, 500, 1000, 2000, 5000], yX, C.spx, L - 4, 'end', kfmt); g.push('<path d="' + path(spx, yX) + '" fill="none" stroke="' + C.spx + '" stroke-width="1.7"/>'); }
    if(view.btc && yB){ const bx = view.spx ? W - R - 4 : L - 4, an = 'end'; ticks([0.1, 1, 10, 100, 1000, 10000, 100000], yB, C.btc, bx, an, v => '$' + (v >= 1000 ? v / 1000 + 'k' : v)); g.push('<path d="' + path(btc, yB) + '" fill="none" stroke="' + C.btc + '" stroke-width="1.6"/>'); }
    if(yG) g.push('<path d="' + path(gold, yG) + '" fill="none" stroke="' + C.gold + '" stroke-width="1.4"/>');
    // event markers on the zero line
    const z0 = yS(0);
    S.events.forEach(ev => { const i = loc(ev.i); if(i < 0) return; const cx = x(i).toFixed(1);
      g.push(ev.type === 'inv' ? '<path d="M' + cx + ' ' + (z0 + 2).toFixed(1) + 'l-5 -9h10z" fill="' + C.inv + ('" stroke="' + giC('#0b1020') + '" stroke-width="1"/>') : '<path d="M' + cx + ' ' + (z0 - 2).toFixed(1) + 'l-5 9h10z" fill="' + C.un + ('" stroke="' + giC('#0b1020') + '" stroke-width="1"/>')); });
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('กราฟส่วนต่างบอนด์ยิลด์ 10 ปี ลบ 2 ปี เทียบ S&P 500 และ BTC พร้อมช่วง recession', '10-year minus 2-year Treasury spread against the S&P 500 and BTC, with recessions') + '">' + g.join('') + '</svg>';

    const evAt = {}; S.events.forEach(ev => { evAt[loc(ev.i)] = ev; });
    const series = [{ name: '10Y−2Y', color: C.sp, values: spread, y: yS, fmt: sp }];
    if(view.spx) series.push({ name: 'S&P 500', color: C.spx, values: spx, y: yX, fmt: v => v.toLocaleString('en-US', { maximumFractionDigits: 0 }) });
    if(view.btc && yB) series.push({ name: 'BTC', color: C.btc, values: btc, y: yB, fmt: usd });
    if(yG) series.push({ name: tr('ทองคำ', 'Gold'), color: C.gold, values: gold, y: yG, fmt: usd });
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x,
      label: i => tr('สัปดาห์ถึง ', 'Week to ') + dm(weeks[i]),
      bands: S.recs.map(r => ({ from: loc(r.a), to: loc(r.b), name: 'Recession ' + dm(r.from) + ' – ' + dm(r.to) })),
      series,
      extra: i => { let k = -1; for(let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) if(evAt[j]){ k = j; break; }
        if(k < 0) return ''; const ev = evAt[k];
        return '<div style="color:' + C[ev.type] + ';font-weight:700">' + (ev.type === 'inv' ? tr('▼ เริ่มกลับหัว ', '▼ Inverts ') : tr('▲ กลับเป็นบวก ', '▲ Back above 0 ')) + dm(ev.date) + '</div>'; } });
  }

  function ycWire(){
    document.querySelectorAll('#ycToggles button').forEach(b => {
      const k = b.getAttribute('data-k');
      b.setAttribute('aria-pressed', String(!!view[k]));
      b.onclick = () => {
        if(b.disabled) return;
        view[k] = !view[k]; b.setAttribute('aria-pressed', String(view[k]));
        if(DATA){ ycChart(); ycEventsTable(); }
      };
    });
  }

  let started = false;
  window.btCurveActivate = async function(){
    if(started) return; started = true;
    ycWire();
    try{ ycRender(await ycLoad()); }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('ycStatus');
      if(s) s.textContent = tr('ดึงข้อมูลบอนด์ยิลด์ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the yield-curve data. Open this tab again to retry.');
    }
  };
  window.__ycTest = { ycRender, ycLoad, view };
})();
