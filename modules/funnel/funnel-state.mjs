#!/usr/bin/env node
/**
 * funnel-state.mjs: count the funnel once a day (keyword comment -> DM -> link tap -> page visit ->
 * email -> inquiry) and say what is new since the last check. Counts only: the result never holds
 * an email, a handle or a ManyChat id.
 *
 *   build              reads the funnel tables (last 35 days) -> <cache>/<brand>/funnel/slice.json and report.md
 *   check              asks every tracked link whether it still answers (a HEAD request)
 *   anomaly            keyword comments but no DMs in 7 days -> tells the owner (ManyChat may have stopped)
 *   ledger             adds a day 7 line per Instagram post to the brand ledger's Performance table
 *   register <push-results.json> [<posts.json>]
 *                      records the posts a week run scheduled (one row per creative per channel)
 *   run                build, check, anomaly, ledger, then the brand's publish hook if it has one
 *
 *   --dry-run          reads happen; nothing is written, sent or published (build leaves slice-test.json)
 *   --client <slug>
 *
 * Windows: d7 and d30 are the last 7 and 30 full days in the brand's time zone plus today so far.
 * Test rows (is_test), bots, duplicate taps, src=test and the brand's funnel.test_users never count.
 * "Since the last check" counts rows CREATED between the last check and this one, so a good day
 * can never read as a negative number the way two rolling totals subtracted would.
 *
 * Publishing: when brand.yaml funnel.publish_cmd is set, `run` runs it with SM_FUNNEL_SLICE set to
 * the slice file (for a live page or a dashboard of your own). Nothing is published otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { wantsHelp } from '../../lib/env.mjs';
import { notify } from '../../lib/notify.mjs';
import { ms, num, isLinkTap, countDelta, liveList, takeawayFor, insertLedgerRows, registryChannel, LEDGER_HEADING } from './lib.mjs';
import { openDb, and, eq } from './db.mjs';
import { funnelContext, parseFlags, readJson, writeJsonAtomic, testUsers, log as mkLog, warn as mkWarn } from './common.mjs';

const execFileP = promisify(execFile);
const log = mkLog('funnel'), warn = mkWarn('funnel');
const LOOKBACK_DAYS = 35;
const LIVE_DAYS = 14;
const LEDGER_AGE_DAYS = 7;
const ANOMALY_GAP_DAYS = 3;
const HISTORY_KEEP = 90;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const oneLine = (s, n = 90) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Pure: the windows, per magnet numbers and sources from loaded rows. Tested with fixtures. */
export function summarize(data, registry, { nowMs, w7, w30 }) {
  const { clicks, pageviews, dms, leads, inquiries, posts, latestDaily } = data;
  const inWin = (iso, start) => { const t = ms(iso); return Number.isFinite(t) && t >= start && t <= nowMs + 60000; };
  const taps = clicks.filter((c) => isLinkTap(c, registry));
  const human = taps.filter((c) => !c.is_bot && !c.is_dup);
  const when = (p) => ms(p.posted_at) || ms(p.scheduled_at);
  const kwOfPost = (p) => (p.ig_media_id && num(latestDaily.get(p.ig_media_id)?.keyword_comments)) || 0;
  const window = (start) => {
    const postsIn = posts.filter((p) => { const t = when(p); return Number.isFinite(t) && t >= start && t <= nowMs + 60000; });
    return {
      posts: new Set(postsIn.map((p) => p.creative_id)).size,
      kwComments: postsIn.filter((p) => p.channel === 'instagram').reduce((a, p) => a + kwOfPost(p), 0),
      dms: dms.filter((d) => d.step === 'dm_sent' && inWin(d.created_at, start)).length,
      linkTaps: taps.filter((c) => inWin(c.created_at, start)).length,
      humanClicks: human.filter((c) => inWin(c.created_at, start)).length,
      visits: pageviews.filter((v) => inWin(v.created_at, start)).length,
      optins: leads.filter((l) => inWin(l.created_at, start)).length,
      inquiries: inquiries.filter((q) => inWin(q.created_at, start)).length,
    };
  };
  const magnets = registry.magnets.filter((m) => m.keyword || m.gated).map((m) => {
    const per = (start) => ({
      dms: dms.filter((d) => d.step === 'dm_sent' && inWin(d.created_at, start) && (d.magnet === m.id || (m.keyword && String(d.keyword || '').toUpperCase() === m.keyword))).length,
      clicks: human.filter((c) => c.slug === m.id && inWin(c.created_at, start)).length,
      optins: leads.filter((l) => l.magnet === m.id && inWin(l.created_at, start)).length,
    });
    return { id: m.id, label: m.label, keyword: m.keyword, d7: per(w7), d30: per(w30) };
  });
  const src = new Map();
  for (const c of human) if (inWin(c.created_at, w30)) { const k = c.src || 'direct'; const r = src.get(k) || { src: k, clicks30: 0, optins30: 0 }; r.clicks30++; src.set(k, r); }
  for (const l of leads) if (inWin(l.created_at, w30)) { const k = l.source || 'direct'; const r = src.get(k) || { src: k, clicks30: 0, optins30: 0 }; r.optins30++; src.set(k, r); }
  return { windows: { d7: window(w7), d30: window(w30) }, magnets, sources: [...src.values()].sort((a, b) => b.clicks30 - a.clicks30 || b.optins30 - a.optins30) };
}

