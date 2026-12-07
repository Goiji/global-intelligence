// Latest Fed speeches for the FOMC voters card (netlify/functions/fed-speeches.js) — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../netlify/functions/fed-speeches.js').__test;
const { makeSandbox, runAllScripts } = require('./dom-stub.js');

const FED = `<?xml version="1.0"?><rss version="2.0"><channel><title>FRB: Speeches</title>
<item><title>Barr, Investing in America&#39;s Underserved Communities</title><link><![CDATA[https://www.federalreserve.gov/newsevents/speech/barr20261118a.htm]]></link><guid><![CDATA[x]]></guid><description><![CDATA[Speech At the ...]]></description><category>Speech</category><pubDate><![CDATA[Thu, 19 Nov 2026 02:00:00 GMT]]></pubDate></item>
<item><title>Jefferson, New Technology, Old Questions</title><link><![CDATA[https://www.federalreserve.gov/newsevents/speech/jefferson20261113a.htm]]></link><description><![CDATA[Speech At UCSD]]></description><pubDate><![CDATA[Sat, 14 Nov 2026 00:00:00 GMT]]></pubDate></item>
<item><title>Jefferson, Monetary Policy amid Frequent and Complex Shocks</title><link><![CDATA[https://www.federalreserve.gov/newsevents/speech/jefferson20261119a.htm]]></link><description><![CDATA[Speech At Bras&iacute;lia]]></description><pubDate><![CDATA[Thu, 19 Nov 2026 12:00:00 GMT]]></pubDate></item>
</channel></rss>`;
const BIS = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:cb="http://www.cbwiki.net/wiki/index.php/Specification_1.2/">
<item rdf:about="https://www.bis.org/speeches/20261203-the-economic-mixdown"><title>The economic mixdown</title><link>https://www.bis.org/review/r261203a.htm</link>
<description>Remarks by Mr John C Williams, President and Chief Executive Officer of the Federal Reserve Bank of New York, at an event, New York, 24 November 2026.</description>
<dc:creator>John C. Williams</dc:creator><dc:date>2026-12-03T00:00:00Z</dc:date><cb:speech><cb:simpleTitle>The economic mixdown</cb:simpleTitle><cb:person type="speaker"><cb:surname>Williams</cb:surname></cb:person></cb:speech></item>
<item rdf:about="https://www.bis.org/speeches/20261126-bailey"><title>Something</title><link>https://www.bis.org/review/r261126b.htm</link>
<description>Speech by Mr Andrew Bailey, Governor of the Bank of England, London, 18 September 2026.</description><dc:date>2026-11-26T00:00:00Z</dc:date><cb:speech><cb:person type="speaker"><cb:surname>Bailey</cb:surname></cb:person></cb:speech></item>
</rdf:RDF>`;

test('Fed RSS: surname from the title, date from the link, entities decoded', () => {
  const r = T.parseFedRss(FED);
  assert.equal(r.length, 3);
  assert.deepEqual(r[0], { who: 'barr', date: '2026-11-18', title: "Investing in America's Underserved Communities", url: 'https://www.federalreserve.gov/newsevents/speech/barr20261118a.htm', src: 'fed' });
  assert.equal(r[2].date, '2026-11-19');
});

test('BIS RSS: Fed people only, real speech date from the description', () => {
  const r = T.parseBisRss(BIS);
  assert.equal(r.length, 1);
  assert.equal(r[0].who, 'williams');
  assert.equal(r[0].date, '2026-11-24'); // not the BIS posting day (Dec 3)
  assert.equal(r[0].title, 'The economic mixdown');
  assert.equal(T.textDate('London, 18 September 2026.'), '2026-09-18');
});

test('latest per person wins', () => {
  const l = T.latestBy(T.parseFedRss(FED).concat(T.parseBisRss(BIS)));
  assert.equal(l.jefferson.date, '2026-11-19');
  assert.deepEqual(Object.keys(l).sort(), ['barr', 'jefferson', 'williams']);
});

test('wired: route + card fetch', () => {
  const cf = fs.readFileSync(path.join(__dirname, '..', 'functions', '[[path]].js'), 'utf8');
  assert.match(cf, /'fed-speeches': fedSpeeches/);
  assert.match(fs.readFileSync(path.join(__dirname, '../js/fomc-votes.js'), 'utf8'), /\/\.netlify\/functions\/fed-speeches/);
});

test('card shows a speech only when it is newer than the hand-written stance', async () => {
  const sb = await runAllScripts(makeSandbox());
  const FV = sb.window.FV, D = sb.window.FOMC_DATA;
  const by = (id) => D.MEMBERS.find((m) => m.id === id);
  FV.setMode('stance');
  FV.setSpeeches({ jefferson: { date: '2026-11-19', title: 'Shocks', url: 'https://www.federalreserve.gov/x.htm' }, barr: { date: '2026-11-18', title: 'Old', url: 'https://www.federalreserve.gov/y.htm' }, powell: { date: '2026-12-01', title: 'P', url: 'javascript:alert(1)' } });
  assert.ok(FV.latestSpeech(by('jefferson')));          // 19 Nov > stance 13 Nov
  assert.equal(FV.latestSpeech(by('barr')), null);       // same day as the stance
  assert.equal(FV.latestSpeech(by('powell')), null);     // non-https link is dropped
  assert.match(sb.document.getElementById('fvList').innerHTML, /class="fv-speech"[^]*Shocks/);
});
