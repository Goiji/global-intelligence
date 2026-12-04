// Netlify Function: FOMC votes read from the Fed's own statement, so the voters card on the Macro Map
// tab updates itself after each meeting instead of waiting for a hand edit of js/fomc-data.js.
//
//   GET /.netlify/functions/fomc-votes?after=YYYY-MM-DD
//   → { meetings: [{ date, decision, range, dissents: { <last name, lower case>: code }, url }], next, errors? }
//     meetings = every scheduled statement day after `after` whose statement is out (oldest first)
//     next     = the next scheduled statement day (YYYY-MM-DD), or null
//   codes: 'cut50' 'cut25' 'hold' 'holdHawk' 'hike25' 'hike50' (same as js/fomc-votes.js)
//
// Source: https://www.federalreserve.gov/newsevents/pressreleases/monetaryYYYYMMDDa.htm, released at 2:00 pm ET.
// The decision comes from "decided to raise/lower/maintain the target range …" and the votes from the
// "Voting against …" sentence ("…, who preferred to lower the target range … by 1/4 percentage point").
// Member stances (what each one says about the NEXT meeting) are still hand-written in js/fomc-data.js.

const TIMEOUT_MS = 7000;
const TTL_S = 30 * 60;
const STATEMENT = (d) => 'https://www.federalreserve.gov/newsevents/pressreleases/monetary' + d.replace(/-/g, '') + 'a.htm';
const { FOMC_STATEMENT_DATES } = require('./fred-data.js').__test;

let memCache = new Map(); // after → { data, expiresAt }
const parsedCache = new Map(); // date → parsed meeting (a statement never changes once out)

async function fetchText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)', Accept: 'text/html' } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

// "3-3/4" → 3.75 · "4" → 4
function fracNum(s) {
  const m = /^(\d+)(?:-(\d)\/(\d))?$/.exec(String(s).trim());
  if (!m) return null;
  return Number(m[1]) + (m[2] ? Number(m[2]) / Number(m[3]) : 0);
}
const pct = (v) => v.toFixed(2);

// "… by 1/4 percentage point" / "by 50 basis points" → 'hike25' etc. dir = 'raise' | 'lower'
function moveCode(dir, text) {
  const half = /1\/2 percentage point|50 basis points|one-half percentage point/i.test(text);
  if (dir === 'raise') return half ? 'hike50' : 'hike25';
  return half ? 'cut50' : 'cut25';
}

function plainText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#8209;|&#8208;|&#8211;|&ndash;|[\u2010\u2011\u2012\u2013]/g, '-')
    .replace(/\s+/g, ' ');
}

// statement HTML → { decision, range, dissents: { lastName: code } }
function parseStatement(html) {
  const t = plainText(html);
  let decision = null;
  const dm = /decided to (raise|lower|maintain|reduce|increase)\s+the target range for the federal funds rate(.{0,120}?)percent(?!age)/i.exec(t);
  if (!dm) throw new Error('no decision sentence');
  const verb = dm[1].toLowerCase();
  if (verb === 'maintain') decision = 'hold';
  else decision = moveCode(verb === 'raise' || verb === 'increase' ? 'raise' : 'lower', dm[2]);
  const rm = /(\d+(?:-\d\/\d)?) to (\d+(?:-\d\/\d)?)\s*$/.exec(dm[2].trim());
  const lo = rm ? fracNum(rm[1]) : null, hi = rm ? fracNum(rm[2]) : null;
  const range = lo != null && hi != null ? `${pct(lo)}–${pct(hi)}%` : null;

  const dissents = {};
  const vm = /Voting against (?:the|this) (?:monetary policy )?action (?:were|was) (.*?)(?:\.\s+(?:On|In|Implementation|For media|Last Update|Board of Governors)|$)/i.exec(t);
  if (vm) {
    // one clause per "who preferred …"; names come before it, separated by "and" / ","
    const clauses = vm[1].split(/;\s*(?:and\s+)?/);
    for (const c of clauses) {
      const pm = /^(.*?),?\s+who (?:each )?(?:preferred|supported) (.*)$/i.exec(c.trim());
      const names = (pm ? pm[1] : c).split(/,\s*(?:and\s+)?|\s+and\s+/).map((s) => s.trim()).filter((s) => /^[A-Z][a-z]/.test(s));
      const want = pm ? pm[2] : '';
      let code;
      if (/^maintaining|no change|to maintain/i.test(want)) code = decision === 'hold' ? 'holdHawk' : 'hold';
      else if (/to (raise|increase)/i.test(want)) code = moveCode('raise', want);
      else if (/to (lower|reduce)/i.test(want)) code = moveCode('lower', want);
      else code = decision === 'hold' ? 'holdHawk' : 'hold'; // wording only
      for (const n of names) {
        const last = n.replace(/,?\s*(Jr\.|Sr\.|II|III)$/i, '').split(/\s+/).pop().toLowerCase().replace(/[^a-z-]/g, '');
        if (last) dissents[last] = code;
      }
    }
  }
  return { decision, range, dissents };
}

function statementOut(date, now) {
  // 2:00 pm ET = 18:00/19:00 UTC; wait until 20:00 UTC so the page is surely up
  return now >= Date.parse(date + 'T20:00:00Z');
}

async function buildPayload(after, now = Date.now()) {
  const due = FOMC_STATEMENT_DATES.filter((d) => d > after && statementOut(d, now));
  const meetings = [], errors = {};
  for (const date of due) {
    try {
      let p = parsedCache.get(date);
      if (!p) {
        const html = await fetchText(STATEMENT(date));
        if (!html) { errors[date] = 'statement not published yet'; continue; }
        p = parseStatement(html);
        parsedCache.set(date, p);
      }
      meetings.push({ date, ...p, url: STATEMENT(date) });
    } catch (e) { errors[date] = e.message; }
  }
  const today = new Date(now).toISOString().slice(0, 10);
  const next = FOMC_STATEMENT_DATES.find((d) => d > today || (d === today && !statementOut(d, now))) || null;
  const out = { meetings, next };
  if (Object.keys(errors).length) out.errors = errors;
  return out;
}

exports.handler = async function (event) {
  const q = (event && event.queryStringParameters) || {};
  const after = /^\d{4}-\d{2}-\d{2}$/.test(q.after || '') ? q.after : '0000-00-00';
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': `public, max-age=${TTL_S}, s-maxage=${TTL_S}`
  };
  const now = Date.now();
  const hit = memCache.get(after);
  if (hit && now < hit.expiresAt) return { statusCode: 200, headers, body: JSON.stringify(hit.data) };
  try {
    const data = await buildPayload(after, now);
    const ttl = data.errors ? 300 : TTL_S;
    memCache.set(after, { data, expiresAt: now + ttl * 1000 });
    return { statusCode: 200, headers: data.errors ? { ...headers, 'Cache-Control': 'public, max-age=300, s-maxage=300' } : headers, body: JSON.stringify(data) };
  } catch (e) {
    return { statusCode: 502, headers: { ...headers, 'Cache-Control': 'no-store' }, body: JSON.stringify({ error: e.message }) };
  }
};

module.exports.__test = { parseStatement, fracNum, buildPayload, statementOut, _clearCache: () => { memCache = new Map(); parsedCache.clear(); } };
