#!/usr/bin/env python
"""
filler-words.py: find every um, uh and false start WITH timestamps, on this machine.

Why this exists: whisper-1 drops fillers and packs its word timings back to back, so an um ends
up inside the neighbouring word's span and no gap based pass can see it. This script keeps the
clean whisper words, re times every word with a CTC forced aligner (torchaudio wav2vec2 base
960h, MIT; one 360 MB weight file), and then looks at the audio BETWEEN aligned words: anything
loud there that the aligner's own greedy decode reads as nothing, or as um / uh / hmm / ah / er,
is a filler. Letters of a real word in a gap mean a word whisper missed (flagged, never cut) or
a word tail (left alone).

Usage:
  <social-machine python> filler-words.py --audio <wav|mp4|m4a|https url> --words <json> --out <json>
        [--start A] [--dur D]          media seconds of the range to pull (default: whole file)
        [--check]                      print one summary line (for a finished clip)
        [--voice-db 20] [--min-fill 0.12] [--max-fill 0.9] [--pad-in 0.06] [--pad-out 0.10]
        [--device cpu|mps]             emissions device (alignment always runs on CPU)
  --words: [{word,start,end}] in the same clock as --start (media seconds for a probe file,
           clip seconds with no --start for a finished clip). Words outside the range are ignored.

Output JSON:
  { engine, range:[A,B], words:[{word,start,end,score,aligned}], fillers:[{start,end,dur,kind,
    decoded,db,after,before,action}], edges:[...], stats:{words,unaligned,fillers,cut,flagged,
    lexical,fillerSec,chunks} }
  words.start/end are the aligner's tight edges (no pads): tight-edl.mjs adds its own lead and tail.
"""
import argparse, json, math, os, re, subprocess, sys, tempfile

PAT_FILLER = re.compile(r"^(?:U*M+|U+H*M*|U+|H+M+|M+H*|A+H*M*|E+R*M*|E+H+|O+H*)$")
LEXICAL = re.compile(r"^(?:um+|uh+|uh-huh|er+|erm+|hmm+|mm+|ah+|eh+|umm+)$", re.I)
# filler phrases as the aligner's greedy decode spells them (no spaces); the house rule keeps "like" and "so"
# when they are caption words, but when whisper itself dropped them they were said as fillers, so they go
PHRASES = {"YOUKNOW", "IMEAN", "KINDOF", "SORTOF", "LIKE", "SO", "YEAH", "OK", "OKAY", "UMSO", "SOUM", "ANDUM", "ANDUH",
           "BUTUM", "UMAND", "RIGHT", "YOUKNOWUM", "UMYOUKNOW", "LIKEUM", "UMLIKE", "SOYOUKNOW", "ANDYOUKNOW"}
SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
         "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"]
TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"]


