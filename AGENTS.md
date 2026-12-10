# AGENTS.md

For the AI that installs Publicist and joins it to the systems a person already has. Read this
first, then `docs/integrate.md` for the full contracts. Humans start at `README.md`.

## What it is

A Claude Code plugin that runs one brand's social content week: research, Gate 1 (pick
directions in the browser), clips and designed posts, Gate 2 (approve finished creatives in the
browser), scheduling. It does not do email, ads, stories or dubbing: those stay in the person's
own tools. Connect them; do not rebuild them here.

## Layout

| Path | Holds |
|---|---|
| `commands/*.md` | the slash commands (`/social-setup`, `/social-week`, `/clip`, `/posts`, ...) |
| `rules.md` | the method in plain words |
| `lib/env.mjs` | settings, keys, brand loading, clock, Supabase helpers |
| `lib/plugs.mjs` | the plug loader (module and command plugs) |
| `lib/notify.mjs` | alerts |
| `modules/<name>/` | one feature each, with `rules.md`, `tests/`, and `docs/<name>.md` |
| `modules/publish/approval.mjs` | the signed approval stamp |
| `modules/publish/connect.mjs` | manifest, export, hooks, custom hosting |
| `scripts/` | the week pipeline: `gate.mjs`, `review-server.mjs`, `week-push.mjs`, `buffer-push.mjs`, `export-week.mjs`, `doctor.mjs` |
| `projects/example/` | a complete sample brand (invented) |

## Settings and keys

- One folder per brand: `~/PublicistHome/projects/<slug>/` (`PUBLICIST_HOME` moves it). It holds
  `brand.yaml`, `voice.md`, `ledger.md`, `research/`, `catalogs/`, `weeks/`.
- Keys live only in `~/.config/publicist/.env` (`PUBLICIST_ENV` moves it). `.env.example` lists
  every name. A `brand.yaml` field ending `_env` holds the NAME of a variable, never a value.
- Cache: `~/.cache/publicist/<slug>/` (`PUBLICIST_CACHE_DIR`).
- The stamp key: `~/.config/publicist/review-stamp.key` (`PUBLICIST_STAMP_KEY_FILE`).
- `node scripts/doctor.mjs --client <slug>` checks tools, keys (by name), the brand, plugs and hooks.

## Module switches

`brand.yaml` `modules:` turns each part on (`true`) or off. An off part never runs, books or
asks for a key. Full list in `projects/example/brand.yaml`. Connections sit under
`connections:`; when absent, the built ins (Buffer, Beehiiv, Supabase, OpenAI or Groq Whisper)
behave exactly as before.

## Data contracts

**Gate `data.json`** (written by the pipeline, shown on the page). Gate 2 has `"mode": "creative"`
and `creatives: [{ id, kind, caption, assets[], fullFile?, variants[]?, duration?, ytTitle?, magnet?, proposedSlot? }]`.
`kind` is `clip`, `reel`, `ig-carousel`, `ig-image`, or one posted by its own tool
(`long-video`, `episode`, `recut`, `li-*`, `x-*`, `th-*`).

