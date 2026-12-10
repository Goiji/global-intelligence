// 🆕 อัปเดตเว็บ — รายการของใหม่บนเว็บ แสดงในกระดิ่ง 🔔 ให้ทุกคนที่เข้าเว็บเห็น (alerts.js)
// เพิ่มรายการใหม่ไว้บนสุดทุกครั้งที่ปล่อยของใหม่ที่คนดูเห็นได้ (การ์ดใหม่ ตัวชี้วัดใหม่ หน้าตาเปลี่ยน)
//   at  เวลาที่ปล่อย (ISO พร้อมเขตเวลา) · ใช้ตัดสินว่า "ใหม่" สำหรับคนที่กดดูกระดิ่งครั้งล่าสุดก่อนเวลานี้
//   th / en  ข้อความสั้น ๆ ภาษาง่าย ๆ · go  id ของการ์ดที่จะพาไปเมื่อกด (ไม่ใส่ก็ได้)
window.GI_NEWS = [
  { at: '2026-12-10T21:00:00+07:00', th: 'การ์ดใหม่ในหน้าภาพรวม: สต็อกน้ำมันสหรัฐ ทุกสัปดาห์ (น้ำมันดิบ เบนซิน ดีเซล) สต็อกเพิ่ม = ของล้น น้ำมันมักถูกลง เงินเฟ้อเบาลง และขึ้นในปฏิทินเศรษฐกิจด้วย', en: 'New on Overview: US oil stocks every week (crude, gasoline, diesel). Stocks rising = plenty of oil, prices tend to fall, inflation eases. Also in the economic calendar', go: 'oilStocks' },
  { at: '2026-12-08T10:45:00+07:00', th: 'การ์ดใหม่ในแท็บ Bitcoin: ใครกำลังซื้อ ใครกำลังขาย BTC ดูว่าราคาขึ้นลงเพราะคนซื้อของจริงหรือคนเทรดกู้เงิน ฝั่งอเมริกาซื้อหรือขาย และราคาเทียบราคาเฉลี่ย (VWAP)', en: 'New on the Bitcoin tab: who is buying BTC, who is selling. See if moves come from real buyers or leveraged traders, whether US buyers are in, and price vs VWAP', go: 'flowPanel' },
  { at: '2026-12-08T09:48:00+07:00', th: 'การ์ดใหม่ในแท็บ Bitcoin: คำสั่งซื้อขาย BTC ที่รออยู่ ดูว่าราคาไหนมีคนรอซื้อหรือรอขายหนา ๆ (กำแพงราคา)', en: 'New on the Bitcoin tab: BTC orders waiting (order book heatmap) shows the prices where lots of buyers or sellers are waiting', go: 'obPanel' },
  { at: '2026-12-05T07:45:00+07:00', th: 'การ์ดใหม่ในแท็บ Bitcoin: ประเทศไหนถือ BTC กี่เหรียญ (สหรัฐฯ จีน อังกฤษ ฯลฯ) พร้อมมูลค่าตามราคาสด', en: 'New on the Bitcoin tab: how much BTC each government holds (US, China, UK…) with its live value', go: 'ocGovPanel' },
  { at: '2026-12-04T21:05:00+07:00', th: 'กระดิ่งแจ้งเมื่อตัวเลขในปฏิทินเศรษฐกิจประกาศออกมาแล้ว พร้อมค่าที่ตลาดคาด', en: 'The bell now tells you when a number in the economic calendar is out, with the forecast' },
  { at: '2026-12-04T19:58:00+07:00', th: 'ใหม่ในแท็บ Backtest: รอบเวลา BTC นับวันจากยอดถึงก้น และก้นถึงยอดถัดไป ของแต่ละรอบ แล้วคาดช่วงเวลาของรอบนี้', en: 'New in Backtest: BTC cycle timing counts days from each high to low and low to next high, then projects this cycle', go: 'btGrpCy' },
  { at: '2026-12-04T19:15:00+07:00', th: 'กระดิ่งนี้บอกของใหม่บนเว็บด้วย นอกจากตัวชี้วัดที่เปลี่ยน', en: 'This bell now also lists what\'s new on the site, not just indicator changes' },
  { at: '2026-12-04T12:00:00+07:00', th: 'กระดิ่ง 🔔 บอกว่าตัวชี้วัดไหนเปลี่ยนสถานะตั้งแต่ครั้งก่อนที่เปิดเว็บ', en: 'The 🔔 bell shows which indicators changed since your last visit' },
  { at: '2026-12-04T10:00:00+07:00', th: 'การ์ดใหม่: BTC Dominance (ส่วนแบ่งของ BTC ในตลาดคริปโต) ในแท็บ Bitcoin', en: 'New card: BTC Dominance (BTC\'s share of the crypto market) on the Bitcoin tab', go: 'domNum' },
  { at: '2026-12-04T10:00:00+07:00', th: 'การ์ดใหม่: GDP สหรัฐฯ, ตำแหน่งงานว่าง (JOLTS) และ Sahm Rule (สัญญาณถดถอย)', en: 'New cards: US GDP, job openings (JOLTS) and the Sahm rule (recession signal)', go: 'gdp' },
  { at: '2026-12-04T10:00:00+07:00', th: 'การ์ดใหม่: ความเชื่อมั่นผู้บริโภค (UMich)', en: 'New card: consumer sentiment (UMich)', go: 'umich' },
];
