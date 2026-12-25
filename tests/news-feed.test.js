// Unit tests for news-feed.js — run with:  npm test
//
// The RSS parser is the risky part of that function (there is no XML library in a Netlify
// function bundle by default), so it is pinned down here with a realistic Google News snippet,
// including the entity escapes and the nested <source> node that Google always emits.

const test = require('node:test');
const assert = require('node:assert/strict');
const { __test } = require('../netlify/functions/news-feed.js');

const { parseRssItems, decodeEntities, stripTags, cleanText } = __test;

const SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>opec - Google News</title>
    <item>
      <title>OPEC+ agrees to raise output by 137,000 bpd &amp; signals caution</title>
      <link>https://news.google.com/rss/articles/CBMiABC?oc=5</link>
      <guid isPermaLink="false">CBMiABC</guid>
      <pubDate>Fri, 11 Sep 2026 09:15:00 GMT</pubDate>
      <description>&lt;a href="https://example.com/x"&gt;OPEC+&lt;/a&gt;&amp;nbsp;agrees output hike</description>
      <source url="https://www.reuters.com">Reuters</source>
    </item>
    <item>
      <title><![CDATA[Oil slides as demand worries grow — &#39;traders wary&#39;]]></title>
      <link>https://news.google.com/rss/articles/CBMiDEF</link>
      <pubDate>Fri, 11 Sep 2026 08:00:00 GMT</pubDate>
      <description><![CDATA[<p>Brent fell 1.2%</p>]]></description>
      <source url="https://www.bloomberg.com">Bloomberg</source>
    </item>
    <item>
      <pubDate>Fri, 11 Sep 2026 07:00:00 GMT</pubDate>
      <description>headline-less item must be dropped</description>
    </item>
  </channel>
</rss>`;

test('decodeEntities handles named, decimal and hex escapes', () => {
  assert.equal(decodeEntities('a &amp; b'), 'a & b');
  assert.equal(decodeEntities('&#39;quoted&#39;'), "'quoted'");
  assert.equal(decodeEntities('&#x2014;dash'), '\u2014dash');
  assert.equal(decodeEntities('&lt;b&gt;'), '<b>');
  assert.equal(decodeEntities('x&nbsp;y'), 'x y');
  // ampersand replacement must run last, otherwise double-escaped text is decoded twice
  assert.equal(decodeEntities('&amp;lt;'), '&lt;');
});

test('stripTags and cleanText collapse markup and whitespace', () => {
  assert.equal(stripTags('<a href="x">hi</a> there'), ' hi  there');
  assert.equal(cleanText('<p>  a\n\n  b </p>', 100), 'a b');
  assert.equal(cleanText('abcdef', 3), 'abc');
});

test('parseRssItems extracts title/description/link/date/source', () => {
  const items = parseRssItems(SAMPLE);
  assert.equal(items.length, 2); // the headline-less third item is dropped
  assert.equal(items[0].title, 'OPEC+ agrees to raise output by 137,000 bpd & signals caution');
  assert.equal(items[0].description, 'OPEC+ agrees output hike'); // tags stripped, entities decoded
  assert.equal(items[0].pubDate, 'Fri, 11 Sep 2026 09:15:00 GMT');
  assert.equal(items[0].source, 'Reuters');
  assert.equal(items[1].title, "Oil slides as demand worries grow — 'traders wary'");
  assert.equal(items[1].description, 'Brent fell 1.2%');
});

test('parseRssItems never returns markup for the frontend to inject', () => {
  const items = parseRssItems(SAMPLE);
  for (const it of items) {
    for (const field of ['title', 'description', 'source']) {
      assert.ok(!/<[^>]*>/.test(it[field]), `${field} still contains markup: ${it[field]}`);
    }
  }
});

test('parseRssItems is tolerant of empty or broken documents', () => {
  assert.deepEqual(parseRssItems(''), []);
  assert.deepEqual(parseRssItems('<rss><channel></channel></rss>'), []);
  assert.deepEqual(parseRssItems(undefined), []);
});

test('Bing News fallback: used when Google answers 503, real article link unwrapped', async () => {
  const fn = require('../netlify/functions/news-feed.js');
  const BING_RSS = '<rss><channel><item><title>Oil rises on supply fears</title>' +
    '<link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;aid=&amp;url=https%3a%2f%2fexample.com%2fstory&amp;c=1&amp;mkt=en-us</link>' +
    '<description>Brent up 2%</description><pubDate>Sun, 16 Nov 2026 01:23:00 GMT</pubDate><News:Source>Reuters</News:Source></item></channel></rss>';
  const orig = global.fetch;
  const seen = [];
  global.fetch = async (url) => {
    seen.push(String(url));
    if (String(url).includes('news.google.com')) return new Response('busy', { status: 503 });
    if (String(url).includes('bing.com/news/search')) return new Response(BING_RSS, { status: 200 });
    return new Response('{}', { status: 429 });
  };
  try {
    const out = await fn.handler({ queryStringParameters: { q: 'oil' } });
    assert.equal(out.statusCode, 200);
    const body = JSON.parse(out.body);
    assert.equal(body.source, 'bing-news');
    assert.equal(body.items[0].title, 'Oil rises on supply fears');
    assert.equal(body.items[0].link, 'https://example.com/story');
    assert.equal(body.items[0].source, 'Reuters');
    assert.ok(seen[1].includes('format=rss'));
  } finally {
    global.fetch = orig;
  }
});

test('publisher RSS fallback: Google 503 → topic feeds merged newest-first, deduped', async () => {
  const fn = require('../netlify/functions/news-feed.js');
  const feed = (items) => '<rss><channel>' + items.map(([t, d]) => `<item><title>${t}</title><link>https://x/${encodeURIComponent(t)}</link><pubDate>${d}</pubDate></item>`).join('') + '</channel></rss>';
  const orig = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('news.google.com')) return new Response('busy', { status: 503 });
    if (u.includes('bbci.co.uk')) return new Response(feed([['Old war story', 'Sat, 15 Nov 2026 01:00:00 GMT'], ['Same headline', 'Sun, 16 Nov 2026 01:00:00 GMT']]), { status: 200 });
    if (u.includes('aljazeera')) return new Response(feed([['Fresh conflict news', 'Sun, 16 Nov 2026 02:00:00 GMT'], ['Same headline', 'Sun, 16 Nov 2026 01:00:00 GMT']]), { status: 200 });
    return new Response('nope', { status: 500 });
  };
  try {
    const out = await fn.handler({ queryStringParameters: { q: 'geopolitics OR war', cat: 'geopolitical' } });
    assert.equal(out.statusCode, 200);
    const body = JSON.parse(out.body);
    assert.equal(body.source, 'publisher-rss');
    // stories mentioning a search term ("war") come first, then the rest newest-first
    assert.deepEqual(body.items.map((i) => i.title), ['Old war story', 'Fresh conflict news', 'Same headline']);
  } finally {
    global.fetch = orig;
  }
});

