// 🏛️ US Treasury auction results: data function, card wiring, calendar rows and the asset-tilt vote. Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fn = require('../netlify/functions/treasury-auctions.js');
const T = fn.__test;
const cal = require('../netlify/functions/calendar.js').__test;
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

// a TreasuryDirect record (amounts in $ bn → dollars as strings, like the API)
const rec = (o) => ({
  type: o.type || 'Note', securityTerm: o.term || '10-Year', originalSecurityTerm: o.orig || o.term || '10-Year',
  competitiveAuctionCloseDate: o.date + 'T00:00:00', bidToCoverRatio: String(o.btc), highYield: String(o.y || 4.5), medianYield: '4.4',
  primaryDealersCompetitiveParAwarded: String(o.pd * 1e9), directBiddersCompetitiveParAwarded: String(o.dir * 1e9), indirectBiddersCompetitiveParAwarded: String(o.ind * 1e9),
  reopening: o.re ? 'Yes' : 'No', cusip: o.cusip || ('C' + o.date), offeringAmount: '39000000000'
});
const NOW = Date.parse('2026-12-11T03:00:00Z');
// six plain 10-year auctions, then the one being judged
const history = ['2026-06-10', '2026-07-08', '2026-08-12', '2026-09-09', '2026-10-07', '2026-11-10'].map((date) => rec({ date, btc: 2.5, pd: 10, dir: 20, ind: 70 }));

test('parse: notes/bonds only, maturity from what is sold now, shares of the competitive award', () => {
  const a = T.parse(rec({ date: '2026-12-08', term: '9-Year 11-Month', orig: '10-Year', re: true, btc: 2.64, pd: 1.552, dir: 8.7628, ind: 28.4703 }));
  assert.equal(a.years, 10);
  assert.equal(a.term, '10-Year');
  assert.equal(a.reopening, true);
  assert.equal(a.dealerPct, 4);
  assert.equal(a.indirectPct, 73.4);
  assert.equal(a.directPct, 22.6);
  // a 2-year auction that reopens an old 5-year note is a 2-year auction
  assert.equal(T.parse(rec({ date: '2026-01-26', term: '2-Year', orig: '5-Year', btc: 2.7, pd: 5, dir: 19, ind: 44 })).years, 2);
  assert.equal(T.parse(rec({ date: '2026-12-08', term: '29-Year 10-Month', type: 'Bond', btc: 2.5, pd: 1, dir: 4, ind: 15 })).years, 30);
  assert.equal(T.parse({ ...rec({ date: '2026-12-08', btc: 2.5, pd: 1, dir: 1, ind: 1 }), type: 'TIPS' }), null);
  assert.equal(T.parse({ ...rec({ date: '2026-12-08', btc: 2.5, pd: 1, dir: 1, ind: 1 }), securityTerm: '13-Week' }), null);
  assert.equal(T.parse({ ...rec({ date: '2026-12-08', btc: 2.5, pd: 1, dir: 1, ind: 1 }), bidToCoverRatio: '' }), null);
});

test('grade: each auction vs the previous 6 of the same maturity, thresholds 0.10x / 2 pts / 3 pts', () => {
  const strong = T.grade([...history, rec({ date: '2026-12-08', btc: 2.6, pd: 8, dir: 19, ind: 73 })].map(T.parse), NOW);
  assert.equal(strong[0].date, '2026-12-08');
  assert.deepEqual(strong[0].avg, { btc: 2.5, dealerPct: 10, indirectPct: 70, n: 6 });
  assert.deepEqual(strong[0].parts, { btc: 1, dealer: 1, indirect: 1 });
  assert.equal(strong[0].score, 3);
  assert.equal(strong[0].grade, 'strong');
  const weak = T.grade([...history, rec({ date: '2026-12-08', btc: 2.35, pd: 14, dir: 20, ind: 66 })].map(T.parse), NOW);
  assert.equal(weak[0].score, -3);
  assert.equal(weak[0].grade, 'weak');
  const meh = T.grade([...history, rec({ date: '2026-12-08', btc: 2.55, pd: 11, dir: 19, ind: 70 })].map(T.parse), NOW);
  assert.equal(meh[0].score, 0);
  assert.equal(meh[0].grade, 'normal');
  // other maturities are not mixed in; fewer than 3 earlier auctions → no grade
  const g = T.grade([...history, rec({ date: '2026-12-07', term: '3-Year', btc: 3, pd: 1, dir: 1, ind: 98 })].map(T.parse), NOW);
  const three = g.find((a) => a.years === 3);
  assert.equal(three.avg, null);
  assert.equal(three.score, null);
  // only the last ~120 days are returned, the older ones are still used as history
  assert.ok(strong.every((a) => a.date >= '2026-08-13'));
});

