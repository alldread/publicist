// engine.js: plays a designed text reel inside its 1080x1920 canvas. Everything on screen is a pure function
// of time: render(t) draws the exact frame for t ms. A person watching the batch page in a browser sees it loop;
// the renderer (scripts/ig-render.mjs) seeks it frame by frame through window.REELS[id].seek(t), so what is
// approved on the page is exactly what ships.
//
// The method it encodes (modules/design/rules/reels.md):
//   - the hook is already typing at frame 0, so the first frame reads as a video (two words are already in);
//   - words land one at a time (karaoke), each lands in the accent (--hi) and settles to the text colour;
//   - a line holds 350 ms + 60 ms a word (at least 600 ms) after its last word; a graphic holds its own `t`
//     (default 1600 ms); a block marked `now` lands with the scene's first words;
//   - scenes that share a background share one layer that plays once (a video is slowed to fit, never looped,
//     and a zoom never restarts at a scene change); no blend modes on anything that fades.
// Motion: a word comes in over 260 ms, ease out (.32,.72,0,1), with a 560 ms accent flash; a graphic over 360 ms;
// a scene leaves over 260 ms, ease in. CSS keyframe animations inside a block are paused and seeked by the engine,
// so they render exactly too (never use `infinite` or a bouncy curve: the lint refuses both).
(() => {
  const bez = (x1, y1, x2, y2) => (x) => {
    if (x <= 0) return 0; if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 28; i++) { t = (lo + hi) / 2; const cx = 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3; if (cx < x) lo = t; else hi = t; }
    return 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
  };
  const OUT = bez(.32, .72, 0, 1), IN = bez(.55, 0, 1, .45), EASE = bez(.25, .1, .25, 1);
  const clamp = (v) => Math.max(0, Math.min(1, v));
  // any CSS colour (hex, rgb, oklab, color-mix results) to [r, g, b], through a 1 pixel canvas
  const px = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgb = (c) => { px.clearRect(0, 0, 1, 1); px.fillStyle = '#000'; px.fillStyle = (c || '').trim() || '#fff'; px.fillRect(0, 0, 1, 1); return [...px.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
  const colourOf = (el, prop) => { const probe = document.createElement('i'); probe.style.color = `var(${prop})`; probe.style.display = 'none'; el.appendChild(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; };
  const fmt = (v, dec) => v.toFixed(dec).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  // words become spans with no whitespace between them (the gap is margin), because Chromium collapses the
  // space before the last inline-block word of a line otherwise
  function wordify(root) {
    const out = [];
    const walk = (node) => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          for (const p of n.textContent.split(/\s+/)) { if (!p) continue; const w = document.createElement('span'); w.className = 'w'; w.textContent = p; frag.appendChild(w); out.push(w); }
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && n.tagName !== 'BR') walk(n);
      }
    };
    walk(root); return out;
  }

  function mount(canvas, R) {
    const WORD = R.wordMs || 190, WORD_HOOK = R.hookWordMs || 160, EXIT = 260, GAP = 80, END_HOLD = 1200, FADE = 400;
    const bgs = document.createElement('div'); bgs.className = 'bgwrap'; canvas.prepend(bgs);

    const scenes = R.scenes.map((sc) => {
      const el = document.createElement('div');
      el.className = 'scene ' + (sc.cls || '');
      el.innerHTML = sc.blocks.map((b) => `<div class="blk ${b.c || ''}">${b.h}</div>`).join('');
      el.style.visibility = 'hidden';
      canvas.appendChild(el);
      return { el, sc, src: sc.bg || R.bg || null, hold: sc.hold || 0 };
    });
    scenes.forEach((s) => {
      s.blocks = [...s.el.querySelectorAll('.blk')].map((b, j) => {
        const spec = s.sc.blocks[j];
        const graphic = !!b.querySelector('.g');
        const words = graphic ? [] : wordify(b);
        b.querySelectorAll('[data-count]').forEach((n) => {
          const ws = [...n.querySelectorAll('.w')]; if (!ws.length) return;
          n.textContent = n.dataset.count; n.classList.add('w');
          words.splice(words.indexOf(ws[0]), ws.length, n);
        });
        return { el: b, spec, graphic, now: !!spec.now, words, counters: [...b.querySelectorAll('[data-count]')] };
      });
    });
    // fit after the words are split: word spans wrap a little wider than plain text.
    // Hidden scenes are still laid out, so they can be measured.
    if (window.SM_FIT) window.SM_FIT(canvas);

    // the timeline
    let cur = 0;
    scenes.forEach((s, si) => {
      s.start = cur;
      const order = [...s.blocks.filter((b) => b.now), ...s.blocks.filter((b) => !b.now)];
      const hookIdx = si === 0 ? order.findIndex((x) => !x.graphic && !x.now) : -1;
      order.forEach((b, k) => {
        b.t0 = cur;
        const first = k === hookIdx;
        b.per = first ? WORD_HOOK : WORD;
        b.lead = first ? 2 : 0;
        const extra = b.spec.t || 0, n = b.words.length;
        const dur = b.now ? 0 : b.graphic ? (extra || 1600) : n * b.per + Math.max(600, 350 + 60 * n) + extra;
        b.words.forEach((w, i) => { w._t = b.t0 + (i - b.lead) * b.per; });
        cur += Math.max(0, dur - b.lead * b.per);
      });
      cur += s.hold + (si === scenes.length - 1 ? END_HOLD : 0);
      s.exit = cur; cur += EXIT; s.end = cur; cur += GAP;
    });
    const LENGTH = scenes[scenes.length - 1].exit;
    const CYCLE = cur + FADE;

    // background layers: scenes in a row that share a picture share one layer, which plays once
    const runs = [];
    scenes.forEach((s, i) => {
      const last = runs[runs.length - 1];
      if (s.src && last && last.src === s.src && last.endIdx === i - 1) { last.end = s.end; last.endIdx = i; }
      else if (s.src) runs.push({ src: s.src, start: s.start, end: s.end, endIdx: i });
    });
    runs.forEach((r, i) => {
      r.ms = r.end - r.start + (i === runs.length - 1 ? GAP + FADE : 0);
      const l = document.createElement('div'); l.className = 'bgl'; l.style.opacity = 0;
      l.innerHTML = (/\.(mp4|webm|mov)(\?|$)/i.test(r.src) ? `<video class="bg" src="${r.src}" muted playsinline preload="auto"></video>` : `<img class="bg" alt="" src="${r.src}">`) + (R.shade ? '<div class="shade"></div>' : '');
      bgs.appendChild(l); r.layer = l; r.video = l.querySelector('video'); r.img = l.querySelector('img.bg'); r.rate = 1;
      if (r.video) {
        const set = () => { r.rate = Math.max(0.5, Math.min(1, r.video.duration / (r.ms / 1000))); };
        r.video.readyState >= 1 ? set() : r.video.addEventListener('loadedmetadata', set, { once: true });
      }
    });
    runs.forEach((r, i) => (r.next = runs[i + 1] || null));

    const HI = rgb(colourOf(canvas, '--hi'));
    scenes.forEach((s) => s.blocks.forEach((b) => b.words.forEach((w) => {
      w._flash = w.tagName !== 'IMG' && !w.closest('em, strong, b, .pay') && !w.dataset.count;
      if (w._flash) w._base = rgb(getComputedStyle(w).color);
    })));

    const countAt = (n, local) => {
      const raw = n.dataset.count, pre = raw.match(/^[^0-9]*/)[0], suf = raw.match(/[^0-9.,]*$/)[0];
      const to = parseFloat(raw.replace(/[^0-9.]/g, '')), from = parseFloat((n.dataset.from || '0').replace(/[^0-9.]/g, ''));
      const dec = (raw.split('.')[1] || '').replace(/[^0-9]/g, '').length;
      const k = clamp(local / (+n.dataset.dur || 1300)), e = 1 - Math.pow(1 - k, 3);
      const txt = pre + fmt(from + (to - from) * e, dec) + suf; if (n.textContent !== txt) n.textContent = txt;
    };
    const syncCss = (el, local) => { for (const a of el.getAnimations({ subtree: true })) { a.pause(); a.currentTime = Math.max(0, local); } };

    function render(t, live = false) {
      for (const s of scenes) {
        const on = t >= s.start && t < s.end;
        s.el.style.visibility = on ? 'visible' : 'hidden';
        if (!on) { s.blocks.forEach((b) => b.el.classList.remove('in')); continue; }
        const xk = IN(clamp((t - s.exit) / EXIT)), xo = 1 - xk, xy = -12 * xk;
        for (const b of s.blocks) {
          const local = t - b.t0, started = local >= 0 || b.lead > 0;
          b.el.classList.toggle('in', started);
          if (!started) { b.el.style.opacity = 0; continue; }
          if (b.graphic) {
            const p = OUT(clamp(local / 360));
            b.el.style.opacity = p * xo; b.el.style.transform = `translateY(${(24 * (1 - p) + xy).toFixed(2)}px)`;
            b.counters.forEach((n) => countAt(n, local - 150));
          } else {
            b.el.style.opacity = xo; b.el.style.transform = xy ? `translateY(${xy.toFixed(2)}px)` : '';
            for (const w of b.words) {
              const wl = t - w._t, p = OUT(clamp(wl / 260));
              w.style.opacity = wl < 0 ? 0 : p;
              w.style.transform = p < 1 ? `translateY(${(0.22 * (1 - p)).toFixed(3)}em) scale(${(0.96 + 0.04 * p).toFixed(3)})` : '';
              if (w._flash) {
                if (wl >= 0 && wl < 560) { const k = wl < 224 ? 0 : EASE((wl - 224) / 336); w.style.color = `rgb(${HI.map((h, i) => Math.round(h + (w._base[i] - h) * k)).join(',')})`; }
                else if (w.style.color) w.style.color = '';
              }
              if (w.dataset && w.dataset.count) countAt(w, wl);
            }
          }
          if (!live || !b._synced) { syncCss(b.el, local); if (live) { b._synced = true; b.el.getAnimations({ subtree: true }).forEach((a) => a.play()); } }
        }
        if (live) s.blocks.forEach((b) => { if (!b.el.classList.contains('in')) b._synced = false; });
      }
      for (const r of runs) {
        let o;
        if (t < r.start) o = 0; else if (r === runs[0] && r.start === 0) o = 1; else o = OUT(clamp((t - r.start) / FADE));
        const outAt = r.next ? r.next.start : CYCLE - FADE;
        if (t >= outAt) o *= 1 - IN(clamp((t - outAt) / FADE));
        r.layer.style.opacity = o;
        const rt = Math.max(0, t - r.start);
        if (r.img) r.img.style.transform = `scale(${(1 + 0.08 * clamp(rt / (r.ms + 600))).toFixed(5)})`;
        if (!r.video) continue;
        if (o > 0) {
          const want = Math.min(Math.max(0, (r.video.duration || 0) - 0.05), (rt / 1000) * r.rate);
          if (live) {
            if (r.video.playbackRate !== r.rate) r.video.playbackRate = r.rate;
            if (Math.abs(r.video.currentTime - want) > 0.3) r.video.currentTime = want;
            if (r.video.paused && want < r.video.duration - 0.06) r.video.play().catch(() => {});
          } else if (Math.abs(r.video.currentTime - want) > 0.001) { r.video.pause(); r.video.currentTime = want; }
        } else if (!r.video.paused) r.video.pause();
      }
    }
    const settle = () => Promise.all(runs.filter((r) => r.video).map((r) => new Promise((ok) => {
      const v = r.video; if (v.readyState >= 2 && !v.seeking) return ok();
      v.addEventListener('seeked', () => ok(), { once: true }); v.addEventListener('loadeddata', () => ok(), { once: true }); setTimeout(ok, 3000);
    })));
    // Served over http by a plain static server, a video has no byte ranges and cannot seek, so every frame froze on
    // the first moment. Loading it whole into a blob makes it seekable on any server. (file:// pages seek fine.)
    const toBlob = (v) => (location.protocol.startsWith('http') ? fetch(v.currentSrc || v.src).then((res) => res.blob()).then((bl) => new Promise((ok) => {
      v.addEventListener('loadeddata', ok, { once: true }); v.src = URL.createObjectURL(bl); v.load();
    })) : new Promise((ok) => { if (v.readyState >= 2) return ok(); v.addEventListener('loadeddata', ok, { once: true }); v.addEventListener('error', ok, { once: true }); setTimeout(ok, 8000); }));
    const ready = Promise.all([document.fonts.ready, ...runs.filter((r) => r.video).map((r) => toBlob(r.video))]);

    const coverAt = scenes[0].exit - 1;
    window.REELS = window.REELS || {};
    window.REELS[R.id] = {
      duration: LENGTH / 1000, coverAt: coverAt / 1000, checkpoints: scenes.map((s) => (s.exit - 1) / 1000),
      scenes: scenes.map((s) => ({ start: s.start / 1000, exit: s.exit / 1000, hasVisual: !!s.src || s.blocks.some((b) => b.graphic) })),
      async seek(t) { await ready; render(t * 1000); await settle(); },
    };
    render(coverAt);
    return { length: LENGTH, cycle: CYCLE, render, settle, ready };
  }

  window.SM_REEL = { mount };
  // a person looking at the batch page sees every reel play; the renderer (a driven browser) seeks instead
  window.addEventListener('load', () => {
    if (navigator.webdriver || !window.__SM_REELS) return;
    const players = window.__SM_REELS;
    Promise.race([document.fonts.ready, new Promise((ok) => setTimeout(ok, 1500))]).then(() => {
      const t0 = performance.now();
      const loop = (now) => { for (const p of players) p.render((now - t0) % p.cycle, true); requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });
  });
})();
