// Cloudflare Pages adapter: runs the existing Netlify Functions unchanged on Cloudflare.
//
// The page keeps calling /.netlify/functions/<name>; this file turns each request into the
// Netlify-style `event`, calls netlify/functions/<name>.js's handler, and turns its
// { statusCode, headers, body } back into a Response. So one codebase deploys to both hosts.
//
// Needs (Cloudflare dashboard → the Pages project → Settings):
//   - (optional) compatibility flag `nodejs_compat` — not required: nothing here needs Node built-ins
//   - KV namespace bound as `STORE` (visitor counter + last-good data copies)
//   - the same environment variables the Netlify site has (FRED_API_KEY, … see README)
// _routes.json limits this to /.netlify/functions/* and the paths blocked below, so static
// files are served straight from the CDN without invoking a function.

import bankStocks from '../netlify/functions/bank-stocks.js';
import btcDominance from '../netlify/functions/btc-dominance.js';
import btcHolders from '../netlify/functions/btc-holders.js';
import btcMining from '../netlify/functions/btc-mining.js';
import btcTreasury from '../netlify/functions/btc-treasury.js';
import calendar from '../netlify/functions/calendar.js';
import capitalMarkets from '../netlify/functions/capital-markets.js';
import countryProfiles from '../netlify/functions/country-profiles.js';
import china from '../netlify/functions/china.js';
import cmcFearGreed from '../netlify/functions/cmc-fear-greed.js';
import consensus from '../netlify/functions/consensus.js';
import cotBtc from '../netlify/functions/cot-btc.js';
import creditSpreads from '../netlify/functions/credit-spreads.js';
import dvol from '../netlify/functions/dvol.js';
import dvolHistory from '../netlify/functions/dvol-history.js';
import econExtra from '../netlify/functions/econ-extra.js';
import etfFlow from '../netlify/functions/etf-flow.js';
import fedCycles from '../netlify/functions/fed-cycles.js';
import fedOdds from '../netlify/functions/fed-odds.js';
import fedSpeeches from '../netlify/functions/fed-speeches.js';
import fomcVotes from '../netlify/functions/fomc-votes.js';
import fredData from '../netlify/functions/fred-data.js';
import goldTh from '../netlify/functions/gold-th.js';
import hashHistory from '../netlify/functions/hash-history.js';
import indicatorHistory from '../netlify/functions/indicator-history.js';
import yieldCurve from '../netlify/functions/yield-curve.js';
import sofrHistory from '../netlify/functions/sofr-history.js';
import reservesHistory from '../netlify/functions/reserves-history.js';
import netliqHistory from '../netlify/functions/netliq-history.js';
import liquidations from '../netlify/functions/liquidations.js';
import macroMap from '../netlify/functions/macro-map.js';
import markets from '../netlify/functions/markets.js';
import newsFeed from '../netlify/functions/news-feed.js';
import oilPrice from '../netlify/functions/oil-price.js';
import onchain from '../netlify/functions/onchain.js';
import optionsGex from '../netlify/functions/options-gex.js';
import stablecoins from '../netlify/functions/stablecoins.js';
import treasuryAuctions from '../netlify/functions/treasury-auctions.js';
import usGainers from '../netlify/functions/us-gainers.js';
import usdjpy from '../netlify/functions/usdjpy.js';
import visitors from '../netlify/functions/visitors.js';
import wti from '../netlify/functions/wti.js';

const HANDLERS = {
  'bank-stocks': bankStocks, 'btc-dominance': btcDominance, 'btc-holders': btcHolders, 'btc-mining': btcMining, 'btc-treasury': btcTreasury, calendar, 'capital-markets': capitalMarkets, china, 'cmc-fear-greed': cmcFearGreed, consensus, 'cot-btc': cotBtc, 'credit-spreads': creditSpreads, 'country-profiles': countryProfiles,
  dvol, 'dvol-history': dvolHistory, 'econ-extra': econExtra, 'etf-flow': etfFlow, 'fed-odds': fedOdds, 'fed-speeches': fedSpeeches, 'fomc-votes': fomcVotes, 'fred-data': fredData, 'gold-th': goldTh, 'hash-history': hashHistory, 'indicator-history': indicatorHistory, liquidations, 'macro-map': macroMap, markets,
  'news-feed': newsFeed, 'oil-price': oilPrice, onchain, 'options-gex': optionsGex, stablecoins, 'treasury-auctions': treasuryAuctions, 'us-gainers': usGainers, usdjpy, visitors, 'yield-curve': yieldCurve, 'sofr-history': sofrHistory, 'reserves-history': reservesHistory, 'netliq-history': netliqHistory, 'fed-cycles': fedCycles, wti,
};

