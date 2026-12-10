#!/usr/bin/env node
/**
 * scripts-upload.mjs: the checks every batch of long form scripts passes, and the optional Google
 * Doc upload (a teleprompter formatted Doc per script, its link written back into the .md).
 *
 * Checks (local, free, run them as often as you like):
 *   scripts-upload.mjs length  --date <YYYY-MM-DD> --client <slug> [--wpm 175]
 *        spoken words and minutes per script, THIN or LONG flags for a 10 to 15 minute video
 *   scripts-upload.mjs overlap --date <YYYY-MM-DD> --client <slug> [--against <YYYY-MM-DD>]
 *        copied passages between scripts of a batch: FAIL on a shared run of 12+ words,
 *        WARN above 8% shared 8 word runs. The canonical intro is the one passage allowed to repeat.
 *
 * Upload (outbound, so it is OFF by default):
 *   scripts-upload.mjs upload --date <YYYY-MM-DD> --client <slug> [--file "<name>.md"] [--upload]
 *   scripts-upload.mjs update --date <YYYY-MM-DD> --client <slug> [--only "<words>"] [--upload]
 *        A real upload needs BOTH scripts.docs.enabled: true in brand.yaml AND --upload. Without both
 *        it prints what it would do and changes nothing. It uses the `gws` command line tool
 *        (Google Workspace, signed in as the owner). The Docs stay private to the owner unless
 *        scripts.docs.share is "reader" or "writer" (anyone with the link).
 *
 * Scripts live in <paths.scripts>/<date>/ named "YouTube - <date> - <Short Title>.md" (with --shorts:
 * <paths.scripts>/shorts/<date>/ named "Short - <date> - <Title>.md").
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { getKey, wantsHelp } from '../../lib/env.mjs';
import { openState, tryProject, arg } from '../research/lib/state.mjs';
import { scriptConfig, spokenText, spokenWords, lengthBand, NOTE_LINE } from './script-rules.mjs';

export { spokenText, spokenWords };
const execFileP = promisify(execFile);
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DOC_MIME = 'application/vnd.google-apps.document';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const stripStars = (s) => s.replace(/\*\*/g, '');

