// Zoom / pan shared by every backtest chart (window.btZoom in js/backtest-spx.js). Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

function fakeSvg() {
  const attrs = { viewBox: '0 0 1000 400' }, on = {};
  return { attrs, on, style: {},
    getAttribute: (k) => attrs[k], setAttribute: (k, v) => { attrs[k] = v; },
    addEventListener: (t, f) => { on[t] = f; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 500, height: 200 }) };
}

test('btZoom: Ctrl+wheel zooms the time axis at the cursor, drag pans inside the chart, double-click resets', async () => {
  const sb = await runAllScripts(makeSandbox());
  const svg = fakeSvg(), kids = [], cls = new Set();
  const box = { appendChild: (e) => kids.push(e), classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)) } };
  let moves = 0;
  const Z = sb.btZoom(box, svg, () => moves++, { L: 50, R: 50 });
  assert.equal(kids.length, 1, 'zoom buttons added');
  svg.on.wheel({ deltaY: 10, deltaX: 0, ctrlKey: false, clientX: 250, clientY: 100, preventDefault: () => {} });
  assert.equal(svg.attrs.viewBox, '0 0 1000 400', 'a plain wheel scrolls the page');
  let stopped = false;
  svg.on.wheel({ deltaY: -70, deltaX: 0, ctrlKey: true, clientX: 250, clientY: 100, preventDefault: () => { stopped = true; } });
  assert.ok(stopped);
  const [x, y, w, h] = svg.attrs.viewBox.split(' ').map(Number);
  assert.ok(w < 1000 && y === 0 && h === 400, 'only the time axis zooms');
  assert.ok(Math.abs(x + w / 2 - 500) < 1, 'zoomed around the cursor');
  assert.equal(svg.attrs.preserveAspectRatio, 'none');
  assert.ok(cls.has('bt-zoomed'));
  assert.equal(Math.round(Z.toSvg(250, 100).x), 500);
  svg.on.pointerdown({ pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
  svg.on.pointermove({ pointerId: 1, clientX: 5000, clientY: 100 });
  svg.on.pointerup({ pointerId: 1 });
  assert.equal(Number(svg.attrs.viewBox.split(' ')[0]), 0, 'pan stops at the left edge');
  svg.on.dblclick();
  assert.equal(svg.attrs.viewBox.split(' ').map(Number).join(' '), '0 0 1000 400');
  assert.ok(!cls.has('bt-zoomed') && moves > 0);
});

test('zoom buttons are styled in the Backtest tab', () => {
  assert.match(HTML, /#backtestTab \.bt-zoom\{/);
});
