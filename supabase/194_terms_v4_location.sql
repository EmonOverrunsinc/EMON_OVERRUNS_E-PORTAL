-- 3.99.469: NEW SHORT TERMS (version 4.00) and EMPLOYEE LOCATION
-- * The terms are rewritten short and plain. A new version = EVERY login agrees again (the old agreements stay on record).
-- * Every employee (Co-Admin and User) must allow location on each device; the portal records the location when they open
--   it and every few minutes while it is open, with the IP address and the device. Only the Director can see it.
-- Needs 073, 076, 078. Safe to run again.

update public.company_settings set legal_version = '4.00 · NOVEMBER 30 2026' where id = 1;

create table if not exists public.employee_locations (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  lat double precision,
  lng double precision,
  accuracy_m int,
  status text not null default 'allowed',
  device text,
  ip_address text
);
create index if not exists employee_locations_who on public.employee_locations (profile_id, at desc);
alter table public.employee_locations enable row level security;
drop policy if exists "locations: director reads" on public.employee_locations;
create policy "locations: director reads" on public.employee_locations for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.employee_locations from authenticated, anon;

-- the device sends its location (or "not allowed"); kept with the IP address
create or replace function public.record_location(p_lat double precision, p_lng double precision, p_accuracy int, p_status text, p_device text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return false; end if;
  -- at most one record a minute per login
  if exists (select 1 from public.employee_locations where profile_id = auth.uid() and at > now() - interval '50 seconds') then return true; end if;
  insert into public.employee_locations (profile_id, lat, lng, accuracy_m, status, device, ip_address)
  values (auth.uid(), case when p_status = 'allowed' then p_lat end, case when p_status = 'allowed' then p_lng end,
          case when p_status = 'allowed' then p_accuracy end, left(coalesce(p_status, 'allowed'), 40), left(p_device, 200), public.legal_ip());
  return true;
end $$;
revoke execute on function public.record_location(double precision, double precision, int, text, text) from public, anon;
grant execute on function public.record_location(double precision, double precision, int, text, text) to authenticated;

notify pgrst, 'reload schema';

select '194 OK - terms version ' || (select legal_version from public.company_settings where id = 1) || '; employee location on' as result;
