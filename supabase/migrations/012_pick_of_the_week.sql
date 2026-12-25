-- forefoot 012 (25 Dec 2026): pick of the week, chosen by the team or, if nobody chose, by members' votes.
create table if not exists public.weekly_picks (
  id bigint generated always as identity primary key,
  site text not null check (site in ('dance','run')),
  week_start date not null,
  kind text not null check (kind in ('event','post')),
  target_id text not null check (char_length(target_id) between 1 and 80),
  note text check (note is null or char_length(note) <= 200),
  chosen_by uuid,
  created_at timestamptz not null default now(),
  unique (site, week_start)
);
alter table public.weekly_picks enable row level security;
revoke all on public.weekly_picks from anon, authenticated;
grant select (id, site, week_start, kind, target_id, note, created_at) on public.weekly_picks to anon, authenticated;
create policy picks_read on public.weekly_picks for select to anon, authenticated using (true);

-- Weeks start on Monday, London time.
create or replace function public.pick_week() returns date language sql stable set search_path = '' as $$
  select date_trunc('week', (now() at time zone 'Europe/London'))::date $$;

-- Moderators and above for that site choose (or replace) this week's pick.
create or replace function public.set_pick(p_site text, p_kind text, p_target text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_level_at(p_site) < 2 then raise exception 'Moderators and admins for this site only'; end if;
  if p_kind = 'event' and not exists (select 1 from public.events where id = p_target and site = p_site and status = 'live') then raise exception 'No live listing with that id on this site'; end if;
  if p_kind = 'post' and not exists (select 1 from public.posts p join public.events e on e.id = p.event_id where p.id::text = p_target and p.status = 'live' and e.site = p_site) then raise exception 'No live post with that id on this site'; end if;
  if p_kind not in ('event','post') then raise exception 'bad kind'; end if;
  insert into public.weekly_picks(site, week_start, kind, target_id, note, chosen_by) values (p_site, public.pick_week(), p_kind, p_target, nullif(trim(p_note), ''), auth.uid())
    on conflict (site, week_start) do update set kind = excluded.kind, target_id = excluded.target_id, note = excluded.note, chosen_by = excluded.chosen_by, created_at = now();
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'pick_set', case when p_kind = 'event' then p_target end, jsonb_build_object('site', p_site, 'kind', p_kind, 'target', p_target));
end $$;
create or replace function public.clear_pick(p_site text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_level_at(p_site) < 2 then raise exception 'Moderators and admins for this site only'; end if;
  delete from public.weekly_picks where site = p_site and week_start = public.pick_week();
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'pick_cleared', null, jsonb_build_object('site', p_site));
end $$;

-- This week's pick for a site: the team's choice if there is one, otherwise the listing or post
-- with the best likes-minus-nos from votes cast or changed in the last 7 days (at least 3 likes, so one vote can't win).
create or replace function public.current_pick(p_site text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with team as (
    select jsonb_build_object('source','team','kind',kind,'target_id',target_id,'note',note) j
    from public.weekly_picks where site = p_site and week_start = public.pick_week()
  ), cand as (
    select 'event'::text kind, e.id target_id, e.id event_id from public.events e where e.site = p_site and e.status = 'live'
    union all
    select 'post', p.id::text, p.event_id from public.posts p join public.events e on e.id = p.event_id where e.site = p_site and p.status = 'live'
  ), scored as (
    select c.kind, c.target_id, c.event_id,
      count(*) filter (where v.value = 1) likes, count(*) filter (where v.value = -1) nos
    from cand c join public.votes v on v.target_type = c.kind and v.target_id = c.target_id
    where coalesce(v.updated_at, v.created_at) > now() - interval '7 days'
    group by 1,2,3
  ), best as (
    select jsonb_build_object('source','votes','kind',kind,'target_id',target_id,'event_id',event_id,'likes',likes,'score',likes - nos) j
    from scored where likes >= 3 order by likes - nos desc, likes desc limit 1
  )
  select coalesce((select j from team), (select j from best)) $$;
revoke execute on function public.set_pick(text,text,text,text), public.clear_pick(text) from public, anon;
grant execute on function public.set_pick(text,text,text,text), public.clear_pick(text) to authenticated;
grant execute on function public.current_pick(text), public.pick_week() to anon, authenticated;
