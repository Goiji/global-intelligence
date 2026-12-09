// Tests for the PPI tile and the "ประกาศครั้งถัดไป · ตลาดคาด …" lines in index.html: the forecast for a
// release that hasn't happened yet must show up BEFORE the number is out (tiles, analysis, calendar),
// and must never be attached to a different release than the one on the calendar.

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeSandbox, runAllScripts } = require('./dom-stub.js');

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
// releases relative to "now" so the tests don't rot: PPI in 3 days, CPI in 4, jobs in 10
const NOW = Date.now();
const PPI_AT = NOW + 3 * DAY;
const CPI_AT = NOW + 4 * DAY;
const JOBS_AT = NOW + 10 * DAY;

function calendar() {
  return {
    events: [
      { key: 'ppi', date: iso(PPI_AT), at: new Date(PPI_AT).toISOString() },
      { key: 'cpi', date: iso(CPI_AT), at: new Date(CPI_AT).toISOString() },
      { key: 'jobs', date: iso(JOBS_AT), at: new Date(JOBS_AT).toISOString() }
    ]
  };
}

function fred(overrides = {}) {
  return {
    fetchedAt: new Date(NOW).toISOString(),
    cpi: { value: 3.1, date: '2026-09-01', source: 'fred-csv' },
    ppi: { value: 0.52, date: '2026-09-01', source: 'fred-csv', yoy: 2.7, prev: { value: -0.1, date: '2026-08-01' }, changePp: 0.62 },
    unrate: { value: 4.2, date: '2026-09-01', source: 'fred-csv' },
    fieldsOk: 3, fieldsTotal: 8,
    ...overrides
  };
}

function consensus(upcomingPpiDate = iso(PPI_AT)) {
  return {
    source: 'investing.com', sourceLabel: 'Investing.com', ttl: 600,
    events: {
      cpi: { actual: 3.1, forecast: 3.0, previous: 2.9, releaseDate: '2026-10-14', upcoming: { releaseDate: iso(CPI_AT), forecast: 3.2, previous: 3.1 } },
      coreCpi: { actual: 2.9, forecast: 2.9, previous: 2.9, releaseDate: '2026-10-14', upcoming: { releaseDate: iso(CPI_AT), forecast: 3.0, previous: 2.9 } },
      ppi: { actual: 0.5, forecast: 0.2, previous: -0.1, releaseDate: '2026-10-15', upcoming: { releaseDate: upcomingPpiDate, forecast: 0.3, previous: 0.5 } },
      unrate: { actual: 4.2, forecast: 4.2, previous: 4.1, releaseDate: '2026-10-02', upcoming: { releaseDate: iso(JOBS_AT), forecast: 4.3, previous: 4.2 } },
      nfp: { actual: 90000, forecast: 60000, previous: 162000, releaseDate: '2026-10-02', upcoming: { releaseDate: iso(JOBS_AT), forecast: 70000, previous: 90000 } },
      fed: { actual: 3.75, forecast: 3.75, previous: 3.75, releaseDate: '2026-09-16' }
    }
  };
}

function stub({ fredPayload = fred(), cons = consensus(), cal = calendar() } = {}) {
  return async (url) => {
    const u = String(url);
    const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
    if (u.includes('/.netlify/functions/consensus')) return cons ? ok(cons) : { ok: false, status: 502, json: async () => ({}), text: async () => '' };
    if (u.includes('/.netlify/functions/fred-data')) return ok(fredPayload);
    if (u.includes('/.netlify/functions/calendar')) return cal ? ok(cal) : { ok: false, status: 502, json: async () => ({}), text: async () => '' };
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
}

const node = (sb, id) => sb.document.getElementById(id);

test('the PPI tile shows YoY as the headline, with the month and MoM below', async () => {
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub() }));
  assert.equal(node(sb, 'ppiHead').textContent, '2.7%');   // headline is YoY, like the CPI card
  assert.match(node(sb, 'ppiYoy').textContent, /ก\.ย\. 2026 · YoY 2\.7% · MoM \+0\.5%/);
  assert.match(node(sb, 'fedAsOf').innerHTML, /PPI ก\.ย\. 2026 \+0\.5% MoM/);
});

test('without a YoY yet, the PPI tile falls back to MoM and labels it', async () => {
  const payload = fred({ ppi: { value: 0.5, date: '2026-09-01', source: 'fred-csv' } });
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: payload }) }));
  assert.equal(node(sb, 'ppiHead').textContent, '+0.5% MoM');
});

test('tiles show the next release date and the forecast before the number is out', async () => {
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub() }));
  assert.match(node(sb, 'nextPpi').innerHTML, /ครั้งถัดไป .* น\. · ตลาดคาด <b>\+0\.3%<\/b>/);
  assert.match(node(sb, 'nextCpi').innerHTML, /ตลาดคาด <b>3\.2%<\/b> \(Core 3\.0%\)/);
  assert.match(node(sb, 'nextNfp').innerHTML, /ตลาดคาด <b>\+70,000 ตำแหน่ง<\/b>/);
  assert.match(node(sb, 'nextUnrate').innerHTML, /ตลาดคาด <b>4\.3%<\/b>/);
});

