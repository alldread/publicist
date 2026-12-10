# Funnel rules

## The funnel method

What happens after a post goes out: a viewer comments a keyword, gets a DM with a link,
lands on a page on the brand's own site, leaves an email, and gets followed up. Every step
is counted, so the weekly report can say which post brought which people.

```
post (caption: "Comment PRICING") → comment → DM with a tracked link → /go/<id> → page → email → newsletter → follow up
```

The settings for one brand live in its `brand.yaml` (`lead_magnets:`, `funnel:`,
`newsletter:`); `projects/example/brand.yaml` explains every field. Taste (how often a
caption may ask, which channels carry links) is a setting. The rules below are the method.

### 1. Lead magnets

A lead magnet is anything handed out in exchange for attention: an episode, a guide, a free
tool, the newsletter. Each one has:

- an `id` (lowercase letters, numbers and dashes). It becomes the `/go/<id>` link and the
  ManyChat tag `kw_<id>`. Never rename one that has gone out; old links would break.
- a `keyword`: ONE brand word, uppercase, 3 to 30 letters or numbers. ManyChat matches
  "contains", so a generic word (episode, tool, score, link, send, call, ready) would fire on
  ordinary comments. `links.mjs --list` refuses those.
- a `landing_url` on the brand's own site (or a `dest` outside it, for a tool that lives
  elsewhere).
- two or three `cta_lines`, rotated one per post.

Links that are not magnets (a contact page, the bio link) go in `funnel.link_only`.

### 2. Every link is tracked

Every link handed out is `<site>/go/<id>?src=<where>&kw=<KEYWORD>&post=<creative id>`. The
site's `/go` route logs the tap and sends the person on. Make them with `links.mjs`, never by
hand. `src` is one of: ig fb tt yt li x th dm bio blog email podcast tools event test.

If the site has no `/go` route yet, set `funnel.links: direct` and the scripts hand out the
landing page with UTM tags instead. Taps are then counted by the site's analytics, not here.

### 3. CTA form per channel

One sentence after the body of the caption, before any hashtags. It rotates through the
magnet's `cta_lines`.

| Channel | Form |
|---|---|
| Instagram caption | the keyword only, no URL ("Comment PRICING and ...") |
| Instagram first comment | the same line |
| Facebook, LinkedIn, Threads, X | the tracked URL (`--src fb`, `li`, `th`, `x`) |
| TikTok | say the page out loud, no link (links in TikTok captions do not click) |
| YouTube Shorts | the tracked URL as the last line of the description (`--src yt`) |
| YouTube long form | the description's links, each with `--src yt --post script:<slug>` |
| Blog footer | tracked links with `--src blog --post blog:<slug>` |
| Bios | one link each: `/go/bio?src=ig`, `/go/bio?src=tt` |
| Newsletter emails | tracked links with `--src email` |
| ManyChat DM | static per flow: `links.mjs --all-dm` prints them |

Captions only ever offer a keyword. A call, a consult or a sales page is never pitched in a
caption; the soft path to a conversation lives in the DM follow up and the emails.

### 4. Rotation

Asking too often wears the audience out. The limits are brand settings
(`funnel.rotation`), with these defaults:

1. At most `max_keyword_posts_per_week` (default 1) keyword posts a calendar week, not
   counting the magnets in `always_allowed` (for example a podcast clip may always offer the
   podcast).
2. Never two keyword posts back to back.
3. Never a keyword on a silent or purely visual post.
4. Never a stretch: if the magnet does not follow from the post's own point, leave it off.
5. Magnets the rotation dropped are listed in the week's wrap up, so nothing disappears
   silently.
6. Never offer a keyword that has no live ManyChat flow (`manychat.mjs flows` shows which
   are missing). Nobody would answer.

### 5. Which post brought them (attribution)

A ManyChat flow cannot see which post fired it, so the scripts work it out each night:

- **exact**: the same Instagram user commented the keyword on a post within 72 hours before
  the DM.
- **inferred**: no matching comment, so the newest post that offered that keyword within
  the last 14 days. If two such posts went out within 24 hours of each other, it is none.
- **none**: nothing fits.

Taps by the same visitor on the same link within 10 minutes count once. Keyword comments
count the audience only: the brand's own handle and `funnel.test_users` are left out.

### 6. The 7 day check back

Seven days after a post goes out, `funnel-state.mjs ledger` writes one row per post under
`## Performance (7 day check back)` in the brand's ledger: views, keyword comments, DMs,
taps, emails. That is the number that decides whether a magnet stays in the rotation.

