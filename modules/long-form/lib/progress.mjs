let last = '';
let span = [0, 1];

export function phase(a, b) { span = [a, b]; }

export function progress(p, words) {
  const v = span[0] + (span[1] - span[0]) * Math.max(0, Math.min(1, Number(p) || 0));
  const line = `PROGRESS ${v.toFixed(3)} ${String(words).replace(/\s+/g, ' ').trim()}`;
  if (line === last) return;
  last = line;
  console.log(line);
}

export function note(s) { process.stderr.write(`[long-form] ${s}\n`); }

export function fail(reason) {
  const one = String(reason && reason.message ? reason.message : reason).split('\n').map((s) => s.trim()).filter(Boolean)[0] || 'unknown error';
  process.stderr.write(`${one}\n`);
  process.exit(1);
}

export async function main(fn) {
  try { await fn(); process.exit(0); } catch (e) {
    if (process.env.PUBLICIST_DEBUG) process.stderr.write(`${e.stack}\n`);
    fail(e);
  }
}

export async function projectId() {
  const { checkId } = await import('./job.mjs');
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    const fs = await import('node:fs');
    const head = fs.readFileSync(process.argv[1], 'utf8').split('\n').slice(1).filter((l, i, a) => a.slice(0, i + 1).every((x) => x.startsWith('//')));
    console.log(head.map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
    process.exit(0);
  }
  try { return checkId(process.argv[2]); } catch (e) { fail(e); }
}
