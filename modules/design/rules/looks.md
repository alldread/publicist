# Looks

A look is a type system and a way of marking the payoff. Every look reads its colours and fonts
from the brand's tokens, so the same look in two brands is two different posts. A brand lists the
looks it uses in `design.looks`; a piece picks one with `look:` (default: the first).

| Look | Character | Default ground | Payoff |
|---|---|---|---|
| `poster` | Blunt and modern. One heavy display face hung off one left edge, a real picture cropped big. The accent is a surface: the payoff bar, the number band, the split half. | dark | bar |
| `sheet` | A printed sheet. The display face speaks (statements, big figures); the label face counts (labels, rows). A short tab and hairlines open a ledger. | light | marker |
| `quiet` | Editorial. Large display type at a normal weight, wide margins, the payoff in the accent and nothing else coloured. For reflective posts. | light | color |

Grounds: `dark` (ink), `light` (paper), `accent`. Emphasis: `bar`, `marker`, `color`, `underline`
(`design.emphasis` or a piece's `emphasis:` overrides the look's own).

## One batch, one system

A carousel keeps one look and one ground across its slides. A batch may mix looks between
pieces, but the feed should still read as one brand: two looks per batch is plenty.

## Defining a brand look

When the three looks are not the brand, write one:

1. Make a CSS file in the brand folder, for example `look.css`, and set `design.custom_look: look.css`
   and add `brand` to `design.looks`.
2. Scope every rule under `.look-brand` and use only the tokens: `var(--ink)`, `var(--paper)`,
   `var(--light)`, `var(--accent)`, `var(--accent-soft)`, `var(--font-display)`,
   `var(--font-label)`, `var(--font-text)`. A literal colour fails the lint.
3. Start from `looks/poster.css` (it is short) and change the weights, the spacing, the kicker and
   the stack alignment. Keep `.stack`, `.hook`, `.ln` and `.pay`: the fitting and the checks rely
   on them.
4. Render two or three stills in the new look next to an existing one and let the owner pick
   before building a whole batch.

Pick colours with a reason: the brand's own, or a tested combination. Check contrast: the lint
fails text colours that read under `design.min_contrast` (4.5:1) on their ground.
