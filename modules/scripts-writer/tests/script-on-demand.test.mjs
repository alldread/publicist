// The script writer, end to end without a network, a model or a real brand: node --test modules/scripts-writer/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ID_RE, MAX_FIXES, FIX_MAX_WORDS, MAX_WAITING, parseRequests, addRequest, decide, orphans, acquireLock, runIdea, applyScriptFixes,
  checkScript, cleanDraft, normalizeHouse, restoreIntro, spokenOf, strangeFigures, parseReview, shortTitle, fileName,
  slugOf, targetQuery, wordBand, buildBrief, draftPrompt, reviewPrompt, shortReason, ideaLine, pointerFor, ledgerRow, descriptionTemplate, parseModelJson,
} from '../script-on-demand.mjs';
import { spokenWords } from '../scripts-upload.mjs';
import { CFG, INTRO, POINTERS, BAND, BRIEF, IDEA, goodScript, para, tmp, runScript } from './helpers.mjs';

// ---------------------------------------------------------------- the queue

test('parseRequests: oldest first, garbage dropped', () => {
  const list = parseRequests({ version: 1, requests: {
    'second-one': { at: '2026-11-17T10:05:00.000Z' },
    'first-one': { at: '2026-11-17T10:00:00.000Z' },
    'Bad Id': { at: '2026-11-17T09:00:00.000Z' },
    'no-time': {},
    'bad-time': { at: 'yesterday-ish' },
    'not-an-object': 'x',
    constructor: { at: '2026-11-17T08:00:00.000Z' },
  } });
  assert.deepEqual(list.map((r) => r.id), ['constructor', 'first-one', 'second-one']);
  assert.equal(list[1].at, '2026-11-17T10:00:00.000Z');
  for (const bad of [null, undefined, 'x', [], {}, { requests: [] }, { requests: 'x' }, { kills: { a1: { at: '2026-11-17T10:00:00.000Z' } } }]) assert.deepEqual(parseRequests(bad), []);
});

test('addRequest: queued once, the first time kept, bad ids refused, at most twelve waiting', () => {
  const t1 = new Date('2026-11-17T10:00:00.000Z');
  let r = addRequest({}, 'the-big-account', t1);
  assert.equal(r.added, true);
  r = addRequest(r.box, 'the-big-account', new Date('2026-11-17T11:00:00.000Z'));
  assert.equal(r.added, false); assert.equal(r.why, 'already waiting');
  assert.equal(r.box.requests['the-big-account'].at, t1.toISOString());
  assert.equal(addRequest({}, 'Bad Id').added, false);
  let box = {};
  for (let i = 0; i < MAX_WAITING; i++) box = addRequest(box, `idea-${i}`).box;
  const full = addRequest(box, 'one-more');
  assert.equal(full.added, false); assert.match(full.why, /already waiting/);
});

test('decide: what one request means against the bank', () => {
  const req = parseRequests({ requests: { 'the-idea': { at: '2026-11-17T10:00:00.000Z' } } })[0];
  assert.equal(decide(undefined, req).action, 'drop', 'the idea left the bank');
  assert.equal(decide({ id: 'the-idea' }, req).action, 'write', 'never asked before');
  assert.equal(decide({ id: 'the-idea', script: { status: 'failed', at: '2026-11-17T09:00:00.000Z' } }, req).action, 'write', 'try again');
  assert.equal(decide({ id: 'the-idea', script: { status: 'writing', at: '2026-11-17T10:01:00.000Z' } }, req).action, 'write', 'a run died and left writing behind');
  assert.equal(decide({ id: 'the-idea', script: { status: 'ready', at: '2026-11-17T10:20:00.000Z', docUrl: 'https://docs.google.com/document/d/x/edit' } }, req).action, 'drop', 'already written after the request');
  assert.equal(decide({ id: 'the-idea', script: { status: 'ready', at: '2026-11-17T10:20:00.000Z', file: '/scripts/x.md' } }, req).action, 'drop', 'a local file counts as written');
  assert.equal(decide({ id: 'the-idea', script: { status: 'ready', at: '2026-11-10T10:20:00.000Z', docUrl: 'https://docs.google.com/document/d/x/edit' } }, req).action, 'write', 'a newer request than the old script');
  assert.equal(decide({ id: 'the-idea', script: { status: 'ready', at: '2026-11-17T10:20:00.000Z' } }, req).action, 'write', 'ready with nothing to open is not ready');
});

