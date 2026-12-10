// yt-graphics-core.mjs: the pure parts of yt-graphics.mjs (cue parsing, timing, the pacing check), kept apart so
// node --test yt-graphics.test.mjs can cover them without Remotion. The method: rules/youtube-visuals.md.
//
// A cue is its own line in the script's full read, right before the line it lands on:
//   [EDITOR: G07 · number · on "eighteen grand" · $18,000 | first consult, wired the same day]
//   [EDITOR: G08 · list beside · on "three ways" · Three ways to get paid | Cash ~"cash" | Equity ~"equity" | Both ~"both"]
// Fields are split on " · ". Tool (plus an optional placement word), an optional on "anchor" (the spoken words the
// graphic lands on), then the payload, split on " | ". A ~"word" on an item times that item to its word.

export const WPS = 155 / 60;                 // the speaker's read pace, words per second (scripts are sized at 155 to 175 wpm)
export const TOOLS = ['map', 'list', 'number', 'deal', 'math', 'keyline', 'proof', 'story', 'compare', 'lowerthird', 'terminal', 'pipeline', 'strip', 'wall'];
const PLACEMENTS = ['full', 'beside', 'lower'];
const FULL_TOOLS = new Set(['map', 'math', 'keyline', 'proof', 'story', 'compare', 'terminal', 'pipeline', 'strip', 'wall']);

const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9$%]/g, '');
export const words = (s) => String(s).split(/\s+/).map(norm).filter(Boolean);

