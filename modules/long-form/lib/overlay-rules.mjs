// The long video's second layer as reusable rules: one planner prompt plus code checks, so every video gets a first
// draft by itself (overlays.mjs). The studio draws them: LongOverlays.tsx, HookType.tsx. The method is in
// rules/overlays.md.
//
// overlays.json: { items: [...], dropSlides: [gi], dropCards: [gi] }; every item points at transcript word numbers (gi):
//   hook    {kind, at, until}                                   the spoken hook typed out behind the speaker (always first)
//   define  {kind, at, term, text, hold?}                       a jargon word on first use and what it means
//   line    {kind, at, text, mark, until?|hold?}                a quotable line under the speaker, `mark` underlined by hand
//   phone   {kind, at, until, heading, title, count, items:[{at, app, icon, text}]}   an everyday example piling up
//   map     {kind, at, hold?, heading, rows:[{label, title}], lit?}                 the parts the speaker is about to walk
//   circle  {kind, at, delay, hold, box:[x,y,w,h]}              a ring on a number on one of the speaker's slides (by hand:
//                                                               the box needs eyes on the slide, so the draft leaves it out)

export const LIMITS = {
  term: 18, define: 110, line: 56, heading: 28, title: 28, count: 16, app: 12, note: 46, label: 8, row: 26,
  phoneItems: [3, 6], mapRows: [2, 5], hookSec: [2, 30],
};
export const ICONS = ['chat', 'phone', 'doc', 'mail', 'team'];
// spacing, from the research (a hand placed 12 minute video ran 14 items; the outliers change something every ~6 s, but
// a graphic is one change among cuts, slides and punch ins): never two at once, room around the speaker's slides
export const GAP = { between: 6, slide: 4 };   // between: seconds from one graphic's end to the next one's start

export function buildOverlayPrompt({ words, slides, title, settings = {} }) {
  const who = settings.speaker || 'the speaker';
  const lane = [settings.about, settings.audience && `for ${settings.audience}`].filter(Boolean).join(', ');
  const lines = [];
  let cur = [];
  for (const w of words) {
    cur.push(`${w.gi}:${w.word}`);
    if (cur.length >= 14 || /[.?!]$/.test(w.word)) { lines.push(`[${w.start.toFixed(1)}s] ${cur.join(' ')}`); cur = []; }
  }
  if (cur.length) lines.push(cur.join(' '));
  return `You are the editor of ${who}'s YouTube videos${lane ? ` (${lane})` : ''}. You are placing the second layer of graphics on one long video. The video already has jump cuts, punch ins and the speaker's own slides; your graphics add variety, drawn in the brand's slide look.

Video title: ${title || '(none)'}
The speaker's slides (they already show these words full screen at these word numbers; leave ${GAP.slide} s clear around each, and NEVER repeat what a slide already shows: no map of a list that is on a slide, no line or definition that a slide states):
${slides.map((s) => `- word ${s.gi}: ${s.text || '(picture)'}`).join('\n') || 'none'}

The kinds, each copied from a real moment in a top video in this lane:
- hook: the cold open said before the first section, typed out behind the speaker's head. Exactly one, first in the list: at = 0, until = the word number where the opening line ends, its first full sentence or thought (the typing stops there, not at the end of the whole cold open), ${LIMITS.hookSec[0]} to ${LIMITS.hookSec[1]} seconds in.
- define: a jargon word the audience might not know, on its FIRST use. term up to ${LIMITS.term} characters, text up to ${LIMITS.define}, plain words, the speaker's meaning. 3 to 7 a video.
- line: the quotable line of a section, the one a viewer would clip. text up to ${LIMITS.line} characters, as it is said (you may trim filler), mark = the last 1 to 3 words to underline, copied exactly from text. 3 to 5 a video.
- phone: only where the speaker walks an everyday example that is a list of interruptions or requests (calls, texts, approvals). A phone screen where each one arrives as a notification with a counter. at = where the example starts, until = where it ends; heading (UPPERCASE, up to ${LIMITS.heading}), title (up to ${LIMITS.title}), count (what is counted, up to ${LIMITS.count}), ${LIMITS.phoneItems[0]} to ${LIMITS.phoneItems[1]} items each on the word that names it: app (up to ${LIMITS.app}), icon (one of ${ICONS.join(', ')}), text (up to ${LIMITS.note}, the speaker's words). At most one a video.
- map: where the speaker announces the parts about to be walked ("two simple tests", "three steps"). heading up to ${LIMITS.heading}, ${LIMITS.mapRows[0]} to ${LIMITS.mapRows[1]} rows of label (up to ${LIMITS.label} characters, one short word and a number: "TEST 1", "STEP 2", "Q1", "ROAD 4") and title (up to ${LIMITS.row}, the speaker's own words, nothing added). Only when none of the speaker's slides shows that list. At most two a video.

Rules: at least ${GAP.between} s from one graphic's end to the next one's start (a define or line stays up about 3.5 s; the phone and the hook for their whole span); nothing in the last 20 s (the call to action); every at is a word number from the transcript below. Fewer, better graphics beat filling every gap.${settings.noDashes ? ' Written words use no hyphens and no dashes.' : ''}

Answer with JSON only, no prose: {"items": [...]}.

Transcript (word number:word, the time is where the line starts):
${lines.join('\n')}`;
}

