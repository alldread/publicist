# ck_chunk.py: one chunk of video through CorridorKey on the GPU box, with a SAM matte as its hint.
# Runs ON the GPU box, next to ck_render.py and ck_cutout_any.py (the long form cutout step copies all three over).
# CorridorKey is optional and not included: it is a separate product with its own licence (see ck_render.py).
#   python ck_chunk.py <chunk.mp4> <alpha.mp4> <out.webm> [--window 40] [--ffmpeg ffmpeg]
# Steps: frames out of the chunk and the matte, CorridorKey with the matte as its hint, the blend (CorridorKey above
# the shoulders, SAM below), a VP9 webm with alpha. A CorridorKey failure falls back to the SAM matte alone and prints
# FALLBACK, so the job still finishes. The work folder is deleted at the end.
import os, sys, glob, shutil, argparse, subprocess
ap = argparse.ArgumentParser()
ap.add_argument('chunk'); ap.add_argument('alpha'); ap.add_argument('out')
ap.add_argument('--window', type=int, default=40); ap.add_argument('--ffmpeg', default=os.environ.get('GPU_FFMPEG', 'ffmpeg'))
a = ap.parse_args()
here = os.path.dirname(os.path.abspath(__file__))
work = a.out + '.work'
frames, sam, exr, rgba = (os.path.join(work, d) for d in ('frames', 'sam', 'exr', 'rgba'))
for d in (frames, sam, exr, rgba): os.makedirs(d, exist_ok=True)
ff = lambda *args: subprocess.run([a.ffmpeg, '-v', 'error', '-y', *args], check=True)
VP9 = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '28', '-row-mt', '1', '-auto-alt-ref', '0', '-deadline', 'good', '-cpu-used', '4']
ff('-i', a.chunk, '-start_number', '1', os.path.join(frames, 'f_%04d.png'))
ff('-i', a.alpha, '-vf', 'format=gray', '-start_number', '1', os.path.join(sam, '%04d.png'))
n = len(glob.glob(os.path.join(frames, '*.png')))
print(f'PROGRESS 0.1 {n} frames', flush=True)
ok = subprocess.run([sys.executable, os.path.join(here, 'ck_render.py'), frames, exr, '--hint', a.alpha, '--window', str(a.window)]).returncode == 0
ok = ok and len(glob.glob(os.path.join(exr, '*.exr'))) >= n
if ok:
    subprocess.run([sys.executable, os.path.join(here, 'ck_cutout_any.py'), frames, exr, sam, rgba], check=True)
    ff('-framerate', '30', '-start_number', '1', '-i', os.path.join(rgba, 'f_%04d.png'), *VP9, a.out + '.tmp.webm')
else:
    print('FALLBACK CorridorKey did not finish; the SAM matte alone is used for this chunk', flush=True)
    ff('-i', a.chunk, '-i', a.alpha, '-filter_complex', '[1:v]format=gray[a0];[a0][0:v]scale2ref[al][v];[v][al]alphamerge,format=yuva420p', '-an', *VP9, a.out + '.tmp.webm')
os.replace(a.out + '.tmp.webm', a.out)
shutil.rmtree(work, ignore_errors=True)
print('DONE', flush=True)
