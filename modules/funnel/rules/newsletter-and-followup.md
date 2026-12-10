# Newsletter and visitor follow up

## The newsletter (Beehiiv)

- The site subscribes every email it collects, the moment it collects it, and tags it
  `magnet_<id>`. A failure marks the lead `error`; `newsletter.mjs retry` puts those on a
  review page and retries the approved ones, at most 5 tries each, then `gave_up`.
- A gated magnet can start its own Beehiiv automation (a short welcome series). Put the
  automation's id in the env file and its NAME in the magnet's `newsletter_automation_env`.
- Where the law asks for it, the site marks the lead `double_opt` and Beehiiv sends a
  confirm email first.
- Recipe for a welcome series: email 1 at once (the thing they asked for, one link), email 2
  two days later (the best related piece), email 3 five days later (the soft path to a
  conversation). Every link is tracked with `--src email`.

## Visitor follow up

People who left an email and then kept reading the site are told apart by what they read,
and each kind gets one short email series that fits.

1. **Visitor types** live in `<brand folder>/funnel/visitor-personas.json` (start from
   `modules/funnel/examples/visitor-personas.example.json`). Each type has a name, a plain
   description, the signals that mark it, the pages that mark it, a `rule` the weekly check
   uses, and its emails. The file says `approved: false` until the owner reads it.
2. **Plan** (`visitor-followup.mjs plan`, nightly or on demand): people whose last visit is
   at least 30 minutes old (so a visit is over), not already handled, not on an excluded
   domain, not a test address. Claude sorts each one into a type with a confidence; under
   the threshold (default 0.6) the person is left as unsure and is looked at again only after
   new visits. Each confident person becomes one card on a review page.
3. **Send** (`visitor-followup.mjs send --review <dir>`): only the approved, unchanged,
   unused cards, each enrolled once in its type's Beehiiv automation. Rejected cards are
   marked skipped and never come back.
4. **Weekly check** (`/visitors`): `visitors-refresh.mjs snapshot` counts how many people
   each type's rule catches over 30 days, what is new in what people read, and what was sent.
   Claude proposes edits to the types; the owner approves; only then does the personas file
   change.

The emails themselves are written once per type, in the brand's voice, and approved by the
owner (`"approved": true` in the personas file) before any plan runs for real. Each person's
card then shows the exact email again before it goes.
