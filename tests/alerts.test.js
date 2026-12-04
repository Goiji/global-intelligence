// 🔔 "What changed" card (js/alerts.js) — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const reading = (key, now, nowWhy, next = {}, nextWhy = '') => ({ key, go: key + 'Card', name: key.toUpperCase(), txt: '1', now, next, nowWhy, nextWhy });
const rows = (tilts) => Object.entries(tilts).map(([k, t]) => ({ asset: { k, name: k }, now: { tilt: t } }));

test('a rule whose vote changes is listed once, with the old and new reason', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const first = A.diff({ readings: [reading('vix', { spx: 1 }, 'calm'), reading('hy', {}, 'normal')], rows: rows({ spx: 'ow1' }), used: 2, total: 2 }, null);
  assert.equal(first.changes.length, 0, 'nothing to compare on the first visit');
  const second = A.diff({ readings: [reading('vix', { spx: -1, gold: 1 }, 'heavy fear'), reading('hy', {}, 'normal')], rows: rows({ spx: 'uw1' }), used: 2, total: 2 }, first);
  const vix = second.changes.find((c) => c.key === 'vix');
  assert.equal(vix.from, 'calm');
  assert.equal(vix.to, 'heavy fear');
  assert.equal(vix.col, 'now');
  assert.equal(second.changes.filter((c) => c.key === 'hy').length, 0, 'unchanged rules are not listed');
  const t = second.changes.find((c) => c.key === 'tilt:spx');
  assert.ok(t, 'overall tilt change listed');
  assert.equal(t.dir, -1);
});

test('missing indicators keep their old state; the overall tilt is only compared with every indicator loaded', async () => {
  const sb = await runAllScripts(makeSandbox());
  const A = sb.__alertsTest;
  const a = A.diff({ readings: [reading('vix', { spx: 1 }, 'calm'), reading('pi', {}, 'far')], rows: rows({ btc: 'ow1' }), used: 2, total: 2 }, null);
  const b = A.diff({ readings: [reading('vix', { spx: 1 }, 'calm')], rows: rows({ btc: 'mix' }), used: 1, total: 2 }, a);
  assert.equal(b.changes.length, 0);
  assert.ok(b.snap.pi, 'pi kept');
  assert.equal(b.tilt.btc, 'ow1', 'partial load does not overwrite the tilt');
});

test('card markup: always shown (empty state explains itself), Thai and English explainer, script loaded before the tilt table', () => {
  assert.match(HTML, /<section class="card full" id="alertsCard">/);
  assert.match(HTML, /id="alertsList"/);
  assert.match(HTML, /id="alertsNotify" hidden/);
  assert.ok(HTML.indexOf('js/alerts.js') < HTML.indexOf('js/allocation.js'));
  assert.ok(HTML.indexOf('id="alertsCard"') < HTML.indexOf('id="pricesCard"'), 'near the top of the Overview tab');
});
