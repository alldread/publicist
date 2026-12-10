#!/usr/bin/env node
/**
 * review-server.mjs: serve a review gate on this machine and catch the reviewer's
 * approve / edit / submit choices, so the /social-machine command can carry on by itself.
 *
 * Serves a build directory (index.html + data.json + asset PNGs/MP4s) over http, with
 * HTTP range support so clips scrub/play in the browser. A POST /submit writes
 * `selections.json` into the build dir and shows a confirmation page. The command
 * waits for that file to appear, reads it, and proceeds. It listens on 127.0.0.1 only, unless
 * --host says otherwise (the run that starts by itself uses --host so the owner can review from a
 * phone on a private network; never point it at the open internet, the page has no sign in).
 *
 * Usage: review-server.mjs <build-dir> [--port 7842]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { makeStamp } from '../modules/publish/approval.mjs';

const argv = process.argv.slice(2);
const dir = argv.find((a, i) => !a.startsWith('--') && !(i > 0 && ['--port', '--host'].includes(argv[i - 1])));
if (argv.includes('--help') || argv.includes('-h')) { console.log('usage: review-server.mjs <gate-dir> [--port N] [--host 127.0.0.1]'); process.exit(0); }
if (!dir || !fs.existsSync(dir)) { console.error('usage: review-server.mjs <gate-dir> [--port N]'); process.exit(1); }
const portFlag = argv.find(a => a.startsWith('--port'));
const PORT = Number(portFlag ? portFlag.split(/[ =]/)[1] || argv[argv.indexOf(portFlag) + 1] : 7842) || 7842;
const hostFlag = argv.find(a => a.startsWith('--host'));
const HOST = (hostFlag ? hostFlag.split('=')[1] || argv[argv.indexOf(hostFlag) + 1] : '') || '127.0.0.1';
const ROOT = path.resolve(dir);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.mov': 'video/quicktime' };

const DONE_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Submitted</title>
<style>
/* The page a plain form POST to /submit gets back; the gate itself shows its own overlay with the same words.
   Same look as the gates: system font, flat, light and dark by the device setting. The token block below
   is the same one review-dashboard.html carries; change both together. */
