"""local_matte.py: a person matte for a video on a plain computer (no graphics card), with MediaPipe.

The GPU path (SAM 3 through ComfyUI, then CorridorKey) is sharper at the hair and holds on to a microphone or a prop.
This is the fallback: Google's MediaPipe selfie segmenter, one frame at a time, softened over three frames so the edge
does not shimmer. Good enough for a speaker at a desk on a stage look; check the proof picture before trusting it.

Usage: python local_matte.py <in.mp4> <out_alpha.mp4> <selfie_segmenter.tflite> [--ffmpeg ffmpeg] [--threshold 0.5]
Writes a gray H.264 video the size of the input (white = the person). Prints {"frames": n, "empty": k} on the last line.
"""
import argparse, json, subprocess, sys
import numpy as np
import cv2
import mediapipe as mp
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('model')
ap.add_argument('--ffmpeg', default='ffmpeg'); ap.add_argument('--threshold', type=float, default=0.5)
a = ap.parse_args()

cap = cv2.VideoCapture(a.src)
if not cap.isOpened():
    sys.exit(f'could not open {a.src}')
W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
seg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
    base_options=mp_python.BaseOptions(model_asset_path=a.model),
    running_mode=vision.RunningMode.VIDEO, output_confidence_masks=True))
enc = subprocess.Popen([a.ffmpeg, '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', f'{W}x{H}', '-r', f'{fps:.3f}', '-i', '-',
                        '-vf', "tmix=frames=3:weights='1 2 1',format=yuv420p", '-c:v', 'libx264', '-crf', '8', a.out], stdin=subprocess.PIPE)
n = empty = 0
while True:
    ok, frame = cap.read()
    if not ok:
        break
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    res = seg.segment_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), int(n * 1000 / fps))
    conf = res.confidence_masks[-1].numpy_view() if res.confidence_masks else np.zeros((H, W), np.float32)
    conf = np.squeeze(conf)
    if conf.shape != (H, W):
        conf = cv2.resize(conf, (W, H), interpolation=cv2.INTER_LINEAR)
    # a soft edge around a firm inside: below the threshold fades to nothing, above it rises to white quickly
    alpha = np.clip((conf - a.threshold * 0.6) / max(1e-3, a.threshold * 0.8), 0, 1)
    alpha = cv2.GaussianBlur(alpha, (0, 0), 1.5)
    m = (alpha * 255 + 0.5).astype(np.uint8)
    if (m > 128).mean() < 0.01:
        empty += 1
    enc.stdin.write(m.tobytes())
    n += 1
enc.stdin.close()
enc.wait()
if enc.returncode != 0:
    sys.exit('ffmpeg could not write the matte')
print(json.dumps({'frames': n, 'empty': empty}), flush=True)
