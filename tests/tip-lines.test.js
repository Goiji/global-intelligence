// (i) tooltips: label on its own line, " · " parts one per line — run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { HTML, makeSandbox, runAllScripts } = require('./dom-stub.js');

const POPS = [...HTML.matchAll(/class="tip-pop"[^>]*>([\s\S]*?)<\/div><\/div>/g)].map((m) => m[1]);
const PARAS = POPS.flatMap((pop) => [...pop.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1]));

test('tooltip paragraphs split into lines without losing or reordering text', async () => {
  const sb = await runAllScripts(makeSandbox());
  assert.ok(PARAS.length > 300, 'found ' + PARAS.length);
  let split = 0;
  for (const inner of PARAS) {
    const out = sb.tipLinesHtml(inner);
    if (!out) continue;
    split++;
    const lines = [...out.matchAll(/<span class="tip-line">([\s\S]*?)<\/span>(?=<span class="tip-line">|$)/g)].map((m) => m[1]);
    for (const l of lines) {
      const opens = (l.match(/<(b|span|a|i|em|strong)\b/g) || []).length, closes = (l.match(/<\/(b|span|a|i|em|strong)>/g) || []).length;
      assert.equal(opens, closes, 'unbalanced: ' + l.slice(0, 80));
    }
    // same visible text: only the label colon and the " · " separators are gone
    const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/[:·]/g, ' ').replace(/\s+/g, ' ').trim();
    assert.equal(text(out), text(inner), inner.slice(0, 80));
  }
  assert.ok(split > 250, 'split ' + split);
});

test('heading and bullets', async () => {
  const sb = await runAllScripts(makeSandbox());
  assert.equal(sb.tipLinesHtml('<b>อ่านค่า:</b> สูง = ดี · ต่ำ (ราว 1 · 2) = แย่'),
    '<span class="tip-head"><b>อ่านค่า</b></span><span class="tip-line">สูง = ดี</span><span class="tip-line">ต่ำ (ราว 1 · 2) = แย่</span>');
  assert.equal(sb.tipLinesHtml('<b>คืออะไร:</b> ประโยคเดียว'), '<span class="tip-head"><b>คืออะไร</b></span><span class="tip-text">ประโยคเดียว</span>');
  assert.equal(sb.tipLinesHtml('<b>A · B</b> ข้อความ'), null);
  assert.equal(sb.tipLinesHtml('ก <b>x · y</b> ข · ค'), '<span class="tip-line">ก <b>x · y</b> ข</span><span class="tip-line">ค</span>');
});
