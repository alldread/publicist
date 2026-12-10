#!/usr/bin/env python3
"""speaker.py: is it actually the person talking? A voice print for the library and the writing model's corpus.

Embeds speech windows with SpeechBrain's ECAPA-TDNN speaker model (CPU) and scores each window by cosine similarity to
the person's voice print, a centroid built from a few clips of them talking alone. The model (about 80 MB, free,
Apache 2.0) downloads once into SPEAKER_MODEL_DIR (default ~/.cache/speechbrain/spkrec-ecapa-voxceleb) and loads from
there afterwards with no network.

Commands (wavs are 16 kHz mono: ffmpeg -i in.mp4 -ac 1 -ar 16000 out.wav):
  enroll --wav a.wav --wav b.wav [...] --out voiceprint.json
      Build the voice print from two or more clean clips of the person alone. Prints a held out check for each clip
      (its similarity to the print built from the others): want p50 above 0.6 on every clip.
  score --jobs jobs.json --centroid voiceprint.json
      jobs.json = [{id, wav, segments, out}], segments = a transcript json with [{start, end, text}] (or {segments: [...]})
      Writes `out` = {id, self_share, other_share, unsure_share, spoken_s, thresholds, windows: [{start, end, sim, label}]}
      label: "self" (sim >= SELF_T), "other" (sim <= OTHER_T), "unsure" between.
  calibrate --jobs jobs.json --centroid voiceprint.json
      Prints p10 / p50 / p90 similarity per file and writes nothing. Run it on a few files you know are them and a few you
      know are someone else, then set SPEAKER_SELF_T and SPEAKER_OTHER_T between the two groups.

Defaults were calibrated on real footage: the person to camera scored p10 0.47 to 0.50, p50 0.58 to 0.64; other voices
p50 0.06 to 0.20, p90 under 0.30. So SELF_T 0.50, OTHER_T 0.40.
"""
import argparse
import json
import math
import os
import sys

SR = 16000
MODEL_DIR = os.path.expanduser(os.environ.get("SPEAKER_MODEL_DIR", "~/.cache/speechbrain/spkrec-ecapa-voxceleb"))
SELF_T = float(os.environ.get("SPEAKER_SELF_T", "0.50"))
OTHER_T = float(os.environ.get("SPEAKER_OTHER_T", "0.40"))
MIN_SEG, MAX_WIN, SPLIT_WIN, MIN_WIN = 0.8, 6.0, 4.0, 1.5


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
    """Transcript segments -> windows; long segments split so a mid segment change of speaker costs about 2 s."""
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
        except Exception as e:  # one bad file never stops the batch
            print(f"{job['id']}\tERROR\t{e}", flush=True); continue
        if args.cmd == "calibrate":
            sims = sorted(w["sim"] for w in r["windows"]) or [0]
            print(f"{job['id']}\tp10 {sims[len(sims)//10]:.2f}\tp50 {sims[len(sims)//2]:.2f}\tp90 {sims[9*len(sims)//10]:.2f}\tself {r['self_share']:.2f}\tother {r['other_share']:.2f}", flush=True)
            continue
        with open(job["out"] + ".part", "w") as f:
            json.dump(r, f)
        os.replace(job["out"] + ".part", job["out"])
        print(f"{job['id']}\tself {r['self_share']:.2f}\tother {r['other_share']:.2f}\tunsure {r['unsure_share']:.2f}\twindows {len(r['windows'])}", flush=True)


def main():
    p = argparse.ArgumentParser(description="voice print: enroll, score, calibrate")
    sub = p.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("enroll"); e.add_argument("--wav", action="append", required=True); e.add_argument("--out", required=True)
    for name in ("score", "calibrate"):
        s = sub.add_parser(name); s.add_argument("--jobs", required=True); s.add_argument("--centroid", required=True)
    args = p.parse_args()
    cmd_enroll(args) if args.cmd == "enroll" else cmd_score(args)


if __name__ == "__main__":
    main()
