// ⚖️ ตารางน้ำหนักสินทรัพย์ (Asset tilt) — สรุปจากตัวชี้วัดที่มีอยู่แล้วบนเว็บ ไม่ได้ดึงข้อมูลใหม่เอง
// สคริปต์อื่นส่งค่าเข้ามาทาง window.GI_SIG แล้วเรียก window.giAllocUpdate(key):
//   overview.js → markets (ซีรีส์ตลาดสหรัฐฯ ทั้งชุด), extra (Real yield / Breakeven / ISM / GDP / JOLTS / Sahm / UMich / สต็อกน้ำมัน)
//   btc.js      → btcScore, dvol, etf, stable, gex
//   bank-stocks.js → banks (หุ้นธนาคาร BKX / KRE เทียบ S&P 500)
//   treasury-auctions.js → auction (ผลประมูลพันธบัตรสหรัฐ คะแนนเฉลี่ย 30 วัน)
//   btc-onchain.js → pi (Pi Cycle Top: ดึงเฉพาะราคารายวันหลังหน้าโหลด แม้ยังไม่เปิดแท็บ BTC)
//                    cot (รายงาน COT ของ CFTC: ฟิวเจอร์ส BTC ใน CME ดึงหลังหน้าโหลดเช่นกัน)
// แต่ละตัวชี้วัด "โหวต" +1 (ให้น้ำหนักมาก) / −1 (ให้น้ำหนักน้อย) / 0 (ไม่ชี้ทาง) ให้สินทรัพย์ที่มันเกี่ยวข้อง
//   คอลัมน์ "ตอนนี้"            = ดูจากระดับของตัวชี้วัดวันนี้
//   คอลัมน์ "กำลังเปลี่ยนไปทาง" = ดูจากทิศทาง ~1 เดือนล่าสุดของตัวชี้วัด
// เกณฑ์ทุกตัวเขียนไว้ใน RULES ด้านล่าง และเกณฑ์ระดับใช้ตัวเลขเดียวกับสีบนการ์ดของตัวชี้วัดนั้น ๆ
(function(){
  const tr = window.tr || ((th) => th);
  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sgn = (x, d) => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d == null ? 2 : d);

  const ICON = {
    btc: '<path d="M9 5v14M13 5v2M13 17v2M7 7h7a3 3 0 0 1 0 6H7m0 0h8a3 3 0 0 1 0 6H7"/>',
    spx: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
    tech: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
    bond: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/>',
    gold: '<path d="M4 19l3-7h10l3 7z"/><path d="M8.5 12l2-5h3l2 5"/>',
    usd: '<circle cx="12" cy="12" r="9"/><path d="M15 9.2c-.6-1-1.7-1.5-3-1.5-1.8 0-3 .9-3 2.2 0 3 6 1.5 6 4.3 0 1.3-1.3 2.3-3 2.3-1.4 0-2.6-.6-3.2-1.7M12 6v1.7M12 16.5V18"/>'
  };
  const ASSETS = [
    { k: 'btc',  name: tr('บิตคอยน์', 'Bitcoin'), sub: 'BTC' },
    { k: 'spx',  name: tr('หุ้นสหรัฐ', 'US stocks'), sub: 'S&P 500' },
    { k: 'tech', name: tr('หุ้นเทค', 'Tech stocks'), sub: 'Nasdaq 100' },
    { k: 'bond', name: tr('พันธบัตรระยะยาว', 'Long-term bonds'), sub: tr('บอนด์สหรัฐ 10 ปีขึ้นไป', 'US Treasuries 10Y+') },
    { k: 'gold', name: tr('ทองคำ', 'Gold'), sub: 'XAU' },
    { k: 'usd',  name: tr('ดอลลาร์สหรัฐ', 'US dollar'), sub: 'DXY' }
  ];

  // ---------- เตรียมค่าจากข้อมูลดิบ ----------
  // ค่าเมื่อ ~30 วันก่อนจุดล่าสุด จาก hist [[date, value], ...] (เก่าไปใหม่)
  function monthAgo(hist, date){
    if(!Array.isArray(hist) || !hist.length) return null;
    const last = date || hist[hist.length - 1][0];
    const t = Date.parse(String(last).slice(0, 10) + 'T00:00:00Z');
    if(!isFinite(t)) return null;
    const cut = new Date(t - 30 * 86400000).toISOString().slice(0, 10);
    let out = null;
    for(const p of hist){ if(p && p[0] <= cut && isNum(p[1])) out = p[1]; else if(p && p[0] > cut) break; }
    return out;
  }
  // รวมค่าดิบจาก GI_SIG ให้เป็นรูปเดียวที่ RULES อ่าน (ช่องไหนไม่มีข้อมูล = undefined)
  function normalize(G){
    G = G || {};
    const S = G.markets || {}, X = G.extra || {}, s = {};
    const lat = (k) => S[k] && isNum(S[k].latest) ? S[k].latest : null;
    if(X.ry10 && isNum(X.ry10.value)) s.ry = { v: X.ry10.value, ch: isNum(X.ry10.change1m) ? X.ry10.change1m : null };
    if(X.be10 && isNum(X.be10.value)) s.be = { v: X.be10.value };
    if(X.ism && isNum(X.ism.value)) s.ism = { v: X.ism.value };
    if(X.gdp && isNum(X.gdp.value)) s.gdp = { v: X.gdp.value, q: X.gdp.date };
    if(X.jolts && isNum(X.jolts.perUnemployed)) s.jolts = { v: X.jolts.perUnemployed };
    if(X.sahm && isNum(X.sahm.value)) s.sahm = { v: X.sahm.value, ch: isNum(X.sahm.change) ? X.sahm.change : null };
    if(X.umich && isNum(X.umich.value)) s.umich = { v: X.umich.value };
    if(X.oil && isNum(X.oil.value)) s.oil = { v: X.oil.value, m4: isNum(X.oil.total4w) ? X.oil.total4w : null };
    if(isNum(lat('us10y')) && isNum(lat('us2y'))){
      s.curve = { v: Math.round((lat('us10y') - lat('us2y')) * 100) / 100 };
    }
    if(isNum(lat('us10y'))){
      const m = monthAgo(S.us10y.hist, S.us10y.date);
      s.y10 = { v: lat('us10y'), ch: isNum(m) ? lat('us10y') - m : null };
    }
    if(isNum(lat('vix'))){
      const m = isNum(S.vix.monthAgo) ? S.vix.monthAgo : monthAgo(S.vix.hist, S.vix.date);
      s.vix = { v: lat('vix'), m: isNum(m) ? m : null };
    }
    if(isNum(lat('hyOas'))){
      const m = monthAgo(S.hyOas.hist, S.hyOas.date);
      s.hy = { v: lat('hyOas'), ch: isNum(m) ? lat('hyOas') - m : null };
    }
    if(S.spxew && isNum(S.spxew.rel1m)) s.breadth = { v: S.spxew.rel1m };
    const C = G.credit;
    if(C && ((C.bb && isNum(C.bb.v)) || (C.bbb && isNum(C.bbb.v)))){
      const pick = (k) => (C[k] && isNum(C[k].v) ? { v: C[k].v, ch: isNum(C[k].ch1m) ? C[k].ch1m : null } : null);
      s.credit = { ccc: pick('ccc'), b: pick('b'), bb: pick('bb'), bbb: pick('bbb') };
    }
    const B = G.banks;
    if(B && isNum(B.v)) s.banks = { v: B.v, ma: isNum(B.ma) ? B.ma : null, dd: isNum(B.dd) ? B.dd : null, rel: isNum(B.rel) ? B.rel : null, kre: isNum(B.kre) ? B.kre : null };
    const A = G.auction;
    if(A && A.overall && isNum(A.overall.score)) s.auction = { v: A.overall.score, n: A.overall.n, latest: A.latest || null };
    const cape = lat('cape'), buf = lat('buffett');
    if(isNum(cape) || isNum(buf)) s.val = { cape, buf };
    if(isNum(lat('sofrSpread'))) s.sofr = { v: lat('sofrSpread') };
    if(isNum(lat('netLiq'))){
      const N = S.netLiq;
      s.nl = { v: N.latest, p13: N.chg13w && isNum(N.chg13w.pct) ? N.chg13w.pct : null, c4: N.chg4w && isNum(N.chg4w.abs) ? N.chg4w.abs : null };
    }
    if(isNum(lat('move'))) s.move = { v: lat('move') };
    if(isNum(lat('dollar'))){
      const m = monthAgo(S.dollar.hist, S.dollar.date);
      if(isNum(m) && m) s.dollar = { v: lat('dollar'), pct: (lat('dollar') / m - 1) * 100 };
    }
    const uj = S.usjp10y;
    if(uj && isNum(uj.latest)){
      const ch = isNum(uj.chg1m) ? uj.chg1m : (window.usJpChg1m ? window.usJpChg1m(uj) : monthAgo(uj.hist, uj.date) != null ? uj.latest - monthAgo(uj.hist, uj.date) : null);
      if(isNum(ch)) s.usjp = { v: uj.latest, ch };
    }
    if(G.btcScore && isNum(G.btcScore.v)) s.score = G.btcScore;
    if(G.dvol && isNum(G.dvol.latest)){
      const m = monthAgo(G.dvol.hist, G.dvol.date);
      s.dvol = { v: G.dvol.latest, ch: isNum(m) ? G.dvol.latest - m : null };
    }
    if(G.etf && isNum(G.etf.sum5)) s.etf = { v: G.etf.sum5 };
    if(G.stable && G.stable.key && G.stable.key !== 'none') s.stable = G.stable;
    if(G.gex && isNum(G.gex.total)) s.gex = G.gex;
    if(G.pi && isNum(G.pi.v)) s.pi = G.pi;
    if(G.cot && isNum(G.cot.pct)) s.cot = G.cot;
    // วันที่ของข้อมูลล่าสุดของแต่ละตัวชี้วัด (กระดิ่งใช้บอกว่าตัวเลขที่ทำให้เปลี่ยนเป็นของวันไหน)
    //   date = วันของข้อมูล · rel = วันที่ประกาศ (มีเฉพาะตัวเลขเศรษฐกิจที่รู้วันประกาศ)
    const day = (d) => (typeof d === 'string' && /^\d{4}-\d\d-\d\d/.test(d) ? d.slice(0, 10) : null);
    const latestDay = (...ds) => ds.map(day).filter(Boolean).sort().pop() || null;
    const D = {
      ry: X.ry10, be: X.be10, ism: X.ism, gdp: X.gdp, jolts: X.jolts, sahm: X.sahm, umich: X.umich, oil: X.oil,
      curve: { date: latestDay(S.us10y && S.us10y.date, S.us2y && S.us2y.date) }, y10: S.us10y, vix: S.vix, hy: S.hyOas, breadth: S.spxew,
      credit: { date: C ? latestDay(...Object.keys(C).map((k) => C[k] && C[k].date)) : null }, banks: B, auction: A && A.latest,
      val: { date: latestDay(S.cape && S.cape.date, S.buffett && S.buffett.date) }, sofr: S.sofrSpread, nl: S.netLiq, move: S.move,
      dollar: S.dollar, usjp: uj, dvol: G.dvol, etf: G.etf, pi: G.pi, cot: G.cot
    };
    Object.keys(s).forEach((k) => {
      const o = D[k];
      if(!o) return;
      const date = day(o.date), rel = day(o.releaseDate);
      let p = pubAt(k, date, rel, o.time);
      // เวลาตามตารางที่ยังไม่ถึง = ปีนี้ผู้ออกข้อมูลปล่อยเร็วกว่าตาราง (เช่น CFTC ปล่อย COT ชดเชยหลังรัฐบาลปิด) → ไม่รู้เวลาจริง ไม่แสดงเวลาผิด
      if(p && p.t > Date.now() + 5 * 60000) p = null;
      s[k] = Object.assign({}, s[k], { _date: date, _rel: rel, _pub: p ? p.t : null, _pubKind: p ? p.kind : null });
    });
    return s;
  }

  // ---------- เวลาที่ตัวเลขออกจริง ----------
  // เวลานิวยอร์ก 'YYYY-MM-DD' + 'HH:MM' → เวลาสากล (ms) · คิดเวลาออมแสงให้ด้วย
  const NY = (function(){ try{ return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }catch(e){ return null; } })();
  function etMs(ymd, hm){
    const guess = Date.parse(ymd + 'T' + hm + ':00Z');
    if(!isFinite(guess) || !NY) return null;
    const g = {};
    NY.formatToParts(new Date(guess)).forEach((x) => { g[x.type] = x.value; });
    const asEt = Date.UTC(+g.year, +g.month - 1, +g.day, +g.hour % 24, +g.minute);
    return guess + (guess - asEt);
  }
  const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  // ตารางเวลาที่ผู้ออกข้อมูลปล่อยตัวเลข (เวลานิวยอร์ก)
  //   rel  = ใช้วันประกาศที่แหล่งข้อมูลให้มา · d = ไม่มีวันประกาศ: วันของข้อมูล + d วัน
  //   kind: 'rel' ประกาศตามตาราง · 'close' ราคาปิดของวันนั้น
  const PUB = {
    oil: { t: '10:30', d: 5, kind: 'rel' },       // EIA รายงานน้ำมันรายสัปดาห์ วันพุธ 10:30 (สัปดาห์จบวันศุกร์)
    ism: { t: '10:00', kind: 'rel' }, gdp: { t: '08:30', kind: 'rel' }, jolts: { t: '10:00', kind: 'rel' },
    umich: { t: '10:00', kind: 'rel' }, sahm: { t: '08:30', kind: 'rel' },
    cot: { t: '15:30', d: 3, kind: 'rel' },       // CFTC ข้อมูลวันอังคาร ออกวันศุกร์ 15:30
    nl: { t: '16:30', d: 1, kind: 'rel' },        // Fed H.4.1 ข้อมูลวันพุธ ออกวันพฤหัส 16:30
    auction: { t: '13:00', d: 0, kind: 'rel' },   // ผลประมูลออกตอนปิดรับประมูล 13:00
    sofr: { t: '08:00', d: 1, kind: 'rel' },      // NY Fed ประกาศ SOFR เช้าวันทำการถัดไป 8:00
    dollar: { t: '10:00', d: 0, kind: 'rel' },    // ECB อัตราอ้างอิง ~16:00 เวลายุโรป
    vix: { t: '16:15', d: 0, kind: 'close' }, y10: { t: '16:00', d: 0, kind: 'close' }, curve: { t: '16:00', d: 0, kind: 'close' },
    hy: { t: '16:00', d: 0, kind: 'close' }, credit: { t: '16:00', d: 0, kind: 'close' }, banks: { t: '16:00', d: 0, kind: 'close' },
    breadth: { t: '16:00', d: 0, kind: 'close' }, move: { t: '16:00', d: 0, kind: 'close' },
    ry: { t: '16:00', d: 0, kind: 'close' }, be: { t: '16:00', d: 0, kind: 'close' }, usjp: { t: '16:00', d: 0, kind: 'close' }
  };
  // → { t: ms, kind: 'live'|'rel'|'close' } หรือ null (ไม่รู้เวลา เช่นข้อมูล BTC สดที่คำนวณตอนเปิดหน้า)
  function pubAt(key, date, rel, time){
    // ราคาสด: แหล่งข้อมูลให้เวลาของราคาเป็นเวลานิวยอร์กมาด้วย
    if(typeof time === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(time)){ const t = etMs(time.slice(0, 10), time.slice(11, 16)); if(t) return { t, kind: 'live' }; }
    if(key === 'pi' && date){ const t = Date.parse(addDays(date, 1) + 'T00:00:00Z'); return isFinite(t) ? { t, kind: 'close' } : null; }   // แท่งวัน BTC ปิด 00:00 UTC
    const P = PUB[key];
    if(!P) return null;
    const ymd = rel || (date && P.d != null ? addDays(date, P.d) : null);
    if(!ymd) return null;
    const t = etMs(ymd, P.t);
    return t ? { t, kind: P.kind } : null;
  }

  // ---------- เกณฑ์ ----------
  // แต่ละกฎ: watch = สินทรัพย์ที่กฎนี้ดูในแต่ละคอลัมน์ · read(x) คืน { txt, now:{asset:±1}, nowWhy, next:{...}, nextWhy }
  // ช่องที่ watch แต่ไม่มีโหวต = ตัวชี้วัดนี้ "ไม่ชี้ทาง" ในตอนนี้ (นับเป็นตัวหารด้วย)
  const COT_PCT = 3;   // COT: asset managers' 3-month net change, % of all open CME BTC futures, that counts as clearly adding / cutting
  const NL_4W = 100;   // Fed net liquidity: 4-week change ($ bn) that counts as money clearly coming in / leaving
  const ALL = (d, list) => list.reduce((o, k) => (o[k] = d, o), {});
  const RULES = [
    { key: 'ry', go: 'ry10', name: tr('Real yield 10 ปี', '10Y real yield'),
      watch: { now: ['btc', 'tech', 'gold', 'bond', 'usd'], next: ['btc', 'tech', 'gold', 'bond'] },
      read(x){
        const o = { txt: x.v.toFixed(2) + '%' + (isNum(x.ch) ? tr(' · 1 เดือน ', ' · 1 month ') + sgn(x.ch) : '') };
        if(x.v >= 2){ o.now = { btc: -1, tech: -1, gold: -1, bond: 1, usd: 1 }; o.nowWhy = tr('สูง 2% ขึ้นไป: บอนด์ให้ผลตอบแทนจริงดี กดดันทอง BTC หุ้นเทค', '2% or more: bonds pay a solid real return, a headwind for gold, BTC and tech'); }
        else if(x.v < 1){ o.now = { btc: 1, tech: 1, gold: 1, bond: -1, usd: -1 }; o.nowWhy = tr('ต่ำกว่า 1%: เงินปลอดภัยแทบไม่ได้อะไร หนุนทอง BTC หุ้นเทค', 'below 1%: safe money earns little, supportive for gold, BTC and tech'); }
        else o.nowWhy = tr('1–2% ช่วงปกติ', '1–2%, the normal range');
        if(isNum(x.ch) && x.ch >= 0.25){ o.next = ALL(-1, ['btc', 'tech', 'gold', 'bond']); o.nextWhy = tr('ขึ้นเร็ว +0.25 ขึ้นไปใน 1 เดือน: กดดันทั้งบอนด์ ทอง BTC หุ้นเทค', 'up 0.25 or more in a month: pressure on bonds, gold, BTC and tech'); }
        else if(isNum(x.ch) && x.ch <= -0.25){ o.next = ALL(1, ['btc', 'tech', 'gold', 'bond']); o.nextWhy = tr('ลงเร็ว −0.25 ขึ้นไปใน 1 เดือน: หนุนบอนด์ ทอง BTC หุ้นเทค', 'down 0.25 or more in a month: supports bonds, gold, BTC and tech'); }
        else o.nextWhy = isNum(x.ch) ? tr('ขยับไม่ถึง 0.25 ใน 1 เดือน', 'moved less than 0.25 in a month') : tr('ยังไม่มีค่าย้อนหลัง 1 เดือน', 'no 1-month history yet');
        return o;
      } },
    { key: 'y10', go: 'mkUs10y', name: tr('ยีลด์บอนด์ 10 ปี', '10Y Treasury yield'),
      watch: { now: [], next: ['bond'] },
      read(x){
        const o = { txt: x.v.toFixed(2) + '%' + (isNum(x.ch) ? tr(' · 1 เดือน ', ' · 1 month ') + sgn(x.ch) : '') };
        if(isNum(x.ch) && x.ch >= 0.25){ o.next = { bond: -1 }; o.nextWhy = tr('ยีลด์ขึ้น 0.25 ขึ้นไปใน 1 เดือน = ราคาบอนด์ลง', 'yield up 0.25 or more in a month = bond prices falling'); }
        else if(isNum(x.ch) && x.ch <= -0.25){ o.next = { bond: 1 }; o.nextWhy = tr('ยีลด์ลง 0.25 ขึ้นไปใน 1 เดือน = ราคาบอนด์ขึ้น', 'yield down 0.25 or more in a month = bond prices rising'); }
        else o.nextWhy = tr('ขยับไม่ถึง 0.25 ใน 1 เดือน', 'moved less than 0.25 in a month');
        return o;
      } },
    { key: 'curve', go: 'mkUs2y', name: tr('Yield curve 10Y−2Y', 'Yield curve 10Y−2Y'),
      watch: { now: ['spx', 'bond'], next: [] },
      read(x){
        const o = { txt: sgn(x.v) + tr(' จุด', ' pts') };
        if(x.v < 0){ o.now = { spx: -1, bond: 1 }; o.nowWhy = tr('กลับหัว (ติดลบ): เคยนำหน้า recession เกือบทุกครั้ง', 'inverted (below 0): has come before almost every recession'); }
        else o.nowWhy = tr('ไม่กลับหัว', 'not inverted');
        return o;
      } },
    { key: 'ism', go: 'ismMfg', name: tr('ISM ภาคการผลิต', 'ISM manufacturing'),
      watch: { now: ['spx', 'bond'], next: [] },
      read(x){
        const o = { txt: x.v.toFixed(1) };
        if(x.v >= 52){ o.now = { spx: 1, bond: -1 }; o.nowWhy = tr('52 ขึ้นไป: เศรษฐกิจขยายตัวดี', '52 or more: solid expansion'); }
        else if(x.v < 50){ o.now = { spx: -1, bond: 1 }; o.nowWhy = tr('ต่ำกว่า 50: หดตัว เศรษฐกิจชะลอ', 'below 50: contraction, a slowdown'); }
        else o.nowWhy = tr('50–52: ขยายตัวเล็กน้อย', '50–52: barely expanding');
        return o;
      } },
    { key: 'gdp', go: 'gdp', name: tr('GDP สหรัฐฯ', 'US GDP'),
      watch: { now: ['spx', 'bond'], next: [] },
      read(x){
        const o = { txt: (x.v > 0 ? '+' : '') + x.v.toFixed(1) + '%' };
        if(x.v >= 2){ o.now = { spx: 1, bond: -1 }; o.nowWhy = tr('โต 2% ขึ้นไป: เศรษฐกิจดี หุ้นได้เปรียบ', '2% or more: a healthy economy favours stocks'); }
        else if(x.v < 0){ o.now = { spx: -1, bond: 1 }; o.nowWhy = tr('ติดลบ: เศรษฐกิจหดตัว บอนด์ได้เปรียบ', 'negative: the economy shrank, bonds favoured'); }
        else o.nowWhy = tr('0–2%: โตช้า', '0–2%: slow growth');
        return o;
      } },
    { key: 'jolts', go: 'jolts', name: tr('ตำแหน่งงานว่างต่อคนว่างงาน', 'Job openings per unemployed'),
      watch: { now: ['spx', 'bond'], next: [] },
      read(x){
        const o = { txt: x.v.toFixed(2) };
        if(x.v >= 1.2){ o.now = { spx: 1, bond: -1 }; o.nowWhy = tr('1.2 ขึ้นไป: หางานง่าย คนมีรายได้ ค่าแรงขึ้นง่าย', '1.2 or more: work is easy to find, wages rise easily'); }
        else if(x.v < 0.9){ o.now = { spx: -1, bond: 1 }; o.nowWhy = tr('ต่ำกว่า 0.9: งานหายาก เศรษฐกิจชะลอ', 'below 0.9: jobs are scarce, a slowdown'); }
        else o.nowWhy = tr('0.9–1.2: งานกับคนหางานพอๆ กัน', '0.9–1.2: jobs and job seekers balanced');
        return o;
      } },
    { key: 'sahm', go: 'sahm', name: tr('Sahm Rule (สัญญาณถดถอย)', 'Sahm rule (recession signal)'),
      watch: { now: ['spx', 'tech', 'bond', 'gold'], next: ['spx', 'bond'] },
      read(x){
        const o = { txt: x.v.toFixed(2) + (isNum(x.ch) ? tr(' · เทียบเดือนก่อน ', ' · vs last month ') + sgn(x.ch) : '') };
        if(x.v >= 0.5){ o.now = { spx: -1, tech: -1, bond: 1, gold: 1 }; o.nowWhy = tr('0.5 ขึ้นไป: สัญญาณถดถอยทำงาน หุ้นเสียเปรียบ บอนด์และทองได้เปรียบ', '0.5 or more: recession signal triggered, stocks lose out to bonds and gold'); }
        else if(x.v >= 0.3){ o.now = { bond: 1 }; o.nowWhy = tr('0.3–0.5: เริ่มเตือน บอนด์ได้เปรียบ', '0.3–0.5: early warning, bonds favoured'); }
        else o.nowWhy = tr('ต่ำกว่า 0.3: ปกติ', 'below 0.3: normal');
        if(isNum(x.ch) && x.ch >= 0.1){ o.next = { spx: -1, bond: 1 }; o.nextWhy = tr('เพิ่มขึ้น 0.1 ขึ้นไปจากเดือนก่อน: คนว่างงานเพิ่มเร็วขึ้น', 'up 0.1 or more on last month: unemployment rising faster'); }
        else if(isNum(x.ch) && x.ch <= -0.1){ o.next = { spx: 1, bond: -1 }; o.nextWhy = tr('ลดลง 0.1 ขึ้นไปจากเดือนก่อน: ตลาดแรงงานดีขึ้น', 'down 0.1 or more on last month: job market improving'); }
        else o.nextWhy = isNum(x.ch) ? tr('ขยับไม่ถึง 0.1 จากเดือนก่อน', 'moved less than 0.1 on last month') : tr('ยังไม่มีค่าเดือนก่อน', 'no previous month yet');
        return o;
      } },
    { key: 'umich', go: 'umich', name: tr('ความเชื่อมั่นผู้บริโภค', 'Consumer sentiment'),
      watch: { now: ['spx', 'bond'], next: [] },
      read(x){
        const o = { txt: x.v.toFixed(1) };
        if(x.v >= 80){ o.now = { spx: 1 }; o.nowWhy = tr('80 ขึ้นไป: คนมั่นใจ ใช้จ่ายดี', '80 or more: confident consumers keep spending'); }
        else if(x.v < 60){ o.now = { bond: 1 }; o.nowWhy = tr('ต่ำกว่า 60: คนกังวลมาก มักใช้จ่ายน้อยลง บอนด์ได้เปรียบ', 'below 60: very worried consumers tend to spend less, bonds favoured'); }
        else o.nowWhy = tr('60–80: กังวลบ้าง', '60–80: somewhat worried');
        return o;
      } },
    // สต็อกน้ำมันสหรัฐ (EIA): เกณฑ์ "ตอนนี้" = สีบนการ์ด (รวม 3 ชนิดเปลี่ยน ±3 ล้านบาร์เรลใน 1 สัปดาห์)
    { key: 'oil', go: 'oilStocks', name: tr('สต็อกน้ำมันสหรัฐ', 'US oil stocks'),
      watch: { now: ['bond'], next: ['bond'] },
      read(x){
        const mb = (v) => sgn(v, 1) + tr(' ล้านบาร์เรล', 'M barrels');
        const o = { txt: tr('สัปดาห์ล่าสุด ', 'last week ') + mb(x.v) + (isNum(x.m4) ? tr(' · 4 สัปดาห์ ', ' · 4 weeks ') + mb(x.m4) : '') };
        if(x.v >= 3){ o.now = { bond: 1 }; o.nowWhy = tr('เพิ่ม 3 ล้านบาร์เรลขึ้นไป: ของล้น น้ำมันมักถูกลง เงินเฟ้อเบาลง บอนด์ได้เปรียบ', 'up 3M barrels or more: plenty of oil, prices tend to fall, inflation eases, bonds favoured'); }
        else if(x.v <= -3){ o.now = { bond: -1 }; o.nowWhy = tr('ลด 3 ล้านบาร์เรลขึ้นไป: ของตึง น้ำมันมักแพงขึ้น กดดันเงินเฟ้อ บอนด์เสียเปรียบ', 'down 3M barrels or more: tight supply, prices tend to rise, inflation pressure, bonds lose out'); }
        else o.nowWhy = tr('ขยับไม่ถึง 3 ล้านบาร์เรล: ทรงตัว', 'moved less than 3M barrels: steady');
        if(isNum(x.m4) && x.m4 >= 10){ o.next = { bond: 1 }; o.nextWhy = tr('4 สัปดาห์เพิ่ม 10 ล้านบาร์เรลขึ้นไป: ของกำลังล้นขึ้นเรื่อยๆ', 'up 10M barrels or more over 4 weeks: oil keeps piling up'); }
        else if(isNum(x.m4) && x.m4 <= -10){ o.next = { bond: -1 }; o.nextWhy = tr('4 สัปดาห์ลด 10 ล้านบาร์เรลขึ้นไป: ของกำลังตึงขึ้น', 'down 10M barrels or more over 4 weeks: supply getting tighter'); }
        else o.nextWhy = isNum(x.m4) ? tr('4 สัปดาห์ขยับไม่ถึง 10 ล้านบาร์เรล', 'moved less than 10M barrels over 4 weeks') : tr('ยังไม่มีข้อมูล 4 สัปดาห์', 'no 4-week data yet');
        return o;
      } },
    { key: 'be', go: 'be10', name: tr('เงินเฟ้อคาดการณ์ 10 ปี', '10Y breakeven inflation'),
      watch: { now: ['gold', 'bond'], next: [] },
      read(x){
        const o = { txt: x.v.toFixed(2) + '%' };
        if(x.v >= 2.5){ o.now = { gold: 1, bond: -1 }; o.nowWhy = tr('2.5% ขึ้นไป: ตลาดกลัวเงินเฟ้อ ทองได้เปรียบ บอนด์เสียเปรียบ', '2.5% or more: inflation worries favour gold over bonds'); }
        else if(x.v < 1.8){ o.now = { gold: -1, bond: 1 }; o.nowWhy = tr('ต่ำกว่า 1.8%: ตลาดกังวลเศรษฐกิจชะลอ บอนด์ได้เปรียบ', 'below 1.8%: slowdown worries favour bonds'); }
        else o.nowWhy = tr('1.8–2.5%: ใกล้เป้า 2%', '1.8–2.5%: near the 2% goal');
        return o;
      } },
    { key: 'vix', go: 'mkVix', name: 'VIX',
      watch: { now: ['spx', 'tech', 'gold', 'usd'], next: ['spx', 'tech', 'btc'] },
      read(x){
        const o = { txt: x.v.toFixed(1) + (isNum(x.m) ? tr(' · เดือนก่อน ', ' · a month ago ') + x.m.toFixed(1) : '') };
        if(x.v < 20){ o.now = { spx: 1, tech: 1 }; o.nowWhy = tr('ต่ำกว่า 20: ตลาดนิ่ง', 'below 20: calm market'); }
        else if(x.v >= 30){ o.now = { spx: -1, tech: -1, gold: 1, usd: 1 }; o.nowWhy = tr('30 ขึ้นไป: กลัวหนัก เงินหนีไปทองและดอลลาร์', '30 or more: heavy fear, money hides in gold and dollars'); }
        else o.nowWhy = tr('20–30: เริ่มกังวล', '20–30: nervous');
        if(isNum(x.m) && x.v >= 25 && x.v < x.m){ o.next = { spx: 1, tech: 1, btc: 1 }; o.nextWhy = tr('ยังสูงแต่ลงจากเดือนก่อน: ความกลัวเริ่มคลาย', 'still high but below last month: fear is easing'); }
        else if(isNum(x.m) && x.v >= 20 && x.v >= x.m * 1.25){ o.next = { spx: -1, tech: -1, btc: -1 }; o.nextWhy = tr('พุ่ง 25% ขึ้นไปจากเดือนก่อน: ความกลัวกำลังเพิ่ม', 'up 25% or more on last month: fear is building'); }
        else o.nextWhy = isNum(x.m) ? tr('ไม่ได้พุ่งหรือคลายจากจุดสูงชัดเจน', 'no clear spike or easing from a high') : tr('ยังไม่มีค่าย้อนหลัง 1 เดือน', 'no 1-month history yet');
        return o;
      } },
    { key: 'hy', go: 'mkHy', name: tr('ส่วนต่างหุ้นกู้ HY', 'HY credit spread'),
      watch: { now: ['spx', 'tech', 'btc'], next: ['spx', 'tech', 'btc', 'bond'] },
      read(x){
        const o = { txt: x.v.toFixed(2) + '%' + (isNum(x.ch) ? tr(' · 1 เดือน ', ' · 1 month ') + sgn(Math.round(x.ch * 100), 0) + ' bp' : '') };
        if(x.v >= 5){ o.now = { spx: -1, tech: -1, btc: -1 }; o.nowWhy = tr('5% ขึ้นไป: สินเชื่อตึง', '5% or more: credit is tight'); }
        else if(x.v < 3.5){ o.now = { spx: 1, tech: 1, btc: 1 }; o.nowWhy = tr('ต่ำกว่า 3.5%: สินเชื่อคล่อง', 'below 3.5%: credit flows easily'); }
        else o.nowWhy = tr('3.5–5%: ปกติ', '3.5–5%: normal');
        if(isNum(x.ch) && x.ch >= 0.5){ o.next = { spx: -1, tech: -1, btc: -1, bond: 1 }; o.nextWhy = tr('ถ่างขึ้น 50 bp ขึ้นไปใน 1 เดือน: เงินเริ่มหนีความเสี่ยงไปหาบอนด์รัฐ', 'widened 50 bp or more in a month: money is moving from risk to Treasuries'); }
        else if(isNum(x.ch) && x.ch <= -0.5){ o.next = { spx: 1, tech: 1, btc: 1, bond: -1 }; o.nextWhy = tr('แคบลง 50 bp ขึ้นไปใน 1 เดือน: ตลาดกล้าเสี่ยงขึ้น', 'narrowed 50 bp or more in a month: risk appetite returning'); }
        else o.nextWhy = tr('ขยับไม่ถึง 50 bp ใน 1 เดือน', 'moved less than 50 bp in a month');
        return o;
      } },
    { key: 'credit', go: 'creditCard', name: tr('ส่วนต่างหุ้นกู้ตามเรตติ้ง', 'Bond spreads by rating'),
      watch: { now: ['spx', 'tech', 'btc'], next: ['spx', 'tech', 'btc', 'bond'] },
      read(x){
        const bb = x.bb || {}, bbb = x.bbb || {}, ccc = x.ccc || {}, b = x.b || {};
        const bps = (c) => (isNum(c) ? sgn(Math.round(c * 100), 0) + ' bp' : '');
        const o = { txt: [isNum(bbb.v) ? 'BBB ' + bbb.v.toFixed(2) + '%' : '', isNum(bb.v) ? 'BB ' + bb.v.toFixed(2) + '%' : '', isNum(bb.ch) ? tr('1 เดือน BB ', '1 month BB ') + bps(bb.ch) : ''].filter(Boolean).join(' · ') };
        if(isNum(bbb.v) && bbb.v >= 2){ o.now = { spx: -1, tech: -1, btc: -1 }; o.nowWhy = tr('BBB 2% ขึ้นไป: บริษัทเกรดลงทุนก็กู้แพงแล้ว', 'BBB at 2% or more: even investment-grade companies pay up to borrow'); }
        else o.nowWhy = isNum(bbb.v) ? tr('BBB ต่ำกว่า 2%: บริษัทที่แข็งแรงยังกู้ได้ปกติ', 'BBB below 2%: strong companies still borrow normally') : tr('ยังไม่มีค่า BBB', 'no BBB reading yet');
        const spread = isNum(bb.ch) && isNum(bbb.ch) && bb.ch >= 0.5 && bbb.ch >= 0.25;
        const ease = isNum(bb.ch) && isNum(bbb.ch) && bb.ch <= -0.5 && bbb.ch <= -0.25;
        if(spread){ o.next = { spx: -1, tech: -1, btc: -1, bond: 1 }; o.nextWhy = tr('BB +50 bp และ BBB +25 bp ขึ้นไปใน 1 เดือน: ความเสี่ยงลามจากบริษัทอ่อนไปบริษัทแข็ง', 'BB up 50 bp and BBB up 25 bp or more in a month: stress spreading from weak to strong companies'); }
        else if(ease){ o.next = { spx: 1, tech: 1, btc: 1, bond: -1 }; o.nextWhy = tr('BB และ BBB แคบลงพร้อมกันใน 1 เดือน: บริษัทกลับมากู้ง่ายขึ้น', 'BB and BBB both narrowed over the month: borrowing is getting easier'); }
        else if((isNum(ccc.ch) && ccc.ch >= 1) || (isNum(b.ch) && b.ch >= 0.75)) o.nextWhy = tr('CCC หรือ B ถ่างแรง แต่ BB และ BBB ยังไม่ตาม: ตึงเฉพาะกลุ่มอ่อนแอ ยังไม่ลาม', 'CCC or B widened sharply but BB and BBB have not followed: tight in weak companies only');
        else o.nextWhy = isNum(bb.ch) ? tr('ไม่มีกลุ่มไหนถ่างแรงใน 1 เดือน', 'no group widened sharply in a month') : tr('ยังไม่มีค่าย้อนหลัง 1 เดือน', 'no 1-month history yet');
        return o;
      } },
    // เกณฑ์ตรงกับข้อความสรุปบนการ์ด (assess ใน js/bank-stocks.js: rel 5 จุด · dd 20% · KRE 15%)
    { key: 'banks', go: 'bankCard', name: tr('หุ้นธนาคารสหรัฐ (BKX)', 'US bank stocks (BKX)'),
      watch: { now: ['spx', 'tech', 'btc'], next: ['spx', 'tech', 'btc', 'bond'] },
      read(x){
        const below = isNum(x.ma) && x.v < x.ma;
        const o = { txt: 'BKX ' + x.v.toFixed(2) + (isNum(x.rel) ? tr(' · เทียบ S&P 1 เดือน ', ' · vs S&P 1 month ') + sgn(x.rel, 1) + tr(' จุด', ' pts') : '') };
        if(isNum(x.dd) && x.dd <= -20){ o.now = { spx: -1, tech: -1, btc: -1 }; o.nowWhy = tr('ต่ำกว่าจุดสูงสุด 1 ปีเกิน 20%: ตลาดกังวลเรื่องธนาคาร', 'more than 20% below the 1-year high: the market is worried about banks'); }
        else if(isNum(x.kre) && x.kre <= -15){ o.now = { spx: -1, tech: -1, btc: -1 }; o.nowWhy = tr('ธนาคารภูมิภาค (KRE) ลง 15% ขึ้นไปใน 1 เดือน: คล้ายช่วงแบงก์ล้มปี 2023', 'regional banks (KRE) down 15% or more in a month: like the 2023 bank failures'); }
        else if(below){ o.now = { spx: -1, tech: -1, btc: -1 }; o.nowWhy = tr('อยู่ใต้เส้นเฉลี่ย 200 วัน: แนวโน้มหุ้นธนาคารอ่อน', 'below the 200-day average: banks are in a weak trend'); }
        else if(isNum(x.ma)){ o.now = { spx: 1 }; o.nowWhy = tr('อยู่เหนือเส้นเฉลี่ย 200 วัน: ธนาคารแข็งแรง ปล่อยกู้ได้ปกติ', 'above the 200-day average: banks are healthy and lending normally'); }
        else o.nowWhy = tr('ยังไม่มีเส้นเฉลี่ย 200 วัน', 'no 200-day average yet');
        if(isNum(x.rel) && x.rel <= -5){ o.next = { spx: -1, tech: -1, btc: -1, bond: 1 }; o.nextWhy = tr('แพ้ S&P 500 ตั้งแต่ 5 จุดขึ้นไปใน 1 เดือน: หุ้นธนาคารมักร่วงก่อนตอนตลาดเริ่มกลัว', 'lagging the S&P 500 by 5 points or more in a month: banks often fall first when fear starts'); }
        else if(isNum(x.rel) && x.rel >= 5){ o.next = { spx: 1, tech: 1, btc: 1, bond: -1 }; o.nextWhy = tr('ชนะ S&P 500 ตั้งแต่ 5 จุดขึ้นไปใน 1 เดือน: ตลาดมั่นใจในเศรษฐกิจ', 'beating the S&P 500 by 5 points or more in a month: confidence in the economy'); }
        else o.nextWhy = isNum(x.rel) ? tr('วิ่งพอ ๆ กับตลาดใน 1 เดือน', 'moving with the market this month') : tr('ยังไม่มีค่าย้อนหลัง 1 เดือน', 'no 1-month history yet');
        return o;
      } },
    { key: 'auction', go: 'auctionCard', name: tr('ผลประมูลพันธบัตรสหรัฐ', 'US Treasury auctions'),
      watch: { now: ['bond', 'spx', 'tech', 'gold', 'btc'], next: [] },
      read(x){
        const L = x.latest;
        const o = { txt: tr('คะแนนเฉลี่ย 30 วัน ', '30-day average score ') + sgn(x.v, 1) + (isNum(x.n) ? tr(' (' + x.n + ' รอบ)', ' (' + x.n + ' auctions)') : '')
          + (L && isNum(L.btc) ? tr(' · ล่าสุด ' + L.years + ' ปี ยื่นซื้อ ', ' · latest ' + L.years + 'Y bid-to-cover ') + L.btc.toFixed(2) + tr(' เท่า', 'x') : '') };
        if(x.v >= 1){ o.now = { bond: 1, spx: 1, tech: 1, gold: 1, btc: 1 }; o.nowWhy = tr('คนแย่งซื้อพันธบัตรสหรัฐ: ดอกเบี้ยระยะยาวมีแรงกดลง', 'strong demand for US bonds: long-term rates lean lower'); }
        else if(x.v <= -1){ o.now = { bond: -1, spx: -1, tech: -1, gold: -1, btc: -1 }; o.nowWhy = tr('คนซื้อพันธบัตรสหรัฐน้อยกว่าปกติ: ดอกเบี้ยระยะยาวถูกดันขึ้น', 'weak demand for US bonds: long-term rates pushed up'); }
        else o.nowWhy = tr('คนซื้อตามปกติ ไม่กดหรือดันดอกเบี้ยชัดเจน', 'normal demand, no clear push on rates');
        return o;
      } },
    { key: 'val', go: 'mkCape', name: tr('มูลค่าหุ้น (CAPE · Buffett)', 'Stock valuation (CAPE · Buffett)'),
      watch: { now: ['spx', 'tech'], next: [] },
      read(x){
        const bad = (x.cape >= 30 ? 1 : 0) + (x.buf >= 150 ? 1 : 0), good = (isNum(x.cape) && x.cape < 20 ? 1 : 0) + (isNum(x.buf) && x.buf < 100 ? 1 : 0);
        const o = { txt: [isNum(x.cape) ? 'CAPE ' + x.cape.toFixed(1) : '', isNum(x.buf) ? 'Buffett ' + Math.round(x.buf) + '%' : ''].filter(Boolean).join(' · ') };
        if(bad > good){ o.now = { spx: -1, tech: -1 }; o.nowWhy = tr('แพงมาก (CAPE 30 ขึ้นไป หรือ Buffett 150% ขึ้นไป)', 'very expensive (CAPE 30+ or Buffett 150%+)'); }
        else if(good > bad){ o.now = { spx: 1, tech: 1 }; o.nowWhy = tr('ใกล้ค่าเฉลี่ยหรือถูก (CAPE ต่ำกว่า 20 หรือ Buffett ต่ำกว่า 100%)', 'near average or cheap (CAPE under 20 or Buffett under 100%)'); }
        else o.nowWhy = tr('แพงกว่าค่าเฉลี่ย แต่ไม่ถึงโซนแพงมาก', 'above average, short of very expensive');
        return o;
      } },
    { key: 'breadth', go: 'mkSpxew', name: tr('ความกว้างตลาด (SPXEW)', 'Market breadth (SPXEW)'),
      watch: { now: [], next: ['spx'] },
      read(x){
        const o = { txt: sgn(x.v) + tr('% เทียบ S&P ใน 1 เดือน', '% vs S&P in 1 month') };
        if(x.v >= 0.5){ o.next = { spx: 1 }; o.nextWhy = tr('หุ้นส่วนใหญ่วิ่งดีกว่าดัชนี: ขาขึ้นแข็งแรง', 'the average stock is beating the index: a healthy rally'); }
        else if(x.v <= -1.5){ o.next = { spx: -1 }; o.nextWhy = tr('หุ้นส่วนใหญ่แพ้ดัชนี: ตลาดแคบ เปราะ', 'the average stock lags the index: a narrow, fragile market'); }
        else o.nextWhy = tr('ใกล้เคียงกัน', 'roughly even');
        return o;
      } },
    { key: 'sofr', go: 'mkSofr', name: 'SOFR − IORB',
      watch: { now: ['btc', 'tech', 'spx', 'usd'], next: [] },
      read(x){
        const o = { txt: sgn(Math.round(x.v), 0) + ' bp' };
        if(x.v > 5){ o.now = { btc: -1, tech: -1, spx: -1, usd: 1 }; o.nowWhy = tr('เกิน +5 bp: เงินสดในระบบตึง คนต้องการดอลลาร์', 'above +5 bp: cash is tight and dollars are in demand'); }
        else if(x.v < 0){ o.now = { btc: 1, tech: 1 }; o.nowWhy = tr('ติดลบ: เงินสดล้นระบบ', 'negative: plenty of cash in the system'); }
        else o.nowWhy = tr('0 ถึง +5 bp: เริ่มตึงเล็กน้อย', '0 to +5 bp: slightly tight');
        return o;
      } },
    { key: 'nl', go: 'mkNetLiq', name: tr('เงินในระบบจาก Fed', 'Fed net liquidity'),
      watch: { now: ['btc', 'spx', 'tech'], next: ['btc', 'spx', 'tech'] },
      read(x){
        const P = window.NL_PCT || 3, M = NL_4W;
        const bn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(Math.round(v)) + ' bn';
        const o = { txt: '$' + (x.v / 1000).toFixed(2) + ' tn' + (isNum(x.p13) ? tr(' · 3 เดือน ', ' · 3 months ') + sgn(x.p13, 1) + '%' : '') + (isNum(x.c4) ? tr(' · 4 สัปดาห์ ', ' · 4 weeks ') + bn(x.c4) : '') };
        if(isNum(x.p13) && x.p13 >= P){ o.now = { btc: 1, spx: 1, tech: 1 }; o.nowWhy = tr('3 เดือนเพิ่ม ' + P + '% ขึ้นไป: เงินไหลเข้าระบบ หนุนหุ้นและ BTC', 'up ' + P + '% or more in 3 months: money flowing in, supports stocks and BTC'); }
        else if(isNum(x.p13) && x.p13 <= -P){ o.now = { btc: -1, spx: -1, tech: -1 }; o.nowWhy = tr('3 เดือนลด ' + P + '% ขึ้นไป: เงินไหลออกจากระบบ กดดันหุ้นและ BTC', 'down ' + P + '% or more in 3 months: money flowing out, a headwind for stocks and BTC'); }
        else o.nowWhy = isNum(x.p13) ? tr('3 เดือนเปลี่ยนไม่ถึง ' + P + '%: ทรงตัว', 'changed less than ' + P + '% in 3 months: steady') : tr('ยังไม่มีค่าย้อนหลัง 3 เดือน', 'no 3-month history yet');
        if(isNum(x.c4) && x.c4 >= M){ o.next = { btc: 1, spx: 1, tech: 1 }; o.nextWhy = tr('4 สัปดาห์เพิ่ม $' + M + ' bn ขึ้นไป: เงินกำลังไหลเข้า', 'up $' + M + ' bn or more in 4 weeks: money is coming in'); }
        else if(isNum(x.c4) && x.c4 <= -M){ o.next = { btc: -1, spx: -1, tech: -1 }; o.nextWhy = tr('4 สัปดาห์ลด $' + M + ' bn ขึ้นไป: เงินกำลังไหลออก', 'down $' + M + ' bn or more in 4 weeks: money is leaving'); }
        else o.nextWhy = isNum(x.c4) ? tr('4 สัปดาห์ขยับไม่ถึง $' + M + ' bn', 'moved less than $' + M + ' bn in 4 weeks') : tr('ยังไม่มีค่าย้อนหลัง 4 สัปดาห์', 'no 4-week history yet');
        return o;
      } },
    { key: 'move', go: 'mkMove', name: tr('MOVE (ความผันผวนบอนด์)', 'MOVE (bond volatility)'),
      watch: { now: ['bond'], next: [] },
      read(x){
        const o = { txt: x.v.toFixed(0) };
        if(x.v >= 110){ o.now = { bond: -1 }; o.nowWhy = tr('110 ขึ้นไป: ตลาดบอนด์แกว่งแรง', '110 or more: the bond market is swinging hard'); }
        else if(x.v < 80){ o.now = { bond: 1 }; o.nowWhy = tr('ต่ำกว่า 80: ตลาดบอนด์สงบ', 'below 80: a calm bond market'); }
        else o.nowWhy = tr('80–110: ปกติ', '80–110: normal');
        return o;
      } },
    { key: 'dollar', go: 'mkDollar', name: tr('ดัชนีดอลลาร์', 'Dollar index'),
      watch: { now: [], next: ['usd', 'gold', 'btc'] },
      read(x){
        const o = { txt: x.v.toFixed(2) + tr(' · 1 เดือน ', ' · 1 month ') + sgn(x.pct, 1) + '%' };
        if(x.pct >= 1.5){ o.next = { usd: 1, gold: -1, btc: -1 }; o.nextWhy = tr('แข็งขึ้น 1.5% ขึ้นไปใน 1 เดือน: กดดันทองและ BTC', 'up 1.5% or more in a month: pressure on gold and BTC'); }
        else if(x.pct <= -1.5){ o.next = { usd: -1, gold: 1, btc: 1 }; o.nextWhy = tr('อ่อนลง 1.5% ขึ้นไปใน 1 เดือน: หนุนทองและ BTC', 'down 1.5% or more in a month: supports gold and BTC'); }
        else o.nextWhy = tr('ขยับไม่ถึง 1.5% ใน 1 เดือน', 'moved less than 1.5% in a month');
        return o;
      } },
    { key: 'usjp', go: 'mkUsJp10y', name: tr('ส่วนต่างยีลด์ US−ญี่ปุ่น 10 ปี', 'US−Japan 10Y spread'),
      watch: { now: [], next: ['usd', 'tech', 'btc'] },
      read(x){
        const o = { txt: x.v.toFixed(2) + '%' + tr(' · 1 เดือน ', ' · 1 month ') + sgn(x.ch) };
        if(x.ch <= -0.25){ o.next = { usd: -1, tech: -1, btc: -1 }; o.nextWhy = tr('แคบลงเร็ว: เสี่ยง carry trade เยนถูกปิด ขายสินทรัพย์เสี่ยง', 'narrowing fast: yen carry-trade unwind risk, selling of risk assets'); }
        else if(x.ch >= 0.25){ o.next = { usd: 1 }; o.nextWhy = tr('กว้างขึ้น: ดอลลาร์ได้เปรียบเยน', 'widening: the dollar gains on the yen'); }
        else o.nextWhy = tr('ทรงตัว', 'steady');
        return o;
      } },
    { key: 'score', go: 'scoreNumber', name: tr('คะแนนความน่าซื้อ BTC', 'BTC Buy Score'),
      watch: { now: ['btc'], next: [] },
      read(x){
        const o = { txt: x.v.toFixed(1) + ' / 10' };
        if(x.v >= 6.5){ o.now = { btc: 1 }; o.nowWhy = tr('6.5 ขึ้นไป: ถูกเมื่อเทียบกับประวัติ', '6.5 or more: cheap against history'); }
        else if(x.v < 4){ o.now = { btc: -1 }; o.nowWhy = tr('ต่ำกว่า 4: แพงเมื่อเทียบกับประวัติ', 'below 4: expensive against history'); }
        else o.nowWhy = tr('4–6.5: กลาง ๆ', '4–6.5: around fair value');
        return o;
      } },
    { key: 'dvol', go: 'dvolNum', name: tr('DVOL (VIX ของ BTC)', 'DVOL (BTC volatility)'),
      watch: { now: ['btc'], next: ['btc'] },
      read(x){
        const o = { txt: x.v.toFixed(1) + (isNum(x.ch) ? tr(' · 1 เดือน ', ' · 1 month ') + sgn(x.ch, 1) : '') };
        if(x.v >= 80){ o.now = { btc: -1 }; o.nowWhy = tr('80 ขึ้นไป: ตื่นตระหนก', '80 or more: panic'); }
        else o.nowWhy = tr('ต่ำกว่า 80: ไม่ตื่นตระหนก', 'below 80: no panic');
        if(isNum(x.ch) && x.ch <= -10){ o.next = { btc: 1 }; o.nextWhy = tr('ลง 10 จุดขึ้นไปใน 1 เดือน: ความกลัวคลาย', 'down 10 pts or more in a month: fear easing'); }
        else if(isNum(x.ch) && x.ch >= 10){ o.next = { btc: -1 }; o.nextWhy = tr('ขึ้น 10 จุดขึ้นไปใน 1 เดือน: ความกลัวเพิ่ม', 'up 10 pts or more in a month: fear building'); }
        else o.nextWhy = isNum(x.ch) ? tr('ขยับไม่ถึง 10 จุดใน 1 เดือน', 'moved less than 10 pts in a month') : tr('ยังไม่มีค่าย้อนหลัง 1 เดือน', 'no 1-month history yet');
        return o;
      } },
    { key: 'etf', go: 'etfNum', name: tr('เงินเข้า BTC ETF (5 วัน)', 'BTC ETF flow (5 days)'),
      watch: { now: ['btc'], next: [] },
      read(x){
        const o = { txt: (x.v > 0 ? '+' : x.v < 0 ? '−' : '') + '$' + Math.round(Math.abs(x.v)).toLocaleString('en-US') + 'M' };
        if(x.v >= 500){ o.now = { btc: 1 }; o.nowWhy = tr('ไหลเข้า $500M ขึ้นไป', 'inflow of $500M or more'); }
        else if(x.v <= -500){ o.now = { btc: -1 }; o.nowWhy = tr('ไหลออก $500M ขึ้นไป', 'outflow of $500M or more'); }
        else o.nowWhy = tr('เข้าออกไม่ถึง $500M', 'less than $500M either way');
        return o;
      } },
    { key: 'gex', go: 'gexTotal', name: tr('Gamma ของ dealer (GEX)', 'Dealer gamma (GEX)'),
      watch: { now: ['btc'], next: [] },
      read(x){
        const o = { txt: x.total >= 0 ? tr('บวก', 'positive') : tr('ลบ', 'negative') };
        if(x.total < 0){ o.now = { btc: -1 }; o.nowWhy = tr('ลบ: dealer เร่งการแกว่ง ราคาวิ่งแรงได้ง่าย', 'negative: dealers amplify moves, price can swing hard'); }
        else o.nowWhy = tr('บวก: dealer ช่วยหน่วงการแกว่ง', 'positive: dealers damp moves');
        return o;
      } },
    // เกณฑ์เดียวกับสีบนการ์ด Pi Cycle Top (js/btc-onchain.js PI_ZONES) · เตือนได้แค่ตอนราคาร้อนแรง จึงโหวตได้แค่ −1
    { key: 'pi', go: 'ocPiPanel', name: 'Pi Cycle Top',
      watch: { now: ['btc'], next: [] },
      read(x){
        const p = Math.round(x.v * 100), ch = isNum(x.ch) ? Math.round(x.ch * 100) : null;
        const o = { txt: tr('เส้น 111 วัน = ', '111-day line = ') + p + tr('% ของเส้นยาว', '% of the long line') + (ch == null ? '' : tr(' · 1 เดือน ', ' · 1 month ') + (ch > 0 ? '+' : ch < 0 ? '−' : '±') + Math.abs(ch) + tr(' จุด', ' pts')) };
        if(isNum(x.sinceCross) && x.sinceCross <= 90){ o.now = { btc: -1 }; o.nowWhy = tr('เส้น 111 วันแตะเส้นยาวใน 3 เดือนล่าสุด: ในอดีตราคาขึ้นสูงสุดแล้วร่วงหนักทุกครั้ง', 'the 111-day line reached the long line within 3 months: every past time, the price peaked and then fell hard'); }
        else if(x.v >= 0.9){ o.now = { btc: -1 }; o.nowWhy = tr('90% ขึ้นไป: ใกล้แตะ ราคาร้อนแรงเหมือนช่วงก่อนร่วงหนักในอดีต', '90% or more: close to touching, as hot as before past big falls'); }
        else o.nowWhy = x.v >= 0.75 ? tr('75–90%: ราคาเริ่มร้อนแรง ยังไม่เตือน', '75–90%: heating up, no warning yet') : tr('ต่ำกว่า 75%: ราคายังไม่ร้อนแรง ไม่มีสัญญาณเตือน', 'below 75%: not overheated, no warning');
        return o;
      } },
    { key: 'cot', go: 'cotPanel', name: tr('กองทุนระยะยาวใน CME (COT)', 'Asset managers on CME (COT)'),
      watch: { now: ['btc'], next: [] },
      read(x){
        const P = COT_PCT, btc = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.round(Math.abs(v)).toLocaleString('en-US') + ' BTC';
        const o = { txt: (isNum(x.am) ? tr('ถือซื้อสุทธิ ', 'net long ') + btc(x.am) + ' · ' : '') + tr('3 เดือน ', '3 months ') + sgn(x.pct, 1) + tr('% ของสัญญาทั้งหมด', '% of all contracts') };
        if(x.pct >= P){ o.now = { btc: 1 }; o.nowWhy = tr('3 เดือนเพิ่มการถือซื้อ ' + P + '% ของสัญญาทั้งหมดขึ้นไป: กองทุนระยะยาวกำลังซื้อเพิ่ม ในอดีตราคา 3 เดือนต่อมาขึ้นบ่อยกว่าปกติ', 'added ' + P + '% or more of all contracts in 3 months: long-term funds are buying more; in the past the price rose more often than usual over the next 3 months'); }
        else if(x.pct <= -P){ o.now = { btc: -1 }; o.nowWhy = tr('3 เดือนลดการถือซื้อ ' + P + '% ของสัญญาทั้งหมดขึ้นไป: กองทุนระยะยาวกำลังถอย ในอดีตราคา 3 เดือนต่อมาขึ้นน้อยกว่าปกติ', 'cut ' + P + '% or more of all contracts in 3 months: long-term funds are pulling back; in the past the price rose less often than usual over the next 3 months'); }
        else o.nowWhy = tr('3 เดือนเปลี่ยนไม่ถึง ' + P + '% ของสัญญาทั้งหมด: ถือราวเดิม', 'changed less than ' + P + '% of all contracts in 3 months: holding about the same');
        return o;
      } },
    { key: 'stable', go: 'stableNum', name: tr('มูลค่า stablecoin', 'Stablecoin supply'),
      watch: { now: [], next: ['btc'] },
      read(x){
        const o = { txt: isNum(x.p30) ? tr('30 วัน ', '30 days ') + sgn(x.p30, 1) + '%' : isNum(x.p7) ? tr('7 วัน ', '7 days ') + sgn(x.p7, 1) + '%' : '' };
        if(x.key === 'in'){ o.next = { btc: 1 }; o.nextWhy = tr('โตขึ้น: เงินใหม่เข้าโลกคริปโต', 'growing: new money entering crypto'); }
        else if(x.key === 'out'){ o.next = { btc: -1 }; o.nextWhy = tr('หดตัว: เงินสดไหลออกจากคริปโต', 'shrinking: cash leaving crypto'); }
        else o.nextWhy = tr('ทรงตัว', 'flat');
        return o;
      } }
  ];

  // สีของช่อง: net = จำนวน +1 ลบ −1 · n = ตัวชี้วัดที่มีข้อมูลและดูช่องนี้
  //  เขียวเข้ม/แดงเข้ม = ห่างกัน 2 เสียงขึ้นไป และอย่างน้อย 30% ของ n · เขียวอ่อน/แดงอ่อน = ห่างกัน 1 เสียง
  //  วงกลมกลวง = เสียงเท่ากันหรือไม่มีใครชี้ทาง · ขีด = ยังไม่มีตัวชี้วัดที่มีข้อมูลเลย
  function tilt(up, down, n){
    if(!n) return 'na';
    const net = up - down;
    if(Math.abs(net) >= 2 && Math.abs(net) / n >= 0.3) return net > 0 ? 'ow2' : 'uw2';
    if(net >= 1) return 'ow1';
    if(net <= -1) return 'uw1';
    return up || down ? 'mix' : 'flat';
  }
  function compute(G){
    const s = normalize(G);
    const cells = {};
    ASSETS.forEach((a) => { cells[a.k] = { now: [], next: [] }; });
    let used = 0;
    const readings = [];
    RULES.forEach((r) => {
      if(!s[r.key]) return;
      let o;
      try{ o = r.read(s[r.key]); }catch(e){ return; }
      if(!o) return;
      used++;
      readings.push({ key: r.key, go: r.go, name: r.name, txt: o.txt, now: o.now || {}, next: o.next || {}, nowWhy: o.nowWhy || '', nextWhy: o.nextWhy || '',
        date: s[r.key]._date || null, rel: s[r.key]._rel || null, pub: s[r.key]._pub || null, pubKind: s[r.key]._pubKind || null });
      ['now', 'next'].forEach((col) => {
        r.watch[col].forEach((k) => {
          const d = (o[col] && o[col][k]) || 0;
          cells[k][col].push({ key: r.key, go: r.go, name: r.name, txt: o.txt, d, why: o[col + 'Why'] || '' });
        });
      });
    });
    const rows = ASSETS.map((a) => {
      const out = { asset: a };
      ['now', 'next'].forEach((col) => {
        const list = cells[a.k][col];
        const up = list.filter((v) => v.d > 0).length, down = list.filter((v) => v.d < 0).length;
        out[col] = { list, up, down, n: list.length, tilt: tilt(up, down, list.length) };
      });
      return out;
    });
    return { rows, used, total: RULES.length, readings };
  }

  // ---------- วาด ----------
  const TILT_LABEL = {
    ow2: tr('ให้น้ำหนักมาก', 'Overweight'), ow1: tr('เอียงไปทางเพิ่ม', 'Lean overweight'),
    uw2: tr('ให้น้ำหนักน้อย', 'Underweight'), uw1: tr('เอียงไปทางลด', 'Lean underweight'),
    mix: tr('สัญญาณขัดกัน', 'Mixed signals'), flat: tr('ยังไม่ชี้ทาง', 'No clear signal'), na: tr('ยังไม่มีข้อมูล', 'No data yet')
  };
  const pos = (t) => t === 'ow1' || t === 'ow2', neg = (t) => t === 'uw1' || t === 'uw2';
  function dotHtml(c){
    const t = c.tilt;
    const tally = t === 'na' ? '' : '<small class="al-tally">' + (c.up ? '<b class="g">▲' + c.up + '</b>' : '') + (c.down ? '<b class="r">▼' + c.down + '</b>' : '') + (!c.up && !c.down ? '<b>0</b>' : '') + '<span>/' + c.n + '</span></small>';
    return '<span class="al-dot ' + t + '" title="' + esc(TILT_LABEL[t]) + '">' + (t === 'na' ? '–' : '') + '</span>' + tally;
  }
  function driverHtml(v){
    const cls = v.d > 0 ? 'g' : v.d < 0 ? 'r' : 'z';
    return '<li class="' + cls + '"><span class="al-mk">' + (v.d > 0 ? '▲' : v.d < 0 ? '▼' : '•') + '</span><span class="al-dv">'
      + '<button type="button" class="al-go" data-go="' + esc(v.go) + '">' + esc(v.name) + '</button> <em>' + esc(v.txt) + '</em>'
      + (v.why ? '<span class="al-why">' + esc(v.why) + '</span>' : '') + '</span></li>';
  }
  function colHtml(title, c){
    const order = (v) => (v.d ? 0 : 1);
    const list = c.list.slice().sort((a, b) => order(a) - order(b));
    return '<div class="al-dcol"><div class="al-dh"><span class="al-dot sm ' + c.tilt + '"></span>' + esc(title) + ' · <b>' + esc(TILT_LABEL[c.tilt]) + '</b></div>'
      + (list.length ? '<ul>' + list.map(driverHtml).join('') + '</ul>' : '<div class="muted al-none">' + esc(tr('ไม่มีตัวชี้วัดที่ดูช่องนี้ หรือยังโหลดไม่เสร็จ', 'No indicator covers this cell, or it is still loading')) + '</div>') + '</div>';
  }
  function summaryHtml(res){
    const nm = (r) => r.asset.name;
    const up = res.rows.filter((r) => pos(r.now.tilt)).map(nm), dn = res.rows.filter((r) => neg(r.now.tilt)).map(nm);
    const flips = res.rows.filter((r) => (pos(r.now.tilt) && neg(r.next.tilt)) || (neg(r.now.tilt) && pos(r.next.tilt))
      || (!pos(r.now.tilt) && !neg(r.now.tilt) && (pos(r.next.tilt) || neg(r.next.tilt))));
    const bits = [];
    if(up.length) bits.push('<span class="al-sum g">' + esc(tr('เอียงเข้า', 'Lean in')) + '</span> ' + esc(up.join(', ')));
    if(dn.length) bits.push('<span class="al-sum r">' + esc(tr('เอียงออก', 'Lean out')) + '</span> ' + esc(dn.join(', ')));
    if(flips.length) bits.push('<span class="al-sum c">' + esc(tr('กำลังเปลี่ยน', 'Shifting')) + '</span> ' + flips.map((r) => esc(nm(r)) + ' → ' + (pos(r.next.tilt) ? '<b class="g">' + esc(tr('เพิ่ม', 'up')) + '</b>' : '<b class="r">' + esc(tr('ลด', 'down')) + '</b>')).join(', '));
    if(!bits.length) bits.push(esc(tr('ยังไม่มีสินทรัพย์ไหนที่ตัวชี้วัดส่วนใหญ่ชี้ไปทางเดียวกัน', 'No asset has most indicators pointing the same way yet')));
    return bits.join('<span class="al-sep">·</span>');
  }
  let open = null, last = null;
  function render(){
    const box = el('allocTable'); if(!box) return;
    const res = compute(window.GI_SIG);
    last = res;
    try{ if(window.giAlertsSeen) window.giAlertsSeen(res); }catch(e){}
    const head = '<div class="al-row al-head"><span></span>'
      + '<span class="al-col now"><b>' + esc(tr('ตอนนี้', 'Now')) + '</b><small>' + esc(tr('จากระดับวันนี้', "today's levels")) + '</small></span>'
      + '<span class="al-col next"><b>' + esc(tr('กำลังเปลี่ยนไปทาง', 'Shifting toward')) + '</b><small>' + esc(tr('จากทิศทาง 1 เดือน', '1-month direction')) + '</small></span></div>';
    const rows = res.rows.map((r) => {
      const k = r.asset.k, isOpen = open === k;
      return '<div class="al-item' + (isOpen ? ' open' : '') + '" data-k="' + k + '">'
        + '<button type="button" class="al-row" aria-expanded="' + isOpen + '" aria-controls="alD_' + k + '">'
        + '<span class="al-name"><svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[k] + '</svg><span><b>' + esc(r.asset.name) + '</b><small>' + esc(r.asset.sub) + '</small></span><i class="al-chev" aria-hidden="true"></i></span>'
        + '<span class="al-cell now">' + dotHtml(r.now) + '</span><span class="al-cell next">' + dotHtml(r.next) + '</span></button>'
        + '<div class="al-detail" id="alD_' + k + '"' + (isOpen ? '' : ' hidden') + '>' + colHtml(tr('ตอนนี้', 'Now'), r.now) + colHtml(tr('กำลังเปลี่ยนไปทาง', 'Shifting toward'), r.next) + '</div></div>';
    }).join('');
    box.innerHTML = head + rows;
    const sum = el('allocSummary'); if(sum) sum.innerHTML = res.used ? summaryHtml(res) : esc(tr('กำลังรอตัวชี้วัดโหลด…', 'Waiting for the indicators to load…'));
    const cov = el('allocCoverage');
    if(cov) cov.textContent = tr('อ่านจากตัวชี้วัด ' + res.used + ' จาก ' + res.total + ' ตัว', 'Reading ' + res.used + ' of ' + res.total + ' indicators')
      + (res.used < res.total ? tr(' · ที่เหลือยังโหลดไม่เสร็จหรือดึงไม่ได้', ' · the rest are still loading or unavailable') : '')
      + tr(' · คำนวณ ', ' · computed ') + new Date().toLocaleTimeString(window.GI_LOCALE || 'th-TH', { hour: '2-digit', minute: '2-digit' });
  }
  let timer = null;
  function update(){ if(timer) return; timer = setTimeout(function(){ timer = null; try{ render(); }catch(e){ console.warn('[alloc]', e); } }, 80); }
  window.giAllocUpdate = update;

  // แตะแถว = เปิด/ปิดรายละเอียด · แตะชื่อตัวชี้วัด = ไปที่การ์ดของมัน (สลับแท็บให้ถ้าอยู่แท็บอื่น)
  (function(){
    const box = el('allocTable'); if(!box || !box.addEventListener) return;
    box.addEventListener('click', function(e){
      const t = e.target;
      const go = t && t.closest ? t.closest('.al-go') : null;
      if(go){
        const n = el(go.dataset.go); if(!n) return;
        const page = n.closest ? n.closest('.tabpage') : null;
        if(page && !page.classList.contains('active')){
          const b = document.querySelector('.tabbtn[data-tab="' + page.id + '"]'); if(b) b.click();
        }
        setTimeout(function(){
          const card = (n.closest && (n.closest('.metric') || n.closest('.sl-tile') || n.closest('.panel') || n.closest('.card'))) || n;
          card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          card.classList.add('flash'); setTimeout(function(){ card.classList.remove('flash'); }, 1600);
        }, 60);
        return;
      }
      const row = t && t.closest ? t.closest('.al-row') : null;
      if(!row || row.classList.contains('al-head')) return;
      const k = row.parentNode && row.parentNode.dataset ? row.parentNode.dataset.k : null; if(!k) return;
      open = open === k ? null : k;
      render();
    });
  })();

  window.__allocTest = { pubAt, etMs, normalize, compute, tilt, RULES, ASSETS, monthAgo, TILT_LABEL };
  update();
})();