test('every topic key used by the page has publisher feeds', () => {
  const fs = require('node:fs');
  const html = require('../tools/stamp.js').readPage();
  const keys = [...html.matchAll(/\{ key:'(\w+)',\s+label:tr\([^)]*\),\s+q:/g)].map((m) => m[1]);
  assert.ok(keys.length >= 5, 'found the feed list');
  for (const k of keys) assert.ok(require('../netlify/functions/news-feed.js').__test.CATEGORY_FEEDS[k], 'feeds for ' + k);
});

test('Thai publisher feeds keep only market / economy / politics stories (no PR or lifestyle filler)', async (t) => {
  const { fromCategoryFeeds } = require('../netlify/functions/news-feed.js').__test;
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  const item = (title, h) => `<item><title>${title}</title><link>https://x/${encodeURIComponent(title)}</link><pubDate>Mon, 16 Nov 2026 0${h}:00:00 GMT</pubDate><description></description></item>`;
  const rss = '<rss><channel>' + [
    item('ราคาทองวันนี้ ปรับลง 450 บาท', 9),
    item('ส่องสนามกอล์ฟการกุศล 50 ปี', 8),
    item('พช. จัด MUTELU MARKET ชวนช้อป OTOP', 7),
    item('กนง. คงดอกเบี้ยนโยบาย 1.25%', 6),
    item('จับตาชอร์ตเซลคืนชีพ สัดส่วนขายชอร์ตสูง', 5),
  ].join('') + '</channel></rss>';
  global.fetch = async () => ({ ok: true, status: 200, text: async () => rss });
  const items = await fromCategoryFeeds('เศรษฐกิจไทย OR ค่าเงินบาท OR ราคาทอง', 'th', 'thai');
  const titles = items.map((i) => i.title);
  assert.ok(titles.includes('ราคาทองวันนี้ ปรับลง 450 บาท'));
  assert.ok(titles.includes('กนง. คงดอกเบี้ยนโยบาย 1.25%'));
  assert.ok(titles.includes('จับตาชอร์ตเซลคืนชีพ สัดส่วนขายชอร์ตสูง'));
  assert.ok(!titles.some((x) => /กอล์ฟ|MUTELU/.test(x)), 'filler dropped');
});

