// Netlify Function: each Fed official's latest published speech, so the FOMC voters card can show
// "latest remarks" with a date and link that update themselves. The lean (hike / hold / cut) stays
// hand-written in js/fomc-data.js — this only says WHEN someone last spoke and WHERE to read it.
//
//   GET /.netlify/functions/fed-speeches
//   → { latest: { <surname, lower case>: { date, title, url, src } }, fetchedAt, errors? }
//
// Sources (both rolling windows of recent items):
//   • Fed Board RSS   https://www.federalreserve.gov/feeds/speeches.xml  — governors and the chair
//     item title "Surname, Speech title", link …/speech/{surname}{yyyymmdd}{a|b}.htm
//   • BIS central bankers' speeches (RSS 1.0)  https://www.bis.org/doclist/cbspeeches.rss — also carries
//     Reserve Bank presidents (e.g. Williams). Speaker in <cb:surname>; dc:date is the BIS posting day,
//     so the real speech date is taken from the description ("…, 18 September 2026").

const TIMEOUT_MS = 7000;
const TTL_S = 60 * 60;
const FED_RSS = 'https://www.federalreserve.gov/feeds/speeches.xml';
const BIS_RSS = 'https://www.bis.org/doclist/cbspeeches.rss';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

let memCache = null; // { data, expiresAt }

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)', Accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', iacute: 'í', uuml: 'ü', eacute: 'é', ouml: 'ö', aacute: 'á', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' };
function decode(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, n) => (ENT[n.toLowerCase()] != null ? ENT[n.toLowerCase()] : m))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const tag = (xml, name) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(xml); return m ? decode(m[1]) : ''; };
const surnameKey = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z-]/g, '');

// Fed Board RSS → [{ who, date, title, url, src }]
function parseFedRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const it = m[1];
    const rawTitle = tag(it, 'title'), url = tag(it, 'link');
    const c = rawTitle.indexOf(',');
    if (c < 1) continue;
    const who = surnameKey(rawTitle.slice(0, c));
    const title = rawTitle.slice(c + 1).trim();
    let date = null;
    const um = /\/speech\/[a-z-]+(\d{4})(\d{2})(\d{2})[a-z]?\.htm/i.exec(url);
    if (um) date = `${um[1]}-${um[2]}-${um[3]}`;
    else { const d = new Date(tag(it, 'pubDate')); if (!isNaN(d)) date = d.toISOString().slice(0, 10); }
    if (who && date && /^https:\/\//.test(url)) out.push({ who, date, title, url, src: 'fed' });
  }
  return out;
}

// "… 18 September 2026." → '2026-09-18' (last date in the text)
function textDate(s) {
  let last = null;
  for (const m of String(s || '').matchAll(/\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})\b/gi)) {
    last = `${m[3]}-${String(MONTHS.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return last;
}

// BIS RSS 1.0 → Fed officials only
function parseBisRss(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<item\b[^>]*rdf:about="([^"]+)"[^>]*>([\s\S]*?)<\/item>/gi)) {
    const it = m[2];
    const desc = tag(it, 'description');
    if (!/Federal Reserve/i.test(desc)) continue;
    const who = surnameKey(tag(it, 'cb:surname') || tag(it, 'dc:creator').split(/\s+/).pop());
    const url = tag(it, 'link') || m[1];
    const date = textDate(desc) || (tag(it, 'dc:date') || '').slice(0, 10);
    const title = tag(it, 'cb:simpleTitle') || tag(it, 'title');
    if (who && /^\d{4}-\d{2}-\d{2}$/.test(date) && /^https:\/\//.test(url)) out.push({ who, date, title, url, src: 'bis' });
  }
  return out;
}

// newest per person; on the same day prefer the Fed's own page
function latestBy(items) {
  const latest = {};
  for (const x of items) {
    const cur = latest[x.who];
    if (!cur || x.date > cur.date || (x.date === cur.date && cur.src !== 'fed' && x.src === 'fed')) latest[x.who] = { date: x.date, title: x.title, url: x.url, src: x.src };
  }
  return latest;
}

async function buildPayload() {
  const errors = {};
  const [fed, bis] = await Promise.all([
    fetchText(FED_RSS).then(parseFedRss).catch((e) => { errors.fed = e.message; return []; }),
    fetchText(BIS_RSS).then(parseBisRss).catch((e) => { errors.bis = e.message; return []; })
  ]);
  if (!fed.length && !bis.length) throw new Error('no speeches from either source' + (Object.keys(errors).length ? ': ' + JSON.stringify(errors) : ''));
  const out = { latest: latestBy(fed.concat(bis)), fetchedAt: new Date().toISOString() };
  if (Object.keys(errors).length) out.errors = errors;
  return out;
}

exports.handler = async function () {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=${TTL_S}, s-maxage=${TTL_S}`
  };
  const now = Date.now();
  if (memCache && now < memCache.expiresAt) return { statusCode: 200, headers, body: JSON.stringify(memCache.data) };
  try {
    const data = await buildPayload();
    memCache = { data, expiresAt: now + (data.errors ? 300 : TTL_S) * 1000 };
    return { statusCode: 200, headers, body: JSON.stringify(data) };
  } catch (e) {
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { parseFedRss, parseBisRss, textDate, latestBy, surnameKey, _clearCache: () => { memCache = null; } };
