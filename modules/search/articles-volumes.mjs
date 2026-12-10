#!/usr/bin/env node
/**
 * articles-volumes.mjs: search volume per phrase for the articles engine's picker.
 *
 * Reads the brand's saved keywords from OpenSEO (list_saved_keywords: it reads OpenSEO's own
 * database and spends NO credits) and writes <cache>/<brand>/articles/volumes.json
 *   { updatedAt, phrases: { "<phrase lowercased>": { v, kd } } }
 * pickNext() ranks questions by that file, so the phrases with the most searches and the least
 * competition get written first. No OpenSEO: the file is simply absent and the picker uses the
 * topic map's own order.
 *
 *   node modules/search/articles-volumes.mjs --client <slug> [--dry-run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, clientSlug, loadProject, wantsHelp } from '../../lib/env.mjs';
import { openseoCall, openseoProject } from './openseo.mjs';

export const volumesPath = (slug = clientSlug()) => process.env.ARTICLES_VOLUMES_PATH || path.join(cacheDir(slug), 'articles', 'volumes.json');

export function loadVolumes(file = volumesPath()) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).phrases || {}; } catch { return {}; }
}

/** Rows of list_saved_keywords -> { phrase: { v, kd } }. */
export function volumesFromRows(rows = []) {
  const phrases = {};
  for (const row of rows) {
    if (!row || row.searchVolume == null || !row.keyword) continue;
    phrases[String(row.keyword).toLowerCase()] = { v: row.searchVolume, kd: row.keywordDifficulty ?? null };
  }
  return phrases;
}

export async function refreshVolumes({ project, log = console.error, dry = false } = {}) {
  const id = openseoProject(project);
  if (!id) { log('[volumes] no OpenSEO project for this brand (search.openseo.project_env); skipped'); return null; }
  if (dry) { log('[volumes] would read the saved keywords from OpenSEO (free) and write volumes.json'); return null; }
  const out = await openseoCall('list_saved_keywords', { projectId: id, limit: 250 });
  const phrases = volumesFromRows(out?.rows);
  if (!Object.keys(phrases).length) throw new Error('OpenSEO returned no phrases with a search volume');
  const file = volumesPath(project.slug);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ updatedAt: new Date().toISOString(), phrases }, null, 2) + '\n');
  log(`[volumes] ${Object.keys(phrases).length} phrases with a search volume -> ${file}`);
  return phrases;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (wantsHelp()) { console.log('usage: articles-volumes.mjs --client <slug> [--dry-run]\nReads saved keyword volumes from OpenSEO (free) into the articles cache.'); process.exit(0); }
  const project = await loadProject().catch((e) => { console.error(`[volumes] ${e.message}`); process.exit(1); });
  refreshVolumes({ project, dry: process.argv.includes('--dry-run') }).catch((e) => { console.error(`[volumes] ${e.message}; the old file stays`); process.exit(1); });
}
