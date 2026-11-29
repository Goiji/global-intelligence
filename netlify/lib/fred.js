// FRED daily/monthly series → [[YYYY-MM-DD, number]] oldest first. Uses the FRED API when
// FRED_API_KEY is set (Cloudflare's IPs often get HTTP 520 from the keyless CSV), else the CSV.

const TIMEOUT_MS = 12000;
const FRED_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=';
const FRED_API = 'https://api.stlouisfed.org/fred/series/observations?file_type=json&series_id=';

async function getText(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(timer);
  }
}

function parseFredCsv(text) {
  const out = [];
  for (const line of String(text).trim().split(/\r?\n/).slice(1)) {
    const [d, v] = line.split(',');
    const x = parseFloat(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(x)) out.push([d, x]);
  }
  return out;
}

function parseFredJson(text) {
  return (JSON.parse(text).observations || []).map((o) => [o.date, parseFloat(o.value)]).filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && isFinite(v));
}

async function fredSeries(id) {
  const key = typeof process !== 'undefined' && process.env && process.env.FRED_API_KEY;
  if (key) {
    try { const rows = parseFredJson(await getText(FRED_API + id + '&api_key=' + encodeURIComponent(key))); if (rows.length) return rows; } catch (e) { /* fall through to the CSV */ }
  }
  try { return parseFredCsv(await getText(FRED_CSV + id)); } catch (e) { throw new Error('FRED ' + id + ': ' + e.message); }
}

module.exports = { fredSeries, parseFredCsv, parseFredJson, getText };
