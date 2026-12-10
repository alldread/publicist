// Shared fixtures for the scripts writer tests: an invented brand, a well formed script, a brief, an idea.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CFG } from '../script-on-demand.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MOD = path.resolve(HERE, '..');
export const tmp = (p = 'sw-test-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
// The fixture brands and a stand in for the Google Workspace tool are written to a temp folder
// when the tests start, so the repo carries no fixture files of its own.
const FIXTURE_FILES = {
 "home/projects/sample/brand.yaml": "# Test brand for the scripts writer (invented). Uploads are OFF.\nname: Alex Sample\nslug: sample\nbrand_name: Example Garden Co\nvoice:\n  file: voice.md\n  banned_phrases: [game changer]\n  never_words: [always]\nbrand:\n  colors: { ink: \"#14201A\", paper: \"#F6F3EA\", accent: \"#E0A526\" }\n  fonts: { hook: Fraunces, body: Inter }\nsources:\n  coaching: { private: true }\nposting:\n  timezone: America/Chicago\nscripts:\n  wpm: 175\n  canonical_intro: intro.md\n  close_pointers:\n    - The seasonal pricing worksheet is free at example.com/tools. Run your own numbers before spring.\n    - The Sample Garden Show goes deeper on this every Tuesday. example.com/podcast.\n  description_links:\n    - { label: Free tools, url: \"https://example.com/tools?src=yt&post=script:{slug}\" }\n  docs:\n    enabled: false\n",
 "home/projects/sample-docs/brand.yaml": "# Test brand for the scripts writer (invented). Uploads are ON (the fake gws records calls).\nname: Alex Sample\nslug: sample-docs\nbrand_name: Example Garden Co\nvoice:\n  file: voice.md\n  banned_phrases: [game changer]\n  never_words: [always]\nbrand:\n  colors: { ink: \"#14201A\", paper: \"#F6F3EA\", accent: \"#E0A526\" }\n  fonts: { hook: Fraunces, body: Inter }\nsources:\n  coaching: { private: true }\nposting:\n  timezone: America/Chicago\nscripts:\n  wpm: 175\n  canonical_intro: intro.md\n  close_pointers:\n    - The seasonal pricing worksheet is free at example.com/tools. Run your own numbers before spring.\n    - The Sample Garden Show goes deeper on this every Tuesday. example.com/podcast.\n  description_links:\n    - { label: Free tools, url: \"https://example.com/tools?src=yt&post=script:{slug}\" }\n  docs:\n    enabled: true\n",
 "home/projects/sample/intro.md": "Hi, I'm Alex Sample. I have run garden centers for twenty years, through good springs and bad ones, and I have made most of the mistakes you are about to hear about. So none of this is theory. It is what I have watched play out, season after season.\n",
 "home/projects/sample-docs/intro.md": "Hi, I'm Alex Sample. I have run garden centers for twenty years, through good springs and bad ones, and I have made most of the mistakes you are about to hear about. So none of this is theory. It is what I have watched play out, season after season.\n",
 "home/projects/sample/voice.md": "# How Alex talks\nPlain words, short sentences, a dry joke now and then. Says \"here's the thing\" and \"what I've found\". Never says \"always\".\n",
 "home/projects/sample-docs/voice.md": "# How Alex talks\nPlain words, short sentences, a dry joke now and then. Says \"here's the thing\" and \"what I've found\". Never says \"always\".\n",
 "bin/gws": "#!/usr/bin/env node\n// A stand in for the Google Workspace command line tool: records every call, answers like the real one, never touches the network.\nimport fs from 'node:fs';\nconst args = process.argv.slice(2);\nif (process.env.FAKE_GWS_LOG) fs.appendFileSync(process.env.FAKE_GWS_LOG, `${JSON.stringify(args)}\\n`);\nconst [svc, res, verb] = args;\nconst say = (o) => process.stdout.write(`Using keyring...\\n${JSON.stringify(o)}\\n`);\nif (svc === 'drive' && res === 'files' && verb === 'list') say({ files: [] });\nelse if (svc === 'drive' && res === 'files' && verb === 'create') say(args.includes('--upload') ? { id: 'TMPHTML' } : { id: 'FOLDER1', name: 'folder', webViewLink: 'https://example.com/folders/FOLDER1' });\nelse if (svc === 'drive' && res === 'files' && verb === 'copy') say({ id: 'DOC1', name: 'doc', webViewLink: 'https://docs.google.com/document/d/DOC1/edit' });\nelse if (svc === 'docs' && verb === 'get') say({ body: { content: [{ endIndex: 40, paragraph: { paragraphStyle: { namedStyleType: 'HEADING_2' }, elements: [{ startIndex: 1, endIndex: 10 }] } }] } });\nelse say({});\n"
};
export const FIX = tmp('sw-fixtures-');
for (const [rel, body] of Object.entries(FIXTURE_FILES)) {
  const f = path.join(FIX, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, body, { mode: rel.startsWith('bin/') ? 0o755 : 0o644 });
}

export const INTRO = fs.readFileSync(path.join(FIX, 'home', 'projects', 'sample', 'intro.md'), 'utf8').trim();
export const POINTERS = ['The seasonal pricing worksheet is free at example.com/tools. Run your own numbers before spring.', 'The Sample Garden Show goes deeper on this every Tuesday. example.com/podcast.'];
export const CFG = { ...DEFAULT_CFG, name: 'Alex Sample', intro: INTRO, pointers: POINTERS, rules: { ...DEFAULT_CFG.rules, neverWords: ['always'], bannedPhrases: ['game changer'] }, privateCalls: true, links: [{ label: 'Free tools', url: 'https://example.com/tools?src=yt&post=script:{slug}' }] };

export const para = (n, seed) => Array.from({ length: n }, (_, i) => `${seed} sentence number ${i + 1} is here for length.`).join(' ');
export function goodScript() {
  return `# We Spent Nine Months Chasing the Biggest Account in Town

> YouTube talking head script for Alex Sample
> Target query: Operating, "Should a garden center take a big account if the terms leave almost no profit?"
> Google Doc: (filled in by scripts-upload.mjs)
> Idea: the-big-account (written on demand, 2026-11-17)

#script #youtube

## Platform
- [ ] Instagram Reel
- [x] YouTube

## HOOK / INTRO (read as written)

We spent six to nine months chasing an account everybody in town wanted. Then we said no.

${INTRO}

In this video I will show you how we got there.

---

## SECTION 1: THE BIG ACCOUNT

The numbers just did not make sense. ${para(60, 'One')}

---

## SECTION 2: WHAT IT REALLY COSTS

They wanted us to hold their whole spring order at last year's price. ${para(60, 'Two')}

---

## SECTION 3: THE WALK AWAY

So in the end the deal fell apart. ${para(60, 'Three')}

---

## CLOSE (read as written)

That is the whole thing. The Sample Garden Show goes deeper on this every Tuesday.

---

## SKELETON (riff this)

### SECTION 1: THE BIG ACCOUNT
- the account everybody tries to land
[EDITOR: whiteboard, write the number]

### CLOSE
- point at the podcast

## DESCRIPTION (paste into YouTube)

Alex Sample explains when a garden center should turn down a big account.

Free tools: https://example.com/tools?src=yt&post=script:we-spent-nine-months

## Editor Notes (consolidated)
- none

## Status
- [ ] Written
`;
}
export const BAND = { minutes: 10, aim: 1750, floor: 1488, ceiling: 2700 };
export const BRIEF = `STORY: Coaching call
this is an account we spent somewhere between six and nine months on, and in the end it didn't work out. the numbers just didn't make sense.
They wanted us to hold their whole spring order at last year's price. Don't take a bad account just because it is the big one. It cost us $40,000.`;

export const IDEA = {
  id: 'the-big-account', type: 'judgment', territory: 'operating', format: 'table', runtime: '10 min', week: '2026-11-16',
  titles: [
    { level: 'A', title: 'We Spent Six to Nine Months on the Account Everyone Wants. Then We Said No.' },
    { level: 'B', title: 'The Big Account Trap' },
    { level: 'C', title: 'Should I take a big account at low margin?', search: { query: 'Should a garden center take a big account if the terms leave almost no profit?' } },
  ],
  promise: 'Know when to walk.', skeleton: [{ title: 'The big account', role: 'hook', length: '1 min', beats: ['Everybody wanted it'], landOn: 'We said no' }],
  stories: [{ label: 'Coaching call, March 2026: the big account', source: 'coaching call', ref: 'coaching:1001@22:32', quote: 'the numbers just did not make sense' }, { label: 'A framework', source: 'framework', ref: 'framework:fair-price' }],
};

/** Run a module script in a clean, keyless environment pointed at the fixture brands. */
export function runScript(script, args, { env = {}, cwd } = {}) {
  return spawnSync(process.execPath, [path.join(MOD, script), ...args], {
    encoding: 'utf8', cwd: cwd || os.tmpdir(),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, SOCIAL_MACHINE_ENV: path.join(os.tmpdir(), 'sw-no-such-env-file'), SOCIAL_MACHINE_HOME: path.join(FIX, 'home'), SM_TODAY: '2026-11-17', ...env },
  });
}
