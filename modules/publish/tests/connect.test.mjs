import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import YAML from 'yaml';
import { ROOT, tmp, runNode } from './helpers.mjs';

const { makeStamp } = await import('../approval.mjs');

const PLUG = `import fs from 'node:fs';
export async function post(item, ctx) {
  fs.appendFileSync(ctx.options.log, JSON.stringify(item) + '\\n');
  return { ok: true, id: 'p-' + item.id + '-' + item.channel, published: item.channel === 'facebook' };
}
`;
const HOOK = `import fs from 'node:fs';
let s = ''; process.stdin.on('data', d => { s += d; }).on('end', () => fs.appendFileSync(process.argv[2], JSON.stringify({ env: process.env.PUBLICIST_EVENT, body: JSON.parse(s) }) + '\\n'));
`;

const clip = (id) => ({ id, kind: 'clip', assets: [`${id}.mp4`], caption: `Caption for ${id}.`, captionShape: 'line', duration: 24, ytTitle: `Title ${id}`, channel: 'instagram' });
const image = (id) => ({ id, kind: 'ig-image', assets: [`${id}.png`], caption: `Caption for ${id}.`, captionShape: 'line', channel: 'instagram' });

function fixture({ connections = null, stamped = true } = {}) {
  const home = tmp('sm-connect-');
  const proj = path.join(home, 'projects', 'acme'); fs.mkdirSync(proj, { recursive: true });
  const data = YAML.parse(fs.readFileSync(path.join(ROOT, 'projects', 'example', 'brand.yaml'), 'utf8'));
  data.slug = 'acme';
  const log = path.join(home, 'plug.jsonl'), hooks = path.join(home, 'hooks.jsonl');
  fs.writeFileSync(path.join(proj, 'poster.mjs'), PLUG);
  fs.writeFileSync(path.join(home, 'hook.mjs'), HOOK);
  if (connections) data.connections = connections({ log, hooks, hookCmd: `"${process.execPath}" "${path.join(home, 'hook.mjs')}" "${hooks}"` });
  fs.writeFileSync(path.join(proj, 'brand.yaml'), YAML.stringify(data));
  const gate = path.join(home, 'gate2'); fs.mkdirSync(gate);
  const creatives = [clip('c1'), image('t1'), clip('c2')];
  for (const c of creatives) fs.writeFileSync(path.join(gate, c.assets[0]), `bytes of ${c.id}`);
  fs.writeFileSync(path.join(gate, 'data.json'), JSON.stringify({ mode: 'creative', client: 'Acme', dateline: 'Week of test', creatives }));
  const sel = { mode: 'creative', approved: [{ id: 'c1', caption: 'Caption for c1.', channel: 'instagram', magnet: null }, { id: 't1', caption: 'Caption for t1.', channel: 'instagram', magnet: null }], rejected: ['c2'], fixes: [] };
  fs.writeFileSync(path.join(gate, 'selections.json'), JSON.stringify(stamped ? makeStamp(gate, sel) : { ...sel, _submitted: { at: new Date().toISOString(), via: 'review-server' } }));
  const lines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { home, gate, log, hooks, env: { PUBLICIST_HOME: home, PUBLICIST_CACHE_DIR: path.join(home, 'cache') }, posted: () => lines(log), fired: () => lines(hooks) };
}

const withPlug = ({ log, hooks, hookCmd }) => ({
  posting: { module: 'poster.mjs', log },
  hooks: { approved: { command: hookCmd }, scheduled: { command: hookCmd }, published: { command: hookCmd }, week_done: { command: hookCmd } },
});

