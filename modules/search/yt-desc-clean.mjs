/**
 * yt-desc-clean.mjs: the pure cleaning rules for a brand's YouTube descriptions. No network and no
 * files written here. Used by yt-desc-answers.mjs and yt-desc-links.mjs.
 *
 * A description is split line by line into:
 *   - the video's OWN text (summary, guests, quotes, real timestamps, co host credits): kept byte for
 *     byte, in its own order
 *   - BOILERPLATE (the repeated footer: an old social block, old bio, like and subscribe lines, dead
 *     offers, podcast app links, long hashtag rows): taken out
 *   - OUR lines (the short answer line, the site link line from yt-desc-links.mjs, the brand's link
 *     lines and social block): lifted out and put back in their fixed places by the caller
 *
 * A line is boilerplate when a rule names it, OR when it is on the frozen list of lines that sat on
 * MIN_VIDEOS or more videos when the list was learned (learnBoilerplate, run by yt-desc-answers.mjs
 * --learn). The list is frozen on purpose: counted live, lines would drop under the bar as videos get
 * cleaned and the last ones would be left. Anything not named by a rule and not on the list is KEPT.
 *
 * Everything that names the brand (its domain, its own profiles, old offers, an old bio line) lives in
 * the brand's template file <brand folder>/search/yt-boilerplate.json (example:
 * modules/search/examples/yt-boilerplate.example.json), compiled by useBrandRules().
 */
import fs from 'node:fs';

export const ANSWER_MARK = 'The short answer: ';
export const MIN_VIDEOS = 15; // a line on this many videos is boilerplate
export const UNCERTAIN_MIN = 5; // a kept line on 5 to 14 videos is reported as "uncertain"
export const HASHTAG_ROW_MIN = 4; // a line of this many hashtags (and nothing else) is a footer row

const NEVER = /(?!)/; // a regex that matches nothing
const rx = (src, flags = 'i') => (src ? new RegExp(src, flags) : NEVER);
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const BASE_FAMILIES = {
  share: 'Like, comment, share and playlist lines',
  subscribe: 'Subscribe lines and channel cross links',
  social: 'Old social block (the brand\'s own profiles)',
  podcastapps: 'Old podcast apps block (short links to listening apps)',
  hashtags: `Hashtag rows (${HASHTAG_ROW_MIN} or more)`,
  repeated: `Other lines repeated on ${MIN_VIDEOS} or more videos`,
  header: 'Section headers left with nothing under them',
  separator: 'Divider lines left around removed sections',
};
// Rules that hold for any channel. A brand's template adds its own after these.
const BASE_TEXT_RULES = [
  ['share', /^if you know anyone who could use this information, share this video/i],
  ['share', /^if you found this video valuable, give it a like\.?$/i],
  ['share', /^if you know someone who needs to see it, share it\.?$/i],
  ['share', /^leave a comment below with your thoughts\.?$/i],
  ['share', /^add it to a playlist if you want to watch it later\.?$/i],
  ['share', /^feel free to share this video ?:?$/i],
  ['podcastapps', /^(spotify|apple podcasts|google podcasts|stitcher|overcast) - https?:\/\/(spoti\.fi|apple\.co|bit\.ly)\/\S+$/i],
  ['subscribe', /^subscribe to (our|my) channel ?:?( https?:\/\/\S+)?$/i],
  ['social', /^connect with (me|us) on social ?:?$/i],
];
const BASE_SOFT_HEADER = '(connect|resources|more resources|links and resources mentioned in this episode|follow me|connect on social)';
const BASE_OWN_HEADER = '(highlights?|time ?stamps?|key timestamps|chapters|key takeaways|in this episode,? you\'?ll learn|in this video,? you\'?ll (learn|understand)|pulled quotes( from (this )?video)?|resources|more resources|connect|links and resources mentioned in this episode|hosts?)';

