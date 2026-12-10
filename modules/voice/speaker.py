#!/usr/bin/env python3
import argparse
import json
import math
import os
import subprocess
import sys

SR = 16000
MODEL_DIR = os.path.expanduser(os.environ.get("SPEAKER_MODEL_DIR", "~/.cache/speechbrain/spkrec-ecapa-voxceleb"))
SELF_T = float(os.environ.get("SPEAKER_SELF_T", "0.50"))
OTHER_T = float(os.environ.get("SPEAKER_OTHER_T", "0.40"))
MIN_SEG, MAX_WIN, SPLIT_WIN, MIN_WIN = 0.8, 6.0, 4.0, 1.5
WIN, WIN_HOP, RES = 2.0, 1.0, 0.25
GATE_HOP = 800
GAP = 0.6
CHUNK_MAX = 10 * 60
FFMPEG = os.environ.get("SM_FFMPEG", "ffmpeg")

def load_model():
    from speechbrain.inference.speaker import EncoderClassifier
    local = os.path.exists(os.path.join(MODEL_DIR, "hyperparams.yaml"))
    return EncoderClassifier.from_hparams(source=MODEL_DIR if local else "speechbrain/spkrec-ecapa-voxceleb",
                                          savedir=MODEL_DIR, run_opts={"device": "cpu"})

def read_wav(path):
    import soundfile as sf
    data, sr = sf.read(path, dtype="float32", always_2d=True)
    if sr != SR:
        raise SystemExit(f"error: {path} is {sr} Hz, expected {SR} (ffmpeg -ac 1 -ar 16000)")
    return data.mean(axis=1)

def embed_window(model, wav, start_s, end_s):
    import torch
    a = wav[int(start_s * SR):int(end_s * SR)]
    if len(a) < int(0.5 * SR):
        return None
    with torch.no_grad():
        v = model.encode_batch(torch.from_numpy(a).unsqueeze(0)).squeeze().numpy()
    n = math.sqrt(float((v * v).sum()))
    return v / n if n > 0 else None

def cosine(a, b):
    return float((a * b).sum())

def mean_vec(vecs):
    import numpy as np
    c = np.mean(np.stack(vecs), axis=0)
    n = float(np.sqrt((c * c).sum()))
    return c / n if n > 0 else c

def windows_from_segments(segs, wav_dur):
    wins = []
    for s in segs:
        start, end = float(s["start"]), min(float(s["end"]), wav_dur)
        if end - start < MIN_SEG:
            continue
        if end - start <= MAX_WIN:
            wins.append((start, end)); continue
        t = start
        while t < end:
            e = min(t + SPLIT_WIN, end)
            if end - e < MIN_WIN:
                e = end
            wins.append((t, e)); t = e
    return wins

def embed_file(model, wav_path, segs=None):
    wav = read_wav(wav_path)
    dur = len(wav) / SR
    if segs is None:
        wins, t = [], 0.0
        while t + MIN_WIN <= dur:
            wins.append((t, min(dur, t + SPLIT_WIN))); t += SPLIT_WIN
    else:
        wins = windows_from_segments(segs, dur)
    out = []
    for (a, b) in wins:
        emb = embed_window(model, wav, a, b)
        if emb is not None:
            out.append((a, b, emb))
    return out

def cmd_enroll(args):
    model = load_model()
    per_wav = []
    for p in args.wav:
        wins = embed_file(model, p)
        if wins:
            per_wav.append((p, [w[2] for w in wins]))
        else:
            print(f"no usable speech in {p}", file=sys.stderr)
    if len(per_wav) < 2:
        raise SystemExit("error: need at least two clips with speech")
    for i, (p, embs) in enumerate(per_wav):
        c = mean_vec([e for j, (_, es) in enumerate(per_wav) if j != i for e in es])
        sims = sorted(cosine(e, c) for e in embs)
        print(f"held out {os.path.basename(p)}: p10 {sims[len(sims)//10]:.2f} p50 {sims[len(sims)//2]:.2f} p90 {sims[9*len(sims)//10]:.2f} ({len(sims)} windows)")
    all_embs = [e for _, es in per_wav for e in es]
    with open(args.out, "w") as f:
        json.dump({"model": "speechbrain/spkrec-ecapa-voxceleb", "windows": len(all_embs), "clips": len(per_wav),
                   "centroid": [float(x) for x in mean_vec(all_embs)]}, f)
    print(f"wrote {args.out} ({len(all_embs)} windows from {len(per_wav)} clips)")

