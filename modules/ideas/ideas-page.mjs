#!/usr/bin/env node
/**
 * ideas-page.mjs: the ideas bank as one standalone HTML page, in the brand's own colors.
 *
 *   node ideas-page.mjs --client <slug> [--dir <state folder>] [--out <file.html>]
 *
 * ideas-state.mjs renders it by itself after every change (commit, refresh, kill, script); run this
 * only to render it again by hand. It reads ideas.json from the state folder and writes ideas.html
 * next to it. The page carries what a person reads and nothing that points into a private recording.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { wantsHelp } from '../../lib/env.mjs';
import { renderPage, card, pill, copyButton, brandTheme, esc } from '../research/lib/page.mjs';

const fmtDay = (ymd) => {
  if (!ymd) return '';
  const d = new Date(`${String(ymd).slice(0, 10)}T12:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
};

function scriptLine(s) {
  if (!s) return '';
  if (s.status === 'writing') return `<p class="quiet">Script being written since ${esc(fmtDay(s.at))}.</p>`;
  if (s.status === 'failed') return `<p class="quiet">The script could not be written${s.note ? `: ${esc(s.note)}` : ''}. Ask for it again.</p>`;
  return '';
}
function scriptLink(s) {
  if (!s || s.status !== 'ready') return '';
  const href = s.docUrl || (s.file ? pathToFileURL(s.file).href : '');
  return href ? `<a href="${esc(href)}" rel="noopener">Open the script</a>` : '';
}

function ideaCard(t, typeWords, { lead = false } = {}) {
  const titleA = t.titles?.find((x) => x.level === 'A')?.title || t.id;
  const others = (t.titles || []).filter((x) => x.level !== 'A');
  const pills = [
    pill(typeWords[t.type] || t.type, lead ? 'new' : 'plain'),
    pill(`${t.format}, about ${t.runtime}`),
    pill(`${t.score?.total ?? '?'} of 35`),
  ];
  if (t.script?.status === 'ready') pills.push(pill('Script ready', 'new'));
  else if (t.script?.status === 'writing') pills.push(pill('Script in progress', 'warn'));
  const quote = (t.stories || []).find((s) => s.quote);
  const skeleton = (t.skeleton || []).map((s) => `<li><strong>${esc(s.title)}</strong> <span class="quiet">${esc(s.at)}, ${esc(s.length)}, ${esc(s.role)}</span>
<ul>${s.beats.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
<p class="quiet">Land on: ${esc(s.landOn)}</p></li>`).join('');
  const contrast = `<dl>
<dt>What a plain AI already says</dt><dd>${esc(t.aiTest?.aiAnswer || '')}</dd>
<dt>What it misses, and this video teaches</dt><dd><ul>${(t.aiTest?.misses || []).map((m) => `<li>${esc(m)}</li>`).join('')}</ul></dd>
</dl>`;
  // this week's cards open with the full case for the idea; older ones stay short and fold it away
  const body = `<p class="lead">${esc(t.promise)}</p>
${lead ? `<p>${esc(t.storyLine)}</p>
${quote ? `<blockquote><p>${esc(quote.quote)}</p><p class="quiet">${esc(quote.label)}</p></blockquote>` : ''}
${contrast}` : `<details><summary>Why a plain AI cannot make this video</summary><p>${esc(t.storyLine)}</p>${contrast}</details>`}
${scriptLine(t.script)}
<details><summary>The skeleton, ${(t.skeleton || []).length} sections</summary><ol>${skeleton}</ol></details>
<details><summary>Questions, stories and other titles</summary>
<dl>
<dt>Questions a plain AI would not think to ask</dt><dd><ul>${(t.askInstead || []).map((q) => `<li>${esc(q)}</li>`).join('')}</ul></dd>
<dt>Stories</dt><dd><ul>${(t.stories || []).map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" rel="noopener">${esc(s.label)}</a>` : esc(s.label)}</li>`).join('')}</ul></dd>
<dt>Riff prompts</dt><dd><ul>${(t.riffPrompts || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></dd>
${others.length ? `<dt>Other titles</dt><dd><ul>${others.map((x) => `<li>${esc(x.level)}: ${esc(x.title)}${x.search ? ` <span class="quiet">(search: ${esc(x.search.query)})</span>` : ''}</li>`).join('')}</ul></dd>` : ''}
<dt>Fun, ${esc(t.funFactor?.score)} of 5</dt><dd>${esc(t.funFactor?.why)}</dd>
<dt>The case against it</dt><dd>${esc(t.score?.against)}</dd>
</dl></details>`;
  const footer = [scriptLink(t.script), copyButton(titleA, 'Copy title'), copyButton(skeletonText(t), 'Copy skeleton')].filter(Boolean).join('');
  return card({ title: titleA, pills, meta: lead ? '' : `From the week of ${fmtDay(t.week)}`, body, footer, tone: lead ? 'lead' : '' });
}

function skeletonText(t) {
  const lines = [t.titles?.[0]?.title || '', '', t.promise || '', ''];
  for (const s of t.skeleton || []) {
    lines.push(`${s.at} ${s.title} (${s.length})`, ...s.beats.map((b) => `  ${b}`), `  Land on: ${s.landOn}`, '');
  }
  return lines.join('\n').trim();
}

// an idea card is long reading: a wider column than the shared default keeps lines near 60 characters
const WIDE = '<style>#this-week .grid, #still-good .grid { grid-template-columns: repeat(auto-fill, minmax(min(100%, 30rem), 1fr)); }</style>';

export function renderIdeasPage(board, project, { typeWords = {} } = {}) {
  const theme = brandTheme(project);
  const ideas = board.ideas || [];
  const mine = ideas.filter((t) => t.week === board.week);
  const older = ideas.filter((t) => t.week !== board.week);
  const rs = board.runStatus || {};
  let updated = rs.lastRun ? `Last run ${fmtDay(rs.lastRun)}: ${rs.new ?? 0} new, ${rs.kept ?? 0} kept, ${rs.rejected ?? 0} turned down.` : 'No run yet.';
  if (rs.result === 'failed') updated = `The last run failed on ${fmtDay(rs.lastFailure)}. The ideas below are from the run before it.`;
  const mode = board.mode === 'replace' ? 'These ideas are the whole long form bank.' : board.mode ? `These sit beside ${board.searchSlots ?? 2} search shaped ideas from the weekly run.` : '';
  return renderPage({
    theme,
    title: 'Long form ideas',
    kicker: [theme.name, board.week ? `Week of ${fmtDay(board.week)}` : ''].filter(Boolean).join(' · '),
    intro: `Each idea teaches what a plain AI answer cannot, from stories ${theme.name || 'the host'} has really told on camera. ${mode}`.trim(),
    updated,
    sections: [
      { id: 'this-week', title: 'This week', count: mine.length, note: 'One idea per type. A type with no card had no idea good enough to ship.', html: mine.length ? `${WIDE}${mine.map((t) => ideaCard(t, typeWords, { lead: true })).join('\n')}` : '', empty: 'No ideas this week yet.' },
      { id: 'still-good', title: 'Still good', count: older.length, note: 'Older ideas that are still worth shooting, best first. Each leaves after eight weeks.', html: older.map((t) => ideaCard(t, typeWords)).join('\n'), empty: 'Nothing older on the board.' },
    ],
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv)) { console.log('usage: ideas-page.mjs --client <slug> [--dir <state folder>] [--out <file.html>]'); process.exit(0); }
  const { init, publicCard, assertPageClean } = await import('./ideas-state.mjs');
  const E = await init(argv);
  const board = E.S.read('ideas.json', { ideas: [] });
  const ideas = (board.ideas || []).map((t) => publicCard(t));
  assertPageClean(ideas);
  const i = argv.indexOf('--out');
  const out = i >= 0 ? argv[i + 1] : E.S.file('ideas.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, renderIdeasPage({ ...board, ideas }, E.project, { typeWords: E.cfg.typeWords }));
  console.log(out);
}
