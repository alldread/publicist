#!/usr/bin/env node
/**
 * riverside-studio.mjs (OPTIONAL): makes a podcast episode's Magic Episode export in Riverside itself.
 *
 * Why a browser: the Riverside API (scripts/riverside.mjs) can list and download exports, but it cannot
 * create an edit or start an export. This script does those clicks in its own saved browser profile, which
 * you sign into once, and then hands back to the API. You never need it if you export by hand.
 *
 *   riverside-studio.mjs login --client <slug>               open a window; sign into Riverside once (also clears a stop)
 *   riverside-studio.mjs status [live] --client <slug>       signed in? stopped? what each recording got
 *   riverside-studio.mjs make <recordingId> --client <slug>  export that recording's Magic Episode as 1080p video + MP3, wait until the API has both
 *   riverside-studio.mjs auto --client <slug>                `make` for every new recording that still needs it
 *   riverside-studio.mjs probe <url> --client <slug>         open a page, save a screenshot and the clickable labels (debugging)
 *
 * Flags: --dry-run (walk every step but never press Generate or Export, never notify) · --headed (show the
 * window) · --no-wait (press Export, do not wait for the files) · --force (make even a short or test named recording).
 *
 * What it needs:
 *   RIVERSIDE_API_KEY                         the Riverside API key (business plans)
 *   sources.podcast.studio_id_env (brand)     names the variable holding the studio id
 *   podcast.autopilot.riverside_studio_slug   the studio's name in Riverside's web addresses
 *                                              (riverside.com/dashboard/studios/<this>/...)
 *   RIVERSIDE_PROFILE_DIR (optional)          where the signed in browser profile lives;
 *                                              default ~/.config/social-machine/browser/riverside-<brand>
 *
 * What `make` does (the clicks a person does):
 *   1. Riverside makes a Magic Episode by itself about 30 minutes after a recording, with the template saved
 *      under Personalize. None 3 hours later (a recording dropped into an old project gets none) ->
 *      recording card ... -> Create Magic Episode (the same saved template).
 *   2. Open it in the editor -> Export -> Export -> Video: 1080p HD -> Export video.
 *   3. Export -> Export -> Audio: MP3 -> Export audio only.
 *   4. Riverside renders the files on its side; poll the API until both exports are ready.
 *   It never deletes, renames, publishes or shares anything, and never changes the template.
 *
 * Stop rules: a sign in page or a missing session stops the run and notifies you ONCE; later runs skip the
 * browser until `login` clears it. A page that does not behave (Riverside moved a button) fails that
 * recording with a screenshot in shots/. Riverside changes its pages: when this breaks, export by hand.
 *
 * Exit codes: 0 ok or nothing to do · 1 error · 2 no login yet · 3 partial · 4 stopped.
 */
import fs from 'node:fs';
import path from 'node:path';
import { requireKey, cacheDir, CONFIG_DIR, getKey, clientSlug, loadProject, projectGet, projectKey, wantsHelp } from '../../../lib/env.mjs';
import { defaultZone } from '../../../lib/clock.mjs';
import { notify } from '../../../lib/notify.mjs';

// --- constants ---------------------------------------------------------------

const USAGE = `usage: riverside-studio.mjs <login | status [live] | make <recordingId> | auto | probe <url> [waitSec]> --client <slug>
       [--dry-run] [--headed] [--no-wait] [--force]`;
const argvAll = process.argv.slice(2);
if (wantsHelp(argvAll)) { console.log(USAGE); process.exit(0); }
const SLUG = clientSlug(argvAll);
if (!SLUG) { console.error('error: pass --client <slug>'); console.error(USAGE); process.exit(1); }
const PROJECT = await loadProject(SLUG);
const PROFILE_DIR = getKey('RIVERSIDE_PROFILE_DIR') || path.join(CONFIG_DIR, 'browser', `riverside-${SLUG}`);
const STATE_DIR = path.join(cacheDir(SLUG), 'riverside-studio');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const SHOTS_DIR = path.join(STATE_DIR, 'shots');
const APP = 'https://riverside.com';
const API = 'https://platform.riverside.fm/api/v3';
const TZ = defaultZone(PROJECT);

