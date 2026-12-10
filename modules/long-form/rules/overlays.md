# The graphics draft: the method

Code: `overlays.mjs`, rules and checks in `lib/overlay-rules.mjs` (`LIMITS`, `GAP`, `buildOverlayPrompt`,
`checkOverlays`). Tests: `tests/overlay-rules.test.mjs`. Turned on by `long_form.overlays: auto` in brand.yaml.

One headless Claude call places the overlays on word numbers; code checks every limit and the spacing and sends the
problems back (three tries). Nothing is drawn that the speaker does not say.

| Kind | What it is | How many |
|---|---|---|
| hook | the cold open typed out behind the speaker's head, from word 0 to where the opening thought ends (2 to 30 s) | exactly one |
| define | a jargon word on its first use: term up to 18 characters, meaning up to 110 | 3 to 7 |
| line | the quotable line of a section, up to 56 characters, the last 1 to 3 words underlined | 3 to 5 |
| phone | an everyday example that is a list of interruptions, as notifications with a counter (3 to 6 items) | at most one |
| map | where the speaker announces the parts ("three steps"): 2 to 5 rows, labels up to 8 characters | at most two, never repeating a slide |

## Spacing

- Never two overlays at once; 6 s from one's end to the next one's start.
- 4 s of room around the speaker's own slides; a map never repeats a list a slide already shows.
- A card that lands while one of the second layer's graphics is up is dropped.
- A typed side card holds 18 characters; longer text is refused by the check, never cut silently at render.

## Brand settings

- `long_form.drop_card_kinds` (default `[type]`): planner card kinds a brand never wants.
- The house rules from `voice.house_rules` and `long_form.no_dashes` go into the prompt and the check (no dashes when
  the brand says so).
- `long_form.avoid_topics`: stories the planner must never keep.
