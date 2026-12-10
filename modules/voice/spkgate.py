"""spkgate.py <workdir> <mixed_audio> <voiceprint.json>

For MIXED audio (everyone on one track, a published episode, a panel): finds the stretches where the voice is the
person's, by voice embeddings compared with their voice print (speaker.py enroll). Writes <workdir>/chunk-NN.wav (their
speech only, 0.6 s of silence between pieces, at most 10 minutes each so a transcription upload stays small) and
map.json: {stats, chunks: [{file, dur, pieces: [{s, e, turn, cs, ce}]}]} (s, e: time in the original; cs, ce: time in
the chunk). corpus.mjs audio runs it, transcribes the chunks and maps the words back.
"""
import json, math, os, subprocess, sys
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import speaker  # noqa: E402

SR = 16000
WIN, HOP, RES = 2.0, 1.0, 0.25
GAP = 0.6
CHUNK_MAX = 10 * 60
FFMPEG = os.environ.get("SM_FFMPEG", "ffmpeg")


def decode(path):
    raw = subprocess.run([FFMPEG, '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 's16le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def runs(mask):
    out, start = [], None
    for i, v in enumerate(mask):
        if v and start is None:
            start = i
        elif not v and start is not None:
            out.append((start, i)); start = None
    if start is not None:
        out.append((start, len(mask)))
    return out


def write_chunks(work, x, pieces):
    chunks, cur, cur_len = [], [], 0.0
    for p in pieces:
        d = p['e'] - p['s']
        if cur and cur_len + d > CHUNK_MAX and p['turn'] != cur[-1]['turn']:
            chunks.append(cur); cur, cur_len = [], 0.0
        cur.append(p); cur_len += d + GAP
    if cur:
        chunks.append(cur)
    sil = np.zeros(int(GAP * SR), np.float32)
    out = []
    for ci, ch in enumerate(chunks):
        parts, t = [], 0.0
        for p in ch:
            seg = x[int(p['s'] * SR): int(p['e'] * SR)]
            p['cs'] = round(t, 2); t += len(seg) / SR; p['ce'] = round(t, 2)
            parts += [seg, sil]; t += GAP
        pcm = (np.clip(np.concatenate(parts), -1, 1) * 32767).astype(np.int16).tobytes()
        fn = f'chunk-{ci:02d}.wav'
        subprocess.run([FFMPEG, '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-', os.path.join(work, fn)], input=pcm, check=True)
        out.append({'file': fn, 'dur': round(t, 1), 'pieces': ch})
    return out


def main():
    import torch
    torch.set_num_threads(int(os.environ.get('SPEAKER_THREADS', '2'))); torch.set_flush_denormal(True)
    work, apath, cpath = sys.argv[1], sys.argv[2], sys.argv[3]
    model = speaker.load_model()
    c = np.array(json.load(open(cpath))['centroid'], dtype=np.float32); c /= np.linalg.norm(c)
    x = decode(apath)
    dur = len(x) / SR
    starts = np.arange(0, max(0.0, dur - WIN) + 1e-6, HOP)
    wl = int(WIN * SR)
    sims = np.full(len(starts), np.nan, np.float32)
    batch, idxs = [], []

    def flush():
        if not batch:
            return
        with torch.no_grad():
            e = model.encode_batch(torch.from_numpy(np.stack(batch))).squeeze(1).numpy()
        e /= np.linalg.norm(e, axis=1, keepdims=True) + 1e-9
        sims[idxs] = e @ c
        batch.clear(); idxs.clear()

    for i, s in enumerate(starts):
        seg = x[int(s * SR): int(s * SR) + wl]
        if len(seg) < wl or 10 * math.log10(float(np.mean(seg * seg)) + 1e-10) < -45:
            continue  # too short or silence
        batch.append(seg); idxs.append(i)
        if len(batch) >= 8:  # larger CPU batches can be much slower
            flush()
    flush()
    nf = int(dur / RES)
    acc, cnt = np.zeros(nf), np.zeros(nf)
    for i, s in enumerate(starts):
        if np.isnan(sims[i]):
            continue
        a, b = int(s / RES), min(nf, int((s + WIN) / RES))
        acc[a:b] += sims[i]; cnt[a:b] += 1
    fs = np.where(cnt > 0, acc / np.maximum(cnt, 1), np.nan)
    mine = np.nan_to_num(fs, nan=-1) >= speaker.SELF_T
    other = np.nan_to_num(fs, nan=1) <= speaker.OTHER_T
    keep = mine.copy()
    for a, b in runs(~keep):  # fill holes under 1 s that are not clearly someone else
        if (b - a) * RES <= 1.0 and a > 0 and b < nf and other[a:b].sum() * RES < 0.5:
            keep[a:b] = True
    for a, b in runs(keep):
        if (b - a) * RES < 1.5:
            keep[a:b] = False
    pieces, turn, prev_b = [], 0, None
    for a, b in runs(keep):
        if prev_b is not None and (other[prev_b:a].sum() * RES >= 0.75 or (a - prev_b) * RES > 2.5):
            turn += 1
        pieces.append({'s': round(a * RES, 2), 'e': round(b * RES, 2), 'turn': turn}); prev_b = b
    chunks = write_chunks(work, x, pieces)
    valid = fs[~np.isnan(fs)]
    stats = {'track_s': round(dur, 1), 'self_s': round(sum(p['e'] - p['s'] for p in pieces), 1), 'pieces': len(pieces), 'turns': turn + 1,
             'sim_p50': round(float(np.median(valid)), 3) if len(valid) else None,
             'self_share': round(float(mine.sum()) / max(1, (~np.isnan(fs)).sum()), 3)}
    json.dump({'stats': stats, 'chunks': chunks}, open(os.path.join(work, 'map.json'), 'w'))
    print(json.dumps(stats))


if __name__ == '__main__':
    main()
