// Jobs report dates when BLS/FRED have none yet — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { jobsRuleEvents } = require('../netlify/functions/calendar.js').__test;

test('jobs report fills months with no BLS/FRED date: first Friday, New Year moves it a week, July 4th the day before', () => {
  const now = new Date('2026-12-04T14:00:00Z');
  const ev = jobsRuleEvents([{ key: 'jobs', date: '2026-12-04' }], now);
  assert.deepEqual(ev.map((e) => e.date), ['2027-01-08', '2027-02-05'], 'Dec known; Jan 1 2027 is a Friday holiday');
  assert.equal(ev[0].at, '2027-01-08T13:30:00.000Z', '8:30 ET in winter');
  assert.ok(ev.every((e) => e.estimated));
  const jul = jobsRuleEvents([], new Date('2026-07-01T00:00:00Z'));
  assert.equal(jul[0].date, '2026-07-02', 'July 3 2026 is the observed holiday → Thursday');
  assert.equal(jobsRuleEvents([], new Date('2026-09-01T00:00:00Z'))[0].date, '2026-09-04');
});
