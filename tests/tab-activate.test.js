// Every lazy section exposes window.<name>Activate; index.html's tab switcher must call each one,
// or that section stays on "Loading…" forever (happened to btHitsActivate on 2026-12-04).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

test('every window.*Activate defined in js/ is called by the tab switcher', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const names = new Set();
  for (const f of fs.readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(root, 'js', f), 'utf8');
    for (const m of src.matchAll(/window\.(\w+Activate)\s*=/g)) names.add(m[1]);
  }
  assert.ok(names.size >= 10);
  const missing = [...names].filter((n) => !new RegExp('window\\.' + n + '\\(\\)').test(html));
  assert.deepStrictEqual(missing, []);
});
