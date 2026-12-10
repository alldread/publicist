"""serve-hf.py [adapter_dir] [port]: serve the writing model straight from the trained adapter (no GGUF conversion).
Answers GET /health and POST /completion ({"prompt", "n_predict", "temperature", "top_p", "min_p", "repeat_penalty",
"stop"} -> {"content"}), the same calls as llama.cpp's llama-server, so voice.mjs works with either. One request at a
time. Listens on 127.0.0.1 only: reach it from another computer through an ssh tunnel (train.mjs serve does that).
"""
import os, sys, json, threading
ROOT = os.environ.get('VOICE_ROOT') or os.path.dirname(os.path.abspath(__file__))
_sf = os.path.join(ROOT, 'settings.env')  # written by train.mjs push: base model, epochs, ports (no keys)
if os.path.exists(_sf):
    for _l in open(_sf, encoding='utf8'):
        if '=' in _l and not _l.startswith('#'):
            _k, _v = _l.strip().split('=', 1); os.environ.setdefault(_k, _v)
os.environ.setdefault('HF_HOME', os.path.join(ROOT, 'cache', 'huggingface'))
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unsloth import FastLanguageModel
import torch

ADAPTER = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'out', 'lora')
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else int(os.environ.get('VOICE_PORT', '8191'))
END_TOKEN = os.environ.get('VOICE_END_TOKEN', '<|im_end|>')
model, tok = FastLanguageModel.from_pretrained(ADAPTER, max_seq_length=4096, load_in_4bit=True, dtype=None)
FastLanguageModel.for_inference(model)
END = tok.convert_tokens_to_ids(END_TOKEN)
lock = threading.Lock()


def complete(req):
    ids = tok(req['prompt'], return_tensors='pt', add_special_tokens=False).to('cuda')
    t = float(req.get('temperature', 0.7))
    with lock, torch.no_grad():
        out = model.generate(**ids, max_new_tokens=int(req.get('n_predict', 512)), do_sample=t > 0, temperature=max(t, 1e-3),
                             top_p=float(req.get('top_p', 0.9)), min_p=float(req.get('min_p', 0.05)),
                             repetition_penalty=float(req.get('repeat_penalty', 1.05)), eos_token_id=END, pad_token_id=END)
    text = tok.decode(out[0][ids['input_ids'].shape[1]:], skip_special_tokens=False)
    for s in req.get('stop', []) + [END_TOKEN]:
        if s in text:
            text = text.split(s)[0]
    return text


class H(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self):
        self._send(200, {'status': 'ok'}) if self.path == '/health' else self._send(404, {})

    def do_POST(self):
        if self.path != '/completion':
            return self._send(404, {})
        req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        try:
            self._send(200, {'content': complete(req)})
        except Exception as e:
            self._send(500, {'error': str(e)})

    def log_message(self, *a):
        pass


print(f'serving {ADAPTER} on 127.0.0.1:{PORT}', flush=True)
ThreadingHTTPServer(('127.0.0.1', PORT), H).serve_forever()
