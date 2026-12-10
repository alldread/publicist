/**
 * articles-publish.mjs: the only door an article goes through onto the site.
 *
 *   stageReview()     writes the review folder for a batch of checked articles: each article's
 *                     Markdown, a reading page per article, the link edits planned for older posts,
 *                     and the review page itself (../funnel/approval.mjs openReview, one card each).
 *   publishApproved() copies ONLY the articles the owner approved on that page, and only when the
 *                     article is byte for byte what was shown (requireApproved with the Markdown and
 *                     the link edits as the payload). Then it marks the approval used, so a re run
 *                     never publishes twice. A link edit to an older post is applied only when that
 *                     post is still exactly as it was when the review opened and the edit adds link
 *                     markup and nothing else.
 *
 * No model, no network. Tests: modules/search/tests/publish.test.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { openReview, readApproval, requireApproved, markUsed } from '../funnel/approval.mjs';
import { verifyStamp } from '../publish/approval.mjs';
import { isLinkOnlyEdit } from './articles-lib.mjs';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const readJson = (p, def = null) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return def; } };
const inboundFile = (dir, slug) => path.join(dir, 'inbound', `${slug}.json`);

/** What the owner approves for one article: its Markdown and the link edits to older posts. */
export function payloadFor(dir, slug, markdown) {
  return { slug, markdown: String(markdown), inbound: readJson(inboundFile(dir, slug), []) };
}

/**
 * articles: [{ slug, title, markdown, html, summary, detail, pillar, inbound: [{ file, before, after, phrase }] }]
 * Writes <dir>/articles/<slug>.md and .html, <dir>/inbound/<slug>.json, then opens the review page.
 */
export function stageReview(dir, { client, dateline, note, articles }) {
  if (!articles?.length) throw new Error('stageReview needs at least one article');
  fs.mkdirSync(path.join(dir, 'articles'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'inbound'), { recursive: true });
  const items = articles.map((a) => {
    if (!SLUG_RE.test(a.slug || '')) throw new Error(`bad slug ${JSON.stringify(a.slug)}`);
    fs.writeFileSync(path.join(dir, 'articles', `${a.slug}.md`), a.markdown);
    if (a.html) fs.writeFileSync(path.join(dir, 'articles', `${a.slug}.html`), a.html);
    fs.writeFileSync(inboundFile(dir, a.slug), JSON.stringify(a.inbound || [], null, 2));
    return {
      id: a.slug, title: a.title, format: a.format || 'Article for the site', lane: 'core', pillar: a.pillar,
      link: a.html ? { label: 'Read the article', url: `articles/${a.slug}.html` } : undefined,
      summary: a.summary, detail: a.detail, payload: payloadFor(dir, a.slug, a.markdown),
    };
  });
  return openReview(dir, { client, dateline, note, items });
}

/**
 * Publish what was approved in one review folder.
 *   dir          the review folder stageReview wrote
 *   contentDir   the site's content folder (brand.yaml search.content_dir)
 *   draftOf      slug -> the CURRENT Markdown of that article (the engine's draft file), or null
 *   only         optional list of slugs; default every approved one
 *   dry          check everything, write nothing
 * Returns { published: [slug], refused: [{ slug, reason }], linked: [{ slug, file }], skippedLinks: [{ slug, file, reason }] }.
 */
export function publishApproved({ dir, contentDir, draftOf, only = [], dry = false, log = () => {} }) {
  if (!contentDir) throw new Error('no content folder: set search.content_dir in brand.yaml');
  const decision = readApproval(dir);
  const wanted = only.length ? only : [...decision.approved];
  const out = { published: [], refused: [], linked: [], skippedLinks: [] };
  if (!decision.submitted) { for (const slug of wanted) out.refused.push({ slug, reason: 'nothing was submitted on the review page yet' }); return out; }
  // the review page signs what it writes with this computer's stamp key: a selections.json typed or edited
  // by hand, or a review folder whose cards changed after the submit, approves nothing
  const v = verifyStamp(dir);
  if (!v.ok) { for (const slug of wanted) out.refused.push({ slug, reason: v.why }); return out; }
  for (const slug of wanted) {
    try {
      if (!SLUG_RE.test(slug)) throw new Error('bad slug');
      const markdown = draftOf(slug);
      if (typeof markdown !== 'string') throw new Error('its draft is missing');
      const payload = payloadFor(dir, slug, markdown);
      requireApproved(dir, slug, payload); // stamped, approved, unchanged since it was shown, not used before
      const target = path.join(contentDir, `${slug}.md`);
      if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') !== markdown) throw new Error(`${target} already exists with other content`);
      const edits = [];
      for (const e of payload.inbound) {
        const file = path.join(contentDir, path.basename(String(e.file || '')));
        if (!e.file || path.basename(e.file) !== e.file) { out.skippedLinks.push({ slug, file: e.file, reason: 'not a plain file name' }); continue; }
        if (!isLinkOnlyEdit(e.before, e.after, [slug])) throw new Error(`the planned edit to ${e.file} is more than a link`);
        let current = null; try { current = fs.readFileSync(file, 'utf8'); } catch { /* gone */ }
        if (current !== e.before) { out.skippedLinks.push({ slug, file: e.file, reason: 'that post changed since the review opened' }); continue; }
        edits.push({ file, after: e.after, name: e.file });
      }
      if (!dry) {
        fs.mkdirSync(contentDir, { recursive: true });
        fs.writeFileSync(target, markdown);
        for (const e of edits) fs.writeFileSync(e.file, e.after);
        markUsed(dir, slug);
      }
      out.published.push(slug);
      for (const e of edits) out.linked.push({ slug, file: e.name });
      log(`${dry ? 'Would publish' : 'Published'} ${slug} -> ${target}${edits.length ? ` (+ a link from ${edits.map((e) => e.name).join(', ')})` : ''}`);
    } catch (e) {
      out.refused.push({ slug, reason: e.message });
      log(`Refused ${slug}: ${e.message}`);
    }
  }
  return out;
}

/** The newest review folder under <cache>/articles/review/, or null. */
export function latestReviewDir(root) {
  try {
    const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
    return dirs.length ? path.join(root, dirs.at(-1)) : null;
  } catch { return null; }
}