test('English publisher feeds drop off-topic section filler when enough stories are on topic', async (t) => {
  const { fromCategoryFeeds, CATEGORY_FEEDS } = require('../netlify/functions/news-feed.js').__test;
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  const item = (title, h) => `<item><title>${title}</title><link>https://x/${encodeURIComponent(title)}</link><pubDate>Fri, 20 Nov 2026 1${h}:00:00 GMT</pubDate><description></description></item>`;
  // real BBC Business headlines from 20 Nov 2026
  const rss = '<rss><channel>' + [
    item('Anthropic shares fall after blockbuster opening', 9),
    item('GTA 6 drives spike in download demand, as estimated sales top $2.3bn', 8),
    item("Airbnb's divisive new house rules come into force", 7),
    item("Tinned food and long-life milk boost retail sales after 'Be Ready' campaign launch", 6),
    item('Japan core inflation soars to highest this year as energy subsidy expiry pushes up consumer prices', 5),
    item("Peterson: The Fed's chairman sees an AI revolution coming", 4),
  ].join('') + '</channel></rss>';
  global.fetch = async () => ({ ok: true, status: 200, text: async () => rss });
  assert.ok(CATEGORY_FEEDS.economic.length >= 1);
  const titles = (await fromCategoryFeeds('federal reserve OR inflation OR interest rates', 'en', 'economic')).map((i) => i.title);
  assert.ok(titles.some((x) => x.startsWith('Japan core inflation')));
  assert.ok(titles.some((x) => x.startsWith('Anthropic shares fall')));
  assert.ok(!titles.some((x) => /GTA 6|Airbnb/.test(x)), 'lifestyle / gaming filler dropped: ' + titles.join(' | '));
});

test('when too few stories are on topic, filler is kept for the list but flagged so it is not scored', async (t) => {
  const { fromCategoryFeeds } = require('../netlify/functions/news-feed.js').__test;
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  const rss = '<rss><channel>' +
    '<item><title>Oil prices climb as OPEC signals cuts</title><pubDate>Fri, 20 Nov 2026 10:00:00 GMT</pubDate></item>' +
    '<item><title>Celebrity chef opens new restaurant</title><pubDate>Fri, 20 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '</channel></rss>';
  global.fetch = async () => ({ ok: true, status: 200, text: async () => rss });
  const items = await fromCategoryFeeds('oil price OR energy crisis OR OPEC', 'en', 'energy');
  assert.equal(items.find((i) => i.title.startsWith('Oil')).onTopic, undefined);
  assert.equal(items.find((i) => i.title.startsWith('Celebrity')).onTopic, false);
});

test('animal stories are flagged off topic from every source, even when they match a search term', async (t) => {
  const { fromCategoryFeeds, flagOffTopic } = require('../netlify/functions/news-feed.js').__test;
  const flagged = flagOffTopic([{ title: 'Escaped tiger captured in India after eight-day search' }, { title: 'Russia masses troops on border' },
    { title: 'Stocks extend bear market losses' }]);
  assert.deepEqual(flagged.map((i) => i.onTopic), [false, undefined, undefined]);
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; });
  const rss = '<rss><channel>' +
    '<item><title>Tiger that killed two in human-animal conflict is captured</title><pubDate>Fri, 20 Nov 2026 12:00:00 GMT</pubDate></item>' +
    ['Russia strikes Kyiv', 'Iran talks stall', 'NATO summit opens', 'Gaza ceasefire holds'].map((x, n) =>
      `<item><title>${x}</title><pubDate>Fri, 20 Nov 2026 0${n}:00:00 GMT</pubDate></item>`).join('') +
    '</channel></rss>';
  global.fetch = async () => ({ ok: true, status: 200, text: async () => rss });
  const items = await fromCategoryFeeds('geopolitics OR conflict OR war', 'en', 'geopolitical');
  assert.ok(!items.some((i) => /Tiger/.test(i.title)), items.map((i) => i.title).join(' | '));
});

