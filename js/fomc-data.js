// FOMC voters card (Macro Map tab) — the data. Hand-edited; drawn by js/fomc-votes.js.
//
// After each FOMC meeting:
//   1. add the meeting to MEETINGS (decision for the majority + every dissent from the Fed statement's
//      "Voting against the monetary policy action were ..." sentence);
//   2. refresh each member's `stance` (their latest public view on the NEXT meeting) and `asOf`;
//   3. run `node tools/stamp.js` and `npm test`.
// Each January the 4 rotating bank presidents change: edit MEMBERS (and `from` for anyone new).
//
// Since Dec 2026 the votes of each new meeting are also read from the Fed statement automatically
// (netlify/functions/fomc-votes.js); step 1 is still worth doing to keep this file the record.
//
// Vote / stance codes: 'cut50' 'cut25' 'hold' 'hike25' 'hike50'.
// 'holdHawk' = voted against a hold only over the statement's wording (wanted no hint of cuts).
// stance.lean: -2 … +2 (cut big … hike big), ±0.5 = leaning only, null = has not said.
window.FOMC_DATA = {
  asOf: '2026-12-24',
  year: 2026,
  nextMeeting: '2027-01-27',
  // Fed statement pages (primary source for the votes)
  statementUrl: (d) => 'https://www.federalreserve.gov/newsevents/pressreleases/monetary' + d.replace(/-/g, '') + 'a.htm',

  MEMBERS: [
    { id: 'warsh', name: 'Kevin Warsh', role: 'chair', from: '2026-06-01',
      th: 'ประธาน Fed', en: 'Fed Chair',
      stance: { lean: null, th: 'หลังขึ้นดอกเบี้ย ธ.ค. บอกว่าเงินเฟ้อยังสูงเกินไป ต้องเห็นว่าลงจริงและเร็วพอ แต่ไม่บอกล่วงหน้าว่าจะขึ้นอีกไหม', en: 'After the Dec hike: inflation is too high and must be clearly falling fast enough, but gives no hint on the next move', date: '2026-12-09',
        url: 'https://tribune.com.pk/story/2644878/fed-raises-rates-sees-more-hikes-coming-warsh-says-inflation-is-too-high' } },
    { id: 'williams', name: 'John Williams', role: 'ny', th: 'ประธาน Fed นิวยอร์ก (รองประธาน FOMC)', en: 'New York Fed (FOMC vice chair)',
      stance: { lean: 0.5, th: 'การลงทุน AI ดันราคาสินค้าขึ้นไปอีกนาน ดอกเบี้ยน่าจะต้องสูงขึ้นอีกหน่อย แต่ไม่บอกว่ากี่ครั้ง', en: 'AI spending keeps pushing prices up; implies "somewhat higher" rates, no count given', date: '2026-12-18',
        url: 'https://www.cnbc.com/2026/12/18/fed-williams-ai-inflation-interest-rates.html' } },
    { id: 'jefferson', name: 'Philip Jefferson', role: 'gov', th: 'บอร์ดผู้ว่าการ (รองประธาน Fed)', en: 'Governor (Fed vice chair)',
      stance: { lean: null, th: 'ไม่เลือกข้าง บอกแค่ว่าจะดูเงินเฟ้อเป็นหลัก', en: 'Not taking a side; says inflation data will decide', date: '2026-11-13',
        url: 'https://www.federalreserve.gov/newsevents/speech/files/jefferson20261113a.pdf' } },
    { id: 'bowman', name: 'Michelle Bowman', role: 'gov', th: 'บอร์ดผู้ว่าการ', en: 'Governor',
      stance: { lean: 0.5, th: 'หนุนการขึ้นเมื่อ ธ.ค. เงินเฟ้อมาก่อน แต่ถ้าราคาพลังงานลงหรือการลงทุน AI ชะลอ อาจเปลี่ยนมุมมองปีหน้า', en: 'Backed the Dec hike, inflation first; a fall in energy prices or slower AI spending could change her 2027 view', date: '2026-12-16',
        url: 'https://finance.yahoo.com/economy/policy/article/feds-bowman-says-any-energy-pullback-ai-slowdown-could-shift-rate-path-next-year-154946420.html' } },
    { id: 'powell', name: 'Jerome Powell', role: 'gov', th: 'บอร์ดผู้ว่าการ (อดีตประธาน)', en: 'Governor (former chair)',
      stance: { lean: null, th: 'ไม่ได้พูดเรื่องดอกเบี้ยเลยตั้งแต่ลงจากตำแหน่งประธาน', en: 'Has not spoken on rates since stepping down as chair', date: null, url: null } },
    { id: 'barr', name: 'Michael Barr', role: 'gov', th: 'บอร์ดผู้ว่าการ', en: 'Governor',
      stance: { lean: 0.5, th: 'ถ้าเศรษฐกิจเป็นไปตามคาด น่าจะต้องขึ้นอีก', en: 'If the economy goes as expected, more hikes are likely appropriate', date: '2026-11-18',
        url: 'https://www.newsquawk.com/headlines/fed-governor-barr-voter-says-he-supports-raising-rates-further-if-the-economy-performs-as-expected' } },
    { id: 'cook', name: 'Lisa Cook', role: 'gov', th: 'บอร์ดผู้ว่าการ', en: 'Governor',
      stance: { lean: 1, th: 'คาดว่าปีหน้าต้องขึ้นอีก 2–3 ครั้ง', en: 'Expects two or three more hikes next year', date: '2026-12-11',
        url: 'https://www.americanbanker.com/news/cook-fed-still-needs-two-or-three-hikes-to-curb-inflation' } },
    { id: 'waller', name: 'Christopher Waller', role: 'gov', th: 'บอร์ดผู้ว่าการ', en: 'Governor',
      stance: { lean: 1, th: 'อยากขึ้นต่ออีก 2–3 ครั้ง ครั้งละ 0.25% ไม่ได้คิดขึ้น 0.50% ใน ม.ค.', en: 'Wants two or three more 0.25% hikes; not thinking of 0.50% in Jan', date: '2026-12-11',
        url: 'https://www.atlanticcouncil.org/news/transcripts/the-federal-reserves-christopher-waller-on-where-interest-rates-are-headed-in-2027/' } },
    { id: 'paulson', name: 'Anna Paulson', role: 'bank', th: 'ประธาน Fed ฟิลาเดลเฟีย', en: 'Philadelphia Fed',
      stance: { lean: 1, th: 'ดอกเบี้ยต้องสูงขึ้นแน่ แต่อยากค่อยๆ ขึ้น', en: 'Rates need to be higher, at a deliberate pace', date: '2026-11-20',
        url: 'https://news.bgov.com/banking-law/feds-paulson-argues-for-deliberate-rate-hikes-to-tame-inflation' } },
    { id: 'kashkari', name: 'Neel Kashkari', role: 'bank', th: 'ประธาน Fed มินนิแอโพลิส', en: 'Minneapolis Fed',
      stance: { lean: 0.5, th: 'เงินเฟ้อยังสูงเกินไปมาก หนุนการขึ้นที่ผ่านมา แต่ไม่ได้บอกว่าต้องขึ้นอีกกี่ครั้ง', en: 'Inflation still way too high; backs the hikes so far but gave no count for more', date: '2026-12-13',
        url: 'https://finance.yahoo.com/economy/policy/articles/transcript-neel-kashkari-minneapolis-fed-173205442.html' } },
    { id: 'logan', name: 'Lorie Logan', role: 'bank', th: 'ประธาน Fed ดัลลัส', en: 'Dallas Fed',
      stance: { lean: 1, th: 'หนุนขึ้นอีก 2 ครั้ง และอาจต้องเร็วขึ้น', en: 'Backs two more hikes, maybe faster', date: '2026-11-10',
        url: 'https://www.adn.com/business-economy/2026/11/11/as-higher-prices-seep-into-broader-economy-fed-officials-consider-faster-hikes/' } },
    { id: 'hammack', name: 'Beth Hammack', role: 'bank', th: 'ประธาน Fed คลีฟแลนด์', en: 'Cleveland Fed',
      stance: { lean: 1, th: 'คาดว่าปี 2027 ต้องขึ้นดอกเบี้ยอีกหลายครั้ง ให้เงินเฟ้อลงตามเป้าทันเวลา', en: 'Expects the Fed will need to raise rates a few more times in 2027', date: '2026-12-17',
        url: 'https://finance.yahoo.com/news/feds-hammack-says-few-more-124750570.html' } }
  ],

  // decision = what the majority voted for; dissents = { memberId: what they wanted instead }
  MEETINGS: [
    { date: '2026-01-28', decision: 'hold', range: '3.50–3.75%', dissents: { waller: 'cut25' } },
    { date: '2026-03-18', decision: 'hold', range: '3.50–3.75%', dissents: {} },
    { date: '2026-04-29', decision: 'hold', range: '3.50–3.75%', dissents: { hammack: 'holdHawk', kashkari: 'holdHawk', logan: 'holdHawk' } },
    { date: '2026-06-17', decision: 'hold', range: '3.50–3.75%', dissents: {} },
    { date: '2026-07-29', decision: 'hold', range: '3.50–3.75%', dissents: { hammack: 'hike25', kashkari: 'hike25', logan: 'hike25' } },
    { date: '2026-09-16', decision: 'hike25', range: '3.75–4.00%', dissents: {} },
    { date: '2026-10-28', decision: 'hold', range: '3.75–4.00%', dissents: { cook: 'hike25', hammack: 'hike25' } },
    { date: '2026-12-09', decision: 'hike25', range: '4.00–4.25%', dissents: {} }
  ],

  // what the minutes of the latest meeting say about the whole committee (no names)
  // Fed "dot plot" (SEP Figure 2): { rate midpoint: number of participants } per column. Anonymous.
  // Update after each SEP meeting (Mar, Jun, Sep, Dec) from fomcprojtablYYYYMMDD.htm.
  DOTPLOT: { date: '2026-12-09', current: 4.125, url: 'https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20261209.htm',
    cols: [
      { th: '2026', en: '2026', median: 4.125, dots: { 4.125: 18 } },
      { th: '2027', en: '2027', median: 4.625, dots: { 4.875: 8, 4.625: 9, 3.625: 1 } },
      { th: '2028', en: '2028', median: 4.125, dots: { 4.875: 1, 4.625: 3, 4.375: 2, 4.125: 5, 3.875: 5, 3.625: 1 } },
      { th: '2029', en: '2029', median: 3.625, dots: { 4.125: 2, 3.875: 6, 3.625: 4, 3.375: 3, 3.125: 2 } },
      { th: 'ระยะยาว', en: 'Long run', median: 3.375, dots: { 4.0: 1, 3.875: 2, 3.625: 3, 3.5: 3, 3.375: 3, 3.25: 2, 3.125: 1, 3.0: 3 } }
    ] },

  minutes: { date: '2026-12-09', th: 'Dot plot ธ.ค. มองสิ้นปี 2027: 8 คนขึ้นอีก 3 ครั้ง · 9 คนขึ้นอีก 2 ครั้ง · 1 คนลด 2 ครั้ง · ค่ากลาง 4.625% (ขึ้นอีก 2 ครั้ง) · จุดไม่ระบุชื่อ',
    en: 'December dot plot, end-2027: 8 see three more hikes · 9 see two more · 1 sees two cuts · median 4.625% (two more hikes) · dots carry no names',
    url: 'https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20261209.htm' }
};
