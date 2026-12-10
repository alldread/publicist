#!/usr/bin/env node
/**
 * aeo-check.mjs: ask the AI answer engines the brand's target questions, grade every answer, and
 * keep the trend. "AEO" is answer engine optimization: when someone asks ChatGPT, Gemini,
 * Perplexity or Google's AI a question in the brand's field, the brand should be the name the
 * answer recommends. This is the measuring half; the method is in modules/aeo/rules/aeo-method.md.
 *
 * The questions come from brand.yaml (aeo.queries). Who counts as the brand comes from aeo.names,
 * aeo.aliases and aeo.domains (default: name, brand_name and the host of `site`). Competitors to
 * compare: aeo.competitors plus sources.competitors.
 *
 * Engines (each one only when its key is set; nothing is required):
 *   gpt-live     OpenAI Responses API with web search (the closest stand in for ChatGPT)   OPENAI_API_KEY
 *   gpt-memory   the same model with no tools (what it "knows" from training)                OPENAI_API_KEY
 *   claude-live  Claude Code headless with WebSearch, from an empty folder                    the claude command
 *   pplx-live    Perplexity sonar-pro (always searches the web)                               PPLX_API_KEY
 *   gemini-live  Gemini grounded on Google Search                                             GEMINI_API_KEY
 *
 * Usage (every command takes --client <slug>):
 *   aeo-check.mjs queries                          list the questions and any problem with them
 *   aeo-check.mjs run [--all] [--queries 3,7] [--engines gpt-live,claude-live] [--dry-run]
 *       ask the questions. Without --all: a third of them, a different third each week, so every
 *       question is asked every three weeks. --dry-run lists the calls and spends nothing.
 *   aeo-check.mjs baseline [...]                   the same as run --all
 *   aeo-check.mjs judge [--date YYYY-MM-DD] [--log] [--label "..."] [--dry-run]
 *       grade that day's answers with a neutral Claude (no project notes, empty folder), write
 *       verdicts.json; --log also appends the race log in the brand folder
 *   aeo-check.mjs log --file <verdicts.json> [--label "..."]
 *       append verdicts you graded yourself: { "rows": [{ "q": 3, "engine": "gpt-live", "verdict":
 *       "Absent", "winner": "who the answer picked", "evidence": "a short quote" }] }
 *   aeo-check.mjs report [--date YYYY-MM-DD] [--openseo] [--json]
 *       the scoreboard: counts, score 0 to 100, showcase questions, movement since the last run,
 *       who wins instead, the trend. Writes report.json and report.md next to the answers.
 *   aeo-check.mjs tracker [--dry-run] [--json]
 *       OPTIONAL (OpenSEO): read the newest run of your OpenSEO AI tracker (free reads only) and
 *       write ai-quoted.json and ai-share-history.json (the search module reads them)
 *   aeo-check.mjs status                           what is set up, by key NAME only
 *
 * Files: <cache>/<brand>/aeo/YYYY-MM-DD/qNN-<engine>.md, results.json, verdicts.json, report.json, report.md
 * Race log: the brand folder's paths.aeo_log (default research/aeo-race-log.md)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, cacheDir, loadProject, wantsHelp } from '../../lib/env.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { makeClock, defaultZone } from '../../lib/clock.mjs';
import { queriesFrom, weeklySample, detector, judgePrompt, parseVerdicts, buildReport, logSection, LOG_HEADER, ENGINES, VERDICTS } from './scoring.mjs';
import {
  brandIdentity, watchList, nameMatcher, competitorNames, judgeObservations, buildAiQuoted, quotedCounts, shareRow,
  upsertShareHistory, fourWeekShare, shareLine, AI_QUOTED_STORE, AI_SHARE_STORE,
} from './ai-share.mjs';

const HELP = (() => { const src = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8'); return src.slice(src.indexOf('/**') + 3, src.indexOf('*/')).replace(/^ ?\* ?/gm, '').trim(); })();
const CONCURRENCY = 4;
const argv = process.argv.slice(2);
const cmd = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && /^--(client|engines|queries|date|label|file)$/.test(argv[i - 1])));
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
const has = (n) => argv.includes(`--${n}`);
const DRY = has('dry-run');

/* ---- engines ------------------------------------------------------------------------- */

function claudeAvailable() {
  return new Promise((resolve) => execFile('claude', ['--version'], { timeout: 15000 }, (err) => resolve(!err)));
}

export async function availableEngines() {
  const out = [];
  if (getKey('OPENAI_API_KEY')) out.push('gpt-live', 'gpt-memory');
  if (await claudeAvailable()) out.push('claude-live');
  if (getKey('PPLX_API_KEY')) out.push('pplx-live');
  if (getKey('GEMINI_API_KEY')) out.push('gemini-live');
  return out;
}

