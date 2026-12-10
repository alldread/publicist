#!/usr/bin/env python3
"""voice-check.py <base.wav> <render.wav> [start_s]: does the finished video's voice match the base track?

Why: the @remotion/media <Audio> once pulled the voice from 1 to 3.5 s off under every full screen slide, so it
was heard doubled and offset. Long form changes nothing in the sound after Remotion, so the render's
sound must follow the base track sample for sample (plus sound effects on top).

How: both mono 16 kHz WAVs. One global lag from the whole file (AAC priming, the extraction seek); then every 0.5 s
window's loudness curve (5 ms steps, log RMS) must match the base at that same lag. Quiet windows are skipped, and a
window where an added sound effect is louder than the voice may differ, so it fails only on a run of bad windows.
Prints one JSON line: {ok, lag_ms, checked, bad: [[t, match]...]}; exit 1 when not ok.
"""
import json, sys, wave
import numpy as np

SR = 16000
HOP = 80          # 5 ms
WIN = 100         # 0.5 s in hops
GOOD = 0.9        # a clean window matches 0.97 to 1.00; a slide that pulled the voice off scored 0.6 to 0.85
INTRO = 2.6       # the zoom out intro's shimmer and whoosh play over their first words (Long.tsx): not compared
RUN = 3           # this many bad windows in a row fail the check: a slide's whoosh covers up to two, the doubled voice ran 1.5 s and longer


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
    # global lag on the loudness curves, within +-1 s
    seg = slice(200, min(n, 200 + 200 * 120) - 200)
    best = max(range(-200, 201), key=lambda L: np.dot(eo[seg] - eo[seg].mean(), np.roll(eb, L)[seg] - eb[seg].mean()))
    eb = np.roll(eb, best)
    rb = np.roll(rb, best)
    bad, run, fail, checked = [], 0, False, 0
    for i in range(0, n - WIN, WIN):
        if rb[i : i + WIN].mean() < 0.01 or i * HOP / SR < INTRO:   # quiet, or under the intro's sounds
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