/** Teleprompter HTML: the full read large and dark at the top, the skeleton small and grey at the bottom. */
export function mdToHtml(md, title, { accent = '#b0431e' } = {}) {
  const FONT = "'Source Sans 3','Source Sans Pro',Calibri,sans-serif";
  const S = {
    title: `font-family:${FONT};font-size:24pt;font-weight:700;color:#111;margin:0 0 2px`,
    sub: `font-family:${FONT};font-size:12pt;color:#777;margin:0 0 4px`,
    sec: `font-family:${FONT};font-size:20pt;font-weight:700;color:${accent};margin:24px 0 6px`,
    full: `font-family:${FONT};font-size:16pt;line-height:1.6;color:#111;margin:11px 0`,
    norm: `font-family:${FONT};font-size:14pt;line-height:1.55;color:#222;margin:9px 0`,
    skel: `font-family:${FONT};font-size:13pt;line-height:1.5;color:#333;margin:5px 0`,
    label: `font-family:${FONT};font-size:11pt;font-weight:700;letter-spacing:.5px;text-transform:uppercase;color:#7a6a4a;margin:13px 0 2px`,
    note: `font-family:${FONT};font-size:11.5pt;color:#888;margin:6px 0`,
    nhdr: `font-family:${FONT};font-size:13pt;font-weight:700;color:#999;margin:24px 0 4px`,
    skelhdr: `font-family:${FONT};font-size:16pt;font-weight:700;letter-spacing:.5px;color:#999;margin:26px 0 6px`,
    hr: 'border:none;border-top:2px solid #e3d9c4;margin:8px 0 0',
  };
  const isNew = /^##\s+SKELETON/mi.test(md);
  const out = [];
  let full = false, inList = false, skip = false, notes = false, skel = false;
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false; } };
  const openList = () => { if (!inList) { out.push('<ul style="margin:4px 0 6px 22px;padding:0">'); inList = true; } };
  for (const raw of String(md).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { closeList(); continue; }
    let m;
    if ((m = line.match(/^#\s+(.*)/))) { closeList(); skip = notes = full = skel = false; out.push(`<h1 style="${S.title}">${esc(m[1])}</h1>`); continue; }
    if ((m = line.match(/^##\s+(.*)/))) {
      closeList(); full = notes = skel = false;
      const h = m[1];
      if (/^Platform|^Format|^Status/i.test(h)) { skip = true; continue; }
      skip = false;
      if (/^SKELETON/i.test(h)) { skel = true; out.push(`<hr style="${S.hr}">`, `<p style="${S.skelhdr}">${esc(h)}</p>`); continue; }
      if (/^HOOK|^SECTION|^CLOSE/i.test(h)) { out.push(`<hr style="${S.hr}">`, `<h2 style="${S.sec}">${esc(h)}</h2>`); if (/^HOOK|^CLOSE/i.test(h) || (isNew && /^SECTION/i.test(h))) full = true; continue; }
      if (/^Editor Notes/i.test(h)) { notes = true; out.push(`<p style="${S.nhdr}">${esc(h)}</p>`); continue; }
      out.push(`<p style="${S.nhdr}">${esc(h)}</p>`); continue;
    }
    if (skip) continue;
    if ((m = line.match(/^###\s+(.*)/))) { closeList(); out.push(`<p style="${S.label}">${esc(stripStars(m[1]))}</p>`); continue; }
    if (/^---+$/.test(line)) { closeList(); continue; }
    if ((m = line.match(/^>\s*Target query[^:]*:\s*(.*)/i))) { out.push(`<p style="${S.sub}">Target: ${esc(m[1])}</p>`); continue; }
    if (/^>\s?/.test(line)) continue;
    if (/^#\w/.test(line)) continue;
    if (/^\*\*Or read it \(full script\):\*\*/i.test(line)) { closeList(); full = true; out.push(`<p style="${S.label}">Full script (read this)</p>`); continue; }
    if (/^\*\*Riff this \(skeleton\):\*\*/i.test(line)) { closeList(); full = false; out.push(`<p style="${S.label}">Riff this (skeleton)</p>`); continue; }
    if ((m = line.match(/^\*\*Transition \(read as written\):\*\*\s*(.*)/i))) { closeList(); full = true; out.push(`<p style="${S.full}">${esc(stripStars(m[1]))}</p>`); continue; }
    if ((m = line.match(/^\*\*(.+?):\*\*\s*(.*)/))) { closeList(); out.push(`<p style="${S.norm}"><b>${esc(m[1])}:</b> ${esc(stripStars(m[2]))}</p>`); continue; }
    if (NOTE_LINE.test(line.trim())) { closeList(); out.push(`<p style="${S.note}">${esc(line)}</p>`); continue; }
    if ((m = line.match(/^\s*-\s+(.*)/))) {
      if (/^\[[ x]\]/.test(m[1])) continue;
      openList();
      out.push(`<li style="${notes ? S.note : S.skel}">${esc(stripStars(m[1]))}</li>`);
      continue;
    }
    closeList();
    out.push(`<p style="${full ? S.full : (notes ? S.note : (skel ? S.skel : S.norm))}">${esc(stripStars(line))}</p>`);
  }
  closeList();
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head>`
    + `<body style="font-family:${FONT};max-width:780px;margin:0 auto;padding:0 8px">${out.join('\n')}</body></html>`;
}

export function metaOf(md) {
  const title = (md.match(/^#\s+(.*)/m) || [, ''])[1].trim();
  const tq = (md.match(/^>\s*Target query[^:]*:\s*(.*)/m) || [, ''])[1].trim();
  return { title, targetQuery: tq };
}

// ------------------------------------------------------------------ overlap

export function normWords(s) { return (String(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').match(/\S+/g)) || []; }
/** Drop every word for word copy of the canonical intro (the one passage allowed to repeat). */
export function stripIntro(words, intro = '') {
  const iw = normWords(intro);
  if (!iw.length) return words;
  const n = iw.length, joined = iw.join(' ');
  const out = [];
  for (let i = 0; i < words.length;) {
    if (words[i] === iw[0] && words.slice(i, i + n).join(' ') === joined) { i += n; continue; }
    out.push(words[i]); i++;
  }
  return out;
}
/** Two scripts' spoken words: the share of K word runs they have in common, and their longest shared run. */
export function comparePair(a, b, K = 8, RUN = 12) {
  const shingles = (w) => { const s = new Set(); for (let i = 0; i + K <= w.length; i++) s.add(w.slice(i, i + K).join(' ')); return s; };
  const sa = shingles(a.words), sb = shingles(b.words);
  let inter = 0; for (const x of sa) if (sb.has(x)) inter++;
  const pct = Math.round(100 * inter / Math.max(1, Math.min(sa.size, sb.size)));
  const bPos = new Map();
  for (let i = 0; i + RUN <= b.words.length; i++) { const key = b.words.slice(i, i + RUN).join(' '); if (!bPos.has(key)) bPos.set(key, i); }
  let best = { len: 0, text: '' };
  for (let i = 0; i + RUN <= a.words.length; i++) {
    const key = a.words.slice(i, i + RUN).join(' ');
    if (!bPos.has(key)) continue;
    const j = bPos.get(key); let len = RUN;
    while (i + len < a.words.length && j + len < b.words.length && a.words[i + len] === b.words[j + len]) len++;
    if (len > best.len) best = { len, text: a.words.slice(i, i + len).join(' ') };
    i += len - 1;
  }
  return { pct, run: best };
}
/** Every pair in a batch (and against an older batch): FAIL, WARN or ok. */
export function overlapReport(batch, against = [], { K = 8, RUN = 12, WARN_PCT = 8 } = {}) {
  const pairs = [];
  for (let i = 0; i < batch.length; i++) {
    for (let j = i + 1; j < batch.length; j++) pairs.push([batch[i], batch[j]]);
    for (const o of against) pairs.push([batch[i], o]);
  }
  return pairs.map(([a, b]) => {
    const { pct, run } = comparePair(a, b, K, RUN);
    return { a: a.name, b: b.name, pct, run, status: run.len >= RUN ? 'FAIL' : pct > WARN_PCT ? 'WARN' : 'ok' };
  });
}
/** One row per script: spoken words, minutes at the brand's pace, THIN / LONG / ok. */
export function lengthRows(files, wpm = 175) {
  const { thin, long } = lengthBand(wpm);
  return files.map(({ name, md }) => {
    const w = spokenWords(md);
    return { name, words: w, minutes: Number((w / wpm).toFixed(1)), flag: w < thin ? 'THIN' : w > long ? 'LONG' : 'ok' };
  }).sort((a, b) => a.words - b.words);
}

/** May this run talk to Google? Only with scripts.docs.enabled AND --upload, and never with --dry-run. */
export function uploadAllowed(cfg, argv) {
  if (argv.includes('--dry-run')) return { ok: false, why: '--dry-run was given' };
  if (!cfg.docs.enabled) return { ok: false, why: 'scripts.docs.enabled is not true in brand.yaml' };
  if (!argv.includes('--upload')) return { ok: false, why: '--upload was not given' };
  return { ok: true, why: '' };
}

// ------------------------------------------------------------------ the command line

function gwsBin() { return getKey('GWS_BIN', 'gws'); }
function parseGws(stdout) {
  const start = stdout.indexOf('{');
  if (start < 0) throw new Error(`no JSON in gws output: ${stdout.slice(0, 200)}`);
  return JSON.parse(stdout.slice(start));
}
async function gws(args) { const { stdout } = await execFileP(gwsBin(), args, { maxBuffer: 1 << 26 }); return parseGws(stdout); }
const hexToRgb = (hex) => { const h = String(hex).replace('#', ''); const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h; const n = parseInt(f, 16); return Number.isFinite(n) ? { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 } : { red: 0.69, green: 0.26, blue: 0.12 }; };

async function main() {
  const argv = process.argv.slice(2);
  const sub = argv.find((a) => !a.startsWith('--') && !['--date', '--client', '--file', '--wpm', '--against', '--only', '--dir'].includes(argv[argv.indexOf(a) - 1]));
  if (wantsHelp(argv) || !sub) {
    console.log('usage: scripts-upload.mjs length|overlap|upload|update --date <YYYY-MM-DD> --client <slug> [--file <name>] [--upload] [--shorts]\nUploads happen only with scripts.docs.enabled: true in brand.yaml AND --upload.');
    return;
  }
  const project = await tryProject(argv);
  const cfg = scriptConfig(project);
  const st = await openState('scripts', { argv, project });
  const DATE = arg(argv, 'date');
  if (!DATE || !/^\d{4}-\d{2}-\d{2}$/.test(DATE)) { console.error('--date <YYYY-MM-DD> is required'); process.exit(1); }
  const SHORTS = argv.includes('--shorts');
  const dirFor = (date) => (SHORTS ? path.join(st.dir, 'shorts', date) : path.join(st.dir, date));
  const prefixFor = (date) => (SHORTS ? `Short - ${date} - ` : `YouTube - ${date} - `);
  const list = (date) => { try { return fs.readdirSync(dirFor(date)).filter((f) => f.startsWith(prefixFor(date)) && f.endsWith('.md')).sort(); } catch { return []; } };
  const load = (date) => list(date).map((f) => ({ name: f.replace(prefixFor(date), '').replace(/\.md$/, ''), file: f, md: fs.readFileSync(path.join(dirFor(date), f), 'utf8') }));

  if (sub === 'length') {
    const wpm = Number(arg(argv, 'wpm', cfg.wpm)) || 175;
    const files = load(DATE);
    if (!files.length) { console.error(`no scripts named "${prefixFor(DATE)}*.md" in ${dirFor(DATE)}`); process.exit(1); }
    const { thin, long } = lengthBand(wpm);
    console.log(`length at ${wpm} words a minute. A 10 to 15 minute video is about ${Math.round(10 * wpm).toLocaleString('en-US')} to ${Math.round(15 * wpm).toLocaleString('en-US')} spoken words.\n`);
    console.log('words   ~min   flag   script');
    const rows = lengthRows(files, wpm);
    for (const r of rows) console.log(`${String(r.words).padStart(5)}   ${String(r.minutes).padStart(4)}   ${r.flag.padEnd(4)}   ${r.name}`);
    console.log(`\nTHIN under ${thin.toLocaleString('en-US')}, LONG over ${long.toLocaleString('en-US')}. Real runtime runs 10 to 25% over the bare read (riffing, examples, pauses). A count near zero means the SKELETON heading is missing.`);
    if (argv.includes('--json')) console.log(JSON.stringify(rows));
    return;
  }
  if (sub === 'overlap') {
    const prep = (date) => load(date).map((s) => ({ name: s.name, words: stripIntro(normWords(spokenText(s.md)), cfg.intro) }));
    const batch = prep(DATE);
    if (!batch.length) { console.error(`no scripts named "${prefixFor(DATE)}*.md" in ${dirFor(DATE)}`); process.exit(1); }
    const againstDate = arg(argv, 'against');
    const rows = overlapReport(batch, againstDate ? prep(againstDate) : []);
    if (!rows.length) { console.log(`overlap: only one script on ${DATE} and nothing to compare against (use --against <date>).`); return; }
    console.log(`overlap on ${DATE}${againstDate ? ` and against ${againstDate}` : ''}: 8 word runs of spoken text, the canonical intro left out. FAIL = a shared run of 12+ words, WARN above 8%.\n`);
    let fails = 0;
    for (const r of rows) {
      if (r.status === 'FAIL') fails++;
      console.log(`${r.status.padEnd(4)}  ${String(r.pct).padStart(3)}%  ${r.a}  <>  ${r.b}`);
      if (r.status === 'FAIL') console.log(`      shared ${r.run.len} word run: "${r.run.text.split(' ').slice(0, 28).join(' ')}${r.run.len > 28 ? ' ...' : ''}"`);
    }
    console.log(`\n${fails ? `${fails} FAIL pair(s). Rewrite each shared passage from that script's own angle.` : 'No copied passages between scripts.'}`);
    if (fails) process.exitCode = 1;
    return;
  }
  if (sub !== 'upload' && sub !== 'update') { console.error(`unknown command "${sub}"`); process.exit(1); }

  // ---- upload / update: outbound, so gated
  let files = list(DATE);
  const ONLY_FILE = arg(argv, 'file');
  if (ONLY_FILE) {
    if (path.basename(ONLY_FILE) !== ONLY_FILE || !files.includes(ONLY_FILE)) { console.error(`--file must be the name of a "${prefixFor(DATE)}*.md" script in ${dirFor(DATE)}`); process.exit(1); }
    files = [ONLY_FILE];
  }
  const ONLY = arg(argv, 'only');
  if (ONLY) files = files.filter((f) => f.toLowerCase().includes(ONLY.toLowerCase()));
  if (!files.length) { console.error(`no scripts named "${prefixFor(DATE)}*.md" in ${dirFor(DATE)}`); process.exit(1); }
  const folderName = cfg.docs.folder || `${cfg.brand || cfg.name} ${SHORTS ? 'Short' : 'YouTube'} Scripts - ${DATE}`;
  const gate = uploadAllowed(cfg, argv);
  if (!gate.ok) {
    console.log(`DRY RUN (${gate.why}). Nothing was sent to Google.`);
    for (const f of files) console.log(`  would ${sub === 'update' ? 'update the Doc of' : 'upload'}: ${f}`);
    console.log(`  folder: "${folderName}", sharing: ${cfg.docs.share === 'none' ? 'private to the owner' : `anyone with the link (${cfg.docs.share})`}`);
    return;
  }

  const accent = hexToRgb(cfg.accent);
  const share = async (id) => {
    if (cfg.docs.share === 'none') return;
    try { await gws(['drive', 'permissions', 'create', '--params', JSON.stringify({ fileId: id, supportsAllDrives: true }), '--json', JSON.stringify({ role: cfg.docs.share, type: 'anyone' }), '--format', 'json']); }
    catch (e) { console.warn(`  share failed for ${id}: ${e.stderr || e.message}`); }
  };
  // Google's HTML import forces its own fonts and heading styles; set the font and color the section headings
  const format = async (docId) => {
    try {
      const doc = await gws(['docs', 'documents', 'get', '--params', JSON.stringify({ documentId: docId, fields: 'body(content(endIndex,paragraph(paragraphStyle(namedStyleType),elements(startIndex,endIndex))))' }), '--format', 'json']);
      let docEnd = 2; const heads = [];
      for (const c of doc.body?.content || []) {
        if (c.endIndex) docEnd = Math.max(docEnd, c.endIndex);
        const els = c.paragraph?.elements || [];
        if (c.paragraph?.paragraphStyle?.namedStyleType === 'HEADING_2' && els.length) { const s = els[0].startIndex, e = els[els.length - 1].endIndex; if (s != null && e != null && e - 1 > s) heads.push([s, e - 1]); }
      }
      if (docEnd <= 2) return;
      const requests = [
        { updateTextStyle: { range: { startIndex: 1, endIndex: docEnd - 1 }, textStyle: { weightedFontFamily: { fontFamily: 'Source Sans Pro' } }, fields: 'weightedFontFamily' } },
        ...heads.map(([s, e]) => ({ updateTextStyle: { range: { startIndex: s, endIndex: e }, textStyle: { foregroundColor: { color: { rgbColor: accent } }, fontSize: { magnitude: 20, unit: 'PT' }, bold: true }, fields: 'foregroundColor,fontSize,bold' } })),
      ];
      await gws(['docs', 'documents', 'batchUpdate', '--params', JSON.stringify({ documentId: docId }), '--json', JSON.stringify({ requests }), '--format', 'json']);
    } catch (e) { console.warn(`  format failed for ${docId}: ${e.stderr || e.message}`); }
  };
  // gws only uploads files under its working folder, so the temp HTML lives under the current folder
  const tmp = fs.mkdtempSync(path.join(process.cwd(), '.scripts-html-'));
  const results = [];
  try {
    if (sub === 'update') {
      for (const file of files) {
        const md = fs.readFileSync(path.join(dirFor(DATE), file), 'utf8');
        const { title } = metaOf(md);
        const docId = ((md.match(/^>\s*Google Doc:\s*(\S+)/m) || [, ''])[1].match(/\/d\/([a-zA-Z0-9_-]+)/) || [, ''])[1];
        if (!docId) { console.error(`  ${file}: no "> Google Doc:" link to update`); continue; }
        const htmlPath = path.join(tmp, file.replace(/\.md$/, '.html'));
        fs.writeFileSync(htmlPath, mdToHtml(md, title, { accent: cfg.accent }));
        try {
          await gws(['drive', 'files', 'update', '--params', JSON.stringify({ fileId: docId, supportsAllDrives: true, fields: 'id,webViewLink' }), '--upload', htmlPath, '--format', 'json']);
          await format(docId);
          console.log(`  updated ${title}`);
          results.push({ title, file, docId });
        } catch (e) { console.error(`  ${title}: ${e.stderr || e.message}`); }
      }
      console.log(`\nupdated ${results.length}/${files.length} Doc(s) in place (links unchanged)`);
      return;
    }
    const q = `name='${folderName.replace(/'/g, "\\'")}' and mimeType='${FOLDER_MIME}' and trashed=false`;
    const found = await gws(['drive', 'files', 'list', '--params', JSON.stringify({ q, pageSize: 1, fields: 'files(id,name,webViewLink)' }), '--format', 'json']);
    const folder = found.files?.[0] || await gws(['drive', 'files', 'create', '--json', JSON.stringify({ name: folderName, mimeType: FOLDER_MIME }), '--params', JSON.stringify({ fields: 'id,name,webViewLink', supportsAllDrives: true }), '--format', 'json']);
    await share(folder.id);
    for (const file of files) {
      const mdPath = path.join(dirFor(DATE), file);
      const md = fs.readFileSync(mdPath, 'utf8');
      const { title, targetQuery } = metaOf(md);
      const htmlPath = path.join(tmp, file.replace(/\.md$/, '.html'));
      fs.writeFileSync(htmlPath, mdToHtml(md, title, { accent: cfg.accent }));
      try {
        // upload the HTML as a file, copy it into a Doc (Drive converts it), then delete the HTML
        const up = await gws(['drive', 'files', 'create', '--json', JSON.stringify({ name: `_tmp ${title}.html`, parents: [folder.id] }), '--params', JSON.stringify({ fields: 'id', supportsAllDrives: true }), '--upload', htmlPath, '--format', 'json']);
        const d = await gws(['drive', 'files', 'copy', '--params', JSON.stringify({ fileId: up.id, supportsAllDrives: true, fields: 'id,name,webViewLink' }), '--json', JSON.stringify({ name: title, mimeType: DOC_MIME, parents: [folder.id] }), '--format', 'json']);
        try { await execFileP(gwsBin(), ['drive', 'files', 'delete', '--params', JSON.stringify({ fileId: up.id, supportsAllDrives: true })], { maxBuffer: 1 << 20 }); } catch { /* the temp file stays */ }
        await share(d.id);
        await format(d.id);
        const url = d.webViewLink || `https://docs.google.com/document/d/${d.id}/edit`;
        const updated = /^> Google Doc:.*$/m.test(md) ? md.replace(/^> Google Doc:.*$/m, `> Google Doc: ${url}`) : md.replace(/^(#\s+.*\n(?:\n?>.*\n)*)/, `$1> Google Doc: ${url}\n`);
        fs.writeFileSync(mdPath, updated);
        results.push({ title, file, date: DATE, targetQuery, docId: d.id, docUrl: url });
        console.log(`  uploaded ${title}\n      ${url}`);
      } catch (e) { console.error(`  ${title}: ${e.stderr || e.message}`); }
    }
    const mapFile = path.join(dirFor(DATE), ONLY_FILE ? `uploads-${ONLY_FILE.replace(/\.md$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}.json` : 'uploads.json');
    fs.writeFileSync(mapFile, JSON.stringify({ date: DATE, folder: { id: folder.id, url: folder.webViewLink, name: folderName }, scripts: results }, null, 2));
    console.log(`\n${results.length}/${files.length} uploaded. Map: ${mapFile}`);
    if (ONLY_FILE && !results.length) process.exitCode = 1;
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  main().catch((e) => { console.error(e.message || e); process.exit(1); });
}
