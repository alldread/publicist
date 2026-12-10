# Looks: every brand its own

Every visual output (designed posts, carousels, word reels, clip captions and hooks, stage and long form frames,
slides, thumbnails) reads one brand look. Nothing assumes the built in designs: they are starter looks and editable
defaults. Changing a look never needs code. `/look <slug>` interviews the person, writes the look, renders samples
and revises until they approve.

## Where a look lives

| What | Where |
|---|---|
| The palette and the font families | `brand.yaml` `brand.colors`, `brand.fonts` (the only place; every module reads them) |
| The rules | `brand.yaml` `design:` (reel timing, reveal, flash, floors, safe zone) and `thumbnails:` (count, styles, payoff check, launch swap, rotation) |
| Everything else visual | `<brand>/look/look.yaml` and the files it names (`brand.look` points at the folder; default `look`; `starter:<name>` uses a starter as is) |

`look.yaml` may name a `starter:`; its own fields override the starter's. Code: `modules/design/look.mjs`
(`lookOf`, `lookProblems`). Older brand files that still keep `design.looks`, `design.custom_look`,
`design.emphasis`, `thumbnails.fonts` or `thumbnails.bar_color` keep working; the look file wins when both exist.

## look.yaml fields

| Field | Read by | Meaning |
|---|---|---|
| `type` | designed posts | `hook`, `big`, `second`, `item` (px on a 1080 wide canvas), `weight`, `tracking` (em), `case` (upper or none). CSS tokens `--type-*`. |
| `radius` | posts, thumbnails | corner radius in px (`--radius`) |
| `posts.looks` | designed posts | the post looks this brand uses: built in names and/or `brand` |
| `posts.css` | designed posts | the brand post look, rules scoped under `.look-brand`, tokens only |
| `posts.ground`, `posts.emphasis` | designed posts | default ground of the brand look (dark, light, accent); how the payoff is marked (bar, marker, color, underline) |
| `posts.templates` | designed posts | `name: file.html`; a unit with `template: name` is drawn from it. Slots: `{{kicker}}`, `{{lines}}`, `{{band}}`, `{{picture}}` |
| `captions` | clips | `font` (a `brand.fonts` role or a family), `weight`, `case`, `per_group` |
| `hook` | clips | `font`, `weight`, `case`, `bg` (gradient, none, band, box-white, box-black, box-gold, box-paper), `pos` (top, mid, center; bg and pos apply to full frame and card clips), `accent_italic` |
| `frames` | clips | `name: { base: fullframe or bars or coaching or card, hook: {...}, captions: {...} }`; name one in `clips.frame_vertical` or `clips.frame_16x9` |
| `stages` | fast edit clips, long form | `name: { kind: set, cards: ink, set: picture.jpg }` or `drawn: { wall, floor, light }` (colour roles or hex); merged over the built in sets; name one in `long_form.look` or a stage plan's `preset` |
| `thumbnails.fonts`, `thumbnails.bar` | thumbnails | the drawn styles' fonts; the research bar colour (a role or hex) |
| `thumbnails.styles` | thumbnails | `name: { css: file.css, template: file.html, background: painted or none or picture, case: upper or sentence }`: rendered with Playwright from the real cutout and the idea's words; list it in `thumbnails.styles` of brand.yaml |

A thumbnail template's slots: `{{background}}`, `{{panel}}`, `{{person}}`, `{{words}}`, `{{logo}}`. Without a
template the same parts are laid out in that order; the CSS styles `.thumb`, `.panel`, `.person`, `.words`, `.ln`,
`.pay` (the payoff words) and `.logo` with the tokens `--ink`, `--paper`, `--light`, `--accent`, `--accent-soft`,
`--card`, `--bar`, `--radius`, `--font-display`, `--font-text`.

## Starter looks

`modules/design/starters/<name>/`. Each has an `about` line and a `suggest:` block (palette, fonts and rules that
`/look` copies into brand.yaml when the person has none).

| Starter | One line |
|---|---|
| `house` | Bold and high contrast: heavy display type, the payoff on a solid accent bar, six thumbnails (three scenes, three research boards). The defaults everything falls back to. |
| `bright` | Bright and minimal: white grounds, one strong colour, medium weight sentence case, rounded corners, hooks in a paper box, three thumbnails on a clean card. |

## Built in pieces (usable from any look)

| Kind | Name | One line |
|---|---|---|
| Post look | `poster` | Blunt and modern: one heavy display face, the payoff on a solid bar, a big real picture. |
| Post look | `sheet` | A printed sheet: a short tab, hairlines, figures set like a ledger, the payoff under a marker. |
| Post look | `quiet` | Editorial: large type at a normal weight, wide margins, only the payoff in the accent. |
| Stage set | `studio` | A warm wood panelled studio with two soft lights; cards on the set. |
| Stage set | `loft` | A window wall at dusk; dark ink cards. |
| Stage set | `gallery` | A pale gallery wall with a ledge; split paper cards. |
| Clip frame | `fullframe` | Vertical footage edge to edge, the hook mid frame over a soft gradient, big captions. |
| Clip frame | `bars` | Wide footage between black bars, the hook above, captions below. |
| Clip frame | `coaching` | The face cropped on top, a panel with the hook below. |
| Clip frame | `card` | The framed podcast card with the show label. |
| Thumbnail | `scene` | Huge words left, a dramatic scene behind, the speaker large on the right with a glow. |
| Thumbnail | `board` | The lesson on a whiteboard, two or three lowercase words on a coloured bar, the speaker over the bar. |
| Thumbnail | `proof` | One surprising sum on a white card. |
| Thumbnail | `list` | A numbered list where only the first line can be read. |

## Defaults a brand can change

| Default | Setting |
|---|---|
| Six thumbnails, three scene looks then board, proof, list | `thumbnails.count`, `thumbnails.styles` |
| Every thumbnail and the launch title paid off in the first 45 seconds | `thumbnails.payoff_check`, `thumbnails.intro_seconds` |
| The launch hour swap | `thumbnails.launch_swap`, `publish.youtube.launch_swap_minutes` |
| The kept look rotates over board, list, proof | `thumbnails.keep_styles` (empty: no rotation) |
| Reels: hook typing at frame 0, one word at a time, accent flash | `design.reels.lead_words`, `reveal` (word or line), `flash` |
| Reels: timing, length, safe zone | `design.reels.word_ms`, `hook_word_ms`, `seconds`, `safe_zone` |

## Try it

```bash
node "$PLUGIN/modules/design/look-demo.mjs" --starter bright --out /tmp/look-bright
```

Makes a throwaway brand from the example brand in that folder and renders a still, two carousel slides, a reel
cover and frame, a clip frame (the studio) and a template thumbnail from a stand in cutout. Nothing lands in the repo.