def score_job(model, centroid, job):
    with open(job["segments"]) as f:
        j = json.load(f)
    segs = j["segments"] if isinstance(j, dict) else j
    rows, tot = [], {"self": 0.0, "other": 0.0, "unsure": 0.0}
    for (a, b, emb) in embed_file(model, job["wav"], [{"start": s["start"], "end": s["end"]} for s in segs]):
        sim = cosine(emb, centroid)
        label = "self" if sim >= SELF_T else "other" if sim <= OTHER_T else "unsure"
        tot[label] += b - a
        rows.append({"start": round(a, 2), "end": round(b, 2), "sim": round(sim, 3), "label": label})
    spoken = sum(tot.values()) or 1.0
    return {"id": job["id"], "self_share": round(tot["self"] / spoken, 3), "other_share": round(tot["other"] / spoken, 3),
            "unsure_share": round(tot["unsure"] / spoken, 3), "spoken_s": round(spoken, 1),
            "thresholds": {"self": SELF_T, "other": OTHER_T}, "windows": rows}

def cmd_score(args):
    import numpy as np
    model = load_model()
    with open(args.centroid) as f:
        centroid = np.array(json.load(f)["centroid"], dtype="float32")
    with open(args.jobs) as f:
        jobs = json.load(f)
    for job in jobs:
        try:
            r = score_job(model, centroid, job)
        except Exception as e:
            print(f"{job['id']}\tERROR\t{e}", flush=True); continue
        if args.cmd == "calibrate":
            sims = sorted(w["sim"] for w in r["windows"]) or [0]
            print(f"{job['id']}\tp10 {sims[len(sims)//10]:.2f}\tp50 {sims[len(sims)//2]:.2f}\tp90 {sims[9*len(sims)//10]:.2f}\tself {r['self_share']:.2f}\tother {r['other_share']:.2f}", flush=True)
            continue
        with open(job["out"] + ".part", "w") as f:
            json.dump(r, f)
        os.replace(job["out"] + ".part", job["out"])
        print(f"{job['id']}\tself {r['self_share']:.2f}\tother {r['other_share']:.2f}\tunsure {r['unsure_share']:.2f}\twindows {len(r['windows'])}", flush=True)

def decode(path):
    import numpy as np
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
    import numpy as np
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

def cmd_spkgate(args):
    import numpy as np
    import torch
    torch.set_num_threads(int(os.environ.get('SPEAKER_THREADS', '2'))); torch.set_flush_denormal(True)
    work, apath, cpath = args.work, args.audio, args.centroid
    model = load_model()
    c = np.array(json.load(open(cpath))['centroid'], dtype=np.float32); c /= np.linalg.norm(c)
    x = decode(apath)
    dur = len(x) / SR
    starts = np.arange(0, max(0.0, dur - WIN) + 1e-6, WIN_HOP)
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
            continue
        batch.append(seg); idxs.append(i)
        if len(batch) >= 8:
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
    mine = np.nan_to_num(fs, nan=-1) >= SELF_T
    other = np.nan_to_num(fs, nan=1) <= OTHER_T
    keep = mine.copy()
    for a, b in runs(~keep):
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

def frame_db(x):
    import numpy as np
    n = len(x) // GATE_HOP
    f = x[: n * GATE_HOP].reshape(n, GATE_HOP)
    return 10 * np.log10(np.mean(f * f, axis=1) + 1e-10)

def cmd_gate(args):
    import numpy as np
    work, rpath, others = args.work, args.track, args.others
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
    for a, b in runs(~keep):
        if b - a < 10 and a > 0 and b < n:
            keep[a:b] = True
    for a, b in runs(keep):
        if b - a < 16:
            keep[a:b] = False
    pieces, turn, prev_end = [], 0, None
    for a, b in runs(keep):
        s, e = max(0, a - 3) * GATE_HOP / SR, min(n, b + 3) * GATE_HOP / SR
        if prev_end is not None:
            talked = other_active[int(prev_end * SR / GATE_HOP):a].sum() >= 6
            if talked or (s - prev_end) > 2.5:
                turn += 1
        pieces.append({'s': round(s, 2), 'e': round(e, 2), 'turn': turn}); prev_end = e
    chunks = write_chunks(work, r, pieces)
    stats = {'track_s': round(n * GATE_HOP / SR, 1), 'self_s': round(sum(p['e'] - p['s'] for p in pieces), 1),
             'pieces': len(pieces), 'turns': turn + 1, 'others': len(others)}
    json.dump({'stats': stats, 'chunks': chunks}, open(os.path.join(work, 'map.json'), 'w'))
    print(json.dumps(stats))

def main():
    p = argparse.ArgumentParser(description="voice print: enroll, score, calibrate")
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("enroll"); e.add_argument("--wav", action="append", required=True); e.add_argument("--out", required=True)
    for name in ("score", "calibrate"):
        s = sub.add_parser(name); s.add_argument("--jobs", required=True); s.add_argument("--centroid", required=True)
    g = sub.add_parser("gate"); g.add_argument("work"); g.add_argument("track"); g.add_argument("others", nargs="*")
    k = sub.add_parser("spkgate"); k.add_argument("work"); k.add_argument("audio"); k.add_argument("centroid")
    args = p.parse_args()
    {"enroll": cmd_enroll, "gate": cmd_gate, "spkgate": cmd_spkgate}.get(args.cmd, cmd_score)(args)

if __name__ == "__main__":
    main()
