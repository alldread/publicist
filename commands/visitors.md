---
description: Check a brand's visitor types twice a month. Count who each type catches, see how the follow up emails did, and propose changes for the owner to approve. Also sets the types up the first time.
argument-hint: "<client slug> [check|setup|apply]"
---

# /visitors

People who leave an email on the brand's site and keep reading are sorted into visitor
types, and each type gets one short follow up email series (the method is in
`$PLUGIN/modules/funnel/rules/newsletter-and-followup.md`; read it once per session). This
command keeps those types honest: it counts who each type catches, looks at how the emails
did, and proposes changes. **It is a read and propose job.** It never changes the live
personas file, never edits or pauses a newsletter automation, never sends an email and never
writes to a database. Changes happen only in `apply`, after the owner says yes.

Arguments: `$ARGUMENTS`

- The first word is the client's slug. If it is missing, list the folders in the projects
  home and ask which one. Never guess.
- The second word picks the job (default `check`):
  - `check`: the twice a month look (steps 1 to 6). Safe to run with nobody watching
    (`modules/funnel/visitors-refresh-run.sh <slug>` runs it through `claude -p`).
  - `setup`: write the first personas file with the owner (see "Setup").
  - `apply`: apply a proposal the owner approved (see "Apply").

## Where things are

- `PLUGIN` = `${CLAUDE_PLUGIN_ROOT}`. The scripts are in `$PLUGIN/modules/funnel/`.
- `PROJECT` = the client's folder. The live types: `PROJECT/funnel/visitor-personas.json`.
  A proposal: `PROJECT/funnel/visitor-personas.proposed.json`.
- Run files: `~/.cache/social-machine/<slug>/funnel/visitors/` (`snapshot.json`,
  `snapshot.previous.json`, `state.json`, `run-result.json`).
- Read first, every run: the personas file, the brand's `voice.md` (any email you propose is
  judged against it), `brand.yaml` (`lead_magnets:` and `funnel.link_only:` are the only
  links an email may use; `about`/bio fields are the only facts an email may state).

## 1. The numbers

```
node "$PLUGIN/modules/funnel/visitors-refresh.mjs" snapshot --client <slug>
```

Prints a table per type: visitors in the last 30 days, how many gave an email, follow up
emails sent since the last check and all time, whether the email's link still points at a
link in the registry, and the automation env name. Plus the visitors no type fits ("other")
and their most common pages. The counts come from each type's `rule`: a rough sort, not
Claude's judgment. With no database, add `--from <file>` (an export with `pageviews`,
`leads`, `inquiries`).

Exit 2 (no personas file): stop, write the run result with `proposal: false` and the reason,
and suggest `/visitors <slug> setup`. Exit 1: the run failed; stop without a run result.

## 2. How the emails did (read only)

If a Beehiiv connector is available in this session, read each type's automation stats for
the last 4 weeks (all time when it is younger): enrolled, sent, open rate, click rate. Use
read tools only. A type with no automation, or a call that fails, is "no stats yet": say so
and go on. Without a connector, say "no email stats this run".

## 3. What site analytics adds (optional, read only)

If a PostHog connector is available, for the last 30 days and the brand's own host only
(filter `$host` to the host of `brand.yaml site`): counts of page views on each type's pages,
the most clicked elements on those pages, and how many visitors are identified. Aggregates
only: never list emails, names or person ids in anything you write. If it cannot be reached
after two tries, write "analytics not reached this run" and carry on.

## 4. Should anything change?

Propose a change ONLY for one of these, and only with the numbers to back it:

1. **A new type.** At least 15 visitors in 30 days that no type fits (look at "other" and its
   pages) with something worth its own email.
2. **A type that faded.** Under 5 visitors in 30 days at this check AND the previous one:
   propose retiring it (its automation is switched off, never deleted).
3. **An email that is not working.** At least 10 sent and an open rate under 25 percent or
   a click rate under 1 percent: propose a rewrite. Under 10 sent: "too early".
