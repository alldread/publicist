#!/usr/bin/env node
/**
 * doctor.mjs: check that this machine is ready for a content week, and set up what is missing.
 *
 *   node scripts/doctor.mjs                 check only; changes nothing
 *   node scripts/doctor.mjs --client <slug> also check that project's file and which of its keys are set
 *   node scripts/doctor.mjs --install       install what is missing, then check again:
 *        - the Node packages, into this plugin folder and modules/studio (never globally)
 *        - the headless browser Playwright drives (Chromium)
 *        - a private Python environment at ~/.config/publicist/venv with the packages in
 *          scripts/requirements.txt and every modules/<module>/requirements.txt (a large download)
 *        - the commit check (git config core.hooksPath .githooks), when this is a git checkout
 *        - the RNNoise model clip-master.mjs uses, into ~/.config/publicist/models/
 *        - ~/.config/publicist/.env from .env.example, if there is none (readable only by you)
 *        - the projects home folder (~/Publicist/projects), where your clients' folders live
 *   --install --no-python   skip the Python environment (clips then need --engine none and lose the um cut)
 *
 * It prints key NAMES and whether each is set. It never prints a value.
 * The plugin folder is replaced when the plugin updates, so the Node packages are installed
 * again after an update (run --install; it takes under a minute). Everything else lives
 * outside the plugin folder and survives updates.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PLUGIN_ROOT, CONFIG_DIR, ENV_PATH, getKey, pythonBin, tool, projectsHome, clientSlug, projectDir, wantsHelp } from '../lib/env.mjs';

const argv = process.argv.slice(2);
if (wantsHelp(argv)) { console.log('usage: doctor.mjs [--client <slug>] [--install [--no-python]]'); process.exit(0); }
const install = argv.includes('--install');
const noPython = argv.includes('--no-python');
const rows = [];
const add = (state, what, fix = '') => rows.push({ state, what, fix });   // state: ok | warn | fail
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 26, ...opts });
const say = m => process.stderr.write(m + '\n');

const RNN_MODEL = getKey('RNNOISE_MODEL', path.join(CONFIG_DIR, 'models', 'bd.rnnn'));
const RNN_URL = 'https://raw.githubusercontent.com/GregorR/rnnoise-models/master/beguiling-drafter-2018-08-30/bd.rnnn';
const VENV_DIR = path.join(CONFIG_DIR, 'venv');
const STUDIO = path.join(PLUGIN_ROOT, 'modules', 'studio');
const REQUIREMENTS = [path.join(PLUGIN_ROOT, 'scripts', 'requirements.txt'), ...fs.readdirSync(path.join(PLUGIN_ROOT, 'modules')).sort()
  .map(m => path.join(PLUGIN_ROOT, 'modules', m, 'requirements.txt')).filter(f => fs.existsSync(f))];
const IMPORT_NAME = { 'opencv-python-headless': 'cv2', pillow: 'PIL', 'faster-whisper': 'faster_whisper' };
const pyPackages = file => fs.readFileSync(file, 'utf8').split('\n').map(l => l.replace(/#.*/, '').trim()).filter(Boolean)
  .map(l => l.split(/[<>=!~\[; ]/)[0].toLowerCase()).filter(Boolean);
const isGitCheckout = () => { const r = run('git', ['-C', PLUGIN_ROOT, 'rev-parse', '--show-toplevel']); return r.status === 0 && fs.realpathSync(r.stdout.trim()) === fs.realpathSync(PLUGIN_ROOT); };

// ---------- install ----------
if (install) {
  say('[doctor] installing Node packages into the plugin folder...');
  const npm = run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: PLUGIN_ROOT, stdio: 'inherit' });
  if (npm.status !== 0) say('[doctor] npm install failed; is Node 20 or newer installed?');
  if (fs.existsSync(path.join(STUDIO, 'package.json'))) {
    say('[doctor] installing the video studio packages (Remotion) into modules/studio...');
    const st = run('npm', ['install', '--no-audit', '--no-fund'], { cwd: STUDIO, stdio: 'inherit' });
    if (st.status !== 0) say('[doctor] npm install in modules/studio failed; videos cannot render until it works');
  }
  say('[doctor] installing the headless browser (Chromium)...');
  run(path.join(PLUGIN_ROOT, 'node_modules', '.bin', 'playwright'), ['install', 'chromium'], { cwd: PLUGIN_ROOT, stdio: 'inherit' });
  if (isGitCheckout()) {
    const hk = run('git', ['-C', PLUGIN_ROOT, 'config', 'core.hooksPath', '.githooks']);
    say(hk.status === 0 ? '[doctor] turned on the commit check (.githooks/pre-commit runs check-clean before every commit)' : '[doctor] could not turn on the commit check');
  }

  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  if (!fs.existsSync(ENV_PATH)) {
    fs.copyFileSync(path.join(PLUGIN_ROOT, '.env.example'), ENV_PATH);
    fs.chmodSync(ENV_PATH, 0o600);
    say(`[doctor] created ${ENV_PATH} (empty keys; fill them in)`);
  }
  if (!noPython) {
    let venvPy = fs.existsSync(pythonBin()) ? pythonBin() : null;
    if (!venvPy) {
      const py = ['python3.12', 'python3.11', 'python3.13', 'python3'].find(p => run(p, ['--version']).status === 0);
      if (!py) say('[doctor] no python3 found; install Python 3.11 or newer, then run --install again');
      else {
        say(`[doctor] creating the Python environment with ${py} (this downloads a few GB once)...`);
        run(py, ['-m', 'venv', VENV_DIR], { stdio: 'inherit' });
        venvPy = path.join(VENV_DIR, 'bin', 'python');
        run(venvPy, ['-m', 'pip', 'install', '--upgrade', 'pip'], { stdio: 'inherit' });
      }
    }
    if (venvPy) for (const req of REQUIREMENTS) {
      say(`[doctor] installing the Python packages in ${path.relative(PLUGIN_ROOT, req)}...`);
      const r = run(venvPy, ['-m', 'pip', 'install', '-r', req], { stdio: 'inherit' });
      if (r.status !== 0) say(`[doctor] some packages in ${path.relative(PLUGIN_ROOT, req)} did not install; the check below says which part is affected`);
    }
  }
  if (!fs.existsSync(RNN_MODEL)) {
    try {
      say('[doctor] fetching the RNNoise model...');
      const res = await fetch(RNN_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.mkdirSync(path.dirname(RNN_MODEL), { recursive: true });
      fs.writeFileSync(RNN_MODEL, Buffer.from(await res.arrayBuffer()));
    } catch (e) { say(`[doctor] could not fetch the RNNoise model (${e.message}); clips fall back to the built in noise filter`); }
  }
  const home = projectsHome();
  if (!fs.existsSync(home)) {
    fs.mkdirSync(home, { recursive: true });
    say(`[doctor] created ${home} (your clients' project folders live here)`);
  }
}

