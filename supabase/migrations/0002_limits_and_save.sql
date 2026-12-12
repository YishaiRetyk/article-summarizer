-- The second migration (spec 9.3, 9.4, 9.5): the functions behind the per-IP limit, the daily
-- cap, the save and the stored-text read. All in public, security invoker, an empty search path,
-- fully qualified names, executable by service_role only.
--
-- Every charge is the statement of spec 9.3, with its `lim > 0` guard:
--   insert into private.rate_counters as c (key, window_start, n)
--   select k, w, 1 where lim > 0
--   on conflict (key, window_start) do update set n = c.n + 1 where c.n < lim
--   returning c.n;
-- No row returned means refused.

-- Prunes counters older than two days, charges the hour's per-IP counter, then reads today's
-- daily counter. The outcome is returned as a value, never raised, so the IP charge commits even
-- on a refusal.
create function public.preflight(p_ip_hash text, p_ip_limit int, p_cap int)
returns table (outcome text, retry_after_seconds int)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hour timestamptz := date_trunc('hour', now());
  v_day timestamptz := date_trunc('day', now(), 'America/Los_Angeles');
  v_charged int;
  v_used int;
begin
  delete from private.rate_counters as stale
  where stale.window_start < now() - interval '2 days';

  insert into private.rate_counters as c (key, window_start, n)
  select 'ip:' || p_ip_hash, v_hour, 1 where p_ip_limit > 0
  on conflict (key, window_start) do update set n = c.n + 1 where c.n < p_ip_limit
  returning c.n into v_charged;

  if v_charged is null then
    return query select 'ip_limited'::text,
      greatest(1, ceil(extract(epoch from (v_hour + interval '1 hour') - now())))::int;
    return;
  end if;

  select d.n into v_used
  from private.rate_counters as d
  where d.key = 'day' and d.window_start = v_day;

  if p_cap <= 0 or coalesce(v_used, 0) >= p_cap then
    return query select 'cap_reached'::text,
      greatest(1, ceil(extract(epoch from
        date_add(v_day, interval '1 day', 'America/Los_Angeles') - now())))::int;
    return;
  end if;

  return query select 'ok'::text, 0;
end;
$$;

-- Charges the daily counter once, immediately before an LLM attempt. Never refunded.
create function public.reserve_attempt(p_cap int)
returns table (allowed boolean, window_start timestamptz, retry_after_seconds int)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_day timestamptz := date_trunc('day', now(), 'America/Los_Angeles');
  v_charged int;
begin
  insert into private.rate_counters as c (key, window_start, n)
  select 'day', v_day, 1 where p_cap > 0
  on conflict (key, window_start) do update set n = c.n + 1 where c.n < p_cap
  returning c.n into v_charged;

  return query select v_charged is not null, v_day,
    greatest(1, ceil(extract(epoch from
      date_add(v_day, interval '1 day', 'America/Los_Angeles') - now())))::int;
end;
$$;

-- An LLM quota error closes the day of the reservation that met it, so a late error cannot
-- close tomorrow.
create function public.exhaust_daily_cap(p_window_start timestamptz, p_cap int)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into private.rate_counters as c (key, window_start, n)
  values ('day', p_window_start, greatest(p_cap, 0))
  on conflict (key, window_start) do update set n = greatest(c.n, excluded.n);
$$;

-- Saves the article text and the row in one transaction and returns the row, new or existing,
-- with `created`. The texts beyond the newest 3,000 are deleted by prune_article_texts, which
-- the route calls after a save that created a row.
create function public.save_summary(
  p_url text,
  p_steer text,
  p_steer_key text,
  p_title text,
  p_language text,
  p_takeaway text,
  p_key_points text[],
  p_truncated boolean,
  p_text text
)
returns table (
  id uuid,
  url text,
  steer text,
  steer_key text,
  title text,
  language text,
  takeaway text,
  key_points text[],
  truncated boolean,
  created_at timestamptz,
  created boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  r public.summaries%rowtype;
  v_created boolean := true;
begin
  -- One text per URL, first writer wins.
  insert into private.article_texts (url, title, text, truncated)
  values (p_url, p_title, p_text, p_truncated)
  on conflict (url) do nothing;

  insert into public.summaries
    (url, steer, steer_key, title, language, takeaway, key_points, truncated)
  values
    (p_url, p_steer, p_steer_key, p_title, p_language, p_takeaway, p_key_points, p_truncated)
  on conflict (url, steer_key) do nothing
  returning * into r;

  -- A separate statement: in the insert's own snapshot a row committed by a simultaneous
  -- winner is not visible.
  if r.id is null then
    v_created := false;
    select s.* into r
    from public.summaries as s
    where s.url = p_url and s.steer_key = p_steer_key;
  end if;

  return query select r.id, r.url, r.steer, r.steer_key, r.title, r.language, r.takeaway,
    r.key_points, r.truncated, r.created_at, v_created;
end;
$$;

-- The stored text of a URL, for the stored-text reuse step. No row when there is none.
create function public.read_article_text(p_url text)
returns table (title text, text text, truncated boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  select t.title, t.text, t.truncated
  from private.article_texts as t
  where t.url = p_url;
$$;

-- Keeps the newest p_keep texts and deletes the rest (spec 9.2: at most 3,000). Returns the
-- number of texts deleted.
create function public.prune_article_texts(p_keep int)
returns bigint
language sql
security invoker
set search_path = ''
as $$
  with pruned as (
    delete from private.article_texts as t
    where t.url in (
      select k.url from private.article_texts as k
      order by k.created_at desc, k.url desc
      offset p_keep
    )
    returning 1
  )
  select count(*) from pruned;
$$;

-- 9.5 Access: revoke first, then grant the minimum.
revoke all on function public.preflight(text, int, int) from public, anon, authenticated;
revoke all on function public.reserve_attempt(int) from public, anon, authenticated;
revoke all on function public.exhaust_daily_cap(timestamptz, int) from public, anon, authenticated;
revoke all on function public.save_summary(text, text, text, text, text, text, text[], boolean, text)
  from public, anon, authenticated;
revoke all on function public.read_article_text(text) from public, anon, authenticated;
revoke all on function public.prune_article_texts(int) from public, anon, authenticated;

grant execute on function public.preflight(text, int, int) to service_role;
grant execute on function public.reserve_attempt(int) to service_role;
grant execute on function public.exhaust_daily_cap(timestamptz, int) to service_role;
grant execute on function public.save_summary(text, text, text, text, text, text, text[], boolean, text)
  to service_role;
grant execute on function public.read_article_text(text) to service_role;
grant execute on function public.prune_article_texts(int) to service_role;
