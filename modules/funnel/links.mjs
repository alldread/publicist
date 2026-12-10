#!/usr/bin/env node
/**
 * links.mjs: tracked links for the brand's lead magnets, built from brand.yaml (lead_magnets and
 * funnel.link_only). Every link handed out anywhere (a caption, a DM button, an email, a bio) comes
 * from here, so every tap can be counted and pinned to the post it came from.
 *
 *   node links.mjs <id> --src <src> [--post <id>] [--kw <KEYWORD>] [--mc '{{user_id}}'] [--out] --client <slug>
 *   node links.mjs --all-dm --client <slug>        the DM link for every keyword magnet (one per ManyChat flow)
 *   node links.mjs --list --client <slug>          the registry, with any problems in brand.yaml
 *
 *   --src   ig fb tt yt li x th dm bio blog email podcast tools event test
 *   --post  the creative id, blog:<slug> or script:<slug> (pins the tap to one post)
 *   --kw    the comment keyword
 *   --mc    a ManyChat token such as {{user_id}} (kept literal so ManyChat fills it in)
 *   --out   the hop to the outside page (only for entries with a dest)
 *
 * Two link styles (brand.yaml funnel.links): "go" (default) builds <site>/go/<id>?src=..., which needs a
 * /go route on the brand's site that logs the tap and redirects; "direct" builds the landing page with
 * UTM tags, for a site without that route. No keys needed.
 */
import { wantsHelp } from '../../lib/env.mjs';
import { SOURCES, trackedUrl, dmLinks } from './lib.mjs';
import { funnelContext, parseFlags } from './common.mjs';

const USAGE = `usage: node links.mjs <id> --src <src> [--post <id>] [--kw <KEYWORD>] [--mc '{{user_id}}'] [--out] --client <slug>
       node links.mjs --all-dm --client <slug>
       node links.mjs --list --client <slug>
  src: ${SOURCES.join(' ')}`;

if (wantsHelp()) { console.log(USAGE); process.exit(0); }
const { flags, pos } = parseFlags(process.argv.slice(2), ['out', 'all-dm', 'list']);
try {
  const { registry } = await funnelContext();
  if (flags.list) {
    console.log(`links: ${registry.mode === 'go' ? `${registry.site}/go/<id>` : 'direct with UTM tags'}`);
    for (const m of registry.magnets) console.log(`${m.id.padEnd(18)} ${(m.keyword || '-').padEnd(14)} ${m.landing || m.dest}${m.flowNs ? `  flow ${m.flowNs}` : m.keyword ? '  (no ManyChat flow id yet)' : ''}`);
    for (const p of registry.problems) console.log(`PROBLEM: ${p}`);
    process.exit(registry.problems.length ? 1 : 0);
  }
  if (flags['all-dm']) {
    for (const l of dmLinks(registry)) console.log(`${l.keyword.padEnd(14)} ${l.url}`);
    process.exit(0);
  }
  const id = pos[0];
  if (!id || !flags.src) { console.error(USAGE); process.exit(1); }
  console.log(trackedUrl(registry, id, { src: flags.src, kw: flags.kw, post: flags.post, mc: flags.mc, out: !!flags.out }));
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
