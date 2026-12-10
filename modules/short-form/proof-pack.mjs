#!/usr/bin/env node
/**
 * proof-pack.mjs — gather REAL proof for a clip from its brief, before anything is rendered (understand what the clip
 * claims before the step that makes the images).
 *
 * The brief (<slug>.brief.json, written by Claude from the transcript, or drafted by Gemini with --draft) says what the
 * clip claims and which visuals would back each claim. This script fetches them with real tools, never drawn stand ins:
 *   headline  Google search (Gemini grounding, credible outlets only, paid contributor sections excluded) -> a REAL Chrome
 *             (page-shot.mjs --real --crop article) at phone width (430, the primary) and landscape (1280): the site's own
 *             masthead row down to the headline, ads and dek taken out; falls back to --crop headline when a site will not
 *             give a clean shot. Checked against the claim before it counts. asset.variants lists every shape.
 *   youtube   yt-dlp search -> the top videos by views from a brand on the list or a 1M+ subscriber creator -> our own card
 *             (real thumbnail, title, channel, views): tall (primary, thumbnail on top) and wide (940x260)
 *   github    the repo header in a real Chrome          homepage  the site's hero in a real Chrome
 *   logo      Wikipedia's logo file (logo-fetch.mjs), else the site's own logo image, transparent, no pill
 *   cutout    a product photo cut out (the cutout module's cutout-still.mjs, when that module is installed)
 * Out: <out>/pack.json (every asset with its source url, size, run and time) and pack-sheet.png (the contact sheet to review).
 *
 * Outlets, paid sections to skip and YouTube brands come from brand.yaml (clips.credible_sources, clips.exclude_sources,
 * clips.youtube_brands), else built in defaults. Reads public pages and search results only: never signs in or posts.
 *
 * Usage: node proof-pack.mjs <slug>.brief.json --out <dir> [--client <slug>] [--draft --words <words.json>] [--model gemini-3.8-flash]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PLUGIN_ROOT, cacheDir, tool, requireKey, getKey, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';
import { speakerLine } from './cues-core.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const FFPROBE = tool('ffprobe');
const argv = process.argv.slice(2);
const USAGE = 'usage: proof-pack.mjs <slug>.brief.json --out <dir> [--client <slug>] [--draft --words <words.json>] [--model gemini-3.8-flash]';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const CLIENT = clientSlug(argv);
const project = CLIENT ? await loadProject(CLIENT) : null;
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : (argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const has = (n) => argv.some((x) => x === `--${n}` || x.startsWith(`--${n}=`));
const log = (m) => process.stderr.write(`[pack] ${m}\n`);
const briefFile = argv.find((a) => !a.startsWith('--') && a.endsWith('.json') && fs.existsSync(a));
const outDir = flag('out') ? path.resolve(String(flag('out'))) : flag('out');   // absolute, so every src in pack.json works from any folder
if (!briefFile || !outDir) { console.error(USAGE); process.exit(1); }
fs.mkdirSync(String(outDir), { recursive: true });
const KEY = requireKey('GEMINI_API_KEY');
const MODEL = String(flag('model', getKey('REEL_GEMINI_MODEL', 'gemini-3.8-flash')));
const MODELS = [...new Set([MODEL, 'gemini-3.6-flash', 'gemini-2.5-flash'])];
const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'], ...opts });

async function gemini(body, attempt = 1, mi = 0) {
  const model = MODELS[mi];
  let res;
  try { res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) }); }
  catch (e) { if (attempt <= 2) return gemini(body, attempt + 1, mi); if (mi + 1 < MODELS.length) return gemini(body, 1, mi + 1); throw e; }
  if ((res.status === 429 || res.status >= 500) && attempt <= 2) { await new Promise((r) => setTimeout(r, 4000 * attempt)); return gemini(body, attempt + 1, mi); }
  if (res.status >= 500 && mi + 1 < MODELS.length) return gemini(body, 1, mi + 1);
  if (!res.ok) throw new Error(`gemini ${model} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').replace(/[​-‏⁠﻿­]/g, '');
  // the grounded sources are REAL urls (behind a redirect); the text's urls are often made up
  const chunks = (data.candidates?.[0]?.groundingMetadata?.groundingChunks || []).map((c) => c.web).filter(Boolean);
  return { text, chunks };
}
const jsonOf = (t) => { const m = t.match(/\[[\s\S]*\]|\{[\s\S]*\}/); return JSON.parse(m ? m[0] : t); };

// ---- the credible outlets (brand.yaml clips.credible_sources when the client lists them) ----
const CREDIBLE_DEFAULT = ['bloomberg.com', 'reuters.com', 'wsj.com', 'ft.com', 'economist.com', 'nytimes.com', 'cnbc.com', 'forbes.com', 'inc.com', 'hbr.org', 'axios.com', 'fortune.com', 'businessinsider.com', 'entrepreneur.com', 'apnews.com', '.gov', '.edu'];
// paid contributor sections never count as the outlet's own reporting; brand.yaml clips.exclude_sources adds to this list
const EXCLUDE_DEFAULT = ['forbes.com/councils/', '/sponsored/', '/partner-content/', '/brandvoice/', '/paid-post'];
// the YouTube channels that lift the speaker: big brands, or creators with 1M+ subscribers (never a small unknown channel);
// brand.yaml clips.youtube_brands replaces this list
const YT_BRANDS_DEFAULT = ['Forbes', 'CNBC', 'CNBC Make It', 'Bloomberg', 'Bloomberg Television', 'Bloomberg Originals', 'The Wall Street Journal', 'WSJ', 'Harvard Business Review', 'Inc.', 'Entrepreneur', 'Fortune', 'Business Insider', 'Yahoo Finance', 'Financial Times', 'The Economist', 'TED', 'Y Combinator', 'a16z'];
const YT_MIN_SUBS = 1e6;
const brandList = (key) => { const v = projectGet(project, key, null); return Array.isArray(v) && v.length ? v.map((x) => String(x).trim()).filter(Boolean) : null; };
function sectionList(label) { return label === 'Exclude' ? brandList('clips.exclude_sources') : label === 'YouTube brands' ? brandList('clips.youtube_brands') : null; }
function credibleList() {
  const list = brandList('clips.credible_sources');
  return list ? list.map((d) => d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')) : CREDIBLE_DEFAULT;
}
const EXCLUDE = [...new Set([...EXCLUDE_DEFAULT, ...(sectionList('Exclude') || [])].map((x) => x.toLowerCase()))];
const YT_BRANDS = sectionList('YouTube brands') || YT_BRANDS_DEFAULT;
const isExcluded = (u) => { const low = String(u || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, ''); return EXCLUDE.some((x) => low.includes(x)); };
const CREDIBLE = credibleList();
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const isCredible = (u) => { const h = hostOf(u); return !!h && !isExcluded(u) && CREDIBLE.some((d) => d.startsWith('.') ? h.endsWith(d) : h === d || h.endsWith('.' + d)); };
async function resolveRedirect(u) {
  try { const r = await fetch(u, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15000) }); return r.url || u; } catch { try { const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(15000) }); return r.url || u; } catch { return u; } }
}

// ---- the brief ----
let brief = JSON.parse(fs.readFileSync(briefFile, 'utf8'));
if (has('draft')) {
  // unattended runs: Gemini drafts the brief from the words; the QC line says it is a draft
  const words = JSON.parse(fs.readFileSync(String(flag('words')), 'utf8'));
  const { text } = await gemini({ contents: [{ parts: [{ text: `${speakerLine(project)} says this in a short vertical clip. Write a visual brief as JSON only:
{"point":"one sentence","claims":[{"id":"slug","at":<seconds of the clip where the claim starts>,"text":"the claim","visuals":[{"kind":"headline|youtube|github|homepage|logo|cutout","run":"<name when 2-3 visuals form one run>","queries":["search queries for headline"],"query":"for youtube/github/homepage/logo/cutout","count":1-3,"note":"why"}]}]}
Rules: the first visual lands within the first 2 seconds; a "popular topic" run (3 headlines or 2-3 YouTube results with views) supports the main point early; later claims get one visual each at their start; only things with a real picture. Words with times: ${words.map((w) => `${w.start.toFixed(1)}:${w.word.trim()}`).join(' ')}` }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.3 } });
  brief = { ...jsonOf(text), draft: true, slug: brief.slug || path.basename(briefFile).replace(/\.brief\.json$/, '') };
  fs.writeFileSync(briefFile.replace(/\.brief\.json$/, '') + '.brief.draft.json', JSON.stringify(brief, null, 1));
  log('brief drafted by Gemini (review it)');
}
const slug = brief.slug || path.basename(briefFile).replace(/\.brief\.json$/, '');
// runEach: a run's cards replace each other in place this many seconds apart (about half a second sitting still);
// runHold: the last of a run sits this long; hold: a lone card sits this long 
const rules = { firstVisualBy: 4.0, runEach: 1.6, runHold: 1.6, hold: 3.0, ...(brief.rules || {}) };   // runEach = runHold: every card of a run gets the same time 
const assets = [];
let n = 0;

// ---- helpers per kind ----
const stem = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(ing|es|s|'s)$/, '');
// the stop list is stemmed like the words it is checked against (2026-10-24: "business" stems to "busines", so it was
// never stopped and a Forbes loans roundup got through on it)
const STOP = new Set(['with', 'that', 'this', 'from', 'your', 'about', 'what', 'into', 'small', 'business', 'really', 'their', 'there', 'they', 'have', 'been', 'will', 'would', 'could', 'should', 'when', 'where', 'which', 'while', 'more', 'most', 'make', 'made', 'does', 'than', 'then', 'them', 'also', 'just', 'like', 'much', 'many', 'some', 'such', 'very', 'year', 'month', 'every', 'share', 'deals', 'company', 'companies'].map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(ing|es|s|'s)$/, '')));
// how many topic words of the claim (and its queries) the headline carries
function topicHits(headline, claim, query) {
  const want = new Set([...(claim || '').split(/\W+/), ...(query || '').split(/\W+/)].map(stem).filter((t) => t.length >= 4 && !STOP.has(t)));
  const got = new Set((headline || '').split(/\W+/).map(stem).filter(Boolean));
  let hits = 0; for (const w of want) if (got.has(w)) hits++;
  return hits;
}
const relevant = (headline, claim, query) => topicHits(headline, claim, query) >= 3;
async function judge(headline, claim, note) {
  // the model's read, used only when the word overlap is unsure: yes when a viewer would take the headline as support
  // for the claim (the same mechanism or a direct example counts; the same industry alone does not). The brief's note
  // says what the visual is for (without it a headline about the exact mechanism the speaker names can be refused
  // because it shares few words with the claim)
  try { const { text } = await gemini({ contents: [{ parts: [{ text: `A short video makes this claim and shows a real article headline beside the speaker as support.\nClaim: ${claim}\n${note ? `What the headline is meant to show: ${note}\n` : ''}Headline: ${headline}\nWould a viewer reading that headline take it as support for the claim (the same mechanism or a direct example counts; merely the same industry or a general roundup does not)? Answer yes or no only.` }] }], generationConfig: { temperature: 0 } }); return /^\s*yes/i.test(text); } catch { return false; }
}

// a YouTube result must be about the SAME subject as the claim, not just share its words (a video about watering a
// golf course is the wrong subject for a claim about watering a home lawn: right words, wrong audience)
async function judgeVideo(title, claim, query) {
  try { const { text } = await gemini({ contents: [{ parts: [{ text: `A short video shows a YouTube result beside the speaker to prove the topic is popular.\nThe speaker's point: ${claim}\nThe search: ${query}\nYouTube title: ${title}\nIs this video about the same subject and the same kind of thing as the point (sharing words is not enough; a different audience, subject or kind of thing is a no)? Answer yes or no only.` }] }], generationConfig: { temperature: 0 } }); return /^\s*yes/i.test(text); } catch { return false; }
}

// a real web search (DuckDuckGo's plain html results): real links, no made up urls. It answers 403 once it has seen
// enough of this machine (2026-10-24); after the first refusal it is left alone for the rest of the run.
let ddgDead = false;
async function ddg(q) {
  if (ddgDead) return [];
  try {
    const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 403 || res.status === 429) { ddgDead = true; log(`duckduckgo's plain endpoint refused (${res.status}); the real Chrome carries the search`); return []; }
    const html = await res.text();
    const out = [];
    for (const m of html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      let href = m[1]; const t = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').trim();
      const u = href.match(/uddg=([^&]+)/); if (u) href = decodeURIComponent(u[1]);
      if (/^https?:/.test(href)) out.push({ url: href, title: t });
    }
    return out;
  } catch (e) { log(`search failed (${e.message.slice(0, 60)})`); return []; }
}
// Bing's plain html results: the second engine (DuckDuckGo alone found only 4 credible links on 2026-10-23)
async function bing(q) {
  try {
    const res = await fetch(`https://www.bing.com/search?q=${encodeURIComponent(q)}&count=12&setlang=en`, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(20000) });
    const html = await res.text();
    const out = [];
    for (const m of html.matchAll(/<li class="b_algo"[\s\S]*?<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
      let href = m[1].replace(/&amp;/g, '&'); const t = m[2].replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
      // Bing wraps every link in a redirect (bing.com/ck/a?...&u=a1<base64 of the url>); unwrap it
      const u = href.match(/[?&]u=a1([A-Za-z0-9_-]+)/);
      if (u) { try { href = Buffer.from(u[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch { continue; } }
      if (/^https?:/.test(href) && !/bing\.com\//.test(href)) out.push({ url: href, title: t });
    }
    return out;
  } catch (e) { log(`bing failed (${e.message.slice(0, 60)})`); return []; }
}
// the searches a person would run, in a REAL Chrome (web-search.mjs): one browser for a whole batch of queries
async function realSearch(qs) {
  if (!qs.length) return {};
  const r = spawnSync(process.execPath, [path.join(SELF, '..', 'research', 'web-search.mjs'), '--queries', JSON.stringify(qs), '--max', '8'], { encoding: 'utf8', timeout: 60000 + 20000 * qs.length, maxBuffer: 1 << 24 });
  if (r.status !== 0) { log(`real search failed (${(r.stderr || '').trim().split('\n').pop()?.slice(0, 90)})`); return {}; }
  try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return {}; }
}
const OUTLET_ORDER = ['forbes.com', 'inc.com', 'entrepreneur.com', 'cnbc.com', 'businessinsider.com', 'fortune.com', 'bloomberg.com', 'reuters.com', 'wsj.com', 'nytimes.com', 'hbr.org', 'axios.com', 'economist.com', 'ft.com', 'bizbuysell.com', 'sba.gov'];
const WANT_CANDS = 18;
// the publication's logo for the card's band : the page's own masthead when page-shot captured it, else
// the Wikipedia logo file; a card with neither falls back to the outlet's name in small caps
const OUTLET_LOGOS = { 'forbes.com': 'File:Forbes logo.svg', 'inc.com': 'File:Inc. (business magazine) logo.svg', 'entrepreneur.com': 'File:Entrepreneur (magazine) logo 2012.svg', 'cnbc.com': 'File:CNBC logo.svg', 'businessinsider.com': 'File:Business Insider Logo.svg', 'fortune.com': 'File:Fortune magazine logo 2016.svg', 'bloomberg.com': 'File:Bloomberg logo.svg', 'reuters.com': 'File:Reuters logo 2024.svg', 'wsj.com': 'File:WSJ Logo.svg', 'nytimes.com': 'File:NewYorkTimes.svg', 'hbr.org': 'File:Harvard Business Review logo 2024.png', 'axios.com': 'File:Axios logo (2020).svg', 'economist.com': 'File:The Economist Logo.svg', 'ft.com': 'File:Financial Times masthead.svg' };   // the infobox file names, checked 2026-10-24
async function mastFor(meta, host, png) {
  if (meta.mast && fs.existsSync(meta.mast)) return meta.mast;
  const base = host.replace(/^.*?([a-z0-9-]+\.[a-z]+)$/, '$1');
  const wiki = OUTLET_LOGOS[base];
  if (!wiki) return null;
  const out = png.replace(/\.png$/i, '') + '-mast.png';
  const r = spawnSync(process.execPath, [path.join(SELF, 'logo-fetch.mjs'), wiki, `--out=${out}`, '--size=600'], { encoding: 'utf8', timeout: 60000 });
  if (r.status === 0 && fs.existsSync(out)) return out;
  log(`  ${host}: no logo (${(r.stderr || '').trim().split('\n').pop()?.slice(0, 60)})`);
  return null;
}

// --crop article in the real Chrome at a given width; the sidecar meta, or null when the site gives no clean shot
const PHONE_SHOWN_W = 400, LAND_SHOWN_W = 520;
// the type size on the 1080 canvas a headline needs (2026-11-06: the approved Inc. phone shot reads at 28 px, Entrepreneur
// at 33; the old 34 px rule was for a 940 px wide strip)
const ARTICLE_MIN_PX = 26;
const canvasPxOf = (meta, shownW) => (meta.fontPx && meta.cropWidth ? meta.fontPx * shownW / meta.cropWidth : 0);
function articleShot(url, png, width) {
  const res = spawnSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), url, '--out', png, '--real', '--crop', 'article', '--width', String(width), '--wait', '3000'], { encoding: 'utf8', timeout: 120000 });
  if (res.status !== 0 || !fs.existsSync(png)) { log(`  ${hostOf(url)}: no article shot at ${width} (${(res.stderr || '').trim().split('\n').pop()?.slice(0, 80)})`); dropShot(png); return null; }
  try { const meta = JSON.parse(res.stdout.trim().split('\n').pop()).meta; return meta.textRect && meta.cropWidth ? meta : null; } catch { return null; }
}
function dropShot(png) { for (const f of [png, png.replace(/\.png$/, '.json'), png.replace(/\.png$/, '-mast.png')]) fs.rmSync(f, { force: true }); }

async function headlineAssets(v, claim) {
  const got = []; const seen = new Set();
  const queries = v.queries || [v.query];
  const allQ = queries.join(' ');
  // candidates: the cheap DuckDuckGo endpoint while it answers, then the real Chrome search (plain and per outlet,
  // every credible outlet in order), then Gemini's grounded sources
  const cands = [];
  const add = (hits, max = 99) => { let k = 0; for (const h of hits || []) { if (k >= max) break; if (isCredible(h.url) && !cands.some((c) => c.url === h.url)) { cands.push(h); k++; } } };
  const outlets = OUTLET_ORDER.filter((d) => CREDIBLE.includes(d));
  for (const q of queries) {
    add(await ddg(q));
    for (const d of outlets) { add(await ddg(`${q} site:${d}`), 2); if (ddgDead || cands.length >= WANT_CANDS) break; }
    if (cands.length >= WANT_CANDS) break;
  }
  if (cands.length < WANT_CANDS) {
    // the real browser: a batch per query (the plain search plus the first eight outlets), until there are enough
    for (const q of queries) {
      const batch = [q, ...outlets.slice(0, 8).map((d) => `${q} site:${d}`)];
      const res = await realSearch(batch);
      add(res[q]); for (const b of batch.slice(1)) add(res[b], 2);
      if (cands.length >= WANT_CANDS) break;
    }
  }
  log(`  ${cands.length} real candidate link(s) from search`);
  for (const q of queries) {
    if (cands.length >= WANT_CANDS || got.length >= (v.count || 1)) break;
    let r;
    try { r = await gemini({ contents: [{ parts: [{ text: `Find real, recent articles whose HEADLINE supports: "${claim.text}". Search: ${q}. Only these outlets: ${CREDIBLE.join(', ')}. List up to 4 as JSON only: [{"url":"","title":"","outlet":""}]` }] }], tools: [{ google_search: {} }] }); }
    catch (e) { log(`gemini search failed (${e.message.slice(0, 80)})`); continue; }
    for (const c of r.chunks.slice(0, 8)) { const real = await resolveRedirect(c.uri); if (isCredible(real)) add([{ url: real, title: c.title || '' }]); }
  }
  // the ones whose title already matches the claim go first (every query counts)
  cands.sort((a, b) => topicHits(b.title, claim.text, allQ) - topicHits(a.title, claim.text, allQ));
  const hosts = new Set();   // one KEPT card per outlet (a dropped one must not use up the outlet, 2026-10-24)
  for (const cand of cands) {
    if (got.length >= (v.count || 1)) break;
    const host = hostOf(cand.url); if (seen.has(cand.url) || hosts.has(host)) continue;
    seen.add(cand.url);
    n++; const id = `p${n}-headline`; const png = path.join(String(outDir), `${id}.png`);
    // the article as its own site shows it on a phone ("a screenshot that looks like their website",
    // "mobile shaped screenshots are the best", "stops after the headline"): masthead row to headline, ads and dek out
    const phone = articleShot(cand.url, png, 430);
    if (phone) {
      const title = phone.headline || phone.title || cand.title;
      const hits = topicHits(title, claim.text, allQ);
      const ok = hits >= 3 || (hits === 2 && await judge(title, claim.text, v.note));
      if (!ok) { log(`  ${host}: "${title.slice(0, 70)}" does not back the claim (${hits} topic word${hits === 1 ? '' : 's'}), dropped`); dropShot(png); n--; continue; }
      // readable on the clip: the phone shape sits about 400 px wide on the 1080 canvas, the landscape one up to 520 px
      const px = canvasPxOf(phone, PHONE_SHOWN_W);
      if (px >= ARTICLE_MIN_PX) {
        const variants = [{ shape: 'phone', src: png, w: phone.cropWidth, h: phone.cropHeight, textRect: phone.textRect, fontPx: phone.fontPx }];
        const landPng = path.join(String(outDir), `${id}-land.png`);
        const land = articleShot(phone.url || cand.url, landPng, 1280);
        if (land && canvasPxOf(land, LAND_SHOWN_W) >= ARTICLE_MIN_PX) variants.push({ shape: 'landscape', src: landPng, w: land.cropWidth, h: land.cropHeight, textRect: land.textRect, fontPx: land.fontPx });
        else if (land) { log(`  ${host}: landscape shape reads at ${Math.round(canvasPxOf(land, LAND_SHOWN_W))} px on the clip, left out`); dropShot(landPng); }
        hosts.add(host);
        const mast = await mastFor(phone, host, png);
        // hasMasthead: true, the real masthead is in the picture, so the renderer adds no outlet band of its own
        got.push({ id, kind: 'headline', src: png, url: phone.url || cand.url, title, outlet: phone.site || cand.outlet || host, w: phone.cropWidth, h: phone.cropHeight, fontPx: phone.fontPx, hasMasthead: true, textRect: phone.textRect, ...(mast ? { mast } : {}), variants });
        log(`  ${host}: "${title.slice(0, 70)}" ok (${hits} topic words; ${variants.map((x) => x.shape).join(' + ')})`);
        continue;
      }
      log(`  ${host}: the phone shot reads at ${Math.round(px)} px on the clip, trying the headline strip instead`);
      dropShot(png);
    }
    // the old headline strip: the pack never gets worse when a site will not give a clean article shot
    const res = spawnSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), cand.url, '--out', png, '--real', '--crop', 'headline'], { encoding: 'utf8', timeout: 90000 });
    if (res.status !== 0 || !fs.existsSync(png)) { log(`  ${host}: no capture of ${cand.url} (${(res.stderr || '').trim().split('\n').pop()?.slice(0, 80)})`); n--; continue; }
    const meta = JSON.parse(res.stdout.trim().split('\n').pop()).meta;
    const title = meta.headline || meta.title || cand.title;
    // three topic words in the real headline pass outright, two need the model's yes, fewer never pass
    const hits = topicHits(title, claim.text, allQ);
    const ok = hits >= 3 || (hits === 2 && await judge(title, claim.text, v.note));
    if (!ok) { log(`  ${host}: "${title.slice(0, 70)}" does not back the claim (${hits} topic word${hits === 1 ? '' : 's'}), dropped`); dropShot(png); n--; continue; }
    // the title must read on a phone: its type at the card's full width (940 px on the canvas) under 34 px is too small
    const canvasPx = meta.fontPx && meta.cropWidth ? meta.fontPx * 940 / meta.cropWidth : 0;
    if (canvasPx && canvasPx < 34) { log(`  ${host}: "${title.slice(0, 70)}" reads at ${Math.round(canvasPx)} px on the clip (long title, small type), dropped`); dropShot(png); n--; continue; }
    hosts.add(host);
    const mast = await mastFor(meta, host, png);
    got.push({ id, kind: 'headline', src: png, url: meta.url || cand.url, title, outlet: meta.site || cand.outlet || host, w: meta.cropWidth, h: meta.cropHeight, fontPx: meta.fontPx, hasMasthead: Boolean(meta.hasMasthead), ...(meta.textRect ? { textRect: meta.textRect } : {}), ...(mast ? { mast } : {}), variants: [{ shape: 'strip', src: png, w: meta.cropWidth, h: meta.cropHeight, textRect: meta.textRect, fontPx: meta.fontPx }] });
    log(`  ${host}: "${title.slice(0, 70)}" ok (${hits} topic words; headline strip)`);
  }
  return got;
}

function fmtViews(v) { v = Number(v) || 0; return v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M views` : v >= 1e3 ? `${Math.round(v / 1e3)}K views` : `${v} views`; }
// the channel's subscriber count, once per channel (a small file cache, so a rerun asks YouTube nothing new)
const SUBS_CACHE = path.join(cacheDir(null), 'yt-channel-subs.json');
let subsCache = {}; try { subsCache = JSON.parse(fs.readFileSync(SUBS_CACHE, 'utf8')); } catch {}
function channelSubs(r) {
  const key = r.channel_id || r.channel_url || r.channel || ''; if (!key) return 0;
  if (Number.isFinite(r.channel_follower_count)) return r.channel_follower_count;
  const hit = subsCache[key]; if (hit && Date.now() - hit.at < 30 * 864e5) return hit.subs;
  const url = r.channel_url || (r.channel_id ? `https://www.youtube.com/channel/${r.channel_id}` : null);
  let subs = 0;
  try { if (url) subs = Number(JSON.parse(sh('yt-dlp', ['--dump-single-json', '--flat-playlist', '--playlist-items', '0', url], { timeout: 60000 })).channel_follower_count) || 0; }
  catch (e) { log(`  youtube: subscriber count for ${r.channel || key} not read (${String(e.message).split('\n').pop().slice(0, 70)})`); return 0; }
  subsCache[key] = { subs, name: r.channel || '', at: Date.now() };
  try { fs.mkdirSync(path.dirname(SUBS_CACHE), { recursive: true }); fs.writeFileSync(SUBS_CACHE, JSON.stringify(subsCache, null, 1)); } catch {}
  return subs;
}
const normName = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isBrand = (ch) => YT_BRANDS.some((b) => normName(b) === normName(ch));
async function thumbData(id, fallbackUrl) {
  // the video's own thumbnail, kept in the pack folder and embedded in the card (the biggest one YouTube has)
  for (const u of [`https://i.ytimg.com/vi/${id}/maxresdefault.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, fallbackUrl].filter(Boolean)) {
    try {
      const res = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer()); if (buf.length < 3000) continue;
      fs.writeFileSync(path.join(String(outDir), `yt-${id}.jpg`), buf);
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch {}
  }
  return fallbackUrl || '';
}
async function youtubeAssets(v, claim = {}) {
  let rows = [];
  try { rows = sh('yt-dlp', [`ytsearch${Math.max(12, (v.count || 3) * 5)}:${v.query}`, '--flat-playlist', '--dump-json'], { timeout: 150000 }).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); }
  catch (e) { log(`youtube search failed (${String(e.message).split('\n').filter(Boolean).pop()?.slice(0, 90)}); no YouTube cards this run (never a small channel instead)`); return []; }
  rows = rows.filter((r) => r.view_count && r.title && !/shorts/i.test(r.url || '')).sort((a, b) => b.view_count - a.view_count);
  // only channels that elevate the speaker: a brand on the list, or a creator with 1M+ subscribers
  const picked = [];
  for (const r of rows) {
    if (picked.length >= (v.count || 3)) break;
    const ch = r.channel || r.uploader || '';
    // on the point, like a headline (a result with the right words can still be about another subject): many
    // topic words pass, a few go to the judge, none is dropped
    const hits = topicHits(r.title, claim.text, v.query);
    if (!(hits >= 3 ? await judgeVideo(r.title, claim.text || v.query, v.query) : (hits >= 1 && await judgeVideo(r.title, claim.text || v.query, v.query)))) { log(`  youtube: "${String(r.title).slice(0, 70)}" is not on the point (${hits} topic word${hits === 1 ? '' : 's'}), skipped`); continue; }
    if (isBrand(ch)) { picked.push({ ...r, _subs: Number(r.channel_follower_count) || 0, _brand: true }); continue; }
    const subs = channelSubs(r);
    if (subs >= YT_MIN_SUBS) picked.push({ ...r, _subs: subs, _brand: false });
    else log(`  youtube: "${ch}" (${subs ? fmtViews(subs).replace('views', 'subscribers') : 'subscribers unknown'}) is not a brand or a 1M+ creator, skipped`);
  }
  if (!picked.length) { log(`  youtube: no result from a brand or a 1M+ creator for "${v.query}"`); return []; }
  const out = [];
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  for (const r of picked) {
    n++; const id = `p${n}-youtube`; const png = path.join(String(outDir), `${id}.png`), widePng = path.join(String(outDir), `${id}-wide.png`);
    const thumb = await thumbData(r.id, (r.thumbnails || []).slice(-1)[0]?.url || r.thumbnail || `https://i.ytimg.com/vi/${r.id}/hqdefault.jpg`);
    const ch = r.channel || r.uploader || '';
    // wide: the 940x260 strip (thumbnail left, title and views right)
    const page = await browser.newPage({ viewport: { width: 940, height: 260 }, deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}html,body{width:940px;height:260px;overflow:hidden;background:#0f0f0f;font-family:-apple-system,Roboto,Helvetica,Arial,sans-serif}
      #row{display:flex;height:260px;align-items:center;gap:24px;padding:0 24px 0 0}
      #thumb{width:380px;height:214px;object-fit:cover;border-radius:16px;flex:none;margin-left:22px}
      #t{flex:1;min-width:0}#title{font-weight:700;font-size:40px;line-height:1.18;color:#fff;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
      #meta{margin-top:12px;font-size:32px;color:#aaa}#yt{position:absolute;right:26px;bottom:14px;font-weight:800;font-size:24px;color:#ff0033;letter-spacing:1px}
      </style></head><body><div id="row"><img id="thumb" src="${esc(thumb)}"><div id="t"><div id="title">${esc(r.title)}</div><div id="meta">${esc(fmtViews(r.view_count))} · ${esc(ch)}</div></div></div><div id="yt">▶ YouTube</div></body></html>`, { waitUntil: 'load' });
    await page.waitForTimeout(600);
    await page.screenshot({ path: widePng });
    await page.close();
    // tall ("our own designed card and thumbnail with title and views"): the thumbnail full width on
    // top so the picture is bigger, title and views under it, in the phone shape beside the speaker's head
    const TW = 400;
    const tp = await browser.newPage({ viewport: { width: TW, height: 800 }, deviceScaleFactor: 2 });
    await tp.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>*{margin:0;box-sizing:border-box}html,body{width:${TW}px;background:transparent;font-family:-apple-system,Roboto,Helvetica,Arial,sans-serif}
      #card{width:${TW}px;background:#0f0f0f;border-radius:18px;padding:16px 16px 18px;position:relative}
      #thumb{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;display:block}
      #title{margin-top:14px;font-weight:700;font-size:34px;line-height:1.16;color:#fff;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
      #meta{margin-top:10px;font-size:24px;color:#aaa;display:flex;justify-content:space-between;align-items:baseline;gap:10px}
      #ch{margin-top:4px;font-size:24px;color:#aaa;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #yt{font-weight:800;font-size:20px;color:#ff0033;letter-spacing:1px;flex:none}
      </style></head><body><div id="card"><img id="thumb" src="${esc(thumb)}"><div id="title">${esc(r.title)}</div><div id="meta"><span>${esc(fmtViews(r.view_count))}</span><span id="yt">▶ YouTube</span></div><div id="ch">${esc(ch)}</div></div></body></html>`, { waitUntil: 'load' });
    await tp.waitForTimeout(600);
    const card = await tp.$('#card');
    await card.screenshot({ path: png, omitBackground: true });
    const box = await card.boundingBox(), t = await (await tp.$('#title')).boundingBox(), m = await (await tp.$('#ch')).boundingBox();
    await tp.close();
    const tallW = Math.round(box.width), tallH = Math.round(box.height);
    const tallText = { x: +((t.x - box.x) / box.width).toFixed(3), y: +((t.y - box.y) / box.height).toFixed(3), w: +(t.width / box.width).toFixed(3), h: +((m.y + m.height - t.y) / box.height).toFixed(3) };
    // the title and views sit right of the 380 px thumbnail on the wide card: that part must stay readable
    const wideText = { x: 0.44, y: 0, w: 0.56, h: 1 };
    out.push({ id, kind: 'youtube', src: png, url: r.url || `https://www.youtube.com/watch?v=${r.id}`, title: r.title, channel: ch, views: r.view_count, subscribers: r._subs || null, brand: r._brand, w: tallW, h: tallH, textRect: tallText,
      variants: [{ shape: 'tall', src: png, w: tallW, h: tallH, textRect: tallText }, { shape: 'wide', src: widePng, w: 940, h: 260, textRect: wideText }] });
    log(`  youtube: ${fmtViews(r.view_count)} "${r.title.slice(0, 60)}" (${ch}${r._brand ? ', brand' : `, ${fmtViews(r._subs).replace('views', 'subscribers')}`})`);
  }
  await browser.close();
  return out;
}
async function shotAsset(v, crop) {
  const url = v.url || v.query; if (!/^https?:/.test(String(url))) { log(`${v.kind}: needs a url`); return []; }
  n++; const id = `p${n}-${v.kind}`; const png = path.join(String(outDir), `${id}.png`);
  const res = spawnSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), url, '--out', png, '--real', '--crop', crop], { encoding: 'utf8', timeout: 90000 });
  if (res.status !== 0) { log(`${v.kind}: no capture (${(res.stderr || '').trim().split('\n').pop()?.slice(0, 80)})`); return []; }
  const meta = JSON.parse(res.stdout.trim().split('\n').pop()).meta;
  return [{ id, kind: v.kind, src: png, url: meta.url || url, title: meta.title, w: meta.cropWidth, h: meta.cropHeight }];
}
async function logoAsset(v) {
  n++; const id = `p${n}-logo`; const png = path.join(String(outDir), `${id}.png`);
  if (v.wikiFile) { const r = spawnSync(process.execPath, [path.join(SELF, 'logo-fetch.mjs'), v.wikiFile, `--out=${png}`, '--size=800'], { encoding: 'utf8', timeout: 90000 }); if (r.status === 0 && fs.existsSync(png)) return [{ id, kind: 'logo', src: png, url: `https://en.wikipedia.org/wiki/Special:FilePath/${encodeURIComponent(v.wikiFile.replace(/^File:/, ''))}`, title: v.name || v.query, w: 800, h: 0 }]; }
  if (v.url) {
    // the site's own logo image (the first image whose name or alt says logo), through the real Chrome
    const r = spawnSync(process.execPath, [path.join(SELF, 'page-shot.mjs'), v.url, '--out', png, '--real', '--crop', 'hero'], { encoding: 'utf8', timeout: 90000 });
    if (r.status === 0) return [{ id, kind: 'homepage', src: png, url: v.url, title: v.name || v.query, w: 1280, h: 820 }];
  }
  log('logo: no Wikipedia file and no url'); return [];
}
// a thing by name ("icons that make sense for what he's talking about, not just cash"): the brief
// says `query` and Wikimedia Commons finds a real photo (free, bitmap, the biggest match), then rembg cuts it out
async function commonsPhoto(query) {
  // Commons wants every word to match, so a long query finds PDFs or nothing: try the photo filter with the whole
  // query, then with its first three words, then the bare words; the title carrying the most query words wins, then size
  const words = query.split(/\s+/).filter(Boolean);
  const forms = [`filetype:bitmap ${query}`, `filetype:bitmap ${words.slice(0, 3).join(' ')}`, query];
  const qw = query.toLowerCase().split(/\W+/).filter((w) => w.length >= 3);
  const hits = (t) => qw.filter((w) => t.toLowerCase().includes(w)).length;
  for (const form of forms) {
    try {
      const res = await fetch(`https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(form)}&gsrnamespace=6&gsrlimit=30&prop=imageinfo&iiprop=url|size|mime&format=json`, { headers: { 'User-Agent': 'publicist/1.0 (clip callouts)' }, signal: AbortSignal.timeout(20000) });
      const d = await res.json();
      const rows = Object.values(d.query?.pages || {}).map((p) => ({ title: p.title, ...(p.imageinfo?.[0] || {}) })).filter((r) => /image\/(jpeg|png)/.test(r.mime || '') && r.width >= 800 && r.width / r.height > 0.5 && r.width / r.height < 2.2);
      if (!rows.length) continue;
      rows.sort((a, b) => hits(b.title) - hits(a.title) || b.width * b.height - a.width * a.height);
      return rows[0];
    } catch (e) { log(`commons search failed (${e.message.slice(0, 60)})`); }
  }
  return null;
}
async function cutoutAsset(v) {
  if (!v.url && v.query) { const hit = await commonsPhoto(v.query); if (hit) { v.url = hit.url; v.name = v.name || v.query; log(`  commons: ${hit.title} (${hit.width}x${hit.height})`); } }
  if (!v.url) { log('cutout: needs an image url or a query'); return []; }
  n++; const id = `p${n}-cutout`; const png = path.join(String(outDir), `${id}.png`);
  const CUTOUT_STILL = path.join(PLUGIN_ROOT, 'modules', 'cutout', 'cutout-still.mjs');
  if (!fs.existsSync(CUTOUT_STILL)) { log('cutout: the cutout module is not installed; skipped'); n--; return []; }
  const r = spawnSync(process.execPath, [CUTOUT_STILL, v.url, '--out', png, ...(CLIENT ? ['--client', CLIENT] : [])], { encoding: 'utf8', timeout: 180000 });
  if (r.status !== 0 || !fs.existsSync(png)) { log(`cutout: failed (${(r.stderr || '').trim().split('\n').pop()?.slice(0, 80)})`); return []; }
  // the picture's real size (the card keeps its shape; 700x0 made every cutout a 940x260 strip in the measurement)
  let w = 700, h = 700;
  try { const dim = sh(FFPROBE, ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', png]).trim().split(','); if (dim.length === 2) { w = Number(dim[0]) || w; h = Number(dim[1]) || h; } } catch {}
  return [{ id, kind: 'cutout', src: png, url: v.url, title: v.name || v.query, w, h }];
}

// ---- gather, claim by claim ----
for (const claim of brief.claims || []) {
  for (const v of claim.visuals || []) {
    log(`${claim.id}: ${v.kind}${v.run ? ` (run ${v.run})` : ''} ${v.note ? '· ' + v.note : ''}`);
    let got = [];
    if (v.kind === 'headline') got = await headlineAssets(v, claim);
    else if (v.kind === 'youtube') got = await youtubeAssets(v, claim);
    else if (v.kind === 'github') got = await shotAsset(v, 'repo');
    else if (v.kind === 'homepage') got = await shotAsset(v, 'hero');
    else if (v.kind === 'logo') got = await logoAsset(v);
    else if (v.kind === 'cutout') got = await cutoutAsset(v);
    got.forEach((a, i) => assets.push({ ...a, claim: claim.id, at: claim.at, run: v.run || null, runIndex: v.run ? i : 0, runSize: v.run ? got.length : 1, priority: v.priority || 1 }));
    if (!got.length) log(`  nothing usable for ${v.kind} on "${claim.text.slice(0, 50)}"`);
  }
}
// the first visual lands early no matter where the claim starts
if (assets.length) { const first = assets.reduce((a, b) => (b.at < a.at ? b : a)); if (first.at > rules.firstVisualBy) for (const a of assets) if (a.claim === first.claim) a.at = Math.min(a.at, rules.firstVisualBy); }   // the brief's `at` is the beat (right after the question is asked); only a late first visual is pulled forward
const pack = { slug, generated: new Date().toISOString(), draft: Boolean(brief.draft), point: brief.point, rules, credible: CREDIBLE, exclude: EXCLUDE, youtubeBrands: YT_BRANDS, youtubeMinSubs: YT_MIN_SUBS, assets };
fs.writeFileSync(path.join(String(outDir), 'pack.json'), JSON.stringify(pack, null, 1));

// ---- the contact sheet ----
if (assets.length) {
  try {
    const { chromium } = await import('playwright');
    const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1600, height: 200 + 420 * Math.ceil(assets.length / 2) } });
    const esc = (x) => String(x || '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
    // every shape of every card (phone and landscape for an article, tall and wide for a YouTube result), side by side
    // the pictures go in as data (a page made with setContent may not load file:// urls)
    const dataOf = (f) => { try { return `data:image/${/\.jpe?g$/i.test(f) ? 'jpeg' : 'png'};base64,${fs.readFileSync(f).toString('base64')}`; } catch { return ''; } };
    const shots = (a) => (a.variants && a.variants.length ? a.variants : [{ shape: '', src: a.src, w: a.w, h: a.h }]).map((x) => `<figure><img src="${dataOf(path.resolve(x.src))}"><figcaption>${esc(x.shape)}${x.w ? ` · ${x.w}x${x.h}` : ''}${x.src === a.src ? ' · primary' : ''}</figcaption></figure>`).join('');
    await pg.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#151515;color:#F3ECDD;font-family:-apple-system,Helvetica,sans-serif;padding:28px}h1{font-size:28px;margin:0 0 6px}p{margin:0 0 20px;color:#bbb;font-size:18px}.g{display:grid;grid-template-columns:1fr 1fr;gap:22px}.c{background:#222;border-radius:14px;padding:14px}.v{display:flex;gap:10px;align-items:flex-start}figure{margin:0;flex:1 1 0;min-width:0}figure img{width:100%;height:300px;object-fit:contain;background:#0d0d0d;border-radius:8px;display:block}figcaption{font-size:13px;color:#EBB94A;margin-top:4px}.m{font-size:16px;color:#ddd;margin-top:8px}.s{font-size:13px;color:#888;word-break:break-all}</style></head><body><h1>${esc(slug)} proof pack${pack.draft ? ' (brief drafted by Gemini)' : ''}</h1><p>${esc(brief.point)}</p><div class="g">${assets.map((a) => `<div class="c"><div class="v">${shots(a)}</div><div class="m"><b>${esc(a.kind)}</b> · ${esc(a.claim)} at ${a.at}s${a.run ? ` · run ${esc(a.run)} #${a.runIndex + 1}` : ''}<br>${esc(a.title || '')}${a.views ? ` · ${fmtViews(a.views)}` : ''}${a.channel ? ` · ${esc(a.channel)}` : ''}</div><div class="s">${esc(a.url)}</div></div>`).join('')}</div></body></html>`, { waitUntil: 'load' });
    await pg.waitForTimeout(1200);
    await pg.screenshot({ path: path.join(String(outDir), 'pack-sheet.png'), fullPage: true });
    await b.close();
  } catch (e) { log(`sheet failed (${e.message.slice(0, 80)})`); }
}
log(`${assets.length} asset(s) -> ${path.join(String(outDir), 'pack.json')}`);
console.log(path.join(String(outDir), 'pack.json'));
