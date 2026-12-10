import json, math, os, sys, time
ROOT = os.environ.get('VOICE_ROOT') or os.path.dirname(os.path.abspath(__file__))
D = lambda *p: os.path.join(ROOT, *p)


def settings_env():
    sf = os.path.join(ROOT, 'settings.env')
    if os.path.exists(sf):
        for line in open(sf, encoding='utf8'):
            if '=' in line and not line.startswith('#'):
                k, v = line.strip().split('=', 1); os.environ.setdefault(k, v)
    os.environ.setdefault('HF_HOME', os.path.join(ROOT, 'cache', 'huggingface'))


def train():
    settings_env()
    os.environ.setdefault('TRITON_CACHE_DIR', os.path.join(ROOT, 'cache', 'triton'))
    os.environ.setdefault('TORCHINDUCTOR_CACHE_DIR', os.path.join(ROOT, 'cache', 'torchinductor'))
    import unsloth
    from unsloth import FastLanguageModel
    from unsloth.chat_templates import train_on_responses_only
    from datasets import load_dataset
    from trl import SFTTrainer, SFTConfig
    import torch

    BASE = os.environ.get('VOICE_BASE_MODEL', 'unsloth/Qwen3-14B-unsloth-bnb-4bit')
    EPOCHS = float(os.environ.get('VOICE_EPOCHS', '2'))
    RANK = int(os.environ.get('VOICE_RANK', '32'))
    LR = float(os.environ.get('VOICE_LR', '1e-4'))
    MAXLEN = int(os.environ.get('VOICE_MAXLEN', '2048'))
    TEMPLATES = {'chatml-nothink': ('<|im_start|>user\n', '<|im_start|>assistant\n<think>\n\n</think>\n\n'),
                 'chatml': ('<|im_start|>user\n', '<|im_start|>assistant\n')}
    INSTR, RESP = TEMPLATES[os.environ.get('VOICE_TEMPLATE', 'chatml-nothink')]

    t0 = time.time()
    model, tok = FastLanguageModel.from_pretrained(BASE, max_seq_length=MAXLEN, load_in_4bit=True, dtype=None)
    model = FastLanguageModel.get_peft_model(
        model, r=RANK, lora_alpha=RANK, lora_dropout=0, bias='none',
        target_modules=['q_proj', 'k_proj', 'v_proj', 'o_proj', 'gate_proj', 'up_proj', 'down_proj'],
        use_gradient_checkpointing='unsloth', random_state=3407)

    ds = load_dataset('json', data_files={'train': D('data', 'train.jsonl'), 'eval': D('data', 'eval.jsonl')})
    print('base', BASE, 'examples', len(ds['train']), 'eval', len(ds['eval']), flush=True)

    cfg = SFTConfig(
        output_dir=D('out', 'ckpt'), dataset_text_field='text', max_length=MAXLEN, packing=False,
        per_device_train_batch_size=2, gradient_accumulation_steps=8, num_train_epochs=EPOCHS,
        learning_rate=LR, lr_scheduler_type='cosine', warmup_ratio=0.03, weight_decay=0.01,
        optim='adamw_8bit', bf16=True, logging_steps=5, eval_strategy='steps', eval_steps=60,
        per_device_eval_batch_size=2, save_strategy='steps', save_steps=120, save_total_limit=2,
        seed=3407, report_to='none', dataloader_num_workers=0, dataset_num_proc=1)
    trainer = SFTTrainer(model=model, tokenizer=tok, train_dataset=ds['train'], eval_dataset=ds['eval'], args=cfg)
    trainer = train_on_responses_only(trainer, instruction_part=INSTR, response_part=RESP)
    print('gpu', torch.cuda.get_device_name(0), 'reserved GB', round(torch.cuda.memory_reserved() / 1e9, 1), flush=True)
    ck = D('out', 'ckpt')
    resume = os.path.isdir(ck) and any(d.startswith('checkpoint-') for d in os.listdir(ck))
    stats = trainer.train(resume_from_checkpoint=True if resume else None)
    model.save_pretrained(D('out', 'lora'))
    tok.save_pretrained(D('out', 'lora'))
    json.dump({'log_history': trainer.state.log_history, 'train_runtime_s': stats.metrics.get('train_runtime'),
               'base': BASE, 'epochs': EPOCHS, 'rank': RANK, 'lr': LR, 'wall_s': round(time.time() - t0),
               'peak_vram_gb': round(torch.cuda.max_memory_reserved() / 1e9, 1)},
              open(D('out', 'train-log.json'), 'w'), indent=1)
    print('done', stats.metrics, flush=True)


