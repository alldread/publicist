# The funnel

A post only matters if it brings people somewhere. The funnel is what happens after a post
goes out: a viewer comments a keyword ("Comment PRICING"), gets a DM with a link, lands on a
page on your client's own site, leaves an email, and gets a short, fitting follow up. This
module runs that loop and counts every step, so each week you can say which post brought in
which people, and which free offer is worth keeping.

```
post → keyword comment → DM with a tracked link → page on the site → email → newsletter → follow up
```

## What it does

1. **Tracked links.** Every link handed out (in a DM, a bio, a YouTube description, an
   email) is `https://<site>/go/<id>?src=<where>&kw=<KEYWORD>&post=<post>`, made by one
   script so the same link is always the same text. The site logs the tap and sends the
   person on. No `/go` route on the site yet? Switch to plain links with UTM tags.
2. **Keyword DMs (ManyChat).** One ManyChat flow per free offer answers the keyword comment
   with a DM and the link. The scripts check the account, create the tags and fields the
   flows use, record each flow's id, and tell you which keyword has no flow yet (so a caption
   never offers something nobody answers).
3. **Instagram numbers.** Each night: views, reach, saves, shares and follows per post for
   its first two weeks; every comment, with the keyword ones counted (your client's own
   comments and test accounts never count); and the account's daily numbers.
4. **Which post did it.** A DM cannot tell which post fired it, so each night the scripts
   work it out: the same person commented the keyword on a post in the 72 hours before
   (exact), or the newest post that offered that keyword in the last 14 days (inferred), or
   none when two posts are too close to tell apart.
5. **The report.** Last 7 and 30 days per offer and per source, what is new since the last
   check, a 7 day check back row per post in the client's ledger, a check that every link
   still answers, and an alert when keyword comments come in but no DMs go out (ManyChat has
   stopped).
6. **The newsletter (Beehiiv).** The site subscribes each email as it comes in. The ones
   that failed are retried, after your OK, up to five times.
7. **Visitor follow up.** People who gave an email and kept reading are sorted into visitor
   types (a reader, someone weighing a call, a podcast listener) by Claude, and each type
   gets one short email series. Twice a month `/visitors` checks the types against the
   numbers and proposes changes.

**Nothing reaches a person without a yes.** Every DM, tag, newsletter retry and follow up
email first goes on a review page, one card each. Only the cards you approve and submit are
sent, each one once, and only if nothing about it changed after you approved it. Every
script also has `--dry-run`, which needs no keys and sends nothing.

The method (how to pick keywords, which form a call to action takes on each channel, how
often a caption may ask) is in `modules/funnel/rules/funnel-method.md`. The ManyChat build
recipe is `rules/manychat-flows.md`; the newsletter and visitor types are in
`rules/newsletter-and-followup.md`.

## What it needs

Every part is optional and turns on when its key is in `~/.config/social-machine/.env`.
The key names are in `modules/funnel/env.example`. Prices change; check each pricing page.

| Part | Turns on | Where to get it | Rough cost |
|---|---|---|---|
| ManyChat Pro | Keyword DMs, the flow checks, test sends | manychat.com, Settings, API | From about 15 dollars a month, rising with contacts |
| Beehiiv | Subscribes, retries, follow up automations | beehiiv.com, Settings, Integrations, API | Free plan to start; the API and automations need a paid plan (about 40 to 50 dollars a month) |
| Instagram Graph API | Post numbers, comments, account numbers | A business or creator account linked to a Facebook page, and a Meta developer app | Free |
| PostHog | Click evidence for visitor follow up | posthog.com, a personal API key | Free tier covers most small sites |
| Supabase (optional) | One shared database the site and the scripts both use | supabase.com | Free tier is enough to start |
| Claude Code | Sorting visitors, the twice a month check | Your Claude sign in | Part of your Claude plan |

**The site.** The counting needs the client's site to do four small things. If you build or
maintain the site, add them; `modules/funnel/schema.sql` has the tables:

- a `/go/<id>` route that writes a row to `funnel_clicks` and redirects to the page (and
  `/go/<id>/out` to an outside page);
- a page view beacon that writes `funnel_pageviews` with a first party visitor id;
- a receiver for ManyChat's External Request that writes `funnel_dm_events`;
- email forms that write `funnel_leads` (and a contact form that writes `funnel_inquiries`),
  then subscribe the email in Beehiiv.

Without Supabase the scripts keep their own tables (Instagram numbers, posts, the ledger) as
local files, and the site's tables are empty unless you import an export
(`db.mjs import <table> <rows.json>`). The report says so in plain words.

## How to run it

In Claude Code:

- `/funnel <client> setup` walks through what is set up and what is missing, in order.
- `/funnel <client>` gives the report.
- `/funnel <client> links` mints links for captions, bios and emails.
- `/funnel <client> retry` puts failed newsletter subscribes on a review page.
- `/funnel <client> test` runs every step as a dry run.
- `/visitors <client> setup` writes the visitor types with you; `/visitors <client>` is the
  twice a month check.

The nightly jobs are plain scripts. The plugin installs no schedule; add them to your own
(cron, launchd or a CI job):

```
bash modules/funnel/funnel-run.sh <client>              # once a day: Instagram, attribution, report
bash modules/funnel/visitor-followup-run.sh <client>    # once a day: plans follow ups, sends nothing
bash modules/funnel/visitors-refresh-run.sh <client>    # the 1st and 15th: the visitor type check
```

Sending after a review page is always a separate, deliberate command, for example
`node modules/funnel/visitor-followup.mjs send --review <dir> --client <client>`.

## What to check by eye

- **The registry.** `links.mjs --list` prints no problems. Every keyword is one brand word
  nobody types by accident.
- **A real DM.** Comment the keyword from a test account (listed in `funnel.test_users`) on
  a live post. The DM arrives, the button opens the right page, and the test shows in the
  next report as a test, not as a real person.
- **Captions.** An Instagram caption offers the keyword only, never a URL; other channels
  carry the tracked link; never two keyword posts in a row.
- **The report.** The 7 day numbers look like what you saw in the ManyChat and Instagram
  apps. Keyword comments with zero DMs means a flow is off.
- **Every review page.** Read each card before you approve it: the person (masked), what
  would be sent, and why. Reject anything that would feel like spam.
- **Follow up emails.** In the brand's voice, one link, nothing invented, nothing that says
  which pages the person read.
