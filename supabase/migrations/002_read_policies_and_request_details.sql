-- forefoot 002: split read policy; full name + details on claims; fix/remove requests
drop policy if exists events_read on public.events;
create policy events_read_anon on public.events for select to anon using (status = 'live');
create policy events_read_auth on public.events for select to authenticated
  using (status = 'live' or owner_id = (select auth.uid()) or (select public.is_admin()));

alter table public.claims
  add column if not exists full_name text,
  add column if not exists role text,
  add column if not exists contact_phone text,
  add column if not exists social_url text,
  add column if not exists relation text,
  add column if not exists verify_method text,
  add column if not exists consent_version text,
  add column if not exists consent_at timestamptz default now();
update public.claims set full_name = organiser_name, role = 'other', relation = 'other', verify_method = 'other', consent_version = 'pre-2026-12-24' where full_name is null;
alter table public.claims alter column full_name set not null, alter column role set not null,
  alter column relation set not null, alter column verify_method set not null, alter column consent_version set not null;
alter table public.claims
  add constraint claims_full_name_chk check (char_length(btrim(full_name)) between 3 and 120 and btrim(full_name) ~ '\s'),
  add constraint claims_role_chk check (role in ('organiser','co-organiser','teacher','venue','promoter','brand','other')),
  add constraint claims_phone_chk check (contact_phone is null or contact_phone ~ '^[+0-9 ()-]{7,20}$'),
  add constraint claims_social_chk check (social_url is null or social_url ~ '^https://'),
  add constraint claims_relation_chk check (relation in ('founded_and_run','run_not_founded','co_run','work_for_owner','other')),
  add constraint claims_verify_chk check (verify_method in ('code_on_social','code_on_website','email_from_domain','listed_on_official_page','other'));
grant insert (full_name, role, contact_phone, social_url, relation, verify_method, consent_version) on public.claims to authenticated;

create table if not exists public.requests (
  id bigint generated always as identity primary key,
  event_id text references public.events(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  full_name text not null check (char_length(btrim(full_name)) between 3 and 120 and btrim(full_name) ~ '\s'),
  relationship text not null check (relationship in ('organiser','attendee','venue','teacher','other')),
  kind text not null check (kind in ('fix','cancelled','remove','new','other')),
  message text not null check (char_length(btrim(message)) between 10 and 1000),
  evidence_url text check (evidence_url is null or evidence_url ~ '^https://'),
  status text not null default 'pending' check (status in ('pending','done','rejected')),
  decided_at timestamptz, decided_by uuid,
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  consent_version text not null,
  consent_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.requests enable row level security;
create index if not exists requests_status_idx on public.requests(status, created_at);
create index if not exists requests_user_idx on public.requests(user_id);
create index if not exists requests_event_idx on public.requests(event_id);
revoke all on public.requests from anon, authenticated, public;
grant select on public.requests to authenticated;
grant insert (event_id, full_name, relationship, kind, message, evidence_url, consent_version) on public.requests to authenticated;
create policy requests_insert_own on public.requests for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'pending');
create policy requests_read on public.requests for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.requests_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.requests where user_id = new.user_id and status = 'pending') >= 10 then
    raise exception 'Too many open requests. Please wait for a reply.';
  end if;
  insert into public.audit_log(actor, action, event_id, detail)
  values (new.user_id, 'request_' || new.kind, new.event_id,
          jsonb_build_object('relationship', new.relationship, 'full_name', new.full_name));
  return new;
end $$;
drop trigger if exists requests_guard_t on public.requests;
create trigger requests_guard_t before insert on public.requests for each row execute function public.requests_guard();
revoke execute on function public.requests_guard() from public, anon, authenticated;

create or replace function public.decide_request(p_request bigint, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_event text;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_status not in ('done','rejected') then raise exception 'bad status'; end if;
  update public.requests set status = p_status, decided_at = now(), decided_by = auth.uid(), decision_note = p_note
   where id = p_request and status = 'pending' returning event_id into v_event;
  insert into public.audit_log(actor, action, event_id, detail)
  values (auth.uid(), 'request_' || p_status, v_event, jsonb_build_object('request', p_request, 'note', p_note));
end $$;
revoke execute on function public.decide_request(bigint, text, text) from public, anon;
grant execute on function public.decide_request(bigint, text, text) to authenticated;

-- Retention (GDPR storage limitation): admin-run purge of closed personal data
create or replace function public.purge_closed(p_months int default 12)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c int; r int;
begin
  if not public.is_admin() then raise exception 'admin only'; end if;
  if p_months < 6 then raise exception 'minimum 6 months'; end if;
  delete from public.claims where status = 'rejected' and decided_at < now() - make_interval(months => p_months);
  get diagnostics c = row_count;
  delete from public.requests where status <> 'pending' and decided_at < now() - make_interval(months => p_months);
  get diagnostics r = row_count;
  insert into public.audit_log(actor, action, event_id, detail)
  values (auth.uid(), 'purge', null, jsonb_build_object('claims', c, 'requests', r, 'months', p_months));
  return jsonb_build_object('claims_deleted', c, 'requests_deleted', r);
end $$;
revoke execute on function public.purge_closed(int) from public, anon;
grant execute on function public.purge_closed(int) to authenticated;
