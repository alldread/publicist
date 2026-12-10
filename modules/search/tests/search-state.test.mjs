// Search numbers: the visits ladder, Search Console and rank tracker parsing, the slice and the brief.
// Pure functions only; no OpenSEO, PostHog or Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as st from '../search-state.mjs';

st.useZone('America/Chicago');
const START = '2026-03-01';
const NOW = Date.parse('2026-04-15T18:00:00Z');

test('the zone calendar: day starts and dates in the brand\'s time zone', () => {
  assert.equal(new Date(st.zoneStart('2026-03-01')).toISOString(), '2026-03-01T06:00:00.000Z');
  assert.equal(new Date(st.zoneStart('2026-03-09')).toISOString(), '2026-03-09T05:00:00.000Z', 'after the clocks change');
  assert.equal(st.zoneYmd(Date.parse('2026-03-02T05:30:00Z')), '2026-03-01');
  const b = st.baselineWindow(START, '2026-01-10');
  assert.deepEqual([b.from, b.to, b.label], ['2026-01-10', '2026-02-28', 'Jan and Feb']);
});

test('engines and AI tools are told apart', () => {
  assert.equal(st.engineOf('https://www.google.co.uk/'), 'Google');
  assert.equal(st.engineOf('duckduckgo.com'), 'DuckDuckGo');
  assert.equal(st.engineOf('https://chatgpt.com/'), null);
  assert.equal(st.isAiHost('https://chatgpt.com/'), true);
  assert.equal(st.cleanPath('/contact/?a=b#x'), '/contact');
});

test('visits: search visitors, reaching the goal page within 30 days, leads counted once', () => {
  const pageviews = [
    { created_at: '2026-03-05T15:00:00Z', path: '/blog/winter-cash', referer: 'https://www.google.com/', visitor_id: 'v1' },
    { created_at: '2026-03-20T15:00:00Z', path: '/contact', referer: 'https://example.com/blog/x', visitor_id: 'v1' },
    { created_at: '2026-03-06T15:00:00Z', path: '/contact', referer: 'https://www.bing.com/', visitor_id: null },
    { created_at: '2026-03-07T15:00:00Z', path: '/', referer: 'https://chatgpt.com/', visitor_id: 'v3' },
    { created_at: '2026-02-10T15:00:00Z', path: '/', referer: 'https://www.google.com/', visitor_id: 'v4' },
  ];
  const leads = [
    { created_at: '2026-03-21T15:00:00Z', stage: 'started', visitor_id: 'v1' },
    { created_at: '2026-03-22T15:00:00Z', stage: 'completed', qualified: true, visitor_id: 'v1' },
    { created_at: '2026-03-23T15:00:00Z', stage: 'completed', visitor_id: 'v9', source: 'speaking', attribution: { first: { r: 'https://www.google.com/' } } },
  ];
  const v = st.buildVisits({ pageviews, leads, now: NOW, startLine: START, dataStart: '2026-01-01', goalPath: '/contact', siteHost: 'example.com', excludeSources: ['speaking'] });
  assert.equal(v.after.totals.searchVisitors, 2);
  assert.equal(v.after.totals.goal, 2, 'v1 reached /contact 15 days later; the bing arrival landed on it');
  assert.equal(v.after.totals.applied, 1);
  assert.equal(v.after.totals.started, 0, 'a person who started then completed counts once, as completed');
  assert.equal(v.after.totals.qualified, 1);
  assert.equal(v.after.totals.aiVisitors, 1);
  assert.equal(v.before.totals.searchVisitors, 1);
  assert.equal(v.verdict, 'Growing');
  const slice = st.buildSlice({ visits: v, gsc: { connected: false, reason: 'x' }, ranks: { connected: false, reason: 'no_phrases' }, now: NOW, site: 'https://example.com', startLine: START });
  assert.ok(!('_arrivals' in slice.visits));
  assert.equal(slice.notes.length, 2);
  assert.doesNotThrow(() => st.serializeSlice({ ...slice, x: 'name@example.com' }));
  assert.ok(!st.serializeSlice({ x: 'name@example.com' }).includes('@'));
});

