#!/usr/bin/env node
/**
 * search.mjs: find moments on a topic across every catalog the brand has (footage, podcast, coaching).
 *
 *   node search.mjs "seasonal cash flow" --client <slug> [--k 10] [--kind footage|podcast|coaching] [--json]
 *
 * Searches the tag files (topic, keywords, every moment's title and why) with BM25 word statistics: no API, no
 * index to keep. Each hit names the file and the minute, ready to clip. Items not yet tagged are found by their
 * transcript words too (marked "untagged") so nothing in the library is invisible.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cacheDir, loadProject, wantsHelp } from '../../lib/env.mjs';
import { buildIndex, search } from './bm25.mjs';

const readJson = (p, d = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return d; } };

/** Where each catalog keeps its tags and what an id points to. */
export function sources(project) {
  const tags = project.path('tags', 'catalogs/tags');
  const cache = cacheDir(project.slug);
  const out = [];
  const foot = readJson(path.join(cache, 'footage', 'manifest.json')) || readJson(path.join(cache, 'footage', 'inventory.json'));
  const fItems = new Map((foot?.items || foot?.files || []).map((f) => [f.id, f]));
  out.push({ kind: 'footage', dir: path.join(tags, 'footage'), meta: (id) => { const f = fItems.get(id); return f ? { title: f.title, where: f.where, path: f.path || null, date: f.date } : {}; }, tagtxt: path.join(cache, 'footage', 'tagtxt') });
  for (const kind of ['podcast', 'coaching']) {
    const man = readJson(path.join(cache, kind, 'manifest.json'), { episodes: [] });
    const m = new Map((man.episodes || []).map((e) => [String(e.recording_id || e.video_id || e.id), e]));
    out.push({ kind, dir: path.join(tags, kind), meta: (id) => { const e = m.get(id); return e ? { title: e.title, date: e.date, where: e.url || e.link || null } : {}; } });
  }
  return out;
}

/** Every moment and every tagged file as a search document. */
export function documents(srcs) {
  const docs = [];
  for (const s of srcs) {
    const tagged = new Set();
    if (fs.existsSync(s.dir)) for (const f of fs.readdirSync(s.dir).filter((x) => x.endsWith('.json')).sort()) {
      const tag = readJson(path.join(s.dir, f));
      if (!tag || tag.skip === true && !(tag.keywords || []).length) continue;
      const id = f.slice(0, -5);
      tagged.add(id);
      const meta = s.meta(id);
      const base = `${tag.topic || ''} ${(tag.keywords || []).join(' ')}`;
      docs.push({ kind: s.kind, type: 'file', id, ...meta, topic: tag.topic, text: `${meta.title || ''} ${base} ${base}` });
      for (const m of tag.moments || []) docs.push({ kind: s.kind, type: 'moment', id, ...meta, start: m.start, end: m.end, title: m.title, why: m.why, pillar: m.pillar, topic: tag.topic, text: `${m.title} ${m.title} ${m.why || ''} ${(tag.keywords || []).join(' ')}` });
    }
    if (s.tagtxt && fs.existsSync(s.tagtxt)) for (const f of fs.readdirSync(s.tagtxt).filter((x) => x.endsWith('.txt'))) {
      const id = f.slice(0, -4);
      if (tagged.has(id)) continue;
      const lines = fs.readFileSync(path.join(s.tagtxt, f), 'utf8').split('\n').filter(Boolean);
      for (let i = 0; i < lines.length; i += 4) { // about a minute per document
        const block = lines.slice(i, i + 4);
        const start = (block[0].match(/^(\d{1,3}:\d{2})/) || [])[1];
        docs.push({ kind: s.kind, type: 'untagged', id, ...s.meta(id), start, text: block.map((l) => l.replace(/^\d{1,3}:\d{2}\s+/, '')).join(' ') });
      }
    }
  }
  return docs;
}

export function find(docs, query, { k = 10, kind = null } = {}) {
  const pool = kind ? docs.filter((d) => d.kind === kind) : docs;
  const hits = search(buildIndex(pool), query, k * 3);
  // a moment beats the file it came from; keep at most one file level hit per id when its moments matched
  const seen = new Set(hits.filter((h) => h.type === 'moment').map((h) => h.id));
  return hits.filter((h) => !(h.type === 'file' && seen.has(h.id))).slice(0, k);
}

export function format(h) {
  const at = h.start ? `@${h.start}${h.end ? ` to ${h.end}` : ''}` : '';
  const head = `${h.kind}:${h.id}${at}`;
  const what = h.type === 'moment' ? h.title : h.type === 'file' ? h.topic : `(untagged) ${h.text.slice(0, 110)}...`;
  return `${head}  ${what}${h.pillar ? `  [${h.pillar}]` : ''}${h.where ? `\n    ${h.where}` : ''}`;
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (n, d) => { const i = argv.indexOf(`--${n}`); return i < 0 ? d : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true; };
  const query = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--') && !['--json'].includes(argv[i - 1]))).join(' ');
  if (wantsHelp() || !query.trim()) { console.log('usage: search.mjs "topic words" --client <slug> [--k 10] [--kind footage|podcast|coaching] [--json]'); process.exit(wantsHelp() ? 0 : 1); }
  const project = await loadProject();
  const hits = find(documents(sources(project)), query, { k: Number(flag('k', 10)), kind: flag('kind', null) });
  if (flag('json')) { console.log(JSON.stringify(hits.map(({ text, ...h }) => h), null, 2)); return; }
  if (!hits.length) { console.log('nothing found. Is the library built and tagged? (footage.mjs build, tag.mjs footage)'); return; }
  for (const h of hits) console.log(format(h));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
