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

test('big: CPI + FOMC up to 200 days; a month with no CPI date gets an estimated mid-month one', () => {
  const { bigEvents } = require('../netlify/functions/calendar.js').__test;
  const now = new Date('2026-12-28T03:00:00Z');
  const b = bigEvents([[{ key: 'fomc', date: '2027-01-27', at: '2027-01-27T19:00:00Z' }, { key: 'cpi', date: '2027-02-11', at: '2027-02-11T13:30:00Z' }, { key: 'jobs', date: '2027-01-08' }, { key: 'fomc', date: '2027-12-08' }]], now);
  assert.ok(b.every((e) => e.key === 'cpi' || e.key === 'fomc'));
  assert.ok(!b.some((e) => e.date === '2027-12-08'), 'beyond 200 days left out');
  assert.ok(!b.some((e) => e.date === '2026-12-15'), 'past estimate left out');
  assert.deepEqual(b.filter((e) => e.key === 'cpi' && e.date.startsWith('2027-02')).map((e) => e.date), ['2027-02-11'], 'known date wins over the estimate');
  assert.equal(b.find((e) => e.date === '2027-01-15').estimated, true);
  assert.equal(b[0].date, '2027-01-15');
});

test('BLS schedule page rows → next year\'s dates (the iCal feed stops at year end)', () => {
  const { blsPageEvents } = require('../netlify/functions/calendar.js').__test;
  const html = '<p>Last Modified Date: Dec. 1, 2026</p><table><tr><th>Reference Month</th><th>Release Date</th><th>Release Time</th></tr>'
    + '<tr><td>December 2026</td><td>Jan. 13, 2027</td><td>08:30&nbsp;AM</td></tr>'
    + '<tr><td>May 2027</td><td>Jun. 10, 2027</td><td>08:30 AM</td></tr>'
    + '<tr><td>August 2027</td><td>Sept. 14, 2027</td><td>10:00 AM</td></tr></table>';
  const ev = blsPageEvents(html, 'cpi');
  assert.deepEqual(ev.map((e) => e.date), ['2027-01-13', '2027-06-10', '2027-09-14']);
  assert.equal(ev[0].at, '2027-01-13T13:30:00.000Z');
  assert.equal(ev[1].at, '2027-06-10T12:30:00.000Z', 'summer time');
  assert.equal(ev[2].at, '2027-09-14T14:00:00.000Z');
  assert.ok(ev.every((e) => e.key === 'cpi' && e.source === 'bls'));
  assert.deepEqual(blsPageEvents('<html>blocked</html>', 'cpi'), []);
});
