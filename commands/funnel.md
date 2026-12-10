---
description: Run and check one brand's funnel. Keyword comments to DMs to tracked links to emails, counted end to end. Set it up, mint links, see what each post brought in, and retry the newsletter step, with every message to a person approved first.
argument-hint: "<client slug> [status|setup|links|run|retry|test]"
---

# /funnel

The funnel is what happens after a post goes out: a viewer comments a keyword, ManyChat
sends a DM with a tracked link, the link lands on a page on the brand's site, the person
leaves an email, the newsletter follows up. This command sets that up, mints the links,
and reports what each post brought in. The method is in
`$PLUGIN/modules/funnel/rules/funnel-method.md` (read it once per session before you
advise on captions or magnets); the ManyChat recipe is in `rules/manychat-flows.md`.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects
  home and ask which one. Never guess.
- The second word picks the job (default `status`):
  - `status`: the report: last 7 and 30 days, per magnet, per source, what is new.
  - `setup`: walk through what is set up and what is missing, in order.
  - `links`: mint tracked links (for captions, bios, emails, DMs).
  - `run`: the whole nightly job now.
  - `retry`: emails the newsletter did not take, as a review page.
  - `test`: every step in `--dry-run`: nothing is written, sent or called.

**Nothing reaches a person without a yes.** Any step that would message, tag or enrol a
real person first writes a review page with one card per action and stops. Only after the
owner opens it, decides and presses Submit does the same command with `--review <dir>` do
the approved cards, each once. Never write `selections.json` yourself; a hand written file
approves nothing.

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. The scripts are in `$PLUGIN/modules/funnel/`; every
  one takes `--client <slug>`, `--dry-run` and `--help`.
- `PROJECT` = the client's folder. `brand.yaml` holds `site`, `lead_magnets:`, `funnel:`
  and `newsletter:` (every field is explained in `$PLUGIN/modules/funnel/brand.fields.yaml`).
  `PROJECT/funnel/flows.json` holds the ManyChat flow ids (written by `manychat.mjs flows`).
- `CACHE` = `~/.cache/social-machine/<slug>/funnel/`: `slice.json`, `report.md`,
  `history/`, `reviews/` (one folder per review page), run state.
- Keys live in `~/.config/social-machine/.env` (names in `$PLUGIN/modules/funnel/env.example`).
  **Never print a key or an id.** The brand file names variables; the scripts read the values.
- The data lives in Supabase when it is set up (tables from `modules/funnel/schema.sql`),
  otherwise in local files under the cache. Say which: `node "$PLUGIN/modules/funnel/db.mjs" where --client <slug>`.

| Script | What it does |
|---|---|
| `links.mjs` | Mints tracked links. `--list` checks the registry, `--all-dm` prints each flow's DM link. |
| `manychat.mjs` | `whoami`, `flows`, `tags`, `fields`, `setup`, `subscriber`, `enrich`; `send-flow`, `tag`, `set-field` go through a review page. |
| `newsletter.mjs` | `check`, `automations`, `retry` (review page), `mcp list|schema|call` (read tools only). |
| `ig-metrics.mjs` | `refresh`, `pull`, `comments`, `account`, `match`, `attribution`, `prune`, `all`. |
| `funnel-state.mjs` | `build`, `check`, `anomaly`, `ledger`, `register`, `run`. |
| `funnel-run.sh` | The nightly job: `ig-metrics all` then `funnel-state run`. |
| `db.mjs` | `where` (Supabase or local), `import` (local only, for a site export). |

## status

```
node "$PLUGIN/modules/funnel/funnel-state.mjs" build --client <slug>
```

Then read `CACHE/report.md` and tell the owner, in a few plain lines: keyword comments,
DMs, link taps, visits, emails and inquiries for 7 and 30 days; the magnet and the source
that did best; anything new since the last check; and every note the report carries (a
missing key, no database, a broken link, keyword comments with no DMs). Never name a person.

## setup

Go in this order and stop at the first thing missing; say what it unlocks and how to fix it.

1. **The registry.** `node "$PLUGIN/modules/funnel/links.mjs" --list --client <slug>`. Every
   problem it prints (a generic keyword, a duplicate, a magnet with no page) is fixed in
   `brand.yaml` before anything else.
2. **The site.** The brand's site needs a `/go/<id>` route, a page view beacon, a ManyChat
   receiver and email forms that write the tables in `schema.sql` (see `docs/funnel.md`). If
   the site has none of that yet, set `funnel.links: direct` and the funnel still works,
   counting through the site's own analytics.
3. **The database** (optional). `db.mjs where`. To use Supabase: run `schema.sql` once in the
   project's SQL editor and add the two Supabase keys to the env file.
4. **ManyChat** (Pro). `node "$PLUGIN/modules/funnel/manychat.mjs" whoami --client <slug>`, then
   `setup` (creates the tags and fields), then build one flow per keyword magnet from
   `rules/manychat-flows.md` with `links.mjs --all-dm` for the links, then `flows` so the
   scripts learn the flow ids. It reports any keyword that has no flow yet.
5. **Beehiiv.** `node "$PLUGIN/modules/funnel/newsletter.mjs" check --client <slug>`, then
   `automations` to see which automation ids exist and are live.
6. **Instagram.** `node "$PLUGIN/modules/funnel/ig-metrics.mjs" refresh --client <slug>`
   (checks and renews the token), then `all --dry-run`.
7. **The nightly job.** `bash "$PLUGIN/modules/funnel/funnel-run.sh" <slug> --dry-run`. To
   run it every night, the owner adds it to their own scheduler (cron, launchd or a CI job);
   this plugin installs nothing.

## links

```
node "$PLUGIN/modules/funnel/links.mjs" <id> --src <ig|fb|tt|yt|li|x|th|dm|bio|blog|email|podcast|tools|event> [--post <creative id>] [--kw <KEYWORD>] [--out] --client <slug>
node "$PLUGIN/modules/funnel/links.mjs" --all-dm --client <slug>
```

Use the form each channel takes (`rules/funnel-method.md`, section 3): an Instagram caption
gets the keyword sentence only, never a URL. Every link handed out comes from this script.

## After a week is scheduled

`/social-week` calls this so the nightly job knows which posts carry which keyword:

```
node "$PLUGIN/modules/funnel/funnel-state.mjs" register <gate2 dir>/push-results-real.json <gate2 dir>/data.json --client <slug>
```

## run

```
bash "$PLUGIN/modules/funnel/funnel-run.sh" <slug>
```

Exit 0 is done, 3 is done without Instagram (a missing or expired token; say so), 1 failed.
Then give the `status` summary.

## retry

```
node "$PLUGIN/modules/funnel/newsletter.mjs" retry --client <slug>
```

It puts every email the newsletter did not take on a review page (emails masked in the
log) and prints the page and the follow up command. Tell the owner to open it, approve the
ones to retry and press Submit. Then:

```
node "$PLUGIN/modules/funnel/newsletter.mjs" retry --review <dir> --client <slug>
```

The same two step pattern holds for `manychat.mjs send-flow | tag | set-field` and for
`visitor-followup.mjs` (see `/visitors`).

## test

Run each step with `--dry-run` and report what each would do: `links.mjs --list`,
`manychat.mjs whoami --dry-run`, `newsletter.mjs check --dry-run`,
`ig-metrics.mjs all --dry-run`, `funnel-state.mjs run --dry-run`,
`visitor-followup.mjs plan --dry-run`. None of them needs a key.
