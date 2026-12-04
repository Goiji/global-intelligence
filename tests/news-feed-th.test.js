// Thai headlines are translated once on the server (?th=1) and cached, instead of every browser
// spending the shared MyMemory quota on the same titles.
const test = require('node:test');
const assert = require('node:assert');
const fn = require('../netlify/functions/news-feed.js');
const T = fn.__test;

test('addThai: translates new titles once, reuses the cache, skips bad replies', async (t) => {
  const realFetch = global.fetch;
  t.after(() => { global.fetch = realFetch; T._resetTh(); });
  T._resetTh();
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    assert.match(url, /langpair=en\|th/);
    assert.match(url, /&de=/);
    const q = decodeURIComponent(url.match(/q=([^&]+)/)[1]);
    const out = q === 'Bad one' ? 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' : 'หุ้น &amp; ' + q;
    return { ok: true, status: 200, json: async () => ({ responseStatus: 200, responseData: { translatedText: out } }) };
  };
  const items = [{ title: 'Stocks fall' }, { title: 'Stocks fall' }, { title: 'ข่าวไทย' }, { title: 'Bad one' }];
  await T.addThai(items, {});
  assert.equal(items[0].th, 'หุ้น & Stocks fall');
  assert.equal(items[1].th, 'หุ้น & Stocks fall');
  assert.equal(items[2].th, undefined, 'already Thai');
  assert.equal(items[3].th, undefined, 'quota warning is not used as a headline');
  assert.equal(calls.length, 2, 'duplicate title translated once');
  // after a quota warning, no more calls for a while; cached titles still come back
  const again = [{ title: 'Stocks fall' }, { title: 'New story' }];
  await T.addThai(again, {});
  assert.equal(again[0].th, 'หุ้น & Stocks fall');
  assert.equal(again[1].th, undefined);
  assert.equal(calls.length, 2);
  assert.equal(T.badTranslation('Stocks fall'), true, 'an untranslated English reply is not kept');
});

test('page asks for Thai headlines only in Thai mode and seeds its translation cache', () => {
  const src = require('fs').readFileSync(require.resolve('../js/overview.js'), 'utf8');
  assert.match(src, /\(EN \? '' : '&th=1'\)/);
  assert.match(src, /it\.th && it\.title && !_translationCache\.has\(it\.title\)\) _translationCache\.set\(it\.title, it\.th\)/);
});