const STUDIO_SLUG = projectGet(PROJECT, 'podcast.autopilot.riverside_studio_slug', '');
const STUDIO_ID = projectKey(PROJECT, 'sources.podcast.studio_id_env');

const LOGIN_WAIT_MIN = 20;
const WATCHDOG_MIN = 100;            // make + waiting for both exports must finish inside this
const LOOKBACK_DAYS = 10;            // `auto` looks at recordings this recent
const MIN_MINUTES = 10;              // shorter recordings are tests, never episodes
const AUTOGEN_GRACE_H = 3;           // give Riverside this long to make its own Magic Episode before we generate one
const GENERATE_WAIT_MIN = 30;        // a generated Magic Episode must show up in the API inside this
const EXPORT_WAIT_MIN = 60;          // both exports must be ready inside this
const MAX_ATTEMPTS = 3;              // a recording that failed this often is left to you
// the same filter as scripts/catalog-episodes.mjs: names that are never episodes
const JUNK = /trash|test|untitled|snackable|snippet|teaser|bumper|sting|intro/i;
const MAGIC = /magic episode/i;

// --- CLI ---------------------------------------------------------------------

const argv = argvAll.filter((a, n) => !(a === '--client' || (n > 0 && argvAll[n - 1] === '--client') || a.startsWith('--client=')));
const cmd = argv[0];
const positionals = argv.slice(1).filter((a) => !a.startsWith('--'));
const DRY = argv.includes('--dry-run');
const HEADED = argv.includes('--headed');
const NO_WAIT = argv.includes('--no-wait');
const FORCE = argv.includes('--force');

const nowIso = () => new Date().toISOString();
const log = (...a) => console.log('[riverside-studio]', ...a);
const warn = (...a) => console.error('[riverside-studio]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Stopped extends Error { constructor(reason) { super(reason); this.reason = reason; } }
class NoLogin extends Error {}
/** A Riverside page did not behave as learned (a button moved or never appeared). */
class PageChanged extends Error { constructor(step, shotPath) { super(step); this.step = step; this.shot = shotPath; } }

// --- state, notifying -------------------------------------------------------

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  const next = { ...loadState(), ...patch };
  if (DRY) return next;
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(next, null, 2));
  return next;
}

/** Record the stop and notify the owner once. */
async function recordStop(reason) {
  const st = loadState();
  const patch = { blockedSince: st.blockedSince || nowIso(), blockedReason: reason };
  if (!st.textedAt) {
    if (DRY) log(`[dry-run] would notify: Riverside signed the export maker out (${reason})`);
    else await notify({ title: 'Riverside signed me out', kind: 'failed',
      body: `I could not export the Magic Episode myself (${reason}). Nothing is broken. Run: riverside-studio.mjs login --client ${SLUG}. In a hurry? Export it by hand: open the Magic Episode, Export, 1080p video, then Export, Audio, MP3.` });
    patch.textedAt = nowIso();
  }
  saveState(patch);
}

const standingStop = () => loadState().blockedSince ? (loadState().blockedReason || 'login needed') : null;

// a login window that timed out still leaves the profile folder behind, so "logged in" = a login that finished
const hasLogin = () => fs.existsSync(PROFILE_DIR) && !!loadState().loggedInAt;

// --- Riverside API (read only; the same calls as scripts/riverside.mjs) ------

