import { createHash } from 'node:crypto';

export const FORMATS = { portrait: [1080, 1350], square: [1080, 1080], carousel: [1080, 1350], reel: [1080, 1920] };
export const KIND_OF = { portrait: 'static', square: 'static', carousel: 'carousel', reel: 'reel' };
export const GATE_KIND = { static: 'ig-image', carousel: 'ig-carousel', reel: 'reel' };

export const normalizeWords = (s) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function unitKeys(piece) {
  const n = Array.isArray(piece.units) ? piece.units.length : 0;
  if (piece.format === 'reel') return Array.from({ length: n }, (_, i) => `s${i + 1}`);
  if (piece.format === 'carousel') return Array.from({ length: n }, (_, i) => `slide${i + 1}`);
  return n ? ['main'] : [];
}

export function parseLines(text) {
  const out = [];
  String(text ?? '').split(/\s*\|\|\s*/).forEach((part, half) => {
    for (let raw of part.split(/\s+\/\s+|\s*\n\s*/)) {
      raw = raw.trim(); if (!raw) continue;
      let kind = 'head';
      if (raw.startsWith('# ')) { kind = 'big'; raw = raw.slice(2); }
      else if (raw.startsWith('~ ')) { kind = 'second'; raw = raw.slice(2); }
      else if (raw.startsWith('- ')) { kind = 'item'; raw = raw.slice(2); }
      out.push({ kind, text: raw.trim(), half });
    }
  });
  return out;
}

export function unitWords(unit) {
  const parts = [];
  if (unit.kicker) parts.push(unit.kicker);
  for (const l of parseLines(unit.text)) parts.push(l.text);
  if (unit.band) parts.push(unit.band.label || '', unit.band.figure || '');
  if (unit.graphic) parts.push(...graphicWords(unit.graphic));
  return normalizeWords(parts.join(' '));
}
export function graphicWords(g) {
  if (!g) return [];
  switch (g.kind) {
    case 'count': return [g.label || '', String(g.to ?? '')];
    case 'bar': return [g.label || '', g.goalLabel || ''];
    case 'rows': return (g.rows || []).flatMap((r) => [r.label || '', String(r.value ?? '')]);
    case 'versus': return [g.left || '', g.right || '', g.middle || ''];
    case 'stack': return [...(g.items || []), g.stamp ? String(g.stamp) : ''].map(String);
    case 'chart': return [g.label || ''];
    default: return [];
  }
}

export function graphicDescribe(g) {
  if (!g) return [];
  const lab = g.label ? `${g.label}: ` : '';
  switch (g.kind) {
    case 'count': return [`${lab}a number counting from ${g.from ?? 0} to ${g.to}`];
    case 'bar': return [`${lab}a bar filling to ${g.to} of ${g.goal ?? 100}`];
    case 'rows': return (g.rows || []).map((r) => `${r.label}  ${r.value}${r.hit ? '  (highlighted)' : ''}`);
    case 'versus': return [`two panels: “${g.left}” and “${g.right}”, with “${g.pick === 'left' ? g.left : g.right}” picked${g.middle ? `; under them, crossed out: ${g.middle}` : ''}`];
    case 'stack': return [`cards: ${(g.items || []).join(' / ')}${g.stamp ? `, each stamped “${g.stamp}”` : ''}`];
    case 'chart': return [`${lab}a line chart through ${(g.points || []).join(', ')}`];
    case 'pic': return [`a picture${g.alt ? `: ${g.alt}` : ''}`];
    default: return graphicWords(g);
  }
}

