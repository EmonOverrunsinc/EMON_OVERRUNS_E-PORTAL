-- 270: DAY OFF AND REPLACEMENT, ONE OFFICE (MANILA), OFFICE OPEN + TRACKING, ONE DEVICE, NO "READ & ACCEPT"
-- * staff_days: the Director marks a day off; another employee takes the shop for that day. On a day off, or with NO WORK
--   PLACE, the login gets no portal data (workday_ok, checked by the server in is_active / is_staff / has_module / can_write).
-- * Assigning posts at once: a notification and a letter in Messages (address, hours, distance from the office).
-- * The Dhaka office is gone: its companies, hours and employees belong to the Manila office. Old papers keep their text.
-- * place_checks: who pressed OPEN (office) and OPEN / CLOSED NOW (shops), when and where, kept for Tracking.
-- * One approved device for each login (EMON HASAN keeps his other devices, so he is never locked out).
-- Signed records are not touched. Needs 131, 211 and 249; it makes 252 itself when that is missing. Safe to run again.

do $$
begin
  if to_regprocedure('public.person_name(text,text,text)') is null then raise exception 'Run 249_full_names_everywhere.sql first, then run this again.'; end if;
  if to_regclass('public.place_pins') is null then raise exception 'Run 211_place_pins_attendance.sql first, then run this again.'; end if;
  if to_regclass('public.outlet_day_hours') is null then raise exception 'Run 131_today_hours_prize_redeem.sql first, then run this again.'; end if;
end $$;

-- update 252 (OPEN NOW / CLOSED NOW only at the shop) is made here when it was never run
do $run252$
begin
  if to_regprocedure('public.outlet_door_press(uuid,text,double precision,double precision,double precision)') is not null then return; end if;
  execute $sql252$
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

delete from public.outlet_day_hours
 where day in (date '2026-12-21', date '2026-12-22')
   and coalesce(note, '') like '%OPENED NOW%'
   and updated_at < timestamptz '2026-12-22 06:00:00+08';
  $sql252$;
end $run252$;

create or replace function public.manila_today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Manila')::date $$;

-- ====================================================================
-- 1. DAY OFF AND REPLACEMENT
-- ====================================================================
create table if not exists public.staff_days (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('off', 'cover')),
  outlet_id uuid references public.outlets(id) on delete cascade,
  cover_for uuid references public.staff_days(id) on delete cascade, -- the day-off row this employee replaces
  note text,
  set_by uuid, set_by_name text, set_at timestamptz not null default now(),
  unique (employee_id, day),
  check (kind = 'off' or (outlet_id is not null and cover_for is not null))
);
create index if not exists staff_days_outlet_ix on public.staff_days (outlet_id, day);
create index if not exists staff_days_cover_ix on public.staff_days (cover_for);
alter table public.staff_days enable row level security;
revoke all on public.staff_days from anon, authenticated; -- read and written only through the functions below

-- may this login work today? (the Director: always)
create or replace function public.workday_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.employees e
     where e.profile_id = auth.uid() and e.status <> 'terminated'
       and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
       and (exists (select 1 from public.staff_days d where d.employee_id = e.id and d.day = public.manila_today() and d.kind = 'off')
            or (e.work_location = 'NO WORK PLACE'
                and not exists (select 1 from public.staff_days d where d.employee_id = e.id and d.day = public.manila_today() and d.kind = 'cover'))));
$$;
create or replace function public.covers_today() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff_days d join public.employees e on e.id = d.employee_id
                  where e.profile_id = auth.uid() and d.day = public.manila_today() and d.kind = 'cover');
$$;
revoke execute on function public.workday_ok() from public, anon;
revoke execute on function public.covers_today() from public, anon;
grant execute on function public.workday_ok() to authenticated;
grant execute on function public.covers_today() to authenticated;

-- the main checks of the portal ask workday_ok() too; "Billing" of the two offices is one access now; a replacement has the
-- shops for that day. The functions are changed in place, so a newer version of them keeps its own rules.
do $$
declare f text; d text; n text;
begin
  foreach f in array array['is_active()', 'is_staff()', 'has_module(text)', 'can_write(text)', 'can_write_store()'] loop
    if f = 'can_write_store()' and to_regprocedure('public.can_write_store()') is null then continue; end if; -- made by 205
    d := replace(pg_get_functiondef(('public.' || f)::regprocedure), chr(13), ''); n := d;
    if n !~ 'workday_ok' then n := regexp_replace(n, 'p\.status = ''active''', 'p.status = ''active'' and public.workday_ok()'); end if;
    if n !~ 'workday_ok' then raise exception 'The check % could not be updated. Send this message to support.', f; end if;
    if f in ('has_module(text)', 'can_write(text)') and n !~ 'covers_today' then
      n := replace(n, 'p.modules is null or', 'p.modules is null or (m in (''billing'', ''mbilling'') and p.modules && array[''billing'', ''mbilling'']) or (m = ''outlets'' and public.covers_today()) or');
    elsif f = 'can_write_store()' and n !~ 'covers_today' then
      n := replace(n, 'p.modules is null or', 'p.modules is null or public.covers_today() or');
    end if;
    if f not in ('is_active()', 'is_staff()') and n !~ 'covers_today' then raise exception 'The access check % could not be updated. Send this message to support.', f; end if;
    if n <> d then execute n; end if;
  end loop;