function validate(schema, value, at = '$') {
  const errs = [];
  const typeOk = (t, v) => (t === 'null' ? v === null : t === 'array' ? Array.isArray(v) : t === 'integer' ? Number.isInteger(v) : t === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v) : typeof v === t);
  if ('const' in schema && value !== schema.const) errs.push(`${at}: not ${schema.const}`);
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${at}: ${value} not in enum`);
  if (schema.type && ![].concat(schema.type).some((t) => typeOk(t, value))) return [...errs, `${at}: wrong type`];
  if (schema.pattern && typeof value === 'string' && !new RegExp(schema.pattern).test(value)) errs.push(`${at}: pattern`);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) if (!(k in value)) errs.push(`${at}.${k}: missing`);
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties && schema.properties[k]) errs.push(...validate(schema.properties[k], v, `${at}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${at}.${k}: not allowed`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errs.push(...validate(schema.additionalProperties, v, `${at}.${k}`));
    }
  }
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, `${at}[${i}]`)));
  return errs;
}
const docSchema = () => {
  const md = fs.readFileSync(path.join(ROOT, 'docs', 'integrate.md'), 'utf8');
  const block = md.split('### manifest.json schema')[1].split('```json')[1].split('```')[0];
  return JSON.parse(block);
};

test('defaults are unchanged: no connections means Buffer, no hooks, nothing extra written', async () => {
  const { plugSpec } = await import('../../../lib/plugs.mjs');
  const { loadProject } = await import('../../../lib/env.mjs');
  const p = await loadProject('example');
  for (const k of ['posting', 'newsletter', 'storage', 'transcription']) assert.equal(plugSpec(p, k), null, k);
  const f = fixture();
  const plan = runNode('scripts/week-push.mjs', ['plan', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /2 scheduled, 0 drafts, 5 Buffer posts/);
  assert.match(plan.stdout, /Buffer cannot be read/);
  assert.doesNotMatch(plan.stdout, /hooks/);
  assert.ok(!fs.existsSync(path.join(f.gate, 'hooks-sent.json')));
  const bp = runNode('scripts/buffer-push.mjs', ['--client', 'acme', '--channel', 'instagram', '--type', 'reel', '--text', 'A caption.', '--media', path.join(f.gate, 'c1.mp4'), '--when', '2030-01-15T09:00:00-06:00', '--auto', '--dry-run'], f.env);
  assert.equal(bp.status, 0, bp.stderr);
  const shown = JSON.parse(bp.stdout.slice(0, bp.stdout.lastIndexOf('}') + 1));
  assert.equal(shown.schedulingType, 'automatic');
  assert.deepEqual(shown.metadata, { instagram: { type: 'reel', shouldShareToFeed: true } });
  assert.match(bp.stdout, /dry-run OK \(auto publish/);
});

test('a posting plug receives only stamped, approved items, and never a chat approval', () => {
  const f = fixture({ connections: withPlug });
  const dry = runNode('scripts/week-push.mjs', ['dry', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(dry.status, 0, dry.stdout + dry.stderr);
  assert.equal(f.posted().length, 0, 'a dry run never calls the plug');
  const real = runNode('scripts/week-push.mjs', ['real', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(real.status, 0, real.stdout + real.stderr);
  const got = f.posted();
  assert.equal(got.length, 5);
  assert.deepEqual([...new Set(got.map((i) => i.id))].sort(), ['c1', 't1']);
  for (const i of got) { assert.match(i.stamp_id, /^[0-9a-f]{16}$/); assert.equal(i.client, 'acme'); assert.ok(i.files.every((x) => path.isAbsolute(x))); }
  assert.equal(got.find((i) => i.id === 'c1' && i.channel === 'youtube').title, 'Title c1');
  assert.equal(got.find((i) => i.id === 'c1').kind, 'clip');
  const base = ['--client', 'acme', '--channel', 'instagram', '--type', 'reel', '--auto', '--text', 'x', '--when', '2030-01-15T09:00:00-06:00'];
  const rejected = runNode('scripts/buffer-push.mjs', [...base, '--media', path.join(f.gate, 'c2.mp4'), '--gate', f.gate, '--id', 'c2'], f.env);
  assert.match(rejected.stderr, /not approved on the review page \(it was rejected\)/);
  const chat = runNode('scripts/buffer-push.mjs', [...base, '--media', path.join(f.gate, 'c2.mp4'), '--gate', f.gate, '--id', 'c2', '--allow-chat-approval'], f.env);
  assert.match(chat.stderr, /--allow-chat-approval is refused/);
  fs.writeFileSync(path.join(f.gate, 'c1.mp4'), 'a cut nobody saw');
  const changed = runNode('scripts/buffer-push.mjs', [...base, '--media', path.join(f.gate, 'c1.mp4'), '--gate', f.gate, '--id', 'c1'], f.env);
  assert.match(changed.stderr, /not a file the reviewer approved/);
  assert.equal(f.posted().length, 5, 'refused sends never reach the plug');
  const forged = fixture({ connections: withPlug, stamped: false });
  const r = runNode('scripts/week-push.mjs', ['real', forged.gate, '--client', 'acme'], forged.env);
  assert.equal(r.status, 1);
  assert.equal(forged.posted().length, 0);
  assert.equal(forged.fired().length, 0);
});

test('hooks: real runs fire approved, scheduled, published and week_done once, with manifest entries', () => {
  const f = fixture({ connections: withPlug });
  assert.equal(runNode('scripts/week-push.mjs', ['dry', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env).status, 0);
  assert.equal(runNode('scripts/week-push.mjs', ['real', f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env).status, 0);
  const fired = f.fired();
  const by = (e) => fired.filter((x) => x.body.event === e);
  assert.deepEqual(by('approved').map((x) => x.body.entry.id).sort(), ['c1', 't1']);
  assert.deepEqual(by('scheduled').map((x) => x.body.entry.id).sort(), ['c1', 't1']);
  assert.deepEqual(by('published').map((x) => x.body.entry.id).sort(), ['c1', 't1']);
  assert.equal(by('week_done').length, 1);
  assert.equal(by('week_done')[0].body.manifest.items.length, 2);
  for (const x of fired) { assert.equal(x.env, x.body.event); assert.equal(x.body.client, 'acme'); assert.match(x.body.stamp_id, /^[0-9a-f]{16}$/); }
  const s = by('scheduled').find((x) => x.body.entry.id === 'c1').body.entry;
  assert.deepEqual(s.posts.map((p) => p.channel).sort(), ['facebook', 'instagram', 'youtube']);
  assert.equal(s.posts.find((p) => p.channel === 'instagram').post_id, 'p-c1-instagram');
  assert.equal(s.schedule, 'planned');
  assert.ok(!fired.some((x) => x.body.entry && x.body.entry.id === 'c2'));
  const again = runNode('scripts/export-week.mjs', [f.gate, '--client', 'acme'], f.env);
  assert.equal(again.status, 0, again.stderr);
  assert.equal(f.fired().length, fired.length, 'an event is sent once per submit');
});

test('hooks --dry-run prints the payloads and sends nothing; an unstamped gate fires nothing', () => {
  const f = fixture({ connections: withPlug });
  const r = runNode('modules/publish/connect.mjs', ['fire', 'scheduled', f.gate, '--client', 'acme', '--id', 'c1', '--dry-run'], f.env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dry run: scheduled c1 -> command/);
  const body = JSON.parse(r.stdout.slice(r.stdout.indexOf('{'), r.stdout.lastIndexOf('}') + 1));
  assert.equal(body.event, 'scheduled'); assert.equal(body.entry.id, 'c1'); assert.equal(body.entry.kind, 'clip');
  assert.equal(body.entry.captions.instagram, 'Caption for c1.');
  assert.equal(f.fired().length, 0);
  assert.ok(!fs.existsSync(path.join(f.gate, 'hooks-sent.json')));
  const ex = runNode('scripts/export-week.mjs', [f.gate, '--client', 'acme', '--dry-run'], f.env);
  assert.equal(ex.status, 0, ex.stderr);
  assert.match(ex.stdout, /dry run: approved t1 -> command/);
  assert.ok(!fs.existsSync(path.join(f.gate, 'export')));
  const forged = fixture({ connections: withPlug, stamped: false });
  const n = runNode('modules/publish/connect.mjs', ['fire', 'approved', forged.gate, '--client', 'acme'], forged.env);
  assert.equal(n.status, 1); assert.match(n.stdout, /not fired/);
  assert.equal(forged.fired().length, 0);
});

test('export-week writes a bundle whose manifest validates against the schema in docs/integrate.md', () => {
  const f = fixture();
  const r = runNode('scripts/export-week.mjs', [f.gate, '--client', 'acme', '--start', '2030-01-14'], f.env);
  assert.equal(r.status, 0, r.stderr);
  const out = path.join(f.gate, 'export');
  const m = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.deepEqual(validate(docSchema(), m), []);
  assert.deepEqual(m.items.map((i) => i.id), ['c1', 't1']);
  assert.deepEqual(m.skipped, [{ id: 'c2', why: 'rejected on the review page' }]);
  const c1 = m.items[0];
  assert.equal(c1.schedule, 'proposed');
  assert.match(c1.scheduled_at, /^2030-01-1\dT09:00:00-06:00$/);
  assert.deepEqual(c1.channels.map((c) => c.channel).sort(), ['facebook', 'instagram', 'youtube']);
  assert.equal(c1.approval_stamp_id, m.approval.stamp_id);
  for (const file of c1.files) {
    const copy = path.join(out, file.path);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(copy)).digest('hex'), file.sha256);
  }
  assert.equal(fs.readFileSync(path.join(out, 'items', 'c1', 'caption.instagram.txt'), 'utf8').trim(), 'Caption for c1.');
  assert.ok(!fs.existsSync(path.join(f.gate, 'hooks-sent.json')), 'no hooks named, nothing recorded');
  fs.writeFileSync(path.join(f.gate, 't1.png'), 'changed after the review');
  const bad = runNode('scripts/export-week.mjs', [f.gate, '--client', 'acme'], f.env);
  assert.equal(bad.status, 1); assert.match(bad.stderr, /not a file the reviewer approved/);
});

test('plug loader: module and command plugs, contracts enforced, built in names checked', async () => {
  const { normalizeSpec, loadPlug, runCommand } = await import('../../../lib/plugs.mjs');
  const dir = tmp('sm-plugs-');
  assert.equal(normalizeSpec(null, 'posting'), null);
  assert.deepEqual(normalizeSpec('buffer', 'posting'), { use: 'buffer' });
  assert.throws(() => normalizeSpec('postiz', 'posting'), /not built in/);
  fs.writeFileSync(path.join(dir, 'half.mjs'), 'export const queue = () => [];\n');
  await assert.rejects(loadPlug(normalizeSpec('half.mjs', 'posting', dir), 'posting'), /does not export post\(\)/);
  const cmd = await loadPlug({ command: `"${process.execPath}" -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(JSON.stringify({url:'https://cdn.example.com/'+JSON.parse(s).key, op:process.env.PUBLICIST_OP})))"` }, 'storage');
  assert.deepEqual(await cmd.put({ key: 'a.png' }), { ok: true, url: 'https://cdn.example.com/a.png', op: 'put' });
  const fail = await runCommand({ command: 'echo nope >&2; exit 3' }, 'storage', 'put', {});
  assert.equal(fail.ok, false); assert.equal(fail.why, 'nope');
});