test('orphans: a writing stamp with no request behind it, once it is five minutes old', () => {
  const now = Date.parse('2026-11-17T12:00:00.000Z');
  const ideas = [
    { id: 'died', script: { status: 'writing', at: '2026-11-17T11:00:00.000Z' } },
    { id: 'just-started', script: { status: 'writing', at: '2026-11-17T11:58:00.000Z' } },
    { id: 'still-asked', script: { status: 'writing', at: '2026-11-17T11:00:00.000Z' } },
    { id: 'done', script: { status: 'ready', at: '2026-11-17T11:00:00.000Z' } },
    { id: 'plain' },
  ];
  assert.deepEqual(orphans(ideas, [{ id: 'still-asked' }], now), ['died']);
});

test('ids follow the shared id rule', () => {
  assert.ok(ID_RE.test('the-big-account'));
  assert.ok(!ID_RE.test('The Big Account'));
});

// ---------------------------------------------------------------- the lock

test('the lock: one holder, released, and a dead holder is taken over', () => {
  const dir = path.join(tmp(), 'lock');
  const release = acquireLock(dir);
  assert.equal(typeof release, 'function');
  assert.equal(fs.readFileSync(path.join(dir, 'pid'), 'utf8'), String(process.pid));
  assert.equal(acquireLock(dir), null, 'a second run cannot take it while the first is alive');
  release();
  assert.equal(fs.existsSync(dir), false);
  release();
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'pid'), '999999');
  const again = acquireLock(dir, { alive: () => false });
  assert.equal(typeof again, 'function', 'a dead holder is taken over');
  again();
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'pid'), '4242');
  assert.equal(acquireLock(dir, { alive: (p) => p === 4242 }), null);
  assert.equal(fs.readFileSync(path.join(dir, 'pid'), 'utf8'), '4242');
  const fresh = path.join(tmp(), 'lock');
  fs.mkdirSync(fresh);
  assert.equal(acquireLock(fresh), null, 'a lock with no pid yet is being taken this second');
});

test('the lock: three runs racing, exactly one wins', () => {
  const dir = path.join(tmp(), 'lock');
  const got = [111, 222, 333].map((pid) => acquireLock(dir, { pid, alive: () => true }));
  assert.equal(got.filter(Boolean).length, 1);
  got.find(Boolean)();
});

// ---------------------------------------------------------------- the state machine

function fakeDeps(results, { shipFails = false, ship = { file: '/scripts/2026-11-17/x.md', docUrl: '' } } = {}) {
  const calls = [];
  return {
    calls,
    setStatus: async (status, extra = {}) => { calls.push(['status', status, extra.docUrl || extra.file || extra.note || '']); },
    attempt: async (n, redo) => { calls.push(['attempt', n, redo.join('|')]); const r = results[n - 1]; if (r instanceof Error) throw r; return r; },
    ship: async (md) => { calls.push(['ship', md]); if (shipFails) throw new Error('the upload said no'); return ship; },
    removeRequest: async () => { calls.push(['remove']); },
  };
}

test('state: writing, then ready with the file, request removed', async () => {
  const deps = fakeDeps([{ ok: true, markdown: 'SCRIPT' }]);
  const r = await runIdea({ id: 'the-idea', deps });
  assert.deepEqual(r, { status: 'ready', file: '/scripts/2026-11-17/x.md', docUrl: '', attempts: 1 });
  assert.deepEqual(deps.calls, [['status', 'writing', ''], ['attempt', 1, ''], ['ship', 'SCRIPT'], ['status', 'ready', '/scripts/2026-11-17/x.md'], ['remove']]);
});