end $$;

-- the shop of today: the replacement's shop; the own shop counts only on a day without a day off and without a replacement
create or replace function public.outlet_mine(p_outlet uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.staff_days d join public.employees e on e.id = d.employee_id
                  where e.profile_id = auth.uid() and d.day = public.manila_today() and d.kind = 'cover' and d.outlet_id = p_outlet)
      or exists (select 1 from public.outlet_staff s join public.employees e on e.id = s.employee_id
                  where s.outlet_id = p_outlet and e.profile_id = auth.uid()
                    and not exists (select 1 from public.staff_days d where d.employee_id = e.id and d.day = public.manila_today()));
$$;

-- the portal asks this after signing in (it answers on a day off too)
create or replace function public.my_workday() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', public.workday_ok(), 'day', public.manila_today(),
    'reason', case when public.workday_ok() then null when exists (select 1 from public.staff_days d join public.employees e on e.id = d.employee_id
        where e.profile_id = auth.uid() and d.day = public.manila_today() and d.kind = 'off') then 'off' else 'none' end,
    'cover', (select jsonb_build_object('outlet_id', o.id, 'code', o.code) from public.staff_days d join public.employees e on e.id = d.employee_id
        join public.outlets o on o.id = d.outlet_id where e.profile_id = auth.uid() and d.day = public.manila_today() and d.kind = 'cover' limit 1));
$$;
revoke execute on function public.my_workday() from public, anon;
grant execute on function public.my_workday() to authenticated;

-- metres between two points
create or replace function public.metres_between(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(sqrt(least(1, power(sin(radians(lat2 - lat1) / 2), 2) + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))));
$$;

