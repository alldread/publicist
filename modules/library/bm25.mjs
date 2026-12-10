/**
 * bm25.mjs: plain word statistics search, no GPU, no API, no index files.
 *
 * Used twice: the library's search (find a moment on a topic across every catalog) and the
 * writing model's checker (find the person's real words on the same topic as a paragraph).
 *
 *   import { terms, buildIndex, search } from './bm25.mjs';
 *   const idx = buildIndex([{ id, kind, text }, ...]);
 *   search(idx, 'seasonal cash flow', 5)            // [{...doc, score}] best first
 *   search(idx, 'seasonal cash flow', 5, 'moment')  // only docs of that kind
 */
const STOP = new Set(('the a an and or but of to in on for with at by from is are was were be been it this that you i we they he she my your our their '
  + 'me us them as so if then than just like really know yeah um uh okay ok right gonna going get got have has had do does did not no yes what which '
  + 'who how when where why can could would should will there here all any some more most very also because about into out up down over').split(' '));

/** Lowercase content words, three letters and up, stop words removed. "$" and "%" survive. */
export const terms = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9$%\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

export function buildIndex(docs) {
  const df = new Map(), lens = [], tfs = [];
  for (const d of docs) {
    const ts = terms(d.text), tf = new Map();
    for (const t of ts) tf.set(t, (tf.get(t) || 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
    tfs.push(tf); lens.push(ts.length);
  }
  const avg = lens.reduce((a, b) => a + b, 0) / Math.max(1, lens.length);
  return { docs, df, tfs, lens, avg, N: docs.length };
}

/** The k best documents for `text` (BM25, k1 1.4, b 0.75). `kind` keeps one kind of document. */
export function search(index, text, k = 3, kind = null) {
  const q = [...new Set(terms(text))];
  const k1 = 1.4, b = 0.75, scored = [];
  index.docs.forEach((d, i) => {
    if (kind && d.kind !== kind) return;
    let s = 0;
    for (const t of q) {
      const f = index.tfs[i].get(t); if (!f) continue;
      const idf = Math.log(1 + (index.N - index.df.get(t) + 0.5) / (index.df.get(t) + 0.5));
      s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * index.lens[i] / Math.max(1e-9, index.avg)));
    }
    if (s > 0) scored.push({ ...d, score: s });
  });
  return scored.sort((x, y) => y.score - x.score).slice(0, k);
}