test('state: a ship that returns only a Doc link still ends ready with that link', async () => {
  const deps = fakeDeps([{ ok: true, markdown: 'SCRIPT' }], { ship: 'https://docs.google.com/document/d/DOC1/edit' });
  const r = await runIdea({ id: 'the-idea', deps });
  assert.equal(r.docUrl, 'https://docs.google.com/document/d/DOC1/edit');
  assert.deepEqual(deps.calls[3], ['status', 'ready', 'https://docs.google.com/document/d/DOC1/edit']);
});

test('state: a reject redrafts once, right away, with the reasons, and can still end ready', async () => {
  const deps = fakeDeps([{ ok: false, reasons: ['the $4 million figure is not in the brief', 'too short'] }, { ok: true, markdown: 'SECOND' }]);
  const r = await runIdea({ id: 'the-idea', deps });
  assert.equal(r.status, 'ready');
  assert.equal(r.attempts, 2);
  assert.deepEqual(deps.calls.map((c) => c[0]), ['status', 'attempt', 'attempt', 'ship', 'status', 'remove']);
  assert.equal(deps.calls[2][2], 'the $4 million figure is not in the brief|too short', 'the second draft is told what failed');
});

test('state: two failures is failed, with a short plain reason, and the request is removed', async () => {
  const deps = fakeDeps([{ ok: false, reasons: ['the review rejected it'] }, new Error('the voice step timed out — it did not answer\nmore')]);
  const r = await runIdea({ id: 'the-idea', deps });
  assert.equal(r.status, 'failed');
  assert.deepEqual(deps.calls.map((c) => c[0]), ['status', 'attempt', 'attempt', 'status', 'remove']);
  const failed = deps.calls[3];
  assert.equal(failed[1], 'failed');
  assert.ok(failed[2].length > 0 && failed[2].length <= 140);
  assert.ok(!/[‐-―-]/.test(failed[2]), 'no dash in a reason a page may carry');
  assert.ok(!deps.calls.some((c) => c[0] === 'ship'), 'a failed script is never saved');
  assert.ok(!deps.calls.some((c) => c[0] === 'attempt' && c[1] === 3), 'never a third attempt');
});

test('state: a good script that cannot be saved or uploaded is failed, not redrafted', async () => {
  const deps = fakeDeps([{ ok: true, markdown: 'SCRIPT' }], { shipFails: true });
  const r = await runIdea({ id: 'the-idea', deps });
  assert.equal(r.status, 'failed');
  assert.match(r.note, /saving or uploading failed/);
  assert.deepEqual(deps.calls.map((c) => c[0]), ['status', 'attempt', 'ship', 'status', 'remove']);
});

test('state: a request that cannot be removed does not undo a ready script', async () => {
  const deps = fakeDeps([{ ok: true, markdown: 'SCRIPT' }]);
  deps.removeRequest = async () => { throw new Error('disk full'); };
  const said = [];
  const r = await runIdea({ id: 'the-idea', deps, log: (m) => said.push(m) });
  assert.equal(r.status, 'ready');
  assert.match(said.join('\n'), /could not be removed/);
});

// ---------------------------------------------------------------- the script file

test('checkScript: a well formed script passes every machine check', () => {
  assert.deepEqual(checkScript(goodScript(), { band: BAND, spokenWords, cfg: CFG }), []);
});

