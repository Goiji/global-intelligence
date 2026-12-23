// 🔔 สิ่งที่เปลี่ยนไป (Signal changes) — กระดิ่งบนแถบเมนู บอกว่าตัวชี้วัดไหนเปลี่ยนสถานะตั้งแต่ครั้งก่อนที่เปิดเว็บ
// ใช้ผลของตารางน้ำหนักสินทรัพย์ (js/allocation.js → window.giAlertsSeen(res)) จึงครอบคลุมทุกตัวชี้วัดใน RULES เอง
// ไม่มีเซิร์ฟเวอร์ส่งแจ้งเตือน: เทียบกับสถานะที่จำไว้ในเบราว์เซอร์นี้ (localStorage) ทุกครั้งที่เปิด
// และถ้าเปิดแจ้งเตือนไว้ ระหว่างที่หน้าเว็บยังเปิดอยู่ (แม้อยู่แท็บอื่น) จะเด้งแจ้งเตือนของเบราว์เซอร์เมื่อมีอะไรเปลี่ยน
(function(){
  const tr = window.tr || ((th) => th);
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const KEY = 'gi-alerts-v1';
  const SETTLE_MS = 45000;            // เทียบครั้งแรกหลังข้อมูลเริ่มเข้า 45 วินาที (ให้โหลดครบก่อน)
  const EVERY_MS = 5 * 60000;         // จากนั้นเทียบซ้ำไม่บ่อยกว่าทุก 5 นาที (ราคาสดทำให้ตารางคำนวณใหม่ทุกไม่กี่วินาที)
  const KEEP_MS = 7 * 86400000;       // เก็บรายการที่เปลี่ยนไว้ 7 วัน
  const MAX_LOG = 30;
  const MIN_COVER = 1;                // เทียบภาพรวมของสินทรัพย์เมื่อโหลดตัวชี้วัดครบทุกตัวเท่านั้น (ขาดบางตัวภาพรวมจะเปลี่ยนเองโดยไม่มีอะไรเกิดขึ้นจริง)

  function load(){ try{ const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && typeof v === 'object' ? v : null; }catch(e){ return null; } }
  function save(st){ try{ localStorage.setItem(KEY, JSON.stringify(st)); }catch(e){} }
  const sig = (votes) => Object.keys(votes || {}).filter((k) => votes[k]).sort().map((k) => k + (votes[k] > 0 ? '+' : '-')).join(',');

  // ผลตารางตอนนี้ + สถานะที่จำไว้ → { changes, snap, tilt }
  // changes: { key, go, name, col: 'now'|'next'|'tilt', from, to, dir }
  function diff(res, prev){
    const snap = Object.assign({}, (prev && prev.snap) || {});
    const tilt = Object.assign({}, (prev && prev.tilt) || {});
    const changes = [];
    (res.readings || []).forEach((r) => {
      const cur = { now: sig(r.now), next: sig(r.next), nowWhy: r.nowWhy, nextWhy: r.nextWhy, txt: r.txt };
      const old = snap[r.key];
      if(old){
        ['now', 'next'].forEach((col) => {
          if(old[col] !== cur[col]){
            const ups = Object.values(r[col] || {}).filter((d) => d > 0).length, downs = Object.values(r[col] || {}).filter((d) => d < 0).length;
            changes.push({ key: r.key, go: r.go, name: r.name, col, from: old[col + 'Why'] || '', to: cur[col + 'Why'] || '', txt: r.txt, dir: ups > downs ? 1 : downs > ups ? -1 : 0,
              date: r.date || null, rel: r.rel || null, pub: r.pub || null, pubKind: r.pubKind || null });
          }
        });
      }
      snap[r.key] = cur;
    });
    if(res.total && res.used / res.total >= MIN_COVER){
      const L = (window.__allocTest && window.__allocTest.TILT_LABEL) || {};
      (res.rows || []).forEach((row) => {
        const k = row.asset.k, t = row.now.tilt;
        if(t === 'na') return;
        if(tilt[k] && tilt[k] !== t){
          const rank = { uw2: -2, uw1: -1, mix: 0, flat: 0, ow1: 1, ow2: 2 };
          changes.push({ key: 'tilt:' + k, go: 'allocCard', name: row.asset.name, col: 'tilt', from: L[tilt[k]] || tilt[k], to: L[t] || t, dir: Math.sign((rank[t] || 0) - (rank[tilt[k]] || 0)) });
        }
        tilt[k] = t;
      });
    }
    return { changes, snap, tilt };
  }

  function ago(t){
    const m = Math.max(1, Math.round((Date.now() - t) / 60000));
    if(m < 60) return tr(m + ' นาทีที่แล้ว', m + ' min ago');
    const h = Math.round(m / 60);
    if(h < 24) return tr(h + ' ชม.ที่แล้ว', h + ' h ago');
    return tr(Math.round(h / 24) + ' วันที่แล้ว', Math.round(h / 24) + ' d ago');
  }
  // เวลาจริงตามเครื่องผู้ใช้: "วันนี้ 21:30" · "เมื่อวาน 21:30" · "15 ธ.ค. 21:30"
  const MON_TH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const MON_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayKey = (d) => d.getFullYear() * 400 + d.getMonth() * 32 + d.getDate();
  function dayName(d){
    const today = new Date(), yest = new Date(Date.now() - 86400000);
    if(dayKey(d) === dayKey(today)) return tr('วันนี้', 'today');
    if(dayKey(d) === dayKey(yest)) return tr('เมื่อวาน', 'yesterday');
    return d.getDate() + ' ' + tr(MON_TH[d.getMonth()], MON_EN[d.getMonth()]);
  }
  function clock(t){
    const d = new Date(t);
    return dayName(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  // วันที่ของข้อมูล 'YYYY-MM-DD' → "12 ธ.ค." (ไม่แปลงเขตเวลา เพราะเป็นวันของข้อมูล ไม่ใช่เวลา)
  function dataDay(s){
    const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s || '');
    return m ? (+m[3]) + ' ' + tr(MON_TH[+m[2] - 1], MON_EN[+m[2] - 1]) : '';
  }
  // บรรทัดเวลาในกระดิ่ง = เวลาที่ตัวเลขออกจริงจากแหล่งข้อมูล (ไม่ใช่ตอนที่เว็บเพิ่งตรวจเจอ) แสดงเป็นเวลาเครื่องผู้ใช้
  //   at  = เวลาประกาศจากปฏิทินเศรษฐกิจ
  //   pub = เวลาที่แหล่งข้อมูลปล่อยตัวเลข: 'live' เวลาของราคาสด · 'rel' ประกาศตามตาราง · 'close' ราคาปิดของวันนั้น
  //   ไม่รู้เวลาออก (เช่นข้อมูล BTC ที่คำนวณสด): "x นาทีที่แล้ว" นับจากตอนที่เว็บเจอ
  function whenText(c){
    const parts = [];
    if(Number.isFinite(c.at)) parts.push(tr('ประกาศ ', 'released ') + clock(c.at));
    else if(Number.isFinite(c.pub)) parts.push((c.pubKind === 'live' ? tr('ราคา ณ ', 'quote at ') : c.pubKind === 'close' ? tr('ราคาปิด ', 'close ') : tr('ประกาศ ', 'released ')) + clock(c.pub));
    else if(c.rel) parts.push(tr('ประกาศวันที่ ', 'released ') + dataDay(c.rel));
    else parts.push(ago(c.t));   // ไม่รู้เวลาออกจากแหล่งข้อมูล: บอกแบบเดิม "x นาทีที่แล้ว" (Doy เลือก)
    if(c.date && c.col !== 'cal' && c.pubKind !== 'live') parts.push(tr('ข้อมูลวันที่ ', 'data for ') + dataDay(c.date));
    return parts.join(' · ');
  }
  // รายการเก่าที่ยังไม่มีเวลาออก: ถ้าตัวชี้วัดนั้นยังอยู่ในสถานะเดิมที่เปลี่ยนไป ใช้เวลาออกของข้อมูลชุดปัจจุบัน
  let curReadings = {};
  function withPub(c){
    if(Number.isFinite(c.at) || Number.isFinite(c.pub) || c.date) return c;
    const r = curReadings[c.key];
    if(!r || (c.col !== 'now' && c.col !== 'next') || (r[c.col + 'Why'] || '') !== (c.to || '')) return c;
    return Object.assign({}, c, { date: r.date || null, rel: r.rel || null, pub: r.pub || null, pubKind: r.pubKind || null });
  }
  // หาเวลาประกาศจริงจากปฏิทินที่จำไว้ (cal2): รายการที่ชี้ไปการ์ดเดียวกันและประกาศระหว่างครั้งก่อนที่เช็กถึงตอนนี้
  function releaseAt(cal, go, from, to){
    let at = null;
    Object.keys(cal || {}).forEach((id) => {
      const r = cal[id];
      if(r && r.go === go && Number.isFinite(r.at) && r.at > (from || 0) && r.at <= to && (at == null || r.at > at)) at = r.at;
    });
    return at;
  }
  const COL = { now: tr('ระดับ', 'level'), next: tr('ทิศทาง 1 เดือน', '1-month direction'), tilt: tr('ภาพรวมในตารางน้ำหนัก', 'overall tilt'), cal: tr('ตัวเลขออกแล้ว', 'just released'), co: tr('BTC ที่บริษัทถือ', 'company BTC holdings') };

  const CAL_MAX = 200;   // ข้อความยาวกว่านี้ = ข้อความทั้งการ์ด ไม่ใช่ตัวเลข
  let markSince = null; // ตอนเปิดกล่อง: เวลาที่เคยดูครั้งก่อน เพื่อยังติดป้าย "ใหม่" ให้เห็นในรอบที่เปิดนี้
  function render(st){
    const card = el('alertsCard'), list = el('alertsList');
    if(!card || !list) return;
    // รายการปฏิทินแบบเก่าที่เก็บข้อความทั้งการ์ดไว้ (ก่อนแก้): แสดงบรรทัดสั้นของการ์ดแทน
    const log = ((st && st.log) || []).filter((c) => Date.now() - c.t < KEEP_MS)
      .map((c) => (c.col === 'cal' && String(c.to || '').length > CAL_MAX ? Object.assign({}, c, { to: cardText(c.go) || tr('ดูผลที่การ์ด', 'see the card') }) : c));
    badge(log);
    // รายการที่ใหม่กว่าครั้งก่อนที่เปิดดู (ตัวเดียวกับที่นับบนตัวเลขแดง) ติดป้าย "ใหม่" + แถบสี และมีเส้นแบ่งก่อนรายการที่เคยเห็นแล้ว
    const since = markSince == null ? seenAt() : markSince;
    const nNew = log.filter((c) => c.t > since).length;
    const head = nNew ? '<li class="ac-div ac-div-new">' + esc(tr('ใหม่ ' + nNew + ' รายการ ตั้งแต่เปิดดูครั้งก่อน', nNew + ' new since you last looked')) + '</li>' : '';
    const firstOld = log.findIndex((c) => c.t <= since);
    const item = (c, i) => (nNew && i === firstOld && i > 0 ? '<li class="ac-div">' + esc(tr('ที่เคยเห็นแล้ว', 'Seen before')) + '</li>' : '')
      + '<li class="' + (c.dir > 0 ? 'g' : c.dir < 0 ? 'r' : 'z') + (c.t > since ? ' new' : '') + '" data-go="' + esc(c.go) + '" tabindex="0" role="link">'
      + '<span class="ac-mk">' + (c.col === 'cal' ? '📅' : c.dir > 0 ? '▲' : c.dir < 0 ? '▼' : '•') + '</span><span class="ac-body">'
      + (c.t > since ? '<span class="ac-new">' + esc(tr('ใหม่', 'NEW')) + '</span>' : '')
      + '<button type="button" class="ac-go" data-go="' + esc(c.go) + '">' + esc(c.name) + '</button> <small>' + esc(COL[c.col] || '') + (c.txt ? ' · ' + esc(c.txt) : '') + '</small>'
      + '<span class="ac-ft">' + (c.from ? '<s>' + esc(c.from) + '</s> → ' : '') + '<b>' + esc(c.to || tr('ไม่ชี้ทาง', 'no signal')) + '</b></span></span>'
      + '<span class="ac-t">' + esc(whenText(withPub(c))) + '</span></li>';
    list.innerHTML = log.length ? head + log.map(item).join('')
      : '<li class="z ac-none">' + esc(!(st && st.at)
          ? tr('กำลังจำสถานะของตัวชี้วัดทุกตัวบนเครื่องนี้ (ราว 1 นาทีหลังเปิดหน้า) · ครั้งหน้าที่เปิดเว็บ ถ้ามีตัวไหนเปลี่ยนจะขึ้นที่นี่', 'Remembering every indicator\'s state on this device (about a minute after the page opens) · next time you open the site, anything that changed shows up here')
          : tr('ยังไม่มีตัวชี้วัดไหนเปลี่ยนสถานะใน 7 วันที่ผ่านมา', 'No indicator has changed state in the last 7 days')) + '</li>';
    renderNews();
    const sinceEl = el('alertsSince');
    if(sinceEl) sinceEl.textContent = st && st.firstAt ? tr('เริ่มจำบนเครื่องนี้ ', 'Watching on this device since ') + new Date(st.firstAt).toLocaleDateString(window.GI_LOCALE || 'th-TH', { day: 'numeric', month: 'short' }) : '';
    const btn = el('alertsNotify');
    if(btn){
      const ok = typeof Notification !== 'undefined';
      btn.hidden = !ok;
      btn.textContent = notifyOn() ? tr('🔕 ปิดแจ้งเตือนบนเครื่องนี้', '🔕 Turn off notifications here') : tr('🔔 เปิดแจ้งเตือนบนเครื่องนี้', '🔔 Notify me on this device');
    }
  }

  // 🆕 อัปเดตเว็บ (js/site-news.js) · แสดง 6 รายการล่าสุดในรอบ 30 วัน · ที่ปล่อยหลังกดดูกระดิ่งครั้งล่าสุดนับเป็น "ใหม่"
  // คนที่ไม่เคยกดกระดิ่งเลย นับใหม่เฉพาะรอบ 7 วัน (ไม่ให้ตัวเลขพุ่งตอนเข้าเว็บครั้งแรก)
  const NEWS_DAYS = 30, NEWS_MAX = 6, NEWS_FRESH_MS = 7 * 86400000;
  function news(){
    const now = Date.now();
    return (window.GI_NEWS || []).map((n) => Object.assign({ t: Date.parse(n.at) }, n))
      .filter((n) => isFinite(n.t) && n.t <= now + 3600000 && now - n.t < NEWS_DAYS * 86400000)
      .sort((a, b) => b.t - a.t).slice(0, NEWS_MAX);
  }
  function newsIsNew(n, since){ const s = since == null ? seenAt() : since; return s ? n.t > s : Date.now() - n.t < NEWS_FRESH_MS; }
  function renderNews(){
    const box = el('alertsNews'), ul = el('alertsNewsList');
    if(!box || !ul) return;
    const list = news();
    box.hidden = !list.length;
    ul.innerHTML = list.map((n) => '<li class="n' + (newsIsNew(n, markSince) ? ' new' : '') + '"' + (n.go ? ' data-go="' + esc(n.go) + '" tabindex="0" role="link"' : '') + '>'
      + '<span class="ac-mk">•</span><span class="ac-body"><span class="ac-ft">' + esc(tr(n.th, n.en || n.th)) + '</span></span>'
      + '<span class="ac-t">' + esc(ago(n.t)) + '</span></li>').join('');
  }

  // ตัวเลขบนกระดิ่ง = รายการที่ยังไม่ได้กดดู (ใหม่กว่าครั้งล่าสุดที่เปิดรายการ)
  function seenAt(){ try{ return Number(localStorage.getItem(KEY + ':seen')) || 0; }catch(e){ return 0; } }
  function badge(log){
    const b = el('alertsBadge'), bell = el('alertsBell');
    if(!b) return;
    const n = (log || []).filter((c) => c.t > seenAt()).length + news().filter((n) => newsIsNew(n)).length;
    b.hidden = !n;
    b.textContent = n > 9 ? '9+' : String(n);
    if(bell) bell.setAttribute('aria-label', tr('สิ่งที่เปลี่ยนไป', 'What changed') + (n ? ' · ' + tr('ใหม่ ' + n + ' รายการ', n + ' new') : ''));
  }
  function setOpen(open){
    const card = el('alertsCard'), bell = el('alertsBell');
    if(!card) return;
    card.hidden = !open;
    if(bell) bell.setAttribute('aria-expanded', open ? 'true' : 'false');
    if(open){
      markSince = seenAt();
      // รายการอัปเดตเว็บที่ตั้งเวลาไว้ล่วงหน้าเล็กน้อย (at หลังเวลาตอนนี้) ก็นับว่าเห็นแล้ว ไม่ให้ตัวเลขค้าง
      const seen = Math.max(Date.now(), ...news().map((n) => n.t));
      try{ localStorage.setItem(KEY + ':seen', String(seen)); }catch(e){}
      render(load());
    } else markSince = null;
  }

  function notifyOn(){
    try{ return typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem(KEY + ':notify') === '1'; }catch(e){ return false; }
  }
  function notify(changes){
    if(!notifyOn() || !changes.length) return;
    try{
      const title = tr('Global Intelligence: ตัวชี้วัดเปลี่ยน ' + changes.length + ' ตัว', 'Global Intelligence: ' + changes.length + ' signal change' + (changes.length > 1 ? 's' : ''));
      const body = changes.slice(0, 4).map((c) => (c.dir > 0 ? '▲ ' : c.dir < 0 ? '▼ ' : '• ') + c.name + ': ' + (c.to || '')).join('\n');
      new Notification(title, { body, tag: 'gi-alerts', icon: 'apple-touch-icon.png' });
    }catch(e){}
  }

  let timer = null, latest = null, firstRun = true;
  function evaluate(){
    timer = null;
    if(!latest) return;
    const st = load() || {};
    const d = diff(latest, st);
    const now = Date.now();
    // ครั้งแรกบนเครื่องนี้: แค่จำไว้ ยังไม่มีอะไรให้เทียบ
    const log = ((st.log) || []).filter((c) => now - c.t < KEEP_MS);
    const prev = Number.isFinite(st.at) ? st.at : null;
    d.changes.forEach((c) => {
      c.t = now;
      if(prev != null) c.prev = prev;
      if(c.col === 'tilt') return;
      const at = releaseAt(st.cal2, c.go, prev, now);
      if(at != null) c.at = at;
    });
    // ภาพรวมของสินทรัพย์เปลี่ยนเพราะตัวชี้วัดในรอบเดียวกัน → ใช้เวลาประกาศ/วันของข้อมูลล่าสุดของตัวชี้วัดเหล่านั้น
    const inds = d.changes.filter((c) => c.col !== 'tilt');
    const ats = inds.map((c) => (Number.isFinite(c.at) ? c.at : c.pub)).filter(Number.isFinite);
    d.changes.forEach((c) => {
      if(c.col !== 'tilt') return;
      if(ats.length){ c.pub = Math.max(...ats); c.pubKind = 'rel'; }
      const src = inds.find((x) => (Number.isFinite(x.at) ? x.at : x.pub) === c.pub);
      if(src){ c.pubKind = Number.isFinite(src.at) ? 'rel' : src.pubKind; if(src.date) c.date = src.date; }
    });
    const next = { snap: d.snap, tilt: d.tilt, cal2: st.cal2, co: st.co, coAt: st.coAt, at: now, firstAt: st.firstAt || now, log: d.changes.concat(log).slice(0, MAX_LOG) };
    save(next);
    // ระหว่างเปิดหน้าอยู่: เด้งแจ้งเตือน (การเปลี่ยนที่เจอตอนเพิ่งเปิดเว็บแสดงในการ์ดอย่างเดียว)
    if(!firstRun) notify(d.changes);
    firstRun = false;
    render(next);
  }
  // 📅 ตัวเลขในปฏิทินเศรษฐกิจออกแล้ว (ทุกรายการในปฏิทิน · js/overview.js → window.giCalSnapshot)
  // จำทุกรายการที่เคยเห็นในปฏิทิน (ปฏิทินจากเซิร์ฟเวอร์มีแค่วันนี้เป็นต้นไป) พร้อมตัวเลขบนการ์ดก่อนเวลาประกาศ
  // หลังเวลาประกาศ: ถ้า Investing.com มีตามจริงของรอบนี้ หรือการ์ดเปลี่ยนเป็นเลขใหม่ → ขึ้นในกระดิ่ง 1 ครั้งต่อรอบ
  // เปิดเว็บครั้งแรกหลังประกาศและไม่เคยเห็นเลขก่อนประกาศ: แจ้งเฉพาะเมื่อมีเลขจาก Investing.com (บอกได้ว่าเป็นรอบนี้จริง)
  const CAL_KEEP_MS = 4 * 86400000;
  const hasNum = (t) => /\d/.test(t || '');
  // ช่องตัวเลข (.num) ใช้ข้อความในช่อง · การ์ดทั้งใบ (เช่น #auctionCard) ต้องมี data-alert เป็นบรรทัดสั้น ไม่งั้นไม่ใช้ (กันข้อความทั้งการ์ดไหลเข้ากระดิ่ง)
  function cardText(id){
    const n = id ? el(id) : null; if(!n) return '';
    if(n.dataset && typeof n.dataset.alert === 'string') return n.dataset.alert;
    if(n.classList && n.classList.contains('card')) return '';
    const t = String(n.textContent || '').replace(/\s+/g, ' ').trim();
    return t.length > CAL_MAX ? '' : t;
  }
  function calCheck(snapshot, st, now){
    const cal = Object.assign({}, st.cal2 || {});
    const changes = [];
    (snapshot || []).forEach((e) => {
      const id = e.key + '|' + e.date;
      const at = Date.parse(e.at);
      if(!isFinite(at)) return;
      const rec = cal[id] = Object.assign({ at, name: e.name, go: e.go }, cal[id] || {}, { cons: e.cons || null });
      if(now < at){ const t = cardText(e.go); if(hasNum(t)){ rec.base = t; rec.baseAt = now; } }
    });
    Object.keys(cal).forEach((id) => {
      const rec = cal[id];
      if(now - rec.at > CAL_KEEP_MS){ delete cal[id]; return; }
      if(rec.done || now < rec.at) return;
      const t = cardText(rec.go);
      let to = '', fc = '';
      if(rec.cons && rec.cons.actual){ to = rec.cons.actual; fc = rec.cons.forecast; }
      else if(rec.base && rec.base.length <= CAL_MAX && hasNum(t) && t !== rec.base) to = t;
      if(!to) return;
      rec.done = now;
      changes.push({ key: 'cal:' + id, go: rec.go, name: rec.name, col: 'cal', from: '', to, txt: fc ? tr('ตลาดคาด ', 'forecast ') + fc : '', dir: 0, t: now, at: rec.at });
    });
    return { cal, changes };
  }
  let calFirst = true;
  function calRun(){
    if(typeof window.giCalSnapshot !== 'function') return;
    let snap;
    try{ snap = window.giCalSnapshot(); }catch(e){ return; }
    const st = load() || {};
    const now = Date.now();
    const d = calCheck(snap, st, now);
    const log = (st.log || []).filter((c) => now - c.t < KEEP_MS);
    // cal2: ข้อความแบบใหม่ (ค่าจริง · คาด → สูง/ต่ำกว่าคาด) — ทิ้งรายการแบบเก่าแล้วแจ้งรอบล่าสุดใหม่อีกครั้ง
    const keep = st.cal2 ? log : log.filter((c) => c.col !== 'cal');
    const next = Object.assign({}, st, { cal: undefined, cal2: d.cal, firstAt: st.firstAt || now, log: d.changes.concat(keep).slice(0, MAX_LOG) });
    save(next);
    if(d.changes.length){ if(!calFirst) notify(d.changes); render(next); }
    calFirst = false;
  }
  setTimeout(calRun, 20000);   // รอปฏิทินกับการ์ดโหลดก่อน แล้วเช็กทุกนาทีระหว่างที่เปิดหน้าไว้
  setInterval(calRun, 60000);

  // 🏢 บริษัทซื้อ/ขาย BTC (40 บริษัทที่ถือมากที่สุดจาก CoinGecko · netlify/functions/btc-treasury.js → holders)
  // จำจำนวนที่แต่ละบริษัทถือไว้ในเครื่องนี้ ถ้าเปลี่ยนตั้งแต่ 1 BTC ขึ้นไป → ขึ้นในกระดิ่ง (ครั้งแรกแค่จำไว้)
  // บริษัทที่หลุดจาก 40 อันดับจะถูกลืม กลับเข้ามาใหม่ก็เริ่มจำใหม่ (ไม่แจ้งเพราะไม่มีตัวเลขเดิมให้เทียบ)
  const CO_EVERY_MS = 30 * 60000;
  const btcFmt = (v) => Math.round(v).toLocaleString('en-US');
  function coCheck(holders, st, now){
    const prev = st.co || null, co = {}, changes = [];
    (holders || []).forEach((h) => {
      if(!h || !h.name || !(typeof h.btc === 'number' && h.btc >= 0)) return;
      co[h.name] = h.btc;
      if(!prev || typeof prev[h.name] !== 'number') return;
      const d = h.btc - prev[h.name];
      if(Math.abs(d) < 1) return;
      changes.push({ key: 'co:' + h.name, go: 'ocMstrTop', name: h.name, col: 'co',
        from: '',
        to: d > 0 ? tr('ซื้อเพิ่ม +' + btcFmt(d) + ' BTC', 'bought +' + btcFmt(d) + ' BTC') : tr('ขาย −' + btcFmt(-d) + ' BTC', 'sold −' + btcFmt(-d) + ' BTC'),
        txt: tr('ถือรวม ', 'now holds ') + btcFmt(h.btc) + ' BTC', dir: d > 0 ? 1 : -1, t: now, prev: Number.isFinite(st.coAt) ? st.coAt : undefined });
    });
    return { co, changes };
  }
  let coFirst = true;
  async function coRun(){
    if(typeof fetch !== 'function') return;
    let holders;
    try{
      const r = await fetch('/.netlify/functions/btc-treasury');
      if(!r.ok) return;
      holders = (await r.json()).holders;
    }catch(e){ return; }
    if(!Array.isArray(holders) || !holders.length) return;
    const st = load() || {};
    const now = Date.now();
    const d = coCheck(holders, st, now);
    const log = (st.log || []).filter((c) => now - c.t < KEEP_MS);
    const next = Object.assign({}, st, { co: d.co, coAt: now, firstAt: st.firstAt || now, log: d.changes.concat(log).slice(0, MAX_LOG) });
    save(next);
    if(d.changes.length){ if(!coFirst) notify(d.changes); render(next); }
    coFirst = false;
  }
  setTimeout(coRun, 30000);
  setInterval(coRun, CO_EVERY_MS);

  window.giAlertsSeen = function(res){
    latest = res;
    curReadings = {}; (res.readings || []).forEach((r) => { curReadings[r.key] = r; });
    if(!timer) timer = setTimeout(evaluate, firstRun ? SETTLE_MS : EVERY_MS);
  };

  (function(){
    const card = el('alertsCard'); if(!card || !card.addEventListener) return;
    const bell = el('alertsBell');
    if(bell) bell.addEventListener('click', function(e){ e.stopPropagation(); setOpen(card.hidden); });
    // กดที่อื่นนอกกล่อง หรือกด Esc → ปิด
    document.addEventListener('click', function(e){
      if(card.hidden) return;
      const t = e.target;
      if(t && (card.contains(t) || (bell && bell.contains(t)))) return;
      setOpen(false);
    });
    document.addEventListener('keydown', function(e){ if(e.key === 'Escape' && !card.hidden){ setOpen(false); if(bell) bell.focus(); } });
    card.addEventListener('click', async function(e){
      const t = e.target;
      if(t && t.id === 'alertsClear'){ const st = load() || {}; st.log = []; save(st); render(st); return; }
      if(t && t.id === 'alertsNotify'){
        if(notifyOn()){ try{ localStorage.removeItem(KEY + ':notify'); }catch(err){} render(load()); return; }
        try{
          const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
          if(p === 'granted') localStorage.setItem(KEY + ':notify', '1');
        }catch(err){}
        render(load());
        return;
      }
      // กดตรงไหนของแถวก็ได้ → ไปที่การ์ดของตัวชี้วัดนั้น
      const go = t && t.closest ? t.closest('li[data-go]') : null;
      if(!go) return;
      jump(go.dataset.go);
    });
    card.addEventListener('keydown', function(e){
      const li = e.target && e.target.closest ? e.target.closest('li[data-go]') : null;
      if(li && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); jump(li.dataset.go); }
    });
    function jump(id){
      const n = el(id); if(!n) return;
      setOpen(false);
      const page = n.closest ? n.closest('.tabpage') : null;
      if(page && !page.classList.contains('active')){ const b = document.querySelector('.tabbtn[data-tab="' + page.id + '"]'); if(b) b.click(); }
      setTimeout(function(){
        const c = (n.closest && (n.closest('.metric') || n.closest('.sl-tile') || n.closest('.panel') || n.closest('.card'))) || n;
        c.scrollIntoView({ behavior: 'smooth', block: 'center' });
        c.classList.add('flash'); setTimeout(function(){ c.classList.remove('flash'); }, 1600);
      }, 60);
    }
  })();

  render(load());
  window.__alertsTest = { withPub, whenText, releaseAt, clock, diff, sig, evaluate: () => evaluate(), load, KEY, setOpen, badge, news, newsIsNew, calCheck, calRun, coCheck, coRun };
})();
