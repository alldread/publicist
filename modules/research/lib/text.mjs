import { projectGet } from '../../../lib/env.mjs';

export const DASH_RE = /[—–‒―]/;
export const HYPHEN_RE = /[-‐‑−]/;
export const SPACED_HYPHEN_RE = /\s[-‐‑−]\s/;

export function houseRules(project) {
  const list = (v) => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  return {
    noDashes: projectGet(project, 'voice.no_dashes', true) !== false,
    noHyphensInCards: projectGet(project, 'voice.no_hyphens', false) === true,
    neverWords: list(projectGet(project, 'voice.never_words', [])),
    bannedPhrases: list(projectGet(project, 'voice.banned_phrases', [])),
    topicPhrases: list(projectGet(project, 'research.topic_phrases', [])),
  };
}

export const DEFAULT_RULES = Object.freeze({ noDashes: true, noHyphensInCards: false, neverWords: [], bannedPhrases: [], topicPhrases: [] });

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function houseProblems(pairs, rules = DEFAULT_RULES, { spoken = () => true } = {}) {
  const out = [];
  for (const [p, v] of pairs) {
    if (typeof v !== 'string' || !v) continue;
    if (rules.noDashes && DASH_RE.test(v)) out.push(`${p}: has a dash. Rewrite the sentence, a comma or a full stop does the job.`);
    else if (rules.noDashes && SPACED_HYPHEN_RE.test(v)) out.push(`${p}: has a hyphen used as a dash. Use a comma or a full stop.`);
    else if (rules.noHyphensInCards && HYPHEN_RE.test(v)) out.push(`${p}: has a hyphen ("${(v.match(/\S*[-‐‑−]\S*/) || [''])[0]}"). The brand allows none in card text.`);
    if (/\n/.test(v)) out.push(`${p}: has a line break. One paragraph per field.`);
    for (const b of rules.bannedPhrases || []) {
      if (new RegExp(`\\b${esc(b)}\\b`, 'i').test(v)) out.push(`${p}: uses the banned phrase "${b}".`);
    }
    if (spoken(p)) {
      for (const w of rules.neverWords || []) {
        if (new RegExp(`\\b${esc(w)}\\b`, 'i').test(v)) out.push(`${p}: says "${w}". This person never says it (voice.never_words).`);
      }
    }
  }
  return out;
}

export function cleanExternal(s, rules = DEFAULT_RULES) {
  let v = String(s ?? '');
  if (rules.noDashes) {
    v = v.replace(/\s*[—–‒―]\s*/g, ', ').replace(/\s+[-‐‑−]\s+/g, ', ').replace(/(\d)\s*[-‐‑−]\s*(\d)/g, '$1 to $2');
  }
  if (rules.noHyphensInCards) v = v.replace(/(\w)[-‐‑−](\w)/g, '$1 $2').replace(/[-‐‑−]/g, ' ');
  return v.replace(/\s+,/g, ',').replace(/,\s*,/g, ',').replace(/\s{2,}/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '');
}

export const STOP = new Set(`a an and are as at be been being but by can could did do does doing for from had has have having he her hers him his how i if in into is it its itself just me more most my no nor not of off on once only or other our ours out over own same she so some such than that the their theirs them then there these they this those through to too under until up us very was we were what when where which while who whom why will with would you your yours about above after again against all am any because before below between both down during each few further here should now vs versus really actually still ever even much many get gets got going go make makes made need needs want wants say says said thing things way ways lot kind sort`.split(/\s+/));
export const DOMAIN_STOP = new Set(`business businesses company companies owner owners founder founders operator operators entrepreneur entrepreneurs right wrong better best worth good bad today year years people money big new old time real`.split(/\s+/));
export const BASE_PHRASES = ['artificial intelligence', 'real estate', 'cash flow', 'interest rates', 'interest rate', 'small business', 'personal brand', 'capital gains', 'venture capital', 'net worth', 'side hustle', 'price increase', 'remote work', 'return to office', 'four day week', 'customer service', 'social media', 'white collar', 'blue collar', 'middle management', 'tax code'];

