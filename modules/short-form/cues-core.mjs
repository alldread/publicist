/**
 * cues-core.mjs — the pure parts of context-cues.mjs (no network, no keys, no files written), so they can be tested.
 */
import fs from 'node:fs';
import path from 'node:path';

/** Outlets a supporting headline may come from when brand.yaml names none (clips.credible_sources). */
export const CREDIBLE_DEFAULT = ['bloomberg.com', 'reuters.com', 'wsj.com', 'ft.com', 'economist.com', 'nytimes.com', 'cnbc.com', 'forbes.com', 'inc.com', 'hbr.org', 'axios.com', 'fortune.com', 'businessinsider.com', 'entrepreneur.com', 'apnews.com', '.gov', '.edu'];

/** The credible outlet list for a client: brand.yaml clips.credible_sources (domains, or ".gov"/".edu" suffixes), else the default. */
export function credibleList(project) {
  const raw = project && project.data && project.data.clips && project.data.clips.credible_sources;
  if (!Array.isArray(raw) || !raw.length) return CREDIBLE_DEFAULT;
  const list = raw.map((d) => String(d).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')).filter(Boolean);
  return list.length ? list : CREDIBLE_DEFAULT;
}

/** True when the url's host is one of the outlets (a leading dot means "any host ending in it"). */
export function isCredible(url, list) {
  try {
    const h = new URL(url).hostname.replace(/^www\./, '');
    return list.some((d) => (d.startsWith('.') ? h.endsWith(d) : h === d || h.endsWith('.' + d)));
  } catch { return false; }
}

/** Old plans and callers said 'bl' for the framed show card; the studio calls it 'card'. */
export function normalizeLook(look) {
  const l = String(look || 'fullframe');
  return l === 'bl' ? 'card' : l;
}

/** Who the clip is about, for the model prompts: "Name (one line)" from brand.yaml, else a neutral phrase. */
export function speakerLine(project) {
  const d = (project && project.data) || {};
  const name = d.name ? String(d.name) : '';
  const what = d.one_line ? String(d.one_line).replace(/\.$/, '') : '';
  if (name && what) return `${name} (${what})`;
  return name || 'the speaker';
}

/** The reference pass prompt (step 1 of context-cues). words: [{word}] */
export function extractPrompt(words, { max = 6, textCards = false, speaker = 'the speaker' } = {}) {
  const numbered = words.map((w, i) => `${i}:${String(w.word).trim()}`).join(' ');
  return `You are marking up a short vertical video of ${speaker} for small PICTURES that appear beside the speaker while they talk. The captions already carry the words, so only things that have a real picture count.
Below is the transcript as "index:word" tokens. Find the references worth a picture. Kinds:
- "web": a specific news story, article, report, deal or announcement the speaker refers to (query = a search query that finds the real page)
- "logo": a named company, brand, product or publication; text = its name; domain = its website domain; wikiFile = the Wikipedia Commons file name of its logo if you know it (e.g. "File:PepsiCo logo.svg"), else ""
- "image": a thing with a well known photo (a product, a book, a landmark, a car, a device); text = what it is; query = a short Wikimedia Commons search that finds a photo of it${textCards ? `
- "number": a figure the speaker states that carries the point; text = the figure as spoken in digits ("$300 million", "12%"); sub = three words or fewer saying what it is
- "quote": words the speaker attributes to someone else; text = the quoted words; sub = who said it
- "name": a named public person; text = the name; sub = who they are in a few words` : ''}
Rules: at most ${max} references, never a throwaway, never a card of words for something that has no picture. A company the speaker names IS a logo reference. wordStart/wordEnd are token indexes.
confidence is 0 to 1: how sure you are the reference is real and worth showing. Reply with JSON only:
[{"kind":"web|logo|image${textCards ? '|number|quote|name' : ''}","wordStart":0,"wordEnd":0,"text":"","sub":"","query":"","domain":"","wikiFile":"","confidence":0.0}]

TRANSCRIPT:
${numbered}`;
}

/** The first JSON array or object in a model's reply. */
export const jsonOf = (text) => { const m = String(text).match(/\[[\s\S]*\]|\{[\s\S]*\}/); return JSON.parse(m ? m[0] : text); };

/** A pack built with a relative --out stored relative paths: find each file next to pack.json instead. */
export function fixPackPath(f, packDir) {
  if (!f) return f;
  if (path.isAbsolute(f) || fs.existsSync(f)) return fs.existsSync(f) ? path.resolve(f) : f;
  const near = path.join(packDir, path.basename(f));
  return fs.existsSync(near) ? near : f;
}

/**
 * Proof pack assets -> cues. Cards of one run show one at a time in one spot; each stays its own reading time
 * (readSeconds of its title plus outlet or channel), and the run starts early enough to end before the clip does.
 */
export function packCuesFrom(pack, duration, readSeconds) {
  const out = [];
  const subOf = (a) => `${a.outlet || a.channel || ''}${a.views ? ' 000 views' : ''}`;
  const assets = (pack.assets || []).slice().sort((x, y) => (x.runIndex || 0) - (y.runIndex || 0));
  const runs = new Map();
  for (const a of assets) { const k = a.run && a.runSize > 1 ? `run:${a.run}` : `one:${a.id}`; if (!runs.has(k)) runs.set(k, []); runs.get(k).push(a); }
  for (const group of runs.values()) {
    const reads = group.map((a) => readSeconds(a.title, subOf(a)));
    const total = reads.reduce((s, r) => s + r, 0);
    const t0 = Math.max(0, Math.min(group[0].at || 0, duration - 0.3 - total));
    const t1 = Math.min(duration - 0.1, t0 + total);
    const runStarts = reads.map((_, i) => +reads.slice(0, i).reduce((s, r) => s + r, 0).toFixed(2));
    group.forEach((a, i) => {
      out.push({ id: a.id, kind: 'proof', proof: a.kind, t0: +t0.toFixed(2), t1: +t1.toFixed(2), anchor: 'top', src: a.src, w: a.w || 940, h: a.h || 260, text: a.title || '', sub: a.outlet || a.channel || '', url: a.url, views: a.views, run: group.length > 1 ? a.run : null, runIndex: i, runSize: group.length, runEach: reads[i], runStarts, readS: reads[i], confidence: 1, render: true, claim: a.claim,
        ...(a.fontPx ? { fontPx: a.fontPx } : {}), ...(a.cropWidth ? { cropWidth: a.cropWidth } : {}), ...(a.hasMasthead ? { hasMasthead: true } : {}), ...(a.textRect ? { textRect: a.textRect } : {}), ...(a.mast ? { mast: a.mast } : {}), ...(Array.isArray(a.variants) ? { variants: a.variants } : {}) });
    });
  }
  return out;
}

/**
 * Map a base pixel track (face, fingertip, board, camera) into the canvas of a look that draws the footage inside an
 * inset: canvas point = I + s * base point. Camera moves map as P'_i = sc*P'_0 + (s*d + I*(1 - sc)).
 */
export function mapTrackToInset(track, inset, s, look) {
  const box = (b) => (b ? [Math.round(inset.x + b[0] * s), Math.round(inset.y + b[1] * s), Math.round(b[2] * s), Math.round(b[3] * s)] : b);
  const pt = (p) => (p ? [Math.round(inset.x + p[0] * s), Math.round(inset.y + p[1] * s)] : p);
  const t2 = { ...track, canvas: `${look}-inset`, w: 1080, h: 1920, frames: track.frames.map((f) => ({ ...f, face: box(f.face), tip: pt(f.tip), board: box(f.board) })), spans: (track.spans || []).map((sp) => ({ ...sp, tip: pt(sp.tip) })) };
  if (track.camera && track.camera.frames) t2.camera = { ...track.camera, frames: track.camera.frames.map(([dx, dy, sc, ok]) => [+(s * dx + inset.x * (1 - sc)).toFixed(2), +(s * dy + inset.y * (1 - sc)).toFixed(2), sc, ok]) };
  return t2;
}