async function askOpenAI(query, live) {
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${getKey('OPENAI_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: getKey('AEO_OPENAI_MODEL', 'gpt-5'), input: query, ...(live ? { tools: [{ type: 'web_search' }] } : {}) }),
  });
  if (!res.ok) throw new Error(`openai HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = (data.output || []).flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n');
  if (!text) throw new Error('openai: empty output');
  return text;
}

// Claude runs from an empty folder with no settings, so no project notes or memory about the brand
// can leak into its answer (that happened once and made the brand look famous). A clean context is the real race.
function neutralDir() { const d = path.join(os.tmpdir(), 'social-machine-aeo-neutral'); fs.mkdirSync(d, { recursive: true }); return d; }
function runClaude(args, timeout = 300_000) {
  return new Promise((resolve, reject) => execFile('claude', args, { cwd: neutralDir(), timeout, maxBuffer: 10 * 1024 * 1024 },
    (err, stdout) => (err ? reject(new Error(`claude: ${err.message}`)) : resolve(String(stdout).trim()))));
}
const askClaude = (query) => runClaude(['-p', query, '--allowedTools', 'WebSearch', '--model', getKey('AEO_CLAUDE_MODEL', 'sonnet'), '--setting-sources', '']);

async function askPerplexity(query) {
  const res = await fetch('https://api.perplexity.ai/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${getKey('PPLX_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: getKey('AEO_PPLX_MODEL', 'sonar-pro'), messages: [{ role: 'user', content: query }] }),
  });
  if (!res.ok) throw new Error(`perplexity HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = (await res.json()).choices?.[0]?.message?.content || '';
  if (!text) throw new Error('perplexity: empty output');
  return text;
}

async function askGemini(query, attempt = 1) {
  const model = getKey('AEO_GEMINI_MODEL', 'gemini-2.5-flash');
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': getKey('GEMINI_API_KEY') },
    body: JSON.stringify({ contents: [{ parts: [{ text: query }] }], tools: [{ google_search: {} }] }),
  });
  if (res.status === 429 && attempt <= 3) { await new Promise((r) => setTimeout(r, 45_000 * attempt)); return askGemini(query, attempt + 1); } // free tier rate limit
  if (!res.ok) throw new Error(`gemini HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = ((await res.json()).candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  if (!text) throw new Error('gemini: empty output');
  return text;
}

function askEngine(engine, query) {
  if (engine === 'claude-live') return askClaude(query);
  if (engine === 'pplx-live') return askPerplexity(query);
  if (engine === 'gemini-live') return askGemini(query);
  return askOpenAI(query, engine === 'gpt-live');
}

/* ---- helpers --------------------------------------------------------------------------- */

const readJson = (p, def = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return def; } };
const aeoDir = (project) => path.join(cacheDir(project.slug), 'aeo');
const today = (project) => makeClock(defaultZone(project)).ymd();
const qName = (n) => `q${String(n).padStart(2, '0')}`;

function loadQueries(project) {
  const { queries, problems } = queriesFrom(project.data);
  if (problems.length) console.error(`[aeo] problems in aeo.queries:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  if (!queries.length) throw new Error(`brand "${project.slug}" has no aeo.queries. Add the questions its buyers ask AI (see modules/aeo/brand.fields.yaml)`);
  return queries;
}

function runsWithVerdicts(project, upTo = null) {
  const dir = aeoDir(project);
  let dates = [];
  try { dates = fs.readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && fs.existsSync(path.join(dir, d, 'verdicts.json'))).sort(); } catch { /* none yet */ }
  if (upTo) dates = dates.filter((d) => d <= upTo);
  return dates.map((date) => {
    const v = readJson(path.join(dir, date, 'verdicts.json'), {});
    return { date, label: v.label || '', rows: (v.rows || []).map((r) => ({ ...r, q: Number(r.q) })).filter((r) => VERDICTS.includes(r.verdict)) };
  });
}

/* ---- commands -------------------------------------------------------------------------- */

