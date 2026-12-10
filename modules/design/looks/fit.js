// fit.js: size the type to the space, once, before anything is rendered or checked.
// Lines are broken by hand (" / " in the words), so the browser never wraps a headline. This shrinks a
// headline until its widest line fits and the whole stack fits the canvas, never below the floors in
// data-floor-* on <body> (the brand's design.floors). Anything that still does not fit is left too big
// on purpose: ig-render.mjs then fails it as text outside the canvas, and the fix is fewer words.
(() => {
  const px = (el, prop) => parseFloat(getComputedStyle(el).getPropertyValue(prop)) || 0;
  const floors = () => ({ hook: 56, text: Number(document.body.dataset.floorText || 28), body: Number(document.body.dataset.floorBody || 38), reel: Number(document.body.dataset.floorReel || 48) });
  // measured on the direct children's boxes (not scrollHeight): an inline payoff's glyph box may poke
  // a few pixels past its line, and centred or end aligned content overflows at the top as well
  const over = (box) => {
    const r = box.getBoundingClientRect(), kids = [...box.children].map((k) => k.getBoundingClientRect()).filter((k) => k.height);
    return kids.some((k) => k.top < r.top - 1 || k.bottom > r.bottom + 1);
  };
  const wide = (el) => [...el.querySelectorAll('.ln, .fig, .big')].some((l) => l.scrollWidth > l.clientWidth + 1);

  function shrink(el, varName, min, test) {
    let size = px(el, 'font-size');
    for (let i = 0; i < 80 && test() && size > min; i++) { size = Math.max(min, size * 0.96); el.style.setProperty(varName, size.toFixed(1) + 'px'); }
  }

  function fitStill(canvas) {
    const f = floors();
    for (const box of canvas.querySelectorAll('.stack, .half')) {
      const test = () => over(box) || wide(box);
      for (const big of box.querySelectorAll('.big')) shrink(big, '--big-size', 96, () => big.scrollWidth > big.clientWidth + 1 || over(box));
      for (const fig of box.querySelectorAll('.band .fig')) shrink(fig, '--fig-size', 96, () => fig.scrollWidth > fig.clientWidth + 1);
      for (const hook of box.querySelectorAll('.hook')) shrink(hook, '--hook-size', f.hook, test);
      for (const s of box.querySelectorAll('.second')) shrink(s, '--second-size', f.body, () => over(box));
      for (const s of box.querySelectorAll('.items')) shrink(s, '--item-size', f.body, () => over(box));
    }
  }

  function fitScene(scene) {
    const f = floors();
    const smallest = () => Math.min(...[...scene.querySelectorAll('.blk:not(.gblk), .glabel')].filter((b) => b.textContent.trim()).map((b) => px(b, 'font-size')).concat([999]));
    let k = Number(scene.style.getPropertyValue('--k') || 1);
    for (let i = 0; i < 60 && (over(scene) || [...scene.querySelectorAll('.blk')].some((b) => b.scrollWidth > b.clientWidth + 1)) && smallest() * 0.96 >= f.reel; i++) {
      k *= 0.96; scene.style.setProperty('--k', k.toFixed(3));
    }
  }

  window.SM_FIT = (root = document) => {
    for (const c of root.querySelectorAll('.canvas:not(.f-reel)')) fitStill(c);
    for (const s of root.querySelectorAll('.canvas.f-reel .scene')) fitScene(s);
  };
})();