test('overall = mean score of the last 30 days', () => {
  const now = NOW;
  assert.deepEqual(T.overall([{ date: '2026-12-08', score: 3 }, { date: '2026-11-24', score: 0 }, { date: '2026-10-01', score: -3 }], now), { score: 1.5, grade: 'strong', n: 2, from: '2026-11-11' });
  assert.equal(T.overall([{ date: '2026-12-08', score: -1 }, { date: '2026-12-01', score: -2 }], now).grade, 'weak');
  assert.equal(T.overall([{ date: '2026-12-08', score: 1 }, { date: '2026-12-01', score: -1 }], now).grade, 'normal');
  assert.equal(T.overall([{ date: '2026-12-08', score: null }], now), null);
});

test('upcoming: coupon auctions only, at 1:00 pm New York', () => {
  const up = T.parseUpcoming([
    { type: 'Bill', securityTerm: '13-Week', competitiveAuctionCloseDate: '2026-12-14T00:00:00' },
    { type: 'Note', securityTerm: '20-Year', competitiveAuctionCloseDate: '2026-12-16T00:00:00' },
    { type: 'Bond', securityTerm: '19-Year 10-Month', reopening: 'Yes', competitiveAuctionCloseDate: '2026-12-16T00:00:00', offeringAmount: '13000000000' },
    { type: 'Note', securityTerm: '2-Year', competitiveAuctionCloseDate: '2026-12-01T00:00:00' }
  ], '2026-12-11');
  assert.equal(up.length, 2);
  assert.equal(up[1].years, 20);
  assert.equal(up[1].reopening, true);
  assert.equal(up[1].at, '2026-12-16T18:00:00.000Z');   // 1 pm EST
  assert.equal(T.nyOnePm('2026-07-15'), '2026-07-15T17:00:00.000Z');   // 1 pm EDT
  const ev = cal.auctionEvents(JSON.stringify([{ type: 'Note', securityTerm: '10-Year', competitiveAuctionCloseDate: '2027-01-12T00:00:00' }]), new Date('2026-12-11T00:00:00Z'));
  assert.deepEqual(ev.map((e) => [e.key, e.date, e.years]), [['auction', '2027-01-12', 10]]);
  // two auctions on the same day both stay in the calendar
  const merged = cal.mergeEvents([[{ key: 'auction', date: '2026-12-16', years: 20 }, { key: 'auction', date: '2026-12-16', years: 5 }]], new Date('2026-12-11T00:00:00Z'));
  assert.equal(merged.length, 2);
});

test('handler: reads TreasuryDirect notes, bonds and upcoming; 502 when it is down with no saved copy', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  const seen = [];
  let down = false;
  global.fetch = async (url) => {
    url = String(url); seen.push(url);
    if (down || /githubusercontent/.test(url)) return { ok: false, status: 503, json: async () => ({}) };
    const body = /type=Note/.test(url) ? [...history, rec({ date: '2026-12-08', btc: 2.64, pd: 1.5, dir: 8.8, ind: 28.5 })]
      : /type=Bond/.test(url) ? [rec({ date: '2026-12-10', type: 'Bond', term: '30-Year', btc: 2.57, pd: 1.8, dir: 4.6, ind: 15.6 })]
      : [{ type: 'Note', securityTerm: '20-Year', competitiveAuctionCloseDate: '2099-01-01T00:00:00' }];
    return { ok: true, status: 200, json: async () => body };
  };
  T._clearCache();
  let r = await fn.handler({});
  let b = JSON.parse(r.body);
  assert.equal(r.statusCode, 200);
  assert.ok(seen.some((u) => /treasurydirect\.gov\/TA_WS\/securities\/auctioned\?format=json&type=Note/.test(u)));
  assert.ok(seen.some((u) => /type=Bond/.test(u)) && seen.some((u) => /upcoming/.test(u)));
  assert.ok(b.auctions.length >= 2);
  assert.equal(b.upcoming[0].years, 20);
  assert.equal(b.source, 'TreasuryDirect');
  down = true;
  T._clearCache();
  r = await fn.handler({});
  assert.equal(r.statusCode, 502);
});

