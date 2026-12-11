(function(){
  // ---------- BTC vs DVOL backtest: daily Deribit data, loaded when the tab is first opened ----------
  // Big falls are picked by window; inside each window the peak is the highest close and the bottom
  // the lowest close after it. A window with no end is still running.
  const BDV_FALLS = [
    { id: 'y2021', th: 'จีนไล่เหมือง 2021', en: '2021 China mining ban', from: '2021-04-01', to: '2021-07-31' },
    { id: 'y2022', th: 'ตลาดหมี 2022 (Luna, FTX)', en: '2022 bear market (Luna, FTX)', from: '2021-11-01', to: '2022-12-31' },
    { id: 'y2024', th: 'เยนแข็ง ส.ค. 2024', en: 'Aug 2024 yen unwind', from: '2024-03-01', to: '2024-08-31' },
    { id: 'y2025', th: 'ภาษีทรัมป์ 2025', en: '2025 tariff shock', from: '2025-01-01', to: '2025-04-30' },
    { id: 'y2526', th: 'ขาลง ต.ค. 2025 – 2026', en: 'Oct 2025 – 2026 slide', from: '2025-10-01', to: '2026-07-31' },
    { id: 'now', th: 'รอบล่าสุด (ยังไม่จบ)', en: 'Latest (still running)', from: '2026-10-01', to: null }
  ];
  const BDV_ZONES = [[0, 40], [40, 50], [50, 60], [60, 80], [80, Infinity]];

  function bdvStats(D, falls){
    const v = D.dvol, p = D.btc, dates = D.dates, n = p.length;
    const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
    const median = a => { const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
    // the last day is still trading, so it never counts as a finished 'later' point
    const fwd = (i, h) => i + h < n - 1 ? p[i + h] / p[i] - 1 : null;
    // S&P 500 on the same days (optional; weekends carry Friday's close)
    const sp = D.spx && D.spx.length === n ? D.spx : null;
    const fwdS = (i, h) => sp && i + h < n - 1 && sp[i] != null && sp[i + h] != null ? sp[i + h] / sp[i] - 1 : null;
    // gold on the same days (optional, like the S&P 500)
    const gd = D.gold && D.gold.length === n ? D.gold : null;
    const fwdG = (i, h) => gd && i + h < n - 1 && gd[i] != null && gd[i + h] != null ? gd[i + h] / gd[i] - 1 : null;
    const at = s => { for(let i = 0; i < n; i++) if(dates[i] >= s) return i; return n; };
    const upTo = s => { let k = -1; for(let i = 0; i < n; i++) if(dates[i] <= s) k = i; return k; };
    const share = (a, f) => a.length ? a.filter(f).length / a.length : null;
    const topYear = I => { const c = {}; I.forEach(i => { const y = dates[i].slice(0, 4); c[y] = (c[y] || 0) + 1; });
      const y = Object.keys(c).sort((a, b) => c[b] - c[a])[0]; return y ? { year: y, share: c[y] / I.length } : null; };
    const prevYearMedian = i => i >= 180 ? median(v.slice(Math.max(0, i - 365), i)) : null;

    const fallRows = falls.map(f => {
      const a = at(f.from), b = f.to ? upTo(f.to) : n - 1;
      if(a >= n || b < a) return null;
      let pk = a; for(let i = a; i <= b; i++) if(p[i] > p[pk]) pk = i;
      let tr = pk; for(let i = pk; i <= b; i++) if(p[i] < p[tr]) tr = i;
      let vm = pk; for(let i = pk; i <= tr; i++) if(v[i] > v[vm]) vm = i;
      let rec = null; for(let i = tr; i < n; i++) if(p[i] >= p[pk]){ rec = i; break; }
      return { id: f.id, th: f.th, en: f.en, ongoing: !f.to, peak: dates[pk], trough: dates[tr], days: tr - pk,
        fall: p[tr] / p[pk] - 1, dvPeak: v[pk], dvPeakYear: prevYearMedian(pk), dvMax: v[vm], dvMaxAt: dates[vm], dvMaxLead: tr - vm, dvBottom: v[tr],
        after30: f.to ? fwd(tr, 30) : null, after90: f.to ? fwd(tr, 90) : null,
        spxFall: sp && sp[pk] != null && sp[tr] != null ? sp[tr] / sp[pk] - 1 : null, spx30: f.to ? fwdS(tr, 30) : null, spx90: f.to ? fwdS(tr, 90) : null,
        goldFall: gd && gd[pk] != null && gd[tr] != null ? gd[tr] / gd[pk] - 1 : null, gold30: f.to ? fwdG(tr, 30) : null, gold90: f.to ? fwdG(tr, 90) : null, recovered: rec == null ? null : dates[rec], recoverDays: rec == null ? null : rec - tr };
    }).filter(Boolean);

    const zoneOf = I => { const f30 = I.map(i => fwd(i, 30)).filter(x => x != null), f90 = I.map(i => fwd(i, 90)).filter(x => x != null);
      return { days: I.length, med30: f30.length ? median(f30) : null, up30: share(f30, x => x > 0), med90: f90.length ? median(f90) : null, up90: share(f90, x => x > 0),
        worst90: f90.length ? Math.min.apply(null, f90) : null, top: topYear(I), spx: sp ? spxOf(I) : null, gold: gd ? spxOf(I, fwdG) : null }; };
    const spxOf = (I, fw) => { const fwdS2 = fw || fwdS, f30 = I.map(i => fwdS2(i, 30)).filter(x => x != null), f90 = I.map(i => fwdS2(i, 90)).filter(x => x != null);
      return { med30: f30.length ? median(f30) : null, up30: share(f30, x => x > 0), med90: f90.length ? median(f90) : null, up90: share(f90, x => x > 0) }; };
    const inZone = (lo, hi) => { const I = []; for(let i = 0; i < n; i++) if(v[i] >= lo && v[i] < hi) I.push(i); return I; };
    const zones = BDV_ZONES.map(z => Object.assign({ lo: z[0], hi: z[1] }, zoneOf(inZone(z[0], z[1]))));
    const high = zoneOf(inZone(60, Infinity)), all = zoneOf(inZone(0, Infinity));

    // DVOL is an annualised % → expected 1-sd move over h days = DVOL × √(h/365)
    const swing = [7, 30].map(h => { const r = [];
      for(let i = 0; i < n; i++){ const f = fwd(i, h); if(f != null) r.push(Math.abs(Math.log(1 + f)) / (v[i] / 100 * Math.sqrt(h / 365))); }
      return { h, count: r.length, in1: share(r, x => x <= 1), in2: share(r, x => x <= 2), typical: median(r) }; });
    let over = 0, overN = 0;
    for(let i = 0; i + 31 < n; i++){
      const lr = []; for(let j = i; j < i + 30; j++) lr.push(Math.log(p[j + 1] / p[j]));
      const m = mean(lr), rv = Math.sqrt(mean(lr.map(x => (x - m) * (x - m)))) * Math.sqrt(365) * 100;
      overN++; if(v[i] > rv) over++;
    }

    // jumps: DVOL at least 30% above its own 30-day average; one per 30 days
    const spikes = [];
    for(let i = 30; i < n; i++){
      if(v[i] < 1.3 * mean(v.slice(i - 30, i))) continue;
      if(spikes.length && i - spikes[spikes.length - 1].i <= 30) continue;
      spikes.push({ i, date: dates[i], dvol: v[i], before7: p[i] / p[i - 7] - 1, after90: fwd(i, 90) });
    }

    const years = [];
    for(let y = +dates[0].slice(0, 4); y <= +dates[n - 1].slice(0, 4); y++){
      const I = []; for(let i = 1; i < n; i++) if(dates[i].slice(0, 4) === String(y)) I.push(i);
      if(I.length < 60) continue;
      const r = I.map(i => Math.log(p[i] / p[i - 1])), c = I.map(i => v[i] - v[i - 1]), mr = mean(r), mc = mean(c);
      let sxy = 0, sxx = 0, syy = 0; r.forEach((x, k) => { sxy += (x - mr) * (c[k] - mc); sxx += (x - mr) * (x - mr); syy += (c[k] - mc) * (c[k] - mc); });
      years.push({ year: String(y), days: I.length, dvolAvg: mean(I.map(i => v[i])), corr: sxy / Math.sqrt(sxx * syy) });
    }
    return { hasSpx: !!sp, hasGold: !!gd, first: dates[0], last: dates[n - 1], days: n, latest: { dvol: v[n - 1], btc: p[n - 1] }, falls: fallRows, zones, high, all, swing,
      over: overN ? over / overN : null, spikes, years };
  }

  // Deribit raw → aligned daily rows (same rules as netlify/functions/dvol-history.js)
  function bdvAlign(candles, chart){
    const day = t => new Date(Number(t)).toISOString().slice(0, 10), dv = {}, px = {};
    candles.forEach(c => { const x = Number(c && c[4]); if(isFinite(x) && x > 5 && x < 400) dv[day(c[0])] = Math.round(x * 100) / 100; });
    ((chart && chart.ticks) || []).forEach((t, i) => { const x = Number(chart.close[i]); if(isFinite(x) && x > 0) px[day(t)] = x; });
    const dates = Object.keys(dv).filter(d => d in px).sort();
    if(dates.length < 400) throw new Error('too little history');
    return { dates, dvol: dates.map(d => dv[d]), btc: dates.map(d => px[d]) };
  }
  async function bdvGet(url){
    const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 12000);
    try{ const r = await fetch(url, { signal: ctrl.signal }); if(!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
    finally{ clearTimeout(t); }
  }
  // The server copy can lag for days when Deribit refuses Cloudflare's IPs (Dec 2026: it stopped at 4 Dec
  // and every table measured "today" from that old price). Add the missing days straight from Deribit
  // (DVOL) and Binance (price) in the browser; S&P 500 and gold stay blank on those days.
  async function bdvTopUp(d, now){
    now = now || Date.now();
    const lastT = Date.parse(d.dates[d.dates.length - 1] + 'T00:00:00Z');
    if(!isFinite(lastT) || now - lastT < 2 * 86400000) return d;
    try{
      // start at the last stored day too: the server may have saved it mid-day (4 Dec 2026 was kept at 81,
      // the day closed at 132), so its finished close replaces it
      const from = lastT, day = t => new Date(Number(t)).toISOString().slice(0, 10), dv = {}, px = {};
      const [j, rows] = await Promise.all([
        bdvGet('https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&resolution=1D&start_timestamp=' + from + '&end_timestamp=' + now),
        bdvGet('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000&startTime=' + from)
      ]);
      ((j && j.result && j.result.data) || []).forEach(c => { const x = Number(c && c[4]); if(isFinite(x) && x > 5 && x < 400) dv[day(c[0])] = Math.round(x * 100) / 100; });
      (Array.isArray(rows) ? rows : []).forEach(r => { const x = Number(r[4]); if(isFinite(x) && x > 0) px[day(r[0])] = x; });
      const lastD = d.dates[d.dates.length - 1];
      const add = Object.keys(dv).filter(k => k in px && k > lastD).sort();
      if(!add.length) return d;
      const fix = lastD in dv && lastD in px ? 1 : 0;   // re-read the last stored day as well
      const keep = d.dates.length - fix, re = fix ? [lastD].concat(add) : add;
      const out = Object.assign({}, d, { dates: d.dates.slice(0, keep).concat(re), dvol: d.dvol.slice(0, keep).concat(re.map(k => dv[k])), btc: d.btc.slice(0, keep).concat(re.map(k => px[k])),
        source: (d.source || 'deribit') + ' + deribit/binance (browser)' });
      ['spx', 'gold'].forEach(k => { if(Array.isArray(d[k]) && d[k].length === d.dates.length) out[k] = d[k].concat(add.map(() => null)); });
      return out;
    }catch(e){ return d; }
  }
  // one shared load per page (the DVOL group and the indicator hit-rate cards both use it); a failure is not kept
  let bdvP = null;
  function bdvLoad(){
    if(!bdvP) bdvP = bdvLoad1().catch(e => { bdvP = null; throw e; });
    return bdvP;
  }
  async function bdvLoad1(){
    try{
      const d = await bdvGet('/.netlify/functions/dvol-history?v=g1');
      if(d && d.dates && d.dates.length >= 400 && d.dvol.length === d.dates.length && d.btc.length === d.dates.length) return await bdvTopUp(d);
      throw new Error('bad payload');
    }catch(e){
      const API = 'https://www.deribit.com/api/v2/public/', start = Date.UTC(2021, 2, 1), now = Date.now();
      const candles = []; let end = now;
      for(let k = 0; k < 6 && end; k++){
        const j = await bdvGet(API + 'get_volatility_index_data?currency=BTC&resolution=1D&start_timestamp=' + start + '&end_timestamp=' + end);
        candles.push.apply(candles, (j.result && j.result.data) || []); end = j.result && j.result.continuation;
      }
      // BTC daily closes: Binance spot (Deribit's chart endpoint sends no CORS header to browsers)
      const ticks = [], close = []; let from = start;
      for(let k = 0; k < 4 && from < now; k++){
        const rows = await bdvGet('https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000&startTime=' + from);
        if(!Array.isArray(rows) || !rows.length) break;
        rows.forEach(r => { ticks.push(Number(r[0])); close.push(Number(r[4])); });
        from = Number(rows[rows.length - 1][0]) + 86400000;
      }
      return bdvAlign(candles, { ticks, close });
    }
  }
  window.bdvStats = bdvStats; window.bdvAlign = bdvAlign; window.bdvLoad = bdvLoad; window.bdvTopUp = bdvTopUp; window.BDV_FALLS = BDV_FALLS;   // tests

  const tr = window.tr || ((th) => th);
  const pct = (x, d) => x == null ? '–' : (x > 0 ? '+' : '') + (x * 100).toFixed(d == null ? 0 : d) + '%';
  const pc = x => x == null ? '–' : Math.round(x * 100) + '%';
  const cls = x => x == null ? '' : x < 0 ? 'neg' : 'pos';
  const loc = (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const usd = x => '$' + Math.round(x).toLocaleString('en-US');

  const view = { btc: true, spx: true, gold: true }, C = { btc: giC('#f7931a'), spx: giC('#d4b26a'), gold: giC('#fff176') };
  let DATA = null, STATS = null, tog = null;
  const on = k => view[k] && (k !== 'spx' || STATS.hasSpx) && (k !== 'gold' || STATS.hasGold);

  function bdvRender(D){
    const S = bdvStats(D, BDV_FALLS), el = id => document.getElementById(id);
    DATA = D; STATS = S;
    if(!tog && window.btToggles) tog = window.btToggles('bdvToggles', view, () => { bdvTables(); bdvChart(el('bdvChart'), DATA, STATS); });
    if(tog){ tog.avail('spx', S.hasSpx, tr('ยังโหลดข้อมูล S&P 500 ไม่ได้', 'S&P 500 data has not loaded')); tog.avail('gold', S.hasGold, tr('ยังโหลดข้อมูลทองคำไม่ได้', 'Gold data has not loaded')); }
    bdvTables();

    el('bdvSwing').innerHTML = '<thead><tr><th>' + tr('ช่วงเวลา', 'Horizon') + '</th><th>' + tr('อยู่ในกรอบ ±1 เท่า', 'Inside ±1×') + '<small>' + tr('ทฤษฎี ~68%', 'theory ~68%') + '</small></th><th>' + tr('อยู่ในกรอบ ±2 เท่า', 'Inside ±2×') + '<small>' + tr('ทฤษฎี ~95%', 'theory ~95%') + '</small></th><th>' + tr('ตัวอย่างวันนี้', 'Today\'s range') + '</th></tr></thead><tbody>'
      + S.swing.map(s => { const band = S.latest.dvol / 100 * Math.sqrt(s.h / 365);
        return '<tr><td><b>' + s.h + ' ' + tr('วันข้างหน้า', 'days ahead') + '</b><small>' + s.count + ' ' + tr('วันที่นับ', 'days counted') + '</small></td><td>' + pc(s.in1) + '</td><td>' + pc(s.in2) + '</td><td>±' + (band * 100).toFixed(1) + '%<small>' + usd(S.latest.btc * Math.exp(-band)) + ' – ' + usd(S.latest.btc * Math.exp(band)) + '</small></td></tr>'; }).join('') + '</tbody>';

    // ---- points ----
    const done = S.falls.filter(r => !r.ongoing), quietTop = done.filter(r => r.dvPeakYear != null && r.dvPeak < r.dvPeakYear);
    const withYear = done.filter(r => r.dvPeakYear != null), calmer = done.filter(r => r.dvBottom < r.dvMax);
    const leads = done.map(r => r.dvMaxLead), leadMin = Math.min.apply(null, leads), leadMax = Math.max.apply(null, leads);
    const sw30 = S.swing[1], hy = S.high.top, y0 = S.years[0], yl = S.years[S.years.length - 1];
    const sell = S.spikes.filter(s => s.before7 <= -0.1 && s.after90 != null), rally = S.spikes.filter(s => s.before7 >= 0.1 && s.after90 != null);
    const upN = a => a.filter(s => s.after90 > 0).length;
    const together = S.years.filter(y => y.corr > 0).map(y => y.year), against = S.years.filter(y => y.corr < -0.2).map(y => y.year);
    const pts = [
      tr('DVOL บอก "ขนาด" ของการแกว่งได้ค่อนข้างตรง: อีก 30 วันต่อมาราคาอยู่ในกรอบที่ DVOL บอกไว้ ' + pc(sw30.in1) + ' ของวัน (ทฤษฎีคือ 68%) และหลุดกรอบ 2 เท่าแค่ ' + pc(1 - sw30.in2),
        'DVOL sizes the swing fairly well: 30 days later BTC was inside the range DVOL implied on ' + pc(sw30.in1) + ' of days (theory says 68%), and outside twice that range only ' + pc(1 - sw30.in2) + ' of the time.'),
      tr('แต่ DVOL มักตั้งไว้สูงกว่าความผันผวนที่เกิดขึ้นจริงในเดือนถัดไป (' + pc(S.over) + ' ของวัน) คนซื้อออปชันยอมจ่ายเผื่อไว้ก่อนเสมอ',
        'It usually runs high: DVOL was above the volatility BTC actually showed over the next 30 days on ' + pc(S.over) + ' of days. Option buyers pay extra for cover.'),
      tr('DVOL ไม่ได้บอกทิศทาง: วันที่ DVOL 60 ขึ้นไป BTC อีก 90 วันมีค่ากลาง ' + pct(S.high.med90) + (hy ? ' แต่ ' + pc(hy.share) + ' ของวันเหล่านั้นอยู่ในปี ' + hy.year + (hy.year === '2022' ? ' ซึ่งเป็นตลาดหมีทั้งปี' : '') : '') + ' ส่วนระดับ DVOL เองลดจากเฉลี่ย ' + y0.dvolAvg.toFixed(0) + ' ในปี ' + y0.year + ' เหลือ ' + yl.dvolAvg.toFixed(0) + ' ในปี ' + yl.year + ' เลขเดียวกันจึงมีความหมายต่างกันในแต่ละยุค',
        'DVOL is not a direction signal: on days at 60 or above, BTC\'s median 90 days later was ' + pct(S.high.med90) + (hy ? ', but ' + pc(hy.share) + ' of those days were in ' + hy.year + (hy.year === '2022' ? ', a bear market all year' : '') : '') + '. DVOL itself has fallen from an average of ' + y0.dvolAvg.toFixed(0) + ' in ' + y0.year + ' to ' + yl.dvolAvg.toFixed(0) + ' in ' + yl.year + ', so the same number means different things in different years.'),
      tr('อย่ารอให้ DVOL พุ่งเพื่อหาก้น: ' + (leadMin > 0 ? 'ทั้ง ' + done.length + ' รอบที่จบแล้ว DVOL ทำจุดสูงสุดก่อนก้นจริง ' : 'ใน ' + done.length + ' รอบที่จบแล้ว จุดสูงสุดของ DVOL ห่างจากก้น ') + leadMin + '–' + leadMax + ' วัน และ' + (calmer.length === done.length ? 'ทุกรอบ' : ' ' + calmer.length + ' จาก ' + done.length + ' รอบ') + ' ก้นจริงมาตอนที่ DVOL ลดลงจากจุดนั้นแล้ว ส่วนตอนยอด DVOL ก็ไม่ได้เตือนล่วงหน้า (ต่ำกว่าค่ากลางของปีก่อน ' + quietTop.length + ' จาก ' + withYear.length + ' รอบ สูงกว่า ' + (withYear.length - quietTop.length) + ' รอบ)',
        'Do not wait for a DVOL spike to call the bottom: ' + (leadMin > 0 ? 'in all ' + done.length + ' finished falls DVOL topped ' : 'across ' + done.length + ' finished falls DVOL topped ') + leadMin + '–' + leadMax + ' days before the real low, and ' + (calmer.length === done.length ? 'every time' : 'in ' + calmer.length + ' of ' + done.length) + ' the low came once DVOL had already eased. At the peak it gave no warning either: below its prior-year median in ' + quietTop.length + ' of ' + withYear.length + ' falls, above it in ' + (withYear.length - quietTop.length) + '.'),
      tr('DVOL กระโดดเกิน 30% ของค่าเฉลี่ย 30 วันมีแค่ ' + S.spikes.length + ' ครั้ง: หลังราคาร่วงแรง (7 วันลง 10% ขึ้นไป) BTC อีก 90 วันสูงกว่าเดิม ' + upN(sell) + ' จาก ' + sell.length + ' ครั้ง ส่วนหลังราคาพุ่งแรง ' + upN(rally) + ' จาก ' + rally.length + ' ครั้ง ตัวอย่างน้อยเกินจะใช้เป็นสัญญาณซื้อขาย',
        'DVOL jumped 30% above its 30-day average only ' + S.spikes.length + ' times. After a sharp drop (BTC down 10%+ in 7 days) BTC was higher 90 days later ' + upN(sell) + ' of ' + sell.length + ' times; after a sharp rally, ' + upN(rally) + ' of ' + rally.length + '. Far too few cases to trade on.')
    ];
    if(together.length) pts.push(tr('DVOL ไม่ได้ขึ้นเฉพาะตอนราคาลง: ปี ' + together.join(', ') + ' DVOL ขยับไปทางเดียวกับราคา (ราคาพุ่งก็ทำให้ DVOL สูงได้)' + (against.length ? ' ส่วนปี ' + against.join(', ') + ' ขยับสวนทางกันชัด' : ''),
      'DVOL does not only rise in sell-offs: in ' + together.join(', ') + ' it moved with the price (a fast rally lifts it too)' + (against.length ? ', while in ' + against.join(', ') + ' it clearly moved against it.' : '.')));
    if(S.hasSpx){
      const done2 = S.falls.filter(r => !r.ongoing && r.spxFall != null), down = done2.filter(r => r.spxFall < 0), hs = S.high.spx;
      pts.push(tr('S&P 500 ระหว่าง BTC ลงแรง: ลงด้วย ' + down.length + ' จาก ' + done2.length + ' รอบ (' + done2.map(r => r.th.split(' (')[0] + ' ' + pct(r.spxFall, 0)).join(', ') + ') หุ้นลงน้อยกว่า BTC มาก' + (hs && hs.med90 != null ? ' และวันที่ DVOL 60 ขึ้นไป S&P 500 อีก 90 วันค่ากลาง ' + pct(hs.med90, 1) + ' เทียบทุกวัน ' + pct(S.all.spx.med90, 1) : '') + ' DVOL เป็นตัววัดของ BTC จึงบอกอะไรเรื่องหุ้นได้น้อย',
        'The S&P 500 during the big BTC falls: down in ' + down.length + ' of ' + done2.length + ' (' + done2.map(r => r.en.split(' (')[0] + ' ' + pct(r.spxFall, 0)).join(', ') + '), far less than BTC' + (hs && hs.med90 != null ? '. On days with DVOL at 60 or above, its median 90 days later was ' + pct(hs.med90, 1) + ' against ' + pct(S.all.spx.med90, 1) + ' for any day' : '') + '. DVOL measures BTC, so it says little about stocks.'));
    }
    if(S.hasGold){
      const done3 = S.falls.filter(r => !r.ongoing && r.goldFall != null), up = done3.filter(r => r.goldFall > 0), hg = S.high.gold;
      pts.push(tr('ทองคำระหว่าง BTC ลงแรง: ขึ้น ' + up.length + ' จาก ' + done3.length + ' รอบ (' + done3.map(r => r.th.split(' (')[0] + ' ' + pct(r.goldFall, 0)).join(', ') + ')' + (hg && hg.med90 != null ? ' วันที่ DVOL 60 ขึ้นไป ทองคำอีก 90 วันค่ากลาง ' + pct(hg.med90, 1) + ' เทียบทุกวัน ' + pct(S.all.gold.med90, 1) : ''),
        'Gold during the big BTC falls: up in ' + up.length + ' of ' + done3.length + ' (' + done3.map(r => r.en.split(' (')[0] + ' ' + pct(r.goldFall, 0)).join(', ') + ')' + (hg && hg.med90 != null ? '. On days with DVOL at 60 or above, its median 90 days later was ' + pct(hg.med90, 1) + ' against ' + pct(S.all.gold.med90, 1) + ' for any day.' : '.')));
    }
    el('bdvPoints').innerHTML = pts.map(s => '<li>' + s + '</li>').join('');

    el('bdvNote').innerHTML = tr('ข้อมูลรายวัน (UTC) ' + dm(S.first) + ' – ' + dm(S.last) + ' (วันล่าสุดยังไม่จบ จึงไม่นับเป็นผลข้างหน้า) · DVOL: Deribit ราคาปิดรายวัน · BTC: Deribit BTC-PERPETUAL ราคาปิดรายวัน (ใกล้เคียงราคา spot) · S&P 500: Yahoo ^GSPC ไม่รวมเงินปันผล · ทองคำ: Yahoo GC=F (สัญญาทองล่วงหน้าเดือนใกล้สุด) · วันหยุดใช้ราคาปิดวันทำการก่อนหน้า · "กรอบ ±1 เท่า" = DVOL × √(วัน/365) · ช่วงที่ซ้อนกันไม่เป็นอิสระต่อกัน ตัวเลขจึงดูแน่นกว่าความจริง · DVOL มีข้อมูลแค่ราว ' + Math.round(S.days / 365) + ' ปี จำนวนรอบที่ราคาลงแรงยังน้อย · อดีตไม่ได้บอกอนาคต',
      'Daily data (UTC) ' + dm(S.first) + ' – ' + dm(S.last) + ' (the latest day is unfinished, so it is not used as a forward result) · DVOL: Deribit daily close · BTC: Deribit BTC-PERPETUAL daily close (close to spot) · S&P 500: Yahoo ^GSPC, price only · Gold: Yahoo GC=F (front-month gold future) · weekends and holidays carry the last close · "±1× range" = DVOL × √(days/365) · Overlapping windows are not independent, so results look firmer than they are · DVOL only has about ' + Math.round(S.days / 365) + ' years of history, so there are few big falls to learn from · The past does not predict the future');

    bdvChart(el('bdvChart'), D, S);
  }
  function bdvTables(){
    const S = STATS, D = DATA, el = id => document.getElementById(id), bx = on('btc'), sx = on('spx'), gx = on('gold');
    if(!el('bdvFalls')) return;
    const hd = (k, th) => '<th style="color:' + C[k] + '">' + th + '</th>', c = x => '<td class="' + cls(x) + '">' + pct(x, 1) + '</td>';
    const spxAll = S.hasSpx ? S.all.spx : null;
    el('bdvFalls').innerHTML = '<thead><tr><th>' + tr('รอบ', 'Fall') + '</th>' + (bx ? hd('btc', tr('BTC ลงสุด', 'BTC fall')) : '') + '<th>DVOL ' + tr('ตอนยอด', 'at peak') + '</th><th>DVOL ' + tr('สูงสุดช่วงลง', 'high in fall') + '</th><th>DVOL ' + tr('ตอนก้น', 'at bottom') + '</th>'
      + (bx ? hd('btc', tr('BTC 30 วันหลังก้น', 'BTC 30 days after')) + hd('btc', tr('BTC 90 วันหลังก้น', 'BTC 90 days after')) + hd('btc', tr('กลับยอดเดิม', 'Back to peak')) : '')
      + (sx ? hd('spx', tr('S&P 500 ช่วงเดียวกัน', 'S&P 500 same period') + '<small>' + tr('ยอด→ก้นของ BTC', 'BTC peak → bottom') + '</small>') + hd('spx', tr('S&P 500 30 วันหลังก้น', 'S&P 500 30 days after')) + hd('spx', tr('S&P 500 90 วันหลังก้น', 'S&P 500 90 days after')) : '')
      + (gx ? hd('gold', tr('ทองคำช่วงเดียวกัน', 'Gold same period') + '<small>' + tr('ยอด→ก้นของ BTC', 'BTC peak → bottom') + '</small>') + hd('gold', tr('ทองคำ 30 วันหลังก้น', 'Gold 30 days after')) + hd('gold', tr('ทองคำ 90 วันหลังก้น', 'Gold 90 days after')) : '') + '</tr></thead><tbody>'
      + S.falls.map(r => '<tr><td><b>' + tr(r.th, r.en) + '</b><small>' + dm(r.peak) + ' → ' + dm(r.trough) + ' · ' + r.days + ' ' + tr('วัน', 'days') + '</small></td>'
        + (bx ? '<td class="neg">' + pct(r.fall, 1) + '</td>' : '')
        + '<td>' + r.dvPeak.toFixed(0) + (r.dvPeakYear != null ? '<small>' + tr('ค่ากลางปีก่อน ', 'prior-year median ') + r.dvPeakYear.toFixed(0) + '</small>' : '') + '</td>'
        + '<td>' + r.dvMax.toFixed(0) + '<small>' + (r.dvMaxLead === 0 ? tr('วันเดียวกับก้น', 'on the bottom day') : r.dvMaxLead + ' ' + tr('วันก่อนก้น', 'days before bottom')) + '</small></td>'
        + '<td>' + r.dvBottom.toFixed(0) + '</td>'
        + (bx ? c(r.after30) + c(r.after90) + '<td>' + (r.ongoing ? tr('ยังไม่จบ', 'still running') : r.recovered ? r.recoverDays + ' ' + tr('วัน', 'days') + '<small>' + dm(r.recovered) + '</small>' : tr('ยังไม่กลับ', 'not yet')) + '</td>' : '')
        + (sx ? c(r.spxFall) + c(r.spx30) + c(r.spx90) : '') + (gx ? c(r.goldFall) + c(r.gold30) + c(r.gold90) : '') + '</tr>').join('')
      + '<tr class="bt-normal"><td><b>' + tr('ทุกวัน (ค่ากลาง)', 'Every day (median)') + '</b><small>' + S.days + ' ' + tr('วัน', 'days') + '</small></td>' + (bx ? '<td>–</td>' : '') + '<td colspan="3">' + tr('DVOL ค่ากลาง ', 'DVOL median ') + median(D.dvol).toFixed(0) + '</td>'
      + (bx ? c(S.all.med30) + c(S.all.med90) + '<td>–</td>' : '') + (sx ? '<td>–</td>' + c(spxAll.med30) + c(spxAll.med90) : '') + (gx ? '<td>–</td>' + c(S.all.gold.med30) + c(S.all.gold.med90) : '') + '</tr></tbody>';

    if(!bx && !sx && !gx){ el('bdvZones').innerHTML = window.btNoAsset(); return; }
    const assets = [bx && 'btc', sx && 'spx', gx && 'gold'].filter(Boolean), name = { btc: 'BTC', spx: 'S&P 500', gold: tr('ทองคำ', 'Gold') };
    const zc = g => c(g.med30) + '<td>' + pc(g.up30) + '</td>' + c(g.med90) + '<td>' + pc(g.up90) + '</td>';
    el('bdvZones').innerHTML = '<thead><tr><th rowspan="2">DVOL</th><th rowspan="2">' + tr('จำนวนวัน', 'Days') + '</th>' + assets.map(a => '<th colspan="4" style="text-align:center;color:' + C[a] + '">' + name[a] + '</th>').join('') + '<th rowspan="2">' + tr('ส่วนใหญ่มาจากปี', 'Mostly from') + '</th></tr><tr>'
      + assets.map(() => '<th>' + tr('ค่ากลาง 30 วัน', 'Median, 30 days') + '</th><th>' + tr('ขึ้นกี่ %', 'Share up') + '</th><th>' + tr('ค่ากลาง 90 วัน', 'Median, 90 days') + '</th><th>' + tr('ขึ้นกี่ %', 'Share up') + '</th>').join('') + '</tr></thead><tbody>'
      + S.zones.map(z => '<tr><td><b>' + (z.hi === Infinity ? '≥ ' + z.lo : z.lo === 0 ? '< ' + z.hi : z.lo + '–' + z.hi) + '</b></td><td>' + z.days + '</td>' + assets.map(a => zc(a === 'btc' ? z : z[a])).join('')
        + '<td>' + (z.top ? z.top.year + '<small>' + pc(z.top.share) + tr(' ของวันในโซนนี้', ' of these days') + '</small>' : '–') + '</td></tr>').join('')
      + '<tr class="bt-normal"><td><b>' + tr('ทุกวัน', 'Every day') + '</b></td><td>' + S.days + '</td>' + assets.map(a => zc(a === 'btc' ? S.all : S.all[a])).join('') + '<td>–</td></tr></tbody>';
  }

  const median = a => { const b = a.slice().sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

  function bdvChart(box, D, S){
    const n = D.btc.length, W = 900, H = 300, L = 46, R = 34, T = 10, B = 22, VMAX = 160;
    const x = i => L + (W - L - R) * i / (n - 1);
    const lo = Math.log(Math.min.apply(null, D.btc) * 0.9), hi = Math.log(Math.max.apply(null, D.btc) * 1.05);
    const yP = v => T + (H - T - B) * (1 - (Math.log(v) - lo) / (hi - lo));
    const yV = v => T + (H - T - B) * (1 - Math.min(v, VMAX) / VMAX);
    const bx = on('btc'), sx = on('spx');
    const sv = sx ? D.spx.filter(v => v != null) : [], slo = sx ? Math.log(Math.min.apply(null, sv) * 0.95) : 0, shi = sx ? Math.log(Math.max.apply(null, sv) * 1.03) : 1;
    const yS = v => T + (H - T - B) * (1 - (Math.log(v) - slo) / (shi - slo));
    const gx = on('gold'), gv = gx ? D.gold.filter(v => v != null) : [], glo = gx ? Math.log(Math.min.apply(null, gv) * 0.95) : 0, ghi = gx ? Math.log(Math.max.apply(null, gv) * 1.03) : 1;
    const yG = v => T + (H - T - B) * (1 - (Math.log(v) - glo) / (ghi - glo));
    const ix = s => { const k = D.dates.indexOf(s); return k < 0 ? 0 : k; };
    let g = S.falls.map(r => '<rect x="' + x(ix(r.peak)).toFixed(1) + '" y="' + T + '" width="' + Math.max(3, x(ix(r.trough)) - x(ix(r.peak))).toFixed(1) + '" height="' + (H - T - B) + ('" fill="' + giC('rgba(255,101,119,.16)') + '"/>')).join('');
    [40, 80, 120].forEach(v => { g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yV(v) + '" y2="' + yV(v) + ('" stroke="' + giC('#24304a') + '" stroke-dasharray="3 4"/><text x="') + (W - R + 4) + '" y="' + (yV(v) + 3) + ('" fill="' + giC('#4cc9f0') + '" font-size="10">') + v + '</text>'; });
    if(sx) [4000, 5000, 6000, 7000].forEach(v => { if(Math.log(v) > slo && Math.log(v) < shi) g += '<text x="' + (bx ? W - R - 4 : L - 4) + '" y="' + (yS(v) + 3) + '" fill="' + C.spx + '" font-size="10" text-anchor="end">' + (v / 1000) + 'k</text>'; });
    if(bx) [20000, 40000, 80000].forEach(v => { if(Math.log(v) > lo && Math.log(v) < hi) g += '<text x="' + (L - 4) + '" y="' + (yP(v) + 3) + ('" fill="' + giC('#f7931a') + '" font-size="10" text-anchor="end">') + (v / 1000) + 'k</text>'; });
    D.dates.forEach((d, i) => { if(d.slice(5) === '01-01') g += '<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + ('" stroke="' + giC('#1b2540') + '"/><text x="') + x(i).toFixed(1) + '" y="' + (H - 6) + ('" fill="' + giC('#8e9bb5') + '" font-size="10" text-anchor="middle">') + d.slice(0, 4) + '</text>'; });
    const path = (arr, fy) => { let d = '', pen = false; arr.forEach((v, i) => { if(v == null){ pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + fy(v).toFixed(1); pen = true; }); return d; };
    g += '<path d="' + path(D.dvol, yV) + ('" fill="none" stroke="' + giC('#4cc9f0') + '" stroke-width="1.1" opacity=".85"/>');
    if(sx) g += '<path d="' + path(D.spx, yS) + '" fill="none" stroke="' + C.spx + '" stroke-width="1.6"/>';
    if(gx) g += '<path d="' + path(D.gold, yG) + '" fill="none" stroke="' + C.gold + '" stroke-width="1.5"/>';
    if(bx) g += '<path d="' + path(D.btc, yP) + ('" fill="none" stroke="' + giC('#f7931a') + '" stroke-width="1.8"/>');
    box.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + tr('กราฟ BTC, S&P 500 และ DVOL รายวันตั้งแต่ 2021', 'Daily BTC, S&P 500 and DVOL since 2021') + '">' + g + '</svg>';
    if(window.btHover) window.btHover(box, { W, H, L, R, T, B, n, x,
      label: i => dm(D.dates[i]),
      bands: S.falls.map(r => ({ from: ix(r.peak), to: ix(r.trough), name: tr(r.th, r.en) + ' · ' + pct(r.fall, 1) })),
      series: [
        bx && { name: 'BTC', color: giC('#f7931a'), values: D.btc, y: yP, fmt: usd },
        sx && { name: 'S&P 500', color: C.spx, values: D.spx, y: yS, fmt: v => v.toLocaleString('en-US', { maximumFractionDigits: 0 }) },
        gx && { name: tr('ทองคำ', 'Gold'), color: C.gold, values: D.gold, y: yG, fmt: usd },
        { name: 'DVOL', color: giC('#4cc9f0'), values: D.dvol, y: yV, fmt: v => v.toFixed(1) }
      ].filter(Boolean),
      extra: i => '<div class="d">' + tr('คาดแกว่ง 30 วัน ±', '30-day implied ±') + (D.dvol[i] * Math.sqrt(30 / 365)).toFixed(1) + '%</div>' });
  }

  let started = false;
  window.btDvolActivate = async function(){
    if(started) return; started = true;
    try{ bdvRender(await bdvLoad()); }
    catch(e){
      started = false;   // let a later visit to the tab try again
      const s = document.getElementById('bdvStatus');
      if(s) s.textContent = tr('ดึงข้อมูลจาก Deribit ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load Deribit data. Open this tab again to retry.');
    }
  };
  window.__bdvTest = { bdvRender, bdvLoad, view };
})();
