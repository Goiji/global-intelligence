// 🏛️ ผลประมูลพันธบัตรรัฐบาลสหรัฐ (#auctionCard, แท็บภาพรวม อยู่เหนือการ์ดน้ำหนักสินทรัพย์)
// ข้อมูล: /.netlify/functions/treasury-auctions (TreasuryDirect: รุ่น 2/3/5/7/10/20/30 ปี ให้คะแนนเทียบ 6 รอบก่อนของรุ่นเดียวกัน)
// กล่องบนสุด = สรุป 30 วันล่าสุด (overall) · กดแถวในตารางเพื่อดูรายละเอียดและผลต่อตลาดของรอบนั้น
// ส่งค่าเข้าตารางน้ำหนักสินทรัพย์ทาง GI_SIG.auction → กฎ 'auction' ใน js/allocation.js (เกณฑ์เดียวกับ marketRead ด้านล่าง)
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sgn = (x, d) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d);

  let D = null, sel = 0;

  const termName = (a) => tr(a.years + ' ปี', a.years + '-year') + (a.reopening ? tr(' (ขายเพิ่มรุ่นเดิม)', ' (reopening)') : '');
  function dayLabel(iso, withYear){
    const d = new Date(String(iso).slice(0, 10) + 'T12:00:00Z');
    if(!isFinite(d.getTime())) return String(iso || '');
    const o = { day: 'numeric', month: 'short', timeZone: 'UTC' };
    if(withYear) o.year = 'numeric';
    return d.toLocaleDateString(window.GI_LOCALE || 'th-TH', o);
  }
  const bn = (v) => (isNum(v) ? '$' + Math.round(v / 1e9) + ' bn' : '');

  // คะแนนของรอบเดียว (−3..+3) → ป้าย + สี
  function scoreLabel(s){
    if(!isNum(s)) return { dot: '⚪', cls: '', label: tr('ยังเทียบไม่ได้', 'not enough history') };
    if(s >= 2) return { dot: '🟢', cls: 'g', label: tr('คนแย่งซื้อ', 'strong demand') };
    if(s === 1) return { dot: '🟢', cls: 'g', label: tr('ดีกว่าปกติเล็กน้อย', 'a bit better than usual') };
    if(s === 0) return { dot: '🟡', cls: '', label: tr('ปกติ', 'normal') };
    if(s === -1) return { dot: '🟡', cls: 'r', label: tr('อ่อนกว่าปกติเล็กน้อย', 'a bit weaker than usual') };
    return { dot: '🔴', cls: 'r', label: tr('คนซื้อน้อย', 'weak demand') };
  }

  // ภาพรวม 30 วัน (คะแนนเฉลี่ย) → กล่องบนสุด · เกณฑ์เดียวกับกฎ 'auction' ใน js/allocation.js
  function overallView(o){
    if(!o || !isNum(o.score)) return { cls: '', head: tr('ยังไม่มีผลประมูลใน 30 วันล่าสุด', 'No auctions in the last 30 days'), why: '' };
    const n = tr(o.n + ' รอบใน 30 วันล่าสุด', o.n + ' auctions in the last 30 days');
    if(o.score >= 1) return { cls: 'g', head: tr('🟢 คนแย่งซื้อพันธบัตรสหรัฐ', '🟢 Strong demand for US government bonds'), why: n + tr(' ส่วนใหญ่ขายได้ดีกว่าปกติ ดอกเบี้ยระยะยาวมีแรงกดลง', ': most sold better than usual, which leans long-term rates down') };
    if(o.score <= -1) return { cls: 'r', head: tr('🔴 คนซื้อพันธบัตรสหรัฐน้อยกว่าปกติ', '🔴 Weak demand for US government bonds'), why: n + tr(' ส่วนใหญ่ขายได้แย่กว่าปกติ ดอกเบี้ยระยะยาวมีแรงดันขึ้น', ': most sold worse than usual, which pushes long-term rates up') };
    return { cls: 'w', head: tr('🟡 คนซื้อพันธบัตรสหรัฐตามปกติ', '🟡 Normal demand for US government bonds'), why: n + tr(' ดีบ้างแย่บ้าง ไม่ได้กดหรือดันดอกเบี้ยชัดเจน', ': a mix of good and weak, no clear push on rates') };
  }

  // ผลต่อตลาดจากคะแนน: s ≥ 1 = คนซื้อดี (ดอกเบี้ยมีแรงกดลง) · s ≤ −1 = คนซื้อน้อย (ดอกเบี้ยถูกดันขึ้น) · ไม่งั้นกลาง ๆ
  function marketRead(s){
    const up = isNum(s) && s >= 1, dn = isNum(s) && s <= -1, big = isNum(s) && Math.abs(s) >= 2;
    const good = big ? tr('ดี', 'good') : tr('ดีเล็กน้อย', 'slightly good');
    const bad = big ? tr('ไม่ดี', 'bad') : tr('ไม่ดีเล็กน้อย', 'slightly bad');
    const row = (k, name, upWhy, dnWhy, flat) => {
      if(flat) return { k, name, e: 'fl', eff: tr('ไม่ชี้ชัด', 'unclear'), why: up ? upWhy : dn ? dnWhy : tr('ผลกลาง ๆ ตลาดมักไม่ขยับเพราะการประมูลนี้', 'a middling result rarely moves markets') };
      if(up) return { k, name, e: 'up', eff: '▲ ' + good, why: upWhy };
      if(dn) return { k, name, e: 'dn', eff: '▼ ' + bad, why: dnWhy };
      return { k, name, e: 'fl', eff: tr('– กลาง ๆ', '– neutral'), why: tr('ผลกลาง ๆ ตลาดมักไม่ขยับเพราะการประมูลนี้', 'a middling result rarely moves markets') };
    };
    return [
      row('bond', tr('พันธบัตรสหรัฐ', 'US bonds'), tr('คนแย่งซื้อ ราคาพันธบัตรมักขึ้น ดอกเบี้ย (yield) มักลง', 'buyers competing: bond prices tend to rise, yields fall'), tr('ต้องขายถูกลงถึงจะมีคนซื้อ ราคาพันธบัตรมักลง ดอกเบี้ย (yield) มักขึ้น', 'had to sell cheaper to find buyers: bond prices tend to fall, yields rise')),
      row('spx', tr('หุ้นสหรัฐ', 'US stocks'), tr('ดอกเบี้ยระยะยาวไม่พุ่ง บริษัทกู้ถูกลง หุ้นมักชอบ', 'long-term rates stay calm, borrowing gets cheaper, stocks like it'), tr('ดอกเบี้ยระยะยาวขึ้น บริษัทกู้แพงขึ้น หุ้นมักถูกกดดัน', 'long-term rates rise, borrowing gets dearer, stocks feel pressure')),
      row('tech', tr('หุ้นเทค', 'Tech stocks'), tr('หุ้นเทคไวต่อดอกเบี้ยที่สุด ดอกเบี้ยลงช่วยมากกว่าหุ้นทั่วไป', 'tech is the most rate-sensitive, so it gains more than the average stock'), tr('หุ้นเทคไวต่อดอกเบี้ยที่สุด มักโดนหนักกว่าหุ้นทั่วไป', 'tech is the most rate-sensitive, so it usually falls more')),
      row('gold', tr('ทองคำ', 'Gold'), tr('ดอกเบี้ยลง ถือทองที่ไม่มีดอกเบี้ยเสียโอกาสน้อยลง', 'lower rates make holding gold, which pays no interest, cost less'), tr('ดอกเบี้ยขึ้น ทองที่ไม่มีดอกเบี้ยดูด้อยลง (แต่ถ้าคนกังวลหนี้สหรัฐหนัก ทองอาจถูกซื้อหลบภัยแทน)', 'higher rates make gold, which pays no interest, look worse (but if debt worries grow, gold can be bought as a safe place instead)')),
      row('btc', tr('บิตคอยน์', 'Bitcoin'), tr('ดอกเบี้ยลง เงินกล้าไปหาสินทรัพย์เสี่ยงมากขึ้น', 'lower rates make money braver about risky assets'), tr('ดอกเบี้ยขึ้น เงินมักถอยออกจากสินทรัพย์เสี่ยง', 'higher rates tend to pull money out of risky assets')),
      row('usd', tr('ดอลลาร์สหรัฐ', 'US dollar'), tr('ต่างชาติยังเชื่อใจสหรัฐ แต่ดอกเบี้ยที่ลงทำให้ดอลลาร์น่าถือน้อยลงเล็กน้อย', 'foreigners still trust the US, but lower rates make the dollar a little less attractive'), tr('ดอกเบี้ยที่ขึ้นหนุนดอลลาร์ แต่ถ้าต่างชาติเลิกซื้อหนี้สหรัฐ ดอลลาร์อ่อนได้', 'higher rates support the dollar, but if foreigners stop buying US debt the dollar can weaken'), true)
    ];
  }

  function tile(k, v, d, cls){
    return '<div class="ta-tile' + (cls ? ' ' + cls : '') + '"><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="d">' + d + '</div></div>';
  }
  const partCls = (p) => (p > 0 ? 'g' : p < 0 ? 'r' : '');

  function renderLatest(a){
    const box = el('taLatest'); if(!box) return;
    if(!a){ box.innerHTML = ''; return; }
    const L = scoreLabel(a.score), avg = a.avg || {}, p = a.parts || {};
    const prev = (D.auctions || []).find((b) => b.years === a.years && b.date < a.date);
    const usual = (v, unit, d) => (isNum(v) ? tr('ปกติ ', 'usual ') + v.toFixed(d) + unit : '');
    let html = '<div class="ta-head"><b>' + esc(tr('รุ่น ', '') + termName(a)) + '</b> · ' + esc(dayLabel(a.date, true)) + (a.offering ? ' · ' + tr('ขาย ', 'sold ') + esc(bn(a.offering)) : '')
      + ' · ' + L.dot + ' <b class="' + L.cls + '">' + esc(L.label) + '</b>' + (isNum(a.score) ? ' <small>(' + tr('คะแนน ', 'score ') + sgn(a.score, 0) + tr(' จาก ±3', ' of ±3') + ')</small>' : '') + '</div>';
    html += '<div class="ta-tiles">'
      + tile(tr('ผลตอบแทนที่ขายได้', 'Yield sold at'), a.yield.toFixed(3) + '%', prev ? tr('ครั้งก่อนของรุ่นนี้ ', 'last time ') + prev.yield.toFixed(3) + '% (' + sgn(a.yield - prev.yield, 3) + ')' : tr('ดอกเบี้ยที่รัฐบาลต้องจ่าย', 'interest the government pays'), '')
      + tile(tr('คนยื่นซื้อ', 'Bids per $1 sold'), a.btc.toFixed(2) + tr(' เท่า', 'x'), [usual(avg.btc, tr(' เท่า', 'x'), 2), tr('ยิ่งมากยิ่งดี', 'more is better')].filter(Boolean).join(' · '), partCls(p.btc))
      + tile(tr('ดีลเลอร์ต้องรับไป', 'Left to dealers'), a.dealerPct.toFixed(1) + '%', [usual(avg.dealerPct, '%', 1), tr('ยิ่งน้อยยิ่งดี', 'less is better')].filter(Boolean).join(' · '), partCls(p.dealer))
      + tile(tr('ต่างชาติและกองทุน', 'Foreign & funds (indirect)'), a.indirectPct.toFixed(1) + '%', [usual(avg.indirectPct, '%', 1), tr('ซื้อตรงในสหรัฐ ', 'US direct ') + a.directPct.toFixed(1) + '%'].filter(Boolean).join(' · '), partCls(p.indirect))
      + '</div>';
    box.innerHTML = html;
    const mk = el('taMarkets');
    if(mk){
      const long = a.years >= 10;
      mk.innerHTML = '<h3>' + esc(tr('ผลประมูลรุ่น ' + a.years + ' ปี รอบนี้ ดีต่อตลาดไหน', 'What this ' + a.years + '-year auction means for markets')) + '</h3>'
        + marketRead(a.score).map((r) => '<div class="ta-mk"><span class="a">' + esc(r.name) + '</span><span class="e ' + r.e + '">' + esc(r.eff) + '</span><span class="w">' + esc(r.why) + '</span></div>').join('')
        + '<div class="ta-mk"><span class="w" style="grid-column:1 / -1">' + esc(long
          ? tr('รุ่น 10 ปีขึ้นไปมีผลกับดอกเบี้ยระยะยาวมาก ผลมักเห็นในวันนั้นถึงไม่กี่วัน แล้วข่าวอื่นจะเข้ามาแทน', 'auctions of 10 years or more move long-term rates the most · the effect shows within a day or a few, then other news takes over')
          : tr('รุ่นสั้น (2–7 ปี) ขยับตามการคาดเดาดอกเบี้ย Fed มากกว่า ผลต่อตลาดจึงมักเบากว่ารุ่น 10 ปีขึ้นไป', 'shorter auctions (2–7 years) follow Fed expectations more, so they usually move markets less than the 10-year and longer')) + '</span></div>';
    }
  }

  function renderTable(){
    const t = el('taTable'); if(!t) return;
    const list = (D.auctions || []).slice(0, 14);
    t.innerHTML = '<thead><tr><th>' + tr('วันประมูล', 'Date') + '</th><th>' + tr('รุ่น', 'Maturity') + '</th><th>' + tr('ผลตอบแทน', 'Yield') + '</th><th>' + tr('ยื่นซื้อ (เท่า)', 'Bid-to-cover') + '</th><th>' + tr('ดีลเลอร์', 'Dealers') + '</th><th>' + tr('ต่างชาติ/กองทุน', 'Indirect') + '</th><th>' + tr('ผล', 'Result') + '</th></tr></thead><tbody>'
      + list.map((a, i) => {
        const L = scoreLabel(a.score), p = a.parts || {};
        return '<tr data-i="' + i + '"' + (i === sel ? ' class="sel"' : '') + ' tabindex="0"><td>' + esc(dayLabel(a.date)) + '</td><td>' + esc(tr(a.years + ' ปี', a.years + 'Y')) + (a.reopening ? ' <small>' + tr('ขายเพิ่ม', 'reopen') + '</small>' : '') + '</td><td>' + a.yield.toFixed(3) + '%</td>'
          + '<td class="' + partCls(p.btc) + '">' + a.btc.toFixed(2) + '</td><td class="' + partCls(p.dealer) + '">' + a.dealerPct.toFixed(1) + '%</td><td class="' + partCls(p.indirect) + '">' + a.indirectPct.toFixed(1) + '%</td><td>' + L.dot + ' ' + esc(L.label) + '</td></tr>';
      }).join('') + '</tbody>';
  }

  function renderNext(){
    const n = el('taNext'); if(!n) return;
    const up = (D.upcoming || []).slice(0, 4);
    n.textContent = up.length ? tr('ประมูลถัดไป: ', 'Next auctions: ') + up.map((u) => tr(u.years + ' ปี ', u.years + 'Y ') + dayLabel(u.date)).join(' · ') : '';
  }

  function render(){
    const v = el('taVerdict'), ov = overallView(D.overall);
    if(v){ v.className = 'cs-verdict' + (ov.cls ? ' ' + ov.cls : ''); v.innerHTML = '<b>' + esc(ov.head) + '</b>' + (ov.why ? ' <small>' + esc(ov.why) + '</small>' : ''); }
    renderLatest((D.auctions || [])[sel]);
    renderTable();
    renderNext();
    const w = el('taWarn'); if(w) w.textContent = D.stale ? tr('แสดงข้อมูลชุดล่าสุดที่ดึงได้ แหล่งข้อมูลยังไม่ตอบ', 'Showing the last data we could get; the source is not answering right now') : '';
  }

  // บรรทัดสั้นสำหรับกระดิ่ง (alerts.js อ่าน data-alert ของ #auctionCard แทนข้อความทั้งการ์ด)
  // ใช้รอบล่าสุดเสมอ ไม่ใช่แถวที่กดเลือกในตาราง
  function alertLine(a){
    if(!a || !isNum(a.yield)) return '';
    const L = scoreLabel(a.score), avg = a.avg || {};
    return [L.dot + ' ' + L.label,
      tr('ผลตอบแทน ', 'yield ') + a.yield.toFixed(3) + '%',
      isNum(a.btc) ? tr('ยื่นซื้อ ', 'bid-to-cover ') + a.btc.toFixed(2) + tr(' เท่า', 'x') + (isNum(avg.btc) ? tr(' (ปกติ ', ' (usual ') + avg.btc.toFixed(2) + ')' : '') : ''
    ].filter(Boolean).join(' · ');
  }

  function pick(e){
    const r = e.target && e.target.closest ? e.target.closest('tr[data-i]') : null; if(!r || !D) return;
    if(e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    if(e.type === 'keydown' && e.preventDefault) e.preventDefault();
    sel = Number(r.getAttribute('data-i')) || 0;
    render();
  }
  const t = el('taTable');
  if(t && t.addEventListener){ t.addEventListener('click', pick); t.addEventListener('keydown', pick); }

  function load(){
    return fetch('/.netlify/functions/treasury-auctions').then((r) => r.json()).then((j) => {
      if(!j || !Array.isArray(j.auctions) || !j.auctions.length) throw new Error((j && j.error) || 'no data');
      const same = D && D.auctions && D.auctions[0] && D.auctions[0].cusip + D.auctions[0].date === j.auctions[0].cusip + j.auctions[0].date;
      D = j; if(!same) sel = 0;
      render();
      const card = el('auctionCard'); if(card && card.dataset) card.dataset.alert = alertLine(D.auctions[0]);
      try{ (window.GI_SIG = window.GI_SIG || {}).auction = { overall: D.overall, latest: D.auctions[0] }; if(window.giAllocUpdate) window.giAllocUpdate('auction'); }catch(e){}
    }).catch(() => {
      const v = el('taVerdict'); if(v){ v.className = 'cs-verdict'; v.textContent = tr('ดึงผลประมูลพันธบัตรไม่ได้ ลองใหม่ภายหลัง', 'Could not load the auction results, try again later'); }
    });
  }

  window.__taTest = { alertLine, scoreLabel, overallView, marketRead, load };
  if(typeof fetch === 'function') load();
  // ผลประมูลใหม่ออกตี 1 เวลาไทย: ถ้าเปิดหน้าทิ้งไว้ ดึงใหม่ทุก 30 นาที
  if(typeof setInterval === 'function' && typeof fetch === 'function') setInterval(load, 30 * 60 * 1000);
})();
