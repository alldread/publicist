/**
 * episode-articles-lib.mjs: pure parts of the "an article for every podcast episode" pipeline.
 * No filesystem, network, clock or model calls. Tests: node --test modules/search/tests/*.test.mjs
 * Shared checks (overlap, fact lock, article rules) come from articles-lib.mjs and are not copied here.
 *
 * The hosts come from brand.yaml (useHosts): the main host, whose first person the article is written in
 * (sources.podcast.host), any co hosts (search.episodes.hosts), and the spellings transcripts get wrong
 * (search.episodes.spelling_fixes: { "Alex Simple": "Alex Sample" }).
 */
import { checkArticle, searchIsTheSubject, overlapScore, slugify, wordCount, visibleText, stems, site, hasBannedDash } from './articles-lib.mjs';

let HOSTCFG = { main: 'the host', hosts: ['the host'], spellings: {} };
/** Set the hosts. main: the name the article speaks as; hosts: every host (main included); spellings: wrong -> right. */
export function useHosts({ main, hosts = [], spellings = {} } = {}) {
  const all = [...new Set([main, ...hosts].filter(Boolean))];
  HOSTCFG = { main: main || all[0] || 'the host', hosts: all, spellings };
  return HOSTCFG;
}
/** The host the article is written as. */
export const mainHost = () => HOSTCFG.main;
/** { slug: name } for every host. */
export const hostsBySlug = () => Object.fromEntries(HOSTCFG.hosts.map((h) => [slugify(h), h]));

export function levenshtein(a, b) {
  a = String(a); b = String(b);
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0]; prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return prev[b.length];
}

/** One person, one spelling: titles, suffixes, middle initials and stray punctuation dropped. */
export function normGuestName(name) {
  return String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\([^)]*\)/g, ' ')
    .trim().replace(/^(?:the|dr|sir|mr|mrs|ms|prof|professor|special guest|guest)\.?\s+/i, '')
    .replace(/,?\s+(?:jr|sr|ii|iii|phd|md|cpa|esq)\.?$/i, '')
    .replace(/(?<=[A-Za-z]{2,}\s)[A-Za-z]\.\s*(?=[A-Za-z]{2,})/g, ' ') // a middle initial after a first name, never a leading "A.J."
    .replace(/[^A-Za-z0-9.' -]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** A host under any spelling (a close misspelling of the last name, a known wrong spelling, or one name alone) -> its slug, else null. */
export function hostSlug(name) {
  const clean = normGuestName(name);
  for (const [wrong, right] of Object.entries(HOSTCFG.spellings || {})) if (clean.toLowerCase() === String(wrong).toLowerCase()) return slugify(right);
  const words = clean.toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter(Boolean);
  if (!words.length) return null;
  const [first, ...rest] = words; const last = rest.join('');
  for (const h of HOSTCFG.hosts) {
    const hw = h.toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter(Boolean), hf = hw[0], hl = hw.slice(1).join('');
    if (first === hf && (!last || (hl && levenshtein(last, hl) <= 2))) return slugify(h);
  }
  if (words.length === 1) {
    const hits = HOSTCFG.hosts.filter((h) => h.toLowerCase().split(/\s+/).includes(first));
    if (hits.length === 1) return slugify(hits[0]);
  }
  return null;
}

/**
 * Pairs of guest names that may be one person spelled two ways. Only close spellings qualify:
 * the same slug, or at most two letters apart with a shared first or last name.
 * Returns [{a, b, distance, sure}] where sure means safe to merge without a second opinion.
 */
export function guestMergeCandidates(names) {
  const list = [...new Set(names.map(normGuestName).filter(Boolean))];
  const out = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j], x = a.toLowerCase().replace(/[^a-z ]/g, ''), y = b.toLowerCase().replace(/[^a-z ]/g, '');
    if (slugify(a) === slugify(b) || x.replace(/ /g, '') === y.replace(/ /g, '')) { out.push({ a, b, distance: 0, sure: true }); continue; }
    const xa = x.split(' '), ya = y.split(' ');
    if (xa.length < 2 || ya.length < 2) continue;
    const sameFirst = xa[0] === ya[0], sameLast = xa.at(-1) === ya.at(-1);
    if (!sameFirst && !sameLast) continue;
    const d = levenshtein(x, y);
    if (d > 2 || Math.min(x.length, y.length) < 8) continue;
    // one letter apart in the other name ("Jensen"/"Jenson") is a typo; two letters wants a second opinion
    out.push({ a, b, distance: d, sure: d === 1 && Math.min(xa.at(-1).length, ya.at(-1).length) >= 5 && Math.min(xa[0].length, ya[0].length) >= 4 });
  }
  return out;
}

