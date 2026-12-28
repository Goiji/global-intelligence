// World Risk Score keyword engine (index.html) — real-looking headlines, no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = require('../tools/stamp.js').readPage();
const i = html.indexOf('  const HIGH_RISK_TERMS'), j = html.indexOf('  function computeAnalysis(');
// eslint-disable-next-line no-new-func
const api = new Function(html.slice(i, j) + '\nreturn { scoreHeadline, scoreCategoryDetail, isOffTopic, pickTopStory };')();
const net = (t) => api.scoreHeadline(t).net;
const terms = (t) => api.scoreHeadline(t).hits.map((h) => h.term);

test('sports, entertainment and history stories are not counted as risk', () => {
  for (const t of [
    'Bills rally past Chiefs as defense recalls the War of 1812 in pregame tribute',
    'Premier League: Arsenal crash out of cup after penalty shootout',
    'Box office: war epic tops weekend with $60m debut',
    'Museum marks anniversary of World War II invasion of Normandy'
  ]) {
    assert.equal(net(t), 0, t);
    assert.ok(api.isOffTopic(t), t);
  }
});

test('phrases that only look risky score zero', () => {
  assert.equal(net('Apple and Google strike a deal on default search engine'), 0);
  assert.equal(net('Retailers brace for holiday price war'), 0);
  assert.equal(net('Former senator dies of heart attack, family says'), 0);
  assert.equal(net('Germany extends nuclear power plant life to 2030'), 0);
  assert.equal(net('Small plane crash kills two in Texas'), 1, 'only "kill" counts, not "crash"');
});

test('military phrases outweigh bare words and are not double-counted', () => {
  assert.deepEqual(terms('Israel launches military strikes on Lebanon'), ['military strike']);
  assert.equal(net('Israel launches military strikes on Lebanon'), 2);
  assert.ok(net('Russia launches missile strikes on Kyiv power grid') >= 2);
  assert.ok(net('China and US trade war deepens with new tariffs') >= 2.5);
  assert.equal(net('Leaders discuss war'), 1, 'bare "war" is a weak signal now');
});

test('negations do not count as risk', () => {
  assert.equal(net('Congress averts shutdown with last-minute bill'), 0);
  assert.equal(net('Economists see no recession in 2027'), 0);
  assert.ok(net('Ceasefire holds as talks end war in Gaza') < 0);
});

test('the same story from several outlets counts once', () => {
  const now = Date.parse('2026-11-16T09:00:00Z');
  const items = [
    { title: 'Iran launches missile attack on Israel - BBC News', pubDate: 'Mon, 16 Nov 2026 08:00:00 GMT' },
    { title: 'Iran launches missile attack on Israel, Israeli military says - Al Jazeera', pubDate: 'Mon, 16 Nov 2026 07:50:00 GMT' },
    { title: 'Missile attack: Iran launches strikes on Israel - The New York Times', pubDate: 'Mon, 16 Nov 2026 07:40:00 GMT' },
    { title: 'Global markets rally as oil prices stabilize', pubDate: 'Mon, 16 Nov 2026 07:00:00 GMT' }
  ];
  const r = api.scoreCategoryDetail(items, now);
  assert.equal(r.used, 2, 'three copies of the Iran story collapse into one');
  assert.ok(r.score > 50 && r.score < 80, `one risky + one calm story should land mid-high, got ${r.score}`);
});

test('newer headlines weigh more than old ones', () => {
  const now = Date.parse('2026-11-16T09:00:00Z');
  const freshRisk = api.scoreCategoryDetail([
    { title: 'Coup attempt reported in capital as troops seize state TV', pubDate: 'Mon, 16 Nov 2026 08:30:00 GMT' },
    { title: 'Peace deal reached after months of talks', pubDate: 'Sat, 14 Nov 2026 08:30:00 GMT' }
  ], now).score;
  const staleRisk = api.scoreCategoryDetail([
    { title: 'Peace deal reached after months of talks', pubDate: 'Mon, 16 Nov 2026 08:30:00 GMT' },
    { title: 'Coup attempt reported in capital as troops seize state TV', pubDate: 'Sat, 14 Nov 2026 08:30:00 GMT' }
  ], now).score;
  assert.ok(freshRisk > 50 && staleRisk < 50, `fresh=${freshRisk} stale=${staleRisk}`);
});

test('off-topic items are skipped so they do not dilute the category', () => {
  const r = api.scoreCategoryDetail([
    'NBA: Lakers beat Celtics in overtime thriller',
    'Russia launches missile strikes on Kyiv power grid',
    'Movie review: a quiet war drama'
  ]);
  assert.equal(r.used, 1);
  assert.ok(r.score >= 80, `got ${r.score}`);
  assert.equal(r.drivers[0].title, 'Russia launches missile strikes on Kyiv power grid');
});

