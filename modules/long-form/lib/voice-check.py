#!/usr/bin/env python3
import json, sys, wave
import numpy as np

SR = 16000
HOP = 80
WIN = 100
GOOD = 0.9
INTRO = 2.6
RUN = 3

def read(p):
    w = wave.open(p)
    assert w.getframerate() == SR and w.getnchannels() == 1, f'{p}: needs mono {SR} Hz'
    return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768

def env(a):
    n = len(a) // HOP
    r = np.sqrt((a[: n * HOP].reshape(n, HOP) ** 2).mean(1))
    return np.log(r + 1e-4), r

def main():
    base, out = read(sys.argv[1]), read(sys.argv[2])
    t0 = float(sys.argv[3]) if len(sys.argv) > 3 else 0.0
    eb, rb = env(base)
    eo, _ = env(out)
    n = min(len(eb), len(eo))
    seg = slice(200, min(n, 200 + 200 * 120) - 200)
    best = max(range(-200, 201), key=lambda L: np.dot(eo[seg] - eo[seg].mean(), np.roll(eb, L)[seg] - eb[seg].mean()))
    eb = np.roll(eb, best)
    rb = np.roll(rb, best)
    bad, run, fail, checked = [], 0, False, 0
    for i in range(0, n - WIN, WIN):
        if rb[i : i + WIN].mean() < 0.01 or i * HOP / SR < INTRO:
            run = 0
            continue
        checked += 1
        m = float(np.corrcoef(eo[i : i + WIN], eb[i : i + WIN])[0, 1])
        if m < GOOD:
            bad.append([round(t0 + i * HOP / SR, 1), round(m, 2)])
            run += 1
            fail = fail or run >= RUN
        else:
            run = 0
    print(json.dumps({'ok': not fail, 'lag_ms': best * HOP * 1000 // SR, 'checked': checked, 'bad': bad[:400]}))
    sys.exit(0 if not fail else 1)

if __name__ == '__main__':
    main()
