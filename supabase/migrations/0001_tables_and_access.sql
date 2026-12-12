-- The first migration (spec 9.1, 9.2, 9.3, 9.5, 9.6): the three tables, their checks and
-- indexes, their access, and summaries in the Realtime publication. No functions yet.

-- 9.1 Summaries. One row per URL and steer; a row is never changed. The whole row is broadcast
-- to every open page, so this table must never gain a private column.
create table public.summaries (
  id uuid primary key default gen_random_uuid(),
  url text collate "C" not null,
  steer text not null default '',
  steer_key text collate "C" not null default '',
  title text not null,
  language text not null,
  takeaway text not null,
  key_points text[] not null,
  truncated boolean not null,
  created_at timestamptz not null default now(),
  unique (url, steer_key),
  constraint summaries_url_check check (char_length(url) between 1 and 2048 and url ~ '^https?://'),
  constraint summaries_title_check check (char_length(title) between 1 and 200),
  constraint summaries_language_check check (language ~ '^[a-z]{2}$'),
  constraint summaries_takeaway_check check (char_length(takeaway) between 1 and 240),
  -- One-dimensional, exactly three, none null, each 1 to 200 characters. cardinality() is 0 for
  -- an empty array, where array_ndims() is null and a null check would pass; the lower bound is
  -- held at 1 so that the three subscripts below are the whole array.
  constraint summaries_key_points_check check (
    cardinality(key_points) = 3
    and array_ndims(key_points) = 1
    and array_lower(key_points, 1) = 1
    and array_position(key_points, null) is null
    and char_length(key_points[1]) between 1 and 200
    and char_length(key_points[2]) between 1 and 200
    and char_length(key_points[3]) between 1 and 200
  ),
  -- No control characters (C0, DEL, C1) or angle brackets, written as code points so that the
  -- check does not depend on the server's locale.
  constraint summaries_steer_check check (
    char_length(steer) <= 120
    and steer !~ '[\u0001-\u001f\u007f-\u009f<>]'
    and (steer = '') = (steer_key = '')
  )
);
create index summaries_created_at_id_idx on public.summaries (created_at desc, id desc);

-- 9.2 and 9.3 live in a schema the Data API does not expose.
create schema private;

-- 9.3 Counters.
create table private.rate_counters (
  key text,
  window_start timestamptz,
  n integer check (n >= 0),
  primary key (key, window_start)
);
create index rate_counters_window_start_idx on private.rate_counters (window_start);

-- 9.2 Article text. One text per URL.
create table private.article_texts (
  url text collate "C" primary key,
  title text not null,
  text text not null check (char_length(text) between 500 and 30000),
  truncated boolean not null,
  created_at timestamptz not null default now()
);

-- 9.5 Access. Default grants exist on this project, so revoke first, then grant the minimum.
-- authenticated gets nothing anywhere.
revoke all on table public.summaries from public, anon, authenticated, service_role;
grant select on table public.summaries to anon;
grant select, insert on table public.summaries to service_role;
alter table public.summaries enable row level security;
create policy summaries_select_anon on public.summaries for select to anon using (true);

revoke all on schema private from public, anon, authenticated, service_role;
revoke all on all tables in schema private from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant select, insert, update, delete on table private.rate_counters to service_role;
grant select, insert, delete on table private.article_texts to service_role;
alter table private.rate_counters enable row level security;
alter table private.article_texts enable row level security;

-- 9.6 Realtime: summaries, and nothing else. Replica identity stays default.
alter publication supabase_realtime add table public.summaries;
