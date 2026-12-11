// Tests for the ☀ | ☾ theme switch (top bar, next to ไทย | Eng).
//
//   • no choice saved → follows the device (prefers-color-scheme), as before
//   • a saved choice ('gi-theme' in localStorage) wins over the device: GI_DARK, giC() and
//     <html style="color-scheme"> (which drives every light-dark() in the CSS) all follow it
//   • the buttons sit in the top bar beside the language switch

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { HTML } = require('./dom-stub.js');

const HEAD = /<script>([\s\S]*?)<\/script>/.exec(HTML)[1];

function run({ saved, deviceDark }) {
  const store = new Map(saved ? [['gi-theme', saved]] : []);
  let reloads = 0;
  const meta = { content: 'light dark', setAttribute(k, v) { this[k] = v; } };
  const g = {
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) },
    matchMedia: () => ({ matches: !!deviceDark, addEventListener() {} }),
    location: { search: '', href: 'https://example.test/', reload: () => { reloads++; } },
    document: {
      documentElement: { style: {}, lang: '' },
      querySelector: (q) => (q.includes('color-scheme') ? meta : null),
      querySelectorAll: () => [],
      addEventListener() {}
    },
    URL
  };
  g.window = g;
  vm.runInNewContext(HEAD, g);
  return { g, store, meta, reloads: () => reloads };
}

test('no saved choice follows the device', () => {
  const dark = run({ deviceDark: true });
  assert.equal(dark.g.GI_DARK, true);
  assert.equal(dark.g.document.documentElement.style.colorScheme, undefined);
  assert.equal(dark.meta.content, 'light dark');
  assert.equal(run({ deviceDark: false }).g.GI_DARK, false);
});

test('a saved choice wins over the device', () => {
  const r = run({ saved: 'dark', deviceDark: false });
  assert.equal(r.g.GI_DARK, true);
  assert.equal(r.g.document.documentElement.style.colorScheme, 'dark');
  assert.equal(r.meta.content, 'dark');
  assert.equal(r.g.giC('#06080e'), '#0c1626', 'script-drawn colours use the dark pair');
  const l = run({ saved: 'light', deviceDark: true });
  assert.equal(l.g.GI_DARK, false);
  assert.equal(l.g.giC('#06080e'), '#ffffff');
});

test('choosing a theme is remembered; a new theme reloads, the same one does not', () => {
  const r = run({ deviceDark: false });
  r.g.giSetTheme('dark');
  assert.equal(r.store.get('gi-theme'), 'dark');
  assert.equal(r.g.document.documentElement.style.colorScheme, 'dark');
  assert.equal(r.reloads(), 1);
  const s = run({ deviceDark: true });
  s.g.giSetTheme('dark');
  assert.equal(s.store.get('gi-theme'), 'dark');
  assert.equal(s.reloads(), 0);
});

test('the theme switch sits in the top bar beside the language switch', () => {
  const nav = /<nav class="tabbar">([\s\S]*?)<\/nav>/.exec(HTML)[1];
  assert.match(nav, /class="lang-toggle theme-toggle"/);
  assert.match(nav, /data-theme-choice="light"/);
  assert.match(nav, /data-theme-choice="dark"/);
  assert.ok(nav.indexOf('theme-toggle') < nav.indexOf('class="lang-toggle"'), 'theme switch sits just before ไทย | Eng');
});
