-- 3.99.524: THE MAP POINT OF EVERY SHOP, COMPANY AND OFFICE, THE ADDRESS OF A LOCATION, AND THE ATTENDANCE FROM THE LOCATION
-- * place_pins: the Director marks each shop, company and office on the map (point + circle in metres) in Settings.
-- * employee_locations.address: the full address of a location point (found once by the portal, then kept).
-- * attendance_month(employee, month): every day of the month (up to today) is
--     VERIFIED  when that day a location was inside the circle of the place the employee worked at that day (GPS), or the
--               day's IP address is an IP seen inside that circle in the last 60 days (IP);
--     AWAY      when there were locations, none inside the circle;
--     OFF       when the location was off all day;   NONE when the portal was not opened;   NO PIN when the place has no map point.
-- Only the Director sees it. Needs 141, 150, 194. Safe to run again.

create table if not exists public.place_pins (
  key text primary key check (key ~ '^(outlet|company|office):.+$'),
  kind text not null check (kind in ('outlet', 'company', 'office')),
  ref_id uuid,
  name text not null check (char_length(name) between 1 and 160),
  address text check (char_length(address) <= 400),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius_m int not null default 150 check (radius_m between 20 and 2000),
  set_by uuid default auth.uid(),
  set_by_name text,
  set_at timestamptz not null default now()
);
alter table public.place_pins enable row level security;
drop policy if exists "pins: read" on public.place_pins;
create policy "pins: read" on public.place_pins for select to authenticated using ((select public.is_admin()));
revoke insert, update, delete on public.place_pins from authenticated, anon;

-- the Director marks (or moves) a place on the map
create or replace function public.place_pin_set(p_kind text, p_ref uuid, p_name text, p_lat double precision, p_lng double precision, p_radius int, p_address text)
returns public.place_pins
language plpgsql security definer set search_path = '' as $$
declare k text; r public.place_pins; me text;
begin
  if not public.is_admin() then raise exception 'Only the Director marks the places on the map.'; end if;
  if p_kind not in ('outlet', 'company', 'office') then raise exception 'Unknown place'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'The place needs a name.'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Choose the point on the map.'; end if;
  k := p_kind || ':' || coalesce(p_ref::text, upper(trim(p_name)));
  select full_name into me from public.profiles where id = auth.uid();
  insert into public.place_pins (key, kind, ref_id, name, address, lat, lng, radius_m, set_by, set_by_name, set_at)
  values (k, p_kind, p_ref, left(upper(trim(p_name)), 160), left(nullif(trim(p_address), ''), 400), p_lat, p_lng, least(greatest(coalesce(p_radius, 150), 20), 2000), auth.uid(), me, now())
  on conflict (key) do update set name = excluded.name, address = excluded.address, lat = excluded.lat, lng = excluded.lng,
    radius_m = excluded.radius_m, set_by = excluded.set_by, set_by_name = excluded.set_by_name, set_at = now()
  returning * into r;
  return r;
end $$;
revoke execute on function public.place_pin_set(text, uuid, text, double precision, double precision, int, text) from public, anon;
grant execute on function public.place_pin_set(text, uuid, text, double precision, double precision, int, text) to authenticated;

