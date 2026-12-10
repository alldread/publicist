#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { getKey, loadEnv, bufferCmd } from '../lib/env.mjs';

loadEnv();
const args = process.argv.slice(2);
const tool = bufferCmd();
const help = args.length === 0 || args.includes('--help') || args.includes('-h');
if (!help && !getKey('BUFFER_API_KEY')) { console.error('error: BUFFER_API_KEY is not set in the publicist env file'); process.exit(1); }
const org = getKey('BUFFER_ORG_ID');
const passed = args.map(a => (a === 'ORG' ? org : a));
if (!help && args.includes('ORG') && !org) { console.error('error: BUFFER_ORG_ID is not set in the publicist env file'); process.exit(1); }
const r = spawnSync(tool.cmd, [...tool.pre, ...(passed.length ? passed : ['--help'])], { stdio: 'inherit', env: process.env });
if (r.error) { console.error(r.error.code === 'ENOENT' ? 'error: the Buffer command line tool is not installed. Run: node scripts/doctor.mjs --install' : `error: ${r.error.message}`); process.exit(1); }
process.exit(r.status ?? 1);