// ---- Nov 2026 review: real headlines from 20 Nov 2026 (S&P 500 −3.7%, AI sell-off) ----
const NOW = Date.parse('2026-11-21T01:00:00Z');
const at = (h) => new Date(NOW - h * 3600e3).toUTCString();

test('market-news wording is recognised (the old rules scored these 0)', () => {
  for (const t of [
    'Japan core inflation soars to highest this year as energy subsidy expiry pushes up consumer prices',
    'Anthropic shares fall after blockbuster opening',
    "Anthropic's IPO Turmoil Caps $4 Trillion AI Wipeout on Wall Street",
    'Stocks Skid Into a Correction, as A.I. Worries Intensify',
    'S&P 500 Is Set for Longest Losing Run Since 2020: Markets Wrap',
    'The Federal Reserve Is Expected to Raise Interest Rates Next Month',
    'White House removes cyber-security chief after series of tech outages'
  ]) assert.ok(net(t) > 0, t);
});

test('a calm word that is negated or undone does not lower risk', () => {
  assert.ok(net('Why Anthropic’s blockbuster debut didn’t ease Wall Street’s AI fears') > 0, "didn't ease fears");
  assert.ok(!terms('Trump’s Ukraine Energy Truce Unravels as Russian Missiles Hit Kyiv').includes('truce'));
  assert.ok(net('Trump’s Ukraine Energy Truce Unravels as Russian Missiles Hit Kyiv') >= 2);
  assert.ok(net('Ceasefire holds as talks end war in Gaza') < 0, 'an intact ceasefire still lowers risk');
});

test('lifestyle pieces, listicles and names that contain "war" are not risk', () => {
  for (const t of [
    'These little-known investments could be among the best bargains in a crash',
    'Six AI-powered gadgets that could make your home office smarter',
    'The War Is Ravaging Ukraine’s Wildlife, Too',
    "Airbnb's divisive new house rules come into force"
  ]) assert.ok(api.isOffTopic(t), t);
  assert.equal(net('Department of War Publishes Eighth Release of Unidentified Anomalous Phenomena Files'), 0);
  assert.equal(net('Stocks hit a losing streak of five sessions'), 1, '"losing streak" is market news, not only sports');
});

test('the outlet name after " - " is not scored', () => {
  const r = api.scoreCategoryDetail([
    { title: 'Russian Offensive Campaign Assessment, November 19 - Institute for the Study of War', source: 'Institute for the Study of War', pubDate: at(2) }
  ], NOW);
  assert.equal(r.score, 50);
});

test('the five newest stories are scored, not the first five in feed order', () => {
  const calm = (n) => ({ title: `Diplomats meet in Geneva for round ${n} of routine consultations`, pubDate: at(20 + n) });
  const items = [calm(1), calm(2), calm(3), calm(4), calm(5),
    { title: 'Russian missiles land in Poland. NATO calls it a violation', pubDate: at(3) }];
  const r = api.scoreCategoryDetail(items, NOW);
  assert.ok(r.drivers.some((d) => d.title.startsWith('Russian missiles')), 'the newest story is counted');
  assert.ok(r.score > 50);
});

test("the category's own search word counts half, and stale or flagged items are skipped", () => {
  const items = [{ title: 'Leaders discuss war', pubDate: at(1) }];
  const plain = api.scoreCategoryDetail(items, NOW).score;
  const echoed = api.scoreCategoryDetail(items, NOW, 'geopolitics OR conflict OR war').score;
  assert.ok(echoed < plain && echoed > 50, `plain=${plain} echoed=${echoed}`);
  const r = api.scoreCategoryDetail([
    { title: 'Market crash wipes out savings', pubDate: at(24 * 30) },
    { title: 'Bank run fears grip regional lender', pubDate: at(2), onTopic: false },
    { title: 'Central bank holds steady', pubDate: at(1) }
  ], NOW);
  assert.equal(r.used, 1);
  assert.equal(r.score, 50);
});

test('one lone risky headline cannot push a category to the top of the scale', () => {
  const r = api.scoreCategoryDetail([{ title: 'Oil prices crash after surprise output hike', pubDate: at(1) }], NOW);
  assert.ok(r.score < 85, `got ${r.score}`);
});

