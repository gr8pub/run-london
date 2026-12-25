-- forefoot 006 (25 Dec 2026): staff roles with site scope, listing co-hosts, member trust, room to grow.
-- 1. Sites as data (new sites need a row, not a code change)
create table if not exists public.sites (
  id text primary key check (id ~ '^[a-z0-9-]{2,30}$'),
  name text not null, domain text, created_at timestamptz not null default now());
alter table public.sites enable row level security;
revoke all on public.sites from anon, authenticated, public;
grant select on public.sites to anon, authenticated;
drop policy if exists sites_read on public.sites;
create policy sites_read on public.sites for select to anon, authenticated using (true);
insert into public.sites(id, name, domain) values ('dance','Forefoot Dance','dance.forefoot.org'), ('run','Forefoot Run','run.forefoot.org'), ('gr8pub','Be.Gr8.pub','be.gr8.pub') on conflict (id) do nothing;
alter table public.events drop constraint if exists events_site_check;
alter table public.events drop constraint if exists events_site_fk;
alter table public.events add constraint events_site_fk foreign key (site) references public.sites(id);
-- 2. Organisations (a club or school with many listings) and extra listing fields
create table if not exists public.orgs (
  id bigint generated always as identity primary key,
  site text not null references public.sites(id),
  name text not null check (char_length(name) between 2 and 120),
  colour text not null default 'c1' check (colour in ('c1','c2','c3','c4','c5','c6','c7','c8')),
  links jsonb not null default '{}'::jsonb, verified_at timestamptz, created_at timestamptz not null default now());
alter table public.orgs enable row level security;
revoke all on public.orgs from anon, authenticated, public;
grant select (id, site, name, colour, links, verified_at) on public.orgs to anon, authenticated;
drop policy if exists orgs_read on public.orgs;
create policy orgs_read on public.orgs for select to anon, authenticated using (true);
alter table public.events add column if not exists country text not null default 'GB' check (country ~ '^[A-Z]{2}$'),
  add column if not exists tags text[] not null default '{}', add column if not exists org_id bigint references public.orgs(id) on delete set null;
grant select (country, tags, org_id) on public.events to anon;
create index if not exists events_country_idx on public.events(country);
-- 3. Staff roles: owner > admin > moderator > editor, each for one site or 'all'
create table if not exists public.staff (
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','moderator','editor')),
  scope text not null default 'all' check (scope ~ '^[a-z0-9-]{2,30}$'),
  added_by uuid, added_at timestamptz not null default now(),
  primary key (user_id, scope));
alter table public.staff enable row level security;
revoke all on public.staff from anon, authenticated, public;
create or replace function public.staff_level(p_site text default null) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(max(case s.role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0)
  from public.staff s where s.user_id = auth.uid() and (s.scope = 'all' or p_site is null or s.scope = p_site) $$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = auth.uid()) or public.staff_level(null) >= 3 $$;
