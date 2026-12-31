-- =====================================================================
-- 359: DAY OFF UNTIL (3.99.881). Paste all of it in Supabase > SQL Editor > New query and press Run.
-- Safe to run again. No saved record is changed. Run it BEFORE the 3.99.881 pages go live.
-- 1. The Director gives several days off at once (from, until), with one replacement: one notice each, not one for each day.
-- 2. On a day off the login keeps only Messages: every menu and every record stays closed on the server as before
--    (workday_ok), and the work notifications wait, unseen and without a phone alert, until the employee is back.
-- 3. "DAY OFF UNTIL 3 JAN 2027" stands in place of the job title of that person.
-- =====================================================================
begin;

do $$ begin
  if to_regclass('public.staff_days') is null then raise exception 'Run 270_day_off_one_office_one_device.sql first, then run this again.'; end if;
end $$;

-- ---------- 1. the days off that follow each other ----------
create or replace function private.day_off_run(p_employee uuid, p_day date) returns table (first_day date, last_day date)
language sql stable security definer set search_path = '' as $$
  select (select max(d.day) from public.staff_days d where d.employee_id = p_employee and d.kind = 'off' and d.day <= p_day
            and not exists (select 1 from public.staff_days x where x.employee_id = p_employee and x.kind = 'off' and x.day = d.day - 1)),
         (select min(d.day) from public.staff_days d where d.employee_id = p_employee and d.kind = 'off' and d.day >= p_day
            and not exists (select 1 from public.staff_days x where x.employee_id = p_employee and x.kind = 'off' and x.day = d.day + 1))
   where exists (select 1 from public.staff_days d where d.employee_id = p_employee and d.kind = 'off' and d.day = p_day);
$$;
create or replace function private.day_off_text(p_day date) returns text
language sql immutable set search_path = '' as $$ select 'DAY OFF UNTIL ' || upper(to_char(p_day, 'FMDD Mon YYYY')) $$;
create or replace function private.days_text(p_from date, p_until date) returns text
language sql immutable set search_path = '' as $$
  select to_char(p_from, 'FMMon DD, YYYY') || case when p_until > p_from then ' to ' || to_char(p_until, 'FMMon DD, YYYY') else '' end $$;
-- is this login off today? (the Director never)
create or replace function private.login_off(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e join public.staff_days d on d.employee_id = e.id
                  where e.profile_id = p_user and e.status <> 'terminated' and d.kind = 'off' and d.day = public.manila_today()
                    and not exists (select 1 from public.profiles p where p.id = p_user and p.role = 'admin'));
$$;
revoke execute on function private.day_off_run(uuid, date), private.day_off_text(date), private.days_text(date, date), private.login_off(uuid) from public;

create or replace function public.day_off_today() returns boolean
language sql stable security definer set search_path = '' as $$ select private.login_off(auth.uid()) $$;
-- Messages: a login that works today, and a login on a day off (never a stopped login, an unknown device or NO WORK PLACE)
create or replace function public.chat_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active() or (exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active')
    and private.login_off(auth.uid()) and public.legal_ok() and public.device_ok());
$$;
revoke execute on function public.day_off_today(), public.chat_ok() from public, anon;
grant execute on function public.day_off_today(), public.chat_ok() to authenticated;

-- the pages ask this after signing in: with the first and the last day off
create or replace function public.my_workday() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', public.workday_ok(), 'day', public.manila_today(),
    'reason', case when public.workday_ok() then null when public.day_off_today() then 'off' else 'none' end,
    'off', case when public.day_off_today() then (select jsonb_build_object('from', r.first_day, 'until', r.last_day, 'back', r.last_day + 1)
        from public.employees e cross join lateral private.day_off_run(e.id, public.manila_today()) r where e.profile_id = auth.uid() and e.status <> 'terminated' limit 1) end,
    'cover', (select jsonb_build_object('outlet_id', o.id, 'code', o.code) from public.staff_days d join public.employees e on e.id = d.employee_id
        join public.outlets o on o.id = d.outlet_id where e.profile_id = auth.uid() and d.day = public.manila_today() and d.kind = 'cover' limit 1));