test('the analysis judges PPI against its consensus and carries the next forecast', async () => {
  const h = node(await runAllScripts(makeSandbox({ fetchImpl: stub() })), 'fedAnalysis').innerHTML;
  // 0.52 → 0.5 vs forecast 0.2 → above expectations by 0.3pp
  assert.match(h, /PPI ราคาผู้ผลิต — [^<]* · (?:เทียบคาด: )?สูงกว่าที่คาด/);
  assert.match(h, /ตลาดคาด \+0\.2% → สูงกว่าที่คาด 0\.3pp/);
  assert.match(h, /เร่งขึ้น/);
  assert.match(h, /ครั้งถัดไป .* ตลาดคาด <b>\+0\.3%<\/b> · ครั้งก่อน \+0\.5%/);
  assert.match(h, /ตรวจแล้วว่าค่าคาดตรงรอบเดียวกับตัวเลขบนการ์ด/, 'PPI 0.52 rounds to the published 0.5 — not a mismatch');
});

test('a forecast for a different release date is not attached to the next release', async () => {
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ cons: consensus(iso(NOW - 30 * DAY)) }) }));
  const h = node(sb, 'nextPpi').innerHTML;
  assert.match(h, /ครั้งถัดไป/, 'the calendar date is still shown');
  assert.match(h, /ยังไม่มีค่าคาด/);
  assert.doesNotMatch(h, /\+0\.3%/);
});

test('the economic calendar lists the forecast next to each release', async () => {
  const cal = node(await runAllScripts(makeSandbox({ fetchImpl: stub() })), 'calList').innerHTML;
  assert.match(cal, /ตลาดคาด: MoM \+0\.3%/);
  assert.match(cal, /ตลาดคาด: CPI YoY 3\.2% · Core 3\.0%/);
  assert.match(cal, /ตลาดคาด: NFP \+70,000 ตำแหน่ง · ว่างงาน 4\.3%/);
});

test('without the consensus function the tiles still show when the next release is', async () => {
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ cons: null }) }));
  assert.match(node(sb, 'nextPpi').innerHTML, /ครั้งถัดไป .* · ยังไม่มีค่าคาด/);
  assert.match(node(sb, 'fedAnalysis').innerHTML, /PPI ราคาผู้ผลิต/, 'PPI is still analysed against the baked consensus');
});

// Release day: the CPI time has just passed but FRED/BLS still serve last month's figure. The tile
// must say so instead of jumping straight to next month's date (which made a stale number look new).
{
  const firstOfMonth = (ms, back) => { const d = new Date(ms); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 10); };
  const JUST_RELEASED = NOW - 10 * 60 * 1000;
  const NEXT_MONTH = NOW + 30 * DAY;
  const releaseDayCal = () => ({
    events: [
      { key: 'cpi', date: iso(JUST_RELEASED), at: new Date(JUST_RELEASED).toISOString() },
      { key: 'cpi', date: iso(NEXT_MONTH), at: new Date(NEXT_MONTH).toISOString() }
    ]
  });
  const refMonth = firstOfMonth(JUST_RELEASED, 1);

  test('right after the CPI release, an old figure is flagged as waiting instead of showing next month', async () => {
    const stale = fred({ cpi: { value: 3.7, date: firstOfMonth(JUST_RELEASED, 2), source: 'fred-csv' } });
    const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: stale, cal: releaseDayCal(), cons: null }) }));
    const n = node(sb, 'nextCpi');
    assert.match(n.innerHTML, /^⏳ ประกาศแล้ว .* · รอตัวเลขใหม่เข้าระบบ/);
    assert.match(n.className, /today/);
  });

  test('once the new month is in, the tile moves on to the next release', async () => {
    const fresh = fred({ cpi: { value: 3.8, date: refMonth, source: 'fred-csv' } });
    const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: fresh, cal: releaseDayCal(), cons: null }) }));
    const h = node(sb, 'nextCpi').innerHTML;
    assert.doesNotMatch(h, /รอตัวเลขใหม่/);
    assert.match(h, /ครั้งถัดไป/);
  });
}