/** The spoken words of the full read (hook through close), with each cue's position in them. */
export function readScript(md) {
  const lines = String(md).split('\n');
  let on = false;
  const spoken = [];       // normalized words
  const cues = [];
  const sections = [];     // { title, at (word index) }
  const scenes = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^##\s+HOOK/i.test(line)) { on = true; sections.push({ title: 'Hook', at: spoken.length }); continue; }
    if (/^##\s+(SKELETON|DESCRIPTION|Editor Notes)/i.test(line)) { on = false; continue; }
    if (!on) continue;
    let m;
    if ((m = line.match(/^\[EDITOR:\s*SCENE\s+(\d+)\b/i))) { scenes.push({ n: Number(m[1]), at: spoken.length }); continue; }
    if ((m = line.match(/^##\s+(?:SECTION\s+\d+:\s*)?(.*)/i))) { sections.push({ title: m[1].replace(/\(.*?\)/g, '').trim(), at: spoken.length }); continue; }
    if ((m = line.match(/^\[EDITOR:\s*(G\d+\s*·.*)\]\s*$/i))) { cues.push({ raw: m[1], at: spoken.length }); continue; }
    if (/^\[(EDITOR|SPEAKER|NOTE)/i.test(line) || /^>/.test(line) || /^#/.test(line) || !line) continue;
    spoken.push(...words(line.replace(/\*\*[^*]+:\*\*/g, '')));
  }
  return { spoken, cues, sections, scenes };
}

// Room visits keep their script order, including returns to an earlier scene.
export function planScenes(md) { return readScript(md).scenes; }

function findPhrase(spoken, phrase, from, span = 140) {
  const p = words(phrase);
  if (!p.length) return -1;
  for (let i = from; i < Math.min(spoken.length, from + span); i++) {
    if (p.every((w, k) => spoken[i + k] === w)) return i;
  }
  return -1;
}

/** Parse one cue's text into { id, tool, placement, anchor, title, parts[] } (throws on a bad cue). */
export function parseCue(raw) {
  const f = String(raw).split(/\s+·\s+/).map((s) => s.trim());
  const id = (f.shift() || '').toUpperCase();
  if (!/^G\d+$/.test(id)) throw new Error(`bad cue id in "${raw}"`);
  const [tool, place] = (f.shift() || '').toLowerCase().split(/\s+/);
  if (!TOOLS.includes(tool)) throw new Error(`${id}: unknown tool "${tool}"`);
  if (place && !PLACEMENTS.includes(place)) throw new Error(`${id}: unknown placement "${place}"`);
  let anchor = null;
  if (f[0] && /^on\s+"/i.test(f[0])) anchor = f.shift().replace(/^on\s+"|"$/gi, '');
  const payload = f.join(' · ');
  const parts = payload.split(/\s+\|\s+/).map((s) => s.trim()).filter((s) => s.length);
  return { id, tool, placement: place || null, anchor, parts };
}

const itemAnchor = (s) => { const m = s.match(/\s*~"([^"]+)"\s*$/); return m ? { text: s.slice(0, m.index).trim(), anchor: m[1] } : { text: s, anchor: null }; };

/** Turn a script into timed graphic props. Returns { cues, total, sections, errors }. */
export function planScript(md, opts = {}) {
  const wps = opts.wps || WPS;
  const { spoken, cues: rawCues, sections } = readScript(md);
  const errors = [];
  const out = [];
  let mapTiles = null;
  for (const rc of rawCues) {
    let c;
    try { c = parseCue(rc.raw); } catch (e) { errors.push(e.message); continue; }
    let w0 = rc.at;
    if (c.anchor) {
      let hit = findPhrase(spoken, c.anchor, rc.at);
      // The thumbnail wall can be written just after the punchline it lands on.
      const before = rc.at - words(c.anchor).length;
      if (c.tool === 'wall' && before >= 0 && findPhrase(spoken.slice(0, rc.at), c.anchor, before, 1) === before) hit = before;
      if (hit < 0) errors.push(`${c.id}: anchor "${c.anchor}" not found in the next lines`); else w0 = hit;
    }
    const t0 = w0 / wps;
    const timed = (list, step = 1.6) => list.map((s, i) => {
      const { text, anchor } = itemAnchor(s);
      let at = 0.4 + i * step;
      let w = null;
      if (anchor) {
        const hit = findPhrase(spoken, anchor, w0, 220);
        if (hit < 0) errors.push(`${c.id}: item anchor "${anchor}" not found`); else { at = Math.max(0.25, (hit - w0) / wps); w = hit; }
      }
      return w == null ? { text, at: +at.toFixed(2) } : { text, at: +at.toFixed(2), w };
    });
    const p = { id: c.id, kind: c.tool, t0: +t0.toFixed(2), anchor: c.anchor, w0 };
    switch (c.tool) {
      case 'wall': {
        const variant = c.parts[0] || 'burst', count = Number(c.parts[1] || 349);
        if (!['burst', 'mosaic', 'avalanche'].includes(variant)) errors.push(`${c.id}: wall variant must be burst, mosaic or avalanche`);
        if (!Number.isSafeInteger(count) || count < 1) errors.push(`${c.id}: wall count must be a positive integer`);
        Object.assign(p, { variant, count, duration: 2.5 });
        break;
      }
      case 'keyline': Object.assign(p, { text: c.parts.join(' '), duration: 2.6 }); break;
      case 'number': Object.assign(p, { value: c.parts[0], label: c.parts[1] || '', duration: 3.6 }); break;
      case 'story': Object.assign(p, { src: c.parts[0], label: c.parts[1] || '', duration: 3.0 }); break;
      case 'proof': {
        const circ = c.parts.find((x) => /^circle=/.test(x));
        const nums = circ ? circ.slice(7).split(',').map(Number) : null;
        // circle=none: nothing on the page to mark (a node graph); without a circle the screenshot's own word boxes are used
        Object.assign(p, { src: c.parts[0], label: c.parts.filter((x, i) => i > 0 && !/^circle=/.test(x))[0] || '', circle: circ === 'circle=none' ? 'none' : nums && nums.length === 4 ? nums : null, circleAt: 0.9, duration: 5.0 });
        break;
      }
      case 'compare': Object.assign(p, { left: { title: c.parts[0], line: c.parts[2] || '' }, right: { title: c.parts[1], line: c.parts[3] || '' }, rightAt: 1.4, duration: 4.5 }); break;
      case 'lowerthird': Object.assign(p, { name: c.parts[0], line: c.parts[1] || '', duration: 4.5 }); break;
      case 'map': {
        const n = Number(c.parts[0]);
        if (c.parts.length > 1) mapTiles = c.parts.slice(1);
        if (!mapTiles) errors.push(`${c.id}: the first map cue must list its tiles`);
        Object.assign(p, { active: n || 1, tiles: mapTiles || [], duration: out.some((x) => x.kind === 'map') ? 2.6 : 3.2 });
        break;
      }
      case 'list': {
        const [title, ...items] = c.parts;
        p.title = title; p.items = timed(items, 1.6);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 1.8).toFixed(2);
        break;
      }
      case 'math': {
        const items = c.parts.filter((x) => !/^title=/.test(x));
        const title = c.parts.find((x) => /^title=/.test(x));
        if (title) p.title = title.slice(6);
        p.items = timed(items, 1.8);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 2.2).toFixed(2);
        break;
      }
      // build video cues (for videos about making something): a terminal that types, a lit pipeline, a picture strip
      case 'terminal': {
        p.lines = c.parts;
        const typing = c.parts.reduce((a, l) => a + (l.startsWith('$ ') ? (l.length - 2) / 38 + 0.35 : 0.3), 0.45);
        p.duration = +Math.max(4, typing + 1.8).toFixed(2);
        break;
      }
      case 'pipeline': {
        p.items = timed(c.parts, 1.0);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 2.0).toFixed(2);
        break;
      }
      case 'strip': {
        p.items = timed(c.parts, 1.2).map((x) => { const [label, ...rest] = x.text.split('='); return { label: label.trim(), src: rest.join('=').trim(), at: x.at, ...(x.w != null ? { w: x.w } : {}) }; });
        if (p.items.some((x) => !x.src)) errors.push(`${c.id}: strip items are Label=path`);
        p.duration = +(Math.max(...p.items.map((x) => x.at), 0) + 2.4).toFixed(2);
        break;
      }
      case 'deal': {
        const [title, ...rows] = c.parts;
        p.title = title;
        const tr = timed(rows, 1.3);
        p.rows = tr.map((r) => { const [k, ...v] = r.text.split('='); return { k: k.trim(), v: v.join('=').trim(), at: r.at, ...(r.w != null ? { w: r.w } : {}) }; });
        if (p.rows.some((r) => !r.v)) errors.push(`${c.id}: deal rows are Label=Value`);
        p.duration = +(Math.max(...p.rows.map((x) => x.at), 0) + 2.0).toFixed(2);
        break;
      }
    }
    // placement: explicit wins; numbers and short lists sit beside the speaker; the rest go full screen
    let placement = c.placement;
    if (!placement) {
      if (c.tool === 'lowerthird') placement = 'lower';
      else if (c.tool === 'number') placement = 'beside';
      else if (c.tool === 'list') placement = (p.items.length <= 4 && p.items.every((x) => x.text.split(/\s+/).length <= 4)) ? 'beside' : 'full';
      else placement = 'full';
    }
    if (FULL_TOOLS.has(c.tool) && placement !== 'full') errors.push(`${c.id}: ${c.tool} is a full screen tool`);
    p.placement = placement;
    p.t1 = +(p.t0 + p.duration).toFixed(2);
    out.push(p);
  }
  // ids unique and in order
  const ids = out.map((c) => c.id);
  if (new Set(ids).size !== ids.length) errors.push('cue ids repeat');
  return { cues: out, words: spoken, total: +(spoken.length / wps).toFixed(1), spokenWords: spoken.length, sections: sections.map((s) => ({ title: s.title, t: +(s.at / wps).toFixed(1) })), errors };
}

const NUMBER_RE = /(\$\s?\d|\d+(\.\d+)?\s?(%|x\b|k\b|m\b)|\b\d{2,}\b|\b(million|thousand|billion|percent)\b)/i;

/** The pacing check against the method's targets (rules/youtube-visuals.md). Returns { stats, problems[] }. */
export function checkPlan(plan, md) {
  const problems = [...plan.errors];
  const { cues, total, sections } = plan;
  const full = cues.filter((c) => c.placement === 'full');
  const fullTime = full.reduce((a, c) => a + c.duration, 0);
  const face = total ? 1 - fullTime / total : 1;
  const first = cues.filter((c) => c.t0 < 60).length;
  const bodyMin = Math.max(0.1, (total - 60) / 60);
  const bodyRate = cues.filter((c) => c.t0 >= 60).length / bodyMin;
  const maps = cues.filter((c) => c.kind === 'map');
  // spoken sentences carrying a number, and how many have a number style graphic within 6 s
  const sentences = [];
  {
    const { spoken } = readScript(md);
    const text = [];
    let on = false;
    for (const raw of String(md).split('\n')) {
      const line = raw.trim();
      if (/^##\s+HOOK/i.test(line)) { on = true; continue; }
      if (/^##\s+(SKELETON|DESCRIPTION|Editor Notes)/i.test(line)) on = false;
      if (!on || !line || /^(#|>|\[)/.test(line)) continue;
      text.push(line);
    }
    let w = 0;
    for (const s of text.join(' ').split(/(?<=[.?!])\s+/)) {
      const n = words(s).length;
      if (NUMBER_RE.test(s)) sentences.push({ t: w / WPS, s });
      w += n;
    }
    void spoken;
  }
  const numberCues = cues.filter((c) => ['number', 'deal', 'math', 'proof'].includes(c.kind));
  const covered = sentences.filter((x) => numberCues.some((c) => Math.abs(c.t0 - x.t) <= 6 || (x.t >= c.t0 && x.t <= c.t1 + 1))).length;
  const numCover = sentences.length ? covered / sentences.length : 1;
  // back to back full screen inserts
  let backToBack = 0;
  const fs = [...full].sort((a, b) => a.t0 - b.t0);
  for (let i = 1; i < fs.length; i++) if (fs[i].t0 - fs[i - 1].t1 < 4) { backToBack++; problems.push(`${fs[i - 1].id} and ${fs[i].id} are full screen with under 4 s of the speaker between`); }
  // overlapping cues
  const all = [...cues].sort((a, b) => a.t0 - b.t0);
  for (let i = 1; i < all.length; i++) if (all[i].t0 < all[i - 1].t1 - 0.05 && (all[i].placement === all[i - 1].placement || all[i].placement === 'full' || all[i - 1].placement === 'full')) problems.push(`${all[i - 1].id} overlaps ${all[i].id}`);
  if (first < 7) problems.push(`first minute has ${first} visuals, target 8 to 12`);
  if (first > 14) problems.push(`first minute has ${first} visuals, more than 14 is clutter`);
  if (bodyRate < 4) problems.push(`body has ${bodyRate.toFixed(1)} visuals a minute, target 4 to 7`);
  if (bodyRate > 9) problems.push(`body has ${bodyRate.toFixed(1)} visuals a minute, more than the 6 to 7 target`);
  // padding: a "list" that is not a list, beside graphics stacked on each other or on the name card
  for (const c of cues) {
    if (c.kind === 'list' && (c.items || []).length < 3) problems.push(`${c.id} is a list of ${(c.items || []).length}; a list needs 3 or more spoken items (use a number, keyline or nothing)`);
    if (c.kind === 'number' && /^(19|20)\d\d$/.test(String(c.value).trim())) problems.push(`${c.id} pops a year (${c.value}); numbers are for money, multiples and results`);
  }
  const side = cues.filter((c) => c.placement !== 'full').sort((a, b) => a.t0 - b.t0);
  for (let i = 1; i < side.length; i++) if (side[i].t0 < side[i - 1].t1 + 0.5) problems.push(`${side[i - 1].id} and ${side[i].id} stack on screen; give the speaker a beat between beside graphics`);
  if (face < 0.55) problems.push(`the speaker on screen ${(face * 100).toFixed(0)}%, target 55 to 85%`);
  if (face > 0.88) problems.push(`the speaker on screen ${(face * 100).toFixed(0)}%, the graphics are too thin (target 55 to 85%)`);
  if (!maps.length || maps[0].t0 > 25) problems.push(`no map by 0:20 (first map at ${maps[0] ? maps[0].t0.toFixed(0) + ' s' : 'never'})`);
  const secs = sections.filter((s) => s.title !== 'Hook' && !/^close/i.test(s.title));
  const unmapped = secs.filter((s) => !maps.some((m) => Math.abs(m.t0 - s.t) <= 12));
  if (unmapped.length) problems.push(`sections without the map: ${unmapped.map((s) => s.title).join(', ')}`);
  if (numCover < 0.6) problems.push(`numbers on screen ${(numCover * 100).toFixed(0)}%, target 60% or more`);
  return {
    stats: { minutes: +(total / 60).toFixed(1), cues: cues.length, firstMinute: first, bodyPerMin: +bodyRate.toFixed(1), facePct: +(face * 100).toFixed(0), numberSentences: sentences.length, numbersCoveredPct: +(numCover * 100).toFixed(0), maps: maps.length, backToBack },
    problems,
  };
}

/** The cue sheet the editor works from. */
export function cueSheet(plan, title) {
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const rows = plan.cues.map((c) => {
    const what = c.text || (c.kind === 'wall' && `${c.variant}, ${c.count} thumbnails`) || (c.value && `${c.value} ${c.label || ''}`) || (c.items && `${c.title ? c.title + ': ' : ''}${c.items.map((x) => x.text).join(' / ')}`) || (c.rows && `${c.title}: ${c.rows.map((r) => `${r.k} ${r.v}`).join(', ')}`) || (c.left && `${c.left.title} vs ${c.right.title}`) || c.label || c.name || (c.tiles ? `map, section ${c.active}` : '') || '';
    const file = `${c.id}-${c.kind}.${c.placement === 'full' ? 'mp4' : 'mov'}`;
    return `| ${c.id} | ~${mmss(c.t0)} | ${c.anchor ? `"${c.anchor}"` : 'line start'} | ${c.kind} | ${c.placement} | ${c.duration.toFixed(1)} s | \`${file}\` | ${String(what).replace(/\*/g, '').replace(/\|/g, '/').trim()} |`;
  });
  return [`# ${title}: graphics cue sheet`, '',
    'Each graphic lands on the quoted words. Times are estimates at a 155 word a minute read; slide each one to the words in the take.',
    'Full screen files (.mp4) cut in over the speaker. Beside and lower third graphics go on a track above the speaker, who is framed left. Every graphic holds its last frame, so freeze it to make it longer.', '',
    '| Cue | About | Lands on | Tool | Where | Length | File | What it shows |', '|---|---|---|---|---|---|---|---|', ...rows, ''].join('\n');
}
