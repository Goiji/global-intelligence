// Economic calendar rows link to their indicator card on the Overview tab.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const JS = fs.readFileSync(path.join(__dirname, '../js/overview.js'), 'utf8');
const HTML = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');

test('calendar rows map to card ids that exist on the page', () => {
  const m = /const CAL_CARD = \{([^}]*)\}/.exec(JS);
  assert.ok(m, 'CAL_CARD map must exist');
  const ids = [...m[1].matchAll(/:\s*'([^']+)'/g)].map(x => x[1]);
  assert.ok(ids.includes('claims'), 'jobless claims row must link to the claims card');
  for(const id of ids) assert.match(HTML, new RegExp('id="' + id + '"'), 'missing card #' + id);
});

test('calendar rows are clickable and keyboard-reachable', () => {
  assert.match(JS, /cal-item\[data-go\]/);
  assert.match(JS, /role="button" tabindex="0"/);
  assert.match(HTML, /\.cal-item\.go\{cursor:pointer/);
});
