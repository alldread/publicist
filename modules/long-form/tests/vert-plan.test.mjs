// The vertical clip planner's code checks: node --test modules/long-form/tests/vert-plan.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { findPhrase, normWords, rangeSeg, placeVisuals, readNeed, visualWordCount, BUSY_PER_MIN } from '../lib/vert-rules.mjs';
import { sentenceMap, fixEdges, rangePhrases, spokenIn, groundText, textFields, checkPicks, checkGraphics, finalize, problemsOf, toFile, boardEvents, buildPickPrompt, buildGraphicsPrompt, styleFor, LEN, GRAPHICS } from '../lib/vert-plan-rules.mjs';
import { decodePng, pngLooksLikeLogo } from '../lib/logo-check.mjs';

// a talk from plain text: one word every `pace` seconds. lw keeps the punctuation (words.long.json), words drops it
// from the word ends (plan.long.json), exactly as the two real files differ
function talk(text, pace = 0.4) {
  const lw = text.split(/\s+/).filter(Boolean).map((word, gi) => ({ gi, word, start: +(gi * pace).toFixed(3), end: +(gi * pace + pace * 0.75).toFixed(3) }));
  const words = lw.map((w) => ({ ...w, word: w.word.replace(/[.,?!]+$/, '') }));
  return { lw, words, duration: lw.length * pace };
}
// filler sentences of ten words, every word different, so only the lines a test writes can repeat
const filler = (n, tag) => Array.from({ length: n }, (_, s) => Array.from({ length: 10 }, (_, k) => `${tag}${s}x${k}${k === 9 ? '.' : ''}`).join(' ')).join(' ');
const STORY = 'Look at Acme. In 2017 it looked like a classic sell. Initech was coming for them. The founders sold to Globex for $3.35 billion. Two years later the IPO valued it near $8.8 billion. Why? 66% of sales came from repeat orders. Two years later the prize was worth two and a half times what it paid.';
const good = (over = {}) => ({ name: 'acme', pieces: [{ start: 0, end: 99 }], hook: 'A0x0 a0x1', landing_line: 'x', why: 'y', scores: { hook: 5, completeness: 5, understandability: 5, editing: 5 }, confidence: 90, ...over });

test('the reading time and busy rules are the ones vert.mjs cuts with', () => {
  assert.equal(readNeed(1), 2.6);
  assert.equal(readNeed(10), 4);
  assert.equal(BUSY_PER_MIN, 13);
  assert.equal(visualWordCount({ kind: 'stamp', text: 'We passed', sub: "Don't sell." }), 4);
  const { words } = talk(filler(12, 'a'));
  const seg = rangeSeg(words, 0, 99, true, 48).seg;
  const short = placeVisuals(words, [seg], [{ at: 'a0x0 a0x1', end: 'a0x4 a0x5', kind: 'stamp', text: 'One two' }]);
  assert.equal(short.short.length, 1);                       // 1.6 s on screen, 2.6 s needed
  assert.match(short.short[0], /needs 2\.6 s/);
  const fine = placeVisuals(words, [seg], [{ at: 'a0x0 a0x1', hold: 3, kind: 'stamp', text: 'One two' }]);
  assert.deepEqual(fine.short, []);
  assert.equal(fine.visuals[0].t0, 0);                       // never before the clip starts
});

test('sentence edges: a start or end a few words off is moved, a lead in word may be skipped, mid sentence is refused', () => {
  // words 0 to 3, then 4 to 10 ("So here ... now."), 11 to 16, then a 24 word tail with its stop at word 40
  const { lw } = talk(`One two three four. So here is the next line now. And a third one ends here. ${Array.from({ length: 24 }, (_, k) => `tail${k}`).join(' ')}.`);
  const map = sentenceMap(lw);
  assert.deepEqual(fixEdges(lw, map, 4, 10), { start: 4, end: 10, moved: [], unverified: false });   // sentence 2 exactly
  assert.equal(fixEdges(lw, map, 5, 10).start, 5);           // "So" skipped: still a clean start
  const fx = fixEdges(lw, map, 6, 8);                        // "is ... line": moved out to the sentence
  assert.equal(fx.start, 4); assert.equal(fx.end, 10); assert.equal(fx.moved.length, 2);
  assert.match(fixEdges(lw, map, 11, 28).error, /not the end of a sentence/);   // word 28 is deep in the tail
  assert.match(fixEdges(lw, map, 28, 40).error, /not the start of a sentence/);
});

