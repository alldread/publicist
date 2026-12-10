// The public Reddit reader: parsers read Reddit's JSON and Atom answers, the client is polite
// (waits when told, never retries a refusal, stops after two) and can only read.
// No network: fetch is stubbed and the answers come from fixtures/reddit.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as F from './fixtures/reddit.mjs';

process.env.REDDIT_PUBLIC_MIN_GAP_MS = '1';
process.env.REDDIT_PUBLIC_MAX_WAIT_MS = '30';
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const P = await import('../reddit-read.mjs');
const realFetch = globalThis.fetch;
test.after(() => { globalThis.fetch = realFetch; });

const reply = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
function stubFetch(script) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? null });
    const next = script.shift();
    if (!next) throw new Error(`unexpected call to ${url}`);
    if (next instanceof Error) throw next;
    return next;
  };
  return calls;
}

test('listing json: posts come out in a plain feed item shape', () => {
  const { items, after } = P.parseListingJson(JSON.parse(F.NEW_JSON));
  assert.equal(items.length, 3); // the t5 row is not a post
  assert.equal(after, 't3_1zzz003');
  const p = items[0];
  assert.deepEqual(
    { id: p.id, subreddit: p.subreddit, author: p.author, createdUtc: p.createdUtc, numComments: p.numComments, score: p.score, stickied: p.stickied, over18: p.over18 },
    { id: '1zzz001', subreddit: 'smallbusiness', author: 'mowing_mike', createdUtc: 1795000000, numComments: 7, score: 12, stickied: false, over18: false });
  assert.equal(p.permalink, 'https://www.reddit.com/r/smallbusiness/comments/1zzz001/got_an_offer_to_buy_my_lawn_care_business/');
  assert.match(p.selftext, /4 crews & about \$900k/);
  assert.equal(items[1].stickied, true);
  // a post the moderators removed reads as removed, whatever text Reddit still sends
  assert.equal(items[2].selftext, '[removed]');
  assert.equal(items[2].locked, true);
});

test('listing json: something that is not a listing is refused, not read as zero posts', () => {
  assert.throws(() => P.parseListingJson({ message: 'Forbidden', error: 403 }), /not a listing/);
  assert.throws(() => P.parseListingJson(null), /not a listing/);
});

test('thread json: post, nested replies, and "load more" rows left out', () => {
  const t = P.parseThreadJson(JSON.parse(F.THREAD_JSON));
  assert.equal(t.post.title, 'Got an offer to buy my lawn care business. Is 2.5x SDE fair?');
  assert.equal(t.post.numComments, 4);
  assert.equal(t.comments.length, 2);
  const [top, gone] = t.comments;
  assert.deepEqual({ id: top.id, likeCount: top.likeCount, who: top.from.username, canReply: top.canReply }, { id: 'oc00001', likeCount: 9, who: 'broker_bob', canReply: true });
  assert.equal(top.createdTime, new Date(1795003600 * 1000).toISOString());
  assert.equal(top.replies.length, 1);
  assert.equal(top.replies[0].from.username, 'mowing_mike');
  assert.deepEqual(top.replies[0].replies, []);
  assert.equal(gone.message, '[deleted]');
});

test('atom feed: titles and bodies are decoded, the "submitted by" footer is cut, counts are unknown', () => {
  const { items } = P.parseAtomFeed(F.NEW_ATOM);
  assert.equal(items.length, 2);
  const p = items[0];
  assert.equal(p.id, '1yyy001');
  assert.equal(p.title, 'Tomatoes split & cracking a lot. What should I change?');
  assert.equal(p.author, 'tomato_tess');
  assert.equal(p.subreddit, 'gardening');
  assert.equal(p.createdUtc, Date.parse('2026-11-17T20:00:00+00:00') / 1000);
  assert.equal(p.permalink, 'https://www.reddit.com/r/gardening/comments/1yyy001/tomatoes_split/');
  assert.equal(p.selftext, "I water four times a week & my tomatoes still split.\n\nWhat should I change?");
  assert.doesNotMatch(p.selftext, /submitted by|\[link\]|<|&amp;/);
  assert.equal(p.numComments, null); // not zero: the feed does not say
  assert.equal(items[1].selftext, 'Which mulch for clay soil?');
});

test('atom feed: Reddit\'s "Not Found" feed and a web page are both refused', () => {
  const notFound = '<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>https://rss.reddit.com/</id><title>Not Found</title></feed>';
  assert.deepEqual(P.parseAtomFeed(notFound).items, []);
  assert.throws(() => P.parseAtomFeed(F.BLOCKED_HTML), /not an Atom feed/);
});


test('public: a plain GET, a generic User-Agent, no login, no cookie', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(200, F.NEW_JSON, { 'content-type': 'application/json' })]);
  const out = await P.publicFeed({ subreddit: 'r/smallbusiness', limit: 50 });
  assert.equal(out.source, 'reddit-json');
  assert.equal(out.items.length, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.reddit.com/r/smallbusiness/new.json?limit=50&raw_json=1');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].body, null);
  assert.deepEqual(Object.keys(calls[0].headers).map((h) => h.toLowerCase()).sort(), ['accept', 'user-agent']);
  assert.equal(calls[0].headers['User-Agent'], P.PUBLIC_UA);
  assert.doesNotMatch(P.PUBLIC_UA, /@|\/u\//i);
});

