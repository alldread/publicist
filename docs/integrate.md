# Integrating Publicist with the tools you already use

Publicist does research, editing, the two review gates and scheduling. Everything around that
(email, ads, a CRM, a different scheduler, a dashboard) stays in the tools the person already
has. This page is the contract for joining them: plugs, the export bundle and event hooks.

Nothing here changes a brand that does not use it. With no `connections:` block in
`brand.yaml`, Buffer, Beehiiv, Supabase and the built in transcription run exactly as before.

## The one rule

Every plug call and every hook that hands an item outward runs after the signed approval stamp
check (`modules/publish/approval.mjs`): the item must be approved on the Gate 2 page, the page's
`data.json` unchanged since Submit, and every file byte for byte the one the reviewer saw. A
plug never sees a rejected, unreviewed or edited item. `--allow-chat-approval` is refused
whenever a posting plug is named. Transcription is the one plug that runs before review: it
turns raw recordings into text and publishes nothing.

## Plugs

Each plug is named in `brand.yaml` under `connections.<kind>` in one of three forms:

```yaml
connections:
  posting: buffer                                  # a built in name
  newsletter: { module: plugs/kit.mjs }            # a file (relative to the brand folder, ~ or absolute)
  storage: { command: "my-uploader --json" }       # any shell command
```

Any other key on the object (`host`, `list_id`, `timeout_s`) is passed to the plug as `options`.

**A module plug** exports the functions of its contract (named exports or a default object).
Each is called as `fn(payload, ctx)`, where `ctx.options` holds the extra keys. It returns a
value or a promise.

**A command plug** is run with `/bin/sh -c`. It gets the payload as JSON on stdin and these
variables: `PUBLICIST_PLUG` (the kind), `PUBLICIST_OP` (the function name), `PUBLICIST_PLUG_OPTIONS`
(JSON), plus every key in the env file. It prints one JSON object (or array) as its last line
of stdout. Exit 0 means success; anything else is a failure, with the last stderr line as the
reason. `timeout_s` defaults to 300.

A result of `{ "ok": false, "why": "..." }` is a failure in both forms.

| Kind | Built in | Contract | Called by |
|---|---|---|---|
| `posting` | `buffer` | `post(item)`, optional `queue(query)` | `scripts/buffer-push.mjs`, `scripts/week-push.mjs` |
| `newsletter` | `beehiiv` | `subscribe(req)`, `enroll(req)`, optional `live(req)`, `check()` | `modules/funnel/newsletter.mjs retry`, `visitor-followup.mjs send` |
| `storage` | `supabase`, `local` | `put(file)` | media hosting in `buffer-push.mjs` |
| `transcription` | `openai`, `groq`, `local`, `sidecar` | `transcribe(audio)` | `modules/library/transcribe.mjs`, `footage.mjs transcribe` |
| notify | Pushover, ntfy, Mac | `PUBLICIST_NOTIFY_CMD` in the env file | `lib/notify.mjs` |

### posting

`post(item)` gets one approved item for one channel:

```json
{
  "id": "c1", "client": "acme", "gate": "/abs/gate2", "stamp_id": "3f9a0c1d2b4e5f60",
  "kind": "clip", "channel": "instagram", "channel_id": "<value of channels.instagram.channel_env, or null>",
  "type": "reel", "mode": "auto", "when": "2030-01-15T09:00:00-06:00",
  "text": "The caption for this channel.", "title": null, "first_comment": "Comment PRICING ...",
  "files": ["/abs/gate2/c1.mp4"], "media_urls": []
}
```

`mode` is `auto` (publish at `when`), `notify` (a reminder; a person finishes it) or `draft`.
`media_urls` is filled (through the storage plug, or Supabase) only when the plug sets
`host: true`; a module plug can also call `ctx.host(file)` itself. Return
`{ "ok": true, "id": "<your post id>", "url": "...", "published": false }`. Set `published`
when the post went live at once; that fires the `published` hook.

`queue({ channel, channel_id, from, to, statuses })` is optional. It returns
`[{ "id", "status", "dueAt" }]` for posts already booked (`statuses` is `["scheduled"]`, or
`["sent"]` for `week-push.mjs published`). Without it the calendar starts tomorrow and may
share a day with something already booked; `week-push.mjs plan` says so. With a posting plug,
the Buffer read back and trial reels are skipped.

