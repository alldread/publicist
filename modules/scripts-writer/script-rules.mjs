/**
 * script-rules.mjs: the script file format in code. Every long form teleprompter script is held
 * to these checks before anyone reads it, voices it or uploads it.
 *
 * The format (rules/script-format.md): a full word for word read on top, from "## HOOK" through
 * "## CLOSE", then "## SKELETON (riff this)" with talking points for riffing, then the
 * description and the notes. Only the read block is spoken.
 *
 *   spokenText(md) / spokenWords(md)   the words that are read aloud (the read block only)
 *   at(words175, wpm)                  a word count tuned at 175 words a minute, scaled to the brand's pace
 *   lengthBand(wpm)                    { thin, long }: the "probably thin" and "may run long" counts for a 10 to 15 minute video
 *   scriptConfig(project)              the brand's script settings, with defaults (see projects/example/brand.yaml)
 *   scriptProblems(md, opts)           every rule a machine can decide; an empty list means it passes
 *   parseCues(md)                      optional graphic cue lines: [EDITOR: G01 · tool · on "words" · payload]
 *   readText(file, max)                a text file without its frontmatter ('' when missing)
 *
 * Notes to the editor or the host are lines in square brackets that start with a word in capitals
 * and a colon ([EDITOR: ...], [HOST: ...]). They are never spoken and never counted.
 */
import fs from 'node:fs';
import path from 'node:path';
import { projectGet } from '../../lib/env.mjs';
import { houseRules, DEFAULT_RULES } from '../research/lib/text.mjs';

