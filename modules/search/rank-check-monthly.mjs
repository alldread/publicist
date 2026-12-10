#!/usr/bin/env node
/**
 * rank-check-monthly.mjs: start the brand's Google rank check in OpenSEO (optional, costs credits).
 *
 * One rank check spends DataForSEO credits (roughly 70 credits per phrase for phone and desktop,
 * top 100; about $5 for 80 phrases). OpenSEO has no tool to change a tracker's schedule, so a
 * monthly job presses "run" instead. It only starts the check; search-state.mjs reads the result.
 * Safety: it reads the free estimate first and refuses when it is above the ceiling
 * (search.openseo.rank_ceiling_credits in brand.yaml, default 6500 credits, about $6.50).
 *
 *   node modules/search/rank-check-monthly.mjs --client <slug> [--dry-run]   (--dry-run: estimate only)
 */
import { loadProject, projectGet, wantsHelp } from '../../lib/env.mjs';
import { openseoCall, openseoProject, openseoTracker } from './openseo.mjs';

if (wantsHelp()) { console.log('usage: rank-check-monthly.mjs --client <slug> [--dry-run]\nStarts the OpenSEO rank tracker after a free cost estimate. Costs credits unless --dry-run.'); process.exit(0); }
const project = await loadProject().catch((e) => { console.error(`[rank-check] ${e.message}`); process.exit(1); });
const P = openseoProject(project), T = openseoTracker(project);
if (!P || !T) { console.error('[rank-check] set search.openseo.project_env and search.openseo.tracker_env in brand.yaml (names of env variables) first'); process.exit(1); }
const CEILING = Number(projectGet(project, 'search.openseo.rank_ceiling_credits', 6500));
const dry = process.argv.includes('--dry-run') || process.argv.includes('--dry');

try {
  const est = await openseoCall('estimate_rank_tracker_cost', { projectId: P, trackerId: T });
  console.log(`[rank-check] ${new Date().toISOString()} estimate: ${est.keywordCount} phrases, ${est.costCredits} credits (about $${Number(est.costUsd || 0).toFixed(2)})`);
  if (est.costCredits > CEILING) { console.error(`[rank-check] estimate is above the ${CEILING} credit ceiling, not running`); process.exit(1); }
  if (dry) process.exit(0);
  const run = await openseoCall('run_rank_tracker', { projectId: P, trackerId: T, maxCostCredits: CEILING }, { paid: true });
  console.log(`[rank-check] ${run.started ? 'started' : 'not started'} ${JSON.stringify(run).slice(0, 200)}`);
} catch (e) { console.error(`[rank-check] ${e.message}`); process.exit(1); }
