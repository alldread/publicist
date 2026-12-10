-- Social Machine funnel tables. Run once in your Supabase project (SQL editor, paste, Run).
-- Safe to run again: everything is "if not exists".
--
-- Row level security is on with no policies, so only the service key (scripts on your computer and
-- your site's server code) can read or write. Never expose the service key in a browser.
--
-- Who writes what:
--   funnel_clicks, funnel_pageviews, funnel_dm_events, funnel_leads, funnel_inquiries
--       your SITE writes these (a /go route, a page view beacon, a ManyChat receiver, the email forms).
--       docs/funnel.md lists what each needs. The scripts only read them, and fill in the post a row
--       came from (attribution) and the Instagram username (manychat.mjs enrich).
--   funnel_posts, funnel_post_daily, funnel_ig_comments, funnel_ig_account_daily
--       the scripts write these (funnel-state.mjs register, ig-metrics.mjs).
-- Everything is stored in UTC.

create table if not exists funnel_clicks (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  slug text not null,                         -- the registry id that was tapped
  hop text not null default 'land',           -- land (the tap) | out (landing page -> outside page)
  dest text,
  src text,                                   -- ig fb tt yt li x th dm bio blog email podcast tools event test
  kw text,                                    -- the comment keyword, UPPERCASE
  post text,                                  -- creative id, blog:<slug> or script:<slug>
  post_attribution text,                      -- exact | inferred | none (set by ig-metrics.mjs attribution)
  mc_user_id text,                            -- ManyChat subscriber id, when the tap came from a DM
  visitor_id text,                            -- your site's first party visitor cookie
  utm_source text, utm_medium text, utm_campaign text,
  country text, device text,
  is_bot boolean not null default false,
  is_dup boolean not null default false,      -- the same visitor and link inside 10 minutes
  is_test boolean not null default false
);
create index if not exists funnel_clicks_created on funnel_clicks (created_at desc);
create index if not exists funnel_clicks_slug on funnel_clicks (slug, created_at desc);

create table if not exists funnel_pageviews (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  path text not null,
  referer text,
  visitor_id text,
  click_id uuid,
  src text, kw text, post text,
  page_magnet text,                           -- the registry id whose landing page this is
  country text, device text,
  is_bot boolean not null default false,
  is_test boolean not null default false
);
create index if not exists funnel_pageviews_created on funnel_pageviews (created_at desc);
create index if not exists funnel_pageviews_visitor on funnel_pageviews (visitor_id, created_at desc);

create table if not exists funnel_dm_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  mc_user_id text,
  ig_username text,                           -- lowercase, no @
  keyword text,
  magnet text,
  step text not null,                         -- dm_sent | link_sent | optin | invite_sent
  follow text,                                -- yes | no
  post text,
  post_attribution text,
  dedup_key text unique,                      -- a ManyChat retry of the same event is a no op
  is_test boolean not null default false
);
create index if not exists funnel_dm_events_created on funnel_dm_events (created_at desc);
create index if not exists funnel_dm_events_user on funnel_dm_events (mc_user_id);

create table if not exists funnel_leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text not null,
  email_norm text not null,                   -- lower case, trimmed
  kind text not null default 'magnet',        -- magnet | newsletter
  magnet text,
  source text,                                -- where the email was given: site, dm, a page
  visitor_id text,
  click_id uuid,
  attribution jsonb,                          -- { first, last } touch from the site's cookies
  mc_user_id text,
  ig_username text,
  post text,
  newsletter_id text,
  newsletter_status text default 'pending',   -- pending | subscribed | exists | error | gave_up
  newsletter_tries int not null default 0,
  double_opt boolean not null default false,  -- send a confirm email first where the law asks for it
  is_test boolean not null default false,
  unique (email_norm, magnet)
);
create index if not exists funnel_leads_created on funnel_leads (created_at desc);

create table if not exists funnel_inquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  email text,
  kind text,                                  -- contact | booking | speaking | ...
  visitor_id text,
  attribution jsonb,
  is_test boolean not null default false
);

create table if not exists funnel_posts (
  creative_id text not null,
  channel text not null,                      -- instagram | facebook | tiktok | youtube | linkedin | threads | x
  buffer_post_id text,
  magnet text,
  keyword text,
  caption text,
  scheduled_at timestamptz,
  ig_media_id text,
  permalink text,
  posted_at timestamptz,
  media_product_type text,
  match_method text,                          -- buffer_link | caption_time | manual
  latest jsonb,
  keyword_comments jsonb,
  ledger_written boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (creative_id, channel)
);
create index if not exists funnel_posts_media on funnel_posts (ig_media_id);

create table if not exists funnel_post_daily (
  ig_media_id text not null,
  pulled_on date not null,                    -- the day in the brand's time zone
  pulled_at timestamptz,
  age_days int,
  views int, reach int, likes int, comments int, saved int, shares int,
  total_interactions int, profile_visits int, follows int,
  avg_watch_time_ms int,
  reels_skip_rate numeric,
  keyword_comments int,
  keyword_comments_by_kw jsonb,
  primary key (ig_media_id, pulled_on)
);

create table if not exists funnel_ig_comments (
  ig_comment_id text primary key,
  ig_media_id text not null,
  username text,
  text text,
  ig_timestamp timestamptz,
  kw_matched text,                            -- null for the brand's own comments and test users
  pulled_at timestamptz
);
create index if not exists funnel_ig_comments_media on funnel_ig_comments (ig_media_id);
create index if not exists funnel_ig_comments_user on funnel_ig_comments (username, ig_timestamp desc);

create table if not exists funnel_ig_account_daily (
  day date primary key,
  reach int, profile_views int, profile_links_taps int,
  follows int, unfollows int, followers int
);

alter table funnel_clicks enable row level security;
alter table funnel_pageviews enable row level security;
alter table funnel_dm_events enable row level security;
alter table funnel_leads enable row level security;
alter table funnel_inquiries enable row level security;
alter table funnel_posts enable row level security;
alter table funnel_post_daily enable row level security;
alter table funnel_ig_comments enable row level security;
alter table funnel_ig_account_daily enable row level security;
