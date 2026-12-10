#!/usr/bin/env python3
"""sync-offset.py A.wav B.wav [sr] -> prints lag (seconds) to add to B's time to match A's content in A.
FFT cross-correlation. Use the venv python."""
import sys, wave
if len(sys.argv) < 3 or sys.argv[1] in ('-h', '--help'):
    print('usage: sync-offset.py A.wav B.wav [sr]'); sys.exit(0 if len(sys.argv) > 1 and sys.argv[1] in ('-h', '--help') else 1)
import numpy as np
def load(p):
    w = wave.open(p, 'rb'); a = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32); w.close()
    return a - a.mean()
a = load(sys.argv[1]); b = load(sys.argv[2]); sr = int(sys.argv[3]) if len(sys.argv) > 3 else 16000
n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
cc = np.fft.irfft(np.fft.rfft(a, n) * np.conj(np.fft.rfft(b, n)), n)
cc = np.concatenate((cc[-(len(b) - 1):], cc[:len(a)]))
i = int(np.argmax(cc)); lag = (i - (len(b) - 1)) / sr
conf = abs(cc[i]) / (np.median(np.abs(cc)) + 1e-9)
print(f"{lag:.3f} {conf:.0f}")