test('checkScript: each rule catches its own problem', () => {
  const s = goodScript();
  const has = (md, re, cfg = CFG) => { const p = checkScript(md, { band: BAND, spokenWords, cfg }); assert.ok(p.some((x) => re.test(x)), `${re} in ${JSON.stringify(p)}`); };
  has(`---\ntype: script\n---\n${s}`, /frontmatter/);
  has(s.replace(/^> Target query:.*\n/m, ''), /Target query/);
  has(s.replace(/^> Google Doc:.*\n/m, ''), /Google Doc/);
  has(s.replace('## HOOK / INTRO (read as written)', '## OPENING'), /HOOK/);
  has(s.replace('## SECTION 3: THE WALK AWAY', '## MORE'), /SECTION N/);
  has(s.replace('## CLOSE (read as written)', '## THE END'), /CLOSE/);
  has(s.replace('## SKELETON (riff this)', '## TALKING POINTS'), /SKELETON/);
  has(s.replace('## DESCRIPTION (paste into YouTube)', '## YOUTUBE'), /DESCRIPTION/);
  has(s.replace(INTRO, "Hi, I'm Alex. Twenty years of garden centers."), /canonical intro/);
  has(s.replace('The numbers just did not make sense.', 'The numbers just did not make sense.\n[EDITOR: cut to the board]'), /EDITOR/);
  has(s.replace('The numbers just did not make sense.', '- the numbers did not work'), /bullet/);
  has(s.replace('The numbers just did not make sense.', 'A client — the big one.'), /dash/);
  has(s.replace('The numbers just did not make sense.', 'A client - the big one.'), /dash/);
  has(s.replace('The numbers just did not make sense.', 'A well-known client.'), /hyphen/, { ...CFG, noHyphens: true });
  has(s.replace('The numbers just did not make sense.', 'We always say no.'), /never says/);
  has(s.replace('The numbers just did not make sense.', 'It was a game changer.'), /banned phrase/);
  has(s.replace('The numbers just did not make sense.', 'We sued them.'), /lawsuit/, { ...CFG, banned: [{ re: /\bsued\b/i, why: 'no lawsuit stories' }] });
  has(s.replace(para(60, 'One'), '').replace(para(60, 'Two'), ''), /too short/);
  has(s.replace(para(60, 'One'), para(400, 'Long')), /too long/);
});

test('checkScript: a brand with no canonical intro and dashes allowed is not held to either', () => {
  const loose = { ...CFG, intro: '', rules: { ...CFG.rules, noDashes: false } };
  const s = goodScript().replace(INTRO, 'Hi, I am Alex.').replace('The numbers just did not make sense.', 'A client — the big one.');
  assert.deepEqual(checkScript(s, { band: BAND, spokenWords, cfg: loose }).filter((p) => /intro|dash/.test(p)), []);
  assert.ok(!checkScript('# x', { cfg: loose }).some((p) => /intro/.test(p)));
});

test('the script format: the uploader counts the read block and nothing else', () => {
  const s = goodScript();
  const n = spokenWords(s);
  assert.ok(n > BAND.floor && n < BAND.ceiling, String(n));
  assert.equal(spokenWords(s.replace('- the account everybody tries to land', `- ${para(200, 'Skeleton')}`)), n, 'skeleton bullets are never counted');
  assert.equal((spokenOf(s).match(/\S+/g) || []).length, n, 'our own spoken text agrees with the uploader');
});

test('cleanDraft and normalizeHouse: fences and chatter off, dashes out, links and data lines left alone', () => {
  const raw = `Here is the script.\n\n\`\`\`markdown\n${goodScript().replace('The numbers just did not make sense.', 'A big client — the big one – took 10-15 months.')}\`\`\``;
  const out = cleanDraft(raw, CFG);
  assert.ok(out.startsWith('# We Spent Nine Months'));
  assert.ok(!out.includes('```'));
  assert.ok(out.includes('A big client, the big one, took 10 to 15 months.'), out.slice(0, 2000));
  assert.ok(out.includes('post=script:we-spent-nine-months'), 'the slug in a link keeps its hyphens');
  assert.ok(out.includes('> Idea: the-big-account (written on demand, 2026-11-17)'), 'the idea line keeps its id and date');
  assert.ok(out.includes('\n---\n'), 'section rules survive');
  assert.ok(out.includes('- [ ] Instagram Reel') && out.includes('- [x] YouTube'), 'checkboxes survive');
  assert.deepEqual(checkScript(out, { band: BAND, spokenWords, cfg: CFG }), []);
  assert.equal(normalizeHouse(out, CFG), out, 'running it twice changes nothing');
  assert.ok(normalizeHouse('A well-known shop.', CFG).includes('well-known'), 'hyphens inside words stay unless the brand bans them');
  assert.equal(normalizeHouse('A well-known shop.', { ...CFG, noHyphens: true }), 'A well known shop.');
});