$$;
revoke execute on function public.my_workday() from public, anon;
grant execute on function public.my_workday() to authenticated;

-- who is off today, and until when: it stands in place of the job title
create or replace function public.days_off_now() returns table (employee_id uuid, profile_id uuid, until date)
language sql stable security definer set search_path = '' as $$
  select e.id, e.profile_id, r.last_day from public.staff_days d join public.employees e on e.id = d.employee_id
    cross join lateral private.day_off_run(e.id, d.day) r
   where d.kind = 'off' and d.day = public.manila_today() and e.status <> 'terminated' and (select public.chat_ok());
$$;
revoke execute on function public.days_off_now() from public, anon;
grant execute on function public.days_off_now() to authenticated;

-- ---------- 2. Messages stay open on a day off ----------
drop policy if exists "msg: read" on public.messages;
create policy "msg: read" on public.messages for select to authenticated
  using ((select public.chat_ok()) and (sender_id = (select auth.uid()) or recipient_id = (select auth.uid())));
drop policy if exists "msg: send" on public.messages;
create policy "msg: send" on public.messages for insert to authenticated
  with check ((select public.chat_ok()) and sender_id = (select auth.uid()) and public.profile_is_active(recipient_id));
-- the photos and voice messages of the chat (which file belongs to whom is checked by the rule "chat files")
drop policy if exists "storage records: chat on a day off" on storage.objects;
create policy "storage records: chat on a day off" on storage.objects for select to authenticated
  using (bucket_id = 'records' and (storage.foldername(name))[1] = 'chat' and (select public.chat_ok()));
drop policy if exists "storage records: chat upload on a day off" on storage.objects;
create policy "storage records: chat upload on a day off" on storage.objects for insert to authenticated
  with check (bucket_id = 'records' and (storage.foldername(name))[1] = 'chat' and (select public.chat_ok()));