-- the letter in Messages, from the Director who assigns
create or replace function private.staff_letter(p_employee uuid, p_kind text, p_to uuid, p_day date, p_instead text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.employees; o public.outlets; sp public.place_pins; op public.place_pins; place text; b text; me text; sir text;
  tm text; opens text; closes text;
begin
  if auth.uid() is null then return; end if;
  select * into e from public.employees where id = p_employee;
  if e.profile_id is null or e.profile_id = auth.uid() then return; end if;
  me := upper(coalesce((select nullif(btrim(p.full_name), '') from public.profiles p where p.id = auth.uid()), 'EMON HASAN'));
  sir := case when upper(coalesce(e.gender, '')) like 'F%' then 'MA''AM' else 'SIR' end;
  if p_kind = 'outlet' then
    select * into o from public.outlets where id = p_to;
    place := upper(o.code);
    select * into sp from public.place_pins where key = 'outlet:' || p_to::text;
    select * into op from public.place_pins where key = 'office:REGIONAL OFFICE MANILA';
    opens := upper(btrim(coalesce(o.opens, ''))); closes := upper(btrim(coalesce(o.closes, '')));
    if opens ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then opens := to_char(opens::time, 'FMHH12:MI AM'); end if;
    if closes ~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then closes := to_char(closes::time, 'FMHH12:MI AM'); end if;
    if opens <> '' and closes <> '' then tm := opens || ' TO ' || closes; end if;
  else
    place := replace(upper(split_part(coalesce(public.staff_place(p_kind, p_to), 'THE OFFICE'), ' · ', 1)), 'REGIONAL OFFICE MANILA', 'MANILA OFFICE');
  end if;
  b := 'GOOD DAY ' || sir || E',\n\nYOU ARE ASSIGNED AT ' || place
    || case when p_day is not null then ' ON ' || to_char(p_day, 'FMMONTH DD, YYYY') || ', FOR THAT DAY' || coalesce(', IN PLACE OF ' || upper(p_instead), '') else '' end || '.' || E'\n';
  if p_kind = 'outlet' then
    b := b || coalesce(E'\nADDRESS: ' || upper(coalesce(nullif(btrim(o.address), ''), nullif(btrim(sp.address), ''))), '')
      || coalesce(E'\nOPEN: ' || tm, '')
      || case when sp.key is not null and op.key is not null
           then E'\nDISTANCE FROM OFFICE: ' || to_char(public.metres_between(op.lat, op.lng, sp.lat, sp.lng) / 1000, 'FM9990.0') || ' KM' else '' end || E'\n';
  end if;
  b := b || E'\nPLEASE COME ON TIME AND TAKE CARE OF THE ' || case when p_kind = 'outlet' then 'SHOP AND THE CUSTOMERS' else 'OFFICE WORK' end
    || E'.\n\nTHANK YOU FOR YOUR HARD WORK.\n\n' || me || E'\n' || to_char(public.manila_today(), 'FMMONTH DD, YYYY')
    || E'\nREGIONAL DIRECTOR\nIGNACIO STREET BRGY 74\nPASAY CITY METRO MANILA 1300';
  insert into public.messages (sender_id, recipient_id, body) values (auth.uid(), e.profile_id, b);
end $$;
revoke execute on function private.staff_letter(uuid, text, uuid, date, text) from public;

-- the Director: a day off, with or without a replacement (again on the same day: the replacement is changed)
create or replace function public.staff_off_set(p_employee uuid, p_day date, p_cover uuid default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.employees; c public.employees; r public.staff_days; old_c uuid; shop uuid; code text; me text; dt text; nm text; is_new boolean := false; x public.staff_days;
begin
  if not public.is_admin() then raise exception 'Only the Director sets a day off.'; end if;
  if p_day is null or p_day < public.manila_today() or p_day > public.manila_today() + 90 then raise exception 'Choose today or a day in the next 90 days.'; end if;
  select * into e from public.employees where id = p_employee for update;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.profile_id is not null and exists (select 1 from public.profiles p where p.id = e.profile_id and p.role = 'admin') then raise exception 'The Director has no day off in the portal.'; end if;
  me := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), 'EMON HASAN');
  dt := to_char(p_day, 'FMMon DD, YYYY'); nm := public.person_name(e.first_name, e.middle_name, e.last_name);
  select s.outlet_id into shop from public.outlet_staff s where s.employee_id = p_employee order by s.assigned_at desc limit 1;
  select * into r from public.staff_days where employee_id = p_employee and day = p_day;
  if r.kind = 'cover' then raise exception '% replaces another employee on that day. Remove that first.', nm; end if;
  if r.id is null then
    insert into public.staff_days (employee_id, day, kind, outlet_id, note, set_by, set_by_name)
    values (p_employee, p_day, 'off', shop, left(nullif(btrim(p_note), ''), 200), auth.uid(), me) returning * into r;
    is_new := true;
  end if;
  if p_cover is not null then
    if p_cover = p_employee then raise exception 'Choose another employee.'; end if;
    if r.outlet_id is null then raise exception '% has no shop, so no replacement is needed.', nm; end if;
    select * into c from public.employees where id = p_cover for update;
    if c.id is null or c.status in ('terminated', 'suspended', 'inactive', 'closed', 'rejected') then raise exception 'This employee cannot replace anyone now.'; end if;
    select * into x from public.staff_days where employee_id = p_cover and day = p_day;
    if x.kind = 'off' then raise exception '% has a day off on that day too.', public.person_name(c.first_name, c.middle_name, c.last_name); end if;
    if x.kind = 'cover' and x.cover_for <> r.id then raise exception '% already replaces another employee on that day.', public.person_name(c.first_name, c.middle_name, c.last_name); end if;
  end if;
  select d.employee_id into old_c from public.staff_days d where d.cover_for = r.id;
  select o.code into code from public.outlets o where o.id = r.outlet_id;
  if old_c is not null and old_c is distinct from p_cover then
    delete from public.staff_days where cover_for = r.id;
    perform public.notify_user((select y.profile_id from public.employees y where y.id = old_c), 'Replacement cancelled · ' || dt, 'You do not go to ' || code || ' on ' || dt || '. Your own work place stays.', 'dashboard');
  end if;
  if p_cover is not null and old_c is distinct from p_cover then
    insert into public.staff_days (employee_id, day, kind, outlet_id, cover_for, set_by, set_by_name) values (p_cover, p_day, 'cover', r.outlet_id, r.id, auth.uid(), me);
    perform public.notify_user(c.profile_id, 'You are assigned to ' || code || ' · ' || dt, 'For that day, in place of ' || nm || '. See Messages.', case when p_day = public.manila_today() then 'outlet/' || r.outlet_id else 'dashboard' end);
    perform private.staff_letter(p_cover, 'outlet', r.outlet_id, p_day, nm);
  end if;
  if is_new then perform public.notify_user(e.profile_id, 'Day off · ' || dt, 'You do not work on ' || dt || '. The portal is closed for you on that day.', 'dashboard'); end if;
  return r.id;
end $$;