/* TOKENS:START */
:root{
  color-scheme: light;
  --bg:#F2F2F0; --surface:#FFFFFF; --surface-2:#F7F7F5; --surface-3:#EBEBE8;
  --ink:#111113; --ink-2:#48484C; --ink-3:#66666B;
  --line:#DDDDD9; --line-strong:#8A8A8E;
  --gold:#EBB94A; --on-gold:#141417; --gold-ink:#7A5600; --gold-soft:#FBF1D9; --gold-edge:#9C7010;
  --good:#176B3A; --good-soft:#E3F2E8; --bad:#B3261E; --bad-soft:#FBE9E7;
  --warn:#8A5A00; --warn-soft:#FBF1D9;
  --scrim:rgb(0 0 0 / .42);
  --shadow-chrome:0 8px 30px rgb(0 0 0 / .12);

  --font:-apple-system,BlinkMacSystemFont,"SF Pro Text","SF Pro Display",system-ui,"Segoe UI",Roboto,sans-serif;
  --font-round:ui-rounded,"SF Pro Rounded",-apple-system,BlinkMacSystemFont,system-ui,sans-serif;

  /* text size switch: Regular 1, Large 1.15, TV 1.35 (set on <html> as --ts) */
  --ts:1;
  --t-cap:.85rem; --t-sub:.94rem; --t-body:1rem; --t-lead:1.18rem;
  --t-h3:1.35rem; --t-h2:1.7rem; --t-h1:2.1rem; --t-large:2.6rem; --t-num:3.1rem;

  --s-1:.25rem; --s-2:.5rem; --s-3:.75rem; --s-4:1rem; --s-5:1.25rem; --s-6:1.5rem;
  --s-8:2rem; --s-10:2.5rem; --s-12:3rem; --s-16:4rem;
  --gutter:clamp(16px,2.2vw,40px); --gap:clamp(12px,1.4vw,24px); --pad:clamp(16px,1.25rem,32px);

  /* concentric corners: a nested radius = the outer radius minus the gap between them, with a floor */
  --r-chrome:28px; --r-card:22px; --r-floor:8px; --r-pill:999px;

  --tap:44px;
  --ease:cubic-bezier(.2,.8,.2,1); --d-1:120ms; --d-2:220ms; --d-3:380ms;
}
:root[data-theme="dark"]{
  color-scheme: dark;
  --bg:#0E0E10; --surface:#1A1A1C; --surface-2:#242427; --surface-3:#2E2E31;
  --ink:#F5F5F2; --ink-2:#C6C6C2; --ink-3:#9C9C98;
  --line:#2C2C2F; --line-strong:#77777B;
  --gold:#EBB94A; --on-gold:#141417; --gold-ink:#EBB94A; --gold-soft:#33290F; --gold-edge:transparent;
  --good:#4CC27D; --good-soft:#13301F; --bad:#FF6B5E; --bad-soft:#3A1613;
  --warn:#EBB94A; --warn-soft:#33290F;
  --scrim:rgb(0 0 0 / .6);
  --shadow-chrome:0 8px 30px rgb(0 0 0 / .5);
}
@media (prefers-color-scheme: dark){
  :root:not([data-theme]){
    color-scheme: dark;
    --bg:#0E0E10; --surface:#1A1A1C; --surface-2:#242427; --surface-3:#2E2E31;
    --ink:#F5F5F2; --ink-2:#C6C6C2; --ink-3:#9C9C98;
    --line:#2C2C2F; --line-strong:#77777B;
    --gold:#EBB94A; --on-gold:#141417; --gold-ink:#EBB94A; --gold-soft:#33290F; --gold-edge:transparent;
    --good:#4CC27D; --good-soft:#13301F; --bad:#FF6B5E; --bad-soft:#3A1613;
    --warn:#EBB94A; --warn-soft:#33290F;
    --scrim:rgb(0 0 0 / .6);
    --shadow-chrome:0 8px 30px rgb(0 0 0 / .5);
  }
}
html{font-size:calc(clamp(17px, 15.73px + 0.327vw, 22px) * var(--ts,1))}
html[data-ts="large"]{--ts:1.15}
html[data-ts="tv"]{--ts:1.35; --tap:56px}
/* TOKENS:END */
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--ink)}
body{min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:var(--gutter);font:400 var(--t-body)/1.45 var(--font);-webkit-font-smoothing:antialiased;text-align:center}
.check{display:grid;place-items:center;width:5.5rem;height:3.5rem;margin:0 auto var(--s-6);border-radius:var(--r-pill);background:var(--gold);color:var(--on-gold);box-shadow:inset 0 0 0 1px var(--gold-edge)}
.check svg{width:1.9rem;height:1.9rem;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
h1{margin:0 0 var(--s-3);font-size:var(--t-h1);line-height:1.1;font-weight:700;letter-spacing:-.02em}
p{margin:0 auto;max-width:32rem;font-size:var(--t-lead);line-height:1.45;color:var(--ink-2)}
</style></head><body><main>
<div class="check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
<h1>Submitted.</h1>
<p>Your choices were sent back to Claude. You can close this tab and go back to the chat.</p>
</main></body></html>`;

function send(res, code, body, type = 'text/plain') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/submit') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 50e6) req.destroy(); });
    req.on('end', () => {
      try {
        const picks = JSON.parse(body); // validate
        // stamp it: only a submit from this page counts as the reviewer's approval. The stamp is signed with this
        // computer's stamp key and fingerprints data.json and every approved file (modules/publish/approval.mjs), so
        // every poster refuses a selections.json typed in chat, edited by hand, or about files that changed since.
        if (!picks || typeof picks !== 'object' || Array.isArray(picks)) throw new Error('the page sent something that is not a list of choices');
        fs.writeFileSync(path.join(ROOT, 'selections.json'), JSON.stringify(makeStamp(ROOT, picks)));
        send(res, 200, DONE_PAGE, 'text/html; charset=utf-8');
        console.log('[review] selections received -> selections.json');
      } catch (e) {
        send(res, 400, 'invalid json: ' + e.message);
      }
    });
    return;
  }

  // static file serving with range support
  let rel = decodeURIComponent(req.url.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  const fp = path.join(ROOT, path.normalize(rel));
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { send(res, 404, 'not found'); return; }
  const type = TYPES[path.extname(fp).toLowerCase()] || 'application/octet-stream';
  const size = fs.statSync(fp).size;
  const range = req.headers.range;
  if (range && /^bytes=/.test(range)) {
    const [s, e] = range.replace('bytes=', '').split('-');
    const start = parseInt(s, 10) || 0;
    const end = e ? parseInt(e, 10) : size - 1;
    res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(fp, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    fs.createReadStream(fp).pipe(res);
  }
});

server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `error: port ${PORT} is in use; pass --port <another>` : `error: ${e.message}`); process.exit(1); });
server.listen(PORT, HOST, () => {
  console.log(`[review] serving ${ROOT}`);
  console.log(`[review] open: http://localhost:${PORT}/`);
  console.log(`[review] waiting for submit -> ${path.join(ROOT, 'selections.json')}`);
});
