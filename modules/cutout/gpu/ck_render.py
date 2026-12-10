# ck_render.py: CorridorKey 2's own folder render (the same dispatch its editing app plugin uses), from its bundled
# Python, with an Alpha Hint video (the SAM cutout) so it refines the edge of the person instead of keying the whole room.
# Optional and not included: CorridorKey is a separate product with its own licence. Install it on the GPU box yourself,
# then set CORRIDORKEY_PYTHON (its bundled python) and CORRIDORKEY_MODELS (its models folder) in the env file.
#   python ck_render.py <frames_dir> <out_dir> [--hint <alpha.mp4> --hint-start N] [--window N] [--models <dir>]
import os, sys, time, uuid, tempfile, argparse
from pathlib import Path
from ck_runtime import render_shot as rs
from ck_runtime.shot_folder import scan_shot_folder, media_job_payload
from ck_runtime.protocol import MODEL_ID
ap = argparse.ArgumentParser()
ap.add_argument('frames'); ap.add_argument('out'); ap.add_argument('--hint'); ap.add_argument('--hint-start', type=int, default=0); ap.add_argument('--window', type=int); ap.add_argument('--models', default=os.environ.get('CORRIDORKEY_MODELS'))
a = ap.parse_args()
if not a.models: print("CORRIDORKEY_MODELS is not set (CorridorKey's models folder)"); sys.exit(4)
root = Path(a.models)
shot = scan_shot_folder(Path(a.frames)); out = Path(a.out); out.parent.mkdir(parents=True, exist_ok=True)
print(f"shot: {shot.frame_count} frames")
d = rs._local_dispatcher(root)
ok = rs._call(d, "PrepareSession", {"model_id": MODEL_ID, "device": "cuda:0"})
if not ok.get("ok"): print("prepare refused:", rs._reason(ok)); sys.exit(3)
with tempfile.TemporaryDirectory(prefix="ck2-hint-") as scratch:
    p = media_job_payload(shot, output_directory=out, working_directory=Path(scratch) / "straight", job_id=f"job-{uuid.uuid4().hex[:8]}", model_id=MODEL_ID, device="cuda:0", colour_encoding="srgb", window=a.window, fps_numerator=30, fps_denominator=1)
    if a.hint: p.update({"hint_video": a.hint, "hint_video_start": a.hint_start})
    t = time.monotonic()
    r = rs._call(d, "ProcessTemporalMedia", {**p, "progress": True}, send=rs._terminal_progress(lambda s: print(s, end="", flush=True)))
    rs._call(d, "ReleaseSession", {"model_id": MODEL_ID})
    print()
    if not r.get("ok"): print("pass failed:", rs._reason(r)); sys.exit(1)
    print(f"done in {time.monotonic() - t:.1f} s")
