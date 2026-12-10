import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cacheDir, clientSlug, loadProject, getKey, projectGet, makeClock, defaultZone, writeJsonAtomic } from '../../lib/env.mjs';


export function arg(argv, name, def = undefined) {
  const i = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (i < 0) return def;
  const a = argv[i];
  if (a.includes('=')) return a.slice(name.length + 3);
  const v = argv[i + 1];
  return v && !v.startsWith('--') ? v : def;
}
export const has = (argv, name) => argv.includes(`--${name}`);
export function positionals(argv, valued = ['client', 'dir', 'why', 'reason', 'since', 'date', 'file', 'out', 'limit', 'model', 'tools', 'mode', 'id', 'note', 'status', 'every-hours', 'pad', 'doc-url', 'folder']) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) { if (!a.includes('=') && valued.includes(a.slice(2))) i++; continue; }
    out.push(a);
  }
  return out;
}

export function readJson(file, def) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return structuredClone(def); }
}
export { writeJsonAtomic };

export async function tryProject(argv) {
  const slug = clientSlug(argv);
  if (!slug) return null;
  try { return await loadProject(slug); } catch (e) {
    if (arg(argv, 'dir') || process.env.SM_ALLOW_NO_PROJECT) return null;
    throw e;
  }
}

export async function openState(name, { argv = process.argv.slice(2), project } = {}) {
  const p = project === undefined ? await tryProject(argv) : project;
  const envName = `SM_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_DIR`;
  let dir = arg(argv, 'dir') || process.env[envName];
  if (!dir && p) dir = p.path(name, path.join('research', name));
  if (!dir) dir = path.join(cacheDir(clientSlug(argv)), 'state', name);
  dir = path.resolve(dir);
  return {
    dir, project: p, slug: p?.slug || clientSlug(argv) || null,
    file: (f) => path.join(dir, f),
    read: (f, def) => readJson(path.join(dir, f), def),
    write: (f, data) => writeJsonAtomic(path.join(dir, f), data),
  };
}

export function todayYmd(project) {
  if (process.env.SM_TODAY) return process.env.SM_TODAY;
  return makeClock(defaultZone(project)).ymd();
}
export const nowMs = () => (process.env.SM_TODAY ? Date.parse(`${process.env.SM_TODAY}T12:00:00Z`) : Date.now());
export function daysBetween(a, b) { return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000); }
export function addDays(ymd, n) { const d = new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86400000); return d.toISOString().slice(0, 10); }

export function acquireLock(dir, staleMs = 2 * 3600 * 1000) {
  const lock = path.join(dir, '.lock');
  fs.mkdirSync(dir, { recursive: true });
  try { fs.mkdirSync(lock); } catch {
    let age = Infinity; try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch {}
    if (age < staleMs) return null;
    fs.rmSync(lock, { recursive: true, force: true });
    fs.mkdirSync(lock);
  }
  return () => fs.rmSync(lock, { recursive: true, force: true });
}

let fakeCursor = 0;
export function resetFake() { fakeCursor = 0; }

function fakeReply(prompt, system) {
  const spec = JSON.parse(fs.readFileSync(process.env.SM_CLAUDE_FAKE, 'utf8'));
  if (Array.isArray(spec.replies)) {
    const r = spec.replies[Math.min(fakeCursor, spec.replies.length - 1)];
    fakeCursor++;
    return r;
  }
  for (const m of spec.match || []) if (new RegExp(m.when, 'i').test(`${system || ''}\n${prompt}`)) return m.reply;
  return spec.default ?? '';
}

function claudeBin() { return getKey('CLAUDE_BIN', 'claude'); }
function defaultModel() { return getKey('PUBLICIST_MODEL', 'opus'); }