test('a genuine sell-off day scores clearly high', () => {
  const r = api.scoreCategoryDetail([
    { title: "Anthropic's IPO Turmoil Caps $4 Trillion AI Wipeout on Wall Street - WSJ", source: 'WSJ', pubDate: at(1) },
    { title: 'Wall St ends sharply lower on AI selloff, S&P 500, Dow in correction - Reuters', source: 'Reuters', pubDate: at(2) },
    { title: 'S&P 500 sinks 3.7% and Nasdaq composite goes negative for the year as tech sell-off worsens - AP News', source: 'AP News', pubDate: at(2) },
    { title: 'S&P 500 Is Set for Longest Losing Run Since 2020: Markets Wrap - Bloomberg.com', source: 'Bloomberg.com', pubDate: at(1) }
  ], NOW, 'stock market OR wall street OR bonds');
  assert.ok(r.score >= 85, `got ${r.score}`);
});

test('chip shipment pauses and export curbs count as tech risk without the words ban or sanction', () => {
  for (const t of [
    'Nvidia hits pause on chip shipments to Southeast Asia',
    'TSMC halts exports of advanced chips to Chinese customers',
    'US tightens export curbs on AI chips',
    'Automakers warn of supply disruptions as chip shortage deepens'
  ]) assert.ok(net(t) >= 1, t + ' → ' + net(t));
  assert.deepEqual(terms('Nvidia hits pause on chip shipments to Southeast Asia'), ['halt shipments']);
  assert.ok(net('Washington lifts export curbs on Nvidia chips') <= 0, 'lifting curbs is not a risk');
});

test('tech gadget, deal and game headlines stay neutral', () => {
  for (const t of [
    'Apple MacBook Air drops to its lowest price ever in Black Friday deal',
    'GTA 6 trailer breaks YouTube record',
    'Samsung Galaxy S26 review: the best Android phone you can buy'
  ]) assert.equal(net(t), 0, t);
});

test('personal finance advice columns are skipped, not scored as market risk', () => {
  for (const t of [
    "I'm terrified of a market crash. Should I put $400,000 from my 401(k) into an annuity?",
    'I’m worried about a recession. Should I move my retirement savings to cash?',
    'My husband wants to sell all our stocks before the crash. Who is right?'
  ]) {
    assert.ok(api.isOffTopic(t), t);
    assert.equal(net(t), 0, t);
  }
  assert.ok(!api.isOffTopic('Stock market crash wipes out $2 trillion as Nasdaq plunges'));
  assert.ok(net('Stock market crash wipes out $2 trillion as Nasdaq plunges') >= 2);
});

test('shopping deals and holiday market-hours explainers are skipped, retail sales news is not', () => {
  for (const t of [
    'Is the stock market open on Black Friday? Here are the holiday trading hours - USA Today',
    'Our favorite headphones and earbuds are cheaper than ever ahead of Black Friday - The Verge',
    'Best Black Friday deals on TVs, laptops and AirPods',
    'Apple Watch drops to its lowest price ever, $100 off the Series 11',
    'Are stock markets open on Thanksgiving?'
  ]) {
    assert.ok(api.isOffTopic(t), t);
    assert.equal(net(t), 0, t);
  }
  for (const t of [
    'Black Friday online sales hit record $11 billion as shoppers pull back in stores',
    'Retailers brace for weak holiday sales as tariffs push prices higher',
    'US and China reach trade deal on chip export controls'
  ]) assert.ok(!api.isOffTopic(t), t);
});

test('review fixes (Nov 28): shopping discounts, fading worries, plural -ies', () => {
  assert.ok(api.isOffTopic('The M5 MacBook Air just got its biggest discount since Apple raised the price'));
  assert.ok(!api.isOffTopic('Fed cuts discount rate in emergency move'));
  assert.ok(net('China growth slows to weakest pace in decades') >= 0, 'slowing growth is not good news');
  assert.ok(net('Fed rate cut hopes fade as inflation stays hot') >= 0, 'fading cut hopes are not good news');
  assert.ok(!terms('Stocks climb as tensions fade').includes('tension'), 'fading tension is not a risk');
  assert.ok(terms('Asian stocks rallies after Wall Street rebound').includes('rally'));
});

test('a category whose feed failed is left out instead of scoring 50', () => {
  const src = require('../tools/stamp.js').readPage();
  assert.match(src, /feedResults = allFeeds\.filter\(f => !f\.listOnly && \(\(f\.items && f\.items\.length\) \|\| \(f\.titles && f\.titles\.length\)\)\)/);
});

test('a category with nothing from the last 7 days is not scored from old news', () => {
  const r = api.scoreCategoryDetail([
    { title: 'Market crash wipes out savings', pubDate: at(24 * 9) },
    { title: 'Bank run fears grip regional lender', pubDate: at(24 * 20) }
  ], NOW);
  assert.equal(r.used, 0);
  assert.deepEqual(r.drivers, []);
});

