// studio.mjs: the long form module's door into the studio module (modules/studio, the Remotion project with the Long,
// LongVert, youtube/Animatic, Stage and ThumbWall compositions). This module never draws a frame itself: it writes a plan
// (JSON props) and asks the studio's render command for the video.
//
// The render command is the studio's render.mjs (docs/studio.md):
//   node modules/studio/render.mjs <plan.json> --composition Reel|Long|LongVert --out <file.mp4> [--client <slug>]
//   node modules/studio/render.mjs --props <props.json> --composition Animatic|ThumbWall|YTGraphic|YTKit --out <file>
// Media paths in a plan are absolute; the studio copies them into its own public folder. STUDIO_RENDER in the env file
// can point at another command with the same arguments.
// plan-core.js (the studio's own plan checks, validatePlan and validateLongPlan) is used when the studio is installed;
// without it the beats are built the same way and only the studio's extra checks are skipped (said in the log).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { getKey, clientSlug } from '../../../lib/env.mjs';
import { MODULES } from './job.mjs';

export const STUDIO = path.join(MODULES, 'studio');

let core;
/** The studio's plan-core.js module, or null when the studio is not installed. */
export async function planCore() {
  if (core !== undefined) return core;
  const file = path.join(STUDIO, 'src', 'plan-core.js');
  try { core = fs.existsSync(file) ? await import(pathToFileURL(file).href) : null; } catch { core = null; }
  return core;
}

export function renderCommand() {
  const own = getKey('STUDIO_RENDER');
  if (own) return own;
  for (const f of ['render.mjs', 'scripts/render.mjs', 'cli.mjs']) if (fs.existsSync(path.join(STUDIO, f))) return path.join(STUDIO, f);
  return null;
}

/** Is there a studio to render with? '' when yes, else the reason. */
export function studioProblem() {
  return renderCommand() ? '' : 'the studio module (modules/studio) is not installed, so there is nothing to render with';
}

/**
 * Render a plan. args: extra arguments for the render command. onLine sees every output line (progress: "NN%").
 * Resolves with the output text; rejects with the render's own last error line.
 */
export function studioRender(planFile, { composition, out, args = [], onLine, props = false } = {}) {
  const cmd = renderCommand();
  if (!cmd) return Promise.reject(new Error(studioProblem()));
  const client = clientSlug();
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [cmd, ...(props ? ['--props', planFile] : [planFile]), ...(composition ? ['--composition', composition] : []), ...(out ? ['--out', out] : []), ...(client ? ['--client', client] : []), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', all = '';
    const feed = (d) => { for (const l of String(d).split('\n')) if (l.trim()) onLine?.(l.trim()); };
    c.stdout.on('data', (d) => { all += d; feed(d); });
    c.stderr.on('data', (d) => { err = (err + d).slice(-6000); feed(d); });
    c.on('error', (e) => reject(e));
    c.on('close', (code) => (code === 0 ? resolve(all + err) : reject(new Error(`the render stopped: ${(err.trim().split('\n').filter((l) => /error|problem|fail/i.test(l)).pop() || err.trim().split('\n').pop() || `exit ${code}`).slice(0, 300)}`))));
  });
}
