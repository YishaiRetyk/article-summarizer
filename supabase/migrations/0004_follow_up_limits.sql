-- The fourth migration (spec 7.1, 7.2, 9.3, 9.4, 9.5): the functions behind the follow-up
-- route's limits. All in public, security invoker, an empty search path, fully qualified names,
-- executable by service_role only. It creates two functions and changes nothing that exists.
--
-- The question functions of spec 9.4:
-- - preflight_question: the per-IP charge for questions and the read of the daily cap and the
--   daily share (spec 7.1 step 4).
-- - reserve_question: one unit against both the daily share and the daily cap, in one function;
--   a refused question charges neither (spec 7.1 step 6).
-- - The function that reads a URL's stored text is read_article_text, made by 0002 for the
--   summary route's stored-text reuse. The follow-up route calls it as it stands.
--
-- Counter keys (spec 9.3): 'ask:<hmac>' is the per-IP key for questions, beside 'ip:<hmac>' for
-- summaries; 'day' is the daily cap, which counts attempts from both routes; 'day:ask' is the
-- daily share.
--
-- Every charge is the statement of spec 9.3, with its `lim > 0` guard:
--   insert into private.rate_counters as c (key, window_start, n)
--   select k, w, 1 where lim > 0
--   on conflict (key, window_start) do update set n = c.n + 1 where c.n < lim
--   returning c.n;
-- No row returned means refused.

-- Prunes counters older than two days, charges the hour's per-IP counter for questions, then
-- reads today's daily counter and daily share. The outcome is returned as a value, never raised,
-- so the IP charge commits even on a refusal. Outcomes: ok, ip_limited, cap_reached,
-- share_reached; with both used up, cap_reached.
create function public.preflight_question(
  p_ip_hash text,
  p_ip_limit int,
  p_cap int,
  p_share int
)
returns table (outcome text, retry_after_seconds int)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hour timestamptz := date_trunc('hour', now());
  v_day timestamptz := date_trunc('day', now(), 'America/Los_Angeles');
  v_until_tomorrow int := greatest(1, ceil(extract(epoch from
    date_add(v_day, interval '1 day', 'America/Los_Angeles') - now())))::int;
  v_charged int;
  v_used int;
  v_asked int;
begin
  delete from private.rate_counters as stale
  where stale.window_start < now() - interval '2 days';

  insert into private.rate_counters as c (key, window_start, n)
  select 'ask:' || p_ip_hash, v_hour, 1 where p_ip_limit > 0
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
    return query select 'cap_reached'::text, v_until_tomorrow;
    return;
  end if;

  select a.n into v_asked
  from private.rate_counters as a
  where a.key = 'day:ask' and a.window_start = v_day;

  if p_share <= 0 or coalesce(v_asked, 0) >= p_share then
    return query select 'share_reached'::text, v_until_tomorrow;
    return;
  end if;

  return query select 'ok'::text, 0;
end;
$$;

-- Charges one unit against the daily share and one against the daily cap, immediately before a
-- follow-up attempt, or neither. Never refunded. The share is charged first; the cap's charge
-- runs inside a block of its own, and when the cap refuses, the block raises, and the
-- subtransaction it rolls back takes the share's charge with it. Outcomes: ok, share_reached,
-- cap_reached; with both used up, share_reached. Returns the day's window_start, for
-- exhaust_daily_cap, and the seconds until the day resets.
create function public.reserve_question(p_cap int, p_share int)
returns table (outcome text, window_start timestamptz, retry_after_seconds int)
language plpgsql
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_day timestamptz := date_trunc('day', now(), 'America/Los_Angeles');
  v_outcome text := 'ok';
  v_charged int;
begin
  begin
    insert into private.rate_counters as c (key, window_start, n)
    select 'day:ask', v_day, 1 where p_share > 0
    on conflict (key, window_start) do update set n = c.n + 1 where c.n < p_share
    returning c.n into v_charged;

    if v_charged is null then
      v_outcome := 'share_reached';
    else
      v_charged := null;
      insert into private.rate_counters as c (key, window_start, n)
      select 'day', v_day, 1 where p_cap > 0
      on conflict (key, window_start) do update set n = c.n + 1 where c.n < p_cap
      returning c.n into v_charged;

      if v_charged is null then
        raise exception using errcode = 'P0001', message = 'cap_reached';
      end if;
    end if;
  exception
    when raise_exception then
      v_outcome := 'cap_reached';
  end;

  return query select v_outcome, v_day,
    greatest(1, ceil(extract(epoch from
      date_add(v_day, interval '1 day', 'America/Los_Angeles') - now())))::int;
end;
$$;

-- 9.5 Access: revoke first, then grant the minimum.
revoke all on function public.preflight_question(text, int, int, int)
  from public, anon, authenticated;
revoke all on function public.reserve_question(int, int) from public, anon, authenticated;

grant execute on function public.preflight_question(text, int, int, int) to service_role;
grant execute on function public.reserve_question(int, int) to service_role;
