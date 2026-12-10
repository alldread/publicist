-- Social Machine: the growth loop tables (clip loop, clip lab, TikTok numbers).
-- Only needed when you use Supabase (SUPABASE_URL + SUPABASE_SERVICE_KEY). Without it the loop keeps the
-- same tables as JSON files under ~/.cache/social-machine/<brand>/state/ and you can skip this file.
--
-- Run it once in your Supabase project: Dashboard, SQL Editor, paste, Run. It is safe to run again.
-- Every table carries `brand` (the brand's slug), so several brands share one project without mixing.
-- The scripts use the service key, so row level security is switched on with no policies: nobody but
-- the service key can read or write these tables.

-- Every clip the loop knows: the weekly run's originals and every loop round.
create table if not exists clip_registry (
  brand text not null,
  creative_id text not null,
  batch text,                              -- the week (YYYY-MM-DD) or the day a round was made
  kind text,                               -- call | podcast | file
  editor text default 'house',             -- house | descript
  role text default 'original',            -- original | recut | twin | variant | round
  parent_id text,                          -- the cut it is compared with
  variable text,                           -- the ONE thing it changed, in a sentence
  hypothesis text,
  lesson_applied text,
  source_id text,                          -- the recording it was cut from (a Vimeo or Riverside id, or a file path)
  timeline text,                           -- vimeo | riverside | file
  timeline_offset numeric,
  windows jsonb,                           -- [{start, end}] in source seconds, in playback order
  render jsonb,                            -- how it was made: {tool, asset, edit, base, frame, look, ...}
  hook text,
  topic text,
  setup_mode text,                         -- SELF_CONTAINED | QUESTION_FIRST | HOOK_CARRIES
  first_speaker_word_at numeric,           -- seconds until the main speaker talks
  beat text,
  landing_line text,
  duration numeric,
  lane text,
  long boolean default false,
  scorecard jsonb,
  words jsonb,                             -- word timings on the finished clip
  posted_first boolean,
  lineage_id text,
  round_n int,
  change text,
  captions jsonb,                          -- {tiktok, instagram, facebook, youtube, youtubeTitle}
  gate jsonb,                              -- {dir, id}: the review gate that approved it
  updated_at timestamptz default now(),
  primary key (brand, creative_id)
);

-- One lineage per original clip: its rounds, the best cut so far and why it stopped.
create table if not exists clip_lineages (
  brand text not null,
  lineage_id text not null,
  root_id text not null,
  status text not null,                    -- waiting | round_due | round_scheduled | winner_due | winner_gated | winner | done
  tiktok_first boolean default true,       -- false: the moment was already on Instagram, so it only teaches
  best_id text,
  winner_id text,
  round_n int default 0,
  changes_tried jsonb default '[]'::jsonb,
  behind_streak int default 0,
  last_post_at timestamptz,
  next_check_at timestamptz,
  verdicts jsonb default '[]'::jsonb,
  typical jsonb,
  done_reason text,
  winner_due_at timestamptz,
  winner_gate jsonb,                       -- {dir, id}: where the winner waits for approval
  ig_media_id text,
  ig_permalink text,
  ig_published_at timestamptz,
  fb_buffer_id text,
  yt_buffer_id text,
  opened_at timestamptz default now(),
  closed_at timestamptz,
  updated_at timestamptz default now(),
  primary key (brand, lineage_id)
);

-- The latest numbers for every TikTok video on the account (read from TikTok Studio, read only).
create table if not exists tiktok_metrics (
  brand text not null,
  tiktok_id text not null,
  creative_id text,                        -- the clip it came from, once matched
  match_method text,                       -- caption_time | time_only | manual
  matched_at timestamptz,
  caption text,
  duration_ms int,
  create_time timestamptz,
  permalink text,
  views int, likes int, comments int, shares int, saves int,
  catalog_at timestamptz,
  insight_views int,
  finish_rate numeric,
  avg_watch_time numeric,
  total_watch_time int,
  follows_generated int,
  is_after_7d boolean,
  traffic_source jsonb,                    -- [{source, fraction}]
  retention_curve jsonb,                   -- [{second, retained_fraction}]
  refresh_state text default 'active',     -- active | frozen
  next_refresh_at timestamptz,
  refresh_count int default 0,
  fetched_at timestamptz,
  first_seen timestamptz,
  updated_at timestamptz default now(),
  primary key (brand, tiktok_id)
);

-- Every read of a curve, kept, so two clips can be compared at the same age.
create table if not exists tiktok_metric_snapshots (
  id bigint generated always as identity primary key,
  brand text not null,
  tiktok_id text not null,
  snapshot_at timestamptz not null default now(),
  age_days int,
  views int, likes int, comments int, shares int, saves int,
  catalog_at timestamptz,
  insight_views int,
  finish_rate numeric,
  avg_watch_time numeric,
  total_watch_time int,
  follows_generated int,
  is_after_7d boolean,
  traffic_source jsonb,
  retention_curve jsonb
);
create index if not exists tiktok_metric_snapshots_lookup on tiktok_metric_snapshots (brand, tiktok_id, snapshot_at);

-- What was booked where: one row per clip per channel (the matcher pins TikTok videos with it).
create table if not exists post_metrics (
  brand text not null,
  creative_id text not null,
  channel text not null,                   -- tiktok | instagram | facebook | youtube
  buffer_post_id text,
  scheduled_at timestamptz,
  posted_at timestamptz,
  caption text,
  permalink text,
  ig_media_id text,
  updated_at timestamptz default now(),
  primary key (brand, creative_id, channel)
);

-- Instagram numbers per post per day (optional; filled by whatever reads Instagram insights).
create table if not exists post_metrics_daily (
  brand text not null,
  ig_media_id text not null,
  pulled_on date not null,
  views int, reach int, saved int,
  avg_watch_time_ms int,
  reels_skip_rate numeric,
  primary key (brand, ig_media_id, pulled_on)
);

alter table clip_registry enable row level security;
alter table clip_lineages enable row level security;
alter table tiktok_metrics enable row level security;
alter table tiktok_metric_snapshots enable row level security;
alter table post_metrics enable row level security;
alter table post_metrics_daily enable row level security;
