#!/usr/bin/env node
// Used by .github/workflows/treasury-auctions.yml. TreasuryDirect refuses Cloudflare's servers
// (HTTP 525), so a GitHub runner fetches the auction lists and keeps a trimmed copy on the
// `data-auctions` branch; netlify/functions/treasury-auctions.js reads it from raw.githubusercontent.com
// when its own request fails.
//   node tools/fetch-auctions.js OUT_FILE
// Writes the file only when the content changed (so the branch gets a commit only for new data).
const fs = require('node:fs');
const BASE = 'https://www.treasurydirect.gov/TA_WS/securities/';
const KEEP = ['type', 'securityTerm', 'originalSecurityTerm', 'auctionDate', 'competitiveAuctionCloseDate', 'bidToCoverRatio', 'highYield', 'medianYield',
  'primaryDealersCompetitiveParAwarded', 'directBiddersCompetitiveParAwarded', 'indirectBiddersCompetitiveParAwarded', 'reopening', 'cusip', 'offeringAmount'];
const trim = (rows) => (Array.isArray(rows) ? rows : []).map((x) => Object.fromEntries(KEEP.filter((k) => x && x[k] != null && x[k] !== '').map((k) => [k, x[k]])));

async function get(q) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(BASE + q, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; global-intelligence-dashboard)' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) { if (i === 2) throw e; await new Promise((s) => setTimeout(s, 5000)); }
  }
}

(async () => {
  const out = process.argv[2];
  if (!out) throw new Error('usage: fetch-auctions.js OUT_FILE');
  const notes = trim(await get('auctioned?format=json&type=Note&days=450'));
  const bonds = trim(await get('auctioned?format=json&type=Bond&days=450'));
  const upcoming = trim(await get('upcoming?format=json'));
  if (!notes.length) throw new Error('no notes');
  const body = { notes, bonds, upcoming };
  let old = null;
  try { old = JSON.parse(fs.readFileSync(out, 'utf8')); } catch (e) { /* first run */ }
  if (old && JSON.stringify({ notes: old.notes, bonds: old.bonds, upcoming: old.upcoming }) === JSON.stringify(body)) { console.log('unchanged'); return; }
  fs.writeFileSync(out, JSON.stringify({ fetchedAt: new Date().toISOString(), ...body }) + '\n');
  console.log('updated', notes.length, bonds.length, upcoming.length);
})().catch((e) => { console.error(e); process.exit(1); });
