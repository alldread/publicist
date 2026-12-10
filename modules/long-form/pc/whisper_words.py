import os, sys, json, time, argparse
ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('out')
ap.add_argument('--device', default='cuda'); ap.add_argument('--language', default='en')
args = ap.parse_args()
try:
    import torch
    os.environ['PATH'] = os.path.join(os.path.dirname(torch.__file__), 'lib') + os.pathsep + os.environ['PATH']
    has_cuda = torch.cuda.is_available()
except Exception:
    has_cuda = False
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio

device = args.device if args.device != 'auto' else ('cuda' if has_cuda else 'cpu')
compute = 'float16' if device == 'cuda' else 'int8'
src, out = args.src, args.out
t0 = time.time()
audio = decode_audio(src, sampling_rate=16000)
model = WhisperModel(os.environ.get('WHISPER_MODEL', 'large-v3'), device=device, compute_type=compute, download_root=os.environ.get('WHISPER_MODEL_DIR') or None)
segs, info = model.transcribe(audio, language=args.language, word_timestamps=True, beam_size=5, vad_filter=True,
                              vad_parameters={'min_silence_duration_ms': 500}, condition_on_previous_text=False)
PHANTOM = {'thank you.', 'thanks for watching!', 'thank you for watching.', 'you', '.'}
words = []
dur = len(audio) / 16000.0
for s in segs:
    if s.text.strip().lower() in PHANTOM and (s.end - s.start) < 2.5:
        continue
    for w in (s.words or []):
        t = w.word.strip()
        if not t:
            continue
        words.append({'word': t, 'start': round(w.start, 3), 'end': round(w.end, 3), 'prob': round(w.probability, 3)})
    print(f'PROGRESS {min(0.99, s.end / max(dur, 1)):.3f}', flush=True)
tmp = out + '.tmp'
with open(tmp, 'w', encoding='utf-8') as f:
    json.dump({'words': words, 'language': info.language, 'duration': round(dur, 3), 'secs': round(time.time() - t0, 1)}, f)
os.replace(tmp, out)
print(f'DONE {len(words)} words in {time.time() - t0:.1f}s', flush=True)