test('card: on the Overview just above the asset-tilt card, route registered, script loaded, calendar row jumps to it', () => {
  const i = HTML.indexOf('id="auctionCard"');
  assert.ok(i > HTML.indexOf('id="ovBrief"') && i < HTML.indexOf('id="allocCard"'), 'just above the asset-tilt card (Doy, 2026-12-11)');
  assert.ok(i < HTML.indexOf('<section id="marketsTab"'), 'inside the Overview tab');
  assert.match(HTML, /data-sec="auctionCard"/);
  for (const id of ['taVerdict', 'taLatest', 'taMarkets', 'taTable', 'taNext', 'taWarn']) assert.match(HTML, new RegExp(`id="${id}"`));
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'functions/[[path]].js'), 'utf8'), /'treasury-auctions': treasuryAuctions/);
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /<script src="js\/treasury-auctions\.js\?v=[0-9a-f]+"><\/script>/);
  assert.match(fs.readFileSync(path.join(root, 'js/overview.js'), 'utf8'), /auction:'auctionCard'/);
});

test('card verdict, market read and the asset-tilt rule agree', async () => {
  const w = await runAllScripts(makeSandbox());
  const { overallView, marketRead, scoreLabel } = w.__taTest;
  const rule = w.__allocTest.RULES.find((r) => r.key === 'auction');
  assert.ok(rule, 'auction rule in RULES');
  const read = (score) => JSON.parse(JSON.stringify(rule.read(w.__allocTest.normalize({ auction: { overall: { score, n: 6 }, latest: { years: 10, btc: 2.6 } } }).auction)));
  const eff = (s) => Object.fromEntries(marketRead(s).map((r) => [r.k, r.e]));

  assert.equal(overallView({ score: 1.2, n: 6 }).cls, 'g');
  assert.deepEqual(read(1.2).now, { bond: 1, spx: 1, tech: 1, gold: 1, btc: 1 });
  assert.deepEqual(eff(2), { bond: 'up', spx: 'up', tech: 'up', gold: 'up', btc: 'up', usd: 'fl' });

  assert.equal(overallView({ score: -1, n: 6 }).cls, 'r');
  assert.deepEqual(read(-1).now, { bond: -1, spx: -1, tech: -1, gold: -1, btc: -1 });
  assert.deepEqual(eff(-2), { bond: 'dn', spx: 'dn', tech: 'dn', gold: 'dn', btc: 'dn', usd: 'fl' });

  assert.equal(overallView({ score: 0.4, n: 6 }).cls, 'w');
  assert.equal(read(0.4).now, undefined);
  assert.ok(read(0.4).nowWhy);
  assert.ok(marketRead(0).every((r) => r.e === 'fl' && r.why));

  assert.equal(scoreLabel(3).dot, '🟢');
  assert.equal(scoreLabel(0).dot, '🟡');
  assert.equal(scoreLabel(-2).dot, '🔴');
  assert.equal(scoreLabel(null).dot, '⚪');
});

test('handler: reads the copy the GitHub Action keeps (TreasuryDirect refuses Cloudflare)', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._clearCache(); });
  global.fetch = async (url) => {
    url = String(url);
    if (/treasurydirect\.gov/.test(url)) return { ok: false, status: 525, json: async () => ({}) };
    assert.equal(url, T.GH_COPY);
    return { ok: true, status: 200, json: async () => ({ fetchedAt: new Date().toISOString(), notes: [...history, rec({ date: '2026-12-08', btc: 2.64, pd: 1.5, dir: 8.8, ind: 28.5 })], bonds: [],
      upcoming: [{ type: 'Bond', securityTerm: '20-Year', competitiveAuctionCloseDate: '2099-01-01T00:00:00' }] }) };
  };
  T._clearCache();
  const b = JSON.parse((await fn.handler({})).body);
  assert.equal(b.auctions[0].date, '2026-12-08');
  assert.ok(b.fetchedAt);
  assert.match(b.source, /GitHub/);
  assert.equal((await T.upcomingRows())[0].securityTerm, '20-Year');
  const wf = fs.readFileSync(path.join(__dirname, '..', '.github/workflows/treasury-auctions.yml'), 'utf8');
  assert.match(wf, /tools\/fetch-auctions\.js/);
  assert.match(wf, /data-auctions/);
});

test('bell line for the latest auction is short: result, yield, bid-to-cover vs usual', async () => {
  const w = await runAllScripts(makeSandbox());
  const line = w.__taTest.alertLine({ years: 20, score: 2, yield: 5.44, btc: 2.8, avg: { btc: 2.64 } });
  assert.match(line, /5\.440%/);
  assert.match(line, /2\.80/);
  assert.match(line, /2\.64/);
  assert.ok(line.length < 120);
  assert.equal(w.__taTest.alertLine(null), '');
});
