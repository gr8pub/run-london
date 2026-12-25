-- forefoot 007 (25 Dec 2026): roles start as invitations and become active only when the person accepts the role terms.
-- Every invitation, acceptance, decline and removal is recorded in role_events and emailed (to the person and the records inbox).
create extension if not exists pg_net with schema extensions;
alter table public.staff add column if not exists status text not null default 'invited' check (status in ('invited','active')),
  add column if not exists terms_version text, add column if not exists accepted_at timestamptz;
update public.staff set status = 'active', terms_version = coalesce(terms_version, 'founder'), accepted_at = coalesce(accepted_at, now()) where role = 'owner';
create table if not exists public.role_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null, role text not null, scope text not null,
  kind text not null check (kind in ('invited','accepted','declined','removed')),
  terms_version text, by_user uuid, created_at timestamptz not null default now(), notified_at timestamptz);
alter table public.role_events enable row level security;
revoke all on public.role_events from anon, authenticated, public;
grant select on public.role_events to authenticated;
drop policy if exists role_events_read on public.role_events;
create policy role_events_read on public.role_events for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
-- Only accepted roles count
create or replace function public.staff_level(p_site text default null) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(max(case s.role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0)
  from public.staff s where s.user_id = auth.uid() and s.status = 'active' and (s.scope = 'all' or p_site is null or s.scope = p_site) $$;
drop function if exists public.my_staff();
create function public.my_staff() returns table(role text, scope text, status text, terms_version text, accepted_at timestamptz)
language sql stable security definer set search_path = '' as $$ select s.role, s.scope, s.status, s.terms_version, s.accepted_at from public.staff s where s.user_id = auth.uid() $$;
drop function if exists public.list_staff();
create function public.list_staff() returns table(email text, role text, scope text, status text, terms_version text, accepted_at timestamptz, added_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.staff_level(null) < 3 then raise exception 'Admins only'; end if;
  return query select u.email::text, s.role, s.scope, s.status, s.terms_version, s.accepted_at, s.added_at from public.staff s join auth.users u on u.id = s.user_id order by s.scope, s.role;
end $$;
create or replace function public.grant_role(p_email text, p_role text, p_scope text default 'all') returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_mail text; v_mine int; v_want int;
begin
  v_want := case p_role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 else 0 end;
  if v_want = 0 then raise exception 'Unknown role'; end if;
  select coalesce(max(case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0) into v_mine
    from public.staff where user_id = auth.uid() and status = 'active' and (scope = 'all' or scope = p_scope);
  if not (v_mine = 4 or (v_mine = 3 and v_want <= 2)) then raise exception 'You cannot give this role'; end if;
  select id, email into v_uid, v_mail from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No account with that email yet. Ask them to sign in once first.'; end if;
  insert into public.staff(user_id, role, scope, added_by, status, terms_version, accepted_at) values (v_uid, p_role, p_scope, auth.uid(), 'invited', null, null)
    on conflict (user_id, scope) do update set role = excluded.role, added_by = auth.uid(), added_at = now(), status = 'invited', terms_version = null, accepted_at = null;
  insert into public.role_events(user_id, email, role, scope, kind, by_user) values (v_uid, v_mail, p_role, p_scope, 'invited', auth.uid());
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_invited', null, jsonb_build_object('role', p_role, 'scope', p_scope, 'user', v_uid));
end $$;
create or replace function public.accept_role(p_scope text, p_terms_version text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.staff; v_mail text;
begin
  if p_terms_version is null or char_length(p_terms_version) not between 5 and 40 then raise exception 'Terms version missing'; end if;
  select * into s from public.staff where user_id = auth.uid() and scope = p_scope and status = 'invited' for update;
  if not found then raise exception 'No role invitation waiting'; end if;
  update public.staff set status = 'active', terms_version = p_terms_version, accepted_at = now() where user_id = auth.uid() and scope = p_scope;
  select email into v_mail from auth.users where id = auth.uid();
  insert into public.role_events(user_id, email, role, scope, kind, terms_version, by_user) values (auth.uid(), v_mail, s.role, p_scope, 'accepted', p_terms_version, auth.uid());
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_accepted', null, jsonb_build_object('role', s.role, 'scope', p_scope, 'terms', p_terms_version));
end $$;
create or replace function public.decline_role(p_scope text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.staff; v_mail text;
begin
  select * into s from public.staff where user_id = auth.uid() and scope = p_scope for update;
  if not found then raise exception 'No role to decline'; end if;
  if s.role = 'owner' and (select count(*) from public.staff where role = 'owner' and status = 'active') <= 1 then raise exception 'Cannot remove the last owner'; end if;
  delete from public.staff where user_id = auth.uid() and scope = p_scope;
  select email into v_mail from auth.users where id = auth.uid();
  insert into public.role_events(user_id, email, role, scope, kind, by_user) values (auth.uid(), v_mail, s.role, p_scope, 'declined', auth.uid());
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_declined', null, jsonb_build_object('role', s.role, 'scope', p_scope));
end $$;
create or replace function public.revoke_role(p_email text, p_scope text default 'all') returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_mail text; v_mine int; v_theirs int; v_role text;
begin
  select id, email into v_uid, v_mail from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No such account'; end if;
  select coalesce(max(case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0) into v_mine
    from public.staff where user_id = auth.uid() and status = 'active' and (scope = 'all' or scope = p_scope);
  select role, case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end into v_role, v_theirs
    from public.staff where user_id = v_uid and scope = p_scope;
  if v_role is null then raise exception 'No such role'; end if;
  if not (v_mine = 4 or (v_mine = 3 and v_theirs <= 2)) then raise exception 'You cannot remove this role'; end if;
  if v_theirs = 4 and (select count(*) from public.staff where role = 'owner' and status = 'active') <= 1 then raise exception 'Cannot remove the last owner'; end if;
  delete from public.staff where user_id = v_uid and scope = p_scope;
  insert into public.role_events(user_id, email, role, scope, kind, by_user) values (v_uid, v_mail, v_role, p_scope, 'removed', auth.uid());
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_removed', null, jsonb_build_object('scope', p_scope, 'user', v_uid));
end $$;
revoke execute on function public.my_staff(), public.list_staff(), public.accept_role(text, text), public.decline_role(text) from public, anon;
grant execute on function public.my_staff(), public.list_staff(), public.accept_role(text, text), public.decline_role(text) to authenticated;
-- Record emails: claims, requests and role events call the notify-record edge function (never blocks the action if email fails)
alter table public.claims add column if not exists notified_at timestamptz;
alter table public.requests add column if not exists notified_at timestamptz;
create or replace function public.notify_record() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform net.http_post(
    url := 'https://pwlwndvcpsbqjlchvrrx.supabase.co/functions/v1/notify-record',
    body := jsonb_build_object('table', tg_table_name, 'id', new.id),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  return new;
exception when others then
  return new;
end $$;
revoke execute on function public.notify_record() from public, anon, authenticated;
drop trigger if exists claims_notify on public.claims;
create trigger claims_notify after insert on public.claims for each row execute function public.notify_record();
drop trigger if exists requests_notify on public.requests;
create trigger requests_notify after insert on public.requests for each row execute function public.notify_record();
drop trigger if exists role_events_notify on public.role_events;
create trigger role_events_notify after insert on public.role_events for each row execute function public.notify_record();