// Same idea as _redirects on Netlify: the publish dir is the repo root, so keep source/notes private.
const BLOCKED = /^\/(netlify|functions|tools|tests)(\/|$)|^\/(package(-lock)?\.json|netlify\.toml|README\.md|REVIEW-2026-09\.md)$/;

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

// Edge cache: Netlify's CDN honoured each function's `s-maxage`, Cloudflare Pages Functions do not
// (every visitor ran the function again, e.g. ~7 s per news feed). So a GET answer that says
// `public, s-maxage=N` is kept in this data centre's cache for N seconds and served from there.
// Anything no-store / private / without s-maxage / non-200 is never cached.
function edgeTtl(res) {
  const cc = String((res.headers && (res.headers['Cache-Control'] || res.headers['cache-control'])) || '');
  if ((res.statusCode || 200) !== 200 || !/\bpublic\b/i.test(cc) || /no-store|private/i.test(cc)) return 0;
  const m = cc.match(/s-maxage=(\d+)/i);
  return m ? Math.min(+m[1], 86400) : 0;
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const m = url.pathname.match(/^\/\.netlify\/functions\/([a-z0-9-]+)\/?$/);
  if (!m) return notFound(); // only BLOCKED paths reach here besides functions (see _routes.json)
  const mod = HANDLERS[m[1]];
  if (!mod || typeof mod.handler !== 'function') return notFound();

  const cache = request.method === 'GET' && typeof caches !== 'undefined' && caches.default ? caches.default : null;
  const cacheKey = cache ? new Request(url.toString(), { method: 'GET' }) : null;
  if (cache) {
    try {
      const hit = await cache.match(cacheKey);
      if (hit) { const h = new Response(hit.body, hit); h.headers.set('X-Edge-Cache', 'HIT'); return h; }
    } catch (e) { /* cache unavailable: just run the function */ }
  }

  // The functions read process.env; on Cloudflare, env vars arrive as bindings instead.
  // (Works with or without the nodejs_compat flag: without it there is no global `process`.)
  if (typeof globalThis.process === 'undefined') globalThis.process = { env: {} };
  if (!globalThis.process.env) globalThis.process.env = {};
  for (const [k, v] of Object.entries(env || {})) if (typeof v === 'string') globalThis.process.env[k] = v;

  const headers = {};
  request.headers.forEach((v, k) => { headers[k] = v; });
  if (!headers['x-forwarded-for'] && headers['cf-connecting-ip']) headers['x-forwarded-for'] = headers['cf-connecting-ip'];
  const method = request.method.toUpperCase();
  const event = {
    httpMethod: method,
    path: url.pathname,
    headers,
    queryStringParameters: Object.fromEntries(url.searchParams),
    body: method === 'GET' || method === 'HEAD' ? '' : await request.text(),
    isBase64Encoded: false,
    cloudflare: { kv: (env && env.STORE) || null },
  };

  let res;
  try {
    res = (await mod.handler(event)) || {};
  } catch (e) {
    return new Response(JSON.stringify({ error: 'function-crashed', detail: String(e && e.message) }), {
      status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const status = res.statusCode || 200;
  const body = status === 204 || status === 304 ? null
    : res.isBase64Encoded ? Uint8Array.from(atob(res.body || ''), (c) => c.charCodeAt(0)) : (res.body ?? '');
  const out = new Response(body, { status, headers: res.headers || {} });
  const ttl = cache ? edgeTtl(res) : 0;
  if (ttl > 0) {
    const stored = out.clone();
    stored.headers.set('Cache-Control', 'public, max-age=' + ttl);
    const put = cache.put(cacheKey, stored).catch(() => {});
    if (typeof context.waitUntil === 'function') context.waitUntil(put);
    out.headers.set('X-Edge-Cache', 'MISS');
  }
  return out;
}

export const __test = { edgeTtl };