create or replace function public.place_pin_delete(p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the Director removes a map point.'; end if;
  delete from public.place_pins where key = p_key;
  return found;
end $$;
revoke execute on function public.place_pin_delete(text) from public, anon;
grant execute on function public.place_pin_delete(text) to authenticated;

-- the full address of a location point, found once by the Director's portal (never changed after)
alter table public.employee_locations add column if not exists address text check (char_length(address) <= 400);
create or replace function public.location_address_set(p_id bigint, p_address text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then return false; end if;
  update public.employee_locations set address = left(nullif(trim(p_address), ''), 400) where id = p_id and address is null;
  return found;
end $$;
revoke execute on function public.location_address_set(bigint, text) from public, anon;
grant execute on function public.location_address_set(bigint, text) to authenticated;

-- metres between two points (haversine)
create or replace function private.meters(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) returns double precision
language sql immutable parallel safe set search_path = '' as $$
  select 2 * 6371000 * asin(sqrt(power(sin(radians(b_lat - a_lat) / 2), 2) + cos(radians(a_lat)) * cos(radians(b_lat)) * power(sin(radians(b_lng - a_lng) / 2), 2)));
$$;
revoke execute on function private.meters(double precision, double precision, double precision, double precision) from public, anon, authenticated;

create or replace function public.attendance_month(p_employee uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare
  e public.employees; cur jsonb; d date; pin public.place_pins; tr record; pl text; ips text[];
  d0 date := date_trunc('month', coalesce(p_month, current_date))::date;
  d1 date := (date_trunc('month', coalesce(p_month, current_date)) + interval '1 month - 1 day')::date;
  out jsonb := '[]'::jsonb; n int; offs int; firstat timestamptz; lastat timestamptz; near double precision; ok_at timestamptz; ip text; day_ips text[]; by_ip boolean;
begin
  if not public.is_admin() then raise exception 'Only the Director sees the attendance.'; end if;
  select * into e from public.employees where id = p_employee;
  if not found then return null; end if;
  cur := public.employee_place(e.id);
  for d in select g::date from generate_series(d0, least(d1, current_date), interval '1 day') g loop
    pin := null; pl := null;
    -- the place that day: the last move before the end of that day, else the place of today
    select t.to_kind, split_part(t.to_place, ' · ', 1) as nm into tr
      from public.employee_transfers t where t.employee_id = e.id and t.moved_at < (d + 1)::timestamptz order by t.moved_at desc limit 1;
    if found then
      pl := upper(trim(tr.nm));
      select * into pin from public.place_pins p where p.kind = tr.to_kind and upper(p.name) = pl limit 1;
    end if;
    if pin.key is null and cur is not null then
      select * into pin from public.place_pins p where p.key = (cur ->> 'kind') || ':' || coalesce(cur ->> 'id', upper(cur ->> 'name')) limit 1;
      pl := coalesce(pl, upper(cur ->> 'name'));
    end if;
    select count(*) filter (where l.status = 'allowed'), count(*) filter (where l.status <> 'allowed'), min(l.at), max(l.at),
        min(private.meters(l.lat, l.lng, pin.lat, pin.lng)) filter (where l.status = 'allowed' and l.lat is not null and pin.key is not null),
        min(l.at) filter (where l.status = 'allowed' and l.lat is not null and pin.key is not null
                           and private.meters(l.lat, l.lng, pin.lat, pin.lng) <= pin.radius_m + least(coalesce(l.accuracy_m, 0), 100)),
        (array_agg(l.ip_address order by l.at) filter (where l.ip_address is not null))[1],
        array_agg(distinct l.ip_address) filter (where l.ip_address is not null)
      into n, offs, firstat, lastat, near, ok_at, ip, day_ips
      from public.employee_locations l where l.profile_id = e.profile_id and l.at >= d::timestamptz and l.at < (d + 1)::timestamptz;
    by_ip := false;
    if ok_at is null and pin.key is not null and day_ips is not null then
      -- the IPs seen inside the circle (any login) in the 60 days before that day
      select array_agg(distinct l.ip_address) into ips from public.employee_locations l
        where l.ip_address is not null and l.lat is not null and l.at >= (d - 60)::timestamptz and l.at < (d + 1)::timestamptz
          and l.lat between pin.lat - 0.05 and pin.lat + 0.05 and l.lng between pin.lng - 0.05 and pin.lng + 0.05
          and private.meters(l.lat, l.lng, pin.lat, pin.lng) <= pin.radius_m;
      by_ip := ips is not null and ips && day_ips;
    end if;
    out := out || jsonb_build_object('day', d,
      'status', case when ok_at is not null or by_ip then 'verified' when coalesce(n, 0) + coalesce(offs, 0) = 0 then 'none'
                     when pin.key is null then 'no_pin' when coalesce(n, 0) = 0 then 'off' else 'away' end,
      'by', case when ok_at is not null then 'gps' when by_ip then 'ip' end,
      'first_at', firstat, 'last_at', lastat, 'verified_at', ok_at, 'points', coalesce(n, 0), 'off', coalesce(offs, 0),
      'near_m', round(near), 'place', pl, 'pin', pin.key is not null, 'radius_m', pin.radius_m, 'ip', ip);
  end loop;
  return jsonb_build_object('employee', e.id, 'month', to_char(d0, 'YYYY-MM'), 'days', out);
end $$;
revoke execute on function public.attendance_month(uuid, date) from public, anon;
grant execute on function public.attendance_month(uuid, date) to authenticated;

notify pgrst, 'reload schema';

select case when to_regclass('public.place_pins') is not null and to_regprocedure('public.attendance_month(uuid, date)') is not null
  then '211 OK - map points for the shops and offices, location address and attendance are ready'
  else 'NOT READY - send this message to Claude' end as result;
