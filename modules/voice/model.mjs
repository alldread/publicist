/**
 * model.mjs: who writes the words. Two writers, one contract:
 *
 *   1. The trained writing model, when one is served. VOICE_MODEL_URL points at it (a brand can name another
 *      variable in voice.writing_model.url_env). Two kinds of server work:
 *        VOICE_MODEL_API=completion (default)  a llama.cpp style server: GET /health, POST /completion with the raw
 *                                              prompt. modules/voice/gpu/serve-hf.py answers the same two calls.
 *        VOICE_MODEL_API=chat                  an OpenAI style server (vLLM, Ollama, LM Studio): POST /v1/chat/completions.
 *   2. Claude, headless, with the brand's voice.md, when no model is served. Same fact lock and checker after it.
 *      The model is getKey('SOCIAL_MACHINE_MODEL', 'opus'), always passed explicitly.
 *
 *   const w = await writer(project);           // { kind: 'model' | 'claude', generate({text, mode, keep, attempt}) }
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { getKey, projectGet } from '../../lib/env.mjs';
import { chatPrompt, systemPrompt, userPrompt, template } from './lib.mjs';

const wc = (s) => String(s).split(/\s+/).filter(Boolean).length;

/** Every writing model setting a brand can make, with defaults. */
export function settings(project) {
  const wm = projectGet(project, 'voice.writing_model', {}) || {};
  const urlEnv = wm.url_env || 'VOICE_MODEL_URL';
  return {
    persona: wm.persona || projectGet(project, 'name', 'the speaker'),
    urlEnv,
    url: (getKey(urlEnv) || '').replace(/\/$/, ''),
    api: (getKey('VOICE_MODEL_API') || wm.api || 'completion').toLowerCase(),
    chatModel: getKey('VOICE_MODEL_NAME') || wm.served_name || 'voice',
    templateName: wm.template || 'chatml-nothink',
    baseModel: wm.base_model || 'unsloth/Qwen3-14B-unsloth-bnb-4bit',
    voiceFile: project ? project.path('voice_file', projectGet(project, 'voice.file', 'voice.md')) : null,
    claudeModel: getKey('SOCIAL_MACHINE_MODEL', 'opus'),
    temperatures: wm.temperatures || [0.7, 0.6, 0.5],
  };
}

export async function health(cfg) {
  if (!cfg.url) return false;
  const route = cfg.api === 'chat' ? '/v1/models' : '/health';
  try {
    const r = await fetch(cfg.url + route, { signal: AbortSignal.timeout(4000) });
    return r.status === 200;
  } catch { return false; }
}

/** One call to the served model. Returns the text, thinking tags removed. */
export async function generateRemote(cfg, { text, mode = 'draft', keep = [], attempt = 1 }) {
  const temperature = cfg.temperatures[Math.min(cfg.temperatures.length - 1, attempt - 1)];
  const nPredict = Math.min(2048, Math.round(wc(text) * 3.2) + 120);
  const user = userPrompt({ text, mode, keep });
  let body, route;
  if (cfg.api === 'chat') {
    route = '/v1/chat/completions';
    body = { model: cfg.chatModel, messages: [{ role: 'system', content: systemPrompt(cfg.persona) }, { role: 'user', content: user }], temperature, top_p: 0.9, max_tokens: nPredict };
  } else {
    route = '/completion';
    body = { prompt: chatPrompt(user, { persona: cfg.persona, templateName: cfg.templateName }), n_predict: nPredict, temperature, top_p: 0.9, min_p: 0.05, repeat_penalty: 1.05, stop: template(cfg.templateName).stop, cache_prompt: true };
  }
  const res = await fetch(cfg.url + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20 * 60000) });
  const raw = await res.text();
  if (res.status !== 200) throw new Error(`model server ${res.status}: ${raw.slice(0, 200)}`);
  const j = JSON.parse(raw);
  const out = cfg.api === 'chat' ? j.choices?.[0]?.message?.content : j.content;
  return String(out || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/** Run Claude headless and return its stdout. `--model` is always explicit. */
export function claudeText(prompt, { model = getKey('SOCIAL_MACHINE_MODEL', 'opus'), timeoutMs = 300000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn('claude', ['-p', '--model', model, '--output-format', 'text'], { cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { p.kill(); reject(new Error('Claude took too long')); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not start claude (${e.message}). Is Claude Code installed?`)); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out.trim()) : reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 200)}`)); });
    p.stdin.end(prompt);
  });
}

/** Claude as the writer, from the brand's voice.md (the fallback when no trained model is served). */
export function claudePrompt(cfg, voiceNotes, { text, mode = 'draft', keep = [] }) {
  return `You are rewriting one paragraph so it sounds exactly like ${cfg.persona} talking on camera.

HOW ${cfg.persona.toUpperCase()} TALKS (the brand's voice notes, with real sentences of theirs):
<<<
${voiceNotes || '(no voice notes were found; keep the wording plain and spoken)'}
>>>

Rules:
- ${mode === 'skeleton' ? 'The input is a list of notes. Say it the way they would, in one or two spoken paragraphs.' : 'The input is a script draft. Say the same thing the way they would.'}
- Keep every fact, number, amount, percentage and name exactly as given. Write numbers and money exactly as the input writes them.
- Never add a fact, a number, a name, a quote, a story detail or a promise that is not in the input.
- Use their real moves from the notes above (their openers, their turns of phrase, their rhythm). No generic expert voice, no hype.
- Similar length to the input. No headings, no lists, no quotation marks around the answer.${keep.length ? `\n- Keep these exact phrases: ${keep.map((k) => `"${k}"`).join(' | ')}` : ''}

INPUT:
${text}

Answer with the rewritten paragraph only.`;
}

export function readVoiceNotes(cfg) {
  try { return cfg.voiceFile && fs.existsSync(cfg.voiceFile) ? fs.readFileSync(cfg.voiceFile, 'utf8').replace(/^---[\s\S]*?\n---\n/, '').slice(0, 24000) : ''; } catch { return ''; }
}

/**
 * The writer for this brand: the served model when it answers, else Claude with voice.md.
 * `ask` replaces the Claude call (tests). `force`: 'model' | 'claude' to pick one.
 */
export async function writer(project, { force = null, ask = claudeText, log = () => {} } = {}) {
  const cfg = settings(project);
  const up = force === 'claude' ? false : await health(cfg);
  if (force === 'model' && !up) throw new Error(cfg.url ? `no writing model answering at ${cfg.url}` : `${cfg.urlEnv} is not set, so there is no trained writing model to use`);
  if (up) {
    log(`writer: the trained writing model at ${cfg.url}`);
    return { kind: 'model', cfg, generate: (a) => generateRemote(cfg, a) };
  }
  log(cfg.url
    ? `writer: nothing answers at ${cfg.url}, so Claude writes from ${path.basename(cfg.voiceFile || 'voice.md')} (the checker still runs)`
    : `writer: no trained writing model is served (${cfg.urlEnv} is not set), so Claude writes from ${path.basename(cfg.voiceFile || 'voice.md')} (the checker still runs)`);
  const notes = readVoiceNotes(cfg);
  return { kind: 'claude', cfg, generate: async (a) => String(await ask(claudePrompt(cfg, notes, a), { model: cfg.claudeModel })).trim().replace(/^["“]|["”]$/g, '') };
}