### 7. Nothing goes to a person without a yes

Any script that would message a real person (a DM, a tag that starts a flow, a newsletter
enrolment, a retry) first puts one card per message on a review page. Only the cards the
owner approved and submitted are sent, each one once, and only if it was not changed after
the approval. `--dry-run` shows what would happen and needs no keys.

## ManyChat flow recipe

ManyChat's API cannot create flows, triggers or keywords. Build them in the ManyChat editor
(by hand, or with a browser helper while the owner is logged in). Build one flow per keyword
magnet, named `<flow_prefix> <KEYWORD>` (the prefix is `funnel.manychat.flow_prefix`,
default `SM`), then run `manychat.mjs flows` so the scripts learn each flow's id.

### Facts that shape the recipe

- A flow cannot see which post fired it. That is why the scripts attribute DMs at night
  (see The funnel method above, section 5).
- Comment triggers fire once per user per post, and only for comments made after the flow
  is live.
- Keyword matching is "contains". Never add a generic word as a trigger.
- The first DM needs a regular button, not a link button. The tap opens Instagram's 24 hour
  messaging window; a link tap does not, so a link in the first DM ends the conversation.
- Nothing can be sent outside that 24 hour window, so the follow up is a 20 hour Smart Delay,
  not a day later.
- External Request and the API need ManyChat Pro.

### The brand's two DM rules (settings, defaults shown)

- `funnel.manychat.dm_voice: brand` writes the DMs as the brand or the team ("Here is the
  worksheet"), never in the first person as if the creator were typing. Set `first_person`
  only if the creator truly wants that and has said so.
- `funnel.manychat.follow_ask: caption_only` asks the person to follow only when the post's
  caption asked for the follow. Asking first when the caption did not feels like bait and
  switch. `always` and `never` are the other values.

### One flow, step by step

1. **Trigger.** Instagram, Post or Reel Comments, All posts and reels, "Comments containing
   specific words", the magnet's keyword plus its `keywords` list. If the editor offers an
   exclude list, add `unsubscribe` and `stop`.
2. **Public reply** (set to rotate): two or three short lines such as "Sent, check your
   messages."
3. **Opening DM**: one sentence that names the thing, and a regular button ("Send it").
4. **External Request `dm_sent`** on the button tap: POST to the site's ManyChat receiver
   (for example `<site>/api/mc`) with a shared secret header the site checks. Body:
   `{"step":"dm_sent","keyword":"PRICING","magnet":"pricing","user_id":"{{user_id}}","ig_username":"{{ig_username}}"}`
5. **Follow ask**, only when the rule above says so. Use the "Is follower" condition when
   it exists; followers get the tag `followed` and skip the ask.
6. **Link message** with an "Open website" button whose URL comes from
   `node links.mjs --all-dm --client <slug>` (it ends in `&mc={{user_id}}`, which ManyChat
   fills in). Then External Request `link_sent` with the same body and `"follow":"yes"` or
   `"no"`.
7. **Gated magnets only** (`gated: true`): a Data Collection block that asks for the email
   (reply type Email, opt in on, retry 3 times). Its reply posts to the site, which saves the
   lead and subscribes it to the newsletter, and answers with an unlock link the flow saves in
   the custom field `dm_unlock_url`. If the field is empty, fall back to the plain link.
8. **Actions**: tag `kw_<id>`, set `last_magnet` = `<id>`, `last_keyword` = `<KEYWORD>`,
   `magnet_count` + 1.
9. **Then** Smart Delay 20 hours, then Start Flow `<flow_prefix> FOLLOWUP` (one shared
   follow up flow: skip if the tag `soft_invite_sent` is there; otherwise one short question,
   and a soft invitation to the next step; add `soft_invite_sent` and post `invite_sent`).
10. Set the flow **Live**. Test it from an account listed in `funnel.test_users`, so every
    row it makes is marked as a test.

`manychat.mjs setup` creates the tags (`kw_<id>`, `optin_<id>`, `followed`, `qualified`,
`soft_invite_sent`) and the custom fields (`last_magnet`, `last_keyword`, `magnet_count`,
`site_email`, `last_follow`, `dm_unlock_url`) the recipe uses.

### Copy

Every line a person reads in a DM goes through the brand's voice file and the owner's
approval before the flow goes live. Short, plain, no hype, no long dashes.

## Newsletter and visitor follow up

### The newsletter (Beehiiv)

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

### Visitor follow up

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
