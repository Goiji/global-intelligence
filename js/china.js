// 🇨🇳 แท็บเศรษฐกิจจีน — การ์ดตัวชี้วัดจีน สร้างจากข้อมูล /.netlify/functions/china (Investing.com + Yahoo)
// โหลดครั้งแรกตอนเปิดแท็บ (window.chinaActivate) · หน้าตาการ์ดเหมือนหน้าภาพรวม (.metric + กราฟเล็ก + ปุ่ม TradingView)
// กราฟเล็กของแต่ละการ์ดใช้ข้อมูลชุดเดียวกับตัวเลขบนการ์ด และปุ่ม TradingView เปิดกราฟตัวเดียวกัน (เช็คค่าแล้ว 25 ธ.ค. 2026)
(function(){
  'use strict';
  const tr = window.tr || function(th){ return th; };
  const EN = window.GI_LANG === 'en';
  const el = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
  const ok = (x) => typeof x === 'number' && isFinite(x);
  const MONTHS = EN ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
                    : ['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
  function month(d){ const m = /^(\d{4})-(\d{2})/.exec(String(d || '')); return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : String(d || ''); }
  function day(d){ const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] : String(d || ''); }
  function monthShort(d){ const m = /^(\d{2})(\d{2})-(\d{2})/.exec(String(d || '')); return m ? MONTHS[+m[3] - 1] + ' ' + m[2] : String(d || ''); }
  function quarter(d){ const m = /^(\d{4})-(\d{2})/.exec(String(d || '')); return m ? 'Q' + (Math.floor((+m[2] - 1) / 3) + 1) + ' ' + m[1] : String(d || ''); }
  function signed(v, dec){ const t = Math.abs(v).toFixed(dec); return (/^0\.?0*$/.test(t) ? '' : v > 0 ? '+' : '−') + t; }
  const pctS = (v, d) => signed(v, d == null ? 1 : d) + '%';
  const num = (v, d) => (+v).toLocaleString(EN ? 'en-US' : 'th-TH', { minimumFractionDigits: d, maximumFractionDigits: d });

  // ผลการอ่านค่า → สี + ข้อความสั้น ภาษาง่าย (สีเดียวกับตัวเลขใหญ่และเส้นกราฟเล็ก)
  const ACC = { '🟢': 'var(--good)', '🟡': 'var(--warn)', '🔴': 'var(--bad)' };
  const V = (dot, th, en) => ({ dot, accent: ACC[dot], label: tr(th, en) });
  const TONE = { 'var(--good)': 'tone-good', 'var(--bad)': 'tone-bad', 'var(--warn)': 'tone-warn' };

  const verdicts = {
    pmi: (v) => v >= 51 ? V('🟢', 'ขยายตัวดี', 'Solid expansion')
      : v >= 50 ? V('🟡', 'ขยายตัวเล็กน้อย (เส้นแบ่ง 50)', 'Barely expanding (50 = dividing line)')
      : V('🔴', 'หดตัว (ต่ำกว่า 50)', 'Contracting (below 50)'),
    gdp: (v) => v >= 5 ? V('🟢', 'โตถึงเป้าราว 5% ของรัฐบาล', 'At the government\'s ~5% target')
      : v >= 4 ? V('🟡', 'โตต่ำกว่าเป้าเล็กน้อย', 'A little below target')
      : V('🔴', 'โตช้า ต่ำกว่าเป้ามาก', 'Slow growth, well below target'),
    ip: (v) => v >= 5 ? V('🟢', 'โรงงานผลิตเพิ่มดี', 'Factories producing more')
      : v >= 3 ? V('🟡', 'ผลิตเพิ่มช้าลง', 'Output growing slowly')
      : V('🔴', 'การผลิตแทบไม่โต', 'Output barely growing'),
    retail: (v) => v >= 5 ? V('🟢', 'คนจีนใช้จ่ายคึกคัก', 'Chinese shoppers spending freely')
      : v >= 2 ? V('🟡', 'ใช้จ่ายโตช้า', 'Spending growing slowly')
      : V('🔴', 'คนจีนใช้จ่ายน้อย ระวังเงินในกระเป๋า', 'Weak spending: households holding back'),
    unemp: (v) => v <= 5.2 ? V('🟢', 'คนว่างงานปกติ', 'Normal unemployment')
      : v <= 5.5 ? V('🟡', 'คนว่างงานสูงขึ้น', 'Unemployment edging up')
      : V('🔴', 'คนว่างงานสูง', 'High unemployment'),
    trade: (v) => v >= 5 ? V('🟢', 'โตดี', 'Growing well')
      : v >= 0 ? V('🟡', 'โตน้อย', 'Growing a little')
      : V('🔴', 'ลดลงจากปีก่อน', 'Lower than a year ago'),
    cpi: (v) => v < 0 ? V('🔴', 'ของถูกลง (เงินฝืด) คนไม่ค่อยซื้อ', 'Prices falling (deflation): weak demand')
      : v < 1 ? V('🟡', 'เงินเฟ้อต่ำมาก ความต้องการซื้อยังอ่อน', 'Very low inflation: demand still soft')
      : v <= 3 ? V('🟢', 'เงินเฟ้อปกติ', 'Normal inflation')
      : V('🟡', 'เงินเฟ้อสูงกว่าเป้า 3%', 'Above the 3% target'),
    ppi: (v) => v <= -2 ? V('🔴', 'ราคาหน้าโรงงานลดหนัก โรงงานกำไรบาง ของส่งออกถูก', 'Factory prices falling fast: thin margins, cheap exports')
      : v < 0 ? V('🟡', 'ราคาหน้าโรงงานลดลงเล็กน้อย', 'Factory prices slightly lower')
      : v <= 4 ? V('🟢', 'ราคาหน้าโรงงานขึ้นปกติ', 'Factory prices rising normally')
      : V('🟡', 'ราคาหน้าโรงงานขึ้นเร็ว ของส่งออกจีนแพงขึ้น', 'Factory prices rising fast: Chinese exports getting dearer'),
    loans: (v, ya) => !ok(ya) ? V('🟡', 'ยังไม่มีเดือนเดียวกันของปีก่อนให้เทียบ', 'No same month last year to compare')
      : v >= ya ? V('🟢', 'ปล่อยกู้มากกว่าเดือนเดียวกันปีก่อน', 'More lending than the same month last year')
      : V('🔴', 'ปล่อยกู้น้อยกว่าเดือนเดียวกันปีก่อน', 'Less lending than the same month last year'),
    lpr: (v, ya) => !ok(ya) || Math.abs(v - ya) < 0.001 ? V('🟡', 'คงดอกเบี้ยมา 12 เดือน', 'Unchanged for 12 months')
      : v < ya ? V('🟢', 'ลดดอกเบี้ยใน 12 เดือน หนุนเศรษฐกิจ', 'Cut in the past 12 months: supports growth')
      : V('🔴', 'ขึ้นดอกเบี้ยใน 12 เดือน', 'Raised in the past 12 months'),
    house: (v) => v >= 0 ? V('🟢', 'ราคาบ้านใหม่สูงกว่าปีก่อน', 'New home prices above a year ago')
      : v > -3 ? V('🟡', 'ราคาบ้านใหม่ยังลดลง', 'New home prices still falling')
      : V('🔴', 'ราคาบ้านใหม่ลดลงหนัก', 'New home prices falling hard'),
    fai: (v) => v >= 3 ? V('🟢', 'การลงทุนโตดี', 'Investment growing well')
      : v >= 0 ? V('🟡', 'การลงทุนโตน้อย', 'Investment growing a little')
      : V('🔴', 'การลงทุนหดตัว', 'Investment shrinking'),
    stock: (ch) => !ok(ch) ? V('🟡', 'ยังไม่มีข้อมูล 1 เดือน', 'No 1-month data') : ch >= 3 ? V('🟢', 'ขึ้นแรง', 'Up strongly')
      : ch <= -3 ? V('🔴', 'ลงแรง', 'Down sharply') : V('🟡', 'ทรงตัว', 'Steady'),
    cny: (ch) => !ok(ch) ? V('🟡', 'ยังไม่มีข้อมูล 1 เดือน', 'No 1-month data') : ch <= -1 ? V('🟢', 'หยวนแข็งขึ้น', 'Yuan stronger')
      : ch >= 1 ? V('🔴', 'หยวนอ่อนลง', 'Yuan weaker') : V('🟡', 'หยวนทรงตัว', 'Yuan steady'),
    copper: (ch) => !ok(ch) ? V('🟡', 'ยังไม่มีข้อมูล 1 เดือน', 'No 1-month data') : ch >= 5 ? V('🟢', 'ขึ้นแรง ความต้องการโลหะสูง', 'Up strongly: strong metal demand')
      : ch <= -5 ? V('🔴', 'ลงแรง ความต้องการโลหะอ่อน', 'Down sharply: weak metal demand') : V('🟡', 'ทรงตัว', 'Steady')
  };

  const TV = (s, iv) => 'https://www.tradingview.com/chart/?symbol=' + encodeURIComponent(s) + (iv ? '&interval=' + iv : '');
  const INV = (slug) => 'https://www.investing.com/economic-calendar/' + slug;
  const tvLink = (url) => '<a class="tv-btn" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><span>' + tr('เปิดใน TradingView ↗', 'Open in TradingView ↗') + '</span></a>';
  const invLink = (url) => '<a class="tv-btn" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"><span>' + tr('ดูประวัติใน Investing.com ↗', 'History on Investing.com ↗') + '</span></a>';

  // การ์ดทั้งหมด จัดเป็นหมวด · tip = [หัวข้อ+ความหมาย, วิธีอ่าน, สีบนการ์ด] (ไทย, English) · แยกบรรทัดด้วย ' · '
  const GROUPS = [
    { id: 'cnMarkets', th: '📈 ตลาดจีน', en: '📈 China markets', cards: [
      { key: 'sse', kind: 'market', th: 'ดัชนีหุ้นเซี่ยงไฮ้', en: 'Shanghai Composite', link: tvLink(TV('SSE:000001')), dec: 2, v: 'stock',
        tip: [['ดัชนีหุ้นเซี่ยงไฮ้ (SSE Composite)', 'หุ้นทุกตัวในตลาดเซี่ยงไฮ้ เป็นหุ้นจีนที่ซื้อขายเป็นเงินหยวน คนในประเทศเทรดเป็นหลัก'],
              ['อ่านค่า', 'ขึ้น = คนจีนมั่นใจเศรษฐกิจขึ้น หรือรัฐบาลอัดเงินช่วย · ลง = กังวลเศรษฐกิจ'],
              ['สีบนการ์ด', '🟢 ขึ้น 3% ขึ้นไปใน 1 เดือน · 🟡 ขยับไม่ถึง 3% · 🔴 ลง 3% ขึ้นไปใน 1 เดือน']],
        tipEn: [['Shanghai Composite (SSE)', 'every stock listed in Shanghai, traded in yuan, mostly by local investors'],
              ['How to read it', 'up = more confidence in the economy or government support · down = worry about the economy'],
              ['Colours on the card', '🟢 up 3% or more over a month · 🟡 moved less than 3% · 🔴 down 3% or more over a month']] },
      { key: 'hsi', kind: 'market', th: 'ดัชนีหุ้นฮั่งเส็ง (ฮ่องกง)', en: 'Hang Seng (Hong Kong)', link: tvLink(TV('HSI:HSI')), dec: 0, v: 'stock',
        tip: [['ดัชนีฮั่งเส็ง', 'หุ้นใหญ่ในตลาดฮ่องกง เช่น Tencent, Alibaba, HSBC ซื้อขายเป็นเงินฮ่องกงดอลลาร์ นักลงทุนต่างชาติใช้ลงทุนจีนเป็นหลัก'],
              ['อ่านค่า', 'ไวต่อมุมมองของต่างชาติต่อจีน และมักขยับไปทางเดียวกับหุ้นเอเชีย รวมถึงไทย'],
              ['สีบนการ์ด', '🟢 ขึ้น 3% ขึ้นไปใน 1 เดือน · 🟡 ขยับไม่ถึง 3% · 🔴 ลง 3% ขึ้นไปใน 1 เดือน']],
        tipEn: [['Hang Seng Index', 'the big Hong Kong stocks such as Tencent, Alibaba and HSBC, traded in HK dollars; the main way foreigners invest in China'],
              ['How to read it', 'follows what foreign investors think of China, and often moves with Asian stocks, Thailand included'],
              ['Colours on the card', '🟢 up 3% or more over a month · 🟡 moved less than 3% · 🔴 down 3% or more over a month']] },
      { key: 'cny', kind: 'market', th: 'ค่าเงินหยวน (หยวนต่อ 1 ดอลลาร์)', en: 'Yuan (CNY per US dollar)', link: tvLink(TV('FX_IDC:USDCNY')), dec: 4, v: 'cny', upIsBad: true,
        tip: [['USD/CNY', 'ต้องใช้กี่หยวนแลก 1 ดอลลาร์สหรัฐ ธนาคารกลางจีนคุมให้ขยับในกรอบแคบ ๆ ทุกวัน'],
              ['อ่านค่า', 'ตัวเลขลดลง = หยวนแข็ง เงินไหลเข้าจีน · ตัวเลขเพิ่มขึ้น = หยวนอ่อน มักลากค่าเงินเอเชียอ่อนตาม'],
              ['สีบนการ์ด', '🟢 หยวนแข็งขึ้น 1% ขึ้นไปใน 1 เดือน · 🟡 ขยับไม่ถึง 1% · 🔴 หยวนอ่อนลง 1% ขึ้นไปใน 1 เดือน']],
        tipEn: [['USD/CNY', 'how many yuan buy one US dollar; China\'s central bank keeps it in a narrow daily band'],
              ['How to read it', 'number falling = stronger yuan, money flowing into China · number rising = weaker yuan, often drags other Asian currencies down'],
              ['Colours on the card', '🟢 yuan 1% or more stronger over a month · 🟡 moved less than 1% · 🔴 yuan 1% or more weaker over a month']] },
      { key: 'copper', kind: 'market', th: 'ราคาทองแดง ($ ต่อปอนด์)', en: 'Copper ($ per pound)', link: tvLink(TV('COMEX:HG1!')), dec: 2, v: 'copper', prefix: '$',
        tip: [['ทองแดงฟิวเจอร์ส COMEX', 'จีนใช้ทองแดงราวครึ่งหนึ่งของโลก (สายไฟ บ้าน รถไฟฟ้า) ราคาจึงบอกความต้องการของจีนได้ดี'],
              ['อ่านค่า', 'ขึ้น = โรงงานและการก่อสร้างในจีนต้องการมากขึ้น · ลง = ความต้องการอ่อน'],
              ['สีบนการ์ด', '🟢 ขึ้น 5% ขึ้นไปใน 1 เดือน · 🟡 ขยับไม่ถึง 5% · 🔴 ลง 5% ขึ้นไปใน 1 เดือน']],
        tipEn: [['COMEX copper futures', 'China uses about half the world\'s copper (wiring, homes, electric cars), so its price tracks Chinese demand'],
              ['How to read it', 'up = factories and builders in China want more · down = weak demand'],
              ['Colours on the card', '🟢 up 5% or more over a month · 🟡 moved less than 5% · 🔴 down 5% or more over a month']] }
    ]},
    { id: 'cnEconomy', th: '🏭 เศรษฐกิจ', en: '🏭 Economy', cards: [
      { key: 'pmiMfg', th: 'PMI ภาคการผลิต (ทางการ)', en: 'Manufacturing PMI (official)', link: tvLink(TV('ECONOMICS:CNBCOI', '1M')), fmt: 'pmi', v: 'pmi',
        tip: [['PMI ภาคการผลิตของทางการ', 'สำนักงานสถิติจีน (NBS) ถามผู้จัดการฝ่ายจัดซื้อของโรงงานราว 3,000 แห่ง ประกาศวันสุดท้ายของเดือนนั้นเลย จึงเป็นตัวเลขจีนที่ออกเร็วที่สุด'],
              ['อ่านค่า', 'สูงกว่า 50 = โรงงานส่วนใหญ่บอกว่างานเพิ่ม · ต่ำกว่า 50 = งานลด · เน้นโรงงานใหญ่ของรัฐ'],
              ['สีบนการ์ด', '🟢 51 ขึ้นไป ขยายตัวดี · 🟡 50–51 ขยายตัวเล็กน้อย · 🔴 ต่ำกว่า 50 หดตัว']],
        tipEn: [['Official manufacturing PMI', 'the statistics bureau (NBS) surveys purchasing managers at about 3,000 factories and publishes on the last day of the same month, the earliest China number'],
              ['How to read it', 'above 50 = most factories say business grew · below 50 = shrank · leans to big state firms'],
              ['Colours on the card', '🟢 51 and up solid expansion · 🟡 50–51 barely expanding · 🔴 below 50 contracting']] },
      { key: 'pmiNonMfg', th: 'PMI บริการและก่อสร้าง (ทางการ)', en: 'Non-manufacturing PMI (official)', link: invLink(INV('chinese-non-manufacturing-pmi-831')), fmt: 'pmi', v: 'pmi',
        tip: [['PMI นอกภาคการผลิตของทางการ', 'แบบสำรวจเดียวกันของ NBS แต่ถามธุรกิจบริการ (ร้านค้า ขนส่ง การเงิน) และก่อสร้าง'],
              ['อ่านค่า', 'สูงกว่า 50 = ขยายตัว · ต่ำกว่า 50 = หดตัว · ส่วนก่อสร้างบอกว่ารัฐเร่งสร้างถนน รถไฟ อยู่ไหม'],
              ['สีบนการ์ด', '🟢 51 ขึ้นไป ขยายตัวดี · 🟡 50–51 ขยายตัวเล็กน้อย · 🔴 ต่ำกว่า 50 หดตัว']],
        tipEn: [['Official non-manufacturing PMI', 'the same NBS survey for services (shops, transport, finance) and construction'],
              ['How to read it', 'above 50 = growing · below 50 = shrinking · the construction part shows whether the state is building roads and rail'],
              ['Colours on the card', '🟢 51 and up solid expansion · 🟡 50–51 barely expanding · 🔴 below 50 contracting']] },
      { key: 'pmiRd', th: 'PMI ภาคการผลิต (RatingDog/Caixin)', en: 'Manufacturing PMI (RatingDog/Caixin)', link: invLink(INV('chinese-caixin-manufacturing-pmi-753')), fmt: 'pmi', v: 'pmi', histCap: true,
        tip: [['PMI ภาคการผลิตของเอกชน', 'S&P Global ทำให้ RatingDog (เดิมคือ Caixin) ถามโรงงานขนาดกลางและเล็ก ที่ส่งออกมากกว่า ออกหลังของทางการ 1–2 วัน'],
              ['อ่านค่า', 'สูงกว่า 50 = ขยายตัว · ถ้าต่างจากของทางการมาก แปลว่าโรงงานเล็กกับโรงงานใหญ่ของรัฐไปคนละทาง'],
              ['สีบนการ์ด', '🟢 51 ขึ้นไป ขยายตัวดี · 🟡 50–51 ขยายตัวเล็กน้อย · 🔴 ต่ำกว่า 50 หดตัว']],
        tipEn: [['Private manufacturing PMI', 'S&P Global for RatingDog (formerly Caixin) surveys smaller, more export-heavy factories; out 1–2 days after the official one'],
              ['How to read it', 'above 50 = growing · a big gap to the official PMI means small private and big state factories are moving apart'],
              ['Colours on the card', '🟢 51 and up solid expansion · 🟡 50–51 barely expanding · 🔴 below 50 contracting']] },
      { key: 'gdp', th: 'GDP จีน (เทียบปีก่อน)', en: 'China GDP (vs a year ago)', link: tvLink(TV('ECONOMICS:CNGDPYY', '3M')), fmt: 'pct', v: 'gdp', quarterly: true,
        tip: [['GDP จีนเทียบไตรมาสเดียวกันปีก่อน', 'มูลค่าสินค้าและบริการทั้งประเทศ ประกาศกลางเดือนหลังจบไตรมาส'],
              ['อ่านค่า', 'รัฐบาลตั้งเป้าโตราว 5% ต่อปี · ต่ำกว่าเป้ามักตามมาด้วยมาตรการกระตุ้น'],
              ['สีบนการ์ด', '🟢 5% ขึ้นไป ถึงเป้า · 🟡 4–5% ต่ำกว่าเป้าเล็กน้อย · 🔴 ต่ำกว่า 4%']],
        tipEn: [['China GDP vs the same quarter a year ago', 'the value of everything the country produces; out mid-month after the quarter ends'],
              ['How to read it', 'the government aims for about 5% a year · falling short usually brings stimulus'],
              ['Colours on the card', '🟢 5% and up on target · 🟡 4–5% a little short · 🔴 below 4%']] },
      { key: 'ip', th: 'การผลิตภาคอุตสาหกรรม (เทียบปีก่อน)', en: 'Industrial production (vs a year ago)', link: tvLink(TV('ECONOMICS:CNIPYY', '1M')), fmt: 'pct', v: 'ip',
        tip: [['การผลิตภาคอุตสาหกรรม', 'ของที่โรงงาน เหมือง และโรงไฟฟ้าผลิตได้ เทียบเดือนเดียวกันปีก่อน (ม.ค.–ก.พ. ประกาศรวมกัน)'],
              ['อ่านค่า', 'โตเร็ว = โรงงานยังเดินเครื่องเต็ม มักใช้วัตถุดิบ น้ำมัน ทองแดง มาก'],
              ['สีบนการ์ด', '🟢 5% ขึ้นไป · 🟡 3–5% · 🔴 ต่ำกว่า 3%']],
        tipEn: [['Industrial production', 'output of factories, mines and power plants vs the same month a year ago (Jan–Feb are published together)'],
              ['How to read it', 'fast growth = factories running hard, using lots of oil, copper and other raw materials'],
              ['Colours on the card', '🟢 5% and up · 🟡 3–5% · 🔴 below 3%']] },
      { key: 'retail', th: 'ยอดค้าปลีก (เทียบปีก่อน)', en: 'Retail sales (vs a year ago)', link: tvLink(TV('ECONOMICS:CNRSYY', '1M')), fmt: 'pct', v: 'retail',
        tip: [['ยอดค้าปลีก', 'เงินที่คนจีนจ่ายซื้อของและอาหารนอกบ้าน เทียบเดือนเดียวกันปีก่อน (ม.ค.–ก.พ. ประกาศรวมกัน)'],
              ['อ่านค่า', 'บอกว่าคนในประเทศกล้าใช้เงินไหม จีนอยากให้คนใช้จ่ายมากขึ้นแทนการพึ่งส่งออก'],
              ['สีบนการ์ด', '🟢 5% ขึ้นไป · 🟡 2–5% · 🔴 ต่ำกว่า 2%']],
        tipEn: [['Retail sales', 'what Chinese households spend on goods and eating out, vs the same month a year ago (Jan–Feb published together)'],
              ['How to read it', 'shows whether people at home dare to spend; China wants more spending and less reliance on exports'],
              ['Colours on the card', '🟢 5% and up · 🟡 2–5% · 🔴 below 2%']] },
      { key: 'unemp', th: 'อัตราว่างงาน (ในเมือง)', en: 'Unemployment rate (urban)', link: tvLink(TV('ECONOMICS:CNUR', '1M')), fmt: 'rate', v: 'unemp', upIsBad: true,
        tip: [['อัตราว่างงานจากการสำรวจในเมือง', 'สัดส่วนคนในเมืองที่หางานแต่ยังไม่ได้ทำ ประกาศพร้อมยอดค้าปลีก'],
              ['อ่านค่า', 'ตัวเลขทางการขยับน้อย แต่ขึ้นเกิน 5.5% ถือว่าแย่ · คนหนุ่มสาวว่างงานสูงกว่านี้มาก'],
              ['สีบนการ์ด', '🟢 ไม่เกิน 5.2% · 🟡 5.2–5.5% · 🔴 เกิน 5.5%']],
        tipEn: [['Urban surveyed unemployment rate', 'share of city workers looking for a job; out with retail sales'],
              ['How to read it', 'the official figure moves little; above 5.5% is bad · youth unemployment is much higher'],
              ['Colours on the card', '🟢 5.2% or less · 🟡 5.2–5.5% · 🔴 above 5.5%']] },
      { key: 'exports', th: 'ส่งออก (เทียบปีก่อน)', en: 'Exports (vs a year ago)', link: tvLink(TV('ECONOMICS:CNEXPYY', '1M')), fmt: 'pct', v: 'trade',
        tip: [['ยอดส่งออกของจีน (ดอลลาร์)', 'เทียบเดือนเดียวกันปีก่อน ประกาศโดยกรมศุลกากรจีน ราววันที่ 7–14 ของเดือนถัดไป'],
              ['อ่านค่า', 'ส่งออกโต = โลกยังซื้อของจีน โรงงานจีนมีงาน · ตัวเลขเดือน ม.ค.–ก.พ. แกว่งแรงเพราะตรุษจีน'],
              ['สีบนการ์ด', '🟢 5% ขึ้นไป · 🟡 0–5% · 🔴 ลดลงจากปีก่อน']],
        tipEn: [['China\'s exports (in dollars)', 'vs the same month a year ago, from China\'s customs office around the 7th–14th of the next month'],
              ['How to read it', 'growing exports = the world still buys Chinese goods · Jan–Feb swing a lot because of Chinese New Year'],
              ['Colours on the card', '🟢 5% and up · 🟡 0–5% · 🔴 lower than a year ago']] },
      { key: 'imports', th: 'นำเข้า (เทียบปีก่อน)', en: 'Imports (vs a year ago)', link: tvLink(TV('ECONOMICS:CNIMPYY', '1M')), fmt: 'pct', v: 'trade',
        tip: [['ยอดนำเข้าของจีน (ดอลลาร์)', 'ของที่จีนซื้อจากต่างประเทศ เช่น น้ำมัน แร่เหล็ก ทองแดง ชิป เทียบเดือนเดียวกันปีก่อน'],
              ['อ่านค่า', 'นำเข้าโต = ความต้องการในจีนแข็ง หนุนราคาสินค้าโภคภัณฑ์และประเทศที่ขายของให้จีน รวมถึงไทย'],
              ['สีบนการ์ด', '🟢 5% ขึ้นไป · 🟡 0–5% · 🔴 ลดลงจากปีก่อน']],
        tipEn: [['China\'s imports (in dollars)', 'what China buys abroad such as oil, iron ore, copper and chips, vs the same month a year ago'],
              ['How to read it', 'growing imports = strong demand inside China, good for commodities and for countries selling to China, Thailand included'],
              ['Colours on the card', '🟢 5% and up · 🟡 0–5% · 🔴 lower than a year ago']] }
    ]},
    { id: 'cnPrices', th: '💴 ราคาสินค้าและเงินในระบบ', en: '💴 Prices and money', cards: [
      { key: 'cpi', th: 'เงินเฟ้อผู้บริโภค CPI (เทียบปีก่อน)', en: 'Consumer prices CPI (vs a year ago)', link: tvLink(TV('ECONOMICS:CNIRYY', '1M')), fmt: 'pct', v: 'cpi',
        tip: [['เงินเฟ้อผู้บริโภคจีน', 'ราคาของที่คนจีนซื้อทั่วไป (อาหาร หมู ค่าเดินทาง) เทียบเดือนเดียวกันปีก่อน ประกาศราววันที่ 9–15'],
              ['อ่านค่า', 'จีนอยากได้ราว 2–3% · ใกล้ 0 หรือติดลบ = คนไม่ค่อยซื้อ ของจีนถูกลง ส่งเงินฝืดออกไปทั่วโลก'],
              ['สีบนการ์ด', '🟢 1–3% ปกติ · 🟡 0–1% ต่ำมาก หรือเกิน 3% · 🔴 ติดลบ (เงินฝืด)']],
        tipEn: [['China consumer prices', 'what households pay for everyday things (food, pork, transport) vs the same month a year ago; out around the 9th–15th'],
              ['How to read it', 'China wants about 2–3% · near 0 or negative = weak demand, cheap Chinese goods that export deflation'],
              ['Colours on the card', '🟢 1–3% normal · 🟡 0–1% very low or above 3% · 🔴 negative (deflation)']] },
      { key: 'ppi', th: 'ราคาหน้าโรงงาน PPI (เทียบปีก่อน)', en: 'Factory-gate prices PPI (vs a year ago)', link: tvLink(TV('ECONOMICS:CNPPIYY', '1M')), fmt: 'pct', v: 'ppi',
        tip: [['ราคาขายหน้าโรงงาน', 'ราคาที่โรงงานจีนขายสินค้าออกไป เทียบเดือนเดียวกันปีก่อน ประกาศวันเดียวกับ CPI'],
              ['อ่านค่า', 'ติดลบ = โรงงานต้องลดราคาขาย กำไรบาง ของส่งออกจีนถูกลง · บวกมาก = ต้นทุนขึ้น ของที่โลกซื้อจากจีนแพงขึ้น'],
              ['สีบนการ์ด', '🟢 0–4% ปกติ · 🟡 −2–0% หรือเกิน 4% · 🔴 −2% หรือต่ำกว่า']],
        tipEn: [['Factory-gate prices', 'what Chinese factories charge for their goods vs the same month a year ago; out with CPI'],
              ['How to read it', 'negative = factories cutting prices, thin profits, cheaper exports · strongly positive = rising costs passed on to the world'],
              ['Colours on the card', '🟢 0–4% normal · 🟡 −2–0% or above 4% · 🔴 −2% or lower']] },
      { key: 'loans', th: 'สินเชื่อใหม่ (หยวน)', en: 'New yuan loans', link: invLink(INV('chinese-new-loans-1060')), fmt: 'loans', v: 'loans',
        tip: [['สินเชื่อเงินหยวนที่ปล่อยใหม่ในเดือนนั้น', 'จากธนาคารกลางจีน (PBoC) ราววันที่ 10–15 ของเดือนถัดไป หน่วย bn = พันล้านหยวน'],
              ['อ่านค่า', 'ตัวเลขขึ้นลงตามฤดูมาก (ม.ค. สูงสุด เดือนท้ายไตรมาสสูง) จึงต้องเทียบกับเดือนเดียวกันของปีก่อน · ติดลบ = คืนหนี้มากกว่ากู้ใหม่'],
              ['สีบนการ์ด', '🟢 มากกว่าเดือนเดียวกันปีก่อน · 🔴 น้อยกว่า · 🟡 ยังไม่มีปีก่อนให้เทียบ']],
        tipEn: [['New yuan loans in the month', 'from the People\'s Bank of China around the 10th–15th of the next month; bn = billion yuan'],
              ['How to read it', 'very seasonal (January is the biggest, quarter-end months are high), so compare with the same month last year · negative = more repaid than borrowed'],
              ['Colours on the card', '🟢 more than the same month last year · 🔴 less · 🟡 no last year to compare']] },
      { key: 'lpr', th: 'ดอกเบี้ยเงินกู้ LPR 1 ปี', en: '1-year Loan Prime Rate', link: tvLink(TV('ECONOMICS:CNINTR', '1M')), fmt: 'rate2', v: 'lpr',
        tip: [['Loan Prime Rate 1 ปี', 'ดอกเบี้ยอ้างอิงที่ธนาคารจีนใช้คิดกับลูกค้าชั้นดี ประกาศทุกวันที่ 20 ทำหน้าที่เหมือนดอกเบี้ยนโยบายของจีน'],
              ['อ่านค่า', 'ลด = รัฐอยากกระตุ้นเศรษฐกิจ หนุนหุ้นจีน แต่มักทำให้หยวนอ่อน'],
              ['สีบนการ์ด', '🟢 ลดลงใน 12 เดือน · 🟡 เท่าเดิม · 🔴 ขึ้นใน 12 เดือน']],
        tipEn: [['1-year Loan Prime Rate', 'the benchmark Chinese banks use for their best borrowers, set on the 20th; works as China\'s main policy rate'],
              ['How to read it', 'a cut = the state wants to support growth, good for Chinese stocks but often weakens the yuan'],
              ['Colours on the card', '🟢 lower than 12 months ago · 🟡 unchanged · 🔴 higher than 12 months ago']] }
    ]},
    { id: 'cnProperty', th: '🏠 อสังหาฯ และการลงทุน', en: '🏠 Property and investment', cards: [
      { key: 'house', th: 'ราคาบ้านใหม่ (เทียบปีก่อน)', en: 'New home prices (vs a year ago)', link: tvLink(TV('ECONOMICS:CNHPI', '1M')), fmt: 'pct', v: 'house',
        tip: [['ราคาบ้านใหม่ 70 เมืองใหญ่', 'เทียบเดือนเดียวกันปีก่อน ประกาศโดย NBS พร้อมยอดค้าปลีก'],
              ['อ่านค่า', 'บ้านเป็นทรัพย์สินหลักของคนจีน ราคาบ้านลง = คนรู้สึกจนลง ใช้จ่ายน้อยลง · ติดลบน้อยลงเรื่อย ๆ = เริ่มฟื้น'],
              ['สีบนการ์ด', '🟢 สูงกว่าปีก่อน · 🟡 ลดลงไม่ถึง 3% · 🔴 ลดลง 3% ขึ้นไป']],
        tipEn: [['New home prices in 70 big cities', 'vs the same month a year ago, from NBS with retail sales'],
              ['How to read it', 'homes are most Chinese families\' wealth; falling prices make people feel poorer and spend less · a shrinking fall = early recovery'],
              ['Colours on the card', '🟢 above a year ago · 🟡 down less than 3% · 🔴 down 3% or more']] },
      { key: 'fai', th: 'การลงทุนในสินทรัพย์ถาวร (สะสมทั้งปี)', en: 'Fixed-asset investment (year to date)', link: tvLink(TV('ECONOMICS:CNFAI', '1M')), fmt: 'pct', v: 'fai',
        tip: [['การลงทุนในสินทรัพย์ถาวร', 'เงินที่ลงไปกับโรงงาน ถนน อาคาร และบ้าน นับสะสมตั้งแต่ต้นปี เทียบช่วงเดียวกันปีก่อน'],
              ['อ่านค่า', 'ติดลบ = ลงทุนน้อยกว่าปีก่อน ส่วนใหญ่มาจากอสังหาฯ ที่หดตัว กดราคาเหล็กและทองแดง'],
              ['สีบนการ์ด', '🟢 3% ขึ้นไป · 🟡 0–3% · 🔴 ติดลบ']],
        tipEn: [['Fixed-asset investment', 'money spent on factories, roads, buildings and homes, from January to date, vs the same period a year ago'],
              ['How to read it', 'negative = less investment than last year, mostly from shrinking property, which weighs on steel and copper'],
              ['Colours on the card', '🟢 3% and up · 🟡 0–3% · 🔴 negative']] }
    ]}
  ];
  const CARDS = {};
  GROUPS.forEach(g => g.cards.forEach(c => { CARDS[c.key] = c; }));

  function tipHtml(c){
    const rows = EN ? c.tipEn : c.tip;
    const lines = (head, body) => {
      const inner = '<b>' + esc(head) + ':</b> ' + esc(body);
      const cl = window.colorLegendHtml && window.colorLegendHtml(inner);
      if(cl) return '<p class="color-legend">' + cl + '</p>';
      const tl = window.tipLinesHtml && window.tipLinesHtml(inner);
      return tl ? '<p class="tip-lines">' + tl + '</p>' : '<p>' + inner + '</p>';
    };
    return '<div class="tip"><button type="button" class="tip-btn" aria-label="' + esc(tr('คำอธิบาย ', 'About ') + (EN ? c.en : c.th)) + '" aria-expanded="false">i</button>'
      + '<div class="tip-pop" role="tooltip">' + rows.map(r => lines(r[0], r[1])).join('') + '</div></div>';
  }
  function cardHtml(c){
    const id = 'cn_' + c.key;
    // ชื่อยาวที่มีวงเล็บ: ส่วนในวงเล็บขึ้นบรรทัดสองทั้งก้อน (ไม่ขาดกลางคำ) แล้วตามด้วยปุ่ม (i)
    const name = EN ? c.en : c.th, cut = name.indexOf(' (');
    const title = cut > 0 ? '<span>' + esc(name.slice(0, cut)) + '</span><br><span class="cn-sub">' + esc(name.slice(cut + 1)) + '</span>' : '<span>' + esc(name) + '</span>';
    return '<div class="metric" id="' + id + 'Card"><div class="name">' + title + ' ' + tipHtml(c) + '</div>'
      + '<div class="num" id="' + id + '">–</div><div class="spark" id="sp_' + id + '"></div><div class="next" id="' + id + 'Info"></div>' + c.link + '</div>';
  }
  function buildPage(){
    const box = el('cnGroups');
    if(!box || box.dataset.built) return;
    box.dataset.built = '1';
    box.innerHTML = GROUPS.map(g => '<section class="card full" id="' + g.id + '"><h2>' + esc(EN ? g.en : g.th) + '</h2><div class="metrics">'
      + g.cards.map(cardHtml).join('') + '</div></section>').join('');
  }

  // กราฟเล็ก: ใช้ตัววาดเดียวกับหน้าภาพรวม · สีเส้น = สีผลการอ่านค่า · ป้ายซ้ายบอกช่วงเวลาจริงของข้อมูลในกราฟ
  function spark(id, hist, accent, dec, cap){
    if(!window.giSetSpark || !Array.isArray(hist) || hist.length < 2) return;
    window.giSetSpark(id, { hist: hist }, { color: accent, dec: dec, cap: cap });
  }
  function setNum(id, html, accent){
    const n = el(id);
    if(!n) return;
    n.innerHTML = html;
    n.className = 'num' + (TONE[accent] ? ' ' + TONE[accent] : '');
  }

  function fmtValue(c, v){
    switch(c.fmt){
      case 'pmi': return v.toFixed(1);
      case 'pct': return pctS(v, 1);
      case 'rate': return v.toFixed(1) + '%';
      case 'rate2': return v.toFixed(2) + '%';
      case 'loans': return (v < 0 ? '−' : '') + '¥' + num(Math.abs(v), 0) + ' bn';
      default: return String(v);
    }
  }
  const DEC = { pmi: 1, pct: 1, rate: 1, rate2: 2, loans: 0 };

  function renderMacro(key, m, trade){
    const c = CARDS[key];
    if(!c || !m || !ok(m.value)) return;
    const id = 'cn_' + key;
    const ya = m.yearAgo && ok(m.yearAgo.value) ? m.yearAgo.value : null;
    const vd = verdicts[c.v](m.value, ya);
    setNum(id, esc(fmtValue(c, m.value)), vd.accent);
    const when = c.quarterly ? quarter(m.date) : tr('เดือน ', '') + month(m.date);
    const bits = [vd.dot + ' ' + vd.label, esc(when)];
    if(ok(m.forecast) && key !== 'lpr'){
      const dev = m.value - m.forecast, near = Math.abs(dev) < (c.fmt === 'loans' ? 20 : 0.05);
      bits.push(tr('คาด ', 'forecast ') + '<b>' + esc(fmtValue(c, m.forecast)) + '</b> (' + (near ? tr('ตรงคาด', 'in line') : dev > 0 ? tr('สูงกว่าคาด', 'above forecast') : tr('ต่ำกว่าคาด', 'below forecast')) + ')');
    }
    if(m.prev && ok(m.prev.value)) bits.push((c.quarterly ? tr('ไตรมาสก่อน ', 'prev quarter ') : tr('เดือนก่อน ', 'prev ')) + esc(fmtValue(c, m.prev.value)));
    if((key === 'loans' || key === 'lpr') && ya != null) bits.push(tr('ปีก่อน ', 'a year ago ') + esc(fmtValue(c, ya)));
    if(key === 'exports' && trade && ok(trade.value) && trade.date === m.date)
      bits.push(tr('ได้ดุลการค้า ', 'trade surplus ') + '<b>$' + esc(trade.value.toFixed(1)) + ' bn</b>');
    if(m.releaseDate) bits.push(tr('ประกาศ ', 'out ') + esc(day(m.releaseDate)));
    el(id + 'Info').innerHTML = bits.join(' · ');
    const h = m.hist || [];
    if(h.length >= 2){
      const span = c.quarterly ? quarter(h[0][0]) + ' – ' + quarter(h[h.length - 1][0]) : monthShort(h[0][0]) + ' – ' + monthShort(h[h.length - 1][0]);
      spark('sp_' + id, h, vd.accent, DEC[c.fmt], esc(span));
    }
  }

  function renderMarket(key, s){
    const c = CARDS[key];
    if(!c || !s || !ok(s.v)) return;
    const id = 'cn_' + key;
    const vd = verdicts[c.v](s.ch1m);
    setNum(id, esc((c.prefix || '') + num(s.v, c.dec)), vd.accent);
    const bits = [vd.dot + ' ' + vd.label];
    if(ok(s.ch1d)) bits.push(tr('วันล่าสุด ', 'last day ') + esc(pctS(s.ch1d, 2)));
    if(ok(s.ch1m)) bits.push(tr('1 เดือน (เทียบ 30 วันก่อน) ', '1 month (vs 30 days ago) ') + '<b>' + esc(pctS(s.ch1m, 1)) + '</b>');
    if(ok(s.ch1y)) bits.push(tr('1 ปี ', '1 year ') + esc(pctS(s.ch1y, 1)));
    bits.push(tr('ปิด ', 'close ') + esc(day(s.date)));
    el(id + 'Info').innerHTML = bits.join(' · ');
    spark('sp_' + id, s.hist, vd.accent, c.dec, tr('1 ปี', '1 year'));
  }

  function render(d){
    const macro = (d && d.macro) || {}, mk = (d && d.markets) || {};
    Object.keys(mk).forEach(k => renderMarket(k, mk[k]));
    Object.keys(macro).forEach(k => { if(k !== 'trade') renderMacro(k, macro[k], macro.trade); });
    // การ์ดที่ไม่มีข้อมูลเลย
    Object.keys(CARDS).forEach(k => {
      const n = el('cn_' + k + 'Info');
      if(n && !(macro[k] || mk[k])) n.textContent = tr('ดึงไม่สำเร็จ ลองใหม่ภายหลัง', 'Could not load, try again later');
    });
    const sub = el('cnAsOf');
    if(sub){
      let t = tr('ตัวเลขเศรษฐกิจ: Investing.com (ปฏิทินเศรษฐกิจ ข้อมูลจากสำนักงานสถิติจีน กรมศุลกากร และธนาคารกลางจีน) · ตลาด: Yahoo Finance (ช้าราว 15 นาที) · ดึงข้อมูลเมื่อ ',
        'Economic numbers: Investing.com economic calendar (from China\'s statistics bureau, customs and central bank) · Markets: Yahoo Finance (~15 min delay) · Fetched ');
      t += d && d.asOf ? new Date(d.asOf).toLocaleString(window.GI_LOCALE || 'th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '–';
      sub.textContent = t;
    }
    const warn = el('cnWarn');
    if(warn){
      const stale = (d && d.staleFields) || [];
      warn.textContent = d && d.stale ? tr('⚠️ แหล่งข้อมูลไม่ตอบ กำลังแสดงสำเนาล่าสุดที่เก็บไว้', '⚠️ Sources not answering, showing the last saved copy')
        : stale.length ? tr('⚠️ บางการ์ดใช้สำเนาล่าสุดที่เก็บไว้: ', '⚠️ Some cards use the last saved copy: ') + stale.map(s => s.split('.')[1]).join(', ') : '';
    }
  }

  let loading = null;
  async function load(){
    try{
      const r = await fetch('/.netlify/functions/china');
      const d = await r.json();
      if(!r.ok || d.error) throw new Error(d.error || ('HTTP ' + r.status));
      render(d);
    }catch(e){
      render(null);
      const w = el('cnWarn');
      if(w) w.textContent = tr('⚠️ ดึงข้อมูลจีนไม่สำเร็จ: ', '⚠️ Could not load China data: ') + e.message;
    }
  }
  window.chinaActivate = function(){
    buildPage();
    if(!loading) loading = load();
    return loading;
  };
  window.chinaVerdicts = verdicts;   // tests
  window.chinaCards = CARDS;         // tests
})();
