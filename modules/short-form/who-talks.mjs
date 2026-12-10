#!/usr/bin/env node
/**
 * who-talks.mjs — the stretches of a two person podcast recording where the host is the only one talking.
 *
 * Reads each person's OWN mic track from Riverside (no diarizer guesswork, no mic bleed): a window counts when
 * the host's track carries speech and the guest's does not. Use it before cutting a host only clip
 * (the composed track's transcript does not say who speaks).
 *
 * Usage: node who-talks.mjs <recording id> [--client <slug>] [--from 4:00] [--to 9:00] [--min 25] [--hero "<host name>"] [--other "<guest name>"]
 *   --hero defaults to sources.podcast.host in the client's brand.yaml, --other to the first other participant.
 * Prints one line per stretch: start to end (seconds), the host's share, the guest's share. Times are on the
 * participant tracks; the composed timeline usually sits within a second of them (podcast-compose measures it).
 * Riverside throttles bursts of calls: this makes three (names, two links) with pauses between them.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PLUGIN_ROOT, tool, pythonBin, wantsHelp, clientSlug, loadProject, projectGet } from '../../lib/env.mjs';

const FFMPEG = tool('ffmpeg');
const argv = process.argv.slice(2);
const USAGE = 'usage: who-talks.mjs <recording id> [--client <slug>] [--from mm:ss] [--to mm:ss] [--min 25] [--hero "<host>"] [--other "<guest>"]';
if (wantsHelp(argv)) { console.log(USAGE); process.exit(0); }
const flag = (n, d) => { const i = argv.findIndex((x) => x === `--${n}` || x.startsWith(`--${n}=`)); if (i < 0) return d; const a = argv[i]; return a.includes('=') ? a.slice(n.length + 3) : argv[i + 1]; };
const id = argv.find((a) => !a.startsWith('--') && /^[0-9a-f-]{20,}$/i.test(a));
if (!id) { console.error(USAGE); process.exit(1); }
const CLIENT = clientSlug(argv);
const project = CLIENT ? await loadProject(CLIENT) : null;
const toSec = (t) => String(t).includes(':') ? String(t).split(':').map(Number).reduce((a, p) => a * 60 + p, 0) : Number(t);
const from = toSec(flag('from', '0:00')), to = toSec(flag('to', '15:00')), MIN = Number(flag('min', 25));
const hero = String(flag('hero', projectGet(project, 'sources.podcast.host', '')));
if (!hero) { console.error('who-talks: name the host with --hero, or pass --client with sources.podcast.host set'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rs = (...a) => execFileSync(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'riverside.mjs'), ...a, ...(CLIENT ? ['--client', CLIENT] : [])], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let other = flag('other');
if (!other) {
  const info = rs('get', id);
  // riverside.mjs get prints "  - participant (<name>)  [done]  raw_audio, ..."
  const names = [...info.matchAll(/participant \(([^)]+)\)/g)].map((m) => m[1].trim()).filter((n) => n !== hero);
  other = names[0];
  if (!other) { console.error('who-talks: no second participant on this recording; name one with --other'); process.exit(1); }
  await sleep(20000);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'who-'));
const grab = (name, out) => {
  const url = rs('signed-url', id, '--participant', name).split('\n').pop();
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', String(from), '-t', String(to - from), '-i', url, '-vn', '-ac', '1', '-ar', '16000', out]);
};
process.stderr.write(`[who] ${hero} vs ${other}, ${from}s to ${to}s\n`);
grab(hero, path.join(tmp, 'hero.wav'));
await sleep(20000);
grab(other, path.join(tmp, 'other.wav'));
const py = `
import sys, wave, numpy as np
OFF=${from}; STEP=0.5; MIN=${MIN}
def rms(p):
    w=wave.open(p); sr=w.getframerate(); a=np.frombuffer(w.readframes(w.getnframes()),dtype=np.int16).astype(np.float32)/32768; w.close()
    h=int(sr*STEP); return np.array([np.sqrt(np.mean(a[i:i+h]**2)) for i in range(0,len(a)-h,h)])
r=rms(sys.argv[1]); o=rms(sys.argv[2]); n=min(len(r),len(o)); r,o=r[:n],o[:n]
rs=r>0.30*np.percentile(r,90); os_=o>0.30*np.percentile(o,90)
W=int(MIN/STEP); runs=[]
for i in range(0,n-W):
    if rs[i:i+W].mean()>=0.75 and os_[i:i+W].mean()<=0.08:
        if runs and i<=runs[-1][1]+1: runs[-1][1]=i
        else: runs.append([i,i])
mm=lambda t: f"{int(t//60)}:{int(t%60):02d}"
print(f"# {sys.argv[3]} speaks {rs.mean()*100:.0f}% of the window, the guest {os_.mean()*100:.0f}%")
for a,b in runs:
    t0=OFF+a*STEP; t1=OFF+(b+W)*STEP
    print(f"{mm(t0)} to {mm(t1)}  {t1-t0:.0f}s  host {rs[a:b+W].mean()*100:.0f}%  guest {os_[a:b+W].mean()*100:.0f}%")
if not runs: print(f"no stretch of {MIN}s or more with {sys.argv[3]} alone")
`;
console.log(execFileSync(pythonBin(), ['-c', py, path.join(tmp, 'hero.wav'), path.join(tmp, 'other.wav'), hero], { encoding: 'utf8' }).trim());
fs.rmSync(tmp, { recursive: true, force: true });