/** Union find over merge pairs -> Map(name -> canonical), canonical chosen by pick(group). */
export function mergeGroups(names, pairs, pick) {
  const parent = new Map(names.map((n) => [n, n]));
  const find = (n) => { while (parent.get(n) !== n) { parent.set(n, parent.get(parent.get(n))); n = parent.get(n); } return n; };
  for (const [a, b] of pairs) if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b));
  const groups = new Map();
  for (const n of names) { const r = find(n); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(n); }
  const canon = new Map();
  for (const g of groups.values()) { const c = pick(g); for (const n of g) canon.set(n, c); }
  return canon;
}

export const stripHtml = (html) => String(html || '').replace(/<(?:br|\/p|\/li|\/h\d|\/div)\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;|&lsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();

/**
 * Show notes write money ranges in shorthand ("$3-60MM", "$5-10 million"). Spelled out, both ends are plain numbers
 * the fact lock can see, and no dash is left for a writer to copy. Nothing else in the text is touched.
 */
export function expandRanges(text) {
  return String(text).replace(/\$\s?(\d+(?:\.\d+)?)\s?[-–—]\s?\$?(\d+(?:\.\d+)?)\s?(MM|M|K|B|million|billion|thousand)\b/g, (_, lo, hi, unit) => {
    const u = /^[A-Z]+$/.test(unit) ? unit : ' ' + unit;
    return '$' + lo + u + ' to $' + hi + u;
  });
}

/**
 * "He joins me for this one" is a pronoun, not a count. The fact lock reads every "one" as the number 1 and
 * fails a recap whose show notes happen never to use the word. Only the pronoun and idiom uses are masked,
 * and only in the text handed to the lock; "one deal", "one hour a day" and every digit stay checked.
 */
export function maskPronounOne(text) {
  return String(text)
    .replace(/\b(this|that|the|which|each|every|any|another|no|some|next|last|first|second|other|only|right|wrong|big|new|old|good|bad|same)\s+one\b(?!\s+(?:hundred|thousand|million|billion|percent|%|\d))/gi, '$1 such')
    .replace(/\bone\s+(of|another)\b/gi, 'some $1')
    .replace(/\b(no|any|every|some)one\b/gi, '$1body');
}

/** Does the source text really name this person? Guards against a guest the model made up. */
export function nameInSource(name, text) {
  const words = normGuestName(name).toLowerCase().split(' ').filter((w) => w.replace(/[^a-z]/g, '').length >= 2);
  if (!words.length) return false;
  const hay = ` ${String(text).toLowerCase().replace(/[^a-z0-9.' -]+/g, ' ')} `;
  const last = words.at(-1);
  return hay.includes(` ${words.join(' ')}`) || (words.length > 1 && last.length >= 4 && new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(hay) && hay.includes(` ${words[0]}`));
}

/**
 * The brand's lead magnet (brand.yaml lead_magnets) that fits an episode best, or null. A magnet counts when
 * at least two of the longer words in its label and "fits" line appear in the episode text. Magnets that fit
 * "any" post (a podcast or newsletter catch all) are never picked here: they do not say anything specific.
 */
const MAGNET_SKIP = new Set(['about', 'posts', 'post', 'that', 'comes', 'from', 'with', 'clip', 'clips', 'cut', 'issue', 'free', 'newest', 'this', 'your', 'their']);
export function pickMagnet(text, magnets = []) {
  const hay = ` ${String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  let best = null;
  for (const m of magnets || []) {
    if (!m || !m.landing_url || /^\s*any\b/i.test(String(m.fits || ''))) continue;
    const words = [...new Set(`${m.label || ''} ${m.fits || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
      .filter((w) => w.length >= 5 && !MAGNET_SKIP.has(w)))];
    const hits = words.filter((w) => hay.includes(` ${w}`)).length;
    if (hits >= 2 && (!best || hits > best.hits)) best = { hits, magnet: m };
  }
  return best ? best.magnet : null;
}