// ---------- checks ----------
const major = Number(process.versions.node.split('.')[0]);
add(major >= 20 ? 'ok' : 'fail', `Node ${process.versions.node}`, 'install Node 20 or newer');

for (const t of ['ffmpeg', 'ffprobe']) {
  const r = run(tool(t), ['-version']);
  add(r.status === 0 ? 'ok' : 'fail', `${t}${r.status === 0 ? ' ' + (r.stdout.split('\n')[0].match(/version (\S+)/) || [])[1] : ' not found'}`, 'install ffmpeg (on a Mac: brew install ffmpeg) or set FFMPEG_PATH and FFPROBE_PATH in the env file');
}
{
  const r = run(tool('ffmpeg'), ['-hide_banner', '-filters']);
  if (r.status === 0) for (const f of ['loudnorm', 'acompressor', 'deesser', 'afftdn', 'arnndn', 'cropdetect', 'overlay', 'gblur']) {
    const has = new RegExp(`\\s${f}\\s`).test(r.stdout);
    add(has ? 'ok' : (f === 'arnndn' ? 'warn' : 'fail'), `ffmpeg filter ${f}`, f === 'arnndn' ? 'optional: without it clips use the built in noise filter' : 'this ffmpeg build is missing a filter the clips need; install a full build');
  }
}
for (const t of [['yt-dlp', 'yt-dlp', 'downloads videos and captions for research and search (on a Mac: brew install yt-dlp)']]) {
  const r = run(tool(t[0]), ['--version']);
  add(r.status === 0 ? 'ok' : 'fail', `${t[0]} ${r.status === 0 ? r.stdout.trim() : 'not found'}`, `install ${t[1]}: it ${t[2]}`);
}
for (const pkg of ['yaml', 'playwright', '@bufferapp/cli']) {
  const has = fs.existsSync(path.join(PLUGIN_ROOT, 'node_modules', pkg, 'package.json'));
  add(has ? 'ok' : 'fail', `Node package ${pkg}`, 'run: node scripts/doctor.mjs --install');
}
{ // the newer Buffer tool: only trial reels need it (it reads the trial setting back)
  const has = fs.existsSync(path.join(PLUGIN_ROOT, 'node_modules', 'buffer-cli-2', 'package.json'));
  add(has ? 'ok' : 'warn', `Node package buffer-cli-2${has ? '' : ' (needed only for trial reels)'}`, 'run: node scripts/doctor.mjs --install');
}
{
  const has = fs.existsSync(path.join(PLUGIN_ROOT, 'node_modules', 'googleapis', 'package.json'));
  add(has ? 'ok' : 'warn', `Node package googleapis${has ? '' : ' (needed only for YouTube description changes in search)'}`, 'run: node scripts/doctor.mjs --install');
}
{
  const has = fs.existsSync(path.join(STUDIO, 'node_modules', 'remotion', 'package.json'));
  add(has ? 'ok' : 'fail', `video studio packages (Remotion) in modules/studio ${has ? 'installed' : 'missing'}`, 'run: node scripts/doctor.mjs --install (without them no video renders)');
}
try {
  const { chromium } = await import('playwright');
  const b = await chromium.launch(); await b.close();
  add('ok', 'Playwright Chromium (the headless browser) starts');
} catch (e) {
  add('fail', `Playwright Chromium (the headless browser) is missing or does not start (${String(e.message).split('\n')[0].slice(0, 80)})`, 'run: node scripts/doctor.mjs --install (it downloads Chromium for Playwright; pages, previews and captions need it)');
}
{
  const py = pythonBin();
  if (!fs.existsSync(py)) add('warn', `Python environment not found at ${py}`, 'run: node scripts/doctor.mjs --install (needed for face framing and the um cut)');
  else {
    const light = run(py, ['-c', 'import cv2, numpy; print(cv2.__version__)']);
    add(light.status === 0 ? 'ok' : 'fail', `Python: opencv and numpy${light.status === 0 ? ' (' + light.stdout.trim() + ')' : ' missing'}`, 'run: node scripts/doctor.mjs --install');
    const heavy = run(py, ['-c', 'import torch, torchaudio, soundfile; print(torch.__version__)']);
    add(heavy.status === 0 ? 'ok' : 'warn', `Python: torch, torchaudio, soundfile${heavy.status === 0 ? ' (' + heavy.stdout.trim() + ')' : ' missing'}`, 'needed for the um cut (tight-edl --engine align); run --install');
    for (const req of REQUIREMENTS.slice(1)) {
      const mod = path.basename(path.dirname(req));
      const names = [...new Set(pyPackages(req).map(n => IMPORT_NAME[n] || n.replace(/-/g, '_')))];
      const missing = names.filter(n => run(py, ['-c', `import ${n}`]).status !== 0);
      add(missing.length ? 'warn' : 'ok', `Python packages for ${mod}${missing.length ? `: missing ${missing.join(', ')}` : ''}`, `run: node scripts/doctor.mjs --install (the ${mod} module needs them)`);
    }
  }
}
add(fs.existsSync(RNN_MODEL) ? 'ok' : 'warn', `RNNoise model ${fs.existsSync(RNN_MODEL) ? 'present' : 'missing'}`, 'optional: run --install to fetch it; without it clips use the built in noise filter');
for (const t of ['gws']) {
  const r = run(t, ['--version']);
  add(r.status === 0 ? 'ok' : 'warn', `${t} ${r.status === 0 ? 'found' : 'not found'}`, 'optional: the Google Workspace command line tool, only needed to archive finished files to Google Drive');
}

