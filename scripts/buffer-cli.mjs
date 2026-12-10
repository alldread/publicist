#!/usr/bin/env node
/**
 * buffer-cli.mjs: run the Buffer command line tool with the key from the social-machine env
 * file, so the key never has to be typed, exported or shown.
 *
 *   node buffer-cli.mjs posts list --organization-id "$ORG" --output json
 *   node buffer-cli.mjs channels list --output json          (the channel ids for the env file)
 *   node buffer-cli.mjs --help
 *
 * Everything after the script name is passed to `buffer` unchanged. The literal word ORG in
 * an argument value is replaced by BUFFER_ORG_ID from the env file, so the id is never typed.
 * buffer-push.mjs is the way to CREATE posts; this is for reading the queue, looking up
 * channel ids, and turning a leftover scheduled post into a draft.
 */
import { spawnSync } from 'node:child_process';
import { getKey, loadEnv, bufferCmd } from '../lib/env.mjs';

loadEnv();
const args = process.argv.slice(2);
const tool = bufferCmd();
const help = args.length === 0 || args.includes('--help') || args.includes('-h');
if (!help && !getKey('BUFFER_API_KEY')) { console.error('error: BUFFER_API_KEY is not set in the social-machine env file'); process.exit(1); }
const org = getKey('BUFFER_ORG_ID');
const passed = args.map(a => (a === 'ORG' ? org : a));
if (!help && args.includes('ORG') && !org) { console.error('error: BUFFER_ORG_ID is not set in the social-machine env file'); process.exit(1); }
const r = spawnSync(tool.cmd, [...tool.pre, ...(passed.length ? passed : ['--help'])], { stdio: 'inherit', env: process.env });
if (r.error) { console.error(r.error.code === 'ENOENT' ? 'error: the Buffer command line tool is not installed. Run: node scripts/doctor.mjs --install' : `error: ${r.error.message}`); process.exit(1); }
process.exit(r.status ?? 1);