insert into public.staff(user_id, role, scope) select user_id, 'owner', 'all' from public.admins on conflict do nothing;
create or replace function public.my_staff() returns table(role text, scope text)
language sql stable security definer set search_path = '' as $$ select s.role, s.scope from public.staff s where s.user_id = auth.uid() $$;
create or replace function public.list_staff() returns table(email text, role text, scope text, added_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.staff_level(null) < 3 then raise exception 'Admins only'; end if;
  return query select u.email::text, s.role, s.scope, s.added_at from public.staff s join auth.users u on u.id = s.user_id order by s.scope, s.role;
end $$;
create or replace function public.grant_role(p_email text, p_role text, p_scope text default 'all') returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_mine int; v_want int;
begin
  v_want := case p_role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 else 0 end;
  if v_want = 0 then raise exception 'Unknown role'; end if;
  select coalesce(max(case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0) into v_mine
    from public.staff where user_id = auth.uid() and (scope = 'all' or scope = p_scope);
  if not (v_mine = 4 or (v_mine = 3 and v_want <= 2)) then raise exception 'You cannot give this role'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No account with that email yet. Ask them to sign in once first.'; end if;
  insert into public.staff(user_id, role, scope, added_by) values (v_uid, p_role, p_scope, auth.uid())
    on conflict (user_id, scope) do update set role = excluded.role, added_by = auth.uid(), added_at = now();
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_granted', null, jsonb_build_object('role', p_role, 'scope', p_scope, 'user', v_uid));
end $$;
create or replace function public.revoke_role(p_email text, p_scope text default 'all') returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_mine int; v_theirs int;
begin
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No such account'; end if;
  select coalesce(max(case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0) into v_mine
    from public.staff where user_id = auth.uid() and (scope = 'all' or scope = p_scope);
  select coalesce(max(case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0) into v_theirs
    from public.staff where user_id = v_uid and scope = p_scope;
  if not (v_mine = 4 or (v_mine = 3 and v_theirs <= 2)) then raise exception 'You cannot remove this role'; end if;
  if v_theirs = 4 and (select count(*) from public.staff where role = 'owner') <= 1 then raise exception 'Cannot remove the last owner'; end if;
  delete from public.staff where user_id = v_uid and scope = p_scope;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_removed', null, jsonb_build_object('scope', p_scope, 'user', v_uid));
end $$;
-- 4. Listing co-hosts (like Meetup co-organisers): the owner adds people who can edit the listing and check its posts
create table if not exists public.event_members (
  event_id text not null references public.events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'co_host' check (role in ('co_host')),
  added_by uuid, added_at timestamptz not null default now(),
  primary key (event_id, user_id));
alter table public.event_members enable row level security;
revoke all on public.event_members from anon, authenticated, public;
grant select on public.event_members to authenticated;
drop policy if exists event_members_read on public.event_members;
create policy event_members_read on public.event_members for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
create or replace function public.can_manage_event(p_event text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events e where e.id = p_event and e.owner_id = auth.uid())
      or exists (select 1 from public.event_members m where m.event_id = p_event and m.user_id = auth.uid())
      or public.staff_level((select site from public.events where id = p_event)) >= 1 $$;
create or replace function public.add_cohost(p_event text, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if not (exists (select 1 from public.events where id = p_event and owner_id = auth.uid()) or public.is_admin()) then raise exception 'Only the listing owner can add co-hosts'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No account with that email yet. Ask them to sign in once first.'; end if;
  if (select count(*) from public.event_members where event_id = p_event) >= 10 then raise exception 'Up to 10 co-hosts per listing'; end if;
  insert into public.event_members(event_id, user_id, added_by) values (p_event, v_uid, auth.uid()) on conflict do nothing;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'cohost_added', p_event, jsonb_build_object('user', v_uid));
end $$;
create or replace function public.remove_cohost(p_event text, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if not (exists (select 1 from public.events where id = p_event and owner_id = auth.uid()) or public.is_admin() or v_uid = auth.uid()) then raise exception 'Not allowed'; end if;
  delete from public.event_members where event_id = p_event and user_id = v_uid;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'cohost_removed', p_event, jsonb_build_object('user', v_uid));
end $$;
create or replace function public.list_cohosts(p_event text) returns table(email text, added_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (exists (select 1 from public.events where id = p_event and owner_id = auth.uid()) or public.is_admin()) then raise exception 'Not allowed'; end if;
  return query select u.email::text, m.added_at from public.event_members m join auth.users u on u.id = m.user_id where m.event_id = p_event;
end $$;
drop policy if exists events_update on public.events;
create policy events_update on public.events for update to authenticated using ((select public.can_manage_event(id)) or (select public.is_admin())) with check ((select public.can_manage_event(id)) or (select public.is_admin()));
-- 5. Moderators and editors get exactly their part
drop policy if exists requests_read_staff on public.requests;
create policy requests_read_staff on public.requests for select to authenticated using ((select public.staff_level(null)) >= 2);
drop policy if exists posts_read_team on public.posts;
create policy posts_read_team on public.posts for select to authenticated using ((select public.can_manage_event(event_id)) or (select public.staff_level(null)) >= 2);
create or replace function public.moderate_post(p_post bigint, p_status text, p_featured boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_event text; v_site text;
begin
  if p_status not in ('live','hidden') then raise exception 'bad status'; end if;
  select p.event_id, e.site into v_event, v_site from public.posts p join public.events e on e.id = p.event_id where p.id = p_post;
  if v_event is null then raise exception 'no such post'; end if;
  if not (public.staff_level(v_site) >= 2 or exists (select 1 from public.events where id = v_event and owner_id = auth.uid())
          or exists (select 1 from public.event_members where event_id = v_event and user_id = auth.uid())) then
    raise exception 'Only the listing team or a moderator can do this';
  end if;
  update public.posts set status = p_status, featured = (p_status = 'live' and coalesce(p_featured, false)), decided_by = auth.uid(), decided_at = now() where id = p_post;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'post_' || p_status, v_event, jsonb_build_object('post', p_post, 'featured', p_featured));
end $$;
create or replace function public.decide_request(p_request bigint, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_event text; v_site text;
begin
  select r.event_id, e.site into v_event, v_site from public.requests r left join public.events e on e.id = r.event_id where r.id = p_request;
  if public.staff_level(v_site) < 2 then raise exception 'Moderators and admins only'; end if;
  if p_status not in ('done','rejected') then raise exception 'bad status'; end if;
  update public.requests set status = p_status, decided_at = now(), decided_by = auth.uid(), decision_note = p_note where id = p_request and status = 'pending';
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'request_' || p_status, v_event, jsonb_build_object('request', p_request, 'note', p_note));
end $$;
create or replace function public.decide_link(p_event text, p_apply boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.events;
begin
  select * into e from public.events where id = p_event for update;
  if not found or e.pending_link is null then raise exception 'No booking link waiting for that listing'; end if;
  if public.staff_level(e.site) < 1 then raise exception 'Editors and above only'; end if;
  update public.events set data = case when p_apply then (case when e.pending_link = '' then data - 'link' else jsonb_set(data, '{link}', to_jsonb(e.pending_link)) end) else data end,
    pending_link = null, pending_link_at = null where id = p_event;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), case when p_apply then 'link_applied' else 'link_discarded' end, p_event, jsonb_build_object('link', e.pending_link));
end $$;
-- 6. Member trust (like Discourse trust levels): after 3 approved posts, none hidden in 90 days, and an account 14+ days old, new posts publish at once (still reportable)
drop policy if exists posts_insert_own on public.posts;
create policy posts_insert_own on public.posts for insert to authenticated with check (user_id = (select auth.uid()) and featured = false);
create or replace function public.posts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.posts where user_id = new.user_id and status = 'pending') >= 10 then raise exception 'Too many posts waiting. Please wait for them to be checked.'; end if;
  if (select count(*) from public.posts where user_id = new.user_id and created_at > now() - interval '1 day') >= 20 then raise exception 'Daily limit reached.'; end if;
  new.status := 'pending';
  if (select count(*) from public.posts where user_id = new.user_id and status = 'live') >= 3
     and not exists (select 1 from public.posts where user_id = new.user_id and status = 'hidden' and decided_at > now() - interval '90 days')
     and (select created_at from auth.users where id = new.user_id) < now() - interval '14 days' then
    new.status := 'live';
  end if;
  insert into public.audit_log(actor, action, event_id, detail) values (new.user_id, 'post_insert', new.event_id, jsonb_build_object('url', new.url, 'auto_live', new.status = 'live'));
  return new;
end $$;
-- 7. Votes reusable for more item types (projects for Be.Gr8.pub, organisations)
alter table public.votes drop constraint if exists votes_target_type_check;
alter table public.votes add constraint votes_target_type_check check (target_type in ('post','event','org','project'));
-- Execute rights
revoke execute on function public.staff_level(text), public.my_staff(), public.list_staff(), public.grant_role(text, text, text), public.revoke_role(text, text),
  public.can_manage_event(text), public.add_cohost(text, text), public.remove_cohost(text, text), public.list_cohosts(text) from public, anon;
grant execute on function public.staff_level(text), public.my_staff(), public.list_staff(), public.grant_role(text, text, text), public.revoke_role(text, text),
  public.can_manage_event(text), public.add_cohost(text, text), public.remove_cohost(text, text), public.list_cohosts(text) to authenticated;