test('a story needs its topic\'s own words, not just the search words, from every source', () => {
  const { isRelevant, flagOffTopic } = require('../netlify/functions/news-feed.js').__test;
  const yes = [['geopolitical', 'Russia strikes Kyiv overnight'], ['geopolitical', 'Thailand and Cambodia clash at border, president warns'],
    ['geopolitical', 'Trump says talks with Xi went well'], ['economic', 'Fed holds rates steady'], ['energy', 'Oil prices climb as OPEC+ cuts'],
    ['financial', 'Wall Street ends higher as yields fall'], ['techAi', 'Nvidia unveils new AI chip']];
  const no = [['geopolitical', 'The Bookies Bookstore offers titles from Cold War to Canada'], ['geopolitical', 'Local school board election heats up'],
    ['geopolitical', 'Escaped tiger recaptured alive in India after a week on loose'], ['geopolitical', 'Senator resigns over conflict of interest'],
    ['economic', 'Best pizza places in Denver'], ['energy', 'Olive oil prices soar in Spain'], ['financial', 'Retailers brace for holiday price war']];
  for (const [c, t] of yes) assert.equal(isRelevant({ title: t }, c), true, t);
  for (const [c, t] of no) assert.equal(isRelevant({ title: t }, c), false, t);
  assert.equal(isRelevant({ title: 'ราคาทองวันนี้' }, 'thai'), null, 'Thai keeps its own STRICT_TOPICS list');
  assert.deepEqual(flagOffTopic([{ title: 'The Bookies Bookstore offers titles from Cold War to Canada' }], 'geopolitical')[0].onTopic, false);
});

test('the headline decides: a summary that mentions war does not pull a bookstore into geopolitics, and company stories about a war windfall stay out', () => {
  const { isRelevant } = require('../netlify/functions/news-feed.js').__test;
  assert.equal(isRelevant({ title: 'The Bookies Bookstore offers titles from Cold War to Canada',
    description: 'The Denver bookstore stocks books on war, government, diplomacy and history' }, 'geopolitical'), false);
  assert.equal(isRelevant({ title: 'BP weathered takeover talk. Now investors want to know what it’ll do with its Iran war windfall' }, 'geopolitical'), false);
  assert.equal(isRelevant({ title: 'Defense stocks rise as Russia war drags on' }, 'geopolitical'), false);
  assert.equal(isRelevant({ title: 'Oil stocks jump as Israel strikes Iran' }, 'geopolitical'), true);
  assert.equal(isRelevant({ title: 'Ukraine war briefing: Putin agrees to holiday ceasefire and prisoner swap in ‘constructive’ Trump call' }, 'geopolitical'), true);
  assert.equal(isRelevant({ title: 'Dozens killed in Sudan as fighting spreads' }, 'geopolitical'), true);
});

test('long Google News links are kept whole, never cut', () => {
  const { cleanLink } = __test;
  const id = 'CBMiiAR' + 'A'.repeat(690);
  const url = 'https://news.google.com/rss/articles/' + id + '?oc=5&hl=th&gl=TH&ceid=TH:th';
  const xml = '<rss><channel><item><title>Long link story</title><link>' + url.replace(/&/g, '&amp;') + '</link></item>'
    + '<item><title>CDATA link</title><link><![CDATA[https://example.com/a?b=1&c=2]]></link></item></channel></rss>';
  const items = parseRssItems(xml);
  assert.equal(items[0].link, url);
  assert.equal(items[1].link, 'https://example.com/a?b=1&c=2');
  assert.equal(cleanLink('javascript:alert(1)'), '');
  assert.equal(cleanLink('https://x.com/' + 'a'.repeat(5000)), ''); // dropped, not cut
});
