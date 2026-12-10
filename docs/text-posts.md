# Text posts (LinkedIn, X and Threads)

The text posts module puts the client's approved written posts on LinkedIn, X and Threads on the
calendar through Buffer. It knows what each platform rewards right now (long stories and
document decks on LinkedIn, short sharp posts on X), checks every post against those rules before
anyone reviews it, and books only what the owner approved on the review page.

## What it does

1. **Checks** every card: the right length for its kind, no hashtags, no "reply below" bait, no
   long dashes, the client's banned phrases, a named source for the words, tracked links to the
   client's own site, decks of the right length, videos of the right shape.
2. **Plans** the calendar from the client's settings: by default LinkedIn once a day Monday to
   Thursday at 12:30, X up to three a day Monday to Saturday, Threads off. It skips slots already
   taken in Buffer, never stacks two videos on a day, and holds a link post until the thing it
   links to is out.
3. **Dry runs** every post: builds the exact Buffer request and checks it, without keys if need be.
4. **Books** them for real, only with the review page's signed approval and only after a clean dry
   run of the same plan. If it stops halfway, running it again books only what is missing.

## Kinds of post

LinkedIn: `li-text` (a long story), `li-image` (one tall picture), `li-doc` (a 7 to 10 page deck),
`li-video` (wide, three minutes or more). X: `x-text`, `x-story` (one long post, needs Premium),
`x-thread` (a chain), `x-image`, `x-video`, `x-link`, `x-quote`. Threads: `th-text`, `th-image`,
`th-thread`. What each is for, and how often, is in `modules/text-posts/rules/text-posts.md`.

## What it needs

- Buffer with the LinkedIn, X and (if used) Threads channels connected.
- In the env file: `BUFFER_API_KEY`, `BUFFER_ORG_ID`, the channel ids (named in `brand.yaml`
  under `channels`), and Supabase storage for pictures, decks and videos (Buffer only takes links).
  The full list is in `modules/text-posts/env.example`. Checking, planning and dry runs need none.

## Settings

A `text_posts:` block in `brand.yaml`: which platforms are on, the days, times and how many a day
and a week, the character limits, whether X has Premium, and the rules. Every field and its default
is in `modules/text-posts/brand.fields.yaml`.

## The commands

    node modules/text-posts/push.mjs check <gate> --client <slug>
    node modules/text-posts/push.mjs plan  <gate> --client <slug>
    node modules/text-posts/push.mjs dry   <gate> --client <slug>
    node modules/text-posts/push.mjs real  <gate> --client <slug>

Or ask in plain words with `/posts`.
