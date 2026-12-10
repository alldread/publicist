"""gate.py <workdir> <their_mic_track> [other_track ...]

For SEPARATE mic tracks (a remote recording studio gives one file per person): keeps only the stretches where the
person's own mic is clearly the loud one, so other voices bleeding into their mic are dropped before transcription.
Writes the same outputs as spkgate.py: <workdir>/chunk-NN.wav and map.json. No speaker model needed, only numpy.
"""
import json, os, subprocess, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from spkgate import decode, runs, write_chunks  # noqa: E402

SR = 16000
HOP = 800  # 50 ms frames


def frame_db(x):
    n = len(x) // HOP
    f = x[: n * HOP].reshape(n, HOP)
    return 10 * np.log10(np.mean(f * f, axis=1) + 1e-10)


def main():
    work, rpath, others = sys.argv[1], sys.argv[2], sys.argv[3:]
    r = decode(rpath)
    rdb = frame_db(r)
    n = len(rdb)
    odb = np.full(n, -100.0)
    other_active = np.zeros(n, bool)
    for p in others:
        try:
            o = frame_db(decode(p))
        except Exception:
            continue
        m = min(n, len(o))
        oo = np.full(n, -100.0); oo[:m] = o[:m]
        odb = np.maximum(odb, oo)
        ofloor, ohi = np.percentile(oo[:m], 10), np.percentile(oo[:m], 95)
        other_active |= oo > max(ofloor + 12, ohi - 28)
    floor, hi = np.percentile(rdb, 10), np.percentile(rdb, 95)
    keep = (rdb > max(floor + 12, hi - 30)) & (rdb >= odb + 6)
    for a, b in runs(~keep):  # fill holes under 0.5 s inside their speech
        if b - a < 10 and a > 0 and b < n:
            keep[a:b] = True
    for a, b in runs(keep):  # drop blips under 0.8 s
        if b - a < 16:
            keep[a:b] = False
    pieces, turn, prev_end = [], 0, None
    for a, b in runs(keep):
        s, e = max(0, a - 3) * HOP / SR, min(n, b + 3) * HOP / SR
        if prev_end is not None:
            talked = other_active[int(prev_end * SR / HOP):a].sum() >= 6  # 0.3 s or more of someone else
            if talked or (s - prev_end) > 2.5:
                turn += 1
        pieces.append({'s': round(s, 2), 'e': round(e, 2), 'turn': turn}); prev_end = e
    chunks = write_chunks(work, r, pieces)
    stats = {'track_s': round(n * HOP / SR, 1), 'self_s': round(sum(p['e'] - p['s'] for p in pieces), 1),
             'pieces': len(pieces), 'turns': turn + 1, 'others': len(others)}
    json.dump({'stats': stats, 'chunks': chunks}, open(os.path.join(work, 'map.json'), 'w'))
    print(json.dumps(stats))


if __name__ == '__main__':
    main()