test('where the transcript has no full stops an edge cannot be proven: it is flagged, and a dangling word is still refused', () => {
  const { lw } = talk(`First line ends here. ${Array.from({ length: 50 }, (_, k) => (k === 20 ? 'the' : `run${k}`)).join(' ')} done.`);
  const map = sentenceMap(lw);
  assert.equal(map.blind[10], true); assert.equal(map.blind[1], false);
  assert.equal(fixEdges(lw, map, 4, 15).unverified, true);    // ends inside the run on an ordinary word
  assert.match(fixEdges(lw, map, 4, 24).error, /not the end/); // ends on "the": never a sentence end
  assert.match(fixEdges(lw, map, 25, 54).error, /not the start/);   // starts just after "the"
  const so = talk(`First line ends here. ${Array.from({ length: 50 }, (_, k) => (k === 20 ? 'So' : `run${k}`)).join(' ')} done.`);
  assert.equal(fixEdges(so.lw, sentenceMap(so.lw), 25, 54).unverified, true);   // "So" skipped, the word before it is an ordinary one
});

test('range words are made longer until vert.mjs finds exactly that range', () => {
  const { words } = talk('So here is the thing today. Other words go between them now. So here is the thing tomorrow. And that is the end of it. More words follow after that. And that is the end of it.');
  const W = normWords(words);
  const ph = rangePhrases(words, 12, 24);                    // the second "So here is the thing", to the first "end of it"
  assert.equal(findPhrase(W, ph.first, 0), 12);              // three words would have found word 0
  assert.ok(ph.first.split(' ').length > 3);
  const j = findPhrase(W, ph.last, 12) + ph.last.split(' ').length - 1;
  assert.equal(j, 24);
  const late = rangePhrases(words, 25, 36);                  // ends on the second "the end of it": found from its own start
  assert.equal(findPhrase(W, late.last, 25) + late.last.split(' ').length - 1, 36);
  assert.equal(late.last.split(' ').length, 3);            // searched from the piece's own start, three words are enough
});

