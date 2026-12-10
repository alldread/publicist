#!/usr/bin/env node
/**
 * scripts-archive.mjs: one standalone page with every long form script the brand has, newest batch
 * first. Each card shows the title, the search question it answers, the opening lines, the read
 * length, a link to the Google Doc (or to the local file when there is no Doc) and a button that
 * copies the YouTube description. Nothing is deployed: it is one HTML file you open or send.
 *
 *   node scripts-archive.mjs build --client <slug> [--out <file.html>] [--json]
 *
 * Reads <paths.scripts>/<YYYY-MM-DD>/YouTube - *.md (and shorts/<date>/Short - *.md). Writes
 * <paths.scripts>/index.html unless --out says otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { wantsHelp } from '../../lib/env.mjs';
import { openState, tryProject, arg } from '../research/lib/state.mjs';
import { brandTheme, renderPage, card, pill, copyButton, esc } from '../research/lib/page.mjs';
import { scriptConfig, spokenWords, NOTE_LINE } from './script-rules.mjs';

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const clean = (s) => String(s).replace(/^---\s*$/gm, '').replace(/^#+\s*/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\n{3,}/g, '\n\n').trim();

/** The first spoken paragraph of the hook: it answers the target query, so it doubles as "what is this video". */
export function hookBlurb(md, max = 240) {
  const m = md.match(/^##\s+HOOK[^\n]*\n([\s\S]*?)(?=\n---\n|\n##\s)/m);
  if (!m) return '';
  const para = clean(m[1]).split(/\n{2,}/).map((s) => s.trim()).find((p) => p && !NOTE_LINE.test(p));
  if (!para) return '';
  return para.length > max ? `${para.slice(0, max - 3).replace(/\s+\S*$/, '')}...` : para;
}
/** The description block, ready to paste into YouTube ('' when the script has none). */
export function descriptionOf(md) {
  const at = md.search(/^##\s+DESCRIPTION/m);
  if (at < 0) return '';
  const rest = md.slice(at).split('\n').slice(1).join('\n');
  const end = rest.search(/^##\s/m);
  return (end < 0 ? rest : rest.slice(0, end)).trim();
}
/** One script file -> its card data. */
export function parseScript(md, { file, date }) {
  const title = (md.match(/^#\s+(.*)/m) || [, path.basename(file, '.md')])[1].trim();
  const docUrl = (md.match(/^>\s*Google Doc:\s*(https?:\/\/\S+)/m) || [])[1] || '';
  const tq = (md.match(/^>\s*Target query[^:]*:\s*(.*)$/m) || [, ''])[1].trim();
  const question = (tq.match(/"([^"]+)"/) || [, ''])[1].trim();
  const category = cap(tq.split(/,?\s*"/)[0].trim());
  const idea = (md.match(/^>\s*Idea:\s*([a-z0-9-]+)/m) || [])[1] || '';
  return { date, title, category, question, docUrl, file, idea, words: spokenWords(md), blurb: hookBlurb(md), description: descriptionOf(md) };
}
/** Every script under the scripts folder, newest date first, then by title. */
export function collect(root) {
  const out = [];
  const scan = (dir, prefix, kind) => {
    let dates = [];
    try { dates = fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(d.name)).map((d) => d.name); } catch { return; }
    for (const date of dates) {
      for (const f of fs.readdirSync(path.join(dir, date))) {
        if (!f.startsWith(`${prefix} - ${date} - `) || !f.endsWith('.md')) continue;
        const file = path.join(dir, date, f);
        out.push({ ...parseScript(fs.readFileSync(file, 'utf8'), { file, date }), kind });
      }
    }
  };
  scan(root, 'YouTube', 'long');
  scan(path.join(root, 'shorts'), 'Short', 'short');
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}

const longDate = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });

export function renderArchive(items, { theme, wpm = 175, name = '', generated = new Date() } = {}) {
  const cardOf = (s) => {
    const minutes = Math.max(1, Math.round(s.words / wpm));
    const pills = [s.category ? pill(s.category) : '', s.kind === 'short' ? pill('Short') : pill(`${minutes} min read`)].filter(Boolean);
    const href = s.docUrl || pathToFileURL(s.file).href;
    const footer = [
      `<a href="${esc(href)}" rel="noopener">${s.docUrl ? 'Open Doc' : 'Open file'}<span class="visually-hidden"> for ${esc(s.title)}</span></a>`,
      s.description ? copyButton(s.description, 'Copy description') : '',
    ].filter(Boolean).join('');
    return card({
      title: s.title, href, pills,
      meta: s.question ? `Answers: ${s.question}` : '',
      body: s.blurb ? `<p>${esc(s.blurb)}</p>` : '',
      footer,
    });
  };
  const byDate = new Map();
  for (const s of items) { if (!byDate.has(s.date)) byDate.set(s.date, []); byDate.get(s.date).push(s); }
  const sections = [...byDate.entries()].map(([date, list]) => {
    const docs = list.filter((s) => s.docUrl).length;
    return {
      id: `d${date}`, title: longDate(date), count: list.length,
      note: `${list.length} ${list.length === 1 ? 'script' : 'scripts'}${docs ? `, ${docs} in Google Docs` : ''}.`,
      html: list.map(cardOf).join('\n'),
    };
  });
  const total = items.length;
  return renderPage({
    theme,
    title: 'Scripts',
    kicker: name ? `${name}, long form` : 'Long form',
    intro: 'Every teleprompter script, newest first. Open one to read it straight down, or copy its description for the upload.',
    updated: `${total} ${total === 1 ? 'script' : 'scripts'}. Built ${generated.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}.`,
    sections,
    empty: 'No scripts yet. Write one with script-on-demand.mjs or the /scripts command, then build this page again.',
  }).replace('</style>', `.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.grid { align-items: stretch; }
.card { grid-template-rows: auto 1fr auto; }
.card footer { justify-content: space-between; }
</style>`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || argv[0] !== 'build') { console.log('usage: scripts-archive.mjs build --client <slug> [--out <file.html>] [--json]'); return; }
  const project = await tryProject(argv);
  const st = await openState('scripts', { argv, project });
  const cfg = scriptConfig(project);
  const items = collect(st.dir);
  const out = path.resolve(arg(argv, 'out', path.join(st.dir, 'index.html')));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderArchive(items, { theme: brandTheme(project), wpm: cfg.wpm, name: project?.data?.name || '' }));
  if (argv.includes('--json')) console.log(JSON.stringify(items.map(({ description, ...rest }) => rest), null, 1));
  console.log(`${items.length} scripts across ${new Set(items.map((i) => i.date)).size} date(s). Page: ${out}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}
