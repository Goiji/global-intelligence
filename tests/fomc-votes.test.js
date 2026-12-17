// FOMC voters card (Macro Map tab): data sanity + ordering/summary — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const load = () => runAllScripts(makeSandbox());

test('card sits in the Macro Map tab with its data + script and an (i) tip', () => {
  const tab = HTML.slice(HTML.indexOf('<section id="macroTab"'));
  assert.match(tab, /id="fomcCard"/);
  assert.match(tab, /id="fvArc"[\s\S]*id="fvList"/);
  assert.match(tab, /id="fomcCard"[\s\S]*?class="tip-btn"/);
  assert.ok(HTML.indexOf('window.FOMC_DATA =') < HTML.indexOf('window.FV ='), 'data loads before the card script');
});

test('roster: 12 voters, 1 chair, 7 governors incl. chair, NY + 4 rotating presidents', async () => {
  const sb = await load();
  const D = sb.window.FOMC_DATA;
  assert.equal(D.MEMBERS.length, 12);
  const roles = D.MEMBERS.reduce((o, m) => { o[m.role] = (o[m.role] || 0) + 1; return o; }, {});
  assert.deepEqual(roles, { chair: 1, ny: 1, gov: 6, bank: 4 });
  assert.equal(new Set(D.MEMBERS.map((m) => m.id)).size, 12);
});

test('meetings: in date order, known codes, dissenters are current members', async () => {
  const sb = await load();
  const D = sb.window.FOMC_DATA, FV = sb.window.FV;
  const ids = new Set(D.MEMBERS.map((m) => m.id));
  D.MEETINGS.forEach((mt, i) => {
    if(i) assert.ok(mt.date > D.MEETINGS[i - 1].date);
    assert.ok(FV.CODES[mt.decision], mt.date);
    Object.entries(mt.dissents).forEach(([id, v]) => { assert.ok(ids.has(id), id); assert.ok(FV.CODES[v], v); assert.notEqual(v, mt.decision); });
  });
  assert.ok(D.nextMeeting > D.MEETINGS[D.MEETINGS.length - 1].date, 'next meeting is after the last one');
  D.MEMBERS.forEach((m) => { const l = m.stance && m.stance.lean; assert.ok(l === null || (l >= -2 && l <= 2), m.id); });
});

test('a member votes with the majority unless listed as a dissenter, and not before joining', async () => {
  const sb = await load();
  const { memberVote } = sb.window.FV;
  const D = sb.window.FOMC_DATA;
  const oct = D.MEETINGS.find((m) => m.date === '2026-10-28');
  const by = (id) => D.MEMBERS.find((m) => m.id === id);
  assert.equal(memberVote(oct, by('cook')), 'hike25');
  assert.equal(memberVote(oct, by('powell')), 'hold');
  assert.equal(memberVote(D.MEETINGS[0], by('warsh')), null); // joined in May 2026
});

test('ordering runs dove → hawk; summary counts add up to 12', async () => {
  const sb = await load();
  const FV = sb.window.FV;
  ['stance', 'vote'].forEach((mode) => {
    const list = FV.sortMembers(mode);
    assert.equal(list.length, 12);
    const s = FV.summary(mode);
    assert.equal(s.hike + s.leanHike + s.hold + s.leanCut + s.cut + s.unknown, 12, mode);
  });
  const s = FV.summary('vote');
  assert.equal(s.hike, 12, 'Dec 9: all 12 voted to hike 0.25%');
  const byStance = FV.sortMembers('stance'), top = Math.max(...sb.window.FOMC_DATA.MEMBERS.map((m) => m.stance.lean ?? -9));
  assert.equal(byStance[11].stance.lean, top, 'most hawkish member is last');
  assert.equal(FV.stanceLook(0.5).en, 'Leaning hike');
  assert.equal(FV.stanceLook(null).en, 'Not said');
});

test('renders the arc and 12 rows (+ header) in both modes', async () => {
  const sb = await load();
  const doc = sb.document;
  ['vote', 'stance'].forEach((m) => {
    sb.window.FV.setMode(m);
    const arc = doc.getElementById('fvArc').innerHTML, list = doc.getElementById('fvList').innerHTML;
    assert.equal((arc.match(/class="fv-dot"/g) || []).length, 12, m);
    assert.equal((list.match(/class="fv-row"/g) || []).length, 12, m);
    assert.match(doc.getElementById('fvFoot').innerHTML, /2026|๒๕/);
  });
});

test('dot plot: columns add up, drawn under the arc', async () => {
  const sb = await load();
  const P = sb.window.FOMC_DATA.DOTPLOT;
  const tot = P.cols.map((c) => Object.values(c.dots).reduce((a, b) => a + b, 0));
  assert.equal(tot.join(), "18,18,17,17,18");
  const html = sb.window.FV.dotPlotHtml();
  assert.equal((html.match(/<circle /g) || []).length, 88);
  assert.match(sb.document.getElementById('fvArc').innerHTML, /class="fv-dp"/);
});