test('Search Console: months, before and after pace, top queries; not linked is a calm part', () => {
  const rows = [];
  for (let d = 1; d <= 28; d++) rows.push({ keys: [`2026-02-${String(d).padStart(2, '0')}`], clicks: 1, impressions: 10, position: 20 });
  for (let d = 1; d <= 31; d++) rows.push({ keys: [`2026-03-${String(d).padStart(2, '0')}`], clicks: 3, impressions: 30, position: 12 });
  const g = st.parseGsc({ byDate: { ok: true, rows, endDate: '2026-03-31' }, byQuery: { ok: true, rows: [{ keys: ['winter cash'], clicks: 9, impressions: 90, position: 7.26 }] }, now: NOW, startLine: START });
  assert.equal(g.connected, true);
  assert.equal(g.after.totals.clicks, 93);
  assert.equal(g.topQueries[0].position, 7.3);
  assert.equal(g.verdict, 'Growing');
  assert.equal(st.parseGsc({ byDate: { notConnected: true }, startLine: START }).reason, 'search_console_not_linked');
});

test('rank tracker: counts, movement, the brand\'s tag order and the verdict', () => {
  const r = st.parseRanks({
    tracker: { results: { totalCount: 2 } }, tagOrder: ['pricing', 'staff'],
    history: { runs: [{ checkedAt: '2026-04-01' }, { checkedAt: '2026-03-01' }], rows: [
      { keyword: 'hire seasonal staff', history: [{ position: 30 }, { position: 40 }] },
      { keyword: 'garden center pricing', history: [{ position: 8 }, { position: 14 }] },
    ] },
    saved: { rows: [{ keyword: 'garden center pricing', tags: ['pricing'] }, { keyword: 'hire seasonal staff', tags: ['staff'] }] },
  });
  assert.equal(r.verdict, 'Climbing');
  assert.equal(r.keywords[0].keyword, 'garden center pricing');
  assert.equal(r.keywords[0].change, 6);
  assert.deepEqual(r.counts, { tracked: 2, top3: 0, top10: 1, top100: 2 });
  assert.equal(st.parseRanks({ tracker: null, history: null, saved: null }).reason, 'no_phrases');
});

test('the brief leaves out every part it has no data for and stays under 60 lines', () => {
  const minimal = st.renderBrief({ name: 'Alex Sample', siteUrl: 'https://example.com', now: NOW });
  assert.ok(!minimal.includes('## '));
  const full = st.renderBrief({
    name: 'Alex Sample', siteUrl: 'https://example.com', now: NOW, rules: ['Never say SEO or AEO in public copy unless the piece is about search.'],
    phrases: [{ phrase: 'garden center pricing', searches: 1300, kd: 12, live: 'https://example.com/blog/garden-center-pricing' }],
    recent: [], alwaysOn: [{ label: 'the pricing worksheet', url: 'https://example.com/pricing-worksheet' }],
    ai: { runAt: '2026-04-13T10:00:00Z', perEngine: [{ label: 'ChatGPT', mentioned: 2, answered: 10 }], topCompetitorsNamed: [{ name: 'Big Box Garden', count: 4 }], topCitedDomains: [] },
    queries: [{ query: 'winter cash', clicks: 9, position: 7.3 }], pages: [{ page: 'https://example.com/blog/winter-cash', impressions: 80, clicks: 2, position: 9.4 }],
  });
  assert.match(full, /## Phrases we can win\n- garden center pricing: 1300 searches a month, difficulty 12, live https:\/\/example.com\/blog\/garden-center-pricing/);
  assert.match(full, /- Always on, the pricing worksheet: https:\/\/example.com\/pricing-worksheet/);
  assert.match(full, /- Alex Sample named: ChatGPT 2 of 10/);
  assert.match(full, /  - \/blog\/winter-cash: position 9.4, 80 impressions, 2 clicks/);
  assert.ok(full.trimEnd().split('\n').length < 60);
  const pages = st.briefPages({ ok: true, rows: [{ keys: ['/a'], impressions: 50, clicks: 1, position: 3 }, { keys: ['/b'], impressions: 50, clicks: 1, position: 6 }, { keys: ['/c'], impressions: 5, clicks: 0, position: 6 }] });
  assert.deepEqual(pages.map((p) => p.page), ['/b']);
});