export const NOTE_LINE = /^\[[A-Z][A-Z ]{1,14}:/;
export const DASHES = /[‒-―]/;            // figure, en, em and horizontal bar dashes
export const WORD_HYPHEN = /\w[‐‑-]\w/;   // a hyphen inside a word ("well-known")
export const SPACED_HYPHEN = /\w[ \t]+[‐‑−-][ \t]+\w/;

/** The words read aloud: the hook, every section, the close. Skeleton, notes and metadata are skipped. */
export function spokenText(md) {
  const isNew = /^##\s+SKELETON/mi.test(md);
  let mode = 'none';
  const out = [];
  for (const raw of String(md).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#\s/.test(line)) continue;
    let m;
    if ((m = line.match(/^##\s+(.*)/))) {
      const h = m[1];
      if (/^SKELETON/i.test(h)) { mode = 'skip'; continue; }
      if (/^HOOK|^CLOSE/i.test(h)) { mode = 'full'; continue; }
      if (/^SECTION/i.test(h)) { mode = isNew ? 'full' : 'sec'; continue; }
      mode = 'skip'; continue;
    }
    if (/^###\s/.test(line)) continue;
    if (mode === 'skip') continue;
    if (/^>/.test(line) || /^#\w/.test(line) || /^---+$/.test(line)) continue;
    if (NOTE_LINE.test(line)) continue;
    if (/^\*\*Or read it \(full script\):\*\*/i.test(line)) { mode = 'full'; continue; }
    if (/^\*\*Riff this \(skeleton\):\*\*/i.test(line)) { mode = 'skel'; continue; }
    if ((m = line.match(/^\*\*Transition \(read as written\):\*\*\s*(.*)/i))) { out.push(m[1]); continue; }
    if (/^\*\*.+:\*\*/.test(line)) continue;
    if (/^[-*+]\s/.test(line)) continue;
    if (mode === 'full') out.push(line);
  }
  return out.join('\n');
}
export function spokenWords(md) { return (spokenText(md).match(/\S+/g) || []).length; }

/** The defaults were tuned for a speaker at 175 words a minute; they scale with the brand's own pace. */
export function at(words175, wpm = 175) { return Math.round((words175 * Number(wpm || 175)) / 175); }
export function lengthBand(wpm = 175) { return { thin: at(1700, wpm), long: at(2700, wpm), wpm: Number(wpm || 175) }; }

/** A brand value that is either text or the name of a file in the brand folder. */
function textOrFile(project, value) {
  if (!value) return '';
  const s = String(value).trim();
  if (project && /\.(md|txt)$/i.test(s) && !/\n/.test(s)) {
    const f = path.isAbsolute(s) ? s : path.join(project.dir, s);
    try { return fs.readFileSync(f, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '').trim(); } catch { return ''; }
  }
  return s;
}

/** The brand's script settings, every one with a default. */
export function scriptConfig(project) {
  const g = (k, d) => projectGet(project, k, d);
  const list = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);
  const banned = (Array.isArray(g('scripts.banned_patterns', [])) ? g('scripts.banned_patterns', []) : [])
    .map((b) => { try { return { re: new RegExp(typeof b === 'string' ? b : b.pattern, 'i'), why: (b && b.why) || `matches the banned pattern ${typeof b === 'string' ? b : b.pattern}` }; } catch { return null; } })
    .filter(Boolean);
  const share = String(g('scripts.docs.share', 'none'));
  return {
    name: g('name', '') || 'the host',
    brand: g('brand_name', ''),
    intro: textOrFile(project, g('scripts.canonical_intro', '')),
    pointers: list(g('scripts.close_pointers', [])),
    links: (Array.isArray(g('scripts.description_links', [])) ? g('scripts.description_links', []) : []).filter((l) => l && l.label && l.url).map((l) => ({ label: String(l.label), url: String(l.url) })),
    wpm: Number(g('scripts.wpm', 175)) || 175,
    noHyphens: g('voice.no_hyphens', g('scripts.no_hyphens', false)) === true,
    banned,
    rules: project ? houseRules(project) : { ...DEFAULT_RULES },
    privateCalls: g('sources.coaching.private', false) === true,
    voiceText: textOrFile(project, g('voice.file', '')),
    frameworks: textOrFile(project, g('scripts.frameworks_file', '')),
    revoice: String(g('scripts.revoice_command', '') || ''),
    docs: { enabled: g('scripts.docs.enabled', false) === true, share: ['reader', 'writer'].includes(share) ? share : 'none', folder: String(g('scripts.docs.folder', '') || '') },
    accent: String(g('brand.colors.accent', '#2F5BD3')),
  };
}

/** Optional graphic cue lines. Returns [{ id, n, kind, line }] and the problems with their numbering. */
export function parseCues(md) {
  const cues = []; const errors = [];
  const re = /^\[EDITOR:\s*G(\d{2,3})\s*·\s*([a-z]+)\b/;
  String(md).split('\n').forEach((line, i) => {
    const m = line.trim().match(re);
    if (m) cues.push({ id: `G${m[1]}`, n: Number(m[1]), kind: m[2], line: i + 1 });
  });
  cues.forEach((c, i) => { if (c.n !== i + 1) errors.push(`${c.id} (line ${c.line}): cues are numbered G01, G02 ... in order, this should be G${String(i + 1).padStart(2, '0')}`); });
  return { cues, errors };
}

/**
 * House checks every script passes in code. Returns problems (empty when it is fine).
 *   targetWords   the spoken words it should be about (between 70% and 130% passes)
 *   banned        [{ re, why }] patterns the brand never wants in the read
 *   rules         houseRules(project): no dashes, never words, banned phrases
 *   noHyphens     also refuse hyphens inside words (a brand setting, default off)
 *   cues          true: graphic cues are required; an array: the cue tools allowed
 */
export function scriptProblems(md, { targetWords, banned = [], needSkeleton = true, rules = DEFAULT_RULES, noHyphens = false, cues } = {}) {
  const problems = [];
  if (!/^##\s+HOOK/im.test(md)) problems.push('missing the "## HOOK" heading');
  if (needSkeleton && !/^##\s+SKELETON/im.test(md)) problems.push('missing the "## SKELETON" heading after the full read');
  const read = String(md).split(/^##\s+(?:SKELETON|DESCRIPTION|Editor Notes)/im)[0];
  const spokenRead = read.split('\n').filter((l) => !NOTE_LINE.test(l.trim()) && !/^\s*>/.test(l)).join('\n');
  if (rules.noDashes !== false) {
    if (DASHES.test(spokenRead)) problems.push('uses an em or en dash; use commas or periods');
    if (SPACED_HYPHEN.test(spokenRead)) problems.push('uses a hyphen as a dash');
  }
  if (noHyphens && WORD_HYPHEN.test(spokenText(md))) problems.push('has a hyphen inside a word; this brand writes "well known", not "well-known"');
  const spoken = spokenText(md);
  for (const w of rules.neverWords || []) if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(spoken)) problems.push(`says "${w}", a word this person never says`);
  for (const p of rules.bannedPhrases || []) if (new RegExp(`\\b${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(spoken)) problems.push(`uses the banned phrase "${p}"`);
  for (const b of banned) { const m = spoken.match(b.re); if (m) problems.push(`${b.why} (found "${m[0]}")`); }
  if (cues) {
    const { cues: found, errors } = parseCues(md);
    problems.push(...errors);
    if (!found.length) problems.push('no cue lines at all');
    if (Array.isArray(cues)) for (const c of found) if (!cues.includes(c.kind)) problems.push(`${c.id}: tool "${c.kind}" is not allowed here`);
  }
  if (targetWords) {
    const n = spokenWords(md);
    if (n < targetWords * 0.7 || n > targetWords * 1.3) problems.push(`the full read is ${n} spoken words; it must be about ${targetWords} (between ${Math.round(targetWords * 0.8)} and ${Math.round(targetWords * 1.15)})`);
  }
  return problems;
}

export function readText(f, max = Infinity) {
  if (!f || !fs.existsSync(f)) return '';
  const t = fs.readFileSync(f, 'utf8').replace(/^---[\s\S]*?\n---\n/, '');
  return t.length > max ? `${t.slice(0, max)}\n[...]` : t;
}
