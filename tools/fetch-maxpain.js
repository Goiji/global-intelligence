#!/usr/bin/env node
// Used by .github/workflows/maxpain-daily.yml. Once a day, shortly before Deribit's 08:00 UTC
// expiry, saves every sizeable BTC expiry's max pain, forward, priced ±1σ move and open interest
// (Deribit only, the same basis as the past data the max pain backtest uses), so the backtest can
// grow with a snapshot taken 1, 2, 3 … days before each expiry. Kept on the `data-maxpain` branch.
//   node tools/fetch-maxpain.js FILE
// FILE is read (if it exists), today's row is replaced or added, and the file is written back.
const fs = require('node:fs');
const T = require('../netlify/functions/options-gex.js').__test;
const URL = 'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option';

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { if (i === 2) throw e; await new Promise((s) => setTimeout(s, 10000)); }
  }
}

function addRow(rows, row) {
  const out = (Array.isArray(rows) ? rows : []).filter((r) => r && r.d !== row.d);
  out.push(row);
  return out.sort((a, b) => (a.d < b.d ? -1 : 1));
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('usage: fetch-maxpain.js FILE');
  const now = Date.now();
  const book = T.parseBook(await get(URL), now);
  const xp = T.expiryLevels(book.options, now);
  if (!xp.length) throw new Error('no expiries');
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* first run */ }
  const row = { d: new Date(now).toISOString().slice(0, 10), t: new Date(now).toISOString().slice(11, 16), spot: Math.round(book.spot), xp };
  fs.writeFileSync(file, JSON.stringify(addRow(rows, row)));
  console.log(row.d, row.t, 'spot', row.spot, xp.length, 'expiries');
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { addRow };