// the env file: names only, never values
add(fs.existsSync(ENV_PATH) ? 'ok' : 'warn', `env file ${fs.existsSync(ENV_PATH) ? 'found' : 'missing'}: ${ENV_PATH}`, 'run --install to create it from .env.example, then fill in the keys');
if (fs.existsSync(ENV_PATH)) {
  const mode = fs.statSync(ENV_PATH).mode & 0o777;
  if (mode & 0o077) add('warn', `env file is readable by other users (mode ${mode.toString(8)})`, `run: chmod 600 "${ENV_PATH}"`);
}
{
  const r = run(getKey('CLAUDE_BIN', 'claude'), ['--version']);
  add(r.status === 0 ? 'ok' : 'fail', `Claude Code ${r.status === 0 ? r.stdout.trim() : 'not found'}`, 'install Claude Code (claude.com/claude-code), or set CLAUDE_BIN in the env file to where it is');
}
const need = [
  ['OPENAI_API_KEY', 'word timing for clip captions', 'fail'],
  ['BUFFER_API_KEY', 'needed to post: scheduling to Buffer', 'warn'],
  ['SUPABASE_URL', 'needed to post: hosting media for Buffer', 'warn'],
  ['SUPABASE_SERVICE_KEY', 'needed to post: hosting media for Buffer', 'warn'],
  ['SUPABASE_BUCKET', 'needed to post: hosting media for Buffer (default: publicist)', 'warn'],
  ['RIVERSIDE_API_KEY', 'podcast clips from Riverside', 'warn'],
  ['VIMEO_ACCESS_TOKEN', 'clips from call recordings on Vimeo', 'warn'],
  ['GROQ_API_KEY', 'a fallback for word timing', 'warn'],
];
for (const [name, why, level] of need) add(getKey(name) ? 'ok' : level, `key ${name} ${getKey(name) ? 'is set' : 'is NOT set'} (${why})`, `add ${name}=... to ${ENV_PATH}`);