// ───────────────────────────── transcripts ─────────────────────────────

/** A speaker label as the article may name it. Hosts get their real spelling; anything unsure is Unknown speaker. */
export function canonSpeaker(label) {
  const host = hostSlug(label);
  if (host) return hostsBySlug()[host] || HOSTCFG.hosts.find((h) => slugify(h) === host) || Object.entries(HOSTCFG.spellings).find(([, r]) => slugify(r) === host)?.[1];
  const clean = String(label || '').replace(/\s+/g, ' ').trim();
  if (!clean || /^(?:speaker|unknown|spk|guest)\b[\s_-]*\d*$/i.test(clean)) return /^guest/i.test(clean) ? clean.replace(/[_-]/g, ' ') : 'Unknown speaker';
  return clean;
}

/** Riverside text export: "Name (m:ss.mmm)" then the words, blank line between turns. */
export function parseRiversideTxt(text) {
  const turns = [];
  for (const block of String(text).replace(/\r/g, '').split(/\n(?=[^\n()]{2,60} \(\d+:\d+(?::\d+)?(?:\.\d+)?\)\s*\n)/)) {
    const m = block.match(/^([^\n()]{2,60}) \((\d+):(\d+)(?::(\d+))?(?:\.\d+)?\)\s*\n([\s\S]*)$/);
    if (!m) continue;
    const start = m[4] !== undefined ? Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4]) : Number(m[2]) * 60 + Number(m[3]);
    const words = m[5].replace(/[⁓~]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (words) turns.push({ speaker: canonSpeaker(m[1]), start, text: words });
  }
  return turns;
}

