#!/usr/bin/env python3
import sys, json, wave
if len(sys.argv) < 3 or sys.argv[1] in ('-h', '--help'):
    print('usage: diarize.py heroMic.wav otherMic.wav'); sys.exit(0 if len(sys.argv) > 1 and sys.argv[1] in ('-h', '--help') else 1)
import numpy as np

def load(p):
    w = wave.open(p, 'rb'); sr = w.getframerate()
    a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32); w.close()
    return a, sr

hero, sr = load(sys.argv[1])
other, sr2 = load(sys.argv[2])
n = min(len(hero), len(other))
hero, other = hero[:n], other[:n]
dur = n / sr

FR = int(sr * 0.05)
def energy(a):
    m = len(a) // FR
    e = np.sqrt((a[:m * FR].reshape(m, FR) ** 2).mean(axis=1) + 1e-6)
    k = 6; e = np.convolve(e, np.ones(k) / k, mode='same')
    return e
eh, eo = energy(hero), energy(other)
m = min(len(eh), len(eo)); eh, eo = eh[:m], eo[:m]

def norm(e):
    hi = np.percentile(e, 90) + 1e-6
    return e / hi
nh, no = norm(eh), norm(eo)

BIAS = 1.25
SIL = 0.12
labels = []
cur = 'hero'
for i in range(m):
    h, o = nh[i], no[i]
    if h < SIL and o < SIL:
        labels.append(cur)
    elif o > h * BIAS and o >= SIL:
        cur = 'other'; labels.append('other')
    elif h >= o / BIAS and h >= SIL:
        cur = 'hero'; labels.append('hero')
    else:
        labels.append(cur)

segs = []
fdur = FR / sr
for i, l in enumerate(labels):
    t = i * fdur
    if segs and segs[-1]['who'] == l:
        segs[-1]['e'] = t + fdur
    else:
        segs.append({'who': l, 's': t, 'e': t + fdur})

MIN = 0.8
merged = []
for s in segs:
    if merged and (s['e'] - s['s']) < MIN:
        merged[-1]['e'] = s['e']
    elif merged and merged[-1]['who'] == s['who']:
        merged[-1]['e'] = s['e']
    else:
        merged.append(dict(s))
final = []
for s in merged:
    if final and final[-1]['who'] == s['who']:
        final[-1]['e'] = s['e']
    else:
        final.append(dict(s))
if final:
    final[-1]['e'] = dur

print(json.dumps({'dur': dur, 'segments': final}))