create or replace function public.staff_off_clear(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.staff_days; dt text; c uuid; code text;
begin
  if not public.is_admin() then raise exception 'Only the Director changes a day off.'; end if;
  select * into r from public.staff_days where id = p_id and kind = 'off';
  if r.id is null then raise exception 'This day off is not found. Refresh the page.'; end if;
  if r.day < public.manila_today() then raise exception 'A past day off stays in the record.'; end if;
  dt := to_char(r.day, 'FMMon DD, YYYY');
  select e.profile_id into c from public.staff_days d join public.employees e on e.id = d.employee_id where d.cover_for = r.id;
  select o.code into code from public.outlets o where o.id = r.outlet_id;
  delete from public.staff_days where id = p_id;
  perform public.notify_user((select e.profile_id from public.employees e where e.id = r.employee_id), 'Day off cancelled · ' || dt, 'You work as usual on ' || dt || '.', 'dashboard');
  if c is not null then perform public.notify_user(c, 'Replacement cancelled · ' || dt, 'You do not go to ' || code || ' on ' || dt || '. Your own work place stays.', 'dashboard'); end if;
end $$;

-- the days off from today (of one employee, of one shop, or all): the Director; an employee of the shop sees the shop's
create or replace function public.staff_days_list(p_employee uuid default null, p_outlet uuid default null)
returns table (id uuid, day date, employee_id uuid, employee_name text, outlet_id uuid, outlet_code text, cover_id uuid, cover_name text, note text)
language sql stable security definer set search_path = '' as $$
  select d.id, d.day, d.employee_id, public.person_name(e.first_name, e.middle_name, e.last_name), d.outlet_id, o.code,
         c.employee_id, public.person_name(ce.first_name, ce.middle_name, ce.last_name), d.note
    from public.staff_days d join public.employees e on e.id = d.employee_id
    left join public.outlets o on o.id = d.outlet_id
    left join public.staff_days c on c.cover_for = d.id left join public.employees ce on ce.id = c.employee_id
   where d.kind = 'off' and d.day >= public.manila_today()
     and (p_employee is null or d.employee_id = p_employee or c.employee_id = p_employee)
     and (p_outlet is null or d.outlet_id = p_outlet)
     and (public.is_admin() or (public.is_active() and public.has_module('outlets') and d.outlet_id is not null and public.outlet_mine(d.outlet_id)))
   order by d.day, 4;
$$;
do $$
declare f text;
begin
  foreach f in array array['staff_off_set(uuid,date,uuid,text)', 'staff_off_clear(uuid)', 'staff_days_list(uuid,uuid)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- who was in the shop on a day (Daily Sales Report): without the day off, with the replacement
create or replace function public.outlet_day_staff(p_outlet uuid, p_day date)
returns table (id uuid, first_name text, last_name text, employee_no text, profile_id uuid, recorded boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  o_code text; place text;
  day_end timestamptz := ((p_day + 1)::timestamp at time zone 'Asia/Manila'); -- the end of that day in Manila
  rec uuid;
begin
  if not (select public.has_module('outlets')) then return; end if;
  select o.code into o_code from public.outlets o where o.id = p_outlet;
  if o_code is null then return; end if;
  place := public.staff_place('outlet', p_outlet);
  select s.created_by into rec from public.outlet_sales s where s.outlet_id = p_outlet and s.sale_date = p_day limit 1;
  return query
    with last_move as ( -- each employee's last move made before that day ended
      select distinct on (t.employee_id) t.employee_id, t.to_kind, t.to_place
        from public.employee_transfers t
       where t.moved_at < day_end
       order by t.employee_id, t.moved_at desc),
    base as (
      select m.employee_id from last_move m
       where m.to_kind = 'outlet' and (m.to_place = place or m.to_place = o_code or m.to_place like o_code || ' · %')
      union -- no history yet: assigned to this shop before that day ended
      select s.employee_id from public.outlet_staff s
       where s.outlet_id = p_outlet and s.assigned_at < day_end
         and not exists (select 1 from public.employee_transfers t where t.employee_id = s.employee_id)),
    there as (
      select b.employee_id from base b where not exists (select 1 from public.staff_days d where d.employee_id = b.employee_id and d.day = p_day)
      union
      select d.employee_id from public.staff_days d where d.outlet_id = p_outlet and d.day = p_day and d.kind = 'cover')
    select e.id, e.first_name, e.last_name, e.employee_no, e.profile_id, (rec is not null and e.profile_id = rec)
      from there x join public.employees e on e.id = x.employee_id
     order by (rec is not null and e.profile_id = rec) desc, e.first_name, e.last_name;
end $$;

-- ====================================================================
-- 2. ONE OFFICE: MANILA (the Dhaka office is removed)
-- ====================================================================
alter table public.pay_companies add column if not exists e_bills boolean not null default false; -- its shipments are e-bills (MODINA FASHION)
do $$
begin
  perform set_config('eo.allow_change', 'on', true);
  update public.pay_companies set e_bills = true, office = 'manila' where office = 'dhaka';
  perform set_config('eo.allow_change', '', true);
end $$;
alter table public.pay_companies alter column office set default 'manila';
drop policy if exists "pc: read" on public.pay_companies;
create policy "pc: read" on public.pay_companies for select to authenticated
  using (public.pay_office_ok(office) or (e_bills and (select public.has_module('inventory'))));
create or replace function public.pay_company_ok(p_company uuid, p_write boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.pay_office_ok(coalesce((select c.office from public.pay_companies c where c.id = p_company), 'manila'), p_write);
$$;

do $$ begin
  if to_regclass('public.office_hours') is not null then delete from public.office_hours where office = 'DHAKA'; end if;
end $$;
delete from public.place_pins where key = 'office:REGIONAL OFFICE DHAKA';
do $$
declare d text; n text;
begin
  if to_regprocedure('public.office_hours_set(text,text,text)') is null then return; end if;
  d := replace(pg_get_functiondef('public.office_hours_set(text,text,text)'::regprocedure), chr(13), '');
  n := replace(d, 'not in (''MANILA'', ''DHAKA'')', '<> ''MANILA''');
  if n <> d then execute n; end if;
end $$;

-- the AUTHORIZED RESPONSIBLE post ends (its history stays: the old papers show the post of that time)
do $$ begin
  if to_regclass('private.office_director_posts') is not null then update private.office_director_posts set ends_at = clock_timestamp() where ends_at is null; end if;
end $$;
drop function if exists public.set_office_director_post(text, uuid);

create or replace function public.staff_place(p_kind text, p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'outlet' then (select o.code || case when upper(o.name) <> upper(o.code) then ' · ' || o.name else '' end || coalesce(' · ' || nullif(o.address, ''), '') from public.outlets o where o.id = p_id)
    when 'company' then (select c.name || coalesce(' · ' || nullif(c.address, ''), '') from public.pay_companies c where c.id = p_id)
    when 'manila' then 'REGIONAL OFFICE MANILA'
    when 'dhaka' then 'REGIONAL OFFICE MANILA'
    when 'none' then 'NO WORK PLACE'
    else 'EO OFFICE' end;
$$;

create or replace function public.employee_place(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e public.employees; r jsonb; w text;
begin
  select * into e from public.employees where id = p_employee;
  if not found then return null; end if;
  if not (public.is_active() and (public.is_admin() or public.is_staff() or e.profile_id = auth.uid())) then return null; end if;
  -- today in another shop, in place of an employee with a day off
  select jsonb_build_object('kind', 'outlet', 'id', o.id, 'code', o.code, 'name', o.name, 'address', o.address, 'branch_id', to_jsonb(o) ->> 'branch_id',
      'since', d.day, 'position', e.position, 'outlet', to_jsonb(o), 'today_only', true)
    into r from public.staff_days d join public.outlets o on o.id = d.outlet_id where d.employee_id = e.id and d.day = public.manila_today() and d.kind = 'cover';
  if r is not null then return r; end if;
  select jsonb_build_object('kind', 'outlet', 'id', o.id, 'code', o.code, 'name', o.name, 'address', o.address, 'branch_id', to_jsonb(o) ->> 'branch_id',
      'since', s.assigned_at, 'position', e.position, 'outlet', to_jsonb(o))
    into r from public.outlet_staff s join public.outlets o on o.id = s.outlet_id where s.employee_id = e.id order by s.assigned_at desc limit 1;
  if r is not null then return r; end if;
  select jsonb_build_object('kind', 'company', 'id', c.id, 'code', c.name, 'name', c.name, 'since', s.assigned_at, 'position', e.position, 'role', s.role)
    into r from public.pay_company_staff s join public.pay_companies c on c.id = s.company_id where s.employee_id = e.id order by s.assigned_at desc limit 1;
  if r is not null then return r; end if;
  if e.work_location = 'NO WORK PLACE' then return jsonb_build_object('kind', 'none', 'code', 'NO WORK PLACE', 'name', 'NO WORK PLACE', 'position', e.position); end if;
  if e.work_location in ('REGIONAL OFFICE MANILA', 'REGIONAL OFFICE DHAKA') then
    w := 'REGIONAL OFFICE MANILA';
    return jsonb_build_object('kind', 'office', 'code', w, 'name', w,
      'since', (select t.moved_at from public.employee_transfers t where t.employee_id = e.id order by t.moved_at desc limit 1), 'position', e.position);
  end if;
  return jsonb_build_object('kind', 'office', 'code', 'EO OFFICE', 'name', coalesce(nullif(e.work_location, ''), 'OPERATIONAL OFFICE'), 'since', e.date_hired, 'position', e.position);
end $$;

create or replace function public.employee_place_access(p_employee uuid, p_kind text, p_to uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare add text[]; who uuid; cur text[];
begin
  add := case p_kind
    when 'manila' then array['eooffice'] when 'dhaka' then array['eooffice']
    when 'outlet' then array['outlets']
    when 'company' then array['mbilling']
    else array[]::text[] end;
  if add is null or cardinality(add) = 0 then return; end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.employees e set modules = (select array(select distinct x from unnest(coalesce(e.modules, '{}') || add) x)) where e.id = p_employee;
  select e.profile_id into who from public.employees e where e.id = p_employee;
  if who is not null then
    select p.modules into cur from public.profiles p where p.id = who;
    if cur is not null then update public.profiles p set modules = (select array(select distinct x from unnest(cur || add) x)) where p.id = who; end if;
  end if;
  perform set_config('eo.allow_change', '', true);
end $$;

create or replace function public.office_staff(p_office text)
returns table (id uuid, employee_no text, full_name text, job_position text, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.id, e.employee_no, public.person_name(e.first_name, e.middle_name, e.last_name), e.position,
         (select t.moved_at from public.employee_transfers t where t.employee_id = e.id order by t.moved_at desc limit 1)
    from public.employees e
   where public.is_active() and (public.is_admin() or public.is_staff()) and e.status <> 'terminated'
     and lower(p_office) = 'manila' and e.work_location in ('REGIONAL OFFICE MANILA', 'REGIONAL OFFICE DHAKA')
     and not exists (select 1 from public.outlet_staff s where s.employee_id = e.id)
     and not exists (select 1 from public.pay_company_staff s where s.employee_id = e.id)
   order by 3;
$$;

-- ====================================================================
-- 3. ASSIGNING: posted at once, a notification and a letter (nothing to accept)
-- ====================================================================
do $$
declare c text;
begin
  select conname into c from pg_constraint where conrelid = 'public.employee_transfers'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ 'to_kind';
  if c is not null then execute format('alter table public.employee_transfers drop constraint %I', c); end if;
  alter table public.employee_transfers add constraint employee_transfers_to_kind_check check (to_kind in ('outlet', 'company', 'office', 'manila', 'dhaka', 'none'));
end $$;

create or replace function public.employee_place_set(p_employee uuid, p_kind text, p_to uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare who uuid; b text; by_name text; k text := case when p_kind = 'dhaka' then 'manila' else p_kind end; short text;
begin
  if not public.is_admin() then raise exception 'Only the Director moves an employee.'; end if;
  if k is null or k not in ('outlet', 'company', 'office', 'manila', 'none') then raise exception 'Unknown place'; end if;
  if k in ('outlet', 'company') and p_to is null then raise exception 'Choose where the employee goes.'; end if;
  select e.profile_id into who from public.employees e where e.id = p_employee for update;
  if not found then raise exception 'Employee not found.'; end if;
  b := public.staff_place(k, p_to);
  if b is null then raise exception 'That place was not found.'; end if;
  perform set_config('eo.staff_quiet', '1', true);
  delete from public.outlet_staff where employee_id = p_employee and not (k = 'outlet' and outlet_id = p_to);
  delete from public.pay_company_staff where employee_id = p_employee and not (k = 'company' and company_id = p_to);
  if k = 'outlet' then insert into public.outlet_staff (outlet_id, employee_id) values (p_to, p_employee) on conflict do nothing;
  elsif k = 'company' then insert into public.pay_company_staff (company_id, employee_id) values (p_to, p_employee) on conflict do nothing; end if;
  perform set_config('eo.staff_quiet', '', true);
  -- a coming day off keeps its day; its replacement was for the shop left behind, so it ends
  delete from public.staff_days c using public.staff_days d
   where c.cover_for = d.id and d.employee_id = p_employee and d.day >= public.manila_today() and (k <> 'outlet' or d.outlet_id is distinct from p_to);
  update public.staff_days d set outlet_id = case when k = 'outlet' then p_to end
   where d.employee_id = p_employee and d.kind = 'off' and d.day >= public.manila_today() and d.outlet_id is distinct from case when k = 'outlet' then p_to end;
  perform set_config('eo.allow_change', 'on', true);
  update public.employees set work_location = left(b, 300) where id = p_employee;
  perform set_config('eo.allow_change', '', true);
  if k in ('manila', 'none') then perform public.employee_transfer_log(p_employee, k, b); end if;
  perform public.employee_place_access(p_employee, k, p_to);
  if who is not null then
    short := replace(split_part(b, ' · ', 1), 'REGIONAL OFFICE MANILA', 'MANILA OFFICE');
    if k = 'none' then
      perform public.notify_user(who, 'You have no work place now', 'The portal opens again when a work place is set.', 'dashboard');
    else
      by_name := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), 'EMON HASAN');
      perform public.notify_user(who, 'You are assigned to ' || short, 'Assigned by ' || by_name || '. See Messages.',
        case when k = 'outlet' then 'outlets' when k = 'manila' then 'eooffice' else 'dashboard' end);
      perform private.staff_letter(p_employee, k, p_to, null, null);
    end if;
  end if;
  return b;
end $$;

-- removed from a shop or company with no other: NO WORK PLACE (the portal is closed until a place is set)
create or replace function public.staff_assign_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  k text := case when tg_table_name = 'outlet_staff' then 'outlet' else 'company' end;
  r record; place_id uuid; who uuid; place text; by_name text;
begin
  if coalesce(current_setting('eo.staff_quiet', true), '') = '1' then return null; end if;
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  place_id := case when k = 'outlet' then (to_jsonb(r) ->> 'outlet_id')::uuid else (to_jsonb(r) ->> 'company_id')::uuid end;
  if tg_op = 'DELETE' and not exists (select 1 from public.outlet_staff s where s.employee_id = r.employee_id)
     and not exists (select 1 from public.pay_company_staff s where s.employee_id = r.employee_id) then
    perform set_config('eo.allow_change', 'on', true);
    update public.employees set work_location = 'NO WORK PLACE' where id = r.employee_id and status <> 'terminated';
    if found then perform public.employee_transfer_log(r.employee_id, 'none', 'NO WORK PLACE'); end if;
    perform set_config('eo.allow_change', '', true);
  end if;
  select e.profile_id into who from public.employees e where e.id = r.employee_id;
  if who is null then return null; end if;
  place := coalesce(public.staff_place(k, place_id), case when k = 'outlet' then 'a shop' else 'a company' end);
  by_name := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), 'EMON HASAN');
  if tg_op = 'INSERT' then
    perform public.notify_user(who, 'You are assigned to ' || split_part(place, ' · ', 1), 'Assigned by ' || by_name || '. See Messages.', case when k = 'outlet' then 'outlets' else 'dashboard' end);
    perform private.staff_letter(r.employee_id, k, place_id, null, null);
  else
    perform public.notify_user(who, 'You are removed from ' || split_part(place, ' · ', 1), 'Removed by ' || by_name || '. The portal opens again when a work place is set.', 'dashboard');
  end if;
  return null;
end $$;

create or replace function private.guard_staff_workplace() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.employees where id = new.employee_id for update;
  if exists (select 1 from public.outlet_staff where employee_id = new.employee_id and
           (tg_table_name <> 'outlet_staff' or outlet_id is distinct from (to_jsonb(new) ->> 'outlet_id')::uuid))
   or exists (select 1 from public.pay_company_staff where employee_id = new.employee_id and
           (tg_table_name <> 'pay_company_staff' or company_id is distinct from (to_jsonb(new) ->> 'company_id')::uuid)) then
    raise exception 'Use Transfer to change the employee’s workplace.';
  end if;
  return new;
end $$;

-- the notifications list without "Read & Accept" (the transfer part is cut out in place)
do $$
declare d text; n text;
begin
  if to_regprocedure('public.notification_requests()') is null then return; end if;
  d := replace(pg_get_functiondef('public.notification_requests()'::regprocedure), chr(13), '');
  n := regexp_replace(d, 'union all\s+select ''transfer'', t\.id.*?t\.moved_by is not null', '', 'n');
  if n ~ '''transfer''' then n := regexp_replace(d, 'union all\s+select ''transfer'', t\.id.*t\.moved_by is not null', ''); end if;
  if n <> d then execute n; end if;
end $$;

-- ====================================================================
-- 4. TRACKING: the OPEN / CLOSED presses, with the time and the place
-- ====================================================================
create table if not exists public.place_checks (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  person_name text not null,
  place_key text not null, place_name text not null,
  action text not null check (action in ('open', 'close')),
  day date not null, at timestamptz not null default now(),
  lat double precision not null, lng double precision not null, accuracy_m integer, distance_m integer,
  unique (profile_id, place_key, day, action)
);
create index if not exists place_checks_day_ix on public.place_checks (day, at);
alter table public.place_checks enable row level security;
drop policy if exists "place checks: emon hasan only" on public.place_checks;
create policy "place checks: emon hasan only" on public.place_checks for select to authenticated using ((select public.is_main_director()));
revoke all on public.place_checks from anon, authenticated;
grant select on public.place_checks to authenticated;

create or replace function private.place_check_add(p_key text, p_name text, p_action text, p_lat double precision, p_lng double precision, p_acc double precision, p_dist double precision) returns void
language sql security definer set search_path = '' as $$
  insert into public.place_checks (profile_id, person_name, place_key, place_name, action, day, lat, lng, accuracy_m, distance_m)
  select auth.uid(), upper(coalesce((select public.person_name(e.first_name, e.middle_name, e.last_name) from public.employees e where e.profile_id = auth.uid() order by e.created_at desc limit 1),
           (select p.full_name from public.profiles p where p.id = auth.uid()), 'EMPLOYEE')),
         p_key, upper(p_name), p_action, public.manila_today(), p_lat, p_lng, least(round(p_acc), 100000)::int, least(round(p_dist), 100000000)::int
  on conflict do nothing;
$$;
revoke execute on function private.place_check_add(text, text, text, double precision, double precision, double precision, double precision) from public;

-- the office OPEN button: for the Director and the office's employees
create or replace function private.in_office() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (public.is_active() and exists (select 1 from public.employees e where e.profile_id = auth.uid() and public.employee_place(e.id) ->> 'kind' = 'office'));
$$;
revoke execute on function private.in_office() from public;
create or replace function public.office_door() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when not private.in_office() then jsonb_build_object('mine', false)
    else jsonb_build_object('mine', true,
      'pin', (select jsonb_build_object('lat', p.lat, 'lng', p.lng, 'radius_m', p.radius_m) from public.place_pins p where p.key = 'office:REGIONAL OFFICE MANILA'),
      'opened_at', (select c.at from public.place_checks c where c.profile_id = auth.uid() and c.place_key = 'office:REGIONAL OFFICE MANILA' and c.day = public.manila_today() and c.action = 'open')) end;
$$;
create or replace function public.office_open_press(p_lat double precision, p_lng double precision, p_accuracy double precision) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare pin public.place_pins; dist double precision; t timestamptz;
begin
  if not private.in_office() then raise exception 'Only an employee of the office can press Open.'; end if;
  select * into pin from public.place_pins where key = 'office:REGIONAL OFFICE MANILA';
  if pin.key is null then raise exception 'The office is not marked on the map yet. EMON HASAN marks it in Settings > Tracking > Mark Places.'; end if;
  if p_lat is null or p_lng is null then raise exception 'Turn on the location of this phone.'; end if;
  dist := public.metres_between(p_lat, p_lng, pin.lat, pin.lng);
  if dist > pin.radius_m + least(greatest(coalesce(p_accuracy, 0), 0), 100) then raise exception 'You are % m from the office. Go to the office first.', round(dist); end if;
  perform private.place_check_add(pin.key, 'MANILA OFFICE', 'open', p_lat, p_lng, p_accuracy, dist);
  select c.at into t from public.place_checks c where c.profile_id = auth.uid() and c.place_key = pin.key and c.day = public.manila_today() and c.action = 'open';
  return t;
end $$;
do $$
declare f text;
begin
  foreach f in array array['office_door()', 'office_open_press(double precision,double precision,double precision)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- the shops' OPEN NOW / CLOSED NOW (252) go to Tracking too
do $$
declare d text; n text;
begin
  d := replace(pg_get_functiondef('public.outlet_door_press(uuid,text,double precision,double precision,double precision)'::regprocedure), chr(13), '');
  if d ~ 'place_check_add' then return; end if;
  n := replace(d, 'if not public.is_admin() then' || chr(10) || '    perform public.notify_admins(',
    'perform private.place_check_add(pin.key, coalesce(o.code, ''SHOP''), p_kind, p_lat, p_lng, p_accuracy, dist);' || chr(10) || '  if not public.is_admin() then' || chr(10) || '    perform public.notify_admins(');
  n := replace(n, 'Settings > GPS >', 'Settings > Tracking >');
  if n !~ 'place_check_add' then raise exception 'The shop door function could not be updated. Send this message to support.'; end if;
  execute n;
end $$;

-- ====================================================================
-- 5. ONE DEVICE FOR EACH LOGIN
-- ====================================================================
create or replace function private.one_device() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'approved' and not exists (select 1 from public.profiles p where p.id = new.user_id and p.role = 'admin') then
    update public.user_devices set status = 'removed', how = 'REPLACED BY ' || coalesce(nullif(new.name, ''), 'A NEW DEVICE'), decided_at = now()
     where user_id = new.user_id and id <> new.id and status = 'approved';
  end if;
  return null;
end $$;
revoke execute on function private.one_device() from public;
drop trigger if exists one_device on public.user_devices;
create trigger one_device after insert or update of status on public.user_devices for each row when (new.status = 'approved') execute function private.one_device();

-- devices already approved: each login keeps the one used last
update public.user_devices d set status = 'removed', how = 'REPLACED (ONE DEVICE FOR EACH LOGIN)', decided_at = now()
 where d.status = 'approved' and not exists (select 1 from public.profiles p where p.id = d.user_id and p.role = 'admin')
   and exists (select 1 from public.user_devices n where n.user_id = d.user_id and n.status = 'approved' and n.id <> d.id and (n.last_seen, n.id) > (d.last_seen, d.id));

-- a replaced device that is still open does not ask again by itself: only a new sign in on it asks for the approval
create or replace function private.signed_in_since(p_at timestamptz) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from auth.sessions s where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and s.created_at > p_at);
exception when others then return true; end $$;
revoke execute on function private.signed_in_since(timestamptz) from public;
do $$
declare d text; n text;
begin
  d := replace(pg_get_functiondef('public.device_check(text,text)'::regprocedure), chr(13), '');
  if d ~ 'signed_in_since' then return; end if;
  n := replace(d, 'if d.status = ''removed'' then', 'if d.status = ''removed'' and not (coalesce(d.how, '''') like ''REPLACED%'' and not private.signed_in_since(d.decided_at)) then');
  if n = d then raise exception 'The device check could not be updated. Send this message to support.'; end if;
  execute n;
end $$;

notify pgrst, 'reload schema';
select '270 OK: day off, one office, tracking, one device' as result;