export function stem(w) {
  let s = w;
  if (s.length > 5 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`;
  else if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith('es')) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  if (s.length > 3 && /(.)\1$/.test(s) && !/(ll|ss|ee|oo|ff)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

export function topicWords(text, extraPhrases = []) {
  let s = ` ${(text || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ')} `;
  s = s.replace(/ a i /g, ' ai ');
  s = s.replace(/ (10|[1-9]) /g, (_, n) => ` ${['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][Number(n)]} `);
  for (const p of [...BASE_PHRASES, ...extraPhrases.map((x) => x.toLowerCase())]) s = s.split(` ${p} `).join(` ${p.replace(/ /g, '_')} `);
  const out = new Set();
  for (const w of s.trim().split(' ')) {
    if (!w || w.length < 2 || STOP.has(w) || DOMAIN_STOP.has(w) || /^\d+$/.test(w)) continue;
    out.add(w.includes('_') ? w : stem(w));
  }
  return out;
}

export function sameTopic(a, b, extraPhrases = []) {
  const A = new Set(a instanceof Set ? a : topicWords(a, extraPhrases));
  const B = new Set(b instanceof Set ? b : topicWords(b, extraPhrases));
  if (!A.size || !B.size) return false;
  const fold = (X, Y) => {
    for (const w of X) {
      if (!w.includes('_') || Y.has(w)) continue;
      const parts = w.split('_').map((part) => (Y.has(part) ? part : stem(part)));
      if (parts.every((part) => Y.has(part))) { for (const part of parts) Y.delete(part); Y.add(w); }
    }
  };
  fold(A, B); fold(B, A);
  let shared = 0; for (const w of A) if (B.has(w)) shared++;
  const small = Math.min(A.size, B.size);
  if (small === 1) return A.size === 1 && B.size === 1 && shared === 1;
  return shared >= 2 && shared / small >= 0.6;
}

export function kebab(topic) {
  const seen = new Set(); const out = [];
  for (const raw of (topic || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (!raw || raw.length < 2 || STOP.has(raw) || DOMAIN_STOP.has(raw) || seen.has(raw)) continue;
    seen.add(raw); out.push(raw);
    if (out.length === 6) break;
  }
  return out.join('-').slice(0, 60).replace(/-+$/, '');
}
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,59}$/;

export const ACRONYMS_OK = new Set(['AI', 'CEO', 'COO', 'CFO', 'CMO', 'CTO', 'EBITDA', 'IPO', 'VC', 'ROI', 'KPI', 'HR', 'US', 'USA', 'UK', 'LLC', 'SaaS', 'B2B', 'B2C', 'CPA', 'MBA', 'GDP', 'OK', 'TV', 'DIY', 'CRM', 'ERP', 'AOV', 'LTV', 'CAC', 'NDA', 'IT', 'PR', 'RTO', 'P&L', 'M&A', 'R&D', 'Q1', 'Q2', 'Q3', 'Q4']);
const STARTERS = new Set(`is are was were do does did should can could will would what why how when who which where has have had if may might must shall am isnt arent dont doesnt shouldnt cant wont`.split(/\s+/));

export function properNouns(line, okAcronyms = []) {
  const ok = new Set([...ACRONYMS_OK, ...okAcronyms]);
  const tokens = String(line || '').split(/\s+/).filter(Boolean);
  const out = [];
  tokens.forEach((raw, i) => {
    const w = raw.replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9&]+$/g, '');
    if (!w || !/^[A-Z]/.test(w)) return;
    const bare = w.replace(/[’']s$/, '');
    if (ok.has(bare) || bare === 'I' || /^I[’'](m|d|ll|ve)$/.test(w)) return;
    const first = i === 0 || /[.?!:]$/.test(tokens[i - 1]);
    if (first) {
      const low = bare.toLowerCase().replace(/[’']/g, '');
      if (STARTERS.has(low) || STOP.has(low) || DOMAIN_STOP.has(low)) return;
      const nextRaw = (tokens[i + 1] || '').replace(/^[^A-Za-z0-9&]+|[^A-Za-z0-9&]+$/g, '').replace(/[’']s$/, '');
      const nextIsName = /^[A-Z][a-z]/.test(nextRaw) && !ok.has(nextRaw);
      const looksLikeName = /[’']s$/.test(w) || /[a-z][A-Z]/.test(bare) || /\d/.test(bare) || /^[A-Z]{2,}$/.test(bare) || nextIsName;
      if (!looksLikeName) return;
    }
    out.push(bare);
  });
  return out;
}

export function jaccard(a, b) {
  const A = new Set(String(a || '').toLowerCase().match(/[a-z0-9']+/g) || []);
  const B = new Set(String(b || '').toLowerCase().match(/[a-z0-9']+/g) || []);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}

export function walkStrings(obj, skip = new Set(), base = '', out = []) {
  if (typeof obj === 'string') { out.push([base, obj]); return out; }
  if (Array.isArray(obj)) { obj.forEach((v, i) => walkStrings(v, skip, `${base}[${i}]`, out)); return out; }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) if (!skip.has(k)) walkStrings(v, skip, base ? `${base}.${k}` : k, out);
  }
  return out;
}
