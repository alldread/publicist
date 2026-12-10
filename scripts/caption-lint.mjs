#!/usr/bin/env node
import fs from 'node:fs';

export const BANDS = {
  line: [1, 15], tease: [1, 10], question: [1, 25], word: [1, 6], list: [3, 26], blurb: [8, 60], pull: [5, 60], explain: [45, 100], story: [20, 120],
};
const DASH = /[‒–—―⸺⸻﹘﹣－−]/;
const URL = /\bhttps?:\/\/\S+|\bwww\.\S+|\b[\w-]+\.(com|co|io|net|org|ai)\b(\/\S*)?/i;
const LETTER_HYPHEN = /[A-Za-z]-[A-Za-z]/;
export const CHANNEL = { ig: 'instagram', instagram: 'instagram', fb: 'facebook', facebook: 'facebook', tiktok: 'tiktok', tt: 'tiktok', yt: 'youtube', youtube: 'youtube', threads: 'threads', linkedin: 'linkedin', x: 'x', twitter: 'x' };
const tagsOf = t => String(t).match(/#[\w]+/g) || [];
export const bodyOf = text => String(text).split('\n').filter(l => !/^\s*(#\w+\s*)+$/.test(l)).join('\n').trim();
const KEYWORD_LINE = /[^.!?\n]*\b[Cc]omment\s+["“]?[A-Z0-9]{3,}["”]?\b[^.!?\n]*[.!?]?/g;
export const wordCount = t => (bodyOf(t).replace(KEYWORD_LINE, ' ').replace(URL, ' ').match(/[A-Za-z0-9$%’']+/g) || []).length;

export function lintCaption(text, { shape = null, channel = 'instagram', banned = [], letterHyphen = true } = {}) {
  channel = CHANNEL[channel] || channel;
  const out = []; const t = String(text ?? '');
  if (!t.trim()) return ['is empty. Write the caption or drop the post.'];
  const m = t.match(DASH);
  if (m) out.push(`has a long dash ("${t.slice(Math.max(0, m.index - 14), m.index + 14).replace(/\n/g, ' ')}"). Rewrite the sentence without it.`);
  if (!letterHyphen) { const b = bodyOf(t).replace(URL, ' '), h = b.match(LETTER_HYPHEN); if (h) out.push(`has a hyphen between letters ("${b.slice(Math.max(0, h.index - 10), h.index + 12)}"). Write it as two words or rephrase.`); }
  for (const phrase of banned) { if (phrase && t.toLowerCase().includes(String(phrase).toLowerCase())) out.push(`says "${phrase}", which this client never says (voice.banned_phrases). Remove it.`); }
  const tags = tagsOf(t);
  if (tags.length > 3) out.push(`has ${tags.length} hashtags. Keep none, or up to 3.`);
  if (tags.length && t.split('\n').filter(l => /#\w/.test(l)).length > 1) out.push('spreads hashtags over more than one line. Put them on one line after a blank line.');
  if (channel === 'instagram' && URL.test(t)) out.push('has a link. An Instagram caption never carries one; use the keyword sentence.');
  if (channel === 'facebook' && /\b[Cc]omment\s+["“]?[A-Z0-9]{3,}\b/.test(t)) out.push('still has the "Comment KEYWORD" line. Facebook gets the real link instead of the keyword.');
  if (channel === 'instagram') {
    if (!shape) out.push('has no captionShape. Declare one from the shape menu.');
    else if (!BANDS[shape]) out.push(`has captionShape "${shape}", which is not in the shape menu (${Object.keys(BANDS).join(', ')}).`);
    else { const n = wordCount(t), band = BANDS[shape]; if (n > band[1] || n < band[0]) out.push(`is shape "${shape}" but runs ${n} words (the band is ${band[0]} to ${band[1]}). Cut it, or declare the shape it really is.`); }
  }
  return out;
}

export function lintBatch(posts, { banned = [], letterHyphen = true } = {}) {
  const out = [];
  for (const p of posts) {
    const withTags = (c) => [c, Array.isArray(p.hashtags) && p.hashtags.length && !/#\w/.test(String(c)) ? p.hashtags.map(t => (String(t).startsWith('#') ? t : `#${t}`)).join(' ') : ''].filter(Boolean).join('\n\n');
    const per = p.captions && typeof p.captions === 'object'
      ? Object.entries(p.captions).filter(([k, v]) => CHANNEL[k] && v).map(([k, v]) => [CHANNEL[k], v])
      : [['instagram', p.caption]];
    for (const [channel, text] of per) {
      const shape = channel === 'instagram' ? p.captionShape : null;
      for (const problem of lintCaption(withTags(text), { shape, channel, banned, letterHyphen })) out.push(per.length > 1 || channel !== 'instagram' ? { id: p.id ?? '?', channel, problem } : { id: p.id ?? '?', problem });
    }
  }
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

export async function captionRulesFor(slug) {
  if (!slug) return { banned: [], letterHyphen: true };
  try {
    const { loadProject, projectGet } = await import('../lib/env.mjs');
    const p = await loadProject(slug);
    return { banned: (projectGet(p, 'voice.banned_phrases', []) || []).map(String), letterHyphen: projectGet(p, 'design.punctuation.hyphen_between_letters', true) !== false };
  } catch { return { banned: [], letterHyphen: true }; }
}

export async function bannedFor(slug) {
  if (!slug) return [];
  try { const { loadProject, projectGet } = await import('../lib/env.mjs'); return (projectGet(await loadProject(slug), 'voice.banned_phrases', []) || []).map(String); } catch { return []; }
}

export const CLIP_AIM = [18, 32];
export const CLIP_CEILING = 40;
export const CLIP_LONG_CAP = 90;

export function durationProblem(duration, { long = false, long_why = '' } = {}, { ceiling = CLIP_CEILING, aim = CLIP_AIM } = {}) {
  const d = Number(duration);
  if (!Number.isFinite(d) || d <= 0) return null;
  if (d > CLIP_LONG_CAP) return `${d.toFixed(1)}s is over the ${CLIP_LONG_CAP}s hard cap. Recut it.`;
  if (d > ceiling && !long) return `${d.toFixed(1)}s is over the ${ceiling}s ceiling (aim ${aim[0]} to ${aim[1]}s). Recut to the sharpest beat, or set long: true with a one line long_why (one per batch).`;
  if (d > ceiling && long && !String(long_why).trim()) return `${d.toFixed(1)}s is flagged long but has no long_why. Say in one line why this clip earns the length.`;
  return null;
}

export function scorecardProblem(sc) {
  if (!sc) return null;
  const low = [['completeness', sc.c], ['understandability', sc.u], ['editing', sc.e]].filter(([, v]) => v != null && Number(v) < 4);
  if (low.length) return `${low.map(([k, v]) => `${k} ${v}`).join(', ')} is under 4. Rescope the clip or drop it.`;
  if (sc.conf != null && Number(sc.conf) < 75) return `confidence ${sc.conf} is under 75. Rescope the clip or drop it.`;
  return null;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const a = process.argv.slice(2);
  const USAGE = 'usage: caption-lint.mjs <batch.json> [--client <slug>] | --text "..." [--shape <shape>] [--channel instagram|facebook|youtube|tiktok|ig|fb|yt] [--client <slug>]';
  if (a.includes('--help') || a.includes('-h')) { console.log(USAGE); process.exit(0); }
  const flag = n => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : null; };
  const rules = await captionRulesFor(flag('client'));
  let problems;
  if (flag('text') != null) problems = lintCaption(flag('text'), { shape: flag('shape'), channel: flag('channel') || 'instagram', ...rules }).map(problem => ({ id: 'text', problem }));
  else {
    const file = a.find((x, i) => !x.startsWith('--') && !(i > 0 && ['--client', '--shape', '--channel'].includes(a[i - 1])));
    if (!file) { console.error(USAGE); process.exit(2); }
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const posts = Array.isArray(d) ? d : d.creatives || d.posts || d.concepts || d.pieces || d.items || [];
    if (!posts.length) { console.error(`[caption-lint] no posts found in ${file} (looked for an array, or creatives / posts / concepts / pieces / items)`); process.exit(2); }
    problems = lintBatch(posts, rules);
  }
  if (!problems.length) { console.log('[caption-lint] PASS'); process.exit(0); }
  for (const p of problems) console.log(`[caption-lint] ${p.id}${p.channel ? ` (${p.channel})` : ''}: the caption ${p.problem}`);
  console.log(`[caption-lint] FAIL: ${problems.length} problem(s). Fix the captions; never weaken the check.`);
  process.exit(1);
}
