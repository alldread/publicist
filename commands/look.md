---
description: Give a brand its own look across every visual output. A short interview, then the look folder is written, samples are rendered and shown, and it is revised until the person approves.
argument-hint: "<brand slug> [use starter <name>]"
---

# /look

Arguments: `$ARGUMENTS` (the brand slug, optionally "use starter <name>").
`PLUGIN` = `${CLAUDE_PLUGIN_ROOT}` (if empty, the folder holding `scripts/doctor.mjs` under `~/.claude/plugins/`).
The brand folder is `~/PublicistHome/projects/<slug>/` (or `$PUBLICIST_HOME/projects/<slug>/`).

## What a look is

- `brand.yaml` `brand.colors` and `brand.fonts`: the one palette and the one set of Google Fonts families.
- `brand.yaml` `design:` and `thumbnails:`: the rules (reel timing and reveal, thumbnail count and styles, the payoff
  check, the launch swap, the kept look rotation).
- `<brand>/look/look.yaml`: everything else visual (type scale, corners, post looks and templates, caption and hook
  style, clip frames, stage sets, thumbnail template styles), plus any CSS and HTML files it names.

The fields, the starter looks and what each module reads: `$PLUGIN/docs/looks.md`. Run every command yourself.

## Step 1: Start point

If the person said "use starter X": copy `$PLUGIN/modules/design/starters/X/` into `<brand>/look/`, replace
`look.yaml` with `starter: X` plus any changes they asked for, copy the starter's `suggest:` values into brand.yaml
(only the colours and fonts they have not set themselves), and go to Step 3.

Otherwise list the starters by name with their `about` line (`node -e` on `describeStarters()` from
`$PLUGIN/modules/design/look.mjs`) and say they can start from one or from scratch.

## Step 2: The interview (one round, a few questions)

1. Accounts or designs they like: links or screenshots. Read every screenshot. Name what you see in each (ground,
   type weight and case, corners, how the key words are marked, how busy it is).
2. Their brand colours (hex) and fonts (Google Fonts names), if they have them. Colours that must never appear.
3. What to avoid (looks, colours, moves they dislike).

Turn the answers into a look: pick the nearest starter as `starter:`, override only what differs. Write a brand
post look (`posts.looks: [brand]`, `posts.css: posts.css`) when no built in post look fits; scope every rule under
`.look-brand` and use only the tokens (`var(--ink)`, `var(--accent)`, `var(--type-hook)`, `var(--radius)` and so on).
Pick colours with a reason and check contrast (4.5:1 for text). Play the plan back in a short list and get a yes.

## Step 3: Write and check

1. Write `brand.colors`, `brand.fonts`, `brand.look: look` and the rule changes into brand.yaml; write
   `<brand>/look/look.yaml` and its files.
2. Check: `node -e` with `lookProblems(lookOf(await loadProject('<slug>')))`. Fix every problem it names.

## Step 4: Samples

Render, then LOOK at every picture yourself before showing it:

- one carousel slide and one reel frame: a two piece `concepts.json` (copy the shape from
  `$PLUGIN/modules/design/look-demo.mjs`) in a temp folder, then `fonts.mjs fetch`, `build.mjs`, `lint.mjs
  --no-cold-read` and `scripts/ig-render.mjs`, all with `--client <slug>`;
- one clip frame: `modules/studio/render.mjs <plan.edit.json> --still 1.4 --out frame.png --client <slug>` on a short
  clip of theirs (or the demo's stand in clip);
- one thumbnail: `modules/thumbnails/template.mjs --client <slug> --style <style> --person <cutout.png> --words
  "LINE ONE|LINE *TWO*"` for a template style; built in styles need a real video (`thumbs.mjs`).

`node "$PLUGIN/modules/design/look-demo.mjs" --starter <name>` renders all four for a starter in one go.

## Step 5: Revise until approved

Show the four samples together. Ask what to change. Change the files, render again, show again. Stop only when the
person says it is right. Nothing is posted or scheduled here, and no file outside the brand folder is changed.
