#!/usr/bin/env node
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProject, wantsHelp } from '../lib/env.mjs';
import { buildManifest, writeExport, fireHooks } from '../modules/publish/connect.mjs';

const USAGE = 'usage: export-week.mjs <gateDir> --client <slug> [--out <folder>] [--start YYYY-MM-DD] [--dry-run]';

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return 0; }
  const VALUE = new Set(['--client', '--out', '--start']);
  const val = (n) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : null; };
  const pos = argv.filter((a, i) => !a.startsWith('--') && !VALUE.has(argv[i - 1]));
  if (!pos[0]) { console.error(USAGE); return 1; }
  const gateDir = path.resolve(pos[0]);
  const start = val('start');
  if (start && !/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error('--start must be YYYY-MM-DD');
  const project = await loadProject();
  const manifest = await buildManifest(gateDir, project, { start });
  const dry = argv.includes('--dry-run');
  if (dry) {
    console.log(JSON.stringify(manifest, null, 2));
    await fireHooks('approved', { project, gateDir, manifest, dryRun: true });
    console.log(`[export] dry run: ${manifest.items.length} approved item(s), nothing written or sent`);
    return 0;
  }
  const { outDir, manifest: written } = writeExport(manifest, val('out') || path.join(gateDir, 'export'));
  console.log(`[export] ${written.items.length} approved item(s) -> ${path.join(outDir, 'manifest.json')}${manifest.items.some((i) => i.schedule === 'proposed') ? ' (times are proposed: run week-push plan first for times that respect the booked queue)' : ''}`);
  const r = await fireHooks('approved', { project, gateDir, manifest: written });
  return r.failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().then((c) => process.exit(c)).catch((e) => { console.error(`[export] ${e.message}`); process.exit(1); });
