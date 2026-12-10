# The funnel method

What happens after a post goes out: a viewer comments a keyword, gets a DM with a link,
lands on a page on the brand's own site, leaves an email, and gets followed up. Every step
is counted, so the weekly report can say which post brought which people.

```
post (caption: "Comment PRICING") → comment → DM with a tracked link → /go/<id> → page → email → newsletter → follow up
```

The settings for one brand live in its `brand.yaml` (`lead_magnets:`, `funnel:`,
`newsletter:`); `modules/funnel/brand.fields.yaml` explains every field. Taste (how often a
caption may ask, which channels carry links) is a setting. The rules below are the method.

## 1. Lead magnets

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

## 2. Every link is tracked

Every link handed out is `<site>/go/<id>?src=<where>&kw=<KEYWORD>&post=<creative id>`. The
site's `/go` route logs the tap and sends the person on. Make them with `links.mjs`, never by
hand. `src` is one of: ig fb tt yt li x th dm bio blog email podcast tools event test.

If the site has no `/go` route yet, set `funnel.links: direct` and the scripts hand out the
landing page with UTM tags instead. Taps are then counted by the site's analytics, not here.

## 3. CTA form per channel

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

## 4. Rotation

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

## 5. Which post brought them (attribution)

A ManyChat flow cannot see which post fired it, so the scripts work it out each night:

- **exact**: the same Instagram user commented the keyword on a post within 72 hours before
  the DM.
- **inferred**: no matching comment, so the newest post that offered that keyword within
  the last 14 days. If two such posts went out within 24 hours of each other, it is none.
- **none**: nothing fits.

Taps by the same visitor on the same link within 10 minutes count once. Keyword comments
count the audience only: the brand's own handle and `funnel.test_users` are left out.

## 6. The 7 day check back

Seven days after a post goes out, `funnel-state.mjs ledger` writes one row per post under
`## Performance (7 day check back)` in the brand's ledger: views, keyword comments, DMs,
taps, emails. That is the number that decides whether a magnet stays in the rotation.

## 7. Nothing goes to a person without a yes

Any script that would message a real person (a DM, a tag that starts a flow, a newsletter
enrolment, a retry) first puts one card per message on a review page. Only the cards the
owner approved and submitted are sent, each one once, and only if it was not changed after
the approval. `--dry-run` shows what would happen and needs no keys.