def ppl():
    settings_env()
    import unsloth
    from unsloth import FastLanguageModel
    from peft import PeftModel
    import torch

    BASE = os.environ.get('VOICE_BASE_MODEL', 'unsloth/Qwen3-14B-unsloth-bnb-4bit')
    END = os.environ.get('VOICE_END_TOKEN', '<|im_end|>')
    model, tok = FastLanguageModel.from_pretrained(BASE, max_seq_length=2048, load_in_4bit=True)
    model = PeftModel.from_pretrained(model, os.path.join(ROOT, 'out', 'lora'))
    FastLanguageModel.for_inference(model)
    rows = [json.loads(l) for l in open(os.path.join(ROOT, 'data', 'ppl-input.jsonl'), encoding='utf8') if l.strip()]

    def nll(prompt, target):
        p = tok(prompt, add_special_tokens=False)['input_ids']
        t = tok(target + END, add_special_tokens=False)['input_ids']
        ids = torch.tensor([p + t], device='cuda')
        labels = ids.clone(); labels[0, :len(p)] = -100
        with torch.no_grad():
            out = model(input_ids=ids, labels=labels)
        return out.loss.item(), len(t)

    res = {'tuned': [], 'base': []}
    for r in rows:
        res['tuned'].append(nll(r['prompt'], r['target']))
        with model.disable_adapter():
            res['base'].append(nll(r['prompt'], r['target']))
    summary = {}
    for k, v in res.items():
        tot = sum(l * n for l, n in v); toks = sum(n for _, n in v) or 1
        summary[k] = {'mean_nll': round(tot / toks, 4), 'perplexity': round(math.exp(tot / toks), 2), 'passages': len(v), 'tokens': toks}
    json.dump(summary, open(os.path.join(ROOT, 'out', 'ppl.json'), 'w'), indent=1)
    print(json.dumps(summary, indent=1))


def gguf(argv):
    import re
    import numpy as np
    from safetensors.numpy import load_file
    import gguf
    src, out = argv[0], argv[1]
    arch = argv[argv.index('--arch') + 1] if '--arch' in argv else 'qwen3'
    cfg = json.load(open(f'{src}/adapter_config.json'))
    MAP = {'mlp.down_proj': 'ffn_down', 'mlp.gate_proj': 'ffn_gate', 'mlp.up_proj': 'ffn_up', 'self_attn.q_proj': 'attn_q',
           'self_attn.k_proj': 'attn_k', 'self_attn.v_proj': 'attn_v', 'self_attn.o_proj': 'attn_output'}
    pat = re.compile(r'base_model\.model\.model\.layers\.(\d+)\.(.+?)\.lora_([AB])\.weight$')
    tensors = {}
    for k, v in load_file(f'{src}/adapter_model.safetensors').items():
        m = pat.match(k)
        if not m or m.group(2) not in MAP:
            sys.exit(f'unexpected tensor {k}')
        tensors[f'blk.{m.group(1)}.{MAP[m.group(2)]}.weight.lora_{m.group(3).lower()}'] = v.astype(np.float16)

    w = gguf.GGUFWriter(out, arch)
    w.add_type('adapter')
    w.add_string('adapter.type', 'lora')
    w.add_name('Lora')
    w.add_float32('adapter.lora.alpha', float(cfg['lora_alpha']))
    for name in sorted(tensors, key=lambda n: (int(n.split('.')[1]), n)):
        w.add_tensor(name, tensors[name])
    w.write_header_to_file(); w.write_kv_data_to_file(); w.write_tensors_to_file(); w.close()
    print(f'wrote {out}: {len(tensors)} tensors, alpha {cfg["lora_alpha"]}')

    if '--check' in argv:
        ref = gguf.GGUFReader(argv[argv.index('--check') + 1])
        worst, n = 0.0, 0
        for t in ref.tensors:
            a = np.asarray(t.data).astype(np.float32).reshape(tensors[t.name].shape)
            worst = max(worst, float(np.abs(a - tensors[t.name].astype(np.float32)).max())); n += 1
        print(f'check: {n} of {len(ref.tensors)} reference tensors matched by name and shape, largest difference {worst}')


def serve(argv):
    settings_env()
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    from unsloth import FastLanguageModel
    import torch

    ADAPTER = argv[0] if len(argv) > 0 else os.path.join(ROOT, 'out', 'lora')
    PORT = int(argv[1]) if len(argv) > 1 else int(os.environ.get('VOICE_PORT', '8191'))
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


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'train'
    if cmd == 'ppl': ppl()
    elif cmd == 'gguf': gguf(sys.argv[2:])
    elif cmd == 'serve': serve(sys.argv[2:])
    else: train()
