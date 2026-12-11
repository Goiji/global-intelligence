(function(){
  // ---------- SOFR − IORB backtest: repo-market stress against the S&P 500 and BTC ----------
  // Daily since SOFR began (Apr 2018) from /.netlify/functions/sofr-history, loaded when the tab is
  // first opened. Before 29 Jul 2021 the Fed paid IOER instead of IORB, so that is the reference rate.
  // A stress episode starts on the first day SOFR is SF_TH bp or more above it; days back above SF_TH
  // within SF_GAP business days count as the same episode.
  const SF_TH = 10, SF_GAP = 10, SF_H = [21, 63, 126, 252];
  const SF_ZONES = [[-Infinity, 0], [0, 5], [5, 15], [15, Infinity]];

  const median = a => { if(!a.length) return null; const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  const share = (a, f) => a.length ? a.filter(f).length / a.length : null;

  function sfStats(D){
    const n = D.dates.length, sp = D.spread;
    const has = k => Array.isArray(D[k]) && D[k].length === n && D[k].some(v => v != null);
    const A = { spx: has('spx') ? D.spx : null, btc: has('btc') ? D.btc : null, gold: has('gold') ? D.gold : null };
    // the latest day may still change, so it never counts as a finished 'later' point
    const fwd = (a, i, h) => a && i + h < n - 1 && a[i] != null && a[i + h] != null ? a[i + h] / a[i] - 1 : null;
    const chg = (a, i, j) => a && a[i] != null && a[j] != null ? a[j] / a[i] - 1 : null;
    const ddAfter = (a, i, h) => { if(!a || a[i] == null) return null; let m = a[i]; const e = Math.min(n - 1, i + h); for(let k = i; k <= e; k++) if(a[k] != null && a[k] < m) m = a[k]; return m / a[i] - 1; };

    const eps = [];
    for(let i = 0; i < n; i++){
      if(sp[i] < SF_TH) continue;
      const l = eps[eps.length - 1];
      if(l && i - l.b <= SF_GAP){ l.b = i; l.hot++; if(sp[i] > l.peak){ l.peak = sp[i]; l.pk = i; } }
      else eps.push({ a: i, b: i, hot: 1, peak: sp[i], pk: i });
    }
    eps.forEach(e => {
      e.from = D.dates[e.a]; e.to = D.dates[e.b]; e.peakAt = D.dates[e.pk];
      e.ongoing = n - 1 - e.b <= SF_GAP;
      e.iorb = !!D.iorbFrom && e.from >= D.iorbFrom;
      ['spx', 'btc', 'gold'].forEach(k => { e[k] = A[k] && A[k][e.a] != null ? { fwd: SF_H.map(h => fwd(A[k], e.a, h)), during: chg(A[k], e.a, e.b), dd: ddAfter(A[k], e.a, 63) } : null; });
    });

    const grp = (I, k) => SF_H.map(h => { const f = I.map(i => fwd(A[k], i, h)).filter(x => x != null); return { h, n: f.length, med: median(f), up: share(f, x => x > 0) }; });
    const all = []; for(let i = 0; i < n; i++) all.push(i);
    const zones = SF_ZONES.map(z => { const I = all.filter(i => sp[i] >= z[0] && sp[i] < z[1]); return { lo: z[0], hi: z[1], days: I.length, spx: A.spx ? grp(I, 'spx') : null, btc: A.btc ? grp(I, 'btc') : null, gold: A.gold ? grp(I, 'gold') : null }; });
    const starts = eps.map(e => e.a);
    // days at +5 bp or more, and the years most of them come from
    const tI = all.filter(i => sp[i] >= 5), yc = {}; tI.forEach(i => { const y = D.dates[i].slice(0, 4); yc[y] = (yc[y] || 0) + 1; });
    const tight = { days: tI.length, spx: A.spx ? grp(tI, 'spx') : null, btc: A.btc ? grp(tI, 'btc') : null, gold: A.gold ? grp(tI, 'gold') : null,
      years: Object.keys(yc).sort((a, b) => yc[b] - yc[a]).slice(0, 2).map(y => ({ year: y, share: yc[y] / tI.length })) };
    const cmp = { ep: {}, all: {} };
    ['spx', 'btc', 'gold'].forEach(k => { cmp.ep[k] = A[k] ? grp(starts, k) : null; cmp.all[k] = A[k] ? grp(all, k) : null; });

    const last20 = sp.slice(-20), latest = sp[n - 1];
    const now = { date: D.dates[n - 1], spread: latest, sofr: D.sofr[n - 1], ref: D.ref[n - 1], med20: median(last20), max20: Math.max.apply(null, last20),
      level: latest < 0 ? 0 : latest < 5 ? 1 : latest < 15 ? 2 : 3, lastEp: eps[eps.length - 1] || null };
    return { n, first: D.dates[0], last: D.dates[n - 1], eps, zones, cmp, now, tight, has: { spx: !!A.spx, btc: !!A.btc, gold: !!A.gold } };
  }

  async function sfLoad(){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 25000);
    try{
      const r = await fetch('/.netlify/functions/sofr-history?v=g1', { signal: ctrl.signal });
      if(!r.ok) throw new Error('HTTP ' + r.status);
      const d = await r.json();
      if(!d || !d.dates || d.dates.length < 500 || d.spread.length !== d.dates.length) throw new Error('bad payload');
      return d;
    }finally{ clearTimeout(t); }
  }
  window.sfStats = sfStats;   // tests

  const tr = window.tr || ((th) => th);
  const pct = (x, d) => { if(x == null) return '–'; const t = (x * 100).toFixed(d == null ? 0 : d); return +t === 0 ? '0%' : (x > 0 ? '+' : '') + t + '%'; };
  const pc = x => x == null ? '–' : Math.round(x * 100) + '%';
  const cls = x => x == null ? '' : x < 0 ? 'neg' : 'pos';
  const bp = v => (v > 0 ? '+' : '') + v + ' bp';
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const usd = x => '$' + Math.round(x).toLocaleString('en-US');
  const hlab = h => h === 21 ? tr('1 เดือน', '1 mo') : h === 63 ? tr('3 เดือน', '3 mo') : h === 126 ? tr('6 เดือน', '6 mo') : tr('1 ปี', '1 yr');
  const C = { sp: giC('#2ec4b6'), spx: giC('#d4b26a'), btc: giC('#f7931a'), gold: giC('#fff176'), ep: giC('rgba(255,101,119,.2)') };
  const LV = [['ok', tr('เงินสดล้นระบบ', 'cash is plentiful')], ['ok', tr('เริ่มตึง', 'starting to tighten')], ['cap', tr('ตึงตัว', 'tight')], ['cap', tr('ตึงมาก', 'stressed')]];

  const view = { spx: true, btc: true, gold: true };
  let DATA = null, STATS = null, tog = null, LB = null;
  const SF_HEAVY = 25;   // lanes in the event chart: peak below / at or above this many bp
  const on = k => view[k] && STATS.has[k];

  function sfRender(D){
    DATA = D; STATS = sfStats(D);
    const S = STATS, el = id => document.getElementById(id), N = S.now;
    if(!el('sfChart')) return;
    if(!tog && window.btToggles) tog = window.btToggles('sfToggles', view, () => { sfTables(); sfChart(); if(LB) LB.draw(); });
    if(tog){ tog.avail('spx', S.has.spx, tr('ยังโหลดข้อมูล S&P 500 ไม่ได้', 'S&P 500 data has not loaded')); tog.avail('btc', S.has.btc, tr('ยังโหลดข้อมูล BTC ไม่ได้', 'BTC data has not loaded')); tog.avail('gold', S.has.gold, tr('ยังโหลดข้อมูลทองคำไม่ได้', 'Gold data has not loaded')); }

    el('sfNow').innerHTML = '<div class="hr-now ' + LV[N.level][0] + '"><b>' + tr('ตอนนี้: SOFR − IORB = ', 'Now: SOFR − IORB = ') + bp(N.spread) + ' (' + LV[N.level][1] + ')</b><span>'
      + 'SOFR ' + N.sofr.toFixed(2) + '% · IORB ' + N.ref.toFixed(2) + '% · ' + tr('20 วันทำการล่าสุด ค่ากลาง ', 'last 20 business days: median ') + bp(N.med20) + tr(' สูงสุด ', ', high ') + bp(N.max20)
      + (N.lastEp ? ' · ' + tr('ช่วงตึงล่าสุด (≥ +' + SF_TH + ' bp) ', 'latest stress episode (≥ +' + SF_TH + ' bp) ') + dm(N.lastEp.from) + (N.lastEp.ongoing ? tr(' ยังไม่จบ', ', still running') : '') : '')
      + '</span></div>';

    sfTables();

    // ---- points ----
    const E = S.eps, big = E.slice().sort((a, b) => b.peak - a.peak)[0];
    const pre = E.filter(e => !e.iorb), post = E.filter(e => e.iorb);
    const g = (k, w, i) => S.cmp[w][k] && S.cmp[w][k][i];
    const dd = E.filter(e => e.spx && e.spx.dd != null), ddBad = dd.filter(e => e.spx.dd <= -0.1);
    const pts = [
      tr('ตั้งแต่ ' + S.first.slice(0, 4) + ' SOFR ขึ้นไปเหนือดอกเบี้ยเงินสำรอง ' + SF_TH + ' bp ขึ้นไป ' + E.length + ' ช่วง (' + pre.length + ' ช่วงในยุค IOER ก่อน ก.ค. 2021 และ ' + post.length + ' ช่วงในยุค IORB) ส่วนใหญ่เป็นวันสิ้นเดือน สิ้นไตรมาส หรือวันจ่ายภาษีที่เงินสดไหลออกจากระบบชั่วคราว',
        'Since ' + S.first.slice(0, 4) + ' SOFR rose ' + SF_TH + ' bp or more above the rate on reserves in ' + E.length + ' episodes (' + pre.length + ' in the IOER era before Jul 2021, ' + post.length + ' in the IORB era). Most were month-ends, quarter-ends or tax days, when cash leaves the system for a while.'),
      big ? tr('ครั้งแรงสุดคือ ' + dm(big.peakAt) + ' ที่ ' + bp(big.peak) + (big.peakAt.slice(0, 7) === '2019-09' ? ' (วิกฤต repo ก.ย. 2019 ที่ Fed ต้องอัดเงินเข้าระบบและกลับมาซื้อ T-bill)' : ''),
        'The biggest was ' + dm(big.peakAt) + ' at ' + bp(big.peak) + (big.peakAt.slice(0, 7) === '2019-09' ? ' (the Sep 2019 repo crisis, after which the Fed pumped in cash and resumed T-bill purchases)' : '') + '.') : null,
      S.has.spx && g('spx', 'ep', 1) && g('spx', 'ep', 1).n ? tr('S&P 500 อีก 3 เดือนหลังเริ่มช่วงตึง ค่ากลาง ' + pct(g('spx', 'ep', 1).med, 1) + ' (' + g('spx', 'ep', 1).n + ' ครั้ง) เทียบวันไหนก็ได้ ' + pct(g('spx', 'all', 1).med, 1) + (dd.length ? ' ลงเกิน 10% ภายใน 3 เดือนแค่ ' + ddBad.length + ' จาก ' + dd.length + ' ครั้ง' + (ddBad.length ? ' (' + ddBad.map(e => e.from.slice(0, 7)).join(', ') + ')' : '') : '') + ' ตลาด repo ตึงส่วนใหญ่ไม่ได้ลามไปตลาดหุ้น',
        'The S&P 500 three months after a stress episode began: median ' + pct(g('spx', 'ep', 1).med, 1) + ' (' + g('spx', 'ep', 1).n + ' cases) against ' + pct(g('spx', 'all', 1).med, 1) + ' for any day' + (dd.length ? '. It fell 10%+ within 3 months after only ' + ddBad.length + ' of ' + dd.length + (ddBad.length ? ' (' + ddBad.map(e => e.from.slice(0, 7)).join(', ') + ')' : '') : '') + '. Most repo squeezes did not spill into stocks.') : null,
      S.has.btc && g('btc', 'ep', 1) && g('btc', 'ep', 1).n ? tr('BTC อีก 3 เดือนหลังเริ่มช่วงตึง ค่ากลาง ' + pct(g('btc', 'ep', 1).med, 0) + ' (' + g('btc', 'ep', 1).n + ' ครั้ง) เทียบวันไหนก็ได้ ' + pct(g('btc', 'all', 1).med, 0) + ' BTC แกว่งแรงอยู่แล้ว ความต่างแค่นี้อาจเป็นแค่ความบังเอิญ',
        'BTC three months after a stress episode began: median ' + pct(g('btc', 'ep', 1).med, 0) + ' (' + g('btc', 'ep', 1).n + ' cases) against ' + pct(g('btc', 'all', 1).med, 0) + ' for any day. BTC swings so much that a gap this size may be chance.') : null,
      S.has.btc && S.tight.btc && S.tight.btc[1].n ? tr('วันที่ส่วนต่าง +5 bp ขึ้นไป (' + S.tight.days + ' วัน) BTC อีก 3 เดือนค่ากลาง ' + pct(S.tight.btc[1].med, 0) + ' เทียบวันไหนก็ได้ ' + pct(g('btc', 'all', 1).med, 0) + (S.has.spx ? ' ส่วน S&P 500 ' + pct(S.tight.spx[1].med, 1) + ' เทียบ ' + pct(g('spx', 'all', 1).med, 1) : '') + ' แต่วันเหล่านี้มาจากปี ' + S.tight.years.map(y => y.year + ' (' + pc(y.share) + ')').join(' และ ') + ' เป็นหลัก จึงสะท้อนช่วงเวลานั้นมากกว่าตัวสัญญาณ',
        'On days at +5 bp or more (' + S.tight.days + ' days), BTC\'s median 3 months later was ' + pct(S.tight.btc[1].med, 0) + ' against ' + pct(g('btc', 'all', 1).med, 0) + ' for any day' + (S.has.spx ? ' (S&P 500 ' + pct(S.tight.spx[1].med, 1) + ' against ' + pct(g('spx', 'all', 1).med, 1) + ')' : '') + ', but most of those days are from ' + S.tight.years.map(y => y.year + ' (' + pc(y.share) + ')').join(' and ') + ', so this says more about those periods than about the signal.') : null,
      S.has.gold && g('gold', 'ep', 1) && g('gold', 'ep', 1).n ? tr('ทองคำอีก 3 เดือนหลังเริ่มช่วงตึง ค่ากลาง ' + pct(g('gold', 'ep', 1).med, 1) + ' (' + g('gold', 'ep', 1).n + ' ครั้ง) เทียบกับวันไหนก็ได้ ' + pct(g('gold', 'all', 1).med, 1),
        'Gold three months after a stress episode began: median ' + pct(g('gold', 'ep', 1).med, 1) + ' (' + g('gold', 'ep', 1).n + ' cases) against ' + pct(g('gold', 'all', 1).med, 1) + ' for any day.') : null,
      tr('ตั้งแต่ ก.ค. 2021 Fed มี Standing Repo Facility ให้กู้ได้ที่เพดานดอกเบี้ย SOFR จึงพุ่งได้ไม่ไกลเท่าปี 2019 ค่าที่ +10 ถึง +30 bp ในยุคนี้จึงถือว่าตึงแล้ว',
        'Since Jul 2021 the Fed\'s Standing Repo Facility lends at the top of its range, so SOFR can no longer spike the way it did in 2019. In this era +10 to +30 bp already counts as tight.'),
      tr('ตัวอย่างน้อยและข้อมูลสั้น (ไม่ถึง 8 ปี) ใช้ดูว่าสภาพคล่องในระบบเริ่มตึงไหม ไม่ใช่สัญญาณซื้อขาย', 'A short history with few episodes: use it to see whether cash in the system is getting tight, not as a trading signal.')
    ].filter(Boolean);
    el('sfPoints').innerHTML = pts.map(s => '<li>' + s + '</li>').join('');

    el('sfNote').innerHTML = tr('ข้อมูลรายวัน (วันที่มี SOFR) ' + dm(S.first) + ' – ' + dm(S.last) + ' · SOFR: FRED SOFR · ดอกเบี้ยเงินสำรอง: FRED IORB ตั้งแต่ ' + (DATA.iorbFrom ? dm(DATA.iorbFrom) : 'ก.ค. 2021') + ' ก่อนหน้านั้นใช้ IOER ที่ IORB มาแทน · S&P 500: Yahoo ^GSPC ไม่รวมเงินปันผล · BTC: blockchain.com · ทองคำ: Yahoo GC=F (สัญญาทองล่วงหน้าเดือนใกล้สุด) · ช่วงตึง = SOFR สูงกว่า ≥ +' + SF_TH + ' bp ถ้ากลับมาเกินอีกภายใน ' + SF_GAP + ' วันทำการนับเป็นช่วงเดียวกัน · ระยะเวลานับเป็นวันทำการ (1 เดือน = 21, 1 ปี = 252) · วันล่าสุดไม่นับเป็นผล · อดีตไม่ได้บอกอนาคต',
      'Daily data (SOFR days) ' + dm(S.first) + ' – ' + dm(S.last) + ' · SOFR: FRED SOFR · Rate on reserves: FRED IORB from ' + (DATA.iorbFrom ? dm(DATA.iorbFrom) : 'Jul 2021') + ', before that IOER, which IORB replaced · S&P 500: Yahoo ^GSPC, price only · BTC: blockchain.com · Gold: Yahoo GC=F (front-month gold future) · Stress episode = SOFR at least +' + SF_TH + ' bp above it; another such day within ' + SF_GAP + ' business days counts as the same episode · Horizons are business days (1 mo = 21, 1 yr = 252) · The latest day is not used as a result · The past does not predict the future');

    sfChart();
    sfLanes();
  }

  // each stress episode on its own, light vs heavy (shared chart in js/backtest-lanes.js)
  function sfLanes(){
    if(!window.btLaneBlock || !STATS.eps.length) return;
    const D = DATA, E = STATS.eps;
    const ev = E.map(e => ({ i: e.a, from: e.a, lane: e.peak >= SF_HEAVY ? 1 : 0, note: tr('ช่วงตึง สูงสุด ', 'Stress episode, peak ') + bp(e.peak) }));
    LB = window.btLaneBlock('sfLanes', { hs: [30, 90, 180], h: 90,
      common: { dates: D.dates, s0: 0, events: ev,
        lanes: [{ label: tr('ตึงเบา (+' + SF_TH + ' ถึง +' + SF_HEAVY + ' bp)', 'Mild (+' + SF_TH + ' to +' + SF_HEAVY + ' bp)'), short: tr('ตึงเบา', 'mild'), color: giC('#8ee8de') }, { label: tr('ตึงแรง (≥ +' + SF_HEAVY + ' bp)', 'Severe (≥ +' + SF_HEAVY + ' bp)'), short: tr('ตึงแรง', 'severe'), color: giC('#ff8a98') }],
        extra: i => '<div class="d">SOFR − ' + (D.iorbFrom && D.dates[i] >= D.iorbFrom ? 'IORB ' : 'IOER ') + bp(D.spread[i]) + '</div>' },
      assets: () => [on('spx') && { name: 'S&P 500', px: D.spx, prefix: '', ticks: [2000, 3000, 4000, 5000, 6000, 7000] }, on('btc') && { name: 'BTC', px: D.btc, prefix: '$', ticks: [5000, 10000, 20000, 50000, 100000] }, on('gold') && { name: tr('ทองคำ', 'Gold'), px: D.gold, prefix: '$', ticks: [1500, 2000, 3000, 4000, 5000] }].filter(Boolean),
      title: a => tr('หลังตลาด repo ตึงตัว ' + a.name + ' ตึงเบากับตึงแรง', a.name + ' after repo stress, mild vs severe'),
      sub: (a, h) => tr('ตั้งแต่ ' + STATS.first.slice(0, 4) + ' SOFR สูงกว่าดอกเบี้ยเงินสำรอง ≥ +' + SF_TH + ' bp มา ' + E.length + ' ช่วง · ไล่ดูทีละครั้งว่าอีก ' + h + ' วันราคา ' + a.name + ' อยู่ตรงไหน', E.length + ' stress episodes since ' + STATS.first.slice(0, 4) + ' · where was ' + a.name + ' ' + h + ' days after each one began?') });
  }

  function sfTables(){
    const S = STATS, el = id => document.getElementById(id); if(!el('sfEps')) return;
    const assets = [on('spx') && 'spx', on('btc') && 'btc', on('gold') && 'gold'].filter(Boolean), name = { spx: 'S&P 500', btc: 'BTC', gold: tr('ทองคำ', 'Gold') }, nh = SF_H.length;
    const cell = (x, a) => '<td class="' + cls(x) + '">' + pct(x, a === 'btc' ? 0 : 1) + '</td>';
    el('sfEps').innerHTML = '<thead><tr><th rowspan="2">' + tr('ช่วงตึง', 'Episode') + '</th><th rowspan="2">' + tr('สูงสุด', 'Peak') + '</th>'
      + assets.map(a => '<th colspan="' + (nh + 1) + '" style="text-align:center;color:' + C[a] + '">' + name[a] + '</th>').join('') + '</tr><tr>'
      + assets.map(() => '<th>' + tr('ลงสุดใน 3 เดือน', 'Worst in 3 mo') + '</th>' + SF_H.map(h => '<th>' + hlab(h) + '<small>' + tr('หลังเริ่ม', 'after start') + '</small></th>').join('')).join('') + '</tr></thead><tbody>'
      + S.eps.slice().reverse().map(e => '<tr><td><b>' + dm(e.from) + '</b><small>' + (e.from === e.to ? '' : tr('ถึง ', 'to ') + dm(e.to) + ' · ') + e.hot + ' ' + tr('วันที่ ≥ +', 'days ≥ +') + SF_TH + ' bp' + (e.iorb ? '' : ' · IOER') + '</small></td>'
        + '<td class="neg">' + bp(e.peak) + '<small>' + dm(e.peakAt) + '</small></td>'
        + assets.map(a => e[a] ? '<td class="' + cls(e[a].dd) + '">' + pct(e[a].dd, 0) + '</td>' + e[a].fwd.map(x => cell(x, a)).join('') : '<td colspan="' + (nh + 1) + '" class="hr-why">–</td>').join('') + '</tr>').join('') + '</tbody>';
    if(!assets.length){ el('sfZones').innerHTML = window.btNoAsset(); return; }

    const zname = z => z.lo === -Infinity ? '< 0 bp' : z.hi === Infinity ? '≥ +' + z.lo + ' bp' : '+' + z.lo + ' – ' + z.hi + ' bp';
    const sum = g => '<td class="' + cls(g.med) + '">' + pct(g.med, 1) + '<small>' + pc(g.up) + ' ' + tr('ขึ้น', 'up') + ' · ' + g.n + '</small></td>';
    const pick = [1, 3];   // 3 months, 1 year
    el('sfZones').innerHTML = '<thead><tr><th rowspan="2">SOFR − IORB</th><th rowspan="2">' + tr('จำนวนวัน', 'Days') + '</th>' + assets.map(a => '<th colspan="2" style="text-align:center;color:' + C[a] + '">' + name[a] + '</th>').join('') + '</tr><tr>'
      + assets.map(() => pick.map(k => '<th>' + hlab(SF_H[k]) + '<small>' + tr('ค่ากลาง · % ขึ้น · วัน', 'median · up · days') + '</small></th>').join('')).join('') + '</tr></thead><tbody>'
      + S.zones.map(z => '<tr><td><b>' + zname(z) + '</b></td><td>' + z.days + '</td>' + assets.map(a => pick.map(k => sum(z[a][k])).join('')).join('') + '</tr>').join('')
      + '<tr class="bt-normal"><td><b>' + tr('วันเริ่มช่วงตึง', 'Episode start days') + '</b></td><td>' + S.eps.length + '</td>' + assets.map(a => pick.map(k => sum(S.cmp.ep[a][k])).join('')).join('') + '</tr>'
      + '<tr class="bt-normal"><td><b>' + tr('ทุกวัน', 'Every day') + '</b></td><td>' + S.n + '</td>' + assets.map(a => pick.map(k => sum(S.cmp.all[a][k])).join('')).join('') + '</tr></tbody>';
  }

  function sfChart(){
    const D = DATA, S = STATS, box = document.getElementById('sfChart'); if(!box) return;
    const n = D.dates.length, W = 900, H = 340, L = 46, R = 46, T = 12, B = 22, CAP = 60, LOW = -20;
    const x = i => L + (W - L - R) * i / (n - 1);
    const yS = v => T + (H - T - B) * (CAP - Math.max(LOW, Math.min(CAP, v))) / (CAP - LOW);
    const logY = arr => { const v = arr.filter(z => z != null), lo = Math.log(Math.min.apply(null, v) * 0.9), hi = Math.log(Math.max.apply(null, v) * 1.05); return z => T + (H - T - B) * (1 - (Math.log(z) - lo) / (hi - lo)); };
    const sx = on('spx'), bx = on('btc'), gx = on('gold'), yX = S.has.spx ? logY(D.spx) : null, yB = S.has.btc ? logY(D.btc) : null, yG = S.has.gold ? logY(D.gold) : null;
    const g = [];
    S.eps.forEach(e => g.push('<rect x="' + (x(e.a) - 1).toFixed(1) + '" y="' + T + '" width="' + Math.max(3, x(e.b) - x(e.a) + 2).toFixed(1) + '" height="' + (H - T - B) + '" fill="' + C.ep + '"/>'));
    let lastY = null;
    D.dates.forEach((d, i) => { const y = +d.slice(0, 4); if(y !== lastY){ if(lastY != null) g.push('<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#1b2540') + '"/><text x="') + x(i).toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + y + '</text>'); lastY = y; } });
    [-20, 0, 15, 30, 60].forEach(v => g.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yS(v).toFixed(1) + '" y2="' + yS(v).toFixed(1) + '" stroke="' + (v ? giC('#24304a') : giC('#8e9bb5')) + '" stroke-dasharray="' + (v ? '3 4' : '0') + '" stroke-opacity="' + (v ? 1 : .6) + '"/><text x="' + (W - R + 4) + '" y="' + (yS(v) + 3).toFixed(1) + '" fill="' + C.sp + '" font-size="10">' + (v > 0 ? '+' : '') + v + (v === CAP ? '+' : '') + '</text>'));
    if(D.iorbFrom){ const k = D.dates.findIndex(d => d >= D.iorbFrom); if(k > 0) g.push('<line x1="' + x(k).toFixed(1) + '" x2="' + x(k).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#8e9bb5') + '" stroke-dasharray="2 3"/><text x="') + (x(k) + 4).toFixed(1) + '" y="' + (T + 10) + ('" fill="' + giC('#8e9bb5') + '" font-size="10">IOER → IORB</text>')); }
    const path = (arr, fy) => { let d = '', pen = false; arr.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + fy(v).toFixed(1); pen = true; }); return d; };
    const tick = (vals, fy, col, xx, fmt) => vals.forEach(v => { const y = fy(v); if(y > T + 4 && y < H - B - 4) g.push('<text x="' + xx + '" y="' + (y + 3).toFixed(1) + '" fill="' + col + '" font-size="10" text-anchor="end">' + fmt(v) + '</text>'); });
    if(sx){ tick([2000, 3000, 4000, 5000, 6000, 7000], yX, C.spx, L - 4, v => v / 1000 + 'k'); g.push('<path d="' + path(D.spx, yX) + '" fill="none" stroke="' + C.spx + '" stroke-width="1.6" opacity=".9"/>'); }
    if(bx){ tick([5000, 10000, 20000, 50000, 100000], yB, C.btc, sx ? W - R - 4 : L - 4, v => '$' + v / 1000 + 'k'); g.push('<path d="' + path(D.btc, yB) + '" fill="none" stroke="' + C.btc + '" stroke-width="1.5" opacity=".9"/>'); }
    if(gx) g.push('<path d="' + path(D.gold, yG) + '" fill="none" stroke="' + C.gold + '" stroke-width="1.4" opacity=".9"/>');
    g.push('<path d="' + path(D.spread, yS) + '" fill="none" stroke="' + C.sp + '" stroke-width="1.3"/>');
    // spikes cut off at the top of the axis get their value written on
    S.eps.filter(e => e.peak > CAP).forEach(e => g.push('<text x="' + (x(e.pk) + 4).toFixed(1) + '" y="' + (T + 22) + ('" fill="' + giC('#ff6577') + '" font-size="10" font-weight="700">') + bp(e.peak) + '</text>'));
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('กราฟ SOFR ลบดอกเบี้ยเงินสำรอง เทียบ S&P 500 และ BTC', 'SOFR minus the rate on reserves against the S&P 500 and BTC') + '">' + g.join('') + '</svg>';

    const series = [{ name: 'SOFR − IORB', color: C.sp, values: D.spread, y: yS, fmt: bp }];
    if(sx) series.push({ name: 'S&P 500', color: C.spx, values: D.spx, y: yX, fmt: v => v.toLocaleString('en-US', { maximumFractionDigits: 0 }) });
    if(bx) series.push({ name: 'BTC', color: C.btc, values: D.btc, y: yB, fmt: usd });
    if(gx) series.push({ name: tr('ทองคำ', 'Gold'), color: C.gold, values: D.gold, y: yG, fmt: usd });
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x,
      label: i => dm(D.dates[i]),
      bands: S.eps.map(e => ({ from: e.a, to: e.b, name: tr('ช่วงตึง สูงสุด ', 'Stress episode, peak ') + bp(e.peak) })),
      series,
      extra: i => '<div class="d">SOFR ' + D.sofr[i].toFixed(2) + '% · ' + (D.iorbFrom && D.dates[i] >= D.iorbFrom ? 'IORB ' : 'IOER ') + D.ref[i].toFixed(2) + '%</div>' });
  }

  let started = false;
  window.btSofrActivate = async function(){
    if(started) return; started = true;
    try{ sfRender(await sfLoad()); }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('sfStatus');
      if(s) s.textContent = tr('ดึงข้อมูล SOFR ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the SOFR data. Open this tab again to retry.');
    }
  };
  window.__sfTest = { sfRender, sfLoad, view };
})();