test('restoreIntro: a voice step may reword the intro, it goes back word for word', () => {
  const reworded = goodScript().replace(INTRO, "Hi, I'm Alex Sample, I have run garden centers for twenty years through good springs and bad ones, and made most of the mistakes. None of this is theory, it is what I watched play out.");
  assert.ok(checkScript(reworded, { band: BAND, spokenWords, cfg: CFG }).some((p) => /canonical intro/.test(p)));
  const back = restoreIntro(reworded, CFG);
  assert.ok(back.includes(INTRO));
  assert.deepEqual(checkScript(back, { band: BAND, spokenWords, cfg: CFG }), []);
  assert.equal(restoreIntro(goodScript(), CFG), goodScript(), 'an intact intro is left alone');
  const gone = goodScript().replace(INTRO, 'Something else entirely about tomatoes and trucks.');
  assert.equal(restoreIntro(gone, CFG), gone, 'no paragraph close enough: left for the check to report');
});

test('ideaLine: added once when the writer left it out', () => {
  const without = goodScript().replace(/^> Idea:.*\n/m, '');
  const withLine = ideaLine(without, { id: 'the-big-account' }, '2026-11-17');
  assert.match(withLine, /^> Google Doc:.*\n> Idea: the-big-account \(written on demand, 2026-11-17\)$/m);
  assert.equal(ideaLine(withLine, { id: 'the-big-account' }, '2026-11-17'), withLine);
  assert.ok(!withLine.startsWith('---'), 'never frontmatter');
});

test('strangeFigures: figures the brief never shows, for the reviewer to look at', () => {
  const s = goodScript().replace('The numbers just did not make sense.', 'It cost us $40,000 and then $3 million more over 18 months.');
  const odd = strangeFigures(s, BRIEF, CFG);
  assert.ok(odd.includes('$3') && odd.includes('18'), odd.join(' '));
  assert.ok(!odd.includes('$40,000'), 'a figure the brief shows is not flagged');
});

// ---------------------------------------------------------------- the fix applier

const CUT = 'So in the end the deal fell apart.';
const SWAP_FIND = 'The numbers just did not make sense.';
const THEIRS = "the numbers just didn't make sense.";

test('fixes: a cut and a swap for their own words are applied', () => {
  const out = applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: [{ action: 'cut', find: CUT }, { action: 'swap', find: SWAP_FIND, replace: THEIRS }] });
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.applied.length, 2);
  assert.ok(!out.markdown.includes(CUT));
  assert.ok(out.markdown.includes(`## SECTION 1: THE BIG ACCOUNT\n\n${THEIRS} One sentence number 1`));
  assert.ok(out.markdown.includes('## SECTION 3: THE WALK AWAY\n\nThree sentence number 1'), 'the gap a cut leaves is tidied');
  assert.deepEqual(checkScript(out.markdown, { band: BAND, spokenWords, cfg: CFG }), []);
});

test('fixes: never more than three', () => {
  const four = [1, 2, 3, 4].map((i) => ({ action: 'cut', find: `One sentence number ${i} is here for length.` }));
  assert.equal(MAX_FIXES, 3);
  const out = applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: four });
  assert.equal(out.ok, false);
  assert.match(out.reason, /limit is 3/);
  assert.equal(applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: four.slice(0, 3) }).ok, true);
  assert.equal(applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: [] }).ok, false);
  assert.equal(applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: null }).ok, false);
});

test('fixes: never new prose. A swap must be their words, word for word in the brief', () => {
  const no = (fix, re) => { const out = applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: [fix] }); assert.equal(out.ok, false, JSON.stringify(fix)); assert.match(out.reason, re); assert.equal(out.markdown, undefined); };
  no({ action: 'swap', find: SWAP_FIND, replace: 'The math was never going to work for a shop our size.' }, /not their words from the brief/);
  no({ action: 'swap', find: SWAP_FIND, replace: "the numbers just didn't make any sense." }, /not their words from the brief/);
  no({ action: 'swap', find: SWAP_FIND, replace: '' }, /needs one line/);
  no({ action: 'swap', find: SWAP_FIND, replace: 'big account' }, /a fix is 3 to 60/);
  no({ action: 'swap', find: SWAP_FIND, replace: `${THEIRS}\n${THEIRS}` }, /needs one line/);
  no({ action: 'rewrite', find: SWAP_FIND, replace: THEIRS }, /cut or swap/);
  no({ action: 'add', find: SWAP_FIND }, /cut or swap/);
});

