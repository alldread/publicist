-- Optional Supabase table for episode-articles.mjs (run once in the SQL editor of YOUR project).
-- Without Supabase the same rows live in the local store: <cache>/<slug>/state/episodes.json
-- (load them with: node modules/search/episode-articles.mjs import episodes.json --client <slug>).
-- The table name can be changed with search.episodes.table in brand.yaml.

create table if not exists public.episodes (
  id                 text primary key,           -- the podcast host's episode id
  slug               text not null unique,       -- the episode page slug (lowercase words and hyphens)
  number             integer,
  title              text not null,
  summary            text,
  published_at       timestamptz,
  notes_html         text,                       -- the show notes (HTML or plain text)
  guests             jsonb default '[]'::jsonb,  -- ["Name", ...] or [{ "name": "..." }]
  transcript_id      text,                       -- file name of the transcript: <cache>/<slug>/podcast/transcripts/<transcript_id>.txt
  rerun_of           text,                       -- id of the original when this is a rerun (no article)
  article_status     text check (article_status in ('failed', 'staged', 'published', 'rejected')),
  article_md         text,                       -- the published article, written only after approval
  article_updated_at timestamptz
);

create index if not exists episodes_published_at_idx on public.episodes (published_at desc);

-- The service key bypasses row level security; keep it on so nothing else can read or write the table.
alter table public.episodes enable row level security;