def num_words(n):
    """integer -> english words (enough for prices, percents and years)."""
    n = int(n)
    if n < 20: return SMALL[n]
    if n < 100: return TENS[n // 10] + ("" if n % 10 == 0 else " " + SMALL[n % 10])
    if n < 1000: return SMALL[n // 100] + " hundred" + ("" if n % 100 == 0 else " " + num_words(n % 100))
    for div, name in ((10 ** 9, "billion"), (10 ** 6, "million"), (1000, "thousand")):
        if n >= div:
            return num_words(n // div) + " " + name + ("" if n % div == 0 else " " + num_words(n % div))
    return str(n)


def spell(token):
    """Turn a whisper token into alignable letters: numbers, $ and % become words."""
    t = token.strip()
    out = []
    dollars = t.startswith("$") or t.startswith("US$")
    pct = t.endswith("%")
    body = re.sub(r"[$%,]", "", t)
    m = re.match(r"^(\d+)(?:\.(\d+))?([kKmMbB])?$", body)
    if m:
        whole, frac, suf = m.groups()
        words = num_words(whole)
        if frac: words += " point " + " ".join(SMALL[int(c)] for c in frac)
        if suf: words += " " + {"k": "thousand", "m": "million", "b": "billion"}[suf.lower()]
        if dollars: words += " dollars"
        if pct: words += " percent"
        out.append(words)
    else:
        out.append(body)
    s = " ".join(out).upper()
    s = re.sub(r"[^A-Z' ]", "", s)
    return s.strip()


def ffmpeg_wav(src, start, dur, out):
    cmd = [os.environ.get("FFMPEG_PATH") or "ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    if start is not None: cmd += ["-ss", f"{start:.3f}"]
    cmd += ["-i", src]
    if dur is not None: cmd += ["-t", f"{dur:.3f}"]
    cmd += ["-vn", "-ac", "1", "-ar", "16000", "-f", "wav", out]
    subprocess.run(cmd, check=True)


def rms_db(wave, hop=160, win=400):
    import numpy as np
    n = max(0, (len(wave) - win) // hop + 1)
    if n == 0: return np.array([])
    idx = np.arange(win)[None, :] + hop * np.arange(n)[:, None]
    frames = wave[idx]
    rms = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
    return 20 * np.log10(rms + 1e-9)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio", required=True)
    ap.add_argument("--words", required=True)
    ap.add_argument("--out")
    ap.add_argument("--start", type=float)
    ap.add_argument("--dur", type=float)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--fail-on-fillers", action="store_true", help="exit 3 when any filler is still in the clip")
    ap.add_argument("--voice-db", type=float, default=20.0)
    ap.add_argument("--min-fill", type=float, default=0.12)
    ap.add_argument("--max-fill", type=float, default=0.9)
    ap.add_argument("--max-unknown", type=float, default=0.5)
    ap.add_argument("--pad-in", type=float, default=0.06)
    ap.add_argument("--pad-out", type=float, default=0.10)
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--chunk", type=float, default=80.0)
    ap.add_argument("--debug", action="store_true")
    a = ap.parse_args()

    import numpy as np
    import soundfile as sf
    import torch, torchaudio
    import torchaudio.functional as F

    words_in = json.load(open(a.words))
    off = a.start or 0.0
    lo = off - 0.03
    hi = (off + a.dur + 0.06) if a.dur is not None else float("inf")
    sel = [w for w in words_in if w.get("start") is not None and w["start"] >= lo and w["end"] <= hi and str(w.get("word", "")).strip()]
    sel.sort(key=lambda w: w["start"])

    tmp = tempfile.mkdtemp(prefix="fillers-")
    wav_path = os.path.join(tmp, "a.wav")
    ffmpeg_wav(a.audio, a.start, a.dur, wav_path)
    wave, sr = sf.read(wav_path, dtype="float32", always_2d=False)
    assert sr == 16000
    total = len(wave) / sr

    bundle = torchaudio.pipelines.WAV2VEC2_ASR_BASE_960H
    labels = bundle.get_labels()
    dictionary = {c: i for i, c in enumerate(labels)}
    model = bundle.get_model().eval()
    dev = torch.device(a.device if a.device != "mps" or torch.backends.mps.is_available() else "cpu")
    model = model.to(dev)

    # words in local (wav) seconds
    local = []
    for w in sel:
        local.append({"word": w["word"].strip(), "in_start": w["start"] - off, "in_end": w["end"] - off,
                      "chars": spell(w["word"]), "lexical": bool(LEXICAL.match(w["word"].strip().strip(".,!?")))})

    # chunking: keep each chunk under --chunk seconds, split at the widest whisper gap near the limit
    chunks = []
    i = 0
    while i < len(local):
        j = i
        while j + 1 < len(local) and local[j + 1]["in_end"] - local[i]["in_start"] <= a.chunk: j += 1
        if j + 1 < len(local):
            # back up to the widest gap in the last 15 words of this chunk
            best, bi = -1, j
            for k in range(max(i + 1, j - 15), j + 1):
                g = local[k]["in_start"] - local[k - 1]["in_end"]
                if g > best: best, bi = g, k - 1
            j = bi
        chunks.append((i, j))
        i = j + 1

    frame_sec = None
    for (ci, cj) in chunks:
        ws = local[ci:cj + 1]
        c_lo = max(0.0, ws[0]["in_start"] - 1.0)
        c_hi = min(total, ws[-1]["in_end"] + 1.0)
        seg = torch.from_numpy(wave[int(c_lo * sr):int(c_hi * sr)]).to(dev)
        with torch.inference_mode():
            em, _ = model(seg[None])
            em = torch.log_softmax(em[0], dim=-1).cpu()
        n_frames = em.shape[0]
        frame_sec = (c_hi - c_lo) / n_frames
        # targets: chars of each word + '|'; words with no letters are unalignable and interpolated
        targets, owners = [], []
        alignable = [k for k, w in enumerate(ws) if w["chars"]]
        for k in alignable:
            for ch in ws[k]["chars"].replace(" ", "|"):
                if ch in dictionary:
                    targets.append(dictionary[ch]); owners.append(k)
            targets.append(dictionary["|"]); owners.append(-1)
        ok = False
        if targets and len(targets) < n_frames:
            try:
                tg = torch.tensor([targets], dtype=torch.int32)
                ali, sc = F.forced_align(em[None], tg, blank=0)
                spans = F.merge_tokens(ali[0], sc[0].exp(), blank=0)
                if len(spans) == len(targets):
                    ok = True
                    per = {}
                    for sp, own in zip(spans, owners):
                        if own < 0: continue
                        per.setdefault(own, []).append(sp)
                    for k in alignable:
                        sps = per.get(k)
                        if not sps: continue
                        w = ws[k]
                        w["ctc_s"] = c_lo + sps[0].start * frame_sec
                        w["ctc_e"] = c_lo + (sps[-1].end) * frame_sec
                        w["score"] = float(sum(s.score for s in sps) / len(sps))
                        w["aligned"] = True
            except Exception as e:  # noqa
                print(f"[filler-words] alignment failed on chunk {ci}-{cj}: {e}", file=sys.stderr)
        if not ok:
            for w in ws:
                w["ctc_s"], w["ctc_e"], w["score"], w["aligned"] = w["in_start"], w["in_end"], 0.0, False
        # greedy decode kept per chunk for the gap reads
        argmax = em.argmax(dim=-1).numpy()
        for w in ws:
            w["_c_lo"], w["_argmax"] = c_lo, argmax
            w["_frame_sec"] = frame_sec

    # interpolate unalignable words between neighbours
    for k, w in enumerate(local):
        if w.get("aligned"): continue
        if "ctc_s" not in w or not w.get("aligned", False):
            prev_e = next((local[p]["ctc_e"] for p in range(k - 1, -1, -1) if local[p].get("aligned")), w["in_start"])
            next_s = next((local[p]["ctc_s"] for p in range(k + 1, len(local)) if local[p].get("aligned")), w["in_end"])
            if next_s <= prev_e: next_s = prev_e + 0.2
            w["ctc_s"], w["ctc_e"] = prev_e, next_s
            w.setdefault("score", 0.0); w["aligned"] = False

    # energy
    db = rms_db(wave)
    hop_s = 160 / sr
    def frames_between(t0, t1):
        return max(0, int(t0 / hop_s)), min(len(db), int(math.ceil(t1 / hop_s)))
    inside = []
    for w in local:
        if w.get("aligned"):
            f0, f1 = frames_between(w["ctc_s"], w["ctc_e"])
            if f1 > f0: inside.extend(db[f0:f1].tolist())
    ref = float(np.median(inside)) if inside else float(np.percentile(db, 90)) if len(db) else -30.0
    thr = ref - a.voice_db

    def decode(t0, t1):
        """greedy CTC read of the audio between t0 and t1 (local seconds), as letters."""
        w = next((x for x in local if "_argmax" in x), None)
        if not w: return ""
        # find the chunk whose range covers t0 (chunks are contiguous in word order)
        best = None
        for x in local:
            if "_argmax" not in x: continue
            c_lo, fs, am = x["_c_lo"], x["_frame_sec"], x["_argmax"]
            c_hi = c_lo + len(am) * fs
            if c_lo - 0.01 <= t0 <= c_hi + 0.01: best = (c_lo, fs, am); break
        if not best: return ""
        c_lo, fs, am = best
        f0 = max(0, int((t0 - c_lo) / fs)); f1 = min(len(am), int(math.ceil((t1 - c_lo) / fs)))
        out, prev = [], -1
        for f in range(f0, f1):
            t = int(am[f])
            if t != prev and t != 0: out.append(labels[t])
            prev = t
        return "".join(out).replace("|", "")

    def voiced_runs(t0, t1):
        f0, f1 = frames_between(t0, t1)
        runs, cur = [], None
        for f in range(f0, f1):
            v = db[f] > thr
            if v and cur is None: cur = [f, f + 1]
            elif v: cur[1] = f + 1
            elif cur is not None: runs.append(cur); cur = None
        if cur is not None: runs.append(cur)
        # merge runs closer than 40 ms
        merged = []
        for r in runs:
            if merged and (r[0] - merged[-1][1]) * hop_s < 0.04: merged[-1][1] = r[1]
            else: merged.append(r)
        return [(r[0] * hop_s, r[1] * hop_s) for r in merged]

    def snap_dip(r0, r1, t0, t1):
        """If a voiced run touches the gap's edge, move that edge to the energy dip nearest the word."""
        if r0 <= t0 + 0.02:
            f0, f1 = frames_between(r0, min(r0 + 0.2, r1))
            if f1 - f0 >= 3:
                seg = db[f0:f1]; m = int(np.argmin(seg))
                if seg[m] < np.mean(seg) - 6: r0 = (f0 + m) * hop_s
        if r1 >= t1 - 0.02:
            f0, f1 = frames_between(max(r0, r1 - 0.2), r1)
            if f1 - f0 >= 3:
                seg = db[f0:f1]; m = int(np.argmin(seg))
                if seg[m] < np.mean(seg) - 6: r1 = (f0 + m) * hop_s
        return r0, r1

    fillers, edges = [], []
    # lexical fillers whisper did write down (um, uh): their aligned span is a filler
    for k, w in enumerate(local):
        if w["lexical"]:
            fillers.append({"start": w["ctc_s"], "end": w["ctc_e"], "dur": round(w["ctc_e"] - w["ctc_s"], 3), "kind": "lexical",
                            "decoded": w["word"], "db": None, "after": local[k - 1]["word"] if k else None,
                            "before": local[k + 1]["word"] if k + 1 < len(local) else None, "action": "cut"})
    # unexplained voiced audio between consecutive kept words
    kept = [w for w in local if not w["lexical"]]
    for k in range(len(kept) - 1):
        wa, wb = kept[k], kept[k + 1]
        t0 = wa["ctc_e"] + a.pad_out
        t1 = wb["ctc_s"] - a.pad_in
        if t1 - t0 < a.min_fill: continue
        runs = voiced_runs(t0, t1)
        if a.debug:
            f0, f1 = frames_between(t0, t1)
            print(f"[gap] {wa['word']!r} {wa['ctc_e']:.2f} .. {wb['ctc_s']:.2f} {wb['word']!r}  window {t0:.2f}-{t1:.2f} "
                  f"runs={[(round(x, 2), round(y, 2)) for x, y in runs]} decoded={decode(t0, t1)!r} "
                  f"db={[round(float(x) - ref, 0) for x in db[f0:f1:5]]}", file=sys.stderr)
        for (r0, r1) in runs:
            if r1 - r0 < a.min_fill: continue
            # a run that touches the word before it (or the word after it) is the word's own tail or
            # onset running into the um: start (end) the cut at the quietest point of that join instead
            r0, r1 = snap_dip(r0, r1, t0, t1)
            if r1 - r0 < a.min_fill: continue
            txt = decode(r0 - 0.02, r1 + 0.02)
            level = float(np.mean(db[frames_between(r0, r1)[0]:frames_between(r0, r1)[1]])) if r1 > r0 else None
            # three reads of the audio between two caption words:
            #   filled pause (um, uh, hmm, or nothing the decoder can name)  -> cut (up to --max-fill)
            #   a filler phrase whisper dropped (you know, I mean, like, so) -> cut (up to --max-fill)
            #   other letters = a false start, a repeat or a word whisper dropped: the captions do not
            #   have it either, so short ones are cut (up to --max-unknown) and long ones are flagged
            is_pause = (txt == "" or PAT_FILLER.match(txt) is not None)
            is_phrase = txt in PHRASES
            # the decoder reading the SAME word as a neighbouring caption word means the aligner put
            # that caption word somewhere else: never cut it, flag it for a look
            neighbours = [n for n in (spell(wa["word"]).replace(" ", ""), spell(wb["word"]).replace(" ", "")) if n]
            n_score = min(wa.get("score", 0.0), wb.get("score", 0.0))
            same_as_neighbour = bool(txt) and any(txt == n or n.startswith(txt) or txt.startswith(n) for n in neighbours)
            if same_as_neighbour and not is_phrase:
                # the same word again next to a confidently placed caption word is a repeat ("that, that go");
                # next to a shaky one it is more likely the aligner put the caption word in the wrong place
                if n_score >= 0.85: kind, action = "repeat", ("cut" if (r1 - r0) <= a.max_unknown else "flag")
                else: kind, action = "misaligned-neighbour", "flag"
            elif is_pause or is_phrase:
                kind = "unexplained" if is_pause else "phrase"
                action = "cut" if (r1 - r0) <= a.max_fill else "flag"
            else:
                kind = "unknown-speech"
                # letters between two caption words the aligner was unsure about could be a word whisper
                # dropped; cutting it would leave a hole, so it is flagged instead
                action = "cut" if ((r1 - r0) <= a.max_unknown and n_score >= 0.5) else "flag"
            fillers.append({"start": round(r0 - 0.03, 3), "end": round(r1 + 0.03, 3), "dur": round(r1 - r0, 3),
                            "kind": kind, "decoded": txt,
                            "db": round(level - ref, 1) if level is not None else None,
                            "after": wa["word"], "before": wb["word"], "action": action})
    # before the first word and after the last word
    if kept:
        for (r0, r1) in voiced_runs(0.0, max(0.0, kept[0]["ctc_s"] - a.pad_in)):
            if r1 - r0 >= a.min_fill: edges.append({"start": r0, "end": r1, "kind": "edge-head", "decoded": decode(r0, r1)})
        for (r0, r1) in voiced_runs(kept[-1]["ctc_e"] + a.pad_out, total):
            if r1 - r0 >= a.min_fill: edges.append({"start": r0, "end": r1, "kind": "edge-tail", "decoded": decode(r0, r1)})

    fillers.sort(key=lambda f: f["start"])
    words_out = []
    for w in local:
        if w["lexical"]: continue
        words_out.append({"word": w["word"], "start": round(w["ctc_s"] + off, 3), "end": round(w["ctc_e"] + off, 3),
                          "score": round(w.get("score", 0.0), 3), "aligned": bool(w.get("aligned"))})
    for f in fillers:
        f["start"] = round(f["start"] + off, 3); f["end"] = round(f["end"] + off, 3)
    for e in edges:
        e["start"] = round(e["start"] + off, 3); e["end"] = round(e["end"] + off, 3)
    cut = [f for f in fillers if f["action"] == "cut"]
    flagged = [f for f in fillers if f["action"] == "flag"]
    stats = {"words": len(words_out), "unaligned": sum(1 for w in words_out if not w["aligned"]),
             "fillers": len(fillers), "cut": len(cut), "flagged": len(flagged),
             "lexical": sum(1 for f in fillers if f["kind"] == "lexical"),
             "fillerSec": round(sum(f["end"] - f["start"] for f in cut), 2), "chunks": len(chunks),
             "refDb": round(ref, 1), "duration": round(total, 2)}
    result = {"engine": "align:wav2vec2-base-960h", "range": [round(off, 3), round(off + total, 3)],
              "words": words_out, "fillers": fillers, "edges": edges, "stats": stats}
    if a.out:
        with open(a.out, "w") as fh: json.dump(result, fh, indent=1)
    if a.check or not a.out:
        print(f"fillers: {stats['cut']} to cut, {stats['flagged']} flagged, {stats['fillerSec']}s of filler in {stats['duration']}s "
              f"({stats['words']} words, {stats['unaligned']} unaligned)")
    try:
        os.remove(wav_path); os.rmdir(tmp)
    except OSError:
        pass
    # the check a finished clip gets: one filler left is a failed render, not a number in a table
    if a.fail_on_fillers and stats["cut"] > 0:
        where = ", ".join(f"{f['start']:.1f}s" for f in cut[:8])
        print(f"FILLERS LEFT: {stats['cut']} still in the clip at {where}. Add them to the cut list and render again.", file=sys.stderr)
        sys.exit(3)


if __name__ == "__main__":
    main()
