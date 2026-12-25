-- forefoot 008 (25 Dec 2026): fixes from the 25 Dec red team of the roles design, plus email function access.
-- A. Giving a role can't overwrite someone as senior as you, and can never leave zero owners.
create or replace function public.grant_role(p_email text, p_role text, p_scope text default 'all') returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid; v_mail text; v_mine int; v_want int; v_theirs int; v_their_role text;
begin
  v_want := case p_role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 else 0 end;
  if v_want = 0 then raise exception 'Unknown role'; end if;
  select coalesce(max(case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0) into v_mine
    from public.staff where user_id = auth.uid() and status = 'active' and (scope = 'all' or scope = p_scope);
  if not (v_mine = 4 or (v_mine = 3 and v_want <= 2)) then raise exception 'You cannot give this role'; end if;
  select id, email into v_uid, v_mail from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No account with that email yet. Ask them to sign in once first.'; end if;
  select role, case role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end into v_their_role, v_theirs
    from public.staff where user_id = v_uid and scope = p_scope;
  if coalesce(v_theirs, 0) >= v_mine and v_mine < 4 then raise exception 'That person already holds a role as senior as yours'; end if;
  if v_their_role = 'owner' and p_role <> 'owner' and (select count(*) from public.staff where role = 'owner' and status = 'active') <= 1 then
    raise exception 'Cannot change the last owner';
  end if;
  insert into public.staff(user_id, role, scope, added_by, status, terms_version, accepted_at) values (v_uid, p_role, p_scope, auth.uid(), 'invited', null, null)
    on conflict (user_id, scope) do update set role = excluded.role, added_by = auth.uid(), added_at = now(), status = 'invited', terms_version = null, accepted_at = null;
  insert into public.role_events(user_id, email, role, scope, kind, by_user) values (v_uid, v_mail, p_role, p_scope, 'invited', auth.uid());
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'role_invited', null, jsonb_build_object('role', p_role, 'scope', p_scope, 'user', v_uid));
end $$;
-- B. Full admin powers only for scope 'all'. Site admins act and read only on their own site. The old admins list no longer grants anything.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff s where s.user_id = auth.uid() and s.status = 'active' and s.scope = 'all' and s.role in ('owner','admin')) $$;
create or replace function public.event_site(p_event text) returns text
language sql stable security definer set search_path = '' as $$ select site from public.events where id = p_event $$;
create or replace function public.approve_claim(p_claim bigint, p_colour text default 'c1', p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.claims;
begin
  select * into c from public.claims where id = p_claim and status = 'pending' for update;
  if not found then raise exception 'No pending claim with that id'; end if;
  if public.staff_level(public.event_site(c.event_id)) < 3 then raise exception 'Admins for this site only'; end if;
  update public.claims set status = 'approved', decided_at = now(), decided_by = auth.uid(), decision_note = p_note where id = p_claim;
  update public.claims set status = 'rejected', decided_at = now(), decided_by = auth.uid(), decision_note = 'Another claim for this listing was approved'
    where event_id = c.event_id and status = 'pending' and id <> p_claim;
  update public.events set owner_id = c.user_id, owner_name = c.organiser_name,
    owner_colour = case when p_colour in ('c1','c2','c3','c4','c5','c6','c7','c8') then p_colour else 'c1' end, verified_at = now() where id = c.event_id;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'claim_approved', c.event_id, jsonb_build_object('claim_id', p_claim, 'owner', c.user_id, 'organiser_name', c.organiser_name, 'note', p_note));
end $$;
create or replace function public.reject_claim(p_claim bigint, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_event text;
begin
  select event_id into v_event from public.claims where id = p_claim and status = 'pending';
  if v_event is null then raise exception 'No pending claim with that id'; end if;
  if public.staff_level(public.event_site(v_event)) < 3 then raise exception 'Admins for this site only'; end if;
  update public.claims set status = 'rejected', decided_at = now(), decided_by = auth.uid(), decision_note = p_note where id = p_claim;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'claim_rejected', v_event, jsonb_build_object('claim_id', p_claim, 'note', p_note));
end $$;
create or replace function public.release_listing(p_event text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.staff_level(public.event_site(p_event)) < 3 then raise exception 'Admins for this site only'; end if;
  update public.events set owner_id = null, owner_name = null, verified_at = null where id = p_event;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'ownership_removed', p_event, null);
end $$;
-- Reads follow the same site rule
drop policy if exists claims_read on public.claims;
create policy claims_read on public.claims for select to authenticated using (user_id = (select auth.uid()) or (select public.staff_level(public.event_site(event_id))) >= 3);
drop policy if exists audit_read_admin on public.audit_log;
create policy audit_read_admin on public.audit_log for select to authenticated using ((select public.is_admin()) or (event_id is not null and (select public.staff_level(public.event_site(event_id))) >= 3));
drop policy if exists requests_read_staff on public.requests;
create policy requests_read_staff on public.requests for select to authenticated using (
  (select public.staff_level(coalesce(public.event_site(event_id), substring(message from 'Site: ([a-z0-9-]+)'), 'all-sites-only'))) >= 2 or (select public.is_admin()));
drop policy if exists posts_read_team on public.posts;
create policy posts_read_team on public.posts for select to authenticated using ((select public.can_manage_event(event_id)) or (select public.staff_level(public.event_site(event_id))) >= 2);
drop policy if exists requests_read on public.requests;
create policy requests_read on public.requests for select to authenticated using (user_id = (select auth.uid()));
create or replace function public.list_staff() returns table(email text, role text, scope text, status text, terms_version text, accepted_at timestamptz, added_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.staff_level(null) < 3 then raise exception 'Admins only'; end if;
  return query select u.email::text, s.role, s.scope, s.status, s.terms_version, s.accepted_at, s.added_at
    from public.staff s join auth.users u on u.id = s.user_id
    where public.is_admin() or exists (select 1 from public.staff me where me.user_id = auth.uid() and me.status = 'active' and me.role in ('owner','admin') and me.scope = s.scope)
    order by s.scope, s.role;
end $$;
create or replace function public.add_cohost(p_event text, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid;
begin
  if not (exists (select 1 from public.events where id = p_event and owner_id = auth.uid()) or public.staff_level(public.event_site(p_event)) >= 3) then raise exception 'Only the listing owner can add co-hosts'; end if;
  select id into v_uid from auth.users where lower(email) = lower(trim(p_email));
  if v_uid is null then raise exception 'No account with that email yet. Ask them to sign in once first.'; end if;
  if (select count(*) from public.event_members where event_id = p_event) >= 10 then raise exception 'Up to 10 co-hosts per listing'; end if;
  insert into public.event_members(event_id, user_id, added_by) values (p_event, v_uid, auth.uid()) on conflict do nothing;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'cohost_added', p_event, jsonb_build_object('user', v_uid));
end $$;
-- C. A hidden post can't be deleted by its author, so its trust penalty stays.
drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts for delete to authenticated using ((user_id = (select auth.uid()) and status <> 'hidden') or (select public.is_admin()));
-- D. The email function (service role) reads and stamps the records it copies.
grant select, update on public.claims, public.requests, public.role_events to service_role;
grant select on public.events to service_role;
revoke execute on function public.event_site(text) from public, anon;
grant execute on function public.event_site(text) to authenticated;