/** The report the owner reads (plain Markdown). */
export function reportMarkdown(slice, brand) {
  const d7 = slice.windows.d7, d30 = slice.windows.d30, dl = slice.delta;
  const L = [`# Funnel, ${brand}, ${String(slice.updatedAt).slice(0, 10)}`, ''];
  if (dl) L.push(`Since the last check: ${dl.kwComments} keyword comments, ${dl.dms} DMs, ${dl.humanClicks} link taps, ${dl.visits} visits, ${dl.optins} emails, ${dl.inquiries} inquiries${dl.followers != null ? `, followers ${dl.followers >= 0 ? '+' : ''}${dl.followers}` : ''}.`, '');
  L.push('| | 7 days | 30 days |', '|---|---|---|');
  for (const [k, label] of [['posts', 'Posts'], ['kwComments', 'Keyword comments'], ['dms', 'DMs sent'], ['humanClicks', 'Link taps (people)'], ['visits', 'Page visits'], ['optins', 'Emails given'], ['inquiries', 'Inquiries']]) L.push(`| ${label} | ${d7[k]} | ${d30[k]} |`);
  if (slice.magnets.length) {
    L.push('', '| Magnet | DMs 7d | Taps 7d | Emails 7d | DMs 30d | Taps 30d | Emails 30d |', '|---|---|---|---|---|---|---|');
    for (const m of slice.magnets) L.push(`| ${m.keyword || m.id} | ${m.d7.dms} | ${m.d7.clicks} | ${m.d7.optins} | ${m.d30.dms} | ${m.d30.clicks} | ${m.d30.optins} |`);
  }
  if (slice.notes.length) L.push('', '## Notes', ...slice.notes.map((n) => `- ${n}`));
  return L.join('\n') + '\n';
}