test('public: a 429 waits as long as Reddit asks, then the read goes through', async () => {
  P.resetPublic();
  assert.equal(P.publicWaitSeconds(reply(429, '', { 'retry-after': '7' })), 7);
  assert.equal(P.publicWaitSeconds(reply(429, '', { 'retry-after': '0', 'x-ratelimit-reset': '42' })), 42);
  assert.equal(P.publicWaitSeconds(reply(429, '')), 0);
  const calls = stubFetch([reply(429, '', { 'x-ratelimit-remaining': '0.0', 'x-ratelimit-reset': '42' }), reply(200, F.THREAD_JSON)]);
  const t = await P.publicThread('https://www.reddit.com/r/smallbusiness/comments/1zzz001/got_an_offer/', { limit: 50 });
  assert.equal(t.source, 'reddit-json');
  assert.equal(t.post.id, '1zzz001');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://www.reddit.com/r/smallbusiness/comments/1zzz001.json?limit=50&raw_json=1');
  assert.equal(P.stats.rateLimited, 1);
});

test('public: a 429 that never lifts gives up after two retries', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(429, ''), reply(429, ''), reply(429, '')]);
  await assert.rejects(P.publicRules('gardening'), (e) => e.status === 429 && /HTTP 429/.test(e.message));
  assert.equal(calls.length, 3);
});

test('public: when the JSON is refused the RSS feed gets one try', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(403, F.BLOCKED_HTML), reply(200, F.NEW_ATOM, { 'content-type': 'application/atom+xml' })]);
  const out = await P.publicFeed({ subreddit: 'gardening', limit: 50 });
  assert.equal(out.source, 'reddit-rss');
  assert.equal(out.items.length, 2);
  assert.equal(calls[1].url, 'https://www.reddit.com/r/gardening/new/.rss?limit=50');
  assert.equal(P.stats.blocked, false); // the feed answered, so Reddit is not refusing this computer
});

test('public: a 403 is never retried, and after two in a row Reddit is not asked again this run', async () => {
  P.resetPublic();
  const calls = stubFetch([reply(403, F.BLOCKED_HTML), reply(404, '<feed xmlns="http://www.w3.org/2005/Atom"><title>Not Found</title></feed>'), reply(403, F.BLOCKED_HTML)]);
  await assert.rejects(P.publicFeed({ subreddit: 'gardening' }), (e) => /blocked by network security/.test(e.message) && /the RSS feed: HTTP 404/.test(e.message));
  assert.equal(calls.length, 2); // json once, rss once, no retry of either
  await assert.rejects(P.publicFeed({ subreddit: 'houseplants' }), /blocked by network security|not asked again/);
  assert.equal(calls.length, 3);
  assert.equal(P.stats.blocked, true);
  // from here on: no network at all (the stub would throw "unexpected call")
  await assert.rejects(P.publicFeed({ subreddit: 'smallbusiness' }), (e) => e.blocked && /not asked again this run/.test(e.message));
  await assert.rejects(P.publicThread('https://www.reddit.com/r/x/comments/abc123/'), (e) => e.blocked === true);
  assert.equal(calls.length, 3);
});

test('public: a redirect to the login page is a refusal, it is not followed', async () => {
  P.resetPublic();
  stubFetch([reply(302, '', { location: 'https://old.reddit.com/login/?dest=x' })]);
  await assert.rejects(P.publicRules('gardening'), (e) => e.status === 302 && /login page/.test(e.message));
  assert.equal(P.stats.refused, 1);
});

test('public: a run has a polite ceiling on calls, and a switch that turns the source off', async () => {
  P.resetPublic();
  process.env.REDDIT_PUBLIC_MAX_CALLS = '1';
  const calls = stubFetch([reply(200, { rules: [{ short_name: 'Be kind', description: 'No insults.' }] })]);
  assert.deepEqual((await P.publicRules('gardening')).rules, [{ short_name: 'Be kind', description: 'No insults.' }]);
  await assert.rejects(P.publicRules('houseplants'), (e) => e.capped && /polite limit/.test(e.message));
  assert.equal(calls.length, 1);
  delete process.env.REDDIT_PUBLIC_MAX_CALLS;
  process.env.REDDIT_PUBLIC_OFF = '1';
  await assert.rejects(P.publicRules('houseplants'), /turned off/);
  delete process.env.REDDIT_PUBLIC_OFF;
});

test('public: names are checked before anything is asked', async () => {
  P.resetPublic();
  const calls = stubFetch([]);
  await assert.rejects(P.publicFeed({ subreddit: 'a/../../api/submit' }), /not a subreddit name/);
  await assert.rejects(P.publicThread('https://example.com/whatever'), /not a reddit thread URL/);
  assert.equal(calls.length, 0);
});

test('this file can only read: no POST, no key, no token, no other host', () => {
  const src = fs.readFileSync(path.join(HERE, 'reddit-read.mjs'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /method:\s*['"](POST|PUT|PATCH|DELETE)/i);
  assert.doesNotMatch(code, /Authorization|Bearer|requireKey|getKey|cookie|\.env\b(?!\.REDDIT_PUBLIC)/i);
    assert.deepEqual([...new Set([...code.matchAll(/https?:\/\/[\w.-]+/g)].map((m) => m[0]))], ['https://www.reddit.com']);
});
test('atom thread: the post first, the comments flat', () => {
  const t = P.parseAtomThread(F.THREAD_ATOM);
  assert.equal(t.post.id, '1yyy001');
  assert.equal(t.post.author, 'tomato_tess');
  assert.equal(t.post.numComments, 2);
  assert.deepEqual(t.comments.map((c) => [c.id, c.from.username, c.message]), [['od00001', 'grower_kim', 'Water deeply twice a week instead.'], ['od00002', 'tomato_tess', 'How deep is deep?']]);
});
