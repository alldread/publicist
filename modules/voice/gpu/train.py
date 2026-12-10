"""train.py: QLoRA fine tune of a base model into the person's writing model (Unsloth, one 24 GB card). Runs on the GPU box.

Folder layout (VOICE_ROOT, default: the folder this file sits in):
  data/train.jsonl, data/eval.jsonl   each line {"text": the whole conversation in the serving template}
  out/lora                            the trained adapter (written here)
  out/train-log.json                  every logged step, runtime, peak memory
Settings (environment): VOICE_BASE_MODEL (default unsloth/Qwen3-14B-unsloth-bnb-4bit), VOICE_EPOCHS (2), VOICE_RANK (32),
VOICE_LR (1e-4), VOICE_MAXLEN (2048), VOICE_TEMPLATE (chatml-nothink for Qwen3, chatml for other ChatML models).
The loss is on the answer only (train_on_responses_only): the model learns to write like them, not to write prompts.
A stopped run picks up from its last checkpoint.
"""
import json, os, time
ROOT = os.environ.get('VOICE_ROOT') or os.path.dirname(os.path.abspath(__file__))
_sf = os.path.join(ROOT, 'settings.env')  # written by train.mjs push: base model, epochs, ports (no keys)
if os.path.exists(_sf):
    for _l in open(_sf, encoding='utf8'):
        if '=' in _l and not _l.startswith('#'):
            _k, _v = _l.strip().split('=', 1); os.environ.setdefault(_k, _v)
os.environ.setdefault('HF_HOME', os.path.join(ROOT, 'cache', 'huggingface'))
os.environ.setdefault('TRITON_CACHE_DIR', os.path.join(ROOT, 'cache', 'triton'))
os.environ.setdefault('TORCHINDUCTOR_CACHE_DIR', os.path.join(ROOT, 'cache', 'torchinductor'))
import unsloth  # noqa: F401  (must come before transformers)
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
# where the prompt and the answer start in each template (must match lib.mjs TEMPLATES)
TEMPLATES = {'chatml-nothink': ('<|im_start|>user\n', '<|im_start|>assistant\n<think>\n\n</think>\n\n'),
             'chatml': ('<|im_start|>user\n', '<|im_start|>assistant\n')}
INSTR, RESP = TEMPLATES[os.environ.get('VOICE_TEMPLATE', 'chatml-nothink')]
D = lambda *p: os.path.join(ROOT, *p)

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
