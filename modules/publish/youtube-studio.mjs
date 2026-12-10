#!/usr/bin/env node
/**
 * youtube-studio.mjs: OPTIONAL. Set an approved video Public by clicking in YouTube Studio itself.
 *
 * Why a browser: a Google Cloud project that has not passed YouTube's audit gets every API upload locked
 * Private, and the API cannot make it Public (youtube.mjs make-public then fails). Until the audit, this
 * presses Visibility, Public, Done, Save in Studio, in its own saved browser profile, then asks the API whether
 * the video really is public. It only ever changes visibility; it never deletes or edits anything else.
 * It launches real Google Chrome through Playwright (Google refuses sign in from the bundled test browser).
 *
 *   youtube-studio.mjs login --client <slug>                 open a window; sign into the channel once
 *   youtube-studio.mjs status --client <slug> [live]         signed in? stopped?
 *   youtube-studio.mjs publish <videoId> --client <slug> --gate <dir> --id <id> [--dry-run] [--headed]
 *
 * --dry-run walks every step with screenshots and presses Undo instead of Save.
 * A Google sign in page stops the run and notifies the owner once; later runs skip the browser until `login`.
 * Profile: YOUTUBE_STUDIO_PROFILE_DIR, default <cache>/<slug>/youtube-studio-profile. Screenshots beside it in shots/.
 * Exit codes: 0 ok, 1 error, 2 no login yet, 4 stopped (signed out).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getKey, loadProject, projectKey, clientSlug, cacheDir, wantsHelp } from '../../lib/env.mjs';
import { jsonStore } from '../../lib/store.mjs';
import { notify } from '../../lib/notify.mjs';
import { requireApproval, approvalArgs } from './approval.mjs';

const SELF = path.dirname(fileURLToPath(import.meta.url));
const STUDIO = 'https://studio.youtube.com';
const USAGE = 'usage: youtube-studio.mjs login|status [live]|publish <videoId> --client <slug> [--gate <dir> --id <id>] [--dry-run] [--headed]';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log('[youtube-studio]', ...a);
class Stopped extends Error { constructor(reason) { super(reason); this.reason = reason; } }
class NoLogin extends Error {}
class PageChanged extends Error { constructor(step, shotPath) { super(`${step} (screenshot: ${shotPath})`); } }

async function main() {
  const argv = process.argv.slice(2);
  if (wantsHelp(argv) || !argv.length) { console.log(USAGE); return 0; }
  const cmd = argv[0]; const pos = argv.slice(1).filter((a, i, all) => !a.startsWith('--') && !['--client', '--gate', '--id'].includes(all[i - 1]));
  const DRY = argv.includes('--dry-run'), HEADED = argv.includes('--headed');
  const project = await loadProject(clientSlug(argv));
  const channelId = projectKey(project, 'publish.youtube.channel_id_env');
  const PROFILE = (getKey('YOUTUBE_STUDIO_PROFILE_DIR') || path.join(cacheDir(project.slug), 'youtube-studio-profile')).replace(/^~(?=\/|$)/, process.env.HOME);
  const SHOTS = path.join(path.dirname(PROFILE), 'youtube-studio-shots');
  const store = jsonStore('youtube-studio', { slug: project.slug });
  const st = () => store.read({});
  const save = patch => store.write({ ...st(), ...patch });
  const hasLogin = () => fs.existsSync(PROFILE) && !!st().loggedInAt;
  const home = channelId ? `${STUDIO}/channel/${channelId}` : STUDIO;
  const apiPrivacy = id => JSON.parse(execFileSync(process.execPath, [path.join(SELF, 'youtube.mjs'), 'status', id, '--client', project.slug], { encoding: 'utf8' }).trim().split('\n').pop()).privacyStatus;

  let CTX = null;
  const open = async ({ headed = HEADED, forLogin = false } = {}) => {
    if (CTX) return CTX;
    if (!forLogin && !hasLogin()) throw new NoLogin(`no saved Studio login yet. Run: node youtube-studio.mjs login --client ${project.slug}`);
    const { chromium } = await import('playwright');
    fs.mkdirSync(PROFILE, { recursive: true });
    const opts = { channel: 'chrome', headless: !headed, viewport: { width: 1440, height: 950 }, locale: 'en-US', acceptDownloads: false, ignoreDefaultArgs: ['--enable-automation'], args: ['--disable-blink-features=AutomationControlled'] };
    CTX = await chromium.launchPersistentContext(PROFILE, opts);
    const ua = await (CTX.pages()[0] || (await CTX.newPage())).evaluate(() => navigator.userAgent);
    if (/HeadlessChrome/.test(ua)) { await CTX.close(); CTX = await chromium.launchPersistentContext(PROFILE, { ...opts, userAgent: ua.replace('HeadlessChrome', 'Chrome') }); }
    for (const p of CTX.pages()) p.on('dialog', d => d.dismiss().catch(() => {}));
    return CTX;
  };
  const close = async () => { if (!CTX) return; const c = CTX; CTX = null; for (const p of c.pages()) await p.close({ runBeforeUnload: false }).catch(() => {}); await Promise.race([c.close().catch(() => {}), sleep(15000)]); };
  const page0 = async () => (await open()).pages()[0] || (await CTX.newPage());
  const shot = async (page, name) => { fs.mkdirSync(SHOTS, { recursive: true }); const p = path.join(SHOTS, `${new Date().toISOString().replace(/[:.]/g, '-')}-${name}.png`); await page.screenshot({ path: p }).catch(() => {}); return p; };
  const onSignIn = u => /accounts\.google\.com|ServiceLogin|\/signin/i.test(u);
  const clickFirst = async (page, sels, timeout = 15000) => { const end = Date.now() + timeout; while (Date.now() < end) { for (const s of sels) { const l = page.locator(s).first(); if (await l.isVisible().catch(() => false)) { await l.click(); return true; } } await sleep(500); } return false; };

  try {
    if (cmd === 'login') {
      const ctx = await open({ headed: true, forLogin: true }); const page = ctx.pages()[0] || (await ctx.newPage());
      await page.goto(home, { waitUntil: 'domcontentloaded' }).catch(() => {});
      log('A Chrome window is open. Sign into the Google account that manages the channel, and pick the channel if asked. Waiting up to 20 minutes.');
      const end = Date.now() + 20 * 60000; let on = 0;
      while (Date.now() < end && on < 3) { await sleep(3000); const u = page.url(); on = /studio\.youtube\.com/.test(u) && (!channelId || u.includes(channelId)) ? on + 1 : 0; }
      if (on < 3) throw new Error('no sign in after 20 minutes; run login again when ready');
      save({ loggedInAt: new Date().toISOString(), blockedSince: null, blockedReason: null });
      log('signed in; the login is saved in the browser profile');
    } else if (cmd === 'status') {
      log(`login: ${hasLogin() ? `saved ${st().loggedInAt}` : 'none yet (run login)'}; stopped: ${st().blockedSince ? st().blockedReason : 'no'}`);
      if (pos[0] === 'live' && hasLogin()) { const page = await page0(); await page.goto(home); await sleep(6000); if (onSignIn(page.url())) throw new Stopped('YouTube showed the Google sign in page'); log('live check: signed in'); }
    } else if (cmd === 'publish') {
      const id = pos[0]; if (!id) throw new Error('publish needs <videoId>');
      if (!DRY) requireApproval(approvalArgs(argv));
      const before = apiPrivacy(id);
      if (before === 'public') { log(`${id} is already public`); return 0; }
      if (st().blockedSince) throw new Stopped(`still stopped (${st().blockedReason}); run login to clear it`);
      const page = await page0();
      await page.goto(`${STUDIO}/video/${id}/edit`, { waitUntil: 'domcontentloaded' }); await sleep(4000);
      if (onSignIn(page.url())) throw new Stopped('YouTube showed the Google sign in page');
      if (!(await clickFirst(page, ['ytcp-video-metadata-visibility #select-button', 'ytcp-video-metadata-visibility', '#visibility-select', 'text=/^(Private|Unlisted)$/']))) throw new PageChanged('could not find the Visibility box', await shot(page, `${id}-fail-visibility`));
      await sleep(1500);
      if (!(await clickFirst(page, ['tp-yt-paper-radio-button[name="PUBLIC"]', '#privacy-radios [name="PUBLIC"]', '[role="radio"]:has-text("Public")']))) throw new PageChanged('could not find the Public choice', await shot(page, `${id}-fail-public`));
      await sleep(800);
      if (!(await clickFirst(page, ['ytcp-video-visibility-select #save-button', 'tp-yt-paper-dialog #save-button', 'ytcp-button:has-text("Done")', 'button:has-text("Done")'], 8000))) throw new PageChanged('could not find Done', await shot(page, `${id}-fail-done`));
      await sleep(1200); await shot(page, `${id}-ready-to-save`);
      if (DRY) { await clickFirst(page, ['ytcp-button:has-text("Undo changes")', 'button:has-text("Undo changes")'], 4000); log('dry run: stopped before Save; nothing changed'); return 0; }
      if (!(await clickFirst(page, ['ytcp-button#save', '#save', 'ytcp-button:has-text("Save")'], 8000))) throw new PageChanged('could not find Save', await shot(page, `${id}-fail-save`));
      let after = before; for (let i = 0; i < 10 && after !== 'public'; i++) { await sleep(3000); after = apiPrivacy(id); }
      if (after !== 'public') throw new PageChanged(`pressed Save but the API still says ${after}`, await shot(page, `${id}-fail-verify`));
      save({ lastPublish: { id, at: new Date().toISOString() } });
      log(`${id} is PUBLIC (confirmed by the API)`);
    } else { console.error(USAGE); return 1; }
    return 0;
  } catch (e) {
    if (e instanceof Stopped) { console.error(`[youtube-studio] STOPPED: ${e.reason}`); if (!DRY && !st().blockedSince) { save({ blockedSince: new Date().toISOString(), blockedReason: e.reason }); await notify({ title: 'YouTube Studio needs a sign in', body: `${e.reason}. Run youtube-studio.mjs login for ${project.slug}.`, kind: 'failed' }); } return 4; }
    if (e instanceof NoLogin) { console.error(`[youtube-studio] ${e.message}`); return 2; }
    console.error(`[youtube-studio] ${e.message}`); return 1;
  } finally { await close(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(c => process.exit(c));