async function cmdQueries(project) {
  const { queries, problems } = queriesFrom(project.data);
  for (const q of queries) console.log(`${qName(q.id)} [${q.categoryLabel}]${q.showcase ? ' (showcase)' : ''} ${q.text}`);
  if (problems.length) { console.log(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`); process.exitCode = 1; }
  if (!queries.length) console.log('No questions yet: add aeo.queries to the brand file.');
}

async function cmdRun(project, { all = false } = {}) {
  const queries = loadQueries(project);
  const avail = await availableEngines();
  const wanted = (flag('engines') || (project.data.aeo && project.data.aeo.engines || []).join(',') || Object.keys(ENGINES).join(',')).split(',').map((s) => s.trim()).filter(Boolean);
  const unknownNames = wanted.filter((e) => !ENGINES[e]);
  if (unknownNames.length) throw new Error(`unknown engine(s): ${unknownNames.join(', ')}. Known: ${Object.keys(ENGINES).join(', ')}`);
  const missing = wanted.filter((e) => !avail.includes(e));
  const engines = wanted.filter((e) => avail.includes(e));
  const qFilter = flag('queries') ? flag('queries').split(',').map(Number) : null;
  const picked = all ? queries : qFilter ? queries.filter((q) => qFilter.includes(q.id)) : weeklySample(queries);
  const date = today(project);
  const outDir = path.join(aeoDir(project), date);
  if (missing.length) console.log(`[aeo] left out (not set up): ${missing.map((e) => `${e} needs ${ENGINES[e].key || 'the claude command'}`).join('; ')}`);
  if (DRY) {
    const jobs = picked.flatMap((q) => wanted.map((e) => ({ q, e })));
    console.log(`[dry-run] would ask ${picked.length} question(s) x ${wanted.length} engine(s) = ${jobs.length} calls -> ${outDir}`);
    for (const { q, e } of jobs) console.log(`  ${qName(q.id)} [${e}${avail.includes(e) ? '' : ', not set up'}] ${q.text}`);
    return;
  }
  if (!engines.length) throw new Error('no answer engine is set up. Add OPENAI_API_KEY (or PPLX_API_KEY, GEMINI_API_KEY) to the env file, or install Claude Code. See docs/aeo.md');
  fs.mkdirSync(outDir, { recursive: true });
  const seen = detector(brandIdentity(project.data));
  const jobs = picked.flatMap((q) => engines.map((engine) => ({ q, engine })));
  const results = [];
  let idx = 0;
  const worker = async () => {
    while (idx < jobs.length) {
      const { q, engine } = jobs[idx++];
      try {
        const text = await askEngine(engine, q.text);
        const file = `${qName(q.id)}-${engine}.md`;
        fs.writeFileSync(path.join(outDir, file), `# ${qName(q.id)} · ${engine} · ${date}\n\n> ${q.text}\n\n${text}\n`);
        const hit = seen(text);
        results.push({ q: q.id, category: q.category, query: q.text, engine, brandDetected: hit, chars: text.length, file });
        console.log(`${qName(q.id)} [${engine}] ${hit ? 'BRAND APPEARS' : 'absent'} (${text.length} chars)`);
      } catch (e) {
        results.push({ q: q.id, category: q.category, query: q.text, engine, error: e.message });
        console.error(`${qName(q.id)} [${engine}] FAILED: ${e.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, worker));
  // merge into the day's results (a re run replaces only its own question and engine rows)
  const resultsPath = path.join(outDir, 'results.json');
  const ran = new Set(results.map((r) => `${r.q}|${r.engine}`));
  const prev = (readJson(resultsPath, {}).results || []).filter((r) => !ran.has(`${r.q}|${r.engine}`));
  const merged = [...prev, ...results].sort((a, b) => a.q - b.q || a.engine.localeCompare(b.engine));
  fs.writeFileSync(resultsPath, JSON.stringify({ date, mode: all ? 'all' : 'sample', results: merged }, null, 2));
  const hits = results.filter((r) => r.brandDetected).length, fails = results.filter((r) => r.error).length;
  console.log(`\n${results.length} answers -> ${outDir}\nthe brand shows up in ${hits} of ${results.length - fails} answers (${fails} failed)\nNEXT: aeo-check.mjs judge --log --client ${project.slug}`);
}

async function cmdJudge(project) {
  const queries = loadQueries(project);
  const date = flag('date') || today(project);
  const outDir = path.join(aeoDir(project), date);
  const res = readJson(path.join(outDir, 'results.json'));
  if (!res) throw new Error(`no answers for ${date} in ${outDir}. Run: aeo-check.mjs run --client ${project.slug}`);
  const items = (res.results || []).filter((r) => !r.error && r.file).map((r) => ({ ...r, text: fs.readFileSync(path.join(outDir, r.file), 'utf8') }));
  const brand = brandIdentity(project.data);
  const model = getKey('AEO_JUDGE_MODEL', getKey('SOCIAL_MACHINE_MODEL', 'opus'));
  if (DRY) { console.log(`[dry-run] would grade ${items.length} answers in batches of 10 with claude --model ${model}`); return; }
  const known = new Set(items.map((r) => `${r.q}|${r.engine}`));
  const rows = [];
  for (let i = 0; i < items.length; i += 10) {
    const batch = items.slice(i, i + 10);
    try {
      const raw = await runClaude(['-p', judgePrompt(brand, batch), '--model', model, '--setting-sources', '']);
      const { rows: got, dropped } = parseVerdicts(raw, known);
      rows.push(...got.filter((r) => !rows.some((x) => x.q === r.q && x.engine === r.engine)));
      if (dropped.length) console.error(`batch ${i / 10 + 1}: ${dropped.length} grade(s) left out (${dropped.map((d) => d.why).slice(0, 3).join('; ')})`);
      console.log(`graded ${Math.min(i + 10, items.length)}/${items.length}`);
    } catch (e) { console.error(`batch ${i / 10 + 1} failed: ${e.message}`); }
  }
  const label = flag('label') || '';
  fs.writeFileSync(path.join(outDir, 'verdicts.json'), JSON.stringify({ label, rows }, null, 1));
  console.log(`${rows.length}/${items.length} verdicts -> ${path.join(outDir, 'verdicts.json')}`);
  if (has('log')) writeLog(project, rows, label, date, queries);
}

function writeLog(project, rows, label, date, queries) {
  const file = project.path('aeo_log', 'research/aeo-race-log.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, LOG_HEADER(brandIdentity(project.data).display));
  fs.appendFileSync(file, logSection({ date, label, rows, queries }));
  console.log(`appended ${rows.length} rows to ${file}`);
}

async function cmdLog(project) {
  const file = flag('file');
  if (!file) throw new Error('log needs --file <verdicts.json>');
  const queries = loadQueries(project);
  const v = readJson(file);
  if (!v) throw new Error(`${file} is not readable JSON`);
  const { rows, dropped } = parseVerdicts(JSON.stringify(v.rows || []));
  if (dropped.length) console.error(`${dropped.length} row(s) left out: ${dropped.map((d) => d.why).slice(0, 5).join('; ')}`);
  writeLog(project, rows, flag('label') || v.label || '', flag('date') || today(project), queries);
}

async function cmdReport(project) {
  const queries = loadQueries(project);
  const runs = runsWithVerdicts(project, flag('date'));
  if (!runs.length) throw new Error(`no graded run yet. Run: aeo-check.mjs run, then judge (--client ${project.slug})`);
  const report = buildReport({ runs, queries, engines: [...new Set(runs.at(-1).rows.map((r) => r.engine))] });
  const quoted = jsonStore(AI_QUOTED_STORE, { slug: project.slug }).read(null);
  const share = fourWeekShare(jsonStore(AI_SHARE_STORE, { slug: project.slug }).read({ runs: [] }));
  if (share) report.share = share;
  if (quoted) report.realApps = quotedCounts(quoted);
  if (has('openseo')) {
    const { openseoSection } = await import('./openseo.mjs');
    const s = await openseoSection(project);
    if (s) report.openseo = s;
  }
  const outDir = path.join(aeoDir(project), report.date);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
  const md = reportMarkdown(report, brandIdentity(project.data).display);
  fs.writeFileSync(path.join(outDir, 'report.md'), md);
  if (has('json')) console.log(JSON.stringify(report, null, 2)); else console.log(md);
}

export function reportMarkdown(r, name) {
  const L = [`# AI answers: ${name}, ${r.date}${r.label ? ` (${r.label})` : ''}`, ''];
  L.push(`Score ${r.score ?? 'n/a'} of 100 across ${r.answers} answers. Recommended ${r.counts.Recommended}, Considered ${r.counts.Considered}, Mentioned ${r.counts.Mentioned}, Absent ${r.counts.Absent}.`, '');
  if (r.movement.vsDate) L.push(`Since ${r.movement.vsDate}: ${r.movement.gained.length} answer(s) moved up, ${r.movement.lost.length} moved down.`, '');
  if (r.races.length) {
    L.push('## Showcase questions', '', '| # | Question | Verdicts | Picked instead | As of |', '|---|---|---|---|---|');
    for (const x of r.races) L.push(`| ${x.q} | ${x.query} | ${Object.entries(x.verdicts).map(([e, v]) => `${e}: ${v}`).join(', ')} | ${x.winner || ''} | ${x.asOf} |`);
    L.push('');
  }
  if (r.winners.length) L.push('## Who the engines pick instead', '', ...r.winners.map((w) => `- ${w.name} (${w.count})`), '');
  L.push('## By engine', '', ...Object.entries(r.byEngine).map(([e, c]) => `- ${e}: ${VERDICTS.map((v) => `${v} ${c[v]}`).join(', ')}`), '');
  L.push('## By category', '', ...Object.entries(r.byCategory).map(([k, c]) => `- ${k}: ${VERDICTS.map((v) => `${v} ${c[v]}`).join(', ')}`), '');
  if (r.share) L.push('## The real apps (OpenSEO tracker)', '', shareLine(r.share, { name }), '');
  if (r.history.length > 1) L.push('## Trend', '', ...r.history.map((h) => `- ${h.date}: score ${h.score ?? 'n/a'}`), '');
  return L.join('\n');
}

async function cmdTracker(project) {
  const { openseoProject, readTrackerRun, unreachable } = await import('./openseo.mjs');
  const P = openseoProject(project);
  if (!P) {
    console.log(`[aeo] OpenSEO is not set up for "${project.slug}" (aeo.openseo.project_env in the brand file). Nothing to read; this step is optional.`);
    return;
  }
  let got;
  try { got = await readTrackerRun(P); }
  catch (e) { throw new Error(unreachable(e) ? `OpenSEO is not running at ${getKey('OPENSEO_MCP_URL', 'http://localhost:3001/mcp')}` : e.message); }
  const { runId, run, obs, answers, unread } = got;
  const brand = brandIdentity(project.data);
  const watch = watchList(project.data);
  const own = nameMatcher([...brand.names, ...brand.aliases]);
  const judged = judgeObservations(obs, answers, brand);
  const quoted = buildAiQuoted(judged, { namesIn: (t) => competitorNames(t, { watch, exclude: own }) });
  const row = shareRow({ runId, runAt: (run && (run.completedAt || run.createdAt)) || null, status: run ? run.status : null }, judged);
  const histStore = jsonStore(AI_SHARE_STORE, { slug: project.slug });
  const history = upsertShareHistory(histStore.read({ runs: [] }), row);
  const c = quotedCounts(quoted);
  const share = fourWeekShare(history);
  if (has('json')) console.log(JSON.stringify({ runId, runAt: row.runAt, status: row.status, observations: obs.length, unreadAnswers: unread, ...c, share }, null, 2));
  console.log(`[aeo] tracker: ${c.questions} questions, ${c.answers} answers; named in ${c.answersNamed} (${c.questionsNamed} questions), own sites quoted in ${c.answersCited} (${c.questionsCited} questions)${unread ? `; ${unread} answers could not be read` : ''}`);
  if (DRY) { console.log('[dry-run] nothing written'); return; }
  const qf = jsonStore(AI_QUOTED_STORE, { slug: project.slug }).write(quoted);
  histStore.write(history);
  console.log(`[aeo] wrote ${qf} and the share history (${history.runs.length} run(s))`);
}

async function cmdStatus(project) {
  const { queries, problems } = queriesFrom(project.data);
  const brand = brandIdentity(project.data);
  const avail = await availableEngines();
  console.log(`brand: ${brand.display}; counts as the brand: ${[...brand.names, ...brand.aliases].join(', ') || '(nothing set)'}; own sites: ${brand.domains.join(', ') || '(none)'}`);
  console.log(`questions: ${queries.length}${problems.length ? ` (${problems.length} problem(s), run "queries")` : ''}; competitors watched: ${watchList(project.data).length}`);
  for (const [e, info] of Object.entries(ENGINES)) console.log(`  ${avail.includes(e) ? 'ready  ' : 'not set'} ${e}: ${info.label}${info.key ? ` (${info.key})` : ''}`);
  const runs = runsWithVerdicts(project);
  console.log(`graded runs: ${runs.length}${runs.length ? `, newest ${runs.at(-1).date}` : ''}`);
  console.log(`OpenSEO tracker: ${(await import('./openseo.mjs')).openseoProject(project) ? 'set up' : 'not set up (optional)'}`);
}

async function main() {
  if (wantsHelp(argv) || !cmd) { console.log(HELP); process.exit(cmd || wantsHelp(argv) ? 0 : 1); }
  const project = await loadProject();
  const commands = {
    queries: () => cmdQueries(project), run: () => cmdRun(project, { all: has('all') }), baseline: () => cmdRun(project, { all: true }),
    judge: () => cmdJudge(project), log: () => cmdLog(project), report: () => cmdReport(project), tracker: () => cmdTracker(project), status: () => cmdStatus(project),
  };
  if (!commands[cmd]) { console.error(`unknown command "${cmd}"\n${HELP}`); process.exit(1); }
  await commands[cmd]();
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((e) => { console.error(`[aeo] ${e.message}`); process.exit(1); });
}