let AUTH = null;
async function api(p) {
  AUTH ||= { Authorization: `Bearer ${requireKey('RIVERSIDE_API_KEY')}` };
  const url = p.startsWith('http') ? p : `${API}${p}`;
  const res = await fetch(url, { headers: AUTH });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}: ${(await res.text().catch(() => '')).slice(0, 300)}`);
  return res.json();
}

/** Every edit or export in one project (the API pages these from 1). */
async function listProject(resource, projectId) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const data = await api(`/${resource}?projectId=${projectId}&page=${page}`);
    out.push(...(data.data || []));
    if (!(data.data || []).length || page >= (data.total_pages || 1)) break;
    await sleep(1100); // the API allows one request a second
  }
  return out;
}

/** Recordings in the brand's studio from the last `days` days (this endpoint pages from 0). */
async function recentRecordings(days) {
  if (!STUDIO_ID) throw new Error(`no studio id: brand.yaml sources.podcast.studio_id_env must name a variable that holds it`);
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const out = [];
  for (let page = 0; page < 10; page++) {
    const data = await api(`/recordings?studioId=${STUDIO_ID}&start_date=${since}&page=${page}`);
    out.push(...(data.data || []));
    if (!data.next_page_url || !(data.data || []).length || page + 1 >= (data.total_pages || 1)) break;
    await sleep(1100);
  }
  return out;
}

const atOrAfter = (iso, ref) => Date.parse(iso) >= Date.parse(ref) - 60_000;
const hasVideo = (rec) => (rec.tracks || []).some((t) => t.type === 'participant' && (t.files || []).some((f) => f.type === 'raw_video'));

/**
 * Where a recording stands: its Magic Episodes (made after it, newest first) and the
 * exports made after it, grouped by edit name. Ready = both a 1080p video and an MP3.
 */
async function standing(rec) {
  const edits = await listProject('edits', rec.project_id);
  await sleep(1100);
  const exports = await listProject('exports', rec.project_id);
  const magic = edits
    .filter((e) => MAGIC.test(e.name) && atOrAfter(e.created_date, rec.created_date))
    .sort((a, b) => Date.parse(b.created_date) - Date.parse(a.created_date));
  const fresh = exports.filter((x) => atOrAfter(x.created_date, rec.created_date) && x.status !== 'failed' && !x.error);
  const byName = {};
  for (const x of fresh) {
    const g = (byName[x.name] ||= { video: null, audio: null });
    if (x.type === 'video' && /1080/.test(x.quality || '')) g.video ||= x;
    if (x.type === 'audio' && /mp3/i.test(x.quality || '')) g.audio ||= x;
  }
  const done = Object.entries(byName).find(([, g]) => g.video?.status === 'ready' && g.audio?.status === 'ready');
  const failed = exports.filter((x) => atOrAfter(x.created_date, rec.created_date) && (x.status === 'failed' || x.error));
  return { edits, magic, byName, done: done ? { name: done[0], ...done[1] } : null, failed };
}

// --- browser -----------------------------------------------------------------

let CONTEXT = null;
async function openContext({ headed = HEADED, forLogin = false } = {}) {
  if (CONTEXT) return CONTEXT;
  if (!forLogin && !hasLogin()) throw new NoLogin(`no saved Riverside login yet. Run: riverside-studio.mjs login --client ${SLUG}`);
  const { chromium } = await import('playwright');
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const opts = {
    headless: !headed,
    ...(headed ? {} : { channel: 'chromium' }), // the full Chromium in new headless mode, not the headless shell
    viewport: { width: 1440, height: 950 },
    locale: 'en-US', timezoneId: TZ,
    acceptDownloads: false,
    args: ['--disable-blink-features=AutomationControlled'],
  };
  try {
    CONTEXT = await chromium.launchPersistentContext(PROFILE_DIR, opts);
    // Headless Chromium calls itself "HeadlessChrome"; wear the normal name the owner signed in with.
    const ua = await (CONTEXT.pages()[0] || (await CONTEXT.newPage())).evaluate(() => navigator.userAgent);
    if (/HeadlessChrome/.test(ua)) {
      await CONTEXT.close();
      CONTEXT = await chromium.launchPersistentContext(PROFILE_DIR, { ...opts, userAgent: ua.replace('HeadlessChrome', 'Chrome') });
    }
  } catch (e) {
    if (/ProcessSingleton|already in use|SingletonLock/i.test(e.message)) {
      throw new Error('the Riverside profile is already open in another window (is a login window still up?). Close it and run again.');
    }
    throw e;
  }
  return CONTEXT;
}
async function closeContext() { if (CONTEXT) { try { await CONTEXT.close(); } catch {} CONTEXT = null; } }
const page0 = async (ctx) => ctx.pages()[0] || (await ctx.newPage());
const onLoginPage = (u) => /\/(login|signin|sign-in|signup|auth)\b/i.test(new URL(u).pathname);

/** Save a screenshot under shots/, return its path. */
async function shot(page, name) {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const p = path.join(SHOTS_DIR, `${new Date().toISOString().replace(/[:.]/g, '-')}-${name}.png`);
  await page.screenshot({ path: p }).catch(() => {});
  return p;
}

/** Every visible clickable thing on the page, as short labels (for probe + error reports). */
async function clickables(page) {
  return page.evaluate(() => {
    const out = [];
    const els = document.querySelectorAll('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], input, [data-testid]');
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
      const tid = el.getAttribute('data-testid');
      out.push(`${el.tagName.toLowerCase()}${tid ? `[data-testid=${tid}]` : ''}${el.getAttribute('href') ? ` href=${el.getAttribute('href').slice(0, 80)}` : ''} "${label}" @${Math.round(r.x)},${Math.round(r.y)}`);
    }
    return out;
  });
}

// --- commands ----------------------------------------------------------------

async function cmdLogin() {
  const ctx = await openContext({ headed: true, forLogin: true });
  const page = await page0(ctx);
  await page.goto(`${APP}/dashboard`, { waitUntil: 'domcontentloaded' }).catch((e) => warn(`nav note: ${e.message}`));
  log(`A browser window is open on this computer. Sign into Riverside there. Waiting up to ${LOGIN_WAIT_MIN} minutes...`);
  const deadline = Date.now() + LOGIN_WAIT_MIN * 60000;
  let ok = false;
  let away = 0; // signed in = off the /login page (Riverside sends a signed out visitor back to it) for ~9s running
  while (Date.now() < deadline) {
    await sleep(3000);
    const u = page.url();
    away = /riverside\.(fm|com)/.test(u) && !onLoginPage(u) ? away + 1 : 0;
    if (away >= 3) { ok = true; break; }
  }
  if (!ok) throw new Error(`no login after ${LOGIN_WAIT_MIN} minutes; window closed. Run login again when ready.`);
  await sleep(4000);
  const body = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
  if (STUDIO_SLUG && !body.toLowerCase().includes(STUDIO_SLUG.replace(/-/g, ' ').toLowerCase().split(' ')[0])) warn('signed in, but the dashboard does not obviously show your studio. Is this the right Riverside account?');
  const cookies = (await ctx.cookies()).filter((c) => /riverside/.test(c.domain)).map((c) => `${c.domain}:${c.name}`);
  saveState({ loggedInAt: nowIso(), blockedSince: null, blockedReason: null, textedAt: null, cookieNames: cookies });
  log('Signed in. The login is saved in the browser profile; this window will close.');
}

/** Opens the dashboard and confirms the session still works (throws Stopped if not). */
async function checkSession(page) {
  await page.goto(`${APP}/dashboard`, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 6; i++) {
    await sleep(2000);
    if (onLoginPage(page.url())) throw new Stopped('Riverside showed its sign in page');
  }
}

async function cmdStatus() {
  const st = loadState();
  log(`login: ${hasLogin() ? `saved ${st.loggedInAt}` : 'none yet (run login)'}`);
  log(`stopped: ${standingStop() || 'no'}`);
  for (const [id, r] of Object.entries(st.made || {})) log(`recording ${id.slice(0, 8)}: ${r.status}${r.error ? ` (${r.error})` : ''}${r.editName ? `, edit "${r.editName}"` : ''}`);
  if (positionals[0] === 'live' && hasLogin()) {
    const page = await page0(await openContext());
    await checkSession(page);
    log('live check: signed in');
  }
}

async function cmdProbe() {
  const url = positionals[0] || `${APP}/dashboard`;
  const page = await page0(await openContext());
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await sleep(Number(positionals[1] || 8) * 1000);
  const p = await shot(page, 'probe');
  log(`url now: ${page.url()}`);
  log(`screenshot: ${p}`);
  for (const c of await clickables(page)) console.log('  ' + c);
}

// --- the clicks --------------------------------------------------------------

/** Wait for an element; if it never shows, save a screenshot and throw PageChanged. */
async function need(page, selector, step, timeout = 30000) {
  const loc = page.locator(selector).first();
  try { await loc.waitFor({ state: 'visible', timeout }); return loc; }
  catch { throw new PageChanged(step, await shot(page, 'failed')); }
}
async function press(page, selector, step, timeout) {
  const loc = await need(page, selector, step, timeout);
  try { await loc.click({ timeout: 10000 }); } catch { throw new PageChanged(step, await shot(page, 'failed')); }
  await sleep(1500);
}

/** "26:45" or "1:02:10" -> minutes. */
const minutesIn = (s) => {
  const m = (s || '').match(/\b(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\b/);
  return m ? Number(m[1] || 0) * 60 + Number(m[2]) + Number(m[3]) / 60 : null;
};

/** The recording's card on its project's Recordings tab, found by the recording id in its html. */
async function recordingCard(page, rec) {
  if (!STUDIO_SLUG) throw new Error('brand.yaml has no podcast.autopilot.riverside_studio_slug (the studio name in Riverside web addresses)');
  await page.goto(`${APP}/dashboard/studios/${STUDIO_SLUG}/projects/${rec.project_id}?activeTab=recordings`, { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  if (onLoginPage(page.url())) throw new Stopped('Riverside showed its sign in page');
  await need(page, '[data-testid=recording-container]', "the project's Recordings tab", 45000);
  await sleep(2000);
  const idx = await page.evaluate((id) => [...document.querySelectorAll('[data-testid=recording-container]')]
    .findIndex((c) => c.outerHTML.includes(id)), rec.recording_id);
  if (idx < 0) throw new PageChanged('finding the recording on its project page', await shot(page, 'failed'));
  const card = page.locator('[data-testid=recording-container]').nth(idx);
  return { card, minutes: minutesIn(await card.innerText().catch(() => '')) };
}

/**
 * Recording card ... -> Create Magic Episode. From the recording's own menu this starts generating
 * at once with the template saved under Personalize (no window; learned the hard way 2026-10-09,
 * a test click made a second Magic Episode). If Riverside ever adds its Generate window here too,
 * press its Generate button.
 */
async function generateMagicEpisode(page, card) {
  try { await card.locator('[aria-label="More actions"]').first().click({ timeout: 10000 }); }
  catch { throw new PageChanged("the recording's ... menu", await shot(page, 'failed')); }
  await sleep(1500);
  const item = await need(page, 'text="Create Magic Episode"', 'Create Magic Episode in the recording menu', 10000);
  await shot(page, 'generate-menu');
  if (DRY) { log('[dry-run] would press Create Magic Episode'); await page.keyboard.press('Escape'); return null; }
  const at = nowIso();
  try { await item.click({ timeout: 10000 }); } catch { throw new PageChanged('Create Magic Episode in the recording menu', await shot(page, 'failed')); }
  await sleep(4000);
  const windowGenerate = page.locator('[data-testid=ai-drafts-modal-generate-button]');
  if (await windowGenerate.isVisible().catch(() => false)) await press(page, '[data-testid=ai-drafts-modal-generate-button]', 'the Generate button');
  await sleep(4000);
  await shot(page, 'generate-pressed');
  return at;
}

/**
 * After Generate: the new Magic Episode is listed by the API at once (already "finalized"), but
 * Riverside is still rendering it, so also wait until the project page stops showing
 * "Generating Magic Episode... N%" (took about 4 minutes for a 27 minute episode).
 */
async function waitForMagic(page, rec, since) {
  const deadline = Date.now() + GENERATE_WAIT_MIN * 60000;
  let m = null;
  while (Date.now() < deadline && !m) {
    await sleep(20000);
    m = (await standing(rec)).magic.find((e) => atOrAfter(e.created_date, since));
  }
  if (!m) throw new Error(`Create Magic Episode was pressed but no new Magic Episode showed up within ${GENERATE_WAIT_MIN} minutes`);
  log(`Riverside is making "${m.name}"; waiting for it to finish`);
  while (Date.now() < deadline) {
    await sleep(30000);
    await page.goto(`${APP}/dashboard/studios/${STUDIO_SLUG}/projects/${rec.project_id}`, { waitUntil: 'domcontentloaded' });
    await sleep(10000);
    if (onLoginPage(page.url())) throw new Stopped('Riverside showed its sign in page');
    const busy = await page.evaluate(() => /Generating Magic Episode/i.test(document.body?.innerText || '')).catch(() => true);
    if (!busy) { log(`"${m.name}" is ready`); return m; }
  }
  throw new Error(`"${m.name}" was still generating after ${GENERATE_WAIT_MIN} minutes`);
}

/** Open an edit in the editor and wait until its Export button works. Returns the template switches it shows. */
async function openEditor(page, rec, edit) {
  await page.goto(`${APP}/dashboard/editor/${rec.recording_id}/${edit.clip_id}`, { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  if (onLoginPage(page.url())) throw new Stopped('Riverside showed its sign in page');
  const btn = await need(page, 'button[data-testid=share-dropdown-btn]', "the editor's Export button", 90000);
  const ready = () => btn.evaluate((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true').catch(() => false);
  for (let i = 0; i < 60 && !(await ready()); i++) await sleep(3000); // greyed out until the edit has loaded
  if (!(await ready())) throw new PageChanged('the editor never finished loading the Magic Episode', await shot(page, 'failed'));
  await sleep(4000);
  const switches = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[role=switch]')]
    .map((s) => [s.getAttribute('data-testid') || '', s.getAttribute('aria-checked') === 'true'])
    .filter(([k]) => /^(setApplyBrand|magicAudio|setSmartMute|setSmartLayout|removePauses|removeFillerWords)-switch$/.test(k))
    .map(([k, v]) => [k.replace(/-switch$/, ''), v])));
  log(`editor open on "${edit.name}"; template switches: ${JSON.stringify(switches)}`);
  return { switches };
}

/** Editor -> Export -> Export -> the Video or Audio tab -> 1080p HD / MP3 -> press export. */
async function exportOne(page, kind) {
  const panelButton = '[data-testid=share-dropdown-menu] [data-testid=export-button]';
  if (!(await page.locator(panelButton).isVisible().catch(() => false))) {
    if (!(await page.locator('[data-testid=share-dropdown-menu]').isVisible().catch(() => false))) {
      await press(page, 'button[data-testid=share-dropdown-btn]', 'the Export button');
    }
    await press(page, 'button[data-testid=share-dropdown-export]', 'Export in the Export menu');
  }
  await need(page, panelButton, 'the Export clip panel', 15000);
  const tab = kind === 'video' ? 'Video' : 'Audio';
  await press(page, `[data-testid=share-dropdown-menu] [role=tab]:text-is("${tab}")`, `the ${tab} tab`);
  const picker = kind === 'video' ? '[data-testid="video-quality-select.toggle"]' : '[data-testid="audio-format-select.toggle"]';
  const want = kind === 'video' ? /1080/ : /mp3/i;
  const current = async () => (await (await need(page, picker, `the ${kind} quality picker`)).innerText()).trim();
  if (!want.test(await current())) {
    await press(page, picker, `the ${kind} quality picker`);
    await press(page, kind === 'video' ? '[role=option]:has-text("1080")' : '[data-testid="audio-format-select.option.MP3"]', `the ${kind === 'video' ? '1080p' : 'MP3'} option`);
  }
  const quality = await current();
  if (!want.test(quality)) throw new PageChanged(`setting the ${kind} quality (it still shows ${quality})`, await shot(page, 'failed'));
  const label = (await page.locator(panelButton).innerText()).trim();
  log(`${kind}: ${quality}, button "${label}"`);
  await shot(page, `export-${kind}-ready`);
  if (DRY) { log(`[dry-run] would press "${label}"`); return; }
  await press(page, panelButton, `the "${label}" button`);
  await sleep(6000);
  await shot(page, `export-${kind}-pressed`);
}

// --- make one recording ----------------------------------------------------------

const newest = (a, b) => Date.parse(b.created_date) - Date.parse(a.created_date);

/**
 * Get one recording to "1080p video + MP3 exported". Returns the status it ends in:
 * exported · exporting (pressed, still rendering) · waiting (give Riverside time) · skipped · failed · dry-run.
 */
async function makeRecording(rec) {
  const id = rec.recording_id;
  const tag = `${rec.name} (${rec.created_date.slice(0, 10)}, ${id.slice(0, 8)})`;
  const prev = (loadState().made || {})[id] || {};
  const row = { ...prev, name: rec.name, project: rec.project_id, recordedAt: rec.created_date, lastTry: nowIso() };
  const save = (patch) => {
    Object.assign(row, patch);
    log(`${tag}: ${row.status}${row.error ? ` (${row.error})` : ''}`);
    saveState({ made: { ...(loadState().made || {}), [id]: row } });
    return row.status;
  };

  if (!FORCE && JUNK.test(rec.name || '')) return save({ status: 'skipped', error: 'test or junk name' });
  if (!hasVideo(rec)) return save({ status: 'skipped', error: 'no video tracks' });

  let s = await standing(rec);
  const finish = (d) => save({ status: 'exported', editName: d.name, videoExportId: d.video.export_id, audioExportId: d.audio.export_id, doneAt: nowIso(), error: null, shot: null });
  if (s.done) return finish(s.done);

  // Pressed Export recently and the files are still rendering: never press twice, just wait.
  const pressedRecently = prev.exportPressedAt && Date.now() - Date.parse(prev.exportPressedAt) < 3 * 3600000;

  try {
    if (!pressedRecently) {
      row.attempts = (prev.attempts || 0) + 1;
      const page = await page0(await openContext());
      await checkSession(page);
      const { card, minutes } = await recordingCard(page, rec);
      row.minutes = minutes === null ? null : Math.round(minutes * 10) / 10;
      if (!FORCE && minutes !== null && minutes < MIN_MINUTES) return save({ status: 'skipped', error: `only ${row.minutes} minutes, a test` });

      // Which edit: one that already has half its exports, else the newest Magic Episode.
      // (only episode edits count: a Magic Clip exported on its own must never get an MP3 twin)
      const half = Object.entries(s.byName).find(([name, g]) => /episode/i.test(name) && (g.video || g.audio));
      let edit = (half && s.edits.filter((e) => e.name === half[0]).sort(newest)[0]) || s.magic[0] || null;
      let generated = false;
      if (!edit) {
        const ageH = (Date.now() - Date.parse(rec.created_date)) / 3600000;
        if (!FORCE && ageH < AUTOGEN_GRACE_H) return save({ status: 'waiting', error: 'Riverside usually makes the Magic Episode itself within about 30 minutes; checking again next run' });
        const at = await generateMagicEpisode(page, card);
        if (!at) return save({ status: 'dry-run', error: null });
        save({ status: 'generating', generatedAt: at, error: null });
        edit = await waitForMagic(page, rec, at);
        generated = true;
      }
      save({ status: 'exporting', editId: edit.clip_id, editName: edit.name, error: null });

      let { switches } = await openEditor(page, rec, edit);
      // Riverside's own Magic Episode normally carries the saved template. If the brand is off on
      // this one (made before the template changed?), make a fresh one with the template, once.
      if (switches.setApplyBrand === false && !generated && !half) {
        log(`"${edit.name}" has the brand switched off; making a fresh Magic Episode with the saved template`);
        const again = await recordingCard(page, rec);
        const at = await generateMagicEpisode(page, again.card);
        if (!at) return save({ status: 'dry-run', error: null });
        edit = await waitForMagic(page, rec, at);
        save({ editId: edit.clip_id, editName: edit.name });
        ({ switches } = await openEditor(page, rec, edit));
      }
      row.switches = switches;

      const g = s.byName[edit.name] || {};
      if (!g.video) await exportOne(page, 'video');
      if (!g.audio) await exportOne(page, 'audio');
      await closeContext();
      if (DRY) return save({ status: 'dry-run', error: null });
      save({ status: 'exporting', exportPressedAt: nowIso(), shot: null });
    } else {
      log(`${tag}: Export was pressed at ${prev.exportPressedAt}; waiting for Riverside to finish the files`);
    }
    if (NO_WAIT) return row.status;

    const since = row.exportPressedAt;
    const deadline = Date.now() + EXPORT_WAIT_MIN * 60000;
    while (Date.now() < deadline) {
      await sleep(30000);
      s = await standing(rec);
      if (s.done) return finish(s.done);
      const bad = s.failed.find((x) => x.name === row.editName && atOrAfter(x.created_date, since));
      if (bad) return save({ status: 'failed', error: `Riverside says the ${bad.type} export failed (${bad.error || bad.status})`, exportPressedAt: null });
    }
    return save({ status: 'exporting', error: `Export was pressed but the files were not ready after ${EXPORT_WAIT_MIN} minutes; the next run checks again` });
  } catch (e) {
    if (e instanceof Stopped || e instanceof NoLogin) throw e;
    await closeContext();
    if (e instanceof PageChanged) return save({ status: 'failed', error: `Riverside's page did not behave at: ${e.step}`, shot: e.shot });
    return save({ status: 'failed', error: e.message || String(e) });
  }
}