test('the World Risk Score skips unscored categories and never turns an empty result into RISK-ON', () => {
  const src = html.slice(html.indexOf('  function computeAnalysis('), html.indexOf('return { worldRiskScore, badge'));
  assert.match(src, /if\(!r\.used\) return;/);
  assert.match(src, /if\(!vals\.length\) return \{ worldRiskScore: null/);
  assert.match(src, /const pick = pickTopStory\(fresh, f\.q\);/);
  assert.match(html, /d\.worldRiskScore == null/);
});

test('animal and oddity stories are off topic (they rode into geopolitics on "conflict"/"killed")', () => {
  for (const t of ['Escaped tiger captured in India after eight-day search', 'Escaped tiger recaptured alive in India after a week on loose',
    'Leopard kills two villagers in human-wildlife conflict']) {
    assert.ok(api.isOffTopic(t), t);
    assert.equal(net(t), 0, t);
  }
  for (const t of ['Stocks slide deeper into bear market', 'Russia strikes Snake Island again', 'Israel launches military strikes on Lebanon']) {
    assert.ok(!api.isOffTopic(t), t);
  }
});

test('news list hides off-topic stories and shows a story told by two outlets only once', () => {
  const k = html.indexOf('  const DEDUPE_STOP'), l = html.indexOf('  const SCORE_HEADLINES');
  const a = html.indexOf('  function storyKey(title)'), b = html.indexOf('  function newsAgo(ts)');
  // eslint-disable-next-line no-new-func
  const { buildNewsList } = new Function('isOffTopic', 'stripSource', 'cleanHeadline',
    html.slice(k, l) + html.slice(a, b) + '\nreturn { buildNewsList };')(api.isOffTopic, (t) => t, (t) => String(t || ''));
  const now = new Date().toUTCString();
  const list = buildNewsList([{ key: 'geopolitical', label: 'Geo', items: [
    { title: 'Escaped tiger captured in India after eight-day search', pubDate: now },
    { title: 'Iran and US resume nuclear talks in Oman', pubDate: now },
    { title: 'Iran, US resume nuclear talks in Oman - Reuters', pubDate: now },
    { title: 'Coup attempt reported in capital', pubDate: now, onTopic: false }
  ] }]);
  assert.deepEqual(list.map((x) => x.title), ['Iran and US resume nuclear talks in Oman']);
});

test('Top Events picks the strongest fresh story in a category, not Google\'s first item', () => {
  const now = Date.parse('2026-12-28T11:20:00Z');
  const ago = (h) => new Date(now - h * 3600000).toUTCString();
  const items = [
    { title: 'As Yemen\'s war escalates, consumers cut spending and businesses suffer', pubDate: ago(6) },
    { title: 'Live Updates: Trump Says U.S. Has Launched Military Strike on Cuba - The New York Times', source: 'The New York Times', pubDate: ago(0.1) },
    { title: 'Diplomats meet in Geneva', pubDate: ago(0.05) }
  ];
  assert.match(api.pickTopStory(items, 'war OR conflict', now).title, /Cuba/);
  // nothing risky at all → newest story
  assert.equal(api.pickTopStory([{ title: 'Diplomats meet', pubDate: ago(3) }, { title: 'Leaders gather', pubDate: ago(1) }], '', now).title, 'Leaders gather');
  assert.equal(api.pickTopStory([], '', now), null);
});

test('World Risk Score = 60% category average + 40% highest category, and history is rescored from saved categories', () => {
  const k = html.indexOf('  function blendRiskScore('), m = html.indexOf('  function computeAnalysis(');
  // eslint-disable-next-line no-new-func
  const f = new Function(html.slice(k, m) + '\nreturn { blendRiskScore, riskBadge, riskHistory };')();
  // 28 Dec 2026: geopolitics 92 (US strike on Cuba), others 45–58 — plain average was 60
  const cats = { geopolitics: 92, economic: 50, energy: 58, financial: 45, tech: 57 };
  assert.equal(f.blendRiskScore(cats), 73);
  assert.equal(f.riskBadge(73), 'DEFENSIVE');
  assert.equal(f.riskBadge(75), 'CRISIS');
  assert.equal(f.blendRiskScore({ a: 50, b: 50 }), 50);   // all equal → unchanged
  assert.equal(f.blendRiskScore({}), null);
  const hist = f.riskHistory(JSON.stringify([
    { date: '2026-12-01', score: 55 },                      // no categories saved → can't be rescored, dropped
    { date: '2026-12-27', score: 52, cats: { a: 40, b: 70 } },
    { date: '2026-12-28', score: 60, cats }
  ]));
  assert.deepEqual(hist.map((h) => [h.date, h.score]), [['2026-12-27', 61], ['2026-12-28', 73]]);
  assert.deepEqual(f.riskHistory('not json'), []);
  assert.match(html, /const worldRiskScore = blendRiskScore\(categories\);/);
});
