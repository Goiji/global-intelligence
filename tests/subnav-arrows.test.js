const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('section bars get left/right scroll arrows that show only when the bar overflows', () => {
  assert.match(HTML, /\['btcSubnav', 'btSubnav', 'ovSubnav'\]\.forEach/);
  assert.match(HTML, /nav\.querySelectorAll\('button\[data-sec\]'\)/, 'arrows must not count as section buttons');
  assert.match(HTML, /mkArrow\('prev'\), nextA = mkArrow\('next'\)/);
  assert.match(HTML, /nextA\.classList\.toggle\('show', max > 2 && nav\.scrollLeft < max - 2\)/);
  assert.match(HTML, /\.btc-subnav \.sn-arrow\.show/);
});