test('fixes: small and exact. One sentence, found once, inside the read block, never the intro or a heading', () => {
  const no = (fix, re) => { const out = applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: [fix] }); assert.equal(out.ok, false, JSON.stringify(fix).slice(0, 120)); assert.match(out.reason, re); };
  no({ action: 'cut', find: 'This sentence is not in the script at all.' }, /not in the script/);
  no({ action: 'cut', find: 'is here for length.' }, /more than once/);
  no({ action: 'cut', find: 'Then we' }, /a fix is 3 to 60/);
  no({ action: 'cut', find: para(12, 'One') }, /a fix is 3 to 60/);
  assert.ok((para(12, 'One').match(/\S+/g) || []).length > FIX_MAX_WORDS);
  no({ action: 'cut', find: 'One sentence number 1 is here for length.\nOne sentence number 2' }, /one sentence on one line/);
  no({ action: 'cut', find: 'the account everybody tries to land' }, /outside the read block/);
  no({ action: 'cut', find: 'Alex Sample explains when a garden center should turn down a big account.' }, /outside the read block/);
  no({ action: 'cut', find: 'So none of this is theory.' }, /canonical intro/);
  no({ action: 'cut', find: '## SECTION 2: WHAT IT REALLY COSTS' }, /heading/);
  no({ action: 'cut' }, /one sentence/);
  no(null, /cut or swap/);
});

test('fixes: one bad fix refuses the whole set, nothing is half applied', () => {
  const out = applyScriptFixes({ markdown: goodScript(), brief: BRIEF, cfg: CFG, fixes: [{ action: 'cut', find: CUT }, { action: 'swap', find: SWAP_FIND, replace: 'Brand new prose from the reviewer.' }] });
  assert.equal(out.ok, false);
  assert.equal(out.markdown, undefined);
  assert.equal(out.applied, undefined);
});

test('parseReview: the three verdicts, and the shapes that are not allowed', () => {
  assert.deepEqual(parseReview('{"verdict":"approve","reasons":[],"fixes":[]}'), { verdict: 'approve', reasons: [], fixes: [] });
  assert.equal(parseReview('```json\n{"verdict":"reject","reasons":["a made up number"],"fixes":[]}\n```').verdict, 'reject');
  assert.equal(parseReview('Here you go: {"verdict":"fix","reasons":["one"],"fixes":[{"action":"cut","find":"x y z"}]} done').fixes.length, 1);
  assert.equal(parseReview('{"verdict":"approve","fixes":[{"action":"cut","find":"x y z"}]}').verdict, 'fix', 'approve with fixes is a fix');
  assert.equal(parseReview('{"verdict":"fix","fixes":[]}').verdict, 'reject', 'fix with nothing to fix is a reject');
  assert.throws(() => parseReview('{"verdict":"maybe"}'));
  assert.throws(() => parseReview('I think it is fine.'));
  assert.deepEqual(parseModelJson('noise {"a":1} more'), { a: 1 });
});

// ---------------------------------------------------------------- names, the brief, the prompts

