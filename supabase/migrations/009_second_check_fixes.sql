-- forefoot 009 (25 Dec 2026): fixes from the independent check of 008.
-- Strict site level: with no site, only all-sites roles count (staff_level(null) counts any scope).
create or replace function public.staff_level_at(p_site text) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(max(case s.role when 'owner' then 4 when 'admin' then 3 when 'moderator' then 2 when 'editor' then 1 end), 0)
  from public.staff s where s.user_id = auth.uid() and s.status = 'active' and (s.scope = 'all' or (p_site is not null and s.scope = p_site)) $$;
revoke execute on function public.staff_level_at(text) from public, anon;
grant execute on function public.staff_level_at(text) to authenticated;

-- 3. Requests carry their own site, set by the page and overridden by the listing's site when there is one.
alter table public.requests add column if not exists site text check (site in ('dance','run'));
update public.requests r set site = coalesce((select e.site from public.events e where e.id = r.event_id), substring(r.message from 'Site: (dance|run)')) where site is null;
create or replace function public.requests_set_site() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.event_id is not null then new.site := (select site from public.events where id = new.event_id); end if;
  return new;
end $$;
drop trigger if exists requests_set_site on public.requests;
create trigger requests_set_site before insert or update of event_id, site on public.requests for each row execute function public.requests_set_site();
drop policy if exists requests_read_staff on public.requests;
create policy requests_read_staff on public.requests for select to authenticated using ((select public.staff_level_at(site)) >= 2);

-- 2. Deciding a request follows the request's own site; no site means all-sites staff only.
create or replace function public.decide_request(p_request bigint, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_event text; v_site text;
begin
  select event_id, site into v_event, v_site from public.requests where id = p_request;
  if not found then raise exception 'No such request'; end if;
  if public.staff_level_at(v_site) < 2 then raise exception 'Moderators and admins for this site only'; end if;
  if p_status not in ('done','rejected') then raise exception 'bad status'; end if;
  update public.requests set status = p_status, decided_at = now(), decided_by = auth.uid(), decision_note = p_note where id = p_request and status = 'pending';
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'request_' || p_status, v_event, jsonb_build_object('request', p_request, 'note', p_note));
end $$;

-- 1. A hidden post can be changed only by a site moderator or above who did not write it. Owners may still publish their own pending posts on their own listing.
create or replace function public.moderate_post(p_post bigint, p_status text, p_featured boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_event text; v_site text; v_author uuid; v_now text;
begin
  if p_status not in ('live','hidden') then raise exception 'bad status'; end if;
  select p.event_id, e.site, p.user_id, p.status into v_event, v_site, v_author, v_now
    from public.posts p join public.events e on e.id = p.event_id where p.id = p_post;
  if v_event is null then raise exception 'no such post'; end if;
  if v_now = 'hidden' then
    if public.staff_level_at(v_site) < 2 or v_author = auth.uid() then raise exception 'Only a moderator who did not write it can change a hidden post'; end if;
  elsif not (public.staff_level_at(v_site) >= 2 or exists (select 1 from public.events where id = v_event and owner_id = auth.uid())
          or exists (select 1 from public.event_members where event_id = v_event and user_id = auth.uid())) then
    raise exception 'Only the listing team or a moderator can do this';
  end if;
  update public.posts set status = p_status, featured = (p_status = 'live' and coalesce(p_featured, false)), decided_by = auth.uid(), decided_at = now() where id = p_post;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'post_' || p_status, v_event, jsonb_build_object('post', p_post, 'featured', p_featured));
end $$;

-- 4. Nobody can change their own role through Give role.
create or replace function public.grant_role_self_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and new.user_id = auth.uid() and new.status = 'invited' then
    raise exception 'You cannot change your own role';
  end if;
  return new;
end $$;
drop trigger if exists staff_self_guard on public.staff;
create trigger staff_self_guard before insert or update on public.staff for each row execute function public.grant_role_self_guard();