const tok = (w) => w.toLowerCase().replace(/[’']/g, "'").replace(/^[^a-z0-9$%']+|[^a-z0-9$%']+$/g, '');
export function payoffInside(payoff, text) {
  const hay = parseLines(text).map((l) => l.text).join(' ').split(/\s+/).map(tok).filter(Boolean);
  const need = String(payoff ?? '').split(/\s+/).map(tok).filter(Boolean);
  if (!need.length) return false;
  outer: for (let i = 0; i + need.length <= hay.length; i++) { for (let k = 0; k < need.length; k++) if (hay[i + k] !== need[k]) continue outer; return true; }
  return false;
}

export function linesWithPayoff(text, payoff) {
  const lines = parseLines(text);
  const words = []; lines.forEach((l, li) => l.text.split(/\s+/).forEach((w, wi) => words.push({ li, wi, w, t: tok(w) })));
  const need = String(payoff ?? '').split(/\s+/).map(tok).filter(Boolean);
  const mark = new Set();
  if (need.length) {
    outer: for (let i = 0; i + need.length <= words.length; i++) {
      for (let k = 0; k < need.length; k++) if (words[i + k].t !== need[k]) continue outer;
      for (let k = 0; k < need.length; k++) mark.add(i + k);
      break;
    }
  }
  let n = 0;
  return lines.map((l, li) => {
    const ws = l.text.split(/\s+/); let html = '', open = false, pay = false;
    ws.forEach((w, wi) => {
      const on = mark.has(n++);
      if (on && !open) { html += `${wi ? ' ' : ''}<span class="pay">`; open = true; pay = true; }
      else if (!on && open) { html += '</span> '; open = false; }
      else if (wi) html += ' ';
      html += esc(w).replace(/(\$|\d)\s/g, '$1&nbsp;');
    });
    if (open) html += '</span>';
    return { kind: l.kind, half: l.half, text: l.text, html, pay };
  });
}

export function wordsHash(pieces) {
  const all = [];
  for (const p of pieces) for (const u of p.units || []) all.push(unitWords(u));
  return createHash('sha256').update(all.join('\n'), 'utf8').digest('hex');
}

const UNIT = { reel: 'Scene', carousel: 'Slide' };
export function coldReadPrompt(pieces, date = new Date().toISOString().slice(0, 10)) {
  const out = [`# Cold read, ${date}`, '',
    'Below are the words printed on some social media images and silent videos, and nothing else. Read each piece as a',
    'stranger scrolling past on a phone, with no caption and no context. A line marked ◆ is a number panel or a moving graphic, described.', '',
    'For EACH piece answer, as JSON: { "id": "...", "insight": "the point in one sentence", "aha": "the exact words that carry it",',
    '"confusing": ["any line that does not make sense on its own"] }. Answer with a JSON list and nothing else.', ''];
  for (const p of pieces) {
    const kind = p.format === 'reel' ? 'silent video' : p.format === 'carousel' ? 'carousel' : 'single image';
    const n = (p.units || []).length;
    out.push(`## ${p.id} (${kind}${n > 1 ? `, ${n} ${p.format === 'reel' ? 'scenes shown one after another' : 'slides'}` : ''})`);
    (p.units || []).forEach((u, i) => {
      if (n > 1) out.push(`### ${UNIT[p.format] || 'Part'} ${i + 1}`);
      if (u.kicker) out.push(u.kicker);
      for (const l of parseLines(u.text)) out.push(l.text);
      if (u.band) out.push(`◆ ${u.band.label || ''} ${u.band.figure || ''}`.trim());
      for (const w of graphicDescribe(u.graphic).filter(Boolean)) out.push(`◆ ${w}`);
      out.push('');
    });
  }
  return out.join('\n');
}

export function judgeColdRead(pieces, answers, date = new Date().toISOString().slice(0, 10)) {
  const STOP = new Set('a an the to of and or in on at for is are was it you your my i we our with that this be by as'.split(' '));
  const content = (s) => String(s || '').split(/\s+/).map(tok).filter((w) => w && !STOP.has(w));
  const out = [];
  for (const p of pieces) {
    const a = (answers || []).find((x) => x && x.id === p.id);
    if (!a) { out.push({ id: p.id, pass: false, flags: ['the reader gave no answer for this piece'] }); continue; }
    const flags = [];
    const pays = (p.units || []).map((u) => u.payoff).filter(Boolean);
    const got = new Set(content(a.aha));
    const hit = pays.some((pay) => { const need = content(pay); return need.length && need.filter((w) => got.has(w)).length >= Math.ceil(need.length / 2); });
    if (!hit) flags.push(`the reader put the aha on “${a.aha || '(nothing)'}”, not on the payoff`);
    for (const c of a.confusing || []) if (String(c).trim()) flags.push(`confusing: ${c}`);
    out.push({ id: p.id, pass: !flags.length, readerInsight: a.insight || '', readerAha: a.aha || '', flags });
  }
  return { hash: wordsHash(pieces), date, pieces: out };
}