test('file name, slug, target query and length follow the format rules', () => {
  assert.equal(fileName(IDEA, '2026-11-17'), 'YouTube - 2026-11-17 - We Spent Six to Nine Months on the Account Everyone Wants.md');
  assert.ok(!/[:/"'—-]/.test(shortTitle('What\'s a "deal": worth/now — really-truly?')));
  assert.equal(shortTitle("Don't Sign It: The $2M Lesson"), 'Dont Sign It The $2M Lesson');
  assert.ok(shortTitle('word '.repeat(40)).length <= 60);
  assert.equal(slugOf('YouTube - 2026-11-17 - We Spent Six to Nine Months on the Account Everyone Wants.md'), 'we-spent-six-to-nine-months-on-the-account-everyone-wants');
  assert.deepEqual(targetQuery(IDEA), { category: 'Operating', question: 'Should a garden center take a big account if the terms leave almost no profit?' });
  assert.deepEqual(targetQuery({ id: 'x', territory: 'money', titles: [{ level: 'C', title: 't', aeo: { query: 'older field name' } }] }).question, 'older field name');
  assert.deepEqual(wordBand(IDEA), { minutes: 10, aim: 1750, floor: 1488, ceiling: 2700 });
  assert.equal(wordBand({ runtime: '6 min' }).aim, 1600);
  assert.equal(wordBand({}).aim, 1750);
  const slow = wordBand({ runtime: '10 min' }, { ...CFG, wpm: 140 });
  assert.equal(slow.aim, 1400, 'a slower speaker gets fewer words for the same minutes');
  assert.equal(slow.ceiling, 2160);
});

test('close pointers rotate, one per script, and none means none', () => {
  assert.equal(pointerFor(CFG, 0), POINTERS[0]);
  assert.equal(pointerFor(CFG, 1), POINTERS[1]);
  assert.equal(pointerFor(CFG, 2), POINTERS[0]);
  assert.equal(pointerFor({ ...CFG, pointers: [] }, 3), '');
});

test('the brief pulls the transcript behind every real story and never the name of the call', async () => {
  const asked = [];
  const b = await buildBrief(IDEA, { story: async (ref) => { asked.push(ref); return 'coaching call, 2026-03-04, "Weekly Growers Call [03.04.2026]", 21:32 to 26:42\nNO SPEAKER LABELS.\n[22:33] the numbers just did not make sense'; } });
  assert.deepEqual(asked, ['coaching:1001@22:32'], 'a framework has no transcript to pull');
  assert.ok(b.text.includes('[22:33] the numbers just did not make sense'));
  assert.ok(!b.text.includes('Weekly Growers Call'));
  assert.ok(b.text.includes('Title C: Should I take a big account at low margin?'));
  assert.equal(b.stories.length, 2);
  const broken = await buildBrief(IDEA, { story: async () => { throw new Error('no manifest'); } });
  assert.match(broken.text, /could not be read/);
});

test('the prompts carry the fact lock, the format rules, the brand settings and the limits', () => {
  const doc = { lane: 'LANE', format: 'FORMAT', voice: 'VOICE', qc: 'QC', description: descriptionTemplate(CFG, 'a-slug') };
  const d = draftPrompt({ idea: IDEA, brief: 'BRIEF TEXT', doc, date: '2026-11-17', redo: ['the $4 million figure is not in the brief'], cfg: CFG, pointer: POINTERS[1] });
  for (const must of [INTRO, '> Google Doc: (filled in by scripts-upload.mjs)', '> Idea: the-big-account', 'for Alex Sample', 'No YAML frontmatter', 'must be in the BRIEF', "Never a member's name", 'No em dashes', 'always', 'game changer', POINTERS[1], 'the $4 million figure is not in the brief', 'BRIEF TEXT', '1,750 spoken words', 'https://example.com/tools?src=yt&post=script:a-slug']) assert.ok(d.includes(must), must);
  const bare = draftPrompt({ idea: IDEA, brief: 'B', doc, date: '2026-11-17', cfg: { ...CFG, intro: '', pointers: [], privateCalls: false } });
  assert.ok(!bare.includes('CANONICAL INTRO'), 'no intro set, none asked for');
  assert.ok(bare.includes('no pointer set'));
  assert.ok(!bare.includes("Never a member's name"));
  const r = reviewPrompt({ script: 'SCRIPT TEXT', brief: 'BRIEF TEXT', doc, band: BAND, strangers: ['$3', '18'], cfg: CFG });
  for (const must of ['"approve" | "fix" | "reject"', 'at most 3 SMALL fixes', 'Never new prose', '$3, 18', 'QC', 'SCRIPT TEXT']) assert.ok(r.includes(must), must);
});

test('shortReason: plain words a page can carry', () => {
  assert.equal(shortReason('the review — said no'), 'the review said no');
  assert.ok(shortReason('x'.repeat(400)).length <= 140);
  assert.equal(shortReason(''), 'it did not finish');
});

test('ledgerRow: the ledger is made with its header the first time, then one row per script', () => {
  const f = path.join(tmp(), 'topic-ledger.md');
  ledgerRow(f, { date: '2026-11-17', name: fileName(IDEA, '2026-11-17'), idea: IDEA });
  ledgerRow(f, { date: '2026-11-18', name: 'YouTube - 2026-11-18 - Second One.md', idea: { ...IDEA, id: 'second-one' }, angle: 'Numbers' });
  const text = fs.readFileSync(f, 'utf8');
  assert.match(text, /^# Script topic ledger/);
  assert.equal((text.match(/^\| 2026-11-1\d \|/gm) || []).length, 2);
  assert.match(text, /\| Second One \| .* \| Numbers \| idea second-one/);
});

// ---------------------------------------------------------------- the command line (keyless, no model)

function sandbox() {
  const dir = tmp();
  const scripts = path.join(dir, 'scripts'), ideas = path.join(dir, 'ideas');
  fs.mkdirSync(scripts); fs.mkdirSync(ideas);
  const idea = { ...IDEA, stories: [{ label: 'A framework', source: 'framework', ref: 'framework:fair-price' }] };
  fs.writeFileSync(path.join(ideas, 'ideas.json'), JSON.stringify({ ideas: [idea, { id: 'stamped', titles: [{ level: 'A', title: 'Stamped' }], script: { status: 'ready', at: '2026-11-17T10:00:00.000Z', file: '/x.md' } }] }));
  return { dir, scripts, ideas, env: { SM_SCRIPTS_DIR: scripts, SM_IDEAS_DIR: ideas } };
}

test('cli: request queues an idea from the bank, refuses one that is not there, status shows both lists', () => {
  const sb = sandbox();
  let r = runScript('script-on-demand.mjs', ['request', 'the-big-account', '--client', 'sample'], { env: sb.env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /queued/);
  r = runScript('script-on-demand.mjs', ['request', 'the-big-account', '--client', 'sample'], { env: sb.env });
  assert.match(r.stdout, /already waiting/);
  r = runScript('script-on-demand.mjs', ['request', 'not-in-the-bank', '--client', 'sample'], { env: sb.env });
  assert.equal(r.status, 1);
  const q = JSON.parse(fs.readFileSync(path.join(sb.scripts, 'requests.json'), 'utf8'));
  assert.deepEqual(Object.keys(q.requests), ['the-big-account']);
  r = runScript('script-on-demand.mjs', ['status', '--client', 'sample'], { env: sb.env });
  const st = JSON.parse(r.stdout);
  assert.deepEqual(st.requests.map((x) => x.id), ['the-big-account']);
  assert.deepEqual(st.scripts.map((x) => x.id), ['stamped']);
  r = runScript('script-on-demand.mjs', ['cancel', 'the-big-account', '--client', 'sample'], { env: sb.env });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(sb.scripts, 'requests.json'), 'utf8')).requests, {});
});

test('cli: a dry run reads the brand settings, prints every step and writes nothing', () => {
  const sb = sandbox();
  const before = fs.readdirSync(sb.scripts);
  const r = runScript('script-on-demand.mjs', ['write', 'the-big-account', '--client', 'sample', '--dry-run', '--upload'], { env: sb.env });
  assert.equal(r.status, 0, r.stderr);
  for (const must of ['REHEARSAL', 'Canonical intro: set', POINTERS[0], 'none set (scripts.revoice_command)', 'off (scripts.docs.enabled is not true)', 'Nothing changed']) assert.ok(r.stdout.includes(must), must);
  assert.deepEqual(fs.readdirSync(sb.scripts), before, 'nothing written');
});

test('cli: run with an empty queue does nothing and says so', () => {
  const sb = sandbox();
  const r = runScript('script-on-demand.mjs', ['run', '--client', 'sample'], { env: sb.env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /No script requests waiting/);
});