-- the list of people and the phone alerts ask chat_ok() too; DAY OFF UNTIL stands in place of the job title.
-- The functions are changed in place, so a newer version of them keeps its own rules.
do $$
declare f text; d text; n text;
begin
  foreach f in array array['chat_contacts()', 'push_subscribe(text)', 'push_public_key()'] loop
    d := replace(pg_get_functiondef(('public.' || f)::regprocedure), chr(13), '');
    n := replace(d, 'public.is_active()', 'public.chat_ok()');
    if f = 'chat_contacts()' and n !~ 'day_off_run' then
      n := replace(n, 'coalesce(e.position,', 'coalesce((select private.day_off_text(r.last_day) from private.day_off_run(e.id, public.manila_today()) r where p.role <> ''admin''), e.position,');
      if n !~ 'day_off_run' then raise exception 'The list of people could not be updated. Send this message to Claude.'; end if;
    end if;
    if n !~ 'chat_ok' then raise exception 'The function % could not be updated. Send this message to Claude.', f; end if;
    if n <> d then execute n; end if;
  end loop;

  -- ---------- 3. work notifications wait until the employee is back ----------
  d := replace(pg_get_functiondef('public.notifications_push()'::regprocedure), chr(13), '');
  if d !~ 'login_off' then
    n := regexp_replace(d, '\mbegin\M', E'begin\n  -- a day off: only messages and the notice of the day off itself ring\n  if coalesce(new.link, '''') not like ''chat/%'' and new.title not like ''Day off%'' and private.login_off(new.user_id) then return null; end if;');
    if n !~ 'login_off' then raise exception 'The phone alerts could not be updated. Send this message to Claude.'; end if;
    execute n;
  end if;

  -- the letter to the replacement: ON JANUARY 1, 2027 UNTIL JANUARY 3, 2027
  d := replace(pg_get_functiondef('private.staff_letter(uuid,text,uuid,date,text)'::regprocedure), chr(13), '');
  if d !~ 'eo.letter_until' then
    n := replace(d, '|| '', FOR THAT DAY''', '|| coalesce('' UNTIL '' || nullif(current_setting(''eo.letter_until'', true), ''''), '', FOR THAT DAY'')');
    if n !~ 'eo.letter_until' then raise exception 'The letter could not be updated. Send this message to Claude.'; end if;
    execute n;
  end if;
end $$;

drop policy if exists "notif: own read" on public.notifications;
create policy "notif: own read" on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and (link like 'chat/%' or not (select public.day_off_today())));

-- ---------- 4. the Director: days off from – until, with or without one replacement ----------
create or replace function public.staff_off_range(p_employee uuid, p_from date, p_until date, p_cover uuid default null, p_note text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare e public.employees; c public.employees; r public.staff_days; x public.staff_days; shop uuid; code text; me text; nm text; cn text; dt text; dy date;
  fresh date[] := '{}'; given date[] := '{}'; g record; t date := public.manila_today(); rn record; olds jsonb := '[]';
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director sets a day off.' using errcode = '42501'; end if;
  if p_from is null or p_until is null or p_from < t or p_until > t + 90 then raise exception 'Choose days from today up to 90 days ahead.'; end if;
  if p_until < p_from then raise exception 'The last day is before the first day.'; end if;
  select * into e from public.employees where id = p_employee for update;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.profile_id is not null and exists (select 1 from public.profiles p where p.id = e.profile_id and p.role = 'admin') then raise exception 'The Director has no day off.'; end if;
  me := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), 'EMON HASAN');
  nm := public.person_name(e.first_name, e.middle_name, e.last_name);
  select s.outlet_id into shop from public.outlet_staff s where s.employee_id = p_employee order by s.assigned_at desc limit 1;
  if p_cover is not null then
    if p_cover = p_employee then raise exception 'Choose another employee.'; end if;
    select * into c from public.employees where id = p_cover for update;
    if c.id is null or c.status in ('terminated', 'suspended', 'inactive', 'closed', 'rejected') then raise exception 'This employee cannot replace anyone now.'; end if;
    cn := public.person_name(c.first_name, c.middle_name, c.last_name);
  end if;
  for dy in select generate_series(p_from, p_until, interval '1 day')::date loop
    dt := to_char(dy, 'FMMon DD, YYYY'); r := null; x := null;
    select * into r from public.staff_days where employee_id = p_employee and day = dy;
    if r.kind = 'cover' then raise exception '% replaces another employee on %. Remove that first.', nm, dt; end if;
    if r.id is null then
      insert into public.staff_days (employee_id, day, kind, outlet_id, note, set_by, set_by_name)
      values (p_employee, dy, 'off', shop, left(nullif(btrim(p_note), ''), 200), auth.uid(), me) returning * into r;
      fresh := fresh || dy;
    end if;
    if p_cover is not null then
      if r.outlet_id is null then raise exception '% has no store, so no replacement is needed.', nm; end if;
      select * into x from public.staff_days where employee_id = p_cover and day = dy;
      if x.kind = 'off' then raise exception '% has a day off on % too.', cn, dt; end if;
      if x.kind = 'cover' and x.cover_for <> r.id then raise exception '% already replaces another employee on %.', cn, dt; end if;
    end if;
    if exists (select 1 from public.staff_days d where d.cover_for = r.id and d.employee_id is distinct from p_cover) then
      olds := olds || (select jsonb_agg(jsonb_build_object('employee_id', d.employee_id, 'day', d.day, 'outlet_id', d.outlet_id)) from public.staff_days d where d.cover_for = r.id);
      delete from public.staff_days where cover_for = r.id;
    end if;
    if p_cover is not null and x.id is null then
      insert into public.staff_days (employee_id, day, kind, outlet_id, cover_for, set_by, set_by_name) values (p_cover, dy, 'cover', r.outlet_id, r.id, auth.uid(), me);
      given := given || dy; shop := r.outlet_id;
    end if;
  end loop;
  for g in select o.employee_id, o.outlet_id, min(o.day) a, max(o.day) b from jsonb_to_recordset(olds) o(employee_id uuid, day date, outlet_id uuid) group by 1, 2 loop
    select o.code into code from public.outlets o where o.id = g.outlet_id; dt := private.days_text(g.a, g.b);
    perform public.notify_user((select y.profile_id from public.employees y where y.id = g.employee_id), 'Replacement cancelled · ' || dt, 'You do not go to ' || code || ' on ' || dt || '. Your own workplace stays.', 'dashboard');
  end loop;
  if cardinality(given) > 0 then
    select o.code into code from public.outlets o where o.id = shop;
    dt := private.days_text(given[1], given[cardinality(given)]);
    perform public.notify_user(c.profile_id, 'You are assigned to ' || code || ' · ' || dt, 'In place of ' || nm || '. See Messages.', case when given[1] = t then 'outlet/' || shop else 'dashboard' end);
    perform set_config('eo.letter_until', case when cardinality(given) > 1 then to_char(given[cardinality(given)], 'FMMONTH DD, YYYY') else '' end, true);
    perform private.staff_letter(p_cover, 'outlet', shop, given[1], nm);
    perform set_config('eo.letter_until', '', true);
  end if;
  if cardinality(fresh) > 0 then
    select * into rn from private.day_off_run(p_employee, p_until);
    perform public.notify_user(e.profile_id, 'Day off · ' || private.days_text(p_from, p_until), private.day_off_text(rn.last_day) || '. On these days only Messages are open for you. Work notifications wait until you are back.', 'dashboard');
  end if;
  return cardinality(fresh);
end $$;

create or replace function public.staff_off_remove(p_ids uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare g record; gone jsonb; n int; dt text; code text; t date := public.manila_today();
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director changes a day off.' using errcode = '42501'; end if;
  perform 1 from public.staff_days d where d.id = any(p_ids) for update;
  select count(*) into n from public.staff_days d where d.id = any(p_ids) and d.kind = 'off';
  if n = 0 or n <> cardinality(p_ids) then raise exception 'This day off is not found. Refresh the page.'; end if;
  if exists (select 1 from public.staff_days d where d.id = any(p_ids) and d.day < t) then raise exception 'A past day off stays in the record.'; end if;
  select jsonb_agg(jsonb_build_object('kind', d.kind, 'employee_id', d.employee_id, 'day', d.day, 'outlet_id', d.outlet_id)) into gone from public.staff_days d where d.id = any(p_ids) or d.cover_for = any(p_ids);
  delete from public.staff_days where id = any(p_ids);
  for g in select x.kind, x.employee_id, case when x.kind = 'cover' then x.outlet_id end as outlet_id, min(x.day) a, max(x.day) b from jsonb_to_recordset(gone) x(kind text, employee_id uuid, day date, outlet_id uuid) group by 1, 2, 3 loop
    dt := private.days_text(g.a, g.b);
    if g.kind = 'off' then
      perform public.notify_user((select e.profile_id from public.employees e where e.id = g.employee_id), 'Day off cancelled · ' || dt, 'You work as usual on ' || dt || '.', 'dashboard');
    else
      select o.code into code from public.outlets o where o.id = g.outlet_id;
      perform public.notify_user((select e.profile_id from public.employees e where e.id = g.employee_id), 'Replacement cancelled · ' || dt, 'You do not go to ' || code || ' on ' || dt || '. Your own workplace stays.', 'dashboard');
    end if;
  end loop;
  return n;
end $$;

-- a page opened before the update still asks these two
create or replace function public.staff_off_set(p_employee uuid, p_day date, p_cover uuid default null, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  perform public.staff_off_range(p_employee, p_day, p_day, p_cover, p_note);
  return (select d.id from public.staff_days d where d.employee_id = p_employee and d.day = p_day);
end $$;
create or replace function public.staff_off_clear(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$ begin perform public.staff_off_remove(array[p_id]); end $$;

do $$ declare f text; begin
  foreach f in array array['staff_off_range(uuid,date,date,uuid,text)', 'staff_off_remove(uuid[])', 'staff_off_set(uuid,date,uuid,text)', 'staff_off_clear(uuid)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';

select case when to_regprocedure('public.staff_off_range(uuid,date,date,uuid,text)') is not null
    and position('day_off_run' in pg_get_functiondef('public.chat_contacts()'::regprocedure)) > 0
    and position('login_off' in pg_get_functiondef('public.notifications_push()'::regprocedure)) > 0
  then '359 OK - DAY OFF UNTIL, only Messages on a day off' else 'NOT READY - send this message to Claude' end as result;
