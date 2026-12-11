// FOMC voters card (Macro Map tab): the 12 voters as an arc of dots, coloured by each member's
// latest stance on the next meeting, or by how they actually voted at the last one.
// Data lives in js/fomc-data.js (hand-edited). After a meeting, the votes are also read from the Fed statement
// by /.netlify/functions/fomc-votes and added here, so the card updates without waiting for a hand edit.
(function(){
  const DATA = window.FOMC_DATA;
  if(!DATA) return;
  const tr = window.tr || ((th) => th);
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const loc = () => (window.GI_LOCALE || 'th-TH') + '-u-ca-gregory';
  const fmtDay = (iso, withYear) => { try{ return new Date(iso + 'T12:00:00Z').toLocaleDateString(loc(), withYear ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' }); }catch(e){ return iso; } };
  const fmtMon = (iso) => { try{ return new Date(iso + 'T12:00:00Z').toLocaleDateString(loc(), { month: 'short', timeZone: 'UTC' }); }catch(e){ return iso.slice(5, 7); } };

  // code → lean (-2 … +2), colour, label
  const CODES = {
    cut50: { v: -2, c: giC('#2b8fd6'), th: 'ลด 0.50%', en: 'Cut 0.50%' },
    cut25: { v: -1, c: giC('#4cc9f0'), th: 'ลด 0.25%', en: 'Cut 0.25%' },
    hold: { v: 0, c: giC('#8e9bb5'), th: 'คงดอกเบี้ย', en: 'Hold' },
    holdHawk: { v: 0.25, c: giC('#8e9bb5'), ring: giC('#ff9f5a'), th: 'คงไว้ แต่ค้านถ้อยคำที่ส่อว่าจะลด', en: 'Hold, but objected to wording hinting at cuts' },
    hike25: { v: 1, c: giC('#ff9f5a'), th: 'ขึ้น 0.25%', en: 'Hike 0.25%' },
    hike50: { v: 2, c: giC('#ff6577'), th: 'ขึ้น 0.50%', en: 'Hike 0.50%' }
  };
  const ROLE_ORDER = { chair: 0, ny: 1, gov: 2, bank: 3 };

  // a stance lean → how it is drawn
  function stanceLook(lean){
    if(lean == null) return { c: null, soft: false, th: 'ยังไม่บอก', en: 'Not said' };
    const code = lean >= 1.5 ? 'hike50' : lean > 0 ? 'hike25' : lean <= -1.5 ? 'cut50' : lean < 0 ? 'cut25' : 'hold';
    const soft = Math.abs(lean) > 0 && Math.abs(lean) < 1;
    const k = CODES[code];
    return { c: k.c, soft, th: soft ? (lean > 0 ? 'เอียงไปทางขึ้น' : 'เอียงไปทางลด') : k.th, en: soft ? (lean > 0 ? 'Leaning hike' : 'Leaning cut') : k.en };
  }

  // how one member voted at one meeting; null = not on the committee yet
  function memberVote(meeting, m){
    if(m.from && meeting.date < m.from) return null;
    // the 4 rotating bank presidents change each January: an automatic vote from a later year can't say who voted
    if(meeting.auto && m.role === 'bank' && meeting.date.slice(0, 4) > String(DATA.year)) return null;
    return (meeting.dissents && meeting.dissents[m.id]) || meeting.decision;
  }
  const lastMeeting = () => DATA.MEETINGS[DATA.MEETINGS.length - 1];

  // value used for ordering / the needle in each mode
  function valueOf(m, mode){
    if(mode === 'vote'){ const v = memberVote(lastMeeting(), m); return v ? CODES[v].v : null; }
    return m.stance ? m.stance.lean : null;
  }
  // dove (left) → hawk (right); "not said" sits just right of hold, then role order
  function sortMembers(mode){
    const key = (m) => { const v = valueOf(m, mode); return v == null ? 0.1 : v; };
    return DATA.MEMBERS.slice().sort((a, b) => key(a) - key(b) || ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
  }
  function summary(mode){
    const known = DATA.MEMBERS.map((m) => valueOf(m, mode)).filter((v) => v != null);
    const avg = known.length ? known.reduce((s, v) => s + v, 0) / known.length : 0;
    const count = (f) => DATA.MEMBERS.filter((m) => { const v = valueOf(m, mode); return f(v); }).length;
    return {
      avg, known: known.length,
      hike: count((v) => v != null && v >= 1), leanHike: count((v) => v != null && v > 0 && v < 1),
      hold: count((v) => v === 0), leanCut: count((v) => v != null && v < 0 && v > -1),
      cut: count((v) => v != null && v <= -1), unknown: count((v) => v == null)
    };
  }

  let mode = 'stance';
  try{ if(localStorage.getItem('gi-fv-mode') === 'vote') mode = 'vote'; }catch(e){}
  // right after a meeting every written view predates it → open on the actual vote until views are refreshed
  if(!DATA.MEMBERS.some((m) => m.stance && m.stance.date && m.stance.date >= lastMeeting().date)) mode = 'vote';

  function dotStyle(m){
    if(mode === 'vote'){
      const v = memberVote(lastMeeting(), m); const k = v && CODES[v];
      return k ? { fill: k.c, stroke: k.ring || k.c, dash: false, alpha: 1 } : { fill: 'none', stroke: giC('#5d6a8a'), dash: true, alpha: 1 };
    }
    const s = stanceLook(m.stance && m.stance.lean);
    if(!s.c) return { fill: 'none', stroke: giC('#6b7899'), dash: true, alpha: 1 };
    return { fill: s.c, stroke: s.c, dash: false, alpha: s.soft ? 0.32 : 1 };
  }

  function arcSvg(list, sm){
    const W = 360, H = 216, cx = 180, cy = 190, R = 128;
    const n = list.length;
    const pt = (a, r) => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
    let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tr('กรรมการ FOMC 12 คน เรียงจากฝั่งลดดอกเบี้ยไปฝั่งขึ้น', '12 FOMC voters ordered from cut side to hike side'))}">`;
    // soft track: blue on the left, orange on the right
    s += ('<defs><linearGradient id="fvTrack" x1="0" x2="1"><stop offset="0" stop-color="' + giC('#4cc9f0') + '"/><stop offset=".5" stop-color="' + giC('#2a3654') + '"/><stop offset="1" stop-color="' + giC('#ff9f5a') + '"/></linearGradient></defs>');
    const [x0, y0] = pt(Math.PI, R), [x1, y1] = pt(0, R);
    s += `<path d="M${x0} ${y0} A${R} ${R} 0 0 1 ${x1} ${y1}" fill="none" stroke="url(#fvTrack)" stroke-width="3" opacity=".35"/>`;
    // needle = average of the members with a known view
    if(sm.known){
      const a = Math.PI / 2 - Math.max(-1, Math.min(1, sm.avg / 2)) * (Math.PI / 2);
      const [nx, ny] = pt(a, R - 44);
      s += `<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="${giC('#eef3ff')}" stroke-width="3" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="6" fill="${giC('#eef3ff')}"/>`;
    }
    list.forEach((m, i) => {
      const a = Math.PI - (i + 0.5) * (Math.PI / n);
      const [x, y] = pt(a, R);
      const st = dotStyle(m), r = m.role === 'chair' ? 15 : 12;
      const glow = st.fill !== 'none' && st.alpha === 1 ? ` filter="drop-shadow(0 0 6px ${st.fill}88)"` : '';
      s += `<g class="fv-dot" data-fv="${m.id}"><title>${esc(m.name)} · ${esc(tr(m.th, m.en))}</title>`;
      if(m.role === 'chair') s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r + 5}" fill="none" stroke="${giC('#d4b26a')}" stroke-width="1.5"/>`;
      s += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${st.fill}" fill-opacity="${st.alpha}" stroke="${st.stroke}" stroke-width="${st.dash ? 1.6 : 2}"${st.dash ? ' stroke-dasharray="3 3"' : ''}${glow}/>`;
      const mid = Math.abs(Math.cos(a)) < 0.45;   // stagger the crowded top labels so they don't touch
      const [lx, ly] = pt(a, R + (m.role === 'chair' ? 30 : 26) + (mid && i % 2 ? 16 : 0));
      const anchor = Math.cos(a) > 0.35 ? 'start' : Math.cos(a) < -0.35 ? 'end' : 'middle';
      s += `<text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="${anchor}" class="fv-lbl">${esc(m.name.split(' ').pop())}</text></g>`;
    });
    s += `<text x="${cx - R}" y="${cy + 22}" text-anchor="middle" class="fv-side cool">${esc(tr('← ลดดอกเบี้ย', '← cut'))}</text>`;
    s += `<text x="${cx + R}" y="${cy + 22}" text-anchor="middle" class="fv-side hot">${esc(tr('ขึ้นดอกเบี้ย →', 'hike →'))}</text>`;
    return s + '</svg>';
  }

  function headline(sm){
    if(mode === 'vote'){
      const lm = lastMeeting(), k = CODES[lm.decision];
      const against = Object.keys(lm.dissents || {}).length;
      return { big: tr(k.th, k.en), sub: tr('ผลโหวต ' + fmtDay(lm.date) + ': ' + (12 - against) + ' ต่อ ' + against, 'Vote on ' + fmtDay(lm.date) + ': ' + (12 - against) + '–' + against), tone: k.v > 0 ? 'hot' : k.v < 0 ? 'cool' : '' };
    }
    const dir = sm.avg >= 0.5 ? ['เอียงไปทางขึ้นดอกเบี้ย', 'Leaning toward a hike', 'hot'] : sm.avg <= -0.5 ? ['เอียงไปทางลดดอกเบี้ย', 'Leaning toward a cut', 'cool'] : ['ส่วนใหญ่อยากคงไว้', 'Mostly for a hold', ''];
    // views written before the latest meeting describe THAT meeting, not the next one
    const fresh = DATA.MEMBERS.some((m) => m.stance && m.stance.date && m.stance.date >= lastMeeting().date);
    const sub = fresh ? tr('ก่อนประชุม ' + fmtDay(DATA.nextMeeting), 'Ahead of ' + fmtDay(DATA.nextMeeting))
      : tr('คำพูดก่อนประชุม ' + fmtDay(lastMeeting().date) + ' (ยังไม่มีคำพูดใหม่) · ไม่ใช่ dot plot', 'Remarks before the ' + fmtDay(lastMeeting().date) + ' meeting (none newer yet) · not the dot plot');
    return { big: tr(dir[0], dir[1]), sub, tone: dir[2] };
  }

  function countsHtml(sm){
    const items = mode === 'vote'
      ? [[sm.hike, giC('#ff9f5a'), 'อยากขึ้น', 'wanted a hike'], [sm.hold + sm.leanHike, giC('#8e9bb5'), 'คงดอกเบี้ย', 'hold'], [sm.cut, giC('#4cc9f0'), 'อยากลด', 'wanted a cut']]
      : [[sm.hike, giC('#ff9f5a'), 'อยากขึ้น', 'want a hike'], [sm.leanHike, 'soft', 'เอียงไปทางขึ้น', 'leaning hike'], [sm.hold, giC('#8e9bb5'), 'คงไว้', 'hold'], [sm.leanCut + sm.cut, giC('#4cc9f0'), 'ลด / เอียงลด', 'cut / leaning cut'], [sm.unknown, 'none', 'ยังไม่บอก', 'not said']];
    return items.filter((x) => x[0] > 0).map(([n, c, th, en]) => `<span class="fv-cnt"><i style="${c === 'none' ? ('border:1.5px dashed ' + giC('#6b7899') + '') : c === 'soft' ? ('background:' + giC('#ff9f5a55') + ';border:1.5px solid ' + giC('#ff9f5a') + '') : 'background:' + c}"></i><b>${n}</b> ${esc(tr(th, en))}</span>`).join('');
  }

  function historyHtml(m){
    return DATA.MEETINGS.map((mt) => {
      const v = memberVote(mt, m);
      if(!v) return `<i class="fv-h na" title="${esc(fmtDay(mt.date) + ': ' + tr('ยังไม่ได้อยู่ในคณะกรรมการ', 'not on the committee yet'))}"></i>`;
      const k = CODES[v], dis = !!(mt.dissents && mt.dissents[m.id]);
      return `<i class="fv-h${dis ? ' dis' : ''}" style="background:${k.c}${k.ring ? ';box-shadow:inset 0 0 0 2px ' + k.ring : ''}" title="${esc(fmtDay(mt.date) + ': ' + tr(k.th, k.en) + (dis ? tr(' (โหวตค้าน)', ' (dissent)') : ''))}"></i>`;
    }).join('');
  }

  // latest published speech (auto, /.netlify/functions/fed-speeches); shown only when newer than the
  // hand-written stance, so the row never looks stale while the lean itself stays our own read
  let SPEECHES = {};
  function latestSpeech(m){
    const sp = SPEECHES[m.name.split(' ').pop().toLowerCase()];
    if(!sp || !/^\d{4}-\d{2}-\d{2}$/.test(sp.date || '') || !/^https:\/\//.test(sp.url || '')) return null;
    if(m.stance && m.stance.date && sp.date <= m.stance.date) return null;
    return sp;
  }
  function speechHtml(m){
    const sp = latestSpeech(m); if(!sp) return '';
    return `<span class="fv-speech">🎤 ${esc(tr('พูดล่าสุด ', 'Latest speech '))}${esc(fmtDay(sp.date))}: ${esc(sp.title)} <a href="${esc(sp.url)}" target="_blank" rel="noopener">${esc(tr('อ่าน ↗', 'read ↗'))}</a></span>`;
  }
  async function loadSpeeches(){
    try{
      const r = await fetch('/.netlify/functions/fed-speeches');
      if(!r.ok) return;
      const j = await r.json();
      if(j && j.latest && typeof j.latest === 'object'){ SPEECHES = j.latest; render(); }
    }catch(e){ /* the hand-written notes still show */ }
  }

  function rowHtml(m){
    let tagC, tagTxt, note = '', link = null;
    if(mode === 'vote'){
      const lm = lastMeeting(), v = memberVote(lm, m), k = v && CODES[v];
      const dis = !!(lm.dissents && lm.dissents[m.id]);
      tagC = k ? k.c : null; tagTxt = k ? tr(k.th, k.en) : '—';
      note = dis ? tr('โหวตค้านเสียงส่วนใหญ่', 'Dissented') : tr('โหวตตามเสียงส่วนใหญ่', 'Voted with the majority');
      link = DATA.statementUrl(lm.date);
    }else{
      const s = stanceLook(m.stance && m.stance.lean);
      tagC = s.c; tagTxt = tr(s.th, s.en);
      if(m.stance){ note = tr(m.stance.th, m.stance.en) + (m.stance.date ? ' · ' + fmtDay(m.stance.date) : ''); link = m.stance.url; }
    }
    const st = dotStyle(m);
    const tagStyle = tagC ? `color:${tagC};border-color:${tagC}66;background:${tagC}1a` : ('color:' + giC('#8e9bb5') + ';border-color:' + giC('#3a4a74') + ';border-style:dashed');
    return `<div class="fv-row" data-fv="${m.id}">`
      + `<span class="fv-sw${m.role === 'chair' ? ' chair' : ''}" style="${st.fill === 'none' ? ('border:1.5px dashed ' + giC('#6b7899') + '') : `background:${st.alpha === 1 ? st.fill : st.fill + '55'};border:2px solid ${st.stroke}`}"></span>`
      + `<div class="fv-who"><b>${esc(m.name)}</b><span class="fv-role">${esc(tr(m.th, m.en))}</span>`
      + `<span class="fv-note">${esc(note)}${link ? ` <a href="${esc(link)}" target="_blank" rel="noopener">${esc(tr('ที่มา ↗', 'source ↗'))}</a>` : ''}</span>${mode === 'stance' ? speechHtml(m) : ''}</div>`
      + `<span class="fv-tag" style="${tagStyle}">${esc(tagTxt)}</span>`
      + `<span class="fv-hist">${historyHtml(m)}</span></div>`;
  }

  // Fed dot plot under the arc: one column per year, one dot per participant at their rate
  function dotPlotHtml(){
    const P = DATA.DOTPLOT; if(!P || !P.cols || !P.cols.length) return '';
    const levels = []; P.cols.forEach((c) => Object.keys(c.dots).forEach((k) => levels.push(+k))); levels.push(P.current);
    const lo = Math.min.apply(null, levels) - 0.125, hi = Math.max.apply(null, levels) + 0.125;
    const W = 360, L = 34, R = 6, T = 8, B = 22, H = T + B + (hi - lo) / 0.125 * 11;
    const colW = (W - L - R) / P.cols.length, y = (v) => T + (hi - v) / (hi - lo) * (H - T - B), r = 2.4, gap = 5.6;
    let s = `<svg viewBox="0 0 ${W} ${H.toFixed(0)}" role="img" aria-label="${esc(tr('Dot plot ของ Fed', 'Fed dot plot'))}">`;
    for(let v = Math.ceil(lo * 2) / 2; v <= hi; v += 0.5){ s += `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#8e9bb5" stroke-opacity=".3"/><text x="${L - 5}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" class="fv-dp-ax">${v.toFixed(1)}%</text>`; }
    s += `<line x1="${L}" x2="${W - R}" y1="${y(P.current).toFixed(1)}" y2="${y(P.current).toFixed(1)}" stroke="#8e9bb5" stroke-dasharray="3 3"/>`;
    P.cols.forEach((c, i) => {
      const cx = L + colW * (i + 0.5);
      if(typeof c.median === 'number') s += `<line x1="${(cx - colW * 0.45).toFixed(1)}" x2="${(cx + colW * 0.45).toFixed(1)}" y1="${y(c.median).toFixed(1)}" y2="${y(c.median).toFixed(1)}" stroke="#d4b26a" stroke-width="2"/>`;
      const perRow = Math.max(1, Math.floor((colW - 8) / gap) + 1);
      Object.keys(c.dots).forEach((k) => {
        const v = +k, n = c.dots[k], col = v > P.current + 1e-9 ? '#ff9f5a' : v < P.current - 1e-9 ? '#4cc9f0' : '#8e9bb5';
        const rows = Math.ceil(n / perRow);   // crowded levels wrap into two rows inside the 0.125 band
        for(let j = 0; j < n; j++){
          const row = Math.floor(j / perRow), inRow = Math.min(perRow, n - row * perRow), idx = j - row * perRow;
          const dy = rows > 1 ? (row - (rows - 1) / 2) * 5.4 : 0;
          s += `<circle cx="${(cx + (idx - (inRow - 1) / 2) * gap).toFixed(1)}" cy="${(y(v) + dy).toFixed(1)}" r="${r}" fill="${col}"/>`;
        }
      });
      s += `<text x="${cx.toFixed(1)}" y="${(H - 6).toFixed(1)}" text-anchor="middle" class="fv-dp-ax">${esc(tr(c.th, c.en))}</text>`;
    });
    s += '</svg>';
    const n = Object.values(P.cols[0].dots).reduce((a, b) => a + b, 0);
    return `<div class="fv-dp"><div class="fv-dp-h">${esc(tr('Dot plot: กรรมการคาดดอกเบี้ยสิ้นปีไว้ที่เท่าไหร่', 'Dot plot: where members see rates at year-end'))}</div>`
      + s + `<div class="fv-dp-k"><span><i style="background:#ff9f5a"></i>${esc(tr('สูงกว่าตอนนี้', 'above today'))}</span><span><i style="background:#8e9bb5"></i>${esc(tr('เท่าตอนนี้', 'same'))}</span><span><i style="background:#4cc9f0"></i>${esc(tr('ต่ำกว่าตอนนี้', 'below today'))}</span><span><b class="fv-dp-med"></b>${esc(tr('ค่ากลาง', 'median'))}</span><span><b class="fv-dp-now"></b>${esc(tr('ดอกเบี้ยตอนนี้', 'rate today') + (lastMeeting().range ? ' ' + lastMeeting().range : ''))}</span></div>`
      + `<div class="fv-dp-n">${esc(tr('1 จุด = 1 คน · ' + n + ' คน รวมคนที่ไม่มีสิทธิ์โหวต · Fed ไม่บอกว่าจุดไหนเป็นของใคร · ประชุม ' + fmtDay(P.date, true), '1 dot = 1 member · ' + n + ' members incl. non-voters · dots carry no names · ' + fmtDay(P.date, true)))} <a href="${esc(P.url)}" target="_blank" rel="noopener">${esc(tr('ที่มา ↗', 'source ↗'))}</a></div></div>`;
  }

  function render(){
    const arc = $('fvArc'), listEl = $('fvList');
    if(!arc || !listEl) return;
    const list = sortMembers(mode), sm = summary(mode), hl = headline(sm);
    arc.innerHTML = arcSvg(list, sm)
      + `<div class="fv-center"><div class="fv-big ${hl.tone}">${esc(hl.big)}</div><div class="fv-sub">${esc(hl.sub)}</div></div>`
      + `<div class="fv-counts">${countsHtml(sm)}</div>`
      + (lastMeeting().range ? `<div class="fv-rate">${esc(tr('ดอกเบี้ย Fed ตอนนี้', 'Fed rate now'))} <b>${esc(lastMeeting().range)}</b> · ${esc(tr('ตั้งแต่ ', 'since '))}${esc(fmtDay(lastMeeting().date, true))}</div>` : '') + dotPlotHtml();
    const head = `<div class="fv-row fv-hrow"><span></span><span class="fv-hlbl">${esc(tr('กรรมการ (เรียงตามทิศทาง)', 'Member (ordered by direction)'))}</span><span class="fv-hlbl">${esc(mode === 'vote' ? tr('โหวต ' + fmtDay(lastMeeting().date), 'Voted ' + fmtDay(lastMeeting().date)) : tr('ท่าทีล่าสุด', 'Latest view'))}</span>`
      + `<span class="fv-hist fv-hlbl">${DATA.MEETINGS.map((mt) => `<i title="${esc(fmtDay(mt.date, true) + ' · ' + mt.range)}">${esc(fmtMon(mt.date))}</i>`).join('')}</span></div>`;
    listEl.innerHTML = head + list.slice().reverse().map(rowHtml).join('');
    document.querySelectorAll('#fvModes button').forEach((b) => {
      const on = b.getAttribute('data-mode') === mode;
      b.className = on ? 'on' : ''; b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const foot = $('fvFoot');
    if(foot){
      const mn = DATA.minutes;
      foot.innerHTML = (mn ? `<div>📝 ${esc(tr(mn.th, mn.en))} <a href="${esc(mn.url)}" target="_blank" rel="noopener">${esc(tr('ที่มา ↗', 'source ↗'))}</a></div>` : '')
        + `<div class="muted">${esc(mode === 'stance'
          ? tr('ท่าทีล่าสุด = เราสรุปจากคำพูดหรือโหวตล่าสุดของแต่ละคน ไม่ใช่ผลโหวตจริง · จุดสีอ่อน = แค่เอียง ยังไม่พูดชัด · จุดเส้นประ = ยังไม่บอก', 'Latest view = our read of each member\'s latest remarks or vote, not an actual vote · faded dot = leaning only · dashed dot = has not said')
          : tr('ผลโหวตจริงจากแถลงการณ์ Fed', 'Actual votes from the Fed statement'))}`
        + ` · ${esc(tr('ช่องสี่เหลี่ยมเล็ก = ผลโหวตแต่ละครั้งปีนี้ ' + fmtMon(DATA.MEETINGS[0].date) + '→' + fmtMon(lastMeeting().date) + ' (ขอบขาว = โหวตค้าน)', 'Small squares = each vote this year, ' + fmtMon(DATA.MEETINGS[0].date) + '→' + fmtMon(lastMeeting().date) + ' (white edge = dissent)'))}`
        + ` · ${esc(tr('ข้อมูล ณ ', 'As of '))}${esc(fmtDay(DATA.asOf, true))}</div>`;
    }
  }

  function setMode(m){
    mode = m === 'vote' ? 'vote' : 'stance';
    try{ localStorage.setItem('gi-fv-mode', mode); }catch(e){}
    render();
  }
  function hilite(id, on){
    document.querySelectorAll('#fomcCard [data-fv="' + id + '"]').forEach((el) => { if(el.classList) el.classList[on ? 'add' : 'remove']('hl'); });
  }
  const card = $('fomcCard');
  if(card && card.addEventListener){
    card.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest ? ev.target.closest('#fvModes button') : null;
      if(b) setMode(b.getAttribute('data-mode'));
    });
    card.addEventListener('mouseover', (ev) => { const r = ev.target && ev.target.closest ? ev.target.closest('[data-fv]') : null; if(r) hilite(r.getAttribute('data-fv'), true); });
    card.addEventListener('mouseout', (ev) => { const r = ev.target && ev.target.closest ? ev.target.closest('[data-fv]') : null; if(r) hilite(r.getAttribute('data-fv'), false); });
  }

  render();

  // หลังวันประชุม: อ่านผลโหวตจากแถลงการณ์ของ Fed เอง (แถลงการณ์ออก 14:00 น. นิวยอร์ก)
  const LAST_TO_ID = {};
  DATA.MEMBERS.forEach((m) => { LAST_TO_ID[m.name.split(' ').pop().toLowerCase()] = m.id; });
  function mergeAuto(j){
    let added = 0;
    ((j && j.meetings) || []).forEach((mt) => {
      if(!mt || !CODES[mt.decision] || !/^\d{4}-\d{2}-\d{2}$/.test(mt.date || '') || DATA.MEETINGS.some((x) => x.date === mt.date)) return;
      const dissents = {};
      Object.keys(mt.dissents || {}).forEach((last) => { const id = LAST_TO_ID[last]; if(id && CODES[mt.dissents[last]]) dissents[id] = mt.dissents[last]; });
      DATA.MEETINGS.push({ date: mt.date, decision: mt.decision, range: mt.range || '', dissents, auto: true });
      added++;
    });
    DATA.MEETINGS.sort((a, b) => a.date.localeCompare(b.date));
    if(j && /^\d{4}-\d{2}-\d{2}$/.test(j.next || '') && j.next > DATA.nextMeeting) DATA.nextMeeting = j.next;
    if(added && DATA.asOf < lastMeeting().date) DATA.asOf = lastMeeting().date;
    return added;
  }
  async function loadAutoVotes(){
    if(!(Date.parse(DATA.nextMeeting + 'T20:00:00Z') <= Date.now())) return;   // ยังไม่ถึงเวลาแถลงการณ์รอบถัดไป
    try{
      const r = await fetch('/.netlify/functions/fomc-votes?after=' + encodeURIComponent(lastMeeting().date));
      if(!r.ok) return;
      // ท่าทีที่เราบันทึกไว้เป็นของก่อนประชุมนั้น → เปิดหน้าผลโหวตจริงแทน (ไม่จำเป็นค่าที่ผู้ใช้เลือกไว้)
      if(mergeAuto(await r.json())){ mode = 'vote'; render(); }
    }catch(e){ /* the hand-edited data still shows */ }
  }
  loadAutoVotes();
  loadSpeeches();
  window.FV = { CODES, dotPlotHtml, mergeAuto, latestSpeech, setSpeeches: (o) => { SPEECHES = o || {}; render(); }, memberVote, sortMembers, summary, stanceLook, setMode, render, get mode(){ return mode; } };
})();