**`selections.json`** (written only by the page's Submit):
`{ approved: [{ id, caption?, channel?, magnet?, time?, pick?, note? }], rejected: [id], fixes: [{ id, note }], _submitted: stamp }`.

**The stamp** `_submitted: { at, via: "review-server", data: sha256(data.json), files: { <id>: { <path>: sha256 } }, sig }`.
`sig` is an HMAC over the picks and the rest of the stamp with the local key. `stamp_id` (used in
manifests and hooks) is the first 16 hex of `sha256(sig)`. Check one:
`node modules/publish/approval.mjs check <gate> [<id>]`.

**The manifest** `export/manifest.json` from `node scripts/export-week.mjs <gate> --client <slug>`:
every approved item with files, captions per channel, time, kind and `approval_stamp_id`.
JSON schema: `docs/integrate.md`.

**Hook payloads** `{ event, client, week, at, stamp_id, entry }` where `entry` is the manifest
item (plus `posts` once booked); `week_done` carries `manifest` instead. Events: `approved`,
`scheduled`, `published`, `week_done`.

**Plug interfaces**

| Kind | Must export | May export | Returns |
|---|---|---|---|
| `posting` | `post(item)` | `queue({ channel, channel_id, from, to, statuses })` | `{ ok, id, url?, published? }`; queue: `[{ id, status, dueAt }]` |
| `newsletter` | `subscribe({ email, magnet, source, landing, welcome_email, double_opt, automations, tags })`, `enroll({ email, automation, tags })` | `live({ automations })`, `check()` | `{ ok, id?, status? }`; live: `[ids]` |
| `storage` | `put({ file, key, mime, bytes })` | | `{ url }` |
| `transcription` | `transcribe({ file, media, language, prompt })` | | `[{ start, end, text }]` |

The posting `item`: `{ id, client, gate, stamp_id, kind, channel, channel_id, type, mode, when, text, title, first_comment, files, media_urls }`.
Any failure: return `{ ok: false, why }` or throw. Notify is set with `PUBLICIST_NOTIFY_CMD`
(gets `SM_TITLE`, `SM_BODY`, `SM_URL`, `SM_KIND`).

## Writing a plug for a tool they already use

1. Put a file in the brand folder (or anywhere) that exports the contract.
2. Name it in `brand.yaml`. Keys it needs go in the env file; read them from `process.env`
   (loaded for you). Extra keys on the spec arrive as `ctx.options`.
3. Run `node scripts/doctor.mjs --client <slug>`: it loads the plug and lists what it exports.
4. Dry run (below), then one real item.

A complete posting plug that hands each approved post to a webhook (Make, n8n, Zapier, their
own server):

```js
export async function post(item, ctx) {
  const res = await fetch(process.env[ctx.options.url_env], {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(item),
  });
  if (!res.ok) return { ok: false, why: `HTTP ${res.status}` };
  const j = await res.json().catch(() => ({}));
  return { ok: true, id: j.id || null };
}
```

```yaml
connections:
  posting: { module: plugs/webhook-poster.mjs, url_env: POSTER_URL_ACME, host: true }
```

`host: true` uploads local files first (Supabase, or `connections.storage`) and fills
`item.media_urls`. The same shape as a shell command: `posting: { command: "my-cli post" }`
reads the item as JSON on stdin and prints `{"ok":true,"id":"..."}`.

For a plain notification of what happened, a hook is simpler than a plug:
`connections.hooks.scheduled: { url_env: HOOK_URL_ACME, secret_env: HOOK_SECRET_ACME }`.

## Testing with dry runs

Nothing below posts, uploads or sends.

```
node scripts/doctor.mjs --client <slug>
node scripts/week-push.mjs plan <gate> --client <slug>         # the calendar
node scripts/week-push.mjs dry  <gate> --client <slug>         # every post checked; plugs not called
node scripts/buffer-push.mjs ... --dry-run                     # one item as the plug would receive it
node scripts/export-week.mjs <gate> --client <slug> --dry-run  # the manifest and approved payloads
node modules/publish/connect.mjs fire <event> <gate> --client <slug> --dry-run
node modules/funnel/newsletter.mjs check --client <slug> --dry-run
npm test                                                       # offline, no keys
```

A real run needs `week-push.mjs dry` of the exact same plan first, then `week-push.mjs real`.

## Safety rules (never bypass)

- Nothing goes out without the Gate 2 page's signed stamp. Never write or edit
  `selections.json`, never hand compute a stamp, never edit `data.json` or an approved file after
  Submit. A changed item goes back through the page.
- A posting plug refuses `--allow-chat-approval`. Hooks fire only for stamped items.
- Never put a key, token, id or webhook address in `brand.yaml`, a plug file, this repository or a
  chat. Use `*_env` names and the env file. `node scripts/check-clean.mjs` must print CLEAN.
- Never put the review page on the open internet; it has no sign in.
- Run `npm test` after any change; it must keep 0 failures.
