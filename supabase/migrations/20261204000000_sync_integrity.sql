-- Sync integrity + hardening (engineering audit 2026-12).
--  1. attempts.updated_at → incremental pulls (a late grade bumps it, so other devices see it).
--  2. Size / range limits on everything a client can send (NOT VALID: enforced for new writes).
--  3. record_attempts: batch cap, late grades update final_rating (counters untouched),
--     SECURITY DEFINER so attempts / error_stats / confusions can be read-only to clients.
--  4. upsert_cards: an older card never overwrites a newer one (latest review wins, server-side).
--  5. RLS: clients may only SELECT attempts / error_stats / confusions; policies use (select auth.uid()).

-- 1 ------------------------------------------------------------------------------------------
alter table public.attempts add column if not exists updated_at timestamptz not null default now();
update public.attempts set updated_at = created_at where updated_at <> created_at;
create index if not exists attempts_user_updated on public.attempts (user_id, updated_at);

-- 2 ------------------------------------------------------------------------------------------
alter table public.attempts
  add constraint attempts_client_id_len  check (char_length(client_id) between 1 and 64) not valid,
  add constraint attempts_kanji_len      check (char_length(kanji) between 1 and 4) not valid,
  add constraint attempts_best_match_len check (char_length(best_match) between 1 and 4) not valid,
  add constraint attempts_device_len     check (char_length(device) <= 16) not valid,
  add constraint attempts_level_valid    check (guide_level in ('trace', 'hint', 'blank', 'recall')) not valid,
  add constraint attempts_errors_len     check (cardinality(errors) <= 64) not valid,
  add constraint attempts_ratings        check (coalesce(auto_rating, 1) between 1 and 4 and coalesce(final_rating, 1) between 1 and 4) not valid,
  add constraint attempts_counts         check (stroke_count between 0 and 1000 and duration_ms >= 0 and hesitation_ms >= 0) not valid,
  add constraint attempts_strokes_size   check (strokes is null or pg_column_size(strokes) <= 262144) not valid;
alter table public.cards       add constraint cards_kanji_len   check (char_length(kanji) between 1 and 4) not valid;
alter table public.error_stats add constraint error_type_valid  check (error_type in ('order', 'direction', 'count', 'proportion', 'position', 'ending', 'confusion')) not valid;
alter table public.confusions  add constraint confusions_len    check (char_length(target) between 1 and 4 and char_length(written) between 1 and 4) not valid;

-- 3 ------------------------------------------------------------------------------------------
create or replace function public.record_attempts(batch jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  a jsonb;
  inserted int := 0;
  uid uuid := auth.uid();
  is_new boolean;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if jsonb_typeof(batch) is distinct from 'array' then raise exception 'batch must be a JSON array'; end if;
  if jsonb_array_length(batch) > 200 then raise exception 'batch too large (max 200 attempts)'; end if;
  for a in select * from jsonb_array_elements(batch) loop
    is_new := null;
    insert into public.attempts as t (client_id, user_id, kanji, mode, guide_level, device, best_match, score, errors,
      stroke_count, duration_ms, hesitation_ms, auto_rating, final_rating, client_created_at, strokes, study_group)
    values (a->>'client_id', uid, a->>'kanji', a->>'mode', a->>'level', a->>'device', a->>'best_match',
      (a->>'score')::double precision, array(select jsonb_array_elements_text(a->'errors')),
      (a->>'strokes')::int, (a->>'ms')::int, (a->>'hesitation_ms')::int,
      (a->>'auto')::smallint, (a->>'grade')::smallint, to_timestamp((a->>'at')::bigint / 1000.0), a->'raw', a->>'group')
    -- Re-sent attempt: only a grade given after the first upload is taken; counters are not bumped again.
    on conflict (user_id, client_id) do update
      set final_rating = excluded.final_rating, updated_at = now()
      where excluded.final_rating is not null and t.final_rating is distinct from excluded.final_rating
    returning (xmax = 0) into is_new;
    if is_new is not true then continue; end if;
    inserted := inserted + 1;

    insert into public.error_stats (user_id, kanji, error_type, count, last_seen)
    select uid, a->>'kanji', e, 1, now() from jsonb_array_elements_text(a->'errors') e
    on conflict (user_id, kanji, error_type) do update set count = error_stats.count + 1, last_seen = now();

    if a->>'best_match' <> a->>'kanji' then
      insert into public.confusions (user_id, target, written) values (uid, a->>'kanji', a->>'best_match')
      on conflict (user_id, target, written) do update set count = confusions.count + 1, last_seen = now();
    end if;
  end loop;
  return inserted;
end $$;

revoke execute on function public.record_attempts(jsonb) from public, anon;
grant execute on function public.record_attempts(jsonb) to authenticated;

-- 4 ------------------------------------------------------------------------------------------
create or replace function public.upsert_cards(cards jsonb) returns int
language plpgsql security invoker set search_path = '' as $$
declare
  uid uuid := auth.uid();
  n int;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if jsonb_typeof(cards) is distinct from 'array' then raise exception 'cards must be a JSON array'; end if;
  if jsonb_array_length(cards) > 500 then raise exception 'too many cards (max 500)'; end if;
  insert into public.cards as c (user_id, kanji, guide_level, due, stability, difficulty, elapsed_days,
    scheduled_days, reps, lapses, state, last_review, updated_at)
  select uid, r->>'kanji', r->>'guide_level', (r->>'due')::timestamptz, (r->>'stability')::double precision,
    (r->>'difficulty')::double precision, (r->>'elapsed_days')::int, (r->>'scheduled_days')::int, (r->>'reps')::int,
    (r->>'lapses')::int, (r->>'state')::smallint, (r->>'last_review')::timestamptz, now()
  from jsonb_array_elements(cards) r
  on conflict (user_id, kanji) do update set
    guide_level = excluded.guide_level, due = excluded.due, stability = excluded.stability,
    difficulty = excluded.difficulty, elapsed_days = excluded.elapsed_days, scheduled_days = excluded.scheduled_days,
    reps = excluded.reps, lapses = excluded.lapses, state = excluded.state, last_review = excluded.last_review,
    updated_at = now()
  -- Latest review wins; an equal review time still carries a guide-level change.
  where coalesce(excluded.last_review, '-infinity') >= coalesce(c.last_review, '-infinity');
  get diagnostics n = row_count;
  return n;
end $$;

revoke execute on function public.upsert_cards(jsonb) from public, anon;
grant execute on function public.upsert_cards(jsonb) to authenticated;

-- 5 ------------------------------------------------------------------------------------------
drop policy if exists "own profile" on public.profiles;
drop policy if exists "own rows" on public.cards;
drop policy if exists "own rows" on public.attempts;
drop policy if exists "own rows" on public.confusions;
drop policy if exists "own rows" on public.error_stats;

create policy "own profile" on public.profiles for all
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "own rows" on public.cards for all
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
-- Written only through record_attempts (security definer): read-only to clients.
create policy "read own rows" on public.attempts    for select using ((select auth.uid()) = user_id);
create policy "read own rows" on public.confusions  for select using ((select auth.uid()) = user_id);
create policy "read own rows" on public.error_stats for select using ((select auth.uid()) = user_id);
