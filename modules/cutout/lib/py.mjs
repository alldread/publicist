// py.mjs: run one of this module's python helpers with the social-machine python, with a plain reason when it fails.
import { spawnSync } from 'node:child_process';
import { pythonBin } from '../../../lib/env.mjs';

export function py(args, { what = 'the python helper', timeout = 0 } = {}) {
  const r = spawnSync(pythonBin(), args, { encoding: 'utf8', maxBuffer: 1 << 28, ...(timeout ? { timeout } : {}) });
  if (r.error && r.error.code === 'ENOENT') throw new Error(`${what} needs the social-machine python (${pythonBin()}), which is not set up yet: run node scripts/doctor.mjs --install`);
  if (r.status !== 0) {
    const why = (r.stderr || r.stdout || '').trim().split('\n').pop() || `exit ${r.status}`;
    throw new Error(/No module named '?(\w+)/.test(why) ? `${what} needs the python package ${why.match(/No module named '?(\w+)/)[1]}: install modules/cutout/requirements.txt and modules/thumbnails/requirements.txt into that python (see docs/cutout.md). ${why}` : `${what} failed: ${why}`);
  }
  return r.stdout;
}
