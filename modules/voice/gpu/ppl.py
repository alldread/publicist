"""ppl.py: how surprised is the model by the person's REAL held out words? Lower perplexity = closer to how they talk.
Reads VOICE_ROOT/data/ppl-input.jsonl ({"pid", "prompt" (the template up to the answer), "target"}), scores the target
tokens with the trained adapter and with the adapter switched off (the same base model), writes out/ppl.json.
A good run: the tuned number is clearly lower than the base number.
"""
import json, math, os
ROOT = os.environ.get('VOICE_ROOT') or os.path.dirname(os.path.abspath(__file__))
_sf = os.path.join(ROOT, 'settings.env')  # written by train.mjs push: base model, epochs, ports (no keys)
if os.path.exists(_sf):
    for _l in open(_sf, encoding='utf8'):
        if '=' in _l and not _l.startswith('#'):
            _k, _v = _l.strip().split('=', 1); os.environ.setdefault(_k, _v)
os.environ.setdefault('HF_HOME', os.path.join(ROOT, 'cache', 'huggingface'))
import unsloth  # noqa: F401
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