### newsletter

```json
subscribe: { "email": "a@b.co", "magnet": "pricing", "source": "ig", "landing": "https://...", "welcome_email": false, "double_opt": false, "automations": ["..."], "tags": ["magnet_pricing"] }
enroll:    { "email": "a@b.co", "automation": "<id>", "tags": ["type_owner"] }
live:      { "automations": ["<id>"] }   ->   ["<ids that are live>"]
```

`subscribe` returns `{ ok, id, status }` (`status`: `subscribed` or `exists`). `enroll`
returns `{ ok }`. Automation ids come from the same `*_env` names as Beehiiv's (a Kit sequence,
a Mailchimp journey). Without `live`, every automation counts as live.

### storage

`put({ file, key, mime, bytes })` uploads one approved file and returns `{ "url": "https://..." }`,
a public address the posting tool can fetch until it has posted. The built in `local` copies
the file into a folder your own web server serves:
`storage: { use: local, dir: ~/Sites/media, base_url: https://media.example.com }`.

### transcription

`transcribe({ file, media, language, prompt })` gets a 16 kHz mono WAV (`file`) and the
original (`media`) and returns `[{ "start": 0.0, "end": 2.4, "text": "..." }]` in seconds.
Choose it per brand (`connections.transcription`) or for every brand with
`LIBRARY_TRANSCRIBE_ENGINE=/path/plug.mjs` or `LIBRARY_TRANSCRIBE_ENGINE=cmd:<command>`.

## The export bundle

After Gate 2 is submitted:

```
node scripts/export-week.mjs <gate dir> --client <slug> [--out <folder>] [--start YYYY-MM-DD] [--dry-run]
```

It checks the stamp and every file's fingerprint, then writes (default `<gate dir>/export/`):

```
export/
  manifest.json
  items/<id>/<media files>
  items/<id>/caption.<channel>.txt
```

Times come from `push-plan.json` when `week-push.mjs plan` has run for the same picks
(`"schedule": "planned"`); otherwise they are worked out offline from `posting:` and marked
`"proposed"`. Items posted by their own tool (a long video, an episode, a text post) are
included with `"schedule": "own_poster"`. `--dry-run` prints the manifest and the `approved`
hook payloads and writes nothing. `node modules/publish/connect.mjs manifest <gate> --client <slug>`
prints the manifest without copying files.