/** A full id, or the first 8 characters of one from the last 60 days. */
async function findRecording(idOrPrefix) {
  if (!idOrPrefix) throw new Error('usage: riverside-studio.mjs make <recordingId>');
  if (idOrPrefix.length >= 36) return api(`/recordings/${idOrPrefix}`);
  const hit = (await recentRecordings(60)).find((r) => r.recording_id.startsWith(idOrPrefix));
  if (!hit) throw new Error(`no recording in the last 60 days starts with ${idOrPrefix}`);
  return hit;
}

let EXIT = 0;
async function cmdMake() {
  const res = await makeRecording(await findRecording(positionals[0]));
  if (res === 'failed') EXIT = 3;
}

async function cmdAuto() {
  const made = loadState().made || {};
  const recs = (await recentRecordings(LOOKBACK_DAYS))
    .filter((r) => !JUNK.test(r.name || '') && hasVideo(r))
    .filter((r) => {
      const m = made[r.recording_id];
      if (!m) return true;
      if (m.status === 'exported' || m.status === 'skipped') return false;
      return !(m.status === 'failed' && (m.attempts || 0) >= MAX_ATTEMPTS);
    })
    .sort((a, b) => Date.parse(a.created_date) - Date.parse(b.created_date));
  if (!recs.length) { log(`nothing to make (no new recording in the last ${LOOKBACK_DAYS} days needs an export)`); saveState({ lastAuto: nowIso() }); return; }
  for (const r of recs) {
    if ((await makeRecording(r)) === 'failed') EXIT = 3;
  }
  saveState({ lastAuto: nowIso() });
}

