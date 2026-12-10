#!/usr/bin/env node
/**
 * check-clean.mjs: nothing private leaves this computer.
 *
 * Two checks, both must pass before a commit or a push:
 *   1. gitleaks scans every file in the repo for keys, tokens and passwords.
 *   2. Your own list of identifiers (names, handles, phone numbers, project ids, machine names)
 *      is searched for, whole word and case insensitive. The list lives OUTSIDE the repo at
 *      ~/.config/publicist/scrub.txt (one per line, # comments), so it never leaks itself.
 *
 *   node scripts/check-clean.mjs            report, exit 1 when anything is found
 *   node scripts/check-clean.mjs --list     also print each hit's line
 *
 * Install gitleaks once: brew install gitleaks (or see https://github.com/gitleaks/gitleaks).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PLUGIN_ROOT } from '../lib/env.mjs';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'out', 'build', 'dist', '.cache']);
const BINARY = /\.(png|jpe?g|gif|webp|mp4|mov|m4a|mp3|wav|woff2?|ttf|otf|ico|pdf|zip|onnx|pt|pth|safetensors|task|tflite)$/i;
const listFile = process.env.PUBLICIST_SCRUB || path.join(os.homedir(), '.config', 'publicist', 'scrub.txt');
const verbose = process.argv.includes('--list');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); }
    else out.push(path.join(dir, e.name));
  }
  return out;
}

let failed = false;

// 1. gitleaks
try {
  execFileSync('gitleaks', ['dir', PLUGIN_ROOT, '--no-banner', '--redact', '--exit-code', '1'], { stdio: verbose ? 'inherit' : 'pipe' });
  console.log('keys: gitleaks found nothing');
} catch (e) {
  if (e.code === 'ENOENT') { console.log('keys: gitleaks is not installed (brew install gitleaks). Not checked.'); failed = true; }
  else { console.log('keys: gitleaks FOUND possible secrets. Run with --list to see them (values are redacted).'); failed = true; }
}

// 2. identifiers
if (!fs.existsSync(listFile)) {
  console.log(`identifiers: no list at ${listFile}. Nothing to check (write one name per line to turn this on).`);
} else {
  // A line may end with "| allow: README.md, LICENSE" to permit that term in those files only
  // (for example a public credit line). Everywhere else it still fails.
  const terms = fs.readFileSync(listFile, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const res = terms.map((line, i) => {
    const [t, allowPart] = line.split(/\s*\|\s*allow:\s*/);
    const allow = new Set((allowPart || '').split(',').map((x) => x.trim()).filter(Boolean));
    return { i, allow, re: new RegExp(`(?<![A-Za-z0-9])${esc(t.trim())}(?![A-Za-z0-9])`, 'i') };
  });
  const hits = [];
  for (const file of walk(PLUGIN_ROOT)) {
    const rel = path.relative(PLUGIN_ROOT, file);
    const hay = [rel];
    if (!BINARY.test(file) && fs.statSync(file).size < 5e6) hay.push(...fs.readFileSync(file, 'utf8').split('\n'));
    hay.forEach((line, n) => { for (const { i, re, allow } of res) if (!allow.has(rel) && re.test(line)) hits.push({ rel, n, term: i, line }); });
  }
  if (!hits.length) console.log(`identifiers: none of the ${terms.length} listed identifiers appear anywhere`);
  else {
    failed = true;
    const files = [...new Set(hits.map((h) => h.rel))];
    console.log(`identifiers: ${hits.length} hits in ${files.length} files (term numbers refer to lines of your list, so the list itself is not printed)`);
    for (const h of hits.slice(0, verbose ? 2000 : 60)) console.log(`  ${h.rel}:${h.n === 0 ? 'path' : h.n} term #${h.term + 1}${verbose ? `  ${h.line.trim().slice(0, 160)}` : ''}`);
  }
}

console.log(failed ? 'NOT CLEAN' : 'CLEAN');
process.exit(failed ? 1 : 0);
