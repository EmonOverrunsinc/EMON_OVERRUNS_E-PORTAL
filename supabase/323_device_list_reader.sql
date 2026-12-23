-- =====================================================================
-- 323: THE DEVICE LIST READS WITH THE RIGHTS OF THE PERSON WHO OPENS IT. Safe to run more than once. Run it after 322.
-- Before, the view user_devices_list read with the rights of its creator and filtered by itself (own devices only,
-- EMON HASAN sees all). Now the table's own rules decide it too, so the Supabase Security Advisor has nothing to report.
-- The secret number of a device is still given to EMON HASAN only.
-- =====================================================================
create or replace function private.device_number(p_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select d.device_id from public.user_devices d where d.id = p_id and public.is_admin() and public.known_device();
$$;
revoke all on function private.device_number(uuid) from public, anon;
grant execute on function private.device_number(uuid) to authenticated;

create or replace view public.user_devices_list with (security_invoker = true, security_barrier = true) as
  select d.id, d.user_id, case when (select public.is_admin()) then private.device_number(d.id) end as device_id, d.name, d.status, d.how, d.ip_address, d.first_seen, d.last_seen, d.decided_by, d.decided_by_name, d.decided_at,
    p.full_name, p.email, p.role, d.trusted, d.expires_at, d.waits_for
  from public.user_devices d join public.profiles p on p.id = d.user_id
  where (select public.known_device()) and ((select public.is_admin()) or d.user_id = (select auth.uid()));
revoke all on public.user_devices_list from anon, authenticated;
grant select on public.user_devices_list to authenticated;
notify pgrst, 'reload schema';

-- the last line also looks at every other view of the portal
select case when count(*) = 0 then '323 OK: every list reads with the rights of the person who opens it'
  else '323: send this line to Claude: ' || string_agg(c.relname, ', ' order by c.relname) end as result
  from pg_class c where c.relkind = 'v' and c.relnamespace = 'public'::regnamespace
   and not coalesce((select o.option_value::boolean from pg_options_to_table(c.reloptions) o where o.option_name = 'security_invoker'), false);
