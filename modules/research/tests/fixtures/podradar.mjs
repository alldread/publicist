// Fixtures for podradar.test.mjs: a YouTube feed, a podcast catalog, a source bank and a card
// builder. Every name here is made up (Alex Sample, Example Garden Co, made up shows).
import fs from 'node:fs';
import path from 'node:path';

const day = (base, n) => new Date(Date.parse(`${base}T12:00:00Z`) - n * 86400_000).toISOString();

/** a channel feed: rows of [title, views, ageDays], plus one Short that must be ignored */
export function feedXml(show, rows, today = '2026-03-10') {
  const entries = rows.map(([title, views, age], i) => `<entry>
  <id>yt:video:vid${String(i).padStart(8, '0')}</id>
  <yt:videoId>vid${String(i).padStart(8, '0')}</yt:videoId>
  <title>${title.replace(/&/g, '&amp;')}</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=vid${String(i).padStart(8, '0')}"/>
  <published>${day(today, age)}</published>
  <media:group><media:description>About ${title}</media:description>
  <media:community><media:starRating count="${Math.round(views / 50)}" average="5.00"/><media:statistics views="${views}"/></media:community></media:group>
</entry>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><feed><title>${show}</title><author><name>${show}</name></author>
${entries}
<entry><yt:videoId>short000001</yt:videoId><title>A short</title><link rel="alternate" href="https://www.youtube.com/shorts/short000001"/><published>${day(today, 1)}</published><media:statistics views="900000"/></entry>
</feed>`;
}

export const BANK_MD = `# Source bank

| Show | Ring | YouTube | Apple | Notes |
|---|---|---|---|---|
| The Potting Bench | 1 | UCaaaaaaaaaaaaaaaaaaaaaa | 1111 | weekly |
| Soil Talk Radio | 2 | none | 2222 | audio only |
| Greenhouse Hour |  | @greenhousehour | n/a | |

| Subreddit | Why |
|---|---|
| r/gardening | owners argue here |
| \`smallfarms\` | |

| Probe | Use | Words |
|---|---|---|
| p01 | outliers | raised bed |
| p02 | comments | garden center |
| p03 | sideways | ignored |
`;

/** the podcast catalog the receipt and the recorded rule read */
export function manifest() {
  return {
    episodes: [
      { recording_id: 'rec0000000001', date: '2026-01-05', title: 'Pricing seedlings for profit', duration_min: 48,
        tag: { topic: 'How a nursery prices seedlings', keywords: ['seedling pricing', 'margins', 'nursery'], moments: [{ start: '10:00', end: '12:30', title: 'The two dollar rule' }] } },
      { recording_id: 'rec0000000002', date: '2026-03-12', title: 'Should a garden shop open on Sundays', duration_min: 40,
        tag: { topic: 'Sunday opening hours', keywords: ['sunday hours', 'staff burnout', 'weekend sales', 'garden shop'] } },
    ],
  };
}

/** write the AI test file the P5 gate reads, return its path */
export function aiFile(dir, question, verdict = 'pass') {
  const f = path.join(dir, `aitest-${verdict}-${Math.random().toString(36).slice(2, 8)}.json`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ question, verdict, beats: [] }));
  return f;
}

/** a card that clears every gate on 2026-03-10 (override any part) */
export function goodCard(dir, over = {}) {
  const topic = over.topic || 'Should a small garden shop stop discounting in spring?';
  const q = 'Should a small shop stop discounting when demand peaks?';
  const base = {
    id: over.id, topic, lane: 'now', heat: 4, basis: 'two-sources',
    whyNow: 'Two shows argued about spring discounts this week and a forum thread blew up over it.',
    whoIsTalking: [
      { who: 'The Potting Bench', kind: 'youtube', title: 'Stop the spring sale', url: 'https://www.youtube.com/watch?v=abcdefghijk', date: '2026-03-08', startAt: '12:05', views: 40000, multiple: 2.4, stance: 'A' },
      { who: 'Soil Talk Radio', kind: 'podcast', title: 'Discounts keep the lights on', url: 'https://example.com/soil/ep9', date: '2026-03-06', stance: 'B' },
    ],
    tension: { sideA: 'Discounting at peak demand trains buyers to wait.', sideB: 'Spring is when new buyers find you, so a deal earns a customer.', whatBothSkip: 'Neither side counts the cost of dead stock in June.' },
    hostAngle: { take: 'Price the plants that sell themselves at full price and discount the slow ones.', receipt: 'Alex priced seedlings this way in the January episode.', sources: [{ label: 'January episode', url: '' }] },
    receiptRef: { kind: 'episode', id: 'rec0000000001', at: '11:00' },
    questions: ['What do you never discount?', 'When did a sale cost you a regular?', 'Who taught you to price?'],
    coldOpen: 'The spring sale might be the most expensive habit in the shop.',
    connects: 'Builds on the January episode about pricing seedlings.',
    fit: { receipt: 'January episode at 11:00', against: 'The audience may already run spring sales and hear this as a scold from someone with bigger margins.', why: 'Alex has the numbers from the shop and a story about it.', score: 4 },
    keywords: ['spring discount', 'peak demand', 'dead stock', 'pricing'],
    evidence: { note: 'The lead episode is at 2.4 times its show median.', obs: [{ metric: 'views', value: 40000 }] },
    aeo: null,
    gates: { p1: 'episode receipt found', p2: q, p3: 'two linked sides', p4: 'owners of small shops', p5: { question: q, verdict: 'pass', answerFile: aiFile(dir, q) }, p6: 'not on the board or in the catalog' },
  };
  const out = { ...base, ...over };
  if (!out.id) delete out.id;
  return out;
}

export const rejections = (n) => Array.from({ length: n }, (_, i) => ({ candidate: `candidate ${i}`, source: 'sweep', gate: 'P2', note: 'A headline with no question under it.' }));
