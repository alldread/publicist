# ManyChat flow recipe

ManyChat's API cannot create flows, triggers or keywords. Build them in the ManyChat editor
(by hand, or with a browser helper while the owner is logged in). Build one flow per keyword
magnet, named `<flow_prefix> <KEYWORD>` (the prefix is `funnel.manychat.flow_prefix`,
default `SM`), then run `manychat.mjs flows` so the scripts learn each flow's id.

## Facts that shape the recipe

- A flow cannot see which post fired it. That is why the scripts attribute DMs at night
  (see funnel-method.md, section 5).
- Comment triggers fire once per user per post, and only for comments made after the flow
  is live.
- Keyword matching is "contains". Never add a generic word as a trigger.
- The first DM needs a regular button, not a link button. The tap opens Instagram's 24 hour
  messaging window; a link tap does not, so a link in the first DM ends the conversation.
- Nothing can be sent outside that 24 hour window, so the follow up is a 20 hour Smart Delay,
  not a day later.
- External Request and the API need ManyChat Pro.

## The brand's two DM rules (settings, defaults shown)

- `funnel.manychat.dm_voice: brand` writes the DMs as the brand or the team ("Here is the
  worksheet"), never in the first person as if the creator were typing. Set `first_person`
  only if the creator truly wants that and has said so.
- `funnel.manychat.follow_ask: caption_only` asks the person to follow only when the post's
  caption asked for the follow. Asking first when the caption did not feels like bait and
  switch. `always` and `never` are the other values.

## One flow, step by step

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

## Copy

Every line a person reads in a DM goes through the brand's voice file and the owner's
approval before the flow goes live. Short, plain, no hype, no long dashes.