export async function askClaude({ prompt, system = '', model, cold = false, timeoutMs = 5 * 60000 } = {}) {
  if (process.env.SM_CLAUDE_FAKE) return fakeReply(prompt, system);
  const m = model || defaultModel();
  const args = ['-p', '--model', m, '--tools', '', '--output-format', 'text'];
  if (cold) args.push('--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands', '--permission-mode', 'manual', '--setting-sources', '');
  if (system) args.push('--system-prompt', system);
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (cold) for (const k of Object.keys(env)) if (k.startsWith('CLAUDE_CODE_') || k === 'CLAUDECODE') delete env[k];
    const child = spawn(claudeBin(), args, { stdio: ['pipe', 'pipe', 'pipe'], env, cwd: cold ? os.tmpdir() : process.cwd() });
    let out = ''; let err = '';
    const t = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`model call timed out after ${Math.round(timeoutMs / 1000)}s`)); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(t); reject(new Error(`could not start "${claudeBin()}": ${e.message}. Install Claude Code or set CLAUDE_BIN.`)); });
    child.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0) reject(new Error(`model call failed (${code}): ${err.trim().slice(0, 300)}`));
      else resolve(out.trim());
    });
    child.stdin.end(prompt);
  });
}

export function claude(prompt, { label = 'the planner', timeoutMs = 20 * 60000, replay } = {}) {
  const file = (replay && process.env[replay]) || process.env.PUBLICIST_REPLAY;
  if (file) return Promise.resolve(fs.readFileSync(file, 'utf8'));
  return new Promise((resolve, reject) => {
    const p = spawn(claudeBin(), ['-p', '--model', defaultModel(), '--output-format', 'text'], { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error(`${label} took over ${Math.round(timeoutMs / 60000)} minutes`)); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not start claude (${e.message}); is Claude Code installed? Set CLAUDE_BIN if it is not on PATH`)); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`${label} stopped: ${(err || out).trim().split('\n').pop()?.slice(0, 200) || `exit ${code}`}`));
      resolve(out);
    });
    p.stdin.end(prompt);
  });
}

export function parseModelJson(text) {
  const s = String(text || '');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : s;
  const start = body.search(/[[{]/);
  if (start < 0) throw new Error('no JSON in the reply');
  const open = body[start]; const close = open === '{' ? '}' : ']';
  let depth = 0; let inStr = false; let escp = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) { if (escp) escp = false; else if (c === '\\') escp = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) return JSON.parse(body.slice(start, i + 1)); }
  }
  throw new Error('the JSON in the reply is cut off');
}

export const DASH_RE = /[—–‒―]/;
export const HYPHEN_RE = /[-‐‑−]/;
const SPACED_HYPHEN_RE = /\s[-‐‑−]\s/;

export function houseRules(project) {
  const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  return {
    noDashes: projectGet(project, 'voice.no_dashes', true) !== false,
    noHyphensInCards: projectGet(project, 'voice.no_hyphens', false) === true,
    neverWords: list(projectGet(project, 'voice.never_words', [])),
    bannedPhrases: list(projectGet(project, 'voice.banned_phrases', [])),
    topicPhrases: list(projectGet(project, 'research.topic_phrases', [])),
  };
}

export const DEFAULT_RULES = Object.freeze({ noDashes: true, noHyphensInCards: false, neverWords: [], bannedPhrases: [], topicPhrases: [] });

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function houseProblems(pairs, rules = DEFAULT_RULES, { spoken = () => true } = {}) {
  const out = [];
  for (const [p, v] of pairs) {
    if (typeof v !== 'string' || !v) continue;
    if (rules.noDashes && DASH_RE.test(v)) out.push(`${p}: has a dash. Rewrite the sentence, a comma or a full stop does the job.`);
    else if (rules.noDashes && SPACED_HYPHEN_RE.test(v)) out.push(`${p}: has a hyphen used as a dash. Use a comma or a full stop.`);
    else if (rules.noHyphensInCards && HYPHEN_RE.test(v)) out.push(`${p}: has a hyphen ("${(v.match(/\S*[-‐‑−]\S*/) || [''])[0]}"). The brand allows none in card text.`);
    if (/\n/.test(v)) out.push(`${p}: has a line break. One paragraph per field.`);
    for (const b of rules.bannedPhrases || []) {
      if (new RegExp(`\\b${reEsc(b)}\\b`, 'i').test(v)) out.push(`${p}: uses the banned phrase "${b}".`);
    }
    if (spoken(p)) {
      for (const w of rules.neverWords || []) {
        if (new RegExp(`\\b${reEsc(w)}\\b`, 'i').test(v)) out.push(`${p}: says "${w}". This person never says it (voice.never_words).`);
      }
    }
  }
  return out;
}

export function cleanExternal(s, rules = DEFAULT_RULES) {
  let v = String(s ?? '');
  if (rules.noDashes) {
    v = v.replace(/\s*[—–‒―]\s*/g, ', ').replace(/\s+[-‐‑−]\s+/g, ', ').replace(/(\d)\s*[-‐‑−]\s*(\d)/g, '$1 to $2');
  }
  if (rules.noHyphensInCards) v = v.replace(/(\w)[-‐‑−](\w)/g, '$1 $2').replace(/[-‐‑−]/g, ' ');
  return v.replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');
}

const STOP = new Set(`a an and are as at be been being but by can could did do does doing for from had has have having he her hers him his how i if in into is it its itself just me more most my no nor not of off on once only or other our ours out over own same she so some such than that the their theirs them then there these they this those through to too under until up us very was we were what when where which while who whom why will with would you your yours about above after again against all am any because before below between both down during each few further here should now vs versus really actually still ever even much many get gets got going go make makes made need needs want wants say says said thing things way ways lot kind sort`.split(/\s+/));
const DOMAIN_STOP = new Set(`business businesses company companies owner owners founder founders operator operators entrepreneur entrepreneurs right wrong better best worth good bad today year years people money big new old time real`.split(/\s+/));
const BASE_PHRASES = ['artificial intelligence', 'real estate', 'cash flow', 'interest rates', 'interest rate', 'small business', 'personal brand', 'capital gains', 'venture capital', 'net worth', 'side hustle', 'price increase', 'remote work', 'return to office', 'four day week', 'customer service', 'social media', 'white collar', 'blue collar', 'middle management', 'tax code'];

function stem(w) {
  let s = w;
  if (s.length > 5 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith('es')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 3 && /(.)\1$/.test(s) && !/(ll|ss|ee|oo|ff)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

export function topicWords(text, extraPhrases = []) {
  let s = ` ${(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')} `;
  s = s.replace(/ a i /g, ' ai ');
  s = s.replace(/ (10|[1-9]) /g, (_, n) => ` ${['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][Number(n)]} `);
  for (const p of [...BASE_PHRASES, ...extraPhrases.map((x) => x.toLowerCase())]) s = s.split(` ${p} `).join(` ${p.replace(/ /g, '_')} `);
  const out = new Set();
  for (const w of s.trim().split(' ')) {
    if (!w || w.length < 2 || STOP.has(w) || DOMAIN_STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(w.includes('_') ? w : stem(w));
  }
  return out;
}

export function sameTopic(a, b, extraPhrases = []) {
  const A = new Set(a instanceof Set ? a : topicWords(a, extraPhrases));
  const B = new Set(b instanceof Set ? b : topicWords(b, extraPhrases));
  if (!A.size || !B.size) return false;
  const fold = (X, Y) => {
    for (const w of X) {
      if (!w.includes('_') || Y.has(w)) continue;
      const parts = w.split('_').map((part) => (Y.has(part) ? part : stem(part)));
      if (parts.every((part) => Y.has(part))) { for (const part of parts) Y.delete(part); Y.add(w); }
    }
  };
  fold(A, B); fold(B, A);
  let shared = 0; for (const w of A) if (B.has(w)) shared++;
  const small = Math.min(A.size, B.size);
  if (small === 1) return A.size === 1 && B.size === 1 && shared === 1;
  return shared >= 2 && shared / small >= 0.6;
}

export function kebab(topic) {
  const seen = new Set(); const out = [];
  for (const raw of (topic || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (!raw || raw.length < 2 || STOP.has(raw) || DOMAIN_STOP.has(raw) || seen.has(raw)) continue;
    seen.add(raw); out.push(raw);
    if (out.length === 6) break;
  }
  return out.join('-').slice(0, 60).replace(/-+$/, '');
}
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,59}$/;

const ACRONYMS_OK = new Set(['AI', 'CEO', 'COO', 'CFO', 'CMO', 'CTO', 'EBITDA', 'IPO', 'VC', 'ROI', 'KPI', 'HR', 'US', 'USA', 'UK', 'LLC', 'SaaS', 'B2B', 'B2C', 'CPA', 'MBA', 'GDP', 'OK', 'TV', 'DIY', 'CRM', 'ERP', 'AOV', 'LTV', 'CAC', 'NDA', 'IT', 'PR', 'RTO', 'P&L', 'M&A', 'R&D', 'Q1', 'Q2', 'Q3', 'Q4']);
const STARTERS = new Set(`is are was were do does did should can could will would what why how when who which where has have had if may might must shall am isnt arent dont doesnt shouldnt cant wont`.split(/\s+/));

export function properNouns(line, okAcronyms = []) {
  const ok = new Set([...ACRONYMS_OK, ...okAcronyms]);
  const tokens = String(line || '').split(/\s+/).filter(Boolean);
  const out = [];
  tokens.forEach((raw, i) => {
    const w = raw.replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9&]+$/g, '');
    if (!w || !/^[A-Z]/.test(w)) return;
    const bare = w.replace(/[’']s$/, '');
    if (ok.has(bare) || bare === 'I' || /^I[’'](m|d|ll|ve)$/.test(w)) return;
    const first = i === 0 || /[.?!:]$/.test(tokens[i - 1]);
    if (first) {
      const low = bare.toLowerCase().replace(/[’']/g, '');
      if (STARTERS.has(low) || STOP.has(low) || DOMAIN_STOP.has(low)) return;
      const nextRaw = (tokens[i + 1] || '').replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9&]+$/g, '').replace(/[’']s$/, '');
      const nextIsName = /^[A-Z][a-z]/.test(nextRaw) && !ok.has(nextRaw);
      const looksLikeName = /[’']s$/.test(w) || /[a-z][A-Z]/.test(bare) || /\d/.test(bare) || /^[A-Z]{2,}$/.test(bare) || nextIsName;
      if (!looksLikeName) return;
    }
    out.push(bare);
  });
  return out;
}

export function jaccard(a, b) {
  const A = new Set(String(a || '').toLowerCase().match(/[a-z0-9']+/g) || []);
  const B = new Set(String(b || '').toLowerCase().match(/[a-z0-9']+/g) || []);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

export function walkStrings(obj, skip = new Set(), base = '', out = []) {
  if (typeof obj === 'string') { out.push([base, obj]); return out; }
  if (Array.isArray(obj)) { obj.forEach((v, i) => walkStrings(v, skip, `${base}[${i}]`, out)); return out; }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) if (!skip.has(k)) walkStrings(v, skip, base ? `${base}.${k}` : k, out);
  }
  return out;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HEX = /^#[0-9a-f]{3}([0-9a-f]{3})?$/i;
const FONT = /^[A-Za-z0-9 ]{2,40}$/;

export function brandTheme(project) {
  const color = (k, def) => { const v = projectGet(project, `brand.colors.${k}`); return HEX.test(String(v || '')) ? v : def; };
  const font = (k, def) => { const v = projectGet(project, `brand.fonts.${k}`); return FONT.test(String(v || '')) ? v : def; };
  return {
    name: projectGet(project, 'name', ''),
    brand: projectGet(project, 'brand_name', ''),
    ink: color('ink', '#16191D'),
    paper: color('paper', '#F7F6F2'),
    accent: color('accent', '#2F5BD3'),
    display: font('hook', 'Fraunces'),
    body: font('body', 'Inter'),
  };
}

function fontsUrl(t) {
  const fam = (f, spec) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:${spec}`;
  const parts = [fam(t.display, 'wght@500;650')];
  if (t.body !== t.display) parts.push(fam(t.body, 'wght@400;600'));
  return `https://fonts.googleapis.com/css2?${parts.join('&')}&display=swap`;
}

export function pill(text, tone = 'plain') {
  return `<span class="pill" data-tone="${esc(tone)}">${esc(text)}</span>`;
}

export function card({ title, href, pills = [], meta = '', body = '', footer = '', tone = '' }) {
  const head = href ? `<a href="${esc(href)}" rel="noopener">${esc(title)}</a>` : esc(title);
  return `<article class="card"${tone ? ` data-tone="${esc(tone)}"` : ''}>
<header>${pills.length ? `<p class="pills">${pills.join(' ')}</p>` : ''}<h3>${head}</h3>${meta ? `<p class="meta">${esc(meta).replace(/(\d{4})-(\d{2})-(\d{2})/g, '$1\u2011$2\u2011$3')}</p>` : ''}</header>
${body ? `<div class="body">${body}</div>` : ''}
${footer ? `<footer>${footer}</footer>` : ''}
</article>`;
}

export function copyButton(text, label = 'Copy') {
  return `<button type="button" class="copy" data-copy="${esc(text)}">${esc(label)}</button>`;
}

export function renderPage({ theme, title, kicker = '', intro = '', updated = '', sections = [], empty = 'Nothing here yet. The next run fills this page.' }) {
  const t = theme || brandTheme(null);
  const nav = sections.length > 1
    ? `<nav aria-label="Sections"><ul>${sections.map((s) => `<li><a href="#${esc(s.id)}">${esc(s.title)}<span class="count">${s.count ?? ''}</span></a></li>`).join('')}</ul></nav>`
    : '';
  const body = sections.length
    ? sections.map((s) => `<section id="${esc(s.id)}" aria-labelledby="${esc(s.id)}-h">
<h2 id="${esc(s.id)}-h">${esc(s.title)}</h2>${s.note ? `<p class="note">${esc(s.note)}</p>` : ''}
<div class="grid"${s.wide ? ' data-wide' : ''}>${s.html || `<p class="empty">${esc(s.empty || empty)}</p>`}</div>
</section>`).join('\n')
    : `<p class="empty">${esc(empty)}</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${fontsUrl(t)}">
<style>
:root {
  color-scheme: light dark;
  --ink: ${t.ink}; --paper: ${t.paper}; --accent: ${t.accent};
  --bg: light-dark(var(--paper), var(--ink));
  --fg: light-dark(var(--ink), var(--paper));
  --sheet: light-dark(#fff, color-mix(in oklab, var(--ink), white 7%));
  --muted: color-mix(in oklab, var(--fg), var(--bg) 38%);
  --line: color-mix(in oklab, var(--fg), var(--bg) 84%);
  --tint: color-mix(in oklab, var(--accent), var(--sheet) 86%);
  --display: "${t.display}", Georgia, serif;
  --body: "${t.body}", system-ui, sans-serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 400 1.0625rem/1.55 var(--body); }
.wrap { max-width: 72rem; margin-inline: auto; padding: clamp(1.25rem, 4vw, 3rem) clamp(1rem, 4vw, 2.5rem) 4rem; }
.top { display: grid; gap: .5rem; padding-block-end: 1.5rem; border-block-end: 1px solid var(--line); }
.kicker { margin: 0; color: var(--muted); font-size: .9375rem; font-weight: 600; letter-spacing: .02em; }
h1 { margin: 0; font: 650 clamp(2rem, 5.5vw, 3.25rem)/1.05 var(--display); letter-spacing: -.015em; text-wrap: balance; }
.intro { margin: .25rem 0 0; max-width: 62ch; color: var(--muted); text-wrap: pretty; }
.updated { margin: 0; font-size: .9375rem; color: var(--muted); font-variant-numeric: tabular-nums; }
nav ul { list-style: none; display: flex; flex-wrap: wrap; gap: .5rem; margin: 1.25rem 0 0; padding: 0; }
nav a { display: inline-flex; align-items: center; gap: .5rem; min-height: 2.75rem; padding: .5rem .9rem; border: 1px solid var(--line); border-radius: .5rem; color: inherit; text-decoration: none; font-weight: 600; font-size: .9375rem; }
nav a:hover { border-color: var(--accent); }
nav a:focus-visible, button:focus-visible, .card a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.count { color: var(--muted); font-variant-numeric: tabular-nums; }
section { margin-block-start: 2.5rem; scroll-margin-top: 1rem; }
h2 { margin: 0 0 .25rem; font: 650 1.5rem/1.2 var(--display); }
.note { margin: 0 0 1rem; color: var(--muted); max-width: 62ch; }
.grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, var(--col, 21rem)), 1fr)); align-items: start; }
.grid[data-wide] { --col: 30rem; }
.card { container-type: inline-size; display: grid; gap: .75rem; padding: 1.25rem; background: var(--sheet); border: 1px solid var(--line); border-radius: .75rem; }
.card[data-tone="lead"] { border-color: var(--accent); box-shadow: inset 4px 0 0 var(--accent); }
.card[data-tone="quiet"] { opacity: .78; }
.card header { display: grid; gap: .375rem; }
.card h3 { margin: 0; font: 650 1.1875rem/1.3 var(--display); text-wrap: balance; }
.card h3 a { color: inherit; text-decoration-color: color-mix(in oklab, var(--fg), transparent 70%); text-underline-offset: .2em; }
.card h3 a:hover { text-decoration-color: var(--accent); }
.meta { margin: 0; color: var(--muted); font-size: .9375rem; font-variant-numeric: tabular-nums; }
.pills { margin: 0; display: flex; flex-wrap: wrap; gap: .375rem; }
.pill { display: inline-block; padding: .125rem .5rem; border-radius: 999px; font-size: .875rem; font-weight: 600; border: 1px solid var(--line); color: var(--muted); }
.pill[data-tone="hot"] { background: var(--tint); border-color: var(--accent); color: var(--fg); }
.pill[data-tone="new"] { background: var(--tint); border-color: transparent; color: var(--fg); }
.pill[data-tone="warn"] { border-color: currentColor; color: var(--fg); }
.body { display: grid; gap: .625rem; }
.body p, .body ul, .body ol, .body dl { margin: 0; }
.body ul, .body ol { padding-inline-start: 1.15rem; }
.body li + li { margin-block-start: .25rem; }
.body dt { font-weight: 600; font-size: .9375rem; }
.body dd { margin: 0 0 .375rem; }
.body .lead { font-size: 1.0625rem; }
.body .quiet { color: var(--muted); font-size: .9375rem; }
blockquote { margin: 0; padding: .5rem .875rem; border-inline-start: 3px solid var(--accent); background: var(--tint); border-radius: 0 .5rem .5rem 0; }
details { border-block-start: 1px solid var(--line); padding-block-start: .5rem; }
summary { cursor: pointer; min-height: 2.75rem; display: flex; align-items: center; gap: .5rem; font-weight: 600; font-size: .9375rem; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary::before { content: ""; flex: none; width: .45rem; height: .45rem; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(-45deg); transition: transform .15s ease-out; }
details[open] > summary::before { transform: rotate(45deg); }
details > :not(summary) + * { margin-block-start: .5rem; }
details ol { margin: 0; padding-inline-start: 1.25rem; }
@media (prefers-reduced-motion: reduce) { summary::before { transition: none; } }
.card footer { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.card footer a { color: inherit; font-weight: 600; font-size: .9375rem; text-underline-offset: .2em; min-height: 2.75rem; display: inline-flex; align-items: center; }
button.copy { justify-self: start; min-height: 2.75rem; padding: .5rem .875rem; border-radius: .5rem; border: 1px solid var(--line); background: transparent; color: inherit; font: 600 .9375rem var(--body); cursor: pointer; }
button.copy:hover { border-color: var(--accent); }
button.copy[data-done] { background: var(--tint); }
.empty { margin: 0; padding: 2rem 1.25rem; border: 1px dashed var(--line); border-radius: .75rem; color: var(--muted); text-align: center; grid-column: 1 / -1; }
@container (min-width: 34rem) { .card .body.two { grid-template-columns: 1fr 1fr; column-gap: 1.25rem; } }
@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
@media print { nav, button.copy { display: none; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<main class="wrap">
<header class="top">
${kicker ? `<p class="kicker">${esc(kicker)}</p>` : ''}
<h1>${esc(title)}</h1>
${intro ? `<p class="intro">${esc(intro)}</p>` : ''}
${updated ? `<p class="updated">${esc(updated)}</p>` : ''}
${nav}
</header>
${body}
</main>
<script>
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button.copy'); if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); const was = b.textContent; b.textContent = 'Copied'; b.dataset.done = ''; setTimeout(() => { b.textContent = was; delete b.dataset.done; }, 1600); }
  catch { b.textContent = 'Select and copy by hand'; }
});
</script>
</body>
</html>
`;
}
