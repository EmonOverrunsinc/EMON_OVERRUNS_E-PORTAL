-- =====================================================================
-- 367 (3.99.921): THE DAYS OF A SALARY (asked by EMON HASAN, 2027-01-02).
-- When a monthly salary is issued, the portal counts the days of that employee in that month by itself:
--   WORKED        there is an attendance record: OPEN or CLOSED pressed, Daily Sales recorded, a delivery, or the phone was at the workplace
--   NO RECORD     a workplace was assigned on that day, but there is no attendance record. It is counted, and it is shown.
--   DAY OFF       the Director gave a day off. NOT counted, unless work was assigned or done on that day.
--   NOT ASSIGNED  no workplace, before the hiring or after the termination. NOT counted, unless work was done on that day.
-- DAYS COUNTED = WORKED + NO RECORD. The days are only shown: no salary amount is changed by them.
-- The days are kept with the salary. A salary issued before the month is over counts on until the month ends or it is Verified.
-- No saved record is changed by this file. Needs 270. Safe to run again. The last line says "367 OK".
-- =====================================================================
begin;
set local lock_timeout = '10s';
do $$ begin if to_regclass('public.staff_days') is null or to_regclass('public.salary_marks') is null then raise exception 'Run SQL 270 and 366 first.'; end if; end $$;

create table if not exists public.salary_days (
  payslip_id uuid primary key references public.payslips(id) on delete cascade,
  days jsonb not null, saved_at timestamptz not null default clock_timestamp());
alter table public.salary_days enable row level security;
drop policy if exists "approved device only" on public.salary_days;
create policy "approved device only" on public.salary_days as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
revoke all on public.salary_days from anon, authenticated; -- read only through the functions below

-- the days of one employee in one month, up to today
create or replace function private.salary_days_count(p_employee uuid, p_month date) returns jsonb
language sql stable security definer set search_path = '' set timezone to 'Asia/Manila' set jit to off as $$
  with e as (select x.* from public.employees x where x.id = p_employee),
  m as (select date_trunc('month', p_month)::date a, (date_trunc('month', p_month) + interval '1 month - 1 day')::date z),
  first_move as (select (array_agg(t.to_kind <> 'none' or coalesce(nullif(t.from_place, ''), 'NO WORK PLACE') <> 'NO WORK PLACE' order by t.moved_at))[1] as placed from public.employee_transfers t where t.employee_id = p_employee),
  d as (select g::date as day, g::date::timestamptz as t0, (g::date + 1)::timestamptz as t1 from m, generate_series(m.a, least(m.z, public.manila_today()), interval '1 day') g),
  f as (
    select d.day,
      exists (select 1 from public.staff_days s where s.employee_id = e.id and s.day = d.day and s.kind = 'off') as is_off,
      exists (select 1 from public.staff_days s where s.employee_id = e.id and s.day = d.day and s.kind = 'cover') as is_cover,
      -- a workplace at the start of that day, or given on that day; before the first line of the history: from the hiring on
      (d.day >= coalesce(e.date_hired, '-infinity'::date) and not (e.status = 'terminated' and d.day > coalesce(e.termination_date, 'infinity'::date)))
        and (coalesce((select t.to_kind <> 'none' from public.employee_transfers t where t.employee_id = e.id and t.moved_at < d.t0 order by t.moved_at desc limit 1),
                      e.date_hired is not null and coalesce(fm.placed, e.work_location is distinct from 'NO WORK PLACE'))
             or exists (select 1 from public.employee_transfers t where t.employee_id = e.id and t.moved_at >= d.t0 and t.moved_at < d.t1 and t.to_kind <> 'none')) as is_placed,
      case
        when exists (select 1 from public.place_checks c where c.profile_id = e.profile_id and c.day = d.day) then 'door'
        when exists (select 1 from public.outlet_sales s where s.created_by = e.profile_id and s.sale_date = d.day and s.created_at >= d.t0 and s.created_at < d.t1) then 'sales'
        when exists (select 1 from public.order_assignees a join public.customer_orders o on o.id = a.order_id where a.employee_id = e.id and o.status <> 'cancelled'
                       and ((a.assigned_at >= d.t0 and a.assigned_at < d.t1) or (o.delivered_at >= d.t0 and o.delivered_at < d.t1))) then 'delivery' end as work,
      exists (select 1 from public.employee_locations l join public.place_pins p on p.lat between l.lat - 0.05 and l.lat + 0.05 and p.lng between l.lng - 0.05 and l.lng + 0.05
               where l.profile_id = e.profile_id and l.at >= d.t0 and l.at < d.t1 and l.status = 'allowed'
                 and public.metres_between(l.lat, l.lng, p.lat, p.lng) <= p.radius_m + least(coalesce(l.accuracy_m, 0), 100)) as near
    from d cross join e cross join first_move fm),
  s as (
    select f.day, case when f.work is not null then 'worked' when f.is_off then 'off' when not (f.is_placed or f.is_cover) then 'none' when f.near then 'worked' else 'norecord' end as st,
      case when f.work is not null then f.work when f.near and not f.is_off then 'location' end as how, f.is_off and f.work is not null as off_work
    from f where f.day < public.manila_today() or f.work is not null or f.is_off or (f.near and f.is_placed)) -- today counts when the employee is there
  select jsonb_build_object('month', m.a, 'of', m.z - m.a + 1, 'until', (select max(s.day) from s), 'full', m.z < public.manila_today(),
    'counted', (select count(*) from s where s.st in ('worked', 'norecord')), 'worked', (select count(*) from s where s.st = 'worked'), 'norecord', (select count(*) from s where s.st = 'norecord'),
    'off', (select count(*) from s where s.st = 'off'), 'none', (select count(*) from s where s.st = 'none'), 'offwork', (select count(*) from s where s.off_work),
    'days', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('d', s.day, 's', s.st, 'by', s.how, 'off', nullif(s.off_work, false))) order by s.day), '[]') from s))
  from m where exists (select 1 from e);
