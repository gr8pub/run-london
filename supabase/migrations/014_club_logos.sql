-- forefoot 014 (25 Dec 2026): club logos.
-- One logo per club, stored at club-logos/<site>/<slug>. PNG, JPEG or WebP only (no SVG, which can carry scripts), up to 200 KB.
-- The browser shrinks the image to at most 400 px before upload. Anyone can view; only the club's owner, co-hosts or a site admin can add, replace or remove it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('club-logos', 'club-logos', true, 204800, array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public = true, file_size_limit = 204800, allowed_mime_types = array['image/png','image/jpeg','image/webp'];

alter table public.club_profiles add column if not exists logo_at timestamptz;
grant select (logo_at) on public.club_profiles to anon, authenticated;

create or replace function public.club_logo_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_name ~ '^(dance|run)/[a-z0-9-]{1,60}$' and public.can_edit_club(split_part(p_name, '/', 1), split_part(p_name, '/', 2)) $$;
revoke execute on function public.club_logo_ok(text) from public, anon;
grant execute on function public.club_logo_ok(text) to authenticated;

drop policy if exists club_logos_read on storage.objects;
drop policy if exists club_logos_insert on storage.objects;
drop policy if exists club_logos_update on storage.objects;
drop policy if exists club_logos_delete on storage.objects;
create policy club_logos_read on storage.objects for select to authenticated using (bucket_id = 'club-logos');
create policy club_logos_insert on storage.objects for insert to authenticated with check (bucket_id = 'club-logos' and public.club_logo_ok(name));
create policy club_logos_update on storage.objects for update to authenticated using (bucket_id = 'club-logos' and public.club_logo_ok(name)) with check (bucket_id = 'club-logos' and public.club_logo_ok(name));
create policy club_logos_delete on storage.objects for delete to authenticated using (bucket_id = 'club-logos' and public.club_logo_ok(name));

-- Record that the logo changed, so the nightly build shows it (or stops showing it).
create or replace function public.set_club_logo(p_site text, p_slug text, p_has boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.can_edit_club(p_site, p_slug) then raise exception 'Only this club''s owner, co-hosts or a site admin can edit its page'; end if;
  insert into public.club_profiles(site, slug, logo_at, updated_at, updated_by)
    values (p_site, p_slug, case when p_has then now() end, now(), auth.uid())
    on conflict (site, slug) do update set logo_at = case when p_has then now() end, updated_at = now(), updated_by = auth.uid();
  insert into public.audit_log(actor, action, event_id, detail)
    values (auth.uid(), case when p_has then 'club_logo_saved' else 'club_logo_removed' end, null, jsonb_build_object('site', p_site, 'slug', p_slug));
end $$;
revoke execute on function public.set_club_logo(text,text,boolean) from public, anon;
grant execute on function public.set_club_logo(text,text,boolean) to authenticated;