4. **A broken link.** Link not OK in the snapshot: propose the right registry id.
5. **A rule that misfires.** The rough sort and the follow up job's choices clearly disagree.

No numbers, no change. A quiet month is a good result: say "no changes" and go to step 6.

## 5. Write the proposal (only when step 4 found something)

Write `PROJECT/funnel/visitor-personas.proposed.json`: a full copy of the live file with the
changes applied, `"approved": false`, `"proposed_at": "<today>"`, `"based_on_snapshot":
"<snapshot.at>"`, and a `"changes"` array, one entry each: `{ "kind": "new_type" | "retire" |
"rewrite_email" | "fix_link" | "rule", "type_id": "...", "why": "one plain sentence with the
numbers" }`. Keep every existing `automation_env`. A new type gets
`"automation_env": "BEEHIIV_AUTOMATION_<BRAND>_<TYPE>"` (a name only; the owner adds the id).

Every new or rewritten email: the brand's voice from `voice.md`, under 90 words in the body,
ONE link made with
`node "$PLUGIN/modules/funnel/links.mjs" <id> --src email --post type:<type id> --client <slug>`,
no long dashes, no merge tags, no invented facts, signed the way the live emails are signed.
Re read each email against those rules before saving.

If a proposal from an earlier run is still waiting and this one is the same, leave it and
count it as "still waiting", not a new proposal.

## 6. Record the check

1. Write `~/.cache/social-machine/<slug>/funnel/visitors/run-result.json`:
   `{ "at": "<now ISO>", "proposal": true|false, "changes": <new changes>, "summary": "<one plain sentence>" }`.
2. If this run wrote a new proposal, tell the owner in one line:
   `node "$PLUGIN/lib/notify.mjs" "Visitor types" "<N> changes proposed for <brand>. Run /visitors <slug> apply to see them."`
3. Stamp the check: `node "$PLUGIN/modules/funnel/visitors-refresh.mjs" done --client <slug>`

In a conversation, give the result in two or three plain lines instead of a notification.

## Setup (the first time, with the owner)

1. Run the snapshot (step 1). With no personas file it stops; that is expected.
2. Copy `$PLUGIN/modules/funnel/examples/visitor-personas.example.json` as a shape only. Write
   the brand's own types from what the site really has: its pages, its lead magnets, who it
   serves. Three to six types; a `priority` order; each type's `rule` from its pages.
3. Write one short email per type, following the rules in step 5. Set `"approved": false`.
4. Save it to `PROJECT/funnel/visitor-personas.json`, show the owner every type and email in
   full, and change `approved` to `true` only when they say yes.
5. For each type, the owner makes a Beehiiv automation (an "Add by API" trigger, a one day
   wait, the email) and puts its id in the env file under the type's `automation_env` name.

## Apply (only when the owner approves a proposal)

1. Show the `changes` and every new or rewritten email in full. Apply only what they approve.
2. Newsletter side (by hand in Beehiiv, or through a Beehiiv connector if they ask you to):
   rewrite or fix: update that automation's email; new type: make the automation and add its
   id to the env file; retire: switch the automation off (never delete it).
3. Write the approved result into `PROJECT/funnel/visitor-personas.json` (temp file, then
   rename), keep `"approved": true`, set `"approved_at"` to today, drop `changes` and the
   `proposed_*` fields. Delete the proposal file.
4. If a rule changed, check it against the last snapshot by running step 1 again.

## The nightly follow up (for reference)

`bash "$PLUGIN/modules/funnel/visitor-followup-run.sh" <slug>` plans: it sorts new visitors
and puts each confident one on a review page. After the owner submits that page:
`node "$PLUGIN/modules/funnel/visitor-followup.mjs" send --review <dir> --client <slug>`
enrols only the approved people, each once. `--dry-run` on either shows what would happen.
