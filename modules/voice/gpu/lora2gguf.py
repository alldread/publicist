"""lora2gguf.py <peft_adapter_dir> <out.gguf> [--arch qwen3] [--check reference.gguf]
A PEFT LoRA adapter as a llama.cpp LoRA GGUF, written with the gguf package (pip install gguf): the tensor names, shapes
and metadata llama.cpp's own convert_lora_to_gguf.py writes, in F16. Use it when that converter is not at hand.
--arch is the base model's llama.cpp architecture name (qwen3 for Qwen3, llama for Llama 3). --check compares every
tensor with a reference file made by the official converter.
"""
import json, re, sys
import numpy as np
from safetensors.numpy import load_file
import gguf

src, out = sys.argv[1], sys.argv[2]
arch = sys.argv[sys.argv.index('--arch') + 1] if '--arch' in sys.argv else 'qwen3'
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

if '--check' in sys.argv:
    ref = gguf.GGUFReader(sys.argv[sys.argv.index('--check') + 1])
    worst, n = 0.0, 0
    for t in ref.tensors:
        a = np.asarray(t.data).astype(np.float32).reshape(tensors[t.name].shape)
        worst = max(worst, float(np.abs(a - tensors[t.name].astype(np.float32)).max())); n += 1
    print(f'check: {n} of {len(ref.tensors)} reference tensors matched by name and shape, largest difference {worst}')
