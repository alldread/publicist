---
description: Set up a new client for /social-machine. Interviews you about the client, then writes their project folder (brand.yaml and voice.md) and tells you which keys to add.
argument-hint: "[client slug]"
---

# /social-setup

Create the project folder for one new client, so `/social-machine <slug>` can run their
week. You interview the user, then write the files. Arguments: `$ARGUMENTS` (an optional
slug to start from).

`PLUGIN` = `${CLAUDE_PLUGIN_ROOT}` (if that is not filled in, find the folder holding
`scripts/doctor.mjs` under `~/.claude/plugins/`).

## Rules for this command

- **Never ask for, accept or write a key, a token or an id.** The project file holds only
  the NAMES of variables. If the user pastes a key into the chat, do not repeat it, do not
  write it anywhere, and tell them to put it in `~/.config/social-machine/.env` themselves.
- **Never invent facts about the client.** If the user does not know something, leave the
  field out or mark it `TODO` in a comment, and list it at the end.
- Plain words. The user may not be a developer. Do not ask them to run commands; run them
  yourself.
- Ask in rounds, a few questions at a time, and play back what you understood before
  writing anything.

## Step 1: Check the machine

Run `node "$PLUGIN/scripts/doctor.mjs"`. If packages are missing, run it again with
`--install` (tell the user first that the first install downloads about 1 GB for the tool
that finds and cuts the ums, and takes a few minutes). Read
`$PLUGIN/projects/example/brand.yaml` and `voice.md`: they are the shape you are filling.

## Step 2: The interview

Round 1, who:
1. The person on camera, as their audience knows them, and the business behind them.
2. A short slug for the folder (lowercase, dashes), unless one was given.
3. Their website and their handles on Instagram, Facebook, YouTube and TikTok.
4. The watermark that goes on designed posts (usually the Instagram handle).
5. One line: who they help and with what.

Round 2, audience and voice:
6. Who exactly is the audience (role, size, situation)? What do they want? What must the
   content never do in front of them?
7. How does this person talk? Ask for real material: a transcript, a few posts they wrote
   themselves, lines they always say. Offer to pull sentences from a recording once the
   sources are connected.
8. Words and phrases they would never say. House rules for writing (for example no
   dashes, no emoji).
9. Topics that are off limits.

Round 3, the look:
10. Brand colors (dark, light, accent) as hex codes if they have them, and colors that
    must never appear.
11. Fonts for headlines and body text.
12. A sentence or two on the look, or two or three accounts whose look they like.

Round 4, sources:
13. Is there a podcast? Its name, the host, where it is published, and whether the
    recordings are on Riverside.
14. Are there recorded calls or workshops (coaching, Q&As)? Their name, whether they are
    in a Vimeo folder, and whether members appear on camera (if yes, the calls are treated
    as private: no member names or personal details ever).
15. A newsletter? Its name and the address of its archive.
16. Three to six competitors: the real people this audience already watches (name,
    YouTube channel, Instagram handle).
17. Their content pillars (three to five things they are known for) and their personal
    interests that make honest hooks.
18. Trade or interest outlets worth checking every week.

Round 5, posting:
19. Which channels do the posts go to? (Each needs a Buffer channel.)
20. Timezone and posting time. Days to skip.
21. The calendar order. Offer the default (one post a day: a text post, then two clips of
    the person talking, repeating) and ask if it suits.
22. Which channels every new clip goes to (default Instagram, Facebook, YouTube Shorts).
23. Who presses the last button: do posts publish by themselves, or does everything wait
    as a draft for approval? (If drafts, set `posting.matrix` cells to `draft`.)
24. The real link to use on Facebook in place of "link in bio".

Round 6, lead magnets:
25. Free things people can ask for by commenting a keyword (the newest podcast episode, a
    newsletter, a worksheet): for each, a label, the keyword, the page it lives on, what
    kind of post it fits, and two or three ways to say the line. None is a fine answer.

Round 7, the mix:
26. Of every four ideas, how many should be broad appeal (stories, opinions, their
    interests) and how many should teach their expertise head on? Default 3 to 1.
27. How many clips and how many designed posts a week (default 7 and 4).

### Extras (ask last, all default to off)

Explain each in one sentence and take "not now" as the answer unless they say yes:

- **Trial reels**: each clip also goes out up to three more times to people who do not
  follow the account. Roughly triples the reels on Instagram. Writes `trials.enabled`.
- **The week that starts by itself**: a job on this computer starts the run when the
  schedule is nearly out and notifies them to review. Writes `auto.enabled`. Recommend
  they run one week by hand first. Do not install the job during setup; when they ask for
  it later, run `node "$PLUGIN/scripts/week-auto.mjs" install --client <slug>` for them.

Play the whole thing back in a short list and get a yes before writing.

## Step 3: Write the project

1. `node "$PLUGIN/scripts/new-project.mjs" <slug> --name "<the person's name>"`. It makes
   `~/SocialMachine/projects/<slug>/` from the sample and renames the variable names for
   this client.
2. Rewrite `brand.yaml` in that folder from the interview: every value, keeping the
   field names and the comments. Remove sections the client does not have (no podcast, no
   calls, no newsletter, no lead magnets). Keep every `..._env` field as a variable NAME.
3. Write `voice.md` from what they gave you, in the sample's sections. Put real sentences
   of theirs under "Real lines". If you have none yet, say so in the file and list it as
   the first thing to do.
4. Leave the ledger and the research files as created (empty, with their headings).

## Step 4: Check and hand over

1. `node "$PLUGIN/scripts/doctor.mjs" --client <slug>` and fix anything it reports about
   the project file.
2. `node "$PLUGIN/scripts/schedule.mjs" --client <slug> --clips 6 --text 3` and show the
   user the sample calendar it prints, so they can see the order, the time and the skipped
   days are right.
3. Tell the user, in a short list:
   - where the project folder is;
   - the variable NAMES this client needs in `~/.config/social-machine/.env`, what each one
     is and where to find it (the README section "Keys you need" has the steps). For the
     Buffer channel ids, offer to look them up once the Buffer key is in place:
     `node "$PLUGIN/scripts/buffer-cli.mjs" channels list --output json` prints each
     channel with its id, and you can tell them which id goes with which name. Do not
     write the ids anywhere yourself;
   - anything left as `TODO`;
   - how to run the week: `/social-machine <slug>`, and `/social-machine <slug> test` for a
     first run that schedules nothing.