$$;

-- kept with the salary. The salary is never stopped by it: when it cannot be counted now, it is counted when it is looked at
create or replace function private.salary_days_keep(p_slip uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.salary_days (payslip_id, days)
    select s.id, private.salary_days_count(s.employee_id, s.period_month) from public.payslips s where s.id = p_slip and s.pay_type = 'salary' and s.issued_at is not null
  on conflict (payslip_id) do update set days = excluded.days, saved_at = excluded.saved_at;
exception when others then raise warning 'salary days: %', sqlerrm;
end $$;
create or replace function private.salary_days_save() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'salary_marks' then -- Verified: a month that was not over at the issue is counted one last time
    if exists (select 1 from public.salary_days x where x.payslip_id = new.record_id and (x.days ->> 'full')::boolean) then return null; end if;
    perform private.salary_days_keep(new.record_id);
  elsif new.pay_type <> 'salary' then delete from public.salary_days where payslip_id = new.id;
  else perform private.salary_days_keep(new.id); end if;
  return null;
end $$;
drop trigger if exists zz_salary_days on public.payslips;
create trigger zz_salary_days after insert or update of period_month, pay_type on public.payslips for each row execute function private.salary_days_save();
drop trigger if exists zz_salary_days on public.salary_marks;
create trigger zz_salary_days after insert on public.salary_marks for each row execute function private.salary_days_save();

-- who sees them: the one who works with Employees, and the employee his own
create or replace function private.salary_days_may(p_employee uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_active() and (public.is_admin() or public.has_module('employees') or exists (select 1 from public.employees e where e.id = p_employee and e.profile_id = auth.uid())), false);
$$;
-- before the issue
create or replace function public.salary_days_month(p_employee uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.salary_days_may(p_employee) then raise exception 'You cannot see the days of this employee.' using errcode = '42501'; end if;
  return private.salary_days_count(p_employee, p_month);
end $$;
-- of issued salaries: {payslip id: days}. Kept days stay as they are; a month that was not over yet is counted now
create or replace function public.salary_days_of(p_slips uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.id, case when (x.days ->> 'full')::boolean or (x.days is not null and k.record_id is not null) then x.days else private.salary_days_count(s.employee_id, s.period_month) end), '{}')
    from public.payslips s left join public.salary_days x on x.payslip_id = s.id left join public.salary_marks k on k.record_id = s.id
   where s.id = any (p_slips[1:60]) and s.pay_type = 'salary' and private.salary_days_may(s.employee_id);
$$;
revoke execute on function private.salary_days_count(uuid, date), private.salary_days_keep(uuid), private.salary_days_save(), private.salary_days_may(uuid) from public, anon, authenticated;
revoke execute on function public.salary_days_month(uuid, date), public.salary_days_of(uuid[]) from public, anon;
grant execute on function public.salary_days_month(uuid, date), public.salary_days_of(uuid[]) to authenticated;
commit;
notify pgrst, 'reload schema';
select case when to_regprocedure('public.salary_days_of(uuid[])') is not null and (select count(*) from pg_trigger where tgname = 'zz_salary_days') = 2
  then '367 OK - the days of a salary are counted' else 'NOT READY - send this message to Claude' end as result;
