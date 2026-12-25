-- forefoot 005: member posts (links to public YouTube/Instagram/TikTok posts) with moderation, and a reusable Like/Meh/No vote.
create table if not exists public.posts (
  id bigint generated always as identity primary key,
  event_id text not null references public.events(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  url text not null check (char_length(url) <= 300 and url ~ '^https://(www\.)?(youtube\.com/(watch\?v=|shorts/)[A-Za-z0-9_-]{6,20}|youtu\.be/[A-Za-z0-9_-]{6,20}|instagram\.com/(p|reel)/[A-Za-z0-9_-]{5,40}|tiktok\.com/@[A-Za-z0-9._-]+/video/[0-9]{8,25})'),
  caption text check (caption is null or char_length(caption) <= 200),
  status text not null default 'pending' check (status in ('pending','live','hidden')),
  featured boolean not null default false,
  decided_by uuid, decided_at timestamptz,
  consent_version text not null,
  created_at timestamptz not null default now()
);
alter table public.posts enable row level security;
create index if not exists posts_event_idx on public.posts(event_id, status);
create index if not exists posts_user_idx on public.posts(user_id);
revoke all on public.posts from anon, authenticated, public;
grant select (id, event_id, url, caption, status, featured, created_at) on public.posts to anon;
grant select on public.posts to authenticated;
grant insert (event_id, url, caption, consent_version) on public.posts to authenticated;
grant delete on public.posts to authenticated;
create policy posts_read_anon on public.posts for select to anon using (status = 'live');
create policy posts_read_auth on public.posts for select to authenticated using (
  status = 'live' or user_id = (select auth.uid()) or (select public.is_admin())
  or exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid())));
create policy posts_insert_own on public.posts for insert to authenticated with check (user_id = (select auth.uid()) and status = 'pending' and featured = false);
create policy posts_delete_own on public.posts for delete to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
create or replace function public.posts_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.posts where user_id = new.user_id and status = 'pending') >= 10 then
    raise exception 'Too many posts waiting. Please wait for them to be checked.';
  end if;
  if (select count(*) from public.posts where user_id = new.user_id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Daily limit reached.';
  end if;
  insert into public.audit_log(actor, action, event_id, detail) values (new.user_id, 'post_insert', new.event_id, jsonb_build_object('url', new.url));
  return new;
end $$;
revoke execute on function public.posts_guard() from public, anon, authenticated;
drop trigger if exists posts_guard_t on public.posts;
create trigger posts_guard_t before insert on public.posts for each row execute function public.posts_guard();
create or replace function public.moderate_post(p_post bigint, p_status text, p_featured boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare v_event text;
begin
  if p_status not in ('live','hidden') then raise exception 'bad status'; end if;
  select event_id into v_event from public.posts where id = p_post;
  if v_event is null then raise exception 'no such post'; end if;
  if not (public.is_admin() or exists (select 1 from public.events where id = v_event and owner_id = auth.uid())) then
    raise exception 'Only the listing owner or an admin can do this';
  end if;
  update public.posts set status = p_status, featured = (p_status = 'live' and coalesce(p_featured, false)), decided_by = auth.uid(), decided_at = now() where id = p_post;
  insert into public.audit_log(actor, action, event_id, detail) values (auth.uid(), 'post_' || p_status, v_event, jsonb_build_object('post', p_post, 'featured', p_featured));
end $$;
revoke execute on function public.moderate_post(bigint, text, boolean) from public, anon;
grant execute on function public.moderate_post(bigint, text, boolean) to authenticated;
create table if not exists public.votes (
  target_type text not null check (target_type in ('post','event')),
  target_id text not null check (char_length(target_id) between 1 and 80),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  value smallint not null check (value in (-1, 0, 1)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (target_type, target_id, user_id)
);
alter table public.votes enable row level security;
revoke all on public.votes from anon, authenticated, public;
grant select, insert, delete on public.votes to authenticated;
grant update (value, updated_at) on public.votes to authenticated;
create policy votes_own_read on public.votes for select to authenticated using (user_id = (select auth.uid()));
create policy votes_own_insert on public.votes for insert to authenticated with check (user_id = (select auth.uid()));
create policy votes_own_update on public.votes for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy votes_own_delete on public.votes for delete to authenticated using (user_id = (select auth.uid()));
create or replace function public.vote_totals(p_type text, p_ids text[])
returns table(target_id text, likes int, mehs int, nos int)
language sql stable security definer set search_path = public as $$
  select v.target_id, count(*) filter (where v.value = 1)::int, count(*) filter (where v.value = 0)::int, count(*) filter (where v.value = -1)::int
  from public.votes v where v.target_type = p_type and v.target_id = any(p_ids[1:500]) group by v.target_id
$$;
revoke execute on function public.vote_totals(text, text[]) from public;
grant execute on function public.vote_totals(text, text[]) to anon, authenticated;
