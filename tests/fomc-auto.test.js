// FOMC votes read from the Fed statement (netlify/functions/fomc-votes.js) — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('../netlify/functions/fomc-votes.js').__test;

const page = (body) => `<html><body><div id="article"><p>${body}</p><p>For media inquiries, please email media@frb.gov or call 202-452-2955.</p></div><p>Implementation Note issued</p></body></html>`;

test('hold with a mix of cut and wording dissents (Apr 2026 wording)', () => {
  const p = T.parseStatement(page('the Committee decided to maintain the target range for the federal funds rate at 3‑1/2 to 3‑3/4 percent. ... Voting for the monetary policy action were Jerome H. Powell, Chair; John C. Williams, Vice Chair; Christopher J. Waller. Voting against this action were Stephen I. Miran, who preferred to lower the target range for the federal funds rate by 1/4 percentage point at this meeting; and Beth M. Hammack, Neel Kashkari, and Lorie K. Logan, who supported maintaining the target range for the federal funds rate but did not support inclusion of an easing bias in the statement at this time.'));
  assert.equal(p.decision, 'hold');
  assert.equal(p.range, '3.50–3.75%');
  assert.deepEqual(p.dissents, { miran: 'cut25', hammack: 'holdHawk', kashkari: 'holdHawk', logan: 'holdHawk' });
});

test('hike with no dissent, and a hold with hike dissents (Sep / Oct 2026 wording)', () => {
  const sep = T.parseStatement(page('the Committee decided to raise the target range for the federal funds rate by 1/4 percentage point to 3-3/4 to 4 percent, in support of the Federal Reserve\'s dual mandate.'));
  assert.deepEqual(sep, { decision: 'hike25', range: '3.75–4.00%', dissents: {} });
  const oct = T.parseStatement(page('the Committee decided to maintain the target range for the federal funds rate at 3-3/4 to 4 percent, in support of the Federal Reserve\'s dual mandate. The Committee will deliver price stability. Voting against the monetary policy action were Lisa D. Cook and Beth M. Hammack, who preferred to raise the target range for the federal funds rate by 1/4 percentage point at this meeting.'));
  assert.deepEqual(oct.dissents, { cook: 'hike25', hammack: 'hike25' });
  const big = T.parseStatement(page('decided to raise the target range for the federal funds rate by 1/2 percentage point to 4-1/4 to 4-1/2 percent. Voting against the action was Christopher J. Waller, who preferred to raise the target range for the federal funds rate by 3/4 percentage point. Voting against this action was John Doe, who preferred no change.'));
  assert.equal(big.decision, 'hike50');
  assert.equal(big.range, '4.25–4.50%');
  assert.throws(() => T.parseStatement('<p>nothing here</p>'));
});

test('only statements that are out are fetched; next meeting comes from the schedule', async (t) => {
  T._clearCache();
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (u) => {
    urls.push(String(u));
    return { ok: true, status: 200, text: async () => page('decided to raise the target range for the federal funds rate by 1/4 percentage point to 4 to 4-1/4 percent.') };
  });
  const before = await T.buildPayload('2026-10-28', Date.parse('2026-12-09T15:00:00Z'));
  assert.deepEqual(before.meetings, []);
  assert.equal(before.next, '2026-12-09');
  const after = await T.buildPayload('2026-10-28', Date.parse('2026-12-10T02:00:00Z'));
  assert.equal(after.meetings.length, 1);
  assert.equal(after.meetings[0].date, '2026-12-09');
  assert.equal(after.meetings[0].range, '4.00–4.25%');
  assert.equal(after.next, '2027-01-27');
  assert.match(urls[0], /monetary20261209a\.htm$/);
});

test('registered on Cloudflare and used by the voters card', () => {
  const cf = fs.readFileSync(path.join(__dirname, '../functions/[[path]].js'), 'utf8');
  assert.match(cf, /'fomc-votes': fomcVotes/);
  const js = fs.readFileSync(path.join(__dirname, '../js/fomc-votes.js'), 'utf8');
  assert.match(js, /\/\.netlify\/functions\/fomc-votes\?after=/);
});

test('the card adds a statement vote once, mapping last names to members', async () => {
  const { makeSandbox, runAllScripts } = require('./dom-stub.js');
  const sb = await runAllScripts(makeSandbox());
  const D = sb.FOMC_DATA, n = D.MEETINGS.length;
  const j = { meetings: [{ date: '2027-01-27', decision: 'hike25', range: '4.00–4.25%', dissents: { waller: 'hike50', miran: 'cut25' } }], next: '2027-03-17' };
  assert.equal(sb.FV.mergeAuto(j), 1);
  assert.equal(sb.FV.mergeAuto(j), 0, 'not added twice');
  const last = D.MEETINGS[D.MEETINGS.length - 1];
  assert.equal(D.MEETINGS.length, n + 1);
  assert.deepEqual(JSON.parse(JSON.stringify(last.dissents)), { waller: 'hike50' }, 'unknown names are ignored');
  assert.equal(D.nextMeeting, '2027-03-17');
  const kash = D.MEMBERS.find((m) => m.id === 'kashkari');
  assert.equal(sb.FV.memberVote(D.MEETINGS.find((m) => m.date === '2026-12-09'), kash), 'hike25');
  assert.equal(sb.FV.memberVote({ date: '2027-01-27', decision: 'hold', dissents: {}, auto: true }, kash), null, 'rotating seat unknown next year');
});