/** Join back to back turns of one speaker and drop pure backchannel ("Yeah.", "Right.") so the brief reads as argument. */
export const fixHostSpelling = (s) => Object.entries(HOSTCFG.spellings || {}).reduce((t, [wrong, right]) => t.replace(new RegExp(`\\b${String(wrong).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), right), String(s));
export function tidyTurns(turns) {
  const out = [];
  for (const t of turns) {
    const text = fixHostSpelling(t.text.replace(/\s+/g, ' ').trim());
    if (!text) continue;
    const backchannel = wordCount(text) <= 3 && /^(?:yeah|yep|yes|right|mm+|uh huh|okay|ok|sure|exactly|totally|wow|no|oh|ha+|interesting|got it|for sure|100%)[\s,.!?a-z]*$/i.test(text);
    if (backchannel) continue;
    if (out.length && out.at(-1).speaker === t.speaker) out.at(-1).text += ' ' + text;
    else out.push({ speaker: t.speaker, start: t.start, text });
  }
  return out;
}

export function speakerShares(turns) {
  const words = {}; let total = 0;
  for (const t of turns) { const n = wordCount(t.text); words[t.speaker] = (words[t.speaker] || 0) + n; total += n; }
  return Object.fromEntries(Object.entries(words).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, total ? v / total : 0]));
}

export const transcriptText = (turns) => turns.map((t) => `${t.speaker}: ${t.text}`).join('\n\n');

const normWords = (s) => String(s).toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9'$% ]+/g, ' ').replace(/\s+/g, ' ').trim();
const sentencesOf = (s) => visibleText(s).split(/\n+/).flatMap((p) => p.match(/[^.!?]+(?:[.!?]+["”’)]*|$)/g) || []).map((x) => x.trim()).filter(Boolean);
const firstName = (n) => String(n).split(/\s+/)[0];
const lastName = (n) => String(n).split(/\s+/).at(-1);
const namesIn = (sentence, name) => new RegExp(`\\b(?:${[firstName(name), lastName(name)].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\b`, 'i').test(sentence);

/**
 * Speaker attribution gate. The article is written as the main host, so:
 *  1. a co host or guest who carried a real share of the talk must be named in the article at all;
 *  2. words in quotation marks that are someone else's must sit in a sentence that names that person,
 *     and the main host's own quoted words may not be handed to someone else;
 *  3. a first person sentence ("I", "my") may not reuse a run of words only another speaker said;
 *  4. with no reliable speaker labels the article may not quote anyone.
 * turns: [{speaker, text}] (speaker already canonical). Returns {ok, problems}.
 */
export function attributionReport(article, turns, { run = 7 } = {}) {
  const problems = [];
  const body = visibleText(article);
  const shares = speakerShares(turns);
  const others = Object.keys(shares).filter((s) => s !== mainHost() && s !== 'Unknown speaker');
  for (const s of others) if (shares[s] >= 0.15 && !/^guest \d*$/i.test(s) && !namesIn(body, s)) problems.push(`${s} spoke ${Math.round(shares[s] * 100)}% of the episode and is never named`);
  const bySpeaker = {};
  for (const t of turns) bySpeaker[t.speaker] = `${bySpeaker[t.speaker] || ''} ${normWords(t.text)} `;
  const who = (phrase) => Object.keys(bySpeaker).filter((s) => bySpeaker[s].includes(` ${phrase} `));
  const unknownShare = shares['Unknown speaker'] || 0;
  // "Sam said X. He added Y. Then he said to ask them, what do you need from me?" is still Sam's: a sentence that
  // reports speech through he/she/they inherits the person named last, earlier in the same paragraph.
  const REPORTED = /\b(?:he|she|they|his|her|their)\b/i;
  for (const para of String(article).split(/\n\s*\n/)) {
    const list = sentencesOf(para);
    for (let n = 0; n < list.length; n++) {
      const sentence = list[n];
      // the person a "he" or "she" points back to: whoever was named last, earlier in this paragraph
      const before = list.slice(0, n).reverse().find((x) => others.some((s) => namesIn(x, s))) || '';
      const credited = (s) => namesIn(sentence, s) || (REPORTED.test(sentence) && namesIn(before, s));
      for (const q of sentence.matchAll(/[\u201c"]([^\u201c\u201d"]{12,400})[\u201d"]/g)) {
        const phrase = normWords(q[1]);
        if (phrase.split(' ').length < 4) continue;
        const said = who(phrase);
        if (!said.length) continue; // an unverified quote is the quote gate's job, not this one
        if (said.includes('Unknown speaker') || unknownShare > 0.5) { problems.push(`Quote with no reliable speaker: "${q[1].slice(0, 60)}"`); continue; }
        const notMain = said.filter((s) => s !== mainHost());
        if (notMain.length && !said.includes(mainHost()) && !notMain.some(credited)) problems.push(`Quote from ${notMain[0]} is not attributed to them: "${q[1].slice(0, 60)}"`);
        if (said.length === 1 && said[0] === mainHost()) {
          const wrong = others.find((s) => namesIn(sentence.replace(q[0], ' '), s) && new RegExp(`\\b(?:${firstName(s)}|${lastName(s)})\\b[^.]{0,40}\\b(?:said|says|put it|argued|told|asked|called it|added|answered)\\b`, 'i').test(sentence));
          if (wrong) problems.push(`${mainHost()}'s own words are attributed to ${wrong}: "${q[1].slice(0, 60)}"`);
        }
      }
      if (!/\b(?:I|I'm|I've|I'd|I'll)\b|\b(?:my|me|mine|myself)\b/i.test(sentence)) continue;
      const w = normWords(sentence.replace(/[\u201c"][^\u201c\u201d"]*[\u201d"]/g, ' ')).split(' ');
      for (let i = 0; i + run <= w.length; i++) {
        const phrase = w.slice(i, i + run).join(' ');
        const said = who(phrase);
        if (said.length && !said.includes(mainHost())) {
          if (!said.some(credited)) problems.push(`First person sentence uses ${said[0]}'s words: "${phrase}"`);
          break;
        }
      }
    }
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}

/**
 * Borrowed first person guard: a co host's or a guest's own first person line kept as unquoted speech
 * ("My only ask is notice") reads as the main host's, even when it is too short for the seven word run above.
 * A first person sentence, outside quotation marks, whose word triples come mostly from ONE turn of another named
 * speaker (and not from the main host's own turns) must be put in quotes with the name, or turned into reported speech.
 * Unknown speaker lines are left to the seven word run check (they may be the main host unlabelled).
 */
// The best short stretch (1.5 times the sentence's length) of any one turn, as the share of the sentence's distinct words it
// holds. Returns {speaker, ratio} when another named speaker's stretch holds at least 75% of them including the
// sentence's own first person word, and the main host's best stretch anywhere holds clearly less (20 points or more below).
function closeWindow(words, turns, others, FIRST_W, { ratio: need = 0.75 } = {}) {
  const want = [...new Set(words)];
  if (want.length < 6 || words.length > 30) return null;
  const firsts = want.filter((x) => FIRST_W.has(x));
  if (!firsts.length) return null;
  const size = Math.ceil(words.length * 1.5);
  const wanted = new Set(want);
  const scan = (tokens) => {
    let best = 0, bestHasFirst = false;
    const count = new Map(); let have = 0;
    for (let i = 0; i < tokens.length; i++) {
      const add = tokens[i];
      if (wanted.has(add)) { count.set(add, (count.get(add) || 0) + 1); if (count.get(add) === 1) have++; }
      if (i >= size) { const drop = tokens[i - size]; if (wanted.has(drop)) { count.set(drop, count.get(drop) - 1); if (count.get(drop) === 0) have--; } }
      const r = have / want.length;
      if (r > best || (r === best && !bestHasFirst)) { best = r; bestHasFirst = firsts.some((f) => count.get(f) > 0); }
    }
    return { best, hasFirst: bestHasFirst };
  };
  let top = null, mine = 0;
  for (const t of turns) {
    const tokens = normWords(t.text).split(' ').filter(Boolean);
    const s = scan(tokens);
    if (t.speaker === mainHost()) mine = Math.max(mine, s.best);
    else if (others.includes(t.speaker) && s.hasFirst && s.best >= need && (!top || s.best > top.ratio)) top = { speaker: t.speaker, ratio: s.best };
  }
  return top && mine <= top.ratio - 0.2 ? top : null;
}

export function borrowedFirstPerson(article, turns, { min = 0.6 } = {}) {
  const problems = [];
  const FIRST = /\b(?:I|I'm|I've|I'd|I'll)\b|\b(?:my|me|mine|myself)\b/i; // "My only ask" starts a sentence too
  const FIRST_W = new Set(["i", "i'm", "i've", "i'd", "i'll", 'my', 'me', 'mine', 'myself']);
  const grams = (w) => { const out = []; for (let i = 0; i + 3 <= w.length; i++) out.push(w.slice(i, i + 3)); return out; };
  const padded = turns.map((t) => ({ speaker: t.speaker, text: ` ${normWords(t.text)} ` }));
  const others = [...new Set(turns.map((t) => t.speaker))].filter((s) => s !== mainHost() && s !== 'Unknown speaker');
  for (const para of String(article).split(/\n\s*\n/)) {
    if (/^\s*#/.test(para)) continue;
    const list = sentencesOf(para);
    for (let n = 0; n < list.length; n++) {
      const sentence = list[n];
      const bare = sentence.replace(/[“"][^“”"]*[”"]/g, ' ');
      if (!FIRST.test(bare)) continue;
      const w = normWords(bare).split(' ').filter(Boolean);
      if (w.length < 5) continue;
      const g = grams(w);
      // the best single turn per speaker: share of the sentence's triples found in it, and whether a matched triple
      // carries a first person word (their "I" or "my" carried over as the article's)
      let best = { speaker: null, share: 0, pronoun: false }, mine = 0;
      for (const t of padded) {
        let hit = 0, pronoun = false;
        for (const x of g) if (t.text.includes(` ${x.join(' ')} `)) { hit++; if (x.some((y) => FIRST_W.has(y))) pronoun = true; }
        const share = hit / g.length;
        if (t.speaker === mainHost()) mine = Math.max(mine, share);
        else if (others.includes(t.speaker) && (share > best.share || (share === best.share && pronoun && !best.pronoun)) && hit >= 3) best = { speaker: t.speaker, share, pronoun };
      }
      let hitBy = (best.speaker && best.share >= min && best.pronoun && mine < best.share * 0.5) ? 'triples' : null;
      // a light paraphrase of their line ("my only ask is that you give us notice" -> "My only ask is notice"): nearly all
      // of the sentence's words, the first person word among them, inside one short stretch of one of their turns
      if (!hitBy) {
        const near = closeWindow(w, turns, others, FIRST_W);
        if (near) { best = { speaker: near.speaker, share: near.ratio }; hitBy = 'window'; }
      }
      if (!hitBy) continue;
      const before = list.slice(0, n).reverse().find((x) => others.some((s) => namesIn(x, s))) || '';
      const credited = namesIn(sentence, best.speaker) || (/\b(?:he|she|they|his|her|their)\b/i.test(sentence) && namesIn(before, best.speaker));
      // named nearby but still their first person words, unquoted, almost word for word: quote it or report it
      if (credited && best.share < 0.8) continue;
      problems.push(`${best.speaker}'s own first person words are written as unquoted speech that reads as ${mainHost()}'s; quote them with the name or report them ("${best.speaker.split(' ')[0]} said he..."): "${sentence.slice(0, 90)}"`);
    }
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}

/**
 * Meta lines about the recording or the writing: "As I said on the show",
 * "This is my own close". The article is a written account; it never narrates its own making.
 */
export const META_LINES = Object.freeze([
  /\b(?:as|like) I (?:said|mentioned|noted|put it|told (?:him|her|them|everyone)|pointed out|argued) (?:on|in|during) (?:the|this|that|our) (?:show|episode|podcast|recording|conversation|call|air)\b/i,
  /\b(?:as|like) I (?:said|mentioned) on (?:air|the mic|mic)\b/i,
  /\b(?:this|that|here) is my own (?:close|closing|take ?away|conclusion|addition|note|wrap)\b/i,
  /\bmy own (?:close|closing (?:thought|note|line|word)s?)\b/i,
  /\b(?:in|for|with) this (?:article|piece|post|write ?up|recap)\b/i,
  /\b(?:I'll|I will|let me|I want to|I'm going to) (?:close|end|wrap (?:this )?up|finish|sign off) (?:with|on|by)\b/i,
  /\btranscript\b/i,
  /\bwhen (?:I|we) (?:recorded|were recording|was recording) (?:this|the) (?:episode|show)\b/i,
]);
export function metaLineProblems(body) {
  const prose = visibleText(body);
  const out = [];
  for (const re of META_LINES) { const m = prose.match(re); if (m) out.push(`Meta line about the recording or the writing: "${m[0]}"`); }
  return [...new Set(out)];
}

// ───────────────────────────── article checks ─────────────────────────────

export const KINDS = Object.freeze({ full: { min: 700, max: 1900, label: 'full article' }, recap: { min: 220, max: 650, label: 'short recap from the show notes' } });
// The first three are our own strategy words; they are allowed when the episode itself is about search (see searchIsTheSubject).
const SEARCH_WORDS = [/\bAEO\b/, /answer[\s-]engines?/i, /generative engine/i];
const BANNED = [/\bAs an AI\b/i];
// checkArticle (articles-lib) is written for the brand's own site posts; these of its findings do not apply to an
// episode article, which has no frontmatter, lives on another site and has its own length bands.
const NOT_FOR_EPISODES = [/^Title must/, /^Excerpt must/, /^FAQ needs/, /^Body has \d+ words/, /^Missing call to action link/, /^Missing link to another blog/, /^Missing final source line/, /^Title rule/];

/** House rules for an episode article: checkArticle's dash, heading and banned phrase checks plus the episode bands. */
export function episodeChecks({ body, kind = 'full', subject = '' }) {
  const base = checkArticle({ frontmatter: {}, body, existingPosts: [], hubSlugs: [] });
  const onSearch = searchIsTheSubject(subject);
  const problems = base.problems.filter((p) => !NOT_FOR_EPISODES.some((re) => re.test(p)) && !(onSearch && /^Banned phrase: (?:AEO|answer engine|AI is the new SEO)/i.test(p)));
  const prose = visibleText(body), band = KINDS[kind] || KINDS.full, count = wordCount(prose);
  if (count < band.min || count > band.max) problems.push(`Body has ${count} words; a ${band.label} needs ${band.min} to ${band.max}`);
  for (const re of [...(onSearch ? [] : SEARCH_WORDS), ...BANNED]) if (re.test(prose)) problems.push(`Banned phrase: ${prose.match(re)[0]}`);
  if (hasBannedDash(prose)) { if (!problems.includes('Dash in article prose')) problems.push('Dash in article prose'); } // the brand's punctuation settings
  if (/^#\s/m.test(body)) problems.push('H1 heading in the body');
  return { ok: problems.length === 0, problems: [...new Set(problems)], words: count };
}

/** Overlap gate: the same word set measure the Articles Engine uses, against whole bodies. */
export function overlapProblems(body, others, limit = 0.5) {
  const out = [];
  for (const o of others) {
    const score = overlapScore(visibleText(body), visibleText(o.body));
    if (score >= limit) out.push({ against: o.label, score: Math.round(score * 100) / 100 });
  }
  return out;
}

/**
 * The brand's own site article or hub that matches the episode, or null when nothing clearly does.
 * A match means the episode's own text covers the telling words of the article's title (three quarters of
 * them, at least four), or uses a hub's own phrase, so two pieces that merely share "business" and
 * "founder" are never linked. Fewer links, but each one earned.
 */
// words nearly every business article and episode share; they prove nothing about a match
const GENERIC = new Set('business company owner founder entrepreneur make right before after their most every more need know way get thing new best good big why real about than into over much many grow growth work my our we do does can should will not without run actually one two three top'.split(' ').flatMap((w) => [...stems(w)]));
export function pickRelated(episodeText, posts, hubs = [], { coverage = 0.75, topicPath = null } = {}) {
  const blog = site().blogPath.replace(/\/$/, '');
  const have = stems(episodeText), plain = ` ${String(episodeText).toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `;
  const score = (title) => { const t = [...stems(title)].filter((w) => !GENERIC.has(w)); const shared = t.filter((w) => have.has(w)).length; return { shared, cover: t.length ? shared / t.length : 0, size: t.length }; };
  const ranked = [
    // an article: at least four telling words in its title, and the episode covers three quarters of them
    ...posts.map((p) => ({ kind: 'post', title: p.title, excerpt: p.excerpt || '', url: `${blog}/${p.slug}`, ...score(p.title) })).filter((x) => x.size >= 4 && x.shared >= 4 && x.cover >= coverage),
    // a hub: only when the episode uses the hub's own phrase word for word ("consulting for equity")
    ...hubs.filter((h) => topicPath && h.phrase && String(h.phrase).trim().split(/\s+/).length >= 2 && plain.includes(` ${String(h.phrase).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `))
      .map((h) => ({ kind: 'hub', title: h.name, excerpt: h.line || '', url: topicPath.replace('{hub}', h.id), shared: 9, cover: 0.99, size: 9 })),
  ].sort((a, b) => b.cover - a.cover || b.shared - a.shared || (a.kind === 'post' ? -1 : 1));
  return ranked[0] || null;
}

/** Batch order: speaker labelled transcripts, then any transcript, then named guests, then newest first. Reruns and done ones never. */
export function priorityOrder(episodes, { hasLabelled = () => false, hasTranscript = () => false, done = () => false } = {}) {
  const rank = (e) => (hasLabelled(e) ? 0 : 4) + (hasTranscript(e) ? 0 : 2) + ((e.guest_slugs || []).length ? 0 : 1);
  return episodes.filter((e) => !e.rerun_of && !done(e))
    .sort((a, b) => rank(a) - rank(b) || String(b.published_at || '').localeCompare(String(a.published_at || '')));
}

export function parseModelJson(text) {
  const clean = String(text).trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  try { return JSON.parse(clean); } catch {}
  const start = clean.search(/[[{]/), end = Math.max(clean.lastIndexOf('}'), clean.lastIndexOf(']'));
  if (start < 0 || end <= start) throw new Error('Model answer was not JSON');
  return JSON.parse(clean.slice(start, end + 1));
}

export { slugify, wordCount, overlapScore, visibleText };
