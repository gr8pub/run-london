-- forefoot 011 (25 Dec 2026): volunteer sign-up for team roles, usage stats, weekly report and daily alerts.
create extension if not exists pg_cron;

-- Volunteers: anyone signed in can offer to help as moderator or editor for a site.
alter table public.requests drop constraint if exists requests_kind_check;
alter table public.requests add constraint requests_kind_check check (kind in ('fix','cancelled','remove','new','other','volunteer'));
alter table public.requests add column if not exists wants_role text check (wants_role in ('moderator','editor'));
alter table public.requests add constraint requests_volunteer_role check (kind <> 'volunteer' or wants_role is not null) not valid;
grant insert (wants_role) on public.requests to authenticated;

-- A site admin (or owner) turns a volunteer request into a role invitation in one step.
-- grant_role does every seniority check; the person must still read and accept the responsibilities.
create or replace function public.invite_volunteer(p_request bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.requests; v_mail text;
begin
  select * into r from public.requests where id = p_request and kind = 'volunteer' and status = 'pending';
  if not found then raise exception 'No pending volunteer request with that id'; end if;
  if r.site is null then raise exception 'This volunteer request has no site'; end if;
  if public.staff_level_at(r.site) < 3 then raise exception 'Admins for this site only'; end if;
  if r.user_id = auth.uid() then raise exception 'You cannot invite yourself'; end if;
  select email into v_mail from auth.users where id = r.user_id;
  perform public.grant_role(v_mail, r.wants_role, r.site);
  update public.requests set status = 'done', decided_at = now(), decided_by = auth.uid(), decision_note = 'Invited as ' || r.wants_role where id = p_request;
end $$;
revoke execute on function public.invite_volunteer(bigint) from public, anon;
grant execute on function public.invite_volunteer(bigint) to authenticated;

-- Team inbox counts, limited by what the caller may see.
create or replace function public.team_inbox() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'claims', (select count(*) from public.claims c where c.status = 'pending' and public.staff_level_at(public.event_site(c.event_id)) >= 3),
    'requests', (select count(*) from public.requests r where r.status = 'pending' and public.staff_level_at(r.site) >= 2),
    'posts', (select count(*) from public.posts p where p.status = 'pending' and (public.staff_level_at(public.event_site(p.event_id)) >= 2
               or exists (select 1 from public.events e where e.id = p.event_id and e.owner_id = auth.uid())
               or exists (select 1 from public.event_members m where m.event_id = p.event_id and m.user_id = auth.uid()))),
    'volunteers', (select count(*) from public.requests r where r.status = 'pending' and r.kind = 'volunteer' and public.staff_level_at(r.site) >= 3)) $$;
revoke execute on function public.team_inbox() from public, anon;
grant execute on function public.team_inbox() to authenticated;

-- Usage figures for the report. Only the server (service role) can read them.
create table if not exists public.usage_reports (id bigint generated always as identity primary key, kind text not null check (kind in ('weekly','alert')), sent_at timestamptz not null default now(), body jsonb);
alter table public.usage_reports enable row level security;
revoke all on public.usage_reports from anon, authenticated;
grant select, insert on public.usage_reports to service_role;

create or replace function public.usage_stats() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'at', now(),
    'db_bytes', pg_database_size(current_database()),
    'users_total', (select count(*) from auth.users),
    'users_new_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'active_30d', (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
    'signin_emails_24h_min', (select count(*) from auth.users where greatest(confirmation_sent_at, recovery_sent_at, email_change_sent_at) > now() - interval '24 hours'),
    'record_emails_24h', (select count(*) from public.claims where notified_at > now() - interval '24 hours')
       + (select count(*) from public.requests where notified_at > now() - interval '24 hours')
       + 2 * (select count(*) from public.role_events where notified_at > now() - interval '24 hours'),
    'record_emails_30d', (select count(*) from public.claims where notified_at > now() - interval '30 days')
       + (select count(*) from public.requests where notified_at > now() - interval '30 days')
       + 2 * (select count(*) from public.role_events where notified_at > now() - interval '30 days'),
    'listings_db', (select count(*) from public.events),
    'listings_owned', (select count(*) from public.events where owner_id is not null),
    'pending', jsonb_build_object(
       'claims', (select count(*) from public.claims where status = 'pending'),
       'requests', (select count(*) from public.requests where status = 'pending'),
       'posts', (select count(*) from public.posts where status = 'pending'),
       'volunteers', (select count(*) from public.requests where status = 'pending' and kind = 'volunteer')),
    'overdue_7d', jsonb_build_object(
       'claims', (select count(*) from public.claims where status = 'pending' and created_at < now() - interval '7 days'),
       'requests', (select count(*) from public.requests where status = 'pending' and created_at < now() - interval '7 days'),
       'posts', (select count(*) from public.posts where status = 'pending' and created_at < now() - interval '7 days')),
    'week', jsonb_build_object(
       'claims', (select count(*) from public.claims where created_at > now() - interval '7 days'),
       'requests', (select count(*) from public.requests where created_at > now() - interval '7 days'),
       'posts', (select count(*) from public.posts where created_at > now() - interval '7 days'),
       'votes', (select count(*) from public.votes where created_at > now() - interval '7 days'),
       'role_events', (select count(*) from public.role_events where created_at > now() - interval '7 days')),
    'team', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select role || ' (' || scope || ', ' || status || ')' k, count(*) n from public.staff group by 1) t),
    'cron_failures_7d', (select count(*) from cron.job_run_details where status = 'failed' and start_time > now() - interval '7 days')) $$;
revoke execute on function public.usage_stats() from public, anon, authenticated;
grant execute on function public.usage_stats() to service_role;
