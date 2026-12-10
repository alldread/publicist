#!/usr/bin/env node
/**
 * new-project.mjs: start a new client's project folder from the sample.
 *
 *   new-project.mjs <slug> [--name "Client Name"] [--force]
 *
 * Copies projects/example into <projects home>/<slug>/ (default ~/SocialMachine/projects/<slug>/),
 * sets the slug, renames the env variable NAMES from ..._EXAMPLE to ..._<SLUG>, empties the
 * sample ledger, and prints the variable names to add to the env file. Every other value is
 * still the sample's: /social-setup then rewrites them from the interview.
 * Refuses to touch a folder that already has a brand.yaml unless --force is given.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT, ENV_PATH, projectsHome, wantsHelp } from '../lib/env.mjs';

const USAGE = 'usage: new-project.mjs <slug> [--name "Client Name"] [--force]';
const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const ni = argv.indexOf('--name');
const name = ni >= 0 ? argv[ni + 1] : null;
const slug = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--name');
const die = m => { console.error(`error: ${m}`); process.exit(1); };
if (!slug) die(USAGE);
if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) die('the slug must be lowercase letters, digits and dashes (2 to 41 characters), for example "harbor-dental"');
if (slug === 'example') die('"example" is the sample that ships with the plugin; pick another slug');

const src = path.join(PLUGIN_ROOT, 'projects', 'example');
const dest = path.join(projectsHome(), slug);
if (fs.existsSync(path.join(dest, 'brand.yaml')) && !argv.includes('--force')) die(`${dest} already has a brand.yaml (pass --force to overwrite the sample files)`);

const SUFFIX = slug.toUpperCase().replace(/-/g, '_');
fs.mkdirSync(dest, { recursive: true });
for (const d of ['weeks', 'research', 'catalogs/tags']) fs.mkdirSync(path.join(dest, d), { recursive: true });

let yaml = fs.readFileSync(path.join(src, 'brand.yaml'), 'utf8');
yaml = yaml.replace(/^slug: .*$/m, `slug: ${slug}`.padEnd(34) + '# lowercase, no spaces; also the folder name');
yaml = yaml.replace(/\b([A-Z][A-Z0-9_]*)_EXAMPLE(_[A-Z0-9_]+)?\b/g, (m, a, b) => `${a}_${SUFFIX}${b || ''}`);
if (name) yaml = yaml.replace(/^name: .*$/m, `name: ${JSON.stringify(name)}`);
yaml = yaml.replace(/^# This example is an invented client[^\n]*\n# \/social-setup[^\n]*\n/m, '# Started from the sample: every value below still needs to be made true for this client.\n');
fs.writeFileSync(path.join(dest, 'brand.yaml'), yaml);

fs.copyFileSync(path.join(src, 'voice.md'), path.join(dest, 'voice.md'));
const ledger = fs.readFileSync(path.join(src, 'ledger.md'), 'utf8')
  .replace(/^# Content ledger: .*$/m, `# Content ledger: ${name || slug}`)
  .replace(/ The rows below are sample\nrows for an invented client so you can see the shape; delete them when you copy this file\./, '')
  .split('\n').filter(l => !/^\| 2030-/.test(l)).join('\n');
fs.writeFileSync(path.join(dest, 'ledger.md'), ledger);
for (const f of ['archive.md', 'competitor-watch.md', 'caption-swipe.md']) {
  const from = path.join(src, 'research', f), to = path.join(dest, 'research', f);
  if (fs.existsSync(from) && !fs.existsSync(to)) fs.writeFileSync(to, fs.readFileSync(from, 'utf8').split('\n<!-- sample below -->')[0].trimEnd() + '\n');
}

console.log(`created ${dest}`);
console.log(`\nvariables this project names (add the ones you use to ${ENV_PATH}):`);
for (const n of [...new Set([...yaml.matchAll(/_env: ([A-Z][A-Z0-9_]*)/g)].map(m => m[1]))]) console.log(`  ${n}=`);