// A release with no 12-month change (Oct 2026): the tile names the YoY's month, says the new month
// has no YoY, shows its MoM, and does not keep "waiting" for a number that will never come.
{
  const firstOfMonth = (ms, back) => { const d = new Date(ms); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 10); };
  const JUST_RELEASED = NOW - 10 * 60 * 1000;
  const cal = { events: [{ key: 'cpi', date: iso(JUST_RELEASED), at: new Date(JUST_RELEASED).toISOString() }, { key: 'cpi', date: iso(NOW + 30 * DAY), at: new Date(NOW + 30 * DAY).toISOString() }] };
  const ref = firstOfMonth(JUST_RELEASED, 1), prevMonth = firstOfMonth(JUST_RELEASED, 2);
  const yearAgo = String(+ref.slice(0, 4) - 1) + ref.slice(4);

  test('a month published without YoY shows its MoM and is not flagged as waiting', async () => {
    const payload = fred({
      cpi: { value: 3.7, date: prevMonth, source: 'fred-csv', latestNoYoy: { date: ref, mom: 0.4, yearAgoDate: yearAgo } },
      coreCpi: { value: 2.6, date: prevMonth, source: 'fred-csv', latestNoYoy: { date: ref, mom: 0.3, yearAgoDate: yearAgo } }
    });
    const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: payload, cal, cons: null }) }));
    const info = node(sb, 'cpiInfo').innerHTML;
    assert.match(info, /ไม่มี YoY/);
    assert.match(info, /MoM <b>\+0\.4%<\/b> \(Core \+0\.3%\)/);
    assert.doesNotMatch(node(sb, 'nextCpi').innerHTML, /รอตัวเลขใหม่/);
    assert.match(node(sb, 'fedAnalysis').innerHTML, /ไม่มี YoY/);
  });

  test('a normal month shows only the shared "month · YoY · MoM" line', async () => {
    const payload = fred({ cpi: { value: 3.7, mom: 0.5503, date: prevMonth, source: 'fred-csv' } });
    const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: payload, cal, cons: null }) }));
    const info = node(sb, 'cpiInfo').innerHTML;
    assert.match(info, /YoY 3\.7% · MoM \+0\.6%/);
    assert.doesNotMatch(info, /ไม่มี YoY/);
  });
}

test('a just-released print from Investing.com fills the card while FRED still has last month', async () => {
  // jobs report released yesterday; FRED still shows the month before
  const rel = iso(NOW - DAY);
  const ref = (() => { const [y, m] = rel.split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); })();
  const old = (() => { const [y, m] = ref.split('-').map(Number); return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10); })();
  const payload = fred({
    unrate: { value: 4.1, date: old, source: 'fred-api' },
    nfp: { value: 165000, date: old, prevDate: '2000-01-01', unit: 'jobs', source: 'fred-api', recentChanges: [165000, 3000, 50000] },
    awaiting: ['unrate', 'nfp']
  });
  const cons = consensus();
  cons.events.nfp = { actual: -6000, forecast: 92000, previous: 144000, releaseDate: rel };
  cons.events.unrate = { actual: 4.0, forecast: 4.1, previous: 4.1, releaseDate: rel };
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: payload, cons }) }));
  assert.equal(node(sb, 'nfp').textContent, '−6,000');
  assert.equal(node(sb, 'unrate').textContent, '4.0%');
  assert.match(node(sb, 'fedAsOf').innerHTML, /Investing\.com/);
  assert.doesNotMatch(node(sb, 'fredFetchStatus').textContent, /รอตัวเลขใหม่/);
  const merged = sb.window.withLiveActuals(payload);
  assert.equal(merged.nfp.date, ref);
  assert.deepEqual(Array.from(merged.nfp.recentChanges), [-6000, 144000, 3000]);
  assert.equal(merged.awaiting, undefined);
});

test('an Investing.com actual for the month FRED already has changes nothing', async () => {
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub() }));
  const p = fred();
  assert.equal(sb.window.withLiveActuals(p), p);
});

test('FOMC day: the new Fed range from Investing.com shows before FRED has it, and the hike is not called "on hold"', async () => {
  const rel = iso(NOW);   // decision announced today (UTC)
  const payload = fred({
    upper: { value: 4, date: rel, source: 'fred-api', prevValue: 3.75, prevDate: '2026-09-16', changePp: 0.25, sinceDate: '2026-09-17', meetingsSinceChange: 2 },
    lower: { value: 3.75, date: rel, source: 'fred-api', prevValue: 3.5, prevDate: '2026-09-16', changePp: 0.25, sinceDate: '2026-09-17', meetingsSinceChange: 2 }
  });
  const cons = consensus();
  cons.events.fed = { actual: 4.25, forecast: 4.25, previous: 4, releaseDate: rel };
  const sb = await runAllScripts(makeSandbox({ fetchImpl: stub({ fredPayload: payload, cons }) }));
  assert.equal(node(sb, 'fedRange').textContent, '4.00–4.25%');
  const merged = sb.window.withLiveActuals(payload);
  assert.equal(merged.upper.changePp, 0.25);
  assert.equal(merged.lower.prevValue, 3.75);
  assert.ok(merged.liveActuals.includes('fed'));
  // once FRED has the effective day, FRED wins again
  const eff = iso(NOW + DAY);
  const later = fred({ upper: { value: 4.25, date: eff }, lower: { value: 4, date: eff } });
  assert.equal(sb.window.withLiveActuals(later), later);
});