/**
 * The brand's rules, compiled. cfg:
 *   siteDomain     the brand's site host ("example.com"): the site link line is ours
 *   linkLines      ["Label: https://example.com/go/tools?src=yt&post=yt:{videoId}", ...] the brand's fixed link lines
 *   socialHeader   "Follow Alex"   socialLines ["Instagram: https://www.instagram.com/...", ...]
 *   template       the brand's yt-boilerplate.json: families, text_rules [[family, regex]], url_rules,
 *                  own_profiles, own_promo, own_handles, own_channels, cohost, soft_headers, own_headers,
 *                  plus the learned lists (min, uncertainMin, lines, uncertain)
 */
let R;
export function useBrandRules(cfg = {}) {
  const t = cfg.template || {};
  const domain = escRe(String(cfg.siteDomain || 'example.invalid').replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''));
  const handles = t.own_handles || '';
  const PLATFORM = '(tiktok|instagram|facebook|linkedin|twitter|x\\/twitter|x)';
  const linkPrefixes = (cfg.linkLines || []).map((l) => String(l).split(/https?:\/\//)[0]).filter(Boolean);
  R = {
    cfg: { linkLines: cfg.linkLines || [], socialHeader: cfg.socialHeader || '', socialLines: cfg.socialLines || [] },
    families: { ...BASE_FAMILIES, ...(t.families || {}) },
    SITE_LINE: new RegExp(`^(Read the full breakdown|Go deeper on this topic): https?:\\/\\/(www\\.)?${domain}\\/\\S*\\s*$`),
    TEMPLATE_LINK: linkPrefixes.length ? new RegExp(`^(${linkPrefixes.map((p) => escRe(p.trim())).join('|')}) ?https?:\\/\\/(www\\.)?${domain}\\/\\S+\\s*$`) : NEVER,
    OWN_PROFILE: rx(t.own_profiles),
    OWN_PROMO: rx(t.own_promo),
    COHOST: rx(t.cohost),
    OWN_CHANNEL: rx(t.own_channels),
    HANDLE_FRAGMENT: handles ? new RegExp(`^\\/ ?@?(${handles})$`, 'i') : NEVER,
    SOCIAL_FRAGMENT: handles ? new RegExp(`^${PLATFORM} ?: ?\\/ ?@?(${handles})$`, 'i') : NEVER,
    BARE_PLATFORM: new RegExp(`^${PLATFORM} ?:$`, 'i'),
    OUR_SOCIAL: cfg.socialHeader || t.own_profiles
      ? new RegExp(`^(${cfg.socialHeader ? escRe(cfg.socialHeader) : '(?!)'}|(Instagram|TikTok|LinkedIn|X|Facebook|YouTube|Threads): https:\\/\\/\\S*(${t.own_profiles || '(?!)'})\\S*)\\s*$`, 'i') : NEVER,
    TEXT_RULES: [...BASE_TEXT_RULES, ...(t.text_rules || []).map(([fam, src, flags]) => [fam, rx(src, flags || 'i')])],
    URL_RULES: [...(t.url_rules || []).map(([fam, src, flags]) => [fam, rx(src, flags || 'i')]), ['social', rx(t.own_profiles)]],
    SOFT_HEADER: new RegExp(`^(${BASE_SOFT_HEADER}${t.soft_headers ? `|${t.soft_headers}` : ''}) ?:?$`, 'i'),
    OWN_HEADER: new RegExp(`^(${BASE_OWN_HEADER}${t.own_headers ? `|${t.own_headers}` : ''}) ?:?$`, 'i'),
  };
  return R;
}
useBrandRules();
export const brandRules = () => R;
/** The site link line pattern (yt-desc-links.mjs writes it). */
export const siteLinePattern = () => R.SITE_LINE;
/** The brand's fixed link lines for one video, then its social block. */
export function linkLines(videoId) {
  const lines = R.cfg.linkLines.map((l) => String(l).replaceAll('{videoId}', videoId));
  const social = R.cfg.socialLines.length ? [R.cfg.socialHeader, ...R.cfg.socialLines].filter(Boolean) : [];
  return lines.length && social.length ? [...lines, '', ...social] : [...lines, ...social];
}
export const families = () => R.families;

// ---------- line helpers ----------
const URL_RE = /https?:\/\/[^\s<>"]+/gi;
const EMOJI_RE = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;
const stripEmoji = (s) => s.replace(EMOJI_RE, '');
const plain = (s) => stripEmoji(s).replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

// A URL with the parts that vary for no reason taken off (scheme, www, query, trailing slash, case).
export function canonUrl(u) {
  let s = String(u).trim().replace(/[.,;)\]]+$/, '').replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const q = s.indexOf('?');
  let query = '';
  if (q !== -1) { query = s.slice(q + 1); s = s.slice(0, q); }
  s = s.replace(/#.*$/, '').replace(/\/+$/, '').toLowerCase();
  const v = /(^|&)v=([\w-]{6,})/.exec(query);
  return /^(m\.)?youtube\.com\/watch$/.test(s) && v ? `${s}?v=${v[2]}` : s; // a watch link is only itself with its video id
}
// The form a line is counted in: emojis out, URLs canonical, lower case, one space.
export function normLine(line) {
  return plain(String(line).replace(URL_RE, (u) => ` <${canonUrl(u)}> `)).toLowerCase();
}

const TIMESTAMP_LINE = /^\s*(?:[-*•·>]\s*)?(?:\*\*)?[\[(]?\d{1,2}:[0-5]\d(?::[0-5]\d)?/;
const HASHTAG_ROW = /^\s*#[\p{L}\p{N}_]+(?:[\s,]+#[\p{L}\p{N}_]+)*\s*$/u;
const hashtagCount = (l) => (HASHTAG_ROW.test(l) ? l.match(/#/g).length : 0);
const SEPARATOR = /^[\s\-_=*━─~•.]{4,}$/;
const urlsOf = (l) => l.match(URL_RE) || [];
const isUrlOnly = (l) => /^\s*https?:\/\/\S+\s*$/.test(l);
// "Label: <url>" or "Label 👉 <url>": a short line that ends in its link.
function isLinkLine(l) {
  const u = urlsOf(l);
  if (!u.length) return false;
  const p = plain(l);
  return /https?:\/\/\S+$/i.test(p) && plain(l.replace(URL_RE, '')).length <= 170;
}
// A label with its link on the NEXT line: no link of its own, ends in an arrow, colon or dash.
const isOpenLabel = (l) => !urlsOf(l).length && /(👉|:|-|–|—)\s*$/u.test(l.replace(/[\u{FE0F}\s]+$/u, ''));

const FULL_EPISODE = /\bfull (episode|video|interview)\b/i;
const DISCLOSURE = /^(sponsored by|this (video|episode) is (sponsored|brought to you)|brought to you by|disclaimer|disclosure)\b|\b(not (financial|legal|investment|tax) advice|affiliate links?|paid promotion|paid partnership)\b|#(ad|sponsored)\b/i;

// ---------- the frozen list ----------
// descs: [{ desc }] or plain strings. Returns { lines: { norm: count }, uncertain: { norm: count } }:
// `lines` are on min or more videos (boilerplate by frequency), `uncertain` on uncertainMin to min-1.
// Lines the cleaner protects (timestamps, our lines, the video's own section names) are left out of both.
export function learnBoilerplate(descs, { min = MIN_VIDEOS, uncertainMin = UNCERTAIN_MIN } = {}) {
  const counts = new Map();
  for (const d of descs) {
    const seen = new Set();
    for (const raw of String(d?.desc ?? d ?? '').replace(/\r\n/g, '\n').split('\n')) {
      if (!raw.trim() || isProtected(raw, {}) || raw.startsWith(ANSWER_MARK) || R.TEMPLATE_LINK.test(raw) || R.OUR_SOCIAL.test(raw) || SEPARATOR.test(raw) || HASHTAG_ROW.test(raw)) continue;
      const n = normLine(raw);
      if (!n || seen.has(n)) continue;
      seen.add(n);
      counts.set(n, (counts.get(n) || 0) + 1);
    }
  }
  const lines = {}, uncertain = {};
  for (const [n, c] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
    if (c >= min) lines[n] = c;
    else if (c >= uncertainMin) uncertain[n] = c;
  }
  return { min, uncertainMin, lines, uncertain };
}
/** Read a brand's template file (rules plus the learned lists). */
export function loadBoilerplate(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Lines that are always the video's own, whatever the rules or the counts say.
function isProtected(line, { keepHashtags = false } = {}) {
  if (R.SITE_LINE.test(line)) return true; // handled as ours before this is asked, kept here for the learner
  if (TIMESTAMP_LINE.test(line)) return true;
  const p = plain(line);
  if (R.OWN_HEADER.test(p)) return true;
  if (FULL_EPISODE.test(p)) return true;
  if (keepHashtags && hashtagCount(line) > 0) return true;
  return false;
}

function familyOf(line, boiler) {
  const p = plain(line);
  for (const [fam, re] of R.TEXT_RULES) if (re.test(p)) return fam;
  if (isLinkLine(line)) {
    const urls = urlsOf(line).join(' ');
    for (const [fam, re] of R.URL_RULES) if (re.test(urls)) return fam;
    if (R.OWN_CHANNEL.test(urls) && (isUrlOnly(line) || /sub_confirmation/i.test(urls))) return 'subscribe';
  }
  if (boiler?.lines && Object.hasOwn(boiler.lines, normLine(line))) return 'repeated';
  return null;
}

/**
 * Splits one description. Returns:
 *   own         the video's own text, every kept line byte for byte and in order (may be '')
 *   answerLine  the "The short answer: ..." line when the description already has one, else null
 *   siteLine    the yt-desc-links line when present, else null
 *   removed     [{ line, family }] every boilerplate line taken out
 *   families    the family keys seen in `removed`
 *   uncertain   [{ line, norm, count, why }] kept lines the owner should look at
 *   disclosures kept sponsor or legal lines
 *   hashtagRowsRemoved  how many hashtag rows went
 */
export function cleanDescription(desc, { boiler = null, keepHashtags = false } = {}) {
  const lines = String(desc || '').replace(/\r\n/g, '\n').split('\n');
  const n = lines.length;
  // kind: own | blank | boiler | ours
  const rows = lines.map((text) => ({ text, kind: text.trim() ? 'own' : 'blank', family: null }));
  let answerLine = null, siteLine = null;
  const nextText = (i) => { for (let j = i + 1; j < n; j++) if (rows[j].kind !== 'blank') return j; return -1; };
  const prevText = (i) => { for (let j = i - 1; j >= 0; j--) if (rows[j].kind !== 'blank') return j; return -1; };
  const cut = (i, family) => { rows[i].kind = 'boiler'; rows[i].family = family; };

  // 1. our own lines come out first; the caller puts them back in their places
  rows.forEach((r, i) => {
    if (r.kind !== 'own') return;
    if (r.text.startsWith(ANSWER_MARK)) { if (answerLine == null) answerLine = r.text.replace(/\s+$/, ''); r.kind = 'ours'; } else if (R.SITE_LINE.test(r.text)) { if (siteLine == null) siteLine = r.text.replace(/\s+$/, ''); r.kind = 'ours'; } else if (R.TEMPLATE_LINK.test(r.text) || R.OUR_SOCIAL.test(r.text)) r.kind = 'ours';
    void i;
  });

  // 2. line rules and the frozen list
  rows.forEach((r, i) => {
    if (r.kind !== 'own' || isProtected(r.text, { keepHashtags })) return;
    if (hashtagCount(r.text) >= HASHTAG_ROW_MIN) { cut(i, 'hashtags'); return; }
    if (hashtagCount(r.text) > 0) return; // a short row of 1 to 3 hashtags is the video's own
    const fam = familyOf(r.text, boiler);
    if (fam) cut(i, fam);
  });

  // 3. a bare "Instagram:" label goes when the line under it is one of the brand's own profiles
  rows.forEach((r, i) => {
    if (r.kind !== 'own' || !R.BARE_PLATFORM.test(plain(r.text))) return;
    const j = nextText(i);
    if (j !== -1 && rows[j].kind === 'boiler' && rows[j].family === 'social') cut(i, 'social');
  });

  // 4. a removed label with its link on the next line takes that link with it
  rows.forEach((r, i) => {
    if (r.kind !== 'boiler' || !isOpenLabel(r.text)) return;
    const j = nextText(i);
    if (j === -1) return;
    const t = rows[j];
    if (t.kind === 'own' && !R.SITE_LINE.test(t.text) && (isUrlOnly(t.text) || R.HANDLE_FRAGMENT.test(plain(t.text)))) cut(j, r.family === 'learnmore' ? 'social' : r.family);
    else if (t.kind === 'boiler' && t.family === 'repeated' && isUrlOnly(t.text) && r.family !== 'learnmore') t.family = r.family; // the same wrong link pasted under the label on many videos
    if (r.family === 'learnmore') r.family = rows[j].kind === 'boiler' && rows[j].family !== 'learnmore' ? rows[j].family : 'social';
  });
  rows.forEach((r) => { if (r.family === 'learnmore') r.family = 'social'; });

  // 5. a removed bare link takes the short label that introduced it ("Discover the strategy ...:" + link)
  rows.forEach((r, i) => {
    if (r.kind !== 'boiler' || !isUrlOnly(r.text)) return;
    const j = prevText(i);
    if (j === -1) return;
    const t = rows[j];
    if (t.kind === 'own' && isOpenLabel(t.text) && plain(t.text).length <= 220 && !isProtected(t.text, { keepHashtags }) && !R.SOFT_HEADER.test(plain(t.text))) cut(j, r.family);
  });

  // 6. headers with nothing left under them
  const resourceLike = (t) => /^\s*[•\-*·]/.test(t) || urlsOf(t).length > 0;
  for (let pass = 0; pass < 2; pass++) {
    rows.forEach((r, i) => {
      if (r.kind !== 'own' || !R.SOFT_HEADER.test(plain(r.text))) return;
      let gone = 0, next = -1;
      for (let j = i + 1; j < n; j++) {
        if (rows[j].kind === 'boiler') gone++;
        else if (rows[j].kind === 'own') { next = j; break; }
      }
      if (!gone) return;
      const t = next === -1 ? null : rows[next].text;
      // what is left under it still reads as its content only when it is a bullet or a link, not another section
      if (t == null || R.SOFT_HEADER.test(plain(t)) || R.OWN_HEADER.test(plain(t)) || SEPARATOR.test(t) || hashtagCount(t) > 0 || TIMESTAMP_LINE.test(t) || !resourceLike(t)) cut(i, 'header');
    });
  }

  // 7. divider lines stranded by a removal: at an edge of what is left, or doubled up
  const touched = (i) => { // is a removed line next to this one, looking through blank lines and our own lines
    for (let j = i - 1; j >= 0 && rows[j].kind !== 'own'; j--) if (rows[j].kind === 'boiler') return true;
    for (let j = i + 1; j < n && rows[j].kind !== 'own'; j++) if (rows[j].kind === 'boiler') return true;
    return false;
  };
  for (let again = true; again;) {
    again = false;
    rows.forEach((r, i) => {
      if (r.kind !== 'own' || !SEPARATOR.test(r.text) || !touched(i)) return;
      let p = -1, q = -1;
      for (let j = i - 1; j >= 0; j--) if (rows[j].kind === 'own') { p = j; break; }
      for (let j = i + 1; j < n; j++) if (rows[j].kind === 'own') { q = j; break; }
      if (p === -1 || q === -1 || SEPARATOR.test(rows[p].text) || (SEPARATOR.test(rows[q].text) && !touched(q))) { cut(i, 'separator'); again = true; }
    });
  }

  // 8. put the kept lines back together. Blank lines are only squeezed where something was taken out.
  const out = [];
  let gap = 0, gapTouched = false;
  for (const r of rows) {
    if (r.kind === 'own') {
      if (out.length) for (let k = 0; k < (gapTouched ? Math.min(gap, 1) : gap); k++) out.push('');
      out.push(r.text);
      gap = 0; gapTouched = false;
    } else if (r.kind === 'blank') gap++;
    else gapTouched = true; // boiler or ours
  }
  const own = out.join('\n').replace(/\s+$/, '');

  const removed = rows.filter((r) => r.kind === 'boiler').map((r) => ({ line: r.text, family: r.family }));
  const uncertain = [], disclosures = [];
  for (const r of rows) {
    if (r.kind !== 'own') continue;
    const p = plain(r.text);
    if (DISCLOSURE.test(p) && !TIMESTAMP_LINE.test(r.text) && p.length <= 300) disclosures.push(r.text);
    if (isProtected(r.text, { keepHashtags: true }) || R.COHOST.test(p)) continue;
    const norm = normLine(r.text);
    const count = boiler?.uncertain?.[norm];
    const promo = isLinkLine(r.text) && R.OWN_PROMO.test(urlsOf(r.text).join(' '));
    if (promo) uncertain.push({ line: r.text, norm, count: count || 0, why: 'a link to one of the brand\'s own offers or shows that still opens; kept' });
    else if (count) uncertain.push({ line: r.text, norm, count, why: `repeats on ${count} videos, under the ${boiler.min ?? MIN_VIDEOS} needed to count as boilerplate; kept` });
  }
  return { own, answerLine, siteLine, removed, families: [...new Set(removed.map((r) => r.family))], uncertain, disclosures, hashtagRowsRemoved: removed.filter((r) => r.family === 'hashtags').length };
}

// Totals over many videos, for the dry run report. videos: [{ id, desc }]; build(desc, id) returns the new description.
export function cleanReport(videos, { boiler, keepHashtags = false, build } = {}) {
  const fam = {}, unc = new Map(), disc = [];
  const saved = [];
  let changed = 0, cleaned = 0, emptyOwn = 0, hashtagVideos = 0;
  for (const v of videos) {
    const c = cleanDescription(v.desc, { boiler, keepHashtags });
    const next = build ? build(v.desc, v.id) : c.own;
    if (next !== v.desc) changed++;
    if (c.removed.length) { cleaned++; saved.push(c.removed.reduce((s, r) => s + r.line.length + 1, 0)); }
    if (!c.own.trim()) emptyOwn++;
    if (c.hashtagRowsRemoved) hashtagVideos++;
    for (const f of c.families) {
      const e = (fam[f] ||= { family: f, label: R.families[f] || f, videos: 0, lines: 0, example: null });
      e.videos++;
    }
    for (const r of c.removed) { fam[r.family].lines++; fam[r.family].example ||= r.line.trim(); }
    for (const key of new Set(c.uncertain.map((u) => u.norm))) {
      const u = c.uncertain.find((x) => x.norm === key);
      const e = unc.get(key) || { line: u.line.trim(), why: u.why, videos: 0 };
      e.videos++;
      unc.set(key, e);
    }
    for (const d of c.disclosures) disc.push({ id: v.id, line: d.trim() });
  }
  saved.sort((a, b) => a - b);
  const median = saved.length ? (saved.length % 2 ? saved[(saved.length - 1) / 2] : Math.round((saved[saved.length / 2 - 1] + saved[saved.length / 2]) / 2)) : 0;
  return {
    videos: videos.length, changed, cleaned, emptyOwn, hashtagVideos, medianCharsRemoved: median,
    families: Object.values(fam).sort((a, b) => b.videos - a.videos),
    uncertain: [...unc.values()].sort((a, b) => b.videos - a.videos),
    uncertainVideos: videos.filter((v) => cleanDescription(v.desc, { boiler, keepHashtags }).uncertain.length).length,
    disclosures: disc,
  };
}
