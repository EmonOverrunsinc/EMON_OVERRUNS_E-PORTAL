-- 252 · 3.99.714: OPEN NOW / CLOSED NOW only at the shop
-- * outlet_door_pin(shop): the shop's map point and circle (Settings > GPS > Mark Places) for the Director or an
--   employee assigned to the shop, so the portal shows OPEN NOW only near the shop.
-- * outlet_door_press(shop, 'open' | 'close', lat, lng, accuracy): saves today's opening or closing time (Manila time) when
--   the phone is inside the shop's circle. OPEN once a day, CLOSED once after it; then both are locked until tomorrow.
-- * Clears the test presses of Dec 21 and Dec 22 2026 made before 6:00 AM Dec 22 (Manila).
-- Needs 131 (today's hours) and 211 (map points). Safe to run again.

create or replace function public.outlet_door_pin(p_outlet uuid)
returns table (lat double precision, lng double precision, radius_m int)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or (public.is_active() and public.has_module('outlets') and public.outlet_mine(p_outlet))) then
    raise exception 'Only EMON HASAN or an employee of this shop can see its location.';
  end if;
  return query select p.lat, p.lng, p.radius_m from public.place_pins p where p.key = 'outlet:' || p_outlet::text;
end $$;
revoke execute on function public.outlet_door_pin(uuid) from public, anon;
grant execute on function public.outlet_door_pin(uuid) to authenticated;

create or replace function public.outlet_door_press(p_outlet uuid, p_kind text, p_lat double precision, p_lng double precision, p_accuracy double precision)
returns public.outlet_day_hours
language plpgsql security definer set search_path = '' as $$
declare
  d date := (now() at time zone 'Asia/Manila')::date;
  hm text := to_char(now() at time zone 'Asia/Manila', 'HH24:MI');
  o public.outlets; pin public.place_pins; h public.outlet_day_hours; who text; dist double precision; slack double precision;
begin
  if not (public.is_admin() or (public.is_active() and public.has_module('outlets') and public.outlet_mine(p_outlet))) then
    raise exception 'Only an employee of this shop can open or close it.';
  end if;
  if p_kind not in ('open', 'close') then raise exception 'Unknown button.'; end if;
  select * into o from public.outlets where id = p_outlet;
  if o.id is null then raise exception 'Shop not found.'; end if;
  select * into pin from public.place_pins where key = 'outlet:' || p_outlet::text;
  if pin.key is null then raise exception 'The shop is not marked on the map yet. EMON HASAN marks it in Settings > GPS > Mark Places.'; end if;
  if p_lat is null or p_lng is null then raise exception 'Turn on the location of this phone.'; end if;
  -- the distance in metres (haversine); a weak GPS fix gets up to 100 m more
  dist := 2 * 6371000 * asin(sqrt(power(sin(radians(p_lat - pin.lat) / 2), 2)
          + cos(radians(pin.lat)) * cos(radians(p_lat)) * power(sin(radians(p_lng - pin.lng) / 2), 2)));
  slack := least(greatest(coalesce(p_accuracy, 0), 0), 100);
  if dist > pin.radius_m + slack then
    raise exception 'You are % m from %. Go to the shop first.', round(dist), coalesce(o.code, 'the shop');
  end if;
  select * into h from public.outlet_day_hours where outlet_id = p_outlet and day = d;
  who := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), 'An employee');
  if p_kind = 'open' then
    if h.outlet_id is not null and coalesce(h.note, '') like '%OPENED NOW%' then raise exception 'The opening time of today is already saved.'; end if;
    insert into public.outlet_day_hours (outlet_id, day, opens, closes, note, set_by_name, updated_at)
    values (p_outlet, d, hm, null, 'OPENED NOW', who, now())
    on conflict (outlet_id, day) do update set opens = excluded.opens, closes = null, note = excluded.note, set_by_name = excluded.set_by_name, updated_at = now()
    returning * into h;
  else
    if h.outlet_id is null or coalesce(h.note, '') not like '%OPENED NOW%' then raise exception 'Press OPEN NOW first.'; end if;
    if h.note like '%CLOSED NOW%' then raise exception 'The closing time of today is already saved.'; end if;
    update public.outlet_day_hours set closes = hm, note = 'OPENED NOW · CLOSED NOW', set_by_name = who, updated_at = now()
     where outlet_id = p_outlet and day = d returning * into h;
  end if;
  if not public.is_admin() then
    perform public.notify_admins(coalesce(o.code, 'Shop') || case when p_kind = 'open' then ' · Opened ' else ' · Closed ' end || to_char(hm::time, 'FMHH12:MI AM'),
      'By ' || who || ' · ' || round(dist) || ' m from the shop', 'outlet/' || p_outlet);
  end if;
  return h;
end $$;
revoke execute on function public.outlet_door_press(uuid, text, double precision, double precision, double precision) from public, anon;
grant execute on function public.outlet_door_press(uuid, text, double precision, double precision, double precision) to authenticated;

-- the test presses (Dec 21 and the early hours of Dec 22 2026, Manila); a real press after 6:00 AM Dec 22 is kept
delete from public.outlet_day_hours
 where day in (date '2026-12-21', date '2026-12-22')
   and coalesce(note, '') like '%OPENED NOW%'
   and updated_at < timestamptz '2026-12-22 06:00:00+08';