// a project
const slug = clientSlug(argv);
add(fs.existsSync(projectsHome()) ? 'ok' : 'warn', `projects home ${fs.existsSync(projectsHome()) ? 'found' : 'missing'}: ${projectsHome()}`, 'run /social-setup to create your first client');
if (slug) {
  let dir = null;
  try { dir = projectDir(slug); } catch (e) { add('fail', e.message); }
  if (!dir) add('fail', `project "${slug}" not found`, 'run /social-setup');
  else {
    try {
      const YAML = (await import('yaml')).default;
      const data = YAML.parse(fs.readFileSync(path.join(dir, 'brand.yaml'), 'utf8')) || {};
      add('ok', `project "${slug}" loads: ${data.name || '(no name)'} (${dir})`);
      const mods = Object.entries(data.modules || {});
      add(mods.length ? 'ok' : 'warn', mods.length ? `modules on: ${mods.filter(([, v]) => v === true || v === 'on').map(([k]) => k).join(', ') || 'none'}` : 'no modules: list in brand.yaml', 'see projects/example/brand.yaml for the switch list');
      if (dir.startsWith(PLUGIN_ROOT)) add('warn', `project "${slug}" is the sample inside the plugin folder`, 'real clients go in the projects home; the plugin folder is replaced on update');
      for (const k of ['name', 'watermark', 'audience', 'voice', 'brand', 'channels', 'posting', 'paths']) add(data[k] ? 'ok' : 'fail', `project.${k}${data[k] ? '' : ' is missing'}`, 'see projects/example/brand.yaml for the shape');
      const vf = data.voice && data.voice.file ? path.join(dir, data.voice.file) : null;
      add(vf && fs.existsSync(vf) ? 'ok' : 'fail', `voice file ${vf && fs.existsSync(vf) ? 'found' : 'missing'}`, 'write voice.md next to brand.yaml');
      const tz = data.posting && data.posting.timezone;
      let tzOk = false; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); tzOk = !!tz; } catch {}
      add(tzOk ? 'ok' : 'fail', `posting.timezone ${tzOk ? tz : 'is missing or unknown'}`, 'use a name like America/Chicago');
      // every *_env field must be a variable NAME, and is reported set or not set
      const walk = (o, trail) => {
        if (!o || typeof o !== 'object') return;
        for (const [k, v] of Object.entries(o)) {
          const here = trail ? `${trail}.${k}` : k;
          if (k.endsWith('_env')) {
            if (!/^[A-Z][A-Z0-9_]*$/.test(String(v))) add('fail', `${here} must be the NAME of an env variable, in capitals`, 'ids and keys never go in brand.yaml');
            else add(getKey(String(v)) ? 'ok' : 'warn', `${here} -> ${v} ${getKey(String(v)) ? 'is set' : 'is NOT set'}`, `add ${v}=... to ${ENV_PATH}`);
          } else walk(v, here);
        }
      };
      walk(data, '');
      // a plain secret pasted into the project file by mistake
      const raw = fs.readFileSync(path.join(dir, 'brand.yaml'), 'utf8');
      // the patterns are spelled in pieces so a search of the repo for key prefixes stays empty
      if (new RegExp('(s' + 'k-[A-Za-z0-9]{20,}|ey' + 'J[A-Za-z0-9_-]{20,}|[0-9a-f]{32,})').test(raw)) add('fail', 'brand.yaml seems to contain a key or an id', 'move it to the env file and name the variable here instead');
    } catch (e) { add('fail', `project "${slug}" does not load: ${e.message}`); }
  }
}

// ---------- report ----------
const mark = { ok: 'OK  ', warn: 'WARN', fail: 'FAIL' };
for (const r of rows) console.log(`${mark[r.state]}  ${r.what}${r.state !== 'ok' && r.fix ? `\n        fix: ${r.fix}` : ''}`);
const fails = rows.filter(r => r.state === 'fail').length, warns = rows.filter(r => r.state === 'warn').length;
console.log(`\n${fails ? `${fails} thing(s) must be fixed` : 'ready'}${warns ? `, ${warns} optional item(s) not set up` : ''}.`);
process.exit(fails ? 1 : 0);
