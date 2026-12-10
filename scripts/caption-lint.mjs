#!/usr/bin/env node
/**
 * caption-lint.mjs: the caption rules as a check (rules/captions.md, rules/posting.md section 6).
 *
 *   caption-lint.mjs <file.json> [--client <slug>]   a batch: [{ id, captionShape, caption }] or { creatives: [...] }
 *   caption-lint.mjs --text "..." [--shape line] [--channel instagram] [--client <slug>]
 *
 * Exits 1 when a caption breaks a rule; every line says which post, which rule and what to do.
 * With --client the project's own voice.banned_phrases are checked too. gate.mjs check runs this
 * on every second gate, so a caption that breaks a rule never reaches the reviewer.
 */
import fs from 'node:fs';

export const BANDS = {          // [fewest words, most words] per shape, from the shape menu in rules/captions.md
  line: [1, 15], tease: [1, 10], question: [1, 25], word: [1, 6], list: [3, 26], blurb: [8, 60], pull: [5, 60], explain: [45, 100], story: [20, 120],
};
const DASH = /[‒–—―⸺⸻﹘﹣－−]/;
const URL = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[\w-]+\.(com|co|io|net|org|ai)\b(\/\S*)?/i;
const tagsOf = t => String(t).match(/#[\w]+/g) || [];
/** The caption without its hashtag line. */
export const bodyOf = text => String(text).split('\n').filter(l => !/^\s*(#\w+\s*)+$/.test(l)).join('\n').trim();
// the keyword sentence ("Comment PRICING and I will send...") is added by rule, so it does not count against the band
const KEYWORD_LINE = /[^.!?\n]*\b[Cc]omment\s+["“]?[A-Z0-9]{3,}["”]?\b[^.!?\n]*[.!?]?/g;
export const wordCount = t => (bodyOf(t).replace(KEYWORD_LINE, ' ').replace(URL, ' ').match(/[A-Za-z0-9$%’']+/g) || []).length;

/** One caption on one channel -> a list of problems (empty when clean). */
export function lintCaption(text, { shape = null, channel = 'instagram', banned = [] } = {}) {
  const out = []; const t = String(text ?? '');
  if (!t.trim()) return ['is empty. Write the caption or drop the post.'];
  const m = t.match(DASH);
  if (m) out.push(`has a long dash ("${t.slice(Math.max(0, m.index - 14), m.index + 14).replace(/\n/g, ' ')}"). Rewrite the sentence without it.`);
  for (const phrase of banned) { if (phrase && t.toLowerCase().includes(String(phrase).toLowerCase())) out.push(`says "${phrase}", which this client never says (voice.banned_phrases). Remove it.`); }
  const tags = tagsOf(t);
  if (tags.length > 3) out.push(`has ${tags.length} hashtags. Keep none, or up to 3.`);
  if (tags.length && t.split('\n').filter(l => /#\w/.test(l)).length > 1) out.push('spreads hashtags over more than one line. Put them on one line after a blank line.');
  if (channel === 'instagram' && URL.test(t)) out.push('has a link. An Instagram caption never carries one; use the keyword sentence.');
  if (channel === 'instagram') {
    if (!shape) out.push('has no captionShape. Declare one from the shape menu.');
    else if (!BANDS[shape]) out.push(`has captionShape "${shape}", which is not in the shape menu (${Object.keys(BANDS).join(', ')}).`);
    else { const n = wordCount(t), band = BANDS[shape]; if (n > band[1] || n < band[0]) out.push(`is shape "${shape}" but runs ${n} words (the band is ${band[0]} to ${band[1]}). Cut it, or declare the shape it really is.`); }
  }
  return out;
}

/** A whole batch -> [{ id, problem }], including the mix rules across the batch. */
export function lintBatch(posts, { banned = [] } = {}) {
  const out = [];
  for (const p of posts) for (const problem of lintCaption(p.caption, { shape: p.captionShape, banned })) out.push({ id: p.id ?? '?', problem });
  const shapes = posts.map(p => p.captionShape).filter(Boolean);
  const stories = shapes.filter(s => s === 'story').length;
  if (stories > 1) out.push({ id: 'batch', problem: `has ${stories} story captions. At most one per batch.` });
  if (shapes.length >= 6) {
    const short = shapes.filter(s => ['line', 'tease', 'question', 'word', 'list'].includes(s)).length;
    const explain = shapes.filter(s => s === 'explain').length;
    if (short === shapes.length) out.push({ id: 'batch', problem: 'is all short captions. Mix about a third short, a third medium, a third explainer.' });
    if (explain > Math.ceil(shapes.length / 2)) out.push({ id: 'batch', problem: `has ${explain} explainer captions of ${shapes.length}. Mix about a third each.` });
    if (new Set(shapes).size < 4) out.push({ id: 'batch', problem: `uses only ${new Set(shapes).size} caption shapes. A full batch uses at least 4.` });
  }
  return out;
}

/** The project's banned phrases, or [] when no client is named or the project cannot be read. */
export async function bannedFor(slug) {
  if (!slug) return [];
  try { const { loadProject, projectGet } = await import('../lib/env.mjs'); return (projectGet(await loadProject(slug), 'voice.banned_phrases', []) || []).map(String); } catch { return []; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  const USAGE = 'usage: caption-lint.mjs <batch.json> [--client <slug>] | --text "..." [--shape <shape>] [--channel instagram|facebook|youtube|tiktok] [--client <slug>]';
  if (a.includes('--help') || a.includes('-h')) { console.log(USAGE); process.exit(0); }
  const flag = n => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : null; };
  const banned = await bannedFor(flag('client'));
  let problems;
  if (flag('text') != null) problems = lintCaption(flag('text'), { shape: flag('shape'), channel: flag('channel') || 'instagram', banned }).map(problem => ({ id: 'text', problem }));
  else {
    const file = a.find((x, i) => !x.startsWith('--') && !(i > 0 && ['--client', '--shape', '--channel'].includes(a[i - 1])));
    if (!file) { console.error(USAGE); process.exit(2); }
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const posts = Array.isArray(d) ? d : d.creatives || d.posts || [];
    if (!posts.length) { console.error(`[caption-lint] no posts found in ${file} (looked for an array, or creatives / posts)`); process.exit(2); }
    problems = lintBatch(posts, { banned });
  }
  if (!problems.length) { console.log('[caption-lint] PASS'); process.exit(0); }
  for (const p of problems) console.log(`[caption-lint] ${p.id}: the caption ${p.problem}`);
  console.log(`[caption-lint] FAIL: ${problems.length} problem(s). Fix the captions; never weaken the check.`);
  process.exit(1);
}
