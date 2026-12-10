#!/usr/bin/env node
/**
 * trial-ladder.mjs: the Instagram trial reels. This file only forwards to the full version in
 * modules/loops/trial-ladder.mjs (read that file for what it does), so older calls and the weekly
 * run keep working: node scripts/trial-ladder.mjs <status|plan|tick|register|skip|...> --client <slug>
 */
import { pathToFileURL } from 'node:url';
import { main } from '../modules/loops/trial-ladder.mjs';

export * from '../modules/loops/trial-ladder.mjs';

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch(e => { console.error(`[trials] ${e.message}`); process.exit(1); });
