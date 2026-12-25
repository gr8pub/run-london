-- forefoot 013 (prepared 25 Dec 2026, NOT YET APPLIED): self-edited club pages.
-- A club's owner or co-host (or a site admin) saves a bio and links; the nightly build publishes them.
create or replace function public.club_slug(p_name text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(nullif(left(trim(both '-' from regexp_replace(replace(lower(coalesce(p_name, '')), '&', ' and '), '[^a-z0-9]+', '-', 'g')), 60), ''), 'club') $$;

create table if not exists public.club_profiles (
  site text not null check (site in ('dance','run')),
  slug text not null check (slug ~ '^[a-z0-9-]{1,60}$'),
  bio text check (bio is null or char_length(bio) <= 600),
  links jsonb not null default '{}'::jsonb check (jsonb_typeof(links) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (site, slug)
);
alter table public.club_profiles enable row level security;
revoke all on public.club_profiles from anon, authenticated;
grant select (site, slug, bio, links, updated_at) on public.club_profiles to anon, authenticated;
create policy club_profiles_read on public.club_profiles for select to anon, authenticated using (true);

-- Who may edit a club page: the owner or a co-host of any live listing of that club on that site, or a site admin.
create or replace function public.can_edit_club(p_site text, p_slug text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.staff_level_at(p_site) >= 3 or exists (
    select 1 from public.events e
    where e.site = p_site and e.status = 'live' and public.club_slug(e.data->>'organiser') = p_slug
      and (e.owner_id = auth.uid() or exists (select 1 from public.event_members m where m.event_id = e.id and m.user_id = auth.uid()))) $$;

create or replace function public.save_club_profile(p_site text, p_slug text, p_bio text, p_links jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare k text; v text; clean jsonb := '{}'::jsonb;
  allowed text[] := array['website','instagram','strava','meetup','eventbrite','facebook','tiktok','whatsapp','tickets','youtube'];
begin
  if not public.can_edit_club(p_site, p_slug) then raise exception 'Only this club''s owner, co-hosts or a site admin can edit its page'; end if;
  for k, v in select * from jsonb_each_text(coalesce(p_links, '{}'::jsonb)) loop
    if k = any(allowed) and v ~ '^https://[^\s<>"]{4,300}$' then clean := clean || jsonb_build_object(k, v); end if;
  end loop;
  insert into public.club_profiles(site, slug, bio, links, updated_at, updated_by)
    values (p_site, p_slug, nullif(left(trim(coalesce(p_bio, '')), 600), ''), clean, now(), auth.uid())
    on conflict (site, slug) do update set bio = excluded.bio, links = excluded.links, updated_at = now(), updated_by = auth.uid();
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'club_profile_saved', null, jsonb_build_object('site', p_site, 'slug', p_slug));
end $$;
revoke execute on function public.can_edit_club(text,text), public.save_club_profile(text,text,text,jsonb) from public, anon;
grant execute on function public.can_edit_club(text,text), public.save_club_profile(text,text,text,jsonb) to authenticated;
grant execute on function public.club_slug(text) to anon, authenticated;
