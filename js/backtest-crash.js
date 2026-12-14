(function(){
  // ---------- BTC crash days by weekday ----------
  // A "crash" = BTC's closing price is X% or more below its highest close of the last W days (W = 1, 7
  // or 30; W = 1 is a plain one-day fall). It is dated on the day the fall first reaches X%, and the same
  // fall is not counted again until the price is back above the line and W days have passed.
  // Prices: Binance BTCUSDT daily closes (UTC days) from Aug 2017, blockchain.com daily average before.
  const CR_TH = [0.10, 0.15, 0.20, 0.30], CR_WIN = [1, 7, 30];
  const wdOf = s => (new Date(s + 'T00:00:00Z').getUTCDay() + 6) % 7;   // 0 = Monday … 6 = Sunday

  // every crash event at threshold th over a W-day window; P = { dates, p }
  function crEvents(P, W, th){
    const d = P.dates, p = P.p, n = p.length, out = [];
    let last = -1e9, inFall = false;
    for(let i = 1; i < n; i++){
      let hi = -1, hk = -1;
      for(let k = Math.max(0, i - W); k < i; k++) if(p[k] >= hi){ hi = p[k]; hk = k; }
      const drop = p[i] / hi - 1, hit = drop <= -th;
      if(hit && !inFall && i - last >= W){ out.push({ i, date: d[i], wd: wdOf(d[i]), mo: +d[i].slice(5, 7) - 1, drop, from: d[hk], fromP: hi, p: p[i] }); last = i; }
      inFall = W > 1 && hit;
    }
    return out;
  }

  // counts by weekday per threshold inside [y0, y1]
  function crStats(P, W, y0, y1){
    const inY = e => { const y = +e.date.slice(0, 4); return y >= y0 && y <= y1; };
    const rows = CR_TH.map(th => {
      const ev = crEvents(P, W, th).filter(inY), wd = [0, 0, 0, 0, 0, 0, 0], mo = new Array(12).fill(0);
      ev.forEach(e => { wd[e.wd]++; mo[e.mo]++; });
      return { th, ev, wd, mo, n: ev.length };
    });
    let days = 0; for(let i = 1; i < P.dates.length; i++){ const y = +P.dates[i].slice(0, 4); if(y >= y0 && y <= y1) days++; }
    return { W, y0, y1, rows, days };
  }

  // Binance daily candles → [{date, c}]
  function crParseKlines(rows){
    return (Array.isArray(rows) ? rows : []).map(k => ({ date: new Date(+k[0]).toISOString().slice(0, 10), c: +k[4] })).filter(k => k.c > 0);
  }
  // blockchain.com daily average before the first Binance day, Binance closes from then on
  function crMerge(H, K){
    const dates = [], p = [], first = K && K.length ? K[0].date : '9999';
    if(H && H.dates) H.dates.forEach((d, i) => { if(d < first && H.btc[i] > 0){ dates.push(d); p.push(H.btc[i]); } });
    (K || []).forEach(k => { if(!dates.length || k.date > dates[dates.length - 1]){ dates.push(k.date); p.push(k.c); } });
    return { dates, p, binanceFrom: K && K.length ? first : null };
  }
  async function crKlines(){
    for(const host of ['https://api.binance.com', 'https://data-api.binance.vision']){
      try{
        let start = Date.UTC(2017, 7, 1); const all = [];
        for(let g = 0; g < 8; g++){
          const ctl = typeof AbortController === 'function' ? new AbortController() : null, t = ctl ? setTimeout(() => ctl.abort(), 12000) : 0;
          let rows;
          try{ const r = await fetch(host + '/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=1000&startTime=' + start, ctl ? { signal: ctl.signal } : {});
            if(!r.ok) throw new Error('HTTP ' + r.status); rows = await r.json(); }
          finally{ clearTimeout(t); }
          if(!Array.isArray(rows) || !rows.length) break;
          all.push.apply(all, rows); start = +rows[rows.length - 1][0] + 864e5;
          if(rows.length < 1000) break;
        }
        const out = crParseKlines(all);
        if(out.length > 2000) return out;
      }catch(e){}
    }
    return null;
  }

  const tr = (th, en) => (window.tr || (a => a))(th, en);
  const loc = () => (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const dm = s => { const [y, m, d] = s.split('-'); return new Date(+y, +m - 1, +d).toLocaleDateString(loc(), { day: 'numeric', month: 'short', year: 'numeric' }); };
  const usd = x => x >= 100 ? '$' + Math.round(x).toLocaleString('en-US') : '$' + x.toFixed(x >= 1 ? 2 : 3);
  const WD = () => [tr('จันทร์', 'Mon'), tr('อังคาร', 'Tue'), tr('พุธ', 'Wed'), tr('พฤหัส', 'Thu'), tr('ศุกร์', 'Fri'), tr('เสาร์', 'Sat'), tr('อาทิตย์', 'Sun')];
  const WDS = () => [tr('จ.', 'Mon'), tr('อ.', 'Tue'), tr('พ.', 'Wed'), tr('พฤ.', 'Thu'), tr('ศ.', 'Fri'), tr('ส.', 'Sat'), tr('อา.', 'Sun')];
  const MO = () => [tr('มกราคม', 'January'), tr('กุมภาพันธ์', 'February'), tr('มีนาคม', 'March'), tr('เมษายน', 'April'), tr('พฤษภาคม', 'May'), tr('มิถุนายน', 'June'), tr('กรกฎาคม', 'July'), tr('สิงหาคม', 'August'), tr('กันยายน', 'September'), tr('ตุลาคม', 'October'), tr('พฤศจิกายน', 'November'), tr('ธันวาคม', 'December')];
  const MOS = () => [tr('ม.ค.', 'Jan'), tr('ก.พ.', 'Feb'), tr('มี.ค.', 'Mar'), tr('เม.ย.', 'Apr'), tr('พ.ค.', 'May'), tr('มิ.ย.', 'Jun'), tr('ก.ค.', 'Jul'), tr('ส.ค.', 'Aug'), tr('ก.ย.', 'Sep'), tr('ต.ค.', 'Oct'), tr('พ.ย.', 'Nov'), tr('ธ.ค.', 'Dec')];
  const winLab = W => W === 1 ? tr('ใน 1 วัน', 'in 1 day') : tr('ใน ' + W + ' วัน', 'within ' + W + ' days');
  const thLab = th => tr('ดิ่ง ' + Math.round(th * 100) + '% ขึ้นไป', 'Fall of ' + Math.round(th * 100) + '%+');

  const opt = { W: 1, y0: 2011, y1: new Date().getUTCFullYear(), th: 0.10, by: 'wd' };
  let P = null, S = null, wired = false;

  function crRender(data){
    if(data) P = data;
    const el = id => document.getElementById(id);
    if(!P || !el('crTable')) return;
    const minY = Math.max(2011, +P.dates[0].slice(0, 4)), maxY = +P.dates[P.dates.length - 1].slice(0, 4);
    opt.y0 = Math.min(Math.max(opt.y0, minY), maxY); opt.y1 = Math.min(Math.max(opt.y1, opt.y0), maxY);
    if(!wired){
      wired = true;
      const pick = (id, key) => { const box = el(id), btns = box && box.querySelectorAll ? Array.from(box.querySelectorAll('button')) : [];
        const sync = () => btns.forEach(b => b.setAttribute('aria-pressed', String(+b.getAttribute('data-v') === opt[key])));
        btns.forEach(b => { b.onclick = () => { opt[key] = +b.getAttribute('data-v'); sync(); crDraw(); }; }); sync(); };
      pick('crWin', 'W'); pick('crTh', 'th');
      const bb = el('crBy'), bys = bb && bb.querySelectorAll ? Array.from(bb.querySelectorAll('button')) : [];
      const syncBy = () => bys.forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === opt.by)));
      bys.forEach(b => { b.onclick = () => { opt.by = b.getAttribute('data-v'); syncBy(); crDraw(); }; }); syncBy();
      const a = el('crY0'), b = el('crY1');
      [a, b].forEach(r => { if(!r) return; r.min = minY; r.max = maxY; });
      if(a) a.value = opt.y0; if(b) b.value = opt.y1;
      const onY = which => () => {
        let v0 = +a.value, v1 = +b.value;
        if(v0 > v1){ if(which === 0) v1 = v0; else v0 = v1; a.value = v0; b.value = v1; }
        opt.y0 = v0; opt.y1 = v1; crDraw();
      };
      if(a) a.addEventListener('input', onY(0)); if(b) b.addEventListener('input', onY(1));
    }
    crDraw();
  }

  function crDraw(){
    const el = id => document.getElementById(id);
    S = crStats(P, opt.W, opt.y0, opt.y1);
    const st = el('crStatus'); if(st) st.style.display = 'none';
    el('crYears').textContent = opt.y0 === opt.y1 ? String(opt.y0) : opt.y0 + ' – ' + opt.y1;
    const W = WD(), byMo = opt.by === 'mo', L = byMo ? MO() : W, key = byMo ? 'mo' : 'wd';
    const tb = el('crTable'); if(tb && tb.classList) tb.classList.toggle('cr-mo', byMo);
    let h = '<thead><tr><th>' + tr('ดิ่ง', 'Fall') + '</th>' + (byMo ? MOS() : WDS()).map((w, k) => '<th title="' + L[k] + '">' + w + '</th>').join('') + '<th>' + tr('รวม', 'Total') + '</th></tr></thead><tbody>';
    S.rows.forEach(r => {
      const mx = Math.max.apply(null, r[key]);
      h += '<tr><td><b>' + Math.round(r.th * 100) + '%+</b></td>' + r[key].map(c => {
        const a = mx ? c / mx : 0, top = mx > 0 && c === mx;
        return '<td class="cr-c' + (top ? ' cr-top' : '') + '" style="--a:' + (c ? (0.12 + 0.6 * a).toFixed(2) : 0) + '">' + c + '</td>';
      }).join('') + '<td><b>' + r.n + '</b></td></tr>';
    });
    el('crTable').innerHTML = h + '</tbody>';

    // the list of every fall at the chosen threshold, newest first
    const R = S.rows.find(r => r.th === opt.th) || S.rows[0];
    el('crListHead').textContent = thLab(R.th) + ' ' + winLab(S.W) + ' · ' + R.n + ' ' + tr('ครั้ง', 'times');
    el('crList').innerHTML = R.n ? '<thead><tr><th>' + tr('วันที่', 'Date') + '</th><th>' + (byMo ? tr('เดือน', 'Month') : tr('วัน', 'Day')) + '</th><th>' + tr('ดิ่ง', 'Fall') + '</th><th>' + tr('จากราคา', 'From') + '</th><th>' + tr('ลงมาที่', 'Down to') + '</th></tr></thead><tbody>' +
      R.ev.slice().reverse().map(e => '<tr><td>' + dm(e.date) + (S.W > 1 ? '<small>' + tr('สูงสุดเมื่อ ', 'high on ') + dm(e.from) + '</small>' : '') + '</td><td>' + L[e[key]] + '</td><td class="neg">' + (e.drop * 100).toFixed(1) + '%</td><td>' + usd(e.fromP) + '</td><td>' + usd(e.p) + '</td></tr>').join('') + '</tbody>'
      : '<tbody><tr class="hr-none"><td>' + tr('ไม่เคยเกิดในช่วงปีที่เลือก', 'Never happened in the chosen years') + '</td></tr></tbody>';

    // plain-language summary
    const pts = [];
    S.rows.forEach(r => {
      if(!r.n){ pts.push('<b>' + thLab(r.th) + ':</b> ' + tr('ไม่เคยเกิดในช่วงนี้', 'never in these years')); return; }
      const mx = Math.max.apply(null, r[key]), most = r[key].map((c, k) => c === mx ? L[k] : null).filter(Boolean);
      pts.push('<b>' + thLab(r.th) + ':</b> ' + tr('เกิด ' + r.n + ' ครั้ง · บ่อยสุด' + (byMo ? 'เดือน' : 'วัน') + most.join(', ') + ' (' + mx + ' ครั้ง)', r.n + ' times · most often in ' + most.join(', ') + ' (' + mx + ')') +
        (r.n < 15 ? tr(' · ครั้งน้อย ความต่างอาจเป็นแค่บังเอิญ', ' · few cases, so the gaps may just be chance') : ''));
    });
    const r10 = S.rows[0];
    if(byMo && r10.n >= 12){
      const yrs = S.y1 - S.y0 + 1;
      pts.push(tr('ดิ่ง 10% ขึ้นไป: ' + S.y0 + '–' + S.y1 + ' มี ' + yrs + ' ปี แต่ละเดือนจึงมีโอกาสเกิดได้ไม่เกิน ' + yrs + ' รอบ · ถ้าตัวเลขใกล้กันทุกเดือน แปลว่าไม่มีเดือนไหนพิเศษ',
        'Falls of 10%+: ' + S.y0 + '–' + S.y1 + ' is ' + yrs + ' years, so each month came round only ' + yrs + ' times · if the counts are close, no month stands out'));
    }
    if(!byMo && r10.n >= 7){
      const we = r10.wd[5] + r10.wd[6], wk = r10.n - we;
      pts.push(tr('ดิ่ง 10% ขึ้นไป: วันเสาร์-อาทิตย์รวม ' + we + ' ครั้ง (เฉลี่ยวันละ ' + (we / 2).toFixed(1) + ') · จันทร์-ศุกร์รวม ' + wk + ' ครั้ง (เฉลี่ยวันละ ' + (wk / 5).toFixed(1) + ')',
        'Falls of 10%+: weekends ' + we + ' times (' + (we / 2).toFixed(1) + ' a day) · weekdays ' + wk + ' times (' + (wk / 5).toFixed(1) + ' a day)'));
    }
    el('crPoints').innerHTML = pts.map(p => '<li>' + p + '</li>').join('');
    el('crNote').innerHTML = tr('ราคาปิดรายวัน BTCUSDT จาก Binance ตั้งแต่ ' + (P.binanceFrom ? dm(P.binanceFrom) : '–') + ' · ก่อนหน้านั้นใช้ราคาเฉลี่ยรายวันจาก blockchain.com ซึ่งเรียบกว่าราคาปิด จึงอาจนับวันดิ่งแรงในปีเก่า ๆ ได้น้อยไป · วันแบ่งตามเวลา UTC คือเริ่ม 07:00 น. เวลาไทย ถึง 07:00 น. วันถัดไป · BTC ซื้อขายทุกวันไม่มีวันหยุด ทุกวันในสัปดาห์จึงมีจำนวนวันเท่ากัน · แยกตามเดือน: ก.พ. มีวันน้อยกว่าเดือนอื่นเล็กน้อย และปีแรกกับปีปัจจุบันอาจมีไม่ครบทุกเดือน · วันที่ดิ่ง 30% นับอยู่ในแถว 10%, 15% และ 20% ด้วย · ทั้งหมดเป็นการมองย้อนหลัง ไม่ใช่สัญญาณซื้อขาย',
      'BTCUSDT daily closes from Binance since ' + (P.binanceFrom ? dm(P.binanceFrom) : '–') + ' · before that, blockchain.com daily averages, which are smoother than closes, so older years may show fewer sharp falls · Days are UTC days (07:00 to 07:00 Thai time) · BTC trades every day, so every weekday has the same number of days · by month: February is a little shorter, and the first and current years may not have every month · a 30% fall is also counted in the 10%, 15% and 20% rows · hindsight only, not a trading signal');
  }

  let started = false;
  window.btCrashActivate = async function(){
    if(started) return; started = true;
    try{
      if(!window.btHashLoad) throw new Error('no loader');
      const [H, K] = await Promise.all([window.btHashLoad().catch(() => null), crKlines().catch(() => null)]);
      const M = crMerge(H, K);
      if(M.dates.length < 1000) throw new Error('too little history');
      crRender(M);
    }catch(e){
      started = false;
      const s = document.getElementById('crStatus');
      if(s) s.textContent = tr('ดึงราคา BTC ไม่สำเร็จ ลองเปิดแท็บนี้ใหม่อีกครั้ง', 'Could not load the BTC price. Open this tab again to retry.');
    }
  };
  window.__crTest = { crEvents, crStats, crMerge, crParseKlines, crRender, opt, wdOf, CR_WIN };
})();