// --- main --------------------------------------------------------------------

const COMMANDS = { login: cmdLogin, status: cmdStatus, probe: cmdProbe, make: cmdMake, auto: cmdAuto };
const NEEDS_BROWSER = new Set(['probe', 'make', 'auto']);

async function main() {
  if (!COMMANDS[cmd]) {
    console.error(USAGE);
    process.exit(1);
  }
  const watchdog = setTimeout(() => {
    warn(`watchdog: still running after ${WATCHDOG_MIN} minutes; giving up`);
    closeContext().finally(() => process.exit(3));
  }, WATCHDOG_MIN * 60000);
  watchdog.unref();

  let code = 0;
  if (NEEDS_BROWSER.has(cmd) && standingStop()) {
    warn(`${cmd} skipped: still stopped (${standingStop()}). Run login to clear it.`);
    process.exit(4);
  }
  if (NEEDS_BROWSER.has(cmd) && !hasLogin()) {
    warn(`no saved Riverside login yet. Run: riverside-studio.mjs login --client ${SLUG}`);
    process.exit(2);
  }
  try {
    await COMMANDS[cmd]();
    code = EXIT;
  } catch (e) {
    if (e instanceof Stopped) { warn(`STOPPED: ${e.reason}`); await recordStop(e.reason); code = 4; }
    else if (e instanceof NoLogin) { warn(e.message); code = 2; }
    else { warn(`${cmd} failed: ${e.stack || e.message || e}`); code = 1; }
  }
  await closeContext();
  clearTimeout(watchdog);
  process.exit(code);
}

await main();
