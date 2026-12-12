-- The third migration (spec 6.2 step 5, 9.4, 18 item 1): the steer limit. A URL may have at most
-- five steered rows. The route counts them before any limit is charged (count_steered_rows), and
-- save_summary counts them again inside its transaction, so two simultaneous submissions cannot
-- make a sixth.
--
-- How save_summary says it refused: it returns no row at all. Its return columns are those of
-- 0002, unchanged, so `create or replace` keeps its signature, its grants and its callers. Every
-- other outcome returns exactly one row (the new row with created true, or the existing one with
-- created false), so no row means only this. The route answers it with steer_limit_reached.
--
-- Why two simultaneous saves cannot make a sixth: before it counts, a steered save takes a
-- transaction-level advisory lock on the URL (pg_advisory_xact_lock, keyed by a 64-bit hash of
-- 'steer:' and the URL). A second steered save of the same URL waits at the lock until the first
-- commits or rolls back. Under read committed each statement of a plpgsql function takes a new
-- snapshot, so the count that follows the lock sees the row the first save committed. A hash
-- collision between two URLs only makes one wait for the other; it never lets a sixth row in.
-- Unsteered saves take no lock and are not limited.

-- The number of steered rows of a URL, for the route's early check.
create function public.count_steered_rows(p_url text)
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::integer
  from public.summaries as s
  where s.url = p_url and s.steer_key <> '';
$$;

create or replace function public.save_summary(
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
  v_steered integer;
begin
  if p_steer_key <> '' then
    -- Held until the transaction ends: steered saves of one URL run one after another.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('steer:' || p_url, 0));

    -- The same steer saved meanwhile is that row, not a new one: return it.
    select s.* into r
    from public.summaries as s
    where s.url = p_url and s.steer_key = p_steer_key;
    if r.id is not null then
      return query select r.id, r.url, r.steer, r.steer_key, r.title, r.language, r.takeaway,
        r.key_points, r.truncated, r.created_at, false;
      return;
    end if;

    select count(*) into v_steered
    from public.summaries as s
    where s.url = p_url and s.steer_key <> '';
    if v_steered >= 5 then
      -- Nothing inserted, the text neither: no row returned means steer_limit_reached.
      return;
    end if;
  end if;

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

-- 9.5 Access: revoke first, then grant the minimum. save_summary keeps the grants of 0002, which
-- `create or replace` does not change; they are stated again so this file holds on its own.
revoke all on function public.count_steered_rows(text) from public, anon, authenticated;
revoke all on function public.save_summary(text, text, text, text, text, text, text[], boolean, text)
  from public, anon, authenticated;

grant execute on function public.count_steered_rows(text) to service_role;
grant execute on function public.save_summary(text, text, text, text, text, text, text[], boolean, text)
  to service_role;