### manifest.json schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "publicist.manifest/1",
  "type": "object",
  "required": ["schema", "client", "brand", "week", "gate", "created_at", "timezone", "approval", "items", "skipped", "notes"],
  "additionalProperties": false,
  "properties": {
    "schema": { "const": "publicist.manifest/1" },
    "client": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]*$" },
    "brand": { "type": "string" },
    "week": { "type": "string" },
    "gate": { "type": "string" },
    "created_at": { "type": "string" },
    "timezone": { "type": "string" },
    "approval": {
      "type": "object",
      "required": ["stamp_id", "submitted_at", "via", "data_sha256"],
      "additionalProperties": false,
      "properties": {
        "stamp_id": { "type": "string", "pattern": "^[0-9a-f]{16}$" },
        "submitted_at": { "type": "string" },
        "via": { "const": "review-server" },
        "data_sha256": { "type": "string", "pattern": "^[0-9a-f]{64}$" }
      }
    },
    "items": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["id", "kind", "title", "approval_stamp_id", "approved_at", "scheduled_at", "draft", "schedule", "posted_by", "captions", "youtube_title", "first_comment", "channels", "files", "magnet", "duration", "note", "posts"],
        "additionalProperties": false,
        "properties": {
          "id": { "type": "string" },
          "kind": { "type": "string" },
          "title": { "type": ["string", "null"] },
          "approval_stamp_id": { "type": "string", "pattern": "^[0-9a-f]{16}$" },
          "approved_at": { "type": "string" },
          "scheduled_at": { "type": ["string", "null"] },
          "draft": { "type": "boolean" },
          "schedule": { "enum": ["planned", "proposed", "own_poster"] },
          "posted_by": { "type": "string" },
          "captions": { "type": "object", "additionalProperties": { "type": "string" } },
          "youtube_title": { "type": ["string", "null"] },
          "first_comment": { "type": ["string", "null"] },
          "channels": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["channel", "type", "mode", "when", "text", "title", "first_comment"],
              "additionalProperties": false,
              "properties": {
                "channel": { "type": "string" },
                "type": { "type": ["string", "null"] },
                "mode": { "enum": ["auto", "notify", "draft"] },
                "when": { "type": "string" },
                "text": { "type": "string" },
                "title": { "type": ["string", "null"] },
                "first_comment": { "type": ["string", "null"] }
              }
            }
          },
          "files": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["name", "path", "sha256", "bytes", "mime"],
              "properties": {
                "name": { "type": "string" },
                "path": { "type": ["string", "null"] },
                "source": { "type": "string" },
                "url": { "type": "string" },
                "sha256": { "type": ["string", "null"] },
                "bytes": { "type": ["integer", "null"] },
                "mime": { "type": "string" }
              }
            }
          },
          "magnet": {
            "type": ["object", "null"],
            "required": ["id", "keyword"],
            "properties": { "id": { "type": "string" }, "keyword": { "type": "string" } }
          },
          "duration": { "type": ["number", "null"] },
          "note": { "type": ["string", "null"] },
          "posts": {
            "type": "array",
            "items": {
              "type": "object",
              "required": ["channel", "post_id", "when", "mode"],
              "properties": {
                "channel": { "type": "string" },
                "post_id": { "type": ["string", "null"] },
                "when": { "type": "string" },
                "mode": { "type": "string" }
              }
            }
          }
        }
      }
    },
    "skipped": {
      "type": "array",
      "items": { "type": "object", "required": ["id", "why"], "properties": { "id": { "type": ["string", "null"] }, "why": { "type": "string" } } }
    },
    "notes": { "type": "array", "items": { "type": "string" } }
  }
}
```

`files[].path` is relative to the export folder (null in `connect.mjs manifest`, which copies
nothing). `files[].source` is the original in the gate; a file given as a link has `url`
instead and no fingerprint. `posts` lists what was booked so far (from `push-results-real.json`).

## Event hooks

```yaml
connections:
  hooks:
    approved:  { command: "node plugs/to-notion.mjs" }
    scheduled: { url_env: HOOK_URL_ACME, secret_env: HOOK_SECRET_ACME }
    published: [{ url_env: HOOK_URL_ACME }, { command: "./notify-team.sh" }]
    week_done: { command: "node plugs/week-report.mjs" }
```

| Event | Fires | Fired by |
|---|---|---|
| `approved` | once per approved item | `export-week.mjs`, `week-push.mjs plan` and `real` |
| `scheduled` | per item once every channel of it is booked | `week-push.mjs real` |
| `published` | per item once a post of it is live | `week-push.mjs real` (a plug that returns `published`), `week-push.mjs published <gate> --client <slug>` (reads the sent posts; run it daily) |
| `week_done` | once, when every post of the gate is booked and found | `week-push.mjs real` |

A target is `command` (run with `/bin/sh -c`, the payload on stdin, `PUBLICIST_EVENT`,
`PUBLICIST_CLIENT` and `PUBLICIST_ITEM_ID` set, 60 s), `url` or `url_env` (an HTTP POST of the
payload, 15 s), and optional `secret_env` (adds `X-Publicist-Signature: sha256=<HMAC-SHA256 of
the body>`; every POST carries `X-Publicist-Event`). A string is read as a url when it starts
with `http`, else as a command. Set `timeout_s` to change the wait.

The payload is the manifest entry, in an envelope:

```json
{ "event": "scheduled", "client": "acme", "week": "gate2", "at": "2030-01-14T15:00:00.000Z", "stamp_id": "3f9a0c1d2b4e5f60", "entry": { "id": "c1", "kind": "clip", "...": "...", "posts": [{ "channel": "instagram", "post_id": "abc", "when": "2030-01-15T09:00:00-06:00", "mode": "auto" }] } }
```

`week_done` carries `"manifest": { ... }` (the whole manifest) instead of `entry`.

Hooks fire only for items carrying a valid stamp; with a hand typed or stale
`selections.json` nothing fires and the reason is printed. Each delivery is recorded in
`<gate>/hooks-sent.json`, so a rerun never sends the same event twice for the same submit; a
failed delivery is tried again on the next run. A hook failure never stops posting.

Print payloads without sending anything:

```
node modules/publish/connect.mjs fire <event> <gate dir> --client <slug> [--id <item>]... --dry-run
```