async function main() {
  const { flags, pos } = parseFlags(process.argv.slice(2));
  const cmd = pos[0];
  if (!cmd || flags.help) { console.log(USAGE); return cmd ? 0 : 1; }
  const DRY = !!flags['dry-run'];
  const ctx = await funnelContext();
  const { project, registry, clock } = ctx;
  const db = openDb(project.slug);
  const SLICE = path.join(ctx.dir, 'slice.json'), SLICE_TEST = path.join(ctx.dir, 'slice-test.json');
  const brand = project.data.brand_name || project.data.name || project.slug;
  const tests = new Set(testUsers(project));
  const isTestHandle = (u) => !!u && tests.has(String(u).replace(/^@/, '').toLowerCase());

  async function loadData() {
    const today = clock.ymd();
    const sinceMs = clock.midnightMs(clock.ymdShift(today, -LOOKBACK_DAYS));
    const sinceIso = new Date(sinceMs).toISOString();
    const recent = (r) => ms(r.created_at) >= sinceMs && !r.is_test;
    const q = `is_test=eq.false&created_at=gte.${sinceIso}`;
    const [clicksRaw, pageviews, dmsRaw, leadsRaw, inquiries, posts, dailyRows, accountRows] = await Promise.all([
      db.select('clicks', { query: q, where: recent }), db.select('pageviews', { query: `${q}&is_bot=eq.false`, where: (r) => recent(r) && !r.is_bot }),
      db.select('dms', { query: q, where: recent }), db.select('leads', { query: q, where: recent }), db.select('inquiries', { query: q, where: recent }),
      db.select('posts', { query: `or=(posted_at.gte.${sinceIso},scheduled_at.gte.${sinceIso})`, where: (p) => (ms(p.posted_at) || ms(p.scheduled_at)) >= sinceMs }),
      db.select('daily', { query: `pulled_at=gte.${sinceIso}`, where: (r) => ms(r.pulled_at) >= sinceMs }),
      db.select('account', { query: `day=gte.${clock.ymdShift(today, -LOOKBACK_DAYS)}`, where: (r) => r.day >= clock.ymdShift(today, -LOOKBACK_DAYS) }),
    ]);
    const clicks = clicksRaw.filter((c) => c.src !== 'test');
    const dms = dmsRaw.filter((d) => !isTestHandle(d.ig_username));
    const leads = leadsRaw.filter((l) => !isTestHandle(l.ig_username));
    const latestDaily = new Map(), day7Daily = new Map();
    for (const r of dailyRows) {
      const cur = latestDaily.get(r.ig_media_id);
      if (!cur || (r.pulled_on || '') > (cur.pulled_on || '')) latestDaily.set(r.ig_media_id, r);
      if (num(r.age_days) !== null && r.age_days >= LEDGER_AGE_DAYS) { const c7 = day7Daily.get(r.ig_media_id); if (!c7 || r.age_days < c7.age_days) day7Daily.set(r.ig_media_id, r); }
    }
    return { today, sinceIso, clicks, pageviews, dms, leads, inquiries, posts, dailyRows, accountRows, latestDaily, day7Daily };
  }

  const cmds = {
    async build() {
      const prev = readJson(SLICE, null);
      const toMs = Date.now();
      const data = await loadData();
      const nowMs = Date.now();
      const w7 = clock.midnightMs(clock.ymdShift(data.today, -7)), w30 = clock.midnightMs(clock.ymdShift(data.today, -30));
      const { windows, magnets, sources } = summarize(data, registry, { nowMs, w7, w30 });
      const acct7 = data.accountRows.filter((r) => r.day >= clock.ymdShift(data.today, -7));
      const followersRow = [...data.accountRows].sort((a, b) => String(a.day).localeCompare(String(b.day))).reverse().find((r) => num(r.followers) !== null);
      const sum = (f) => acct7.reduce((a, r) => a + (num(r[f]) || 0), 0);
      const account = { followers: followersRow ? followersRow.followers : null, reach7: acct7.length ? sum('reach') : null, profileLinkTaps7: acct7.length ? sum('profile_links_taps') : null, follows7: acct7.length ? sum('follows') : null };
      // since the last check: from where the last check stopped (24 hours back on a first run), never older than what was loaded
      let fromMs = ms(prev?.delta?.to);
      if (!Number.isFinite(fromMs)) fromMs = toMs - 24 * 3600000;
      fromMs = Math.min(Math.max(fromMs, ms(data.sinceIso)), toMs);
      const followers = num(account.followers) !== null && num(prev?.account?.followers) !== null ? account.followers - prev.account.followers : null;
      const delta = { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString(), ...countDelta(data, fromMs, toMs, registry), followers };
      const live = liveList(data.posts, clock.midnightMs(clock.ymdShift(data.today, -LIVE_DAYS)), toMs);
      const notes = [];
      if (!data.posts.length) notes.push('No posts registered yet (funnel-state.mjs register runs after a week is scheduled).');
      const unmatched = data.posts.filter((p) => p.channel === 'instagram' && !p.ig_media_id && ms(p.scheduled_at) < nowMs).length;
      if (unmatched) notes.push(`${plural(unmatched, 'post')} not matched to Instagram yet (tried again each run).`);
      const gaveUp = data.leads.filter((l) => l.newsletter_status === 'gave_up').length;
      if (gaveUp) notes.push(`${plural(gaveUp, 'email')} could not be added to the newsletter after 5 tries.`);
      const waiting = data.leads.filter((l) => ['error', 'pending'].includes(l.newsletter_status)).length;
      if (waiting) notes.push(`${plural(waiting, 'email')} waiting for a newsletter retry (newsletter.mjs retry puts them on a review page).`);
      if (!db.remote) notes.push('No database: link taps, visits, DMs and emails are counted only from rows imported by hand (db.mjs import).');
      for (const p of registry.problems) notes.push(`brand.yaml: ${p}`);
      const slice = { updatedAt: new Date().toISOString(), runStatus: { lastRun: new Date().toISOString(), result: 'ok' }, delta, windows, magnets, sources, account, live, unmatched, notes };
      log(`build: d7 posts ${windows.d7.posts} kw ${windows.d7.kwComments} dms ${windows.d7.dms} taps ${windows.d7.humanClicks} visits ${windows.d7.visits} emails ${windows.d7.optins} inquiries ${windows.d7.inquiries}`);
      if (DRY) { writeJsonAtomic(SLICE_TEST, slice); log(`[dry-run] slice.json not written; preview at ${SLICE_TEST}`); return slice; }
      if (prev) { const hist = path.join(ctx.dir, 'history'); writeJsonAtomic(path.join(hist, `${clock.ymd()}.json`), slice); const old = fs.readdirSync(hist).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); for (const f of old.slice(0, Math.max(0, old.length - HISTORY_KEEP))) fs.rmSync(path.join(hist, f), { force: true }); }
      writeJsonAtomic(SLICE, slice);
      fs.writeFileSync(path.join(ctx.dir, 'report.md'), reportMarkdown(slice, brand));
      log(`wrote ${SLICE} and report.md`);
      return slice;
    },
    async check() {
      const bad = [];
      for (const m of registry.magnets) {
        const url = registry.mode === 'go' ? `${registry.site}/go/${m.id}` : (m.landing || m.dest);
        if (!url || !/^https?:/.test(url)) continue;
        if (DRY) { log(`[dry-run] would check ${url}`); continue; }
        try { const r = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(10000) }); if (!(r.status >= 200 && r.status < 400)) bad.push(`${url} answered HTTP ${r.status}`); }
        catch (e) { bad.push(`${url} did not answer (${e.name === 'TimeoutError' ? 'timeout' : e.message})`); }
      }
      log(`check: ${registry.magnets.length} links, ${bad.length} bad${bad.length ? `: ${bad.join('; ')}` : ''}`);
      if (!DRY && bad.length) { const s = readJson(SLICE, null); if (s) { s.notes = [...new Set([...(s.notes || []), ...bad])]; writeJsonAtomic(SLICE, s); } }
      return bad;
    },
    async anomaly() {
      const s = readJson(DRY ? SLICE_TEST : SLICE, null) || readJson(SLICE, null);
      if (!s?.windows) throw new Error('no slice yet: run build first');
      const kw = s.windows.d7.kwComments || 0, dm = s.windows.d7.dms || 0;
      if (!(kw > 0 && dm === 0)) { log(`anomaly: fine (7 days: ${kw} keyword comments, ${dm} DMs)`); return false; }
      const msg = `${plural(kw, 'keyword comment')} on Instagram in 7 days but no DMs. ManyChat may have stopped: check the flows are Live and the API key works.`;
      const stFile = path.join(ctx.dir, 'anomaly-state.json'), st = readJson(stFile, {});
      if (Date.now() - (ms(st.lastAlert) || 0) < ANOMALY_GAP_DAYS * 86400000) { log('anomaly: already said in the last 3 days'); return true; }
      if (DRY) { log(`[dry-run] would tell the owner: ${msg}`); return true; }
      await notify({ title: 'Funnel: no DMs', body: msg, kind: 'failed' });
      writeJsonAtomic(stFile, { lastAlert: new Date().toISOString() });
      return true;
    },
    async ledger() {
      const data = await loadData();
      const human = data.clicks.filter((c) => isLinkTap(c, registry) && !c.is_bot && !c.is_dup);
      const todo = data.posts.filter((p) => p.channel === 'instagram' && !p.ledger_written && p.ig_media_id && data.day7Daily.has(p.ig_media_id));
      if (!todo.length) { log('ledger: nothing new at day 7'); return 0; }
      const reachDist = [...data.day7Daily.values()].map((d) => num(d.reach)).filter((r) => r !== null).sort((a, b) => a - b);
      const file = project.path('ledger', 'ledger.md');
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      const fmt = (v) => (num(v) === null ? '?' : v.toLocaleString('en-US'));
      const rows = [];
      for (const p of todo) {
        const d = data.day7Daily.get(p.ig_media_id);
        const KW = String(p.keyword || '').toUpperCase() || null;
        const channels = [...new Set(data.posts.filter((r) => r.creative_id === p.creative_id).map((r) => r.channel))].join(' + ');
        const take = takeawayFor({ reach: d.reach, keyword: KW, kwComments: num(d.keyword_comments) || 0, dms: data.dms.filter((x) => x.step === 'dm_sent' && x.post === p.creative_id).length, clicks: human.filter((c) => c.post === p.creative_id).length, optins: data.leads.filter((l) => l.post === p.creative_id).length, reachDist });
        if (text.includes(`[${p.creative_id}](`)) continue;
        rows.push(`| ${clock.parts(ms(p.posted_at || p.scheduled_at)).ymd} | ${p.permalink ? `[${p.creative_id}](${p.permalink})` : p.creative_id} · ${oneLine(p.caption, 60).replace(/\|/g, '/')} | ${channels} | ${fmt(d.reach)} / ${fmt(d.likes)} / ${fmt(d.comments)} / ${fmt(d.saved)} / ${fmt(d.views)} | ${take.replace(/\|/g, '/')} |`);
      }
      if (DRY) { for (const r of rows) log(`[dry-run] ledger row: ${r}`); return rows.length; }
      if (rows.length) { fs.writeFileSync(file, insertLedgerRows(text, rows)); log(`ledger: ${plural(rows.length, 'row')} added under "${LEDGER_HEADING}" in ${file}`); }
      for (const p of todo) await db.patch('posts', and(eq('creative_id', p.creative_id), eq('channel', 'instagram')), { ledger_written: true, updated_at: new Date().toISOString() });
      return rows.length;
    },
    async register() {
      const resultsFile = pos[1], postsFile = pos[2];
      if (!resultsFile || !fs.existsSync(resultsFile)) throw new Error('register needs <push-results.json> (push-results-real.json in the week\'s Gate 2 folder) and optionally the week\'s posts file');
      const raw = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
      const results = Array.isArray(raw) ? raw : raw?.results;   // week-push writes an array (real) or { results } (dry)
      const postsDoc = postsFile ? JSON.parse(fs.readFileSync(postsFile, 'utf8')) : [];
      const posts = Array.isArray(postsDoc) ? postsDoc : (postsDoc.posts || postsDoc.creatives || []);
      if (!Array.isArray(results)) throw new Error('push results must be a JSON array');
      const rows = results.filter((r) => r && r.ok && r.id && r.channel).map((r) => {
        const p = posts.find((x) => x.id === r.id);
        const row = { creative_id: r.id, channel: registryChannel(r.channel), buffer_post_id: r.post_id || null, scheduled_at: r.when || null, updated_at: new Date().toISOString() };
        const magnetId = p && (typeof p.magnet === 'string' ? p.magnet : p.magnet?.id);
        if (p?.caption) row.caption = p.caption;
        if (magnetId) { row.magnet = magnetId; row.keyword = (registry.magnets.find((m) => m.id === magnetId)?.keyword) || (p.magnet?.keyword ? String(p.magnet.keyword).toUpperCase() : null); }
        return row;
      });
      if (!rows.length) { log('register: no successful pushes to record'); return 0; }
      if (DRY) { for (const r of rows) log(`[dry-run] would record ${r.creative_id} on ${r.channel}${r.magnet ? ` (magnet ${r.magnet})` : ''}`); return rows.length; }
      log(`register: recorded ${await db.upsert('posts', rows, ['creative_id', 'channel'])} post rows`);
      return rows.length;
    },
    async run() {
      let result = 'ok';
      try { await cmds.build(); } catch (e) { warn(`build failed: ${e.message}`); return 1; }
      for (const step of ['check', 'anomaly', 'ledger']) { try { await cmds[step](); } catch (e) { result = 'partial'; warn(`${step} failed: ${e.message}`); } }
      if (DRY) { log('[dry-run] publish skipped'); return 0; }
      const s = readJson(SLICE, {}); s.runStatus = { lastRun: new Date().toISOString(), result }; writeJsonAtomic(SLICE, s);
      const hook = ctx.funnel.publish_cmd;
      if (hook) {
        try { await execFileP('/bin/sh', ['-c', String(hook)], { env: { ...process.env, SM_FUNNEL_SLICE: SLICE, SM_FUNNEL_REPORT: path.join(ctx.dir, 'report.md') }, timeout: 120000 }); log('publish hook ran'); }
        catch (e) { result = 'partial'; warn(`publish hook failed: ${e.message.split('\n')[0]}`); }
      }
      log(`run: ${result}`);
      return 0;
    },
  };
  if (!cmds[cmd]) { console.error(`unknown command "${cmd}"\n${USAGE}`); return 1; }
  const r = await cmds[cmd]();
  return typeof r === 'number' && cmd === 'run' ? r : 0;
}

const USAGE = 'usage: node funnel-state.mjs build|check|anomaly|ledger|register <push-results.json> [<posts.json>]|run [--dry-run] --client <slug>';

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (wantsHelp()) { console.log(USAGE); process.exit(0); }
  main().then((c) => process.exit(c)).catch((e) => { console.error(`error: ${e.message}`); process.exit(1); });
}
