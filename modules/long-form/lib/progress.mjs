// progress.mjs: every step's one output contract. Every change prints `PROGRESS <0..1> <plain words>` on stdout
// (run.mjs turns it into the line you see); a failure prints one plain line on stderr and exits non zero.
let last = '';
let span = [0, 1];

/** Map this script's sub steps into a slice of 0..1: `phase(0.2, 0.6)` then progress(0.5) prints 0.4. */
export function phase(a, b) { span = [a, b]; }

export function progress(p, words) {
  const v = span[0] + (span[1] - span[0]) * Math.max(0, Math.min(1, Number(p) || 0));
  const line = `PROGRESS ${v.toFixed(3)} ${String(words).replace(/\s+/g, ' ').trim()}`;
  if (line === last) return;
  last = line;
  console.log(line);
}

/** Detail for whoever reads the log (stderr, not a PROGRESS line). */
export function note(s) { process.stderr.write(`[long-form] ${s}\n`); }

export function fail(reason) {
  const one = String(reason && reason.message ? reason.message : reason).split('\n').map((s) => s.trim()).filter(Boolean)[0] || 'unknown error';
  process.stderr.write(`${one}\n`);
  process.exit(1);
}

/** Run a script's main(): any throw becomes the one line reason and a non zero exit. */
export async function main(fn) {
  try { await fn(); process.exit(0); } catch (e) {
    if (process.env.SOCIAL_MACHINE_DEBUG) process.stderr.write(`${e.stack}\n`);
    fail(e);
  }
}

/** The job id from argv, checked (a bad one is the one line failure, not a stack trace). */
export async function projectId() {
  const { checkId } = await import('./job.mjs');
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    // the script's own header comment is its help
    const fs = await import('node:fs');
    const head = fs.readFileSync(process.argv[1], 'utf8').split('\n').slice(1).filter((l, i, a) => a.slice(0, i + 1).every((x) => x.startsWith('//')));
    console.log(head.map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  }
  try { return checkId(process.argv[2]); } catch (e) { fail(e); }
}
