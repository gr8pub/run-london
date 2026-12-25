-- forefoot 010 (25 Dec 2026): let signed-in users send the request's site (009 added the column without an insert grant, so both request forms failed from about 04:14 to 04:21 UK).
grant insert (site) on public.requests to authenticated;