/** Checks a draft against the words and the limits; returns the items that pass and the reasons for the rest. */
export function checkOverlays(ans, { words, slides, settings = {} }) {
  const dashRe = settings.dashRe || /(?!)/;
  const errors = [];
  const byGi = new Map(words.map((w) => [w.gi, w]));
  const tOf = (gi) => byGi.get(gi)?.start;
  const end = words.length ? words[words.length - 1].end : 0;
  const slideT = slides.map((s) => tOf(s.gi)).filter((x) => x != null);
  const len = (s, n, what) => (typeof s === 'string' && s.trim() && s.length <= n ? (dashRe.test(s) ? (errors.push(`${what} has a dash: ${JSON.stringify(s)}`), false) : true) : (errors.push(`${what} must be 1 to ${n} characters: ${JSON.stringify(s)}`), false));
  const items = [];
  for (const o of (ans && ans.items) || []) {
    const at = tOf(o.at);
    if (at == null) { errors.push(`${o.kind}: word ${o.at} is not in the transcript`); continue; }
    let ok = true;
    if (o.kind === 'hook') {
      const u = tOf(o.until);
      if (o.at !== words[0].gi || u == null || u < LIMITS.hookSec[0] || u > LIMITS.hookSec[1]) { errors.push(`hook must start at word ${words[0].gi} and end ${LIMITS.hookSec[0]} to ${LIMITS.hookSec[1]} s in`); ok = false; }
    } else if (o.kind === 'define') ok = len(o.term, LIMITS.term, 'define term') & len(o.text, LIMITS.define, 'define text');
    else if (o.kind === 'line') {
      ok = len(o.text, LIMITS.line, 'line text') && typeof o.mark === 'string' && o.mark.length > 0 && o.text.includes(o.mark);
      if (!ok) errors.push(`line mark must be copied from its text: ${JSON.stringify(o.mark)}`);
    } else if (o.kind === 'phone') {
      const n = (o.items || []).length;
      ok = len(o.heading, LIMITS.heading, 'phone heading') & len(o.title, LIMITS.title, 'phone title') & len(o.count, LIMITS.count, 'phone count') && tOf(o.until) != null && n >= LIMITS.phoneItems[0] && n <= LIMITS.phoneItems[1];
      for (const it of o.items || []) if (tOf(it.at) == null || !ICONS.includes(it.icon) || !len(it.app, LIMITS.app, 'phone app') || !len(it.text, LIMITS.note, 'phone item')) ok = false;
      if (!ok) errors.push('phone: needs heading, title, count, until and 3 to 6 items on real words with a known icon');
    } else if (o.kind === 'map') {
      const n = (o.rows || []).length;
      ok = len(o.heading, LIMITS.heading, 'map heading') && n >= LIMITS.mapRows[0] && n <= LIMITS.mapRows[1] && o.rows.every((r) => len(r.label, LIMITS.label, 'map label') && len(r.title, LIMITS.row, 'map row'));
      if (ok && repeatsSlide(o.rows.map((r) => r.title).join(' '), at, slides, tOf)) { errors.push(`map "${o.heading}" repeats one of the speaker's slides`); ok = false; }
    } else if (o.kind === 'circle') ok = Array.isArray(o.box) && o.box.length === 4;
    else { errors.push(`unknown kind ${o.kind}`); ok = false; }
    if (!ok) continue;
    const t1 = o.until != null ? tOf(o.until) : at + (o.hold || 3.5);
    if (o.kind !== 'hook' && o.kind !== 'circle' && slideT.some((s) => Math.abs(s - at) < GAP.slide)) { errors.push(`${o.kind} at ${at.toFixed(1)} s sits on one of the speaker's slides`); continue; }
    if (o.kind !== 'hook' && at > end - 20) { errors.push(`${o.kind} at ${at.toFixed(1)} s is in the last 20 s`); continue; }
    items.push({ o, t0: at, t1 });
  }
  // spacing: keep the earlier one when two crowd each other (the hook always stays)
  items.sort((a, b) => a.t0 - b.t0);
  const kept = [];
  for (const x of items) {
    const prev = kept[kept.length - 1];
    if (prev && x.o.kind !== 'circle' && prev.o.kind !== 'circle' && x.t0 - prev.t1 < GAP.between) { errors.push(`${x.o.kind} at ${x.t0.toFixed(1)} s is too close to the ${prev.o.kind} before it`); continue; }
    kept.push(x);
  }
  if (!kept.some((x) => x.o.kind === 'hook')) errors.push('the hook is missing');
  return { items: kept.map((x) => x.o), errors };
}

/** True when a slide within 30 s already shows most of these words (a map or line that only repeats the slide). */
function repeatsSlide(text, at, slides, tOf) {
  const words = (x) => new Set(String(x || '').toLowerCase().match(/[a-z0-9$%]{3,}/g) || []);
  const mine = words(text);
  if (!mine.size) return false;
  return slides.some((s) => {
    const t = tOf(s.gi);
    if (t == null || Math.abs(t - at) > 30 || !s.text) return false;
    const theirs = words(s.text);
    let hit = 0;
    for (const w of mine) if (theirs.has(w)) hit++;
    return hit / mine.size >= 0.5;
  });
}