test('picks: length, overlap, the gates and sentence edges are enforced by code', () => {
  const t = talk(filler(40, 'a'));                           // 400 words, 160 s, a stop every 10 words
  const ctx = { words: t.words, lw: t.lw, duration: t.duration, count: 6 };
  const ok = checkPicks({ clips: [good()] }, ctx);
  assert.deepEqual(ok.errors, []);
  assert.ok(ok.clips[0].seconds >= 40 && ok.clips[0].seconds <= 40.3);   // 100 words at 0.4 s, plus the breath in and out
  assert.equal(ok.clips[0].edges, 'checked');
  assert.match(ok.clips[0].ranges[0], />>/);
  const [a, b] = ok.clips[0].ranges[0].split(' >> ');        // and vert.mjs finds the same words by them
  const W = normWords(t.words);
  assert.equal(findPhrase(W, a, 0), 0);
  assert.equal(findPhrase(W, b, 0) + b.split(' ').length - 1, 99);

  assert.match(checkPicks({ clips: [good({ pieces: [{ start: 0, end: 49 }] })] }, ctx).errors[0], /runs 20\.\d s; a clip is 35 to 60 s/);
  assert.match(checkPicks({ clips: [good({ pieces: [{ start: 0, end: 199 }] })] }, ctx).errors[0], /runs 80\.\d s/);
  assert.match(checkPicks({ clips: [good({ confidence: 70 })] }, ctx).errors[0], /confidence 70 is under the gate of 75/);
  assert.match(checkPicks({ clips: [good({ scores: { hook: 5, completeness: 3, understandability: 5, editing: 5 } })] }, ctx).errors[0], /completeness 3 is under the gate/);
  assert.match(checkPicks({ clips: [good({ scores: { hook: 3, completeness: 5, understandability: 5, editing: 5 } })] }, ctx).errors[0], /hook 3 is under the gate of 4/);   // a weak first line
  assert.match(checkPicks({ clips: [good({ hook: 'We made $60 million' })] }, ctx).errors[0], /the number 60/);   // a number the speaker never says

  // two clips over the same words: the higher scoring one stays; a third beside them is kept
  const three = checkPicks({ clips: [good({ name: 'low', confidence: 80 }), good({ name: 'high', pieces: [{ start: 50, end: 149 }], hook: 'A5x0', confidence: 95 }), good({ name: 'free', pieces: [{ start: 200, end: 299 }], hook: 'A20x0' })] }, ctx);
  assert.deepEqual(three.clips.map((c) => c.name), ['high', 'free']);
  assert.match(three.errors.join(), /low: overlaps high/);

  // an edge three words into a sentence is moved to the sentence, and the move is written down
  const moved = checkPicks({ clips: [good({ pieces: [{ start: 3, end: 98 }] })] }, ctx);
  assert.deepEqual(moved.clips[0].pieces, [[0, 99]]);
  assert.equal(moved.clips[0].notes.length, 2);
  // two pieces in order are one clip; out of order is refused
  const two = checkPicks({ clips: [good({ pieces: [{ start: 0, end: 39 }, { start: 200, end: 259 }] })] }, ctx);
  assert.equal(two.clips[0].ranges.length, 2); assert.ok(Math.abs(two.clips[0].seconds - 40) < 0.5);
  assert.match(checkPicks({ clips: [good({ pieces: [{ start: 200, end: 259 }, { start: 0, end: 39 }] })] }, ctx).errors[0], /video's order/);
  assert.equal(LEN.min, 35); assert.equal(LEN.max, 60);
});

test('a graphic may only show what the speaker says: numbers, names and units are checked against the words', () => {
  const { lw } = talk(STORY);
  const said = spokenIn(lw);
  const check = (g) => groundText(textFields(g), said);
  assert.deepEqual(check({ kind: 'number', value: '66%', label: 'of sales came from repeat orders' }), []);
  assert.deepEqual(check({ kind: 'number', value: '2.5x', label: 'what it paid' }), []);          // "two and a half times"
  assert.deepEqual(check({ kind: 'bars', bars: [{ label: 'bought it for', value: 3.35, show: '$3.35B' }, { label: 'IPO, two years later', value: 8.8, show: '$8.8B' }] }), []);
  assert.deepEqual(check({ kind: 'stamp', text: 'Coming for them', sub: 'A classic sell' }), []);
  assert.match(check({ kind: 'number', value: '70%', label: 'of sales' })[0], /the number 70 .* not something the speaker says/);
  assert.match(check({ kind: 'number', value: '$3.35M', label: 'sold to Globex' })[0], /never says "million"/);
  assert.match(check({ kind: 'line', text: 'It beat Hooli on repeat sales.' })[0], /the name "Hooli"/);
  assert.match(check({ kind: 'line', text: 'Subscriptions quietly compound forever.' })[0], /these words are not the speaker's/);
  assert.match(check({ kind: 'stamp', text: 'Sold', sub: 'Acme - Globex' })[0], /dash/);
});

// a 100 word clip with a number and a company at known words, for the graphics checks
function clipFixture() {
  const t = talk(`${filler(2, 'a')} We sold Acme for 66 million dollars that year. ${filler(8, 'b')}`);   // words 20..28 are the story line
  const clip = { name: 'auto-x', pieces: [[0, 99]], segs: [rangeSeg(t.words, 0, 99, true, t.duration).seg], seconds: 40, hook: 'h' };
  return { ...t, clip };
}
const stamps = (ats) => ats.map((at, k) => ({ kind: 'stamp', at, hold: 3, text: `B${k}x0` }));

test('graphics: reading time is enforced with vert.mjs maths, then the graphic that cannot be read is dropped', () => {
  const { words, lw, clip } = clipFixture();
  const ans = { graphics: [
    { kind: 'number', at: 23, end: 30, value: '66', label: 'million dollars', logo: 'acme' },
    { kind: 'line', at: 30, end: 34, text: 'B0x0 b0x1 b0x2 b0x3 b0x4 b0x5 b0x6 b0x7 b0x8' },      // 9 words in 1.6 s: needs 3.7 s
    ...[40, 50, 60, 70, 80].map((at, k) => ({ kind: 'stamp', at, hold: 3, text: `B${k + 2}x0` })),
  ] };
  const res = checkGraphics(ans, { clip, words, lw, logos: new Set(['acme']) });
  assert.deepEqual(res.items[0].errors, []);
  assert.match(res.items[1].errors.join(), /is up 1\.[0-9] s and needs 3\.7 s to read \(9 words\)/);
  assert.match(problemsOf(res)[0], /^graphic 2 \(line /);
  const fin = finalize(res, { clip, words, logos: new Set(['acme']) });
  assert.equal(fin.ok, true);
  assert.equal(fin.count, 6);
  assert.match(fin.dropped[0], /^line /);
  assert.deepEqual(fin.logos, ['acme']);
  // what is written is exactly what vert.mjs will accept
  const placed = placeVisuals(words, clip.segs, fin.file);
  assert.deepEqual(placed.short, []);
  assert.ok(placed.perMin <= BUSY_PER_MIN);
  assert.equal(typeof fin.file[0].at, 'string');
  assert.equal(fin.file[0].logo, 'acme');
});

test('graphics: a number or a logo the speaker never says is refused, a missing logo comes off, and the board limits hold', () => {
  const { words, lw, clip } = clipFixture();
  const bad = checkGraphics({ graphics: [
    { kind: 'number', at: 23, hold: 3, value: '80', label: 'million dollars' },
    { kind: 'stamp', at: 40, hold: 3, text: 'B2x0', logo: 'initech' },
    { kind: 'stamp', at: 50, hold: 3, text: 'A very long stamp of words' },
    { kind: 'line', at: 60, hold: 4, text: 'B4x0 b4x1', mark: 'not in it' },
    { kind: 'bars', at: 70, hold: 4, bars: [{ label: 'B5x0', value: 1, show: '66' }, { label: 'B5x1', value: 1, show: '66' }, { label: 'B5x2', value: 9, show: '66' }] },
    { kind: 'stamp', at: 65, hold: 3, text: 'B4x5' },
    { kind: 'blob', at: 90 },
  ] }, { clip, words, lw, logos: new Set(['acme']) });
  assert.match(bad.items[0].errors.join(), /the number 80/);
  assert.match(bad.items[1].errors.join(), /logo "initech": the speaker does not name that company/);
  assert.match(bad.items[2].errors.join(), /up to 3 words/);
  assert.match(bad.items[3].errors.join(), /mark "not in it" is not an exact part/);
  assert.match(bad.items[4].errors.join(), /not to scale/);
  assert.match(bad.items[5].errors.join(), /must be later than the graphic before it/);
  assert.match(bad.items[6].errors.join(), /kind must be one of/);
  assert.match(bad.soft.join(), /names acme in this clip but no graphic carries its logo/);
  assert.equal(finalize(bad, { clip, words, logos: new Set(['acme']) }).ok, false);              // nothing left: the clip is not written

  // a logo that could not be fetched comes off its graphic; the graphic stays
  const noLogo = checkGraphics({ graphics: [{ kind: 'number', at: 23, hold: 3, value: '66', label: 'million dollars', logo: 'acme' }, ...stamps([40, 50, 60, 70])], companies: { acme: 'Acme Corporation' } }, { clip, words, lw, logos: new Set() });
  assert.deepEqual(noLogo.needLogos, ['acme']);
  const stripped = finalize(noLogo, { clip, words, logos: new Set() });
  assert.equal(stripped.ok, true); assert.equal(stripped.file[0].logo, undefined);
  assert.match(stripped.notes.join(), /no logo on file for "acme"/);

  // too few is refused, too many is cut back to the limit
  assert.equal(finalize(checkGraphics({ graphics: stamps([30, 40, 50, 60]) }, { clip, words, lw }), { clip, words }).ok, false);
  const many = finalize(checkGraphics({ graphics: stamps([10, 30, 40, 50, 60, 70, 80, 90]).map((g, k) => ({ ...g, text: k ? `B${k - 1}x0` : 'A1x0' })) }, { clip, words, lw }), { clip, words });
  assert.equal(many.ok, true); assert.equal(many.count, GRAPHICS.max);
});

test('graphics: one at a time, and each is written with words vert.mjs finds at the right place', () => {
  const t = talk(`Two years later we sold. ${filler(2, 'a')} Two years later we bought. ${filler(8, 'b')}`);   // "two years later we" twice: words 0 and 25
  const clip = { name: 'auto-y', pieces: [[0, 99]], segs: [rangeSeg(t.words, 0, 99, true, t.duration).seg], seconds: 40, hook: 'h' };
  const res = checkGraphics({ graphics: [
    { kind: 'stamp', at: 25, hold: 30, text: 'We bought' },                // would run over the next one: it leaves on word 40
    ...stamps([40, 50, 60, 70, 80]),
  ] }, { clip, words: t.words, lw: t.lw });
  assert.deepEqual(problemsOf(res), []);
  assert.equal(res.items[0].end, 40);
  assert.equal(res.items[0].hold, undefined);
  assert.ok(res.items[0].t1 <= res.items[1].t0);
  const file = toFile(res.items, t.words, clip.segs);
  assert.equal(file[0].at.toLowerCase(), 'two years later we bought');     // two words would have found word 0
  assert.equal(file[1].at.split(' ').length, 2);                           // nothing like it earlier: two words do
  const placed = placeVisuals(t.words, clip.segs, file);
  assert.equal(placed.visuals[0].t0, +(t.words[25].start - 0.08).toFixed(3));
  assert.equal(placed.visuals[0].t1, +(t.words[40].start - 0.1).toFixed(3));
});

test('the long video\'s own slides count on the board: a sliver between two graphics is called out', () => {
  const { words, lw, clip } = clipFixture();
  const plan = { beats: [{ t0: 16, t1: 21, items: [{ kind: 'slide', src: 's.jpg' }] }, { t0: 100, t1: 104, items: [{ kind: 'slide', src: 'out.jpg' }] }], overlays: [{ kind: 'line', t0: 30, t1: 33, text: 'A key line' }, { kind: 'hook', t0: 0, t1: 9 }] };
  const events = boardEvents(plan, clip.segs);
  assert.deepEqual(events.map((e) => e.what), ['slide', 'key line card: A key line']);
  assert.equal(events[0].dense, false);   // the slide outside the clip and the hook are not board events
  const res = checkGraphics({ graphics: [{ kind: 'stamp', at: 30, end: 50, text: 'B0x1' }, ...stamps([60, 70, 80, 90])] }, { clip, words, lw, events });
  // the graphic would leave at 19.9 s with the slide running to 21 s: code keeps it up until the slide has gone
  assert.equal(res.items[0].end, 53);
  assert.ok(res.items[0].t1 >= 21);
  assert.doesNotMatch(res.soft.join(), /slide shows for only/);
  assert.match(res.soft.join(), /key line card shows for only 1\.\d s/);    // between two graphics that cannot both move: said, not hidden
  // a slide that starts three frames before a graphic: the graphic starts a word earlier and covers it
  const lead = checkGraphics({ graphics: [{ kind: 'stamp', at: 41, hold: 6, text: 'B1x1' }, ...stamps([60, 70, 80, 90])] }, { clip, words, lw, events: [{ t0: 16.2, t1: 21, what: 'slide' }] });
  assert.equal(lead.items[0].at, 40);
  assert.doesNotMatch(lead.soft.join(), /shows for only/);
  assert.doesNotMatch(res.soft.join(), /nothing is on the board/);         // 12 s bare at the start is inside the limit
  // "2 slides and then all captions": a long bare stretch is called out
  const sparse = checkGraphics({ graphics: stamps([5, 12, 20, 28, 90]) }, { clip, words, lw });
  assert.match(sparse.soft.join(), /nothing is on the board for 2\d s \(from 1\d s into the clip\)/);
});

test('the prompts carry word numbers, the rules and the logos on file; styles rotate', () => {
  const t = talk(filler(12, 'a'));
  const p = buildPickPrompt({ lw: t.lw, title: 'T', count: 6 });
  assert.match(p, /\[0\.0s\] 0:a0x0 1:a0x1/);
  assert.match(p, /35 to 60 seconds/);
  const g = buildGraphicsPrompt({ clip: { pieces: [[0, 99]], seconds: 40, hook: 'H' }, lw: t.lw, logos: ['acme'], title: 'T', events: [{ t0: 4, t1: 8, what: 'slide' }] });
  assert.match(g, /Logos already on file: acme/);
  assert.match(g, /5 to 7 graphics/);
  assert.match(g, /- slide, from word 10 to word 20/);
  assert.doesNotMatch(p + g, /—|–/);                                        // no dashes in anything the planner writes
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => styleFor(k)), ['stack', 'letterbox', 'room', 'push', 'cutout', 'stack']);
  assert.equal(styleFor(3, 'room'), 'room');
});

// a small PNG made by hand: w x h, RGBA, painted by fn(x, y) -> [r, g, b, a]
function png(w, h, fn) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(fn(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (kind, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(kind, 4, 'latin1'); data.copy(b, 8); b.writeUInt32BE(zlib.crc32 ? zlib.crc32(b.subarray(4, 8 + data.length)) : 0, 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('a logo file is opened and looked at before it is used: an error page, an empty or a flat picture is refused', () => {
  const mark = png(200, 80, (x, y) => (x > 40 && x < 160 && y > 20 && y < 60 ? [220, 30, 40, 255] : [0, 0, 0, 0]));
  assert.deepEqual(decodePng(mark).data.subarray((30 * 200 + 100) * 4, (30 * 200 + 100) * 4 + 4), Buffer.from([220, 30, 40, 255]));
  assert.equal(pngLooksLikeLogo(mark).ok, true);
  assert.match(pngLooksLikeLogo(Buffer.from('<!doctype html><html><body>404 Not Found: the file does not exist</body></html>')).why, /not a PNG/);
  assert.match(pngLooksLikeLogo(png(200, 80, () => [0, 0, 0, 0])).why, /empty/);
  assert.match(pngLooksLikeLogo(png(200, 80, () => [255, 255, 255, 255])).why, /flat block/);
  assert.match(pngLooksLikeLogo(png(40, 10, () => [9, 9, 9, 255])).why, /too small/);
});

test('the first frame carries the hook, and a slide with small type never plays bare', () => {
  const { words, lw, clip } = clipFixture();
  // a first graphic 2 s in is up from the clip's first word; one 6 s in stays where it is
  assert.equal(checkGraphics({ graphics: stamps([5, 40, 50, 60, 70]).map((g, k) => (k ? g : { ...g, text: 'A0x5' })) }, { clip, words, lw }).items[0].at, 0);
  assert.equal(checkGraphics({ graphics: stamps([15, 40, 50, 60, 70]).map((g, k) => (k ? g : { ...g, text: 'A1x5' })) }, { clip, words, lw }).items[0].at, 15);
  // the long video's slide 7 has 20 words on it (small type on a phone) and plays from 16 s to 24 s
  const plan = { beats: [{ t0: 16, t1: 24, items: [{ kind: 'slide', src: '/x/slides/g-07.jpg' }] }, { t0: 30, t1: 33, items: [{ kind: 'slide', src: '/x/slides/g-08.jpg' }] }] };
  const texts = [{ slide: 7, text: Array.from({ length: 20 }, (_, k) => `word${k}`).join(' | ') }, { slide: 8, text: 'Same decision. | Opposite outcomes.' }];
  const events = boardEvents(plan, clip.segs, texts);
  assert.deepEqual(events.map((e) => e.dense), [true, false]);
  assert.match(buildGraphicsPrompt({ clip, lw, events, title: 'T' }), /, from word 40 to word 60 {2}\(SMALL TYPE: cover it\)/);
  const ans = { graphics: [{ kind: 'stamp', at: 30, hold: 3.5, text: 'B0x1' }, ...stamps([62, 70, 80, 90])] };   // the first one leaves at 15.4 s
  const res = checkGraphics(ans, { clip, words, lw, events });
  assert.match(res.soft.join(), /slide with small type shows for 8\.0 s from 16 s into the clip/);   // asked of the model first
  const fin = finalize(res, { clip, words, events });                                              // then code keeps the graphic up over it
  assert.equal(fin.ok, true);
  assert.equal(typeof fin.file[0].end, 'string');
  const placed = placeVisuals(words, clip.segs, fin.file);
  assert.ok(placed.visuals[0].t1 >= 24 && placed.visuals[0].t1 <= placed.visuals[1].t0);
  assert.doesNotMatch(fin.notes.join(), /small type/);
  // lists stop at four rows
  assert.match(checkGraphics({ graphics: [{ kind: 'list', at: 30, hold: 8, items: ['B0x1', 'B0x2', 'B0x3', 'B0x4', 'B0x5'] }] }, { clip, words, lw }).items[0].errors.join(), /2 to 4 items/);
});
