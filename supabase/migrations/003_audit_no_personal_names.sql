-- forefoot 003 (25 Dec 2026): the change log no longer keeps requesters' full names.
create or replace function public.requests_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.requests where user_id = new.user_id and status = 'pending') >= 10 then
    raise exception 'Too many open requests. Please wait for a reply.';
  end if;
  insert into public.audit_log(actor, action, event_id, detail)
  values (new.user_id, 'request_' || new.kind, new.event_id, jsonb_build_object('relationship', new.relationship));
  return new;
end $$;
revoke execute on function public.requests_guard() from public, anon, authenticated;
update public.audit_log set detail = detail - 'full_name' where detail ? 'full_name';