test('newsletter and transcription plugs map onto their contracts', async () => {
  const { neutralSubscribe } = await import('../../funnel/newsletter.mjs');
  assert.deepEqual(neutralSubscribe({ email: 'a@example.com', utm_source: 'ig', utm_campaign: 'pricing', referring_site: 'https://example.com/p', send_welcome_email: false, double_opt_override: 'not_set', automation_ids: ['x'] }, 'magnet_pricing'),
    { email: 'a@example.com', magnet: 'pricing', source: 'ig', landing: 'https://example.com/p', welcome_email: false, double_opt: false, automations: ['x'], tags: ['magnet_pricing'] });
  const dir = tmp('sm-tx-plug-');
  const plug = path.join(dir, 'tx.mjs');
  fs.writeFileSync(plug, "export async function transcribe(a) { return [{ start: 0, end: 1.5, text: ' hello ' + a.language }]; }\n");
  const media = path.join(dir, 'a.wav');
  const ff = runNode('modules/library/transcribe.mjs', ['--help']);
  assert.match(ff.stdout, /cmd:<command>/);
  const { isPlugEngine, transcribeFile } = await import('../../library/transcribe.mjs');
  assert.ok(isPlugEngine(plug) && isPlugEngine('cmd:whisper') && !isPlugEngine('openai'));
  const { spawnSync } = await import('node:child_process');
  const mk = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', media]);
  if (mk.status !== 0) return;
  assert.deepEqual(await transcribeFile(media, { engine: plug }), [{ start: 0, end: 1.5, text: 'hello en' }]);
});
