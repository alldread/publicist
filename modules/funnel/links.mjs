#!/usr/bin/env node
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
