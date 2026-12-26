-- 3.99.822: THE BUDGET IS FOR THE OFFICE: the employees of the office may look at it, the employees of a store may not
--  * EMON HASAN sees everything and is the only one who changes a budget (budget_save of SQL 325 stays as it is)
--  * an office employee sees the office (cash vouchers, billing payments) and the stores: no salaries, no money in, no averages
--  * a store employee, a replacement in a store today, Modina Fashion staff, a day off, no work place: nothing
-- No record is changed. Safe to run again.
begin;

do $$ begin
  if to_regclass('private.budget_lines') is null then raise exception 'Run 325_budget.sql first'; end if;
  if to_regprocedure('public.covers_today()') is null then raise exception 'Run 270_day_off_one_office_one_device.sql first'; end if;
end $$;

-- an employee whose work place is the office (the same rule as the list of the office, office_staff)
create or replace function private.in_office() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_active() and public.is_staff() and not public.covers_today() and exists (
    select 1 from public.employees e
     where e.profile_id = auth.uid() and e.status <> 'terminated' and coalesce(e.work_location, '') in ('REGIONAL OFFICE MANILA', 'REGIONAL OFFICE DHAKA', 'OPERATIONAL OFFICE', 'EO OFFICE')
       and not exists (select 1 from public.outlet_staff s where s.employee_id = e.id)
       and not exists (select 1 from public.pay_company_staff s where s.employee_id = e.id));
$$;
revoke execute on function private.in_office() from public;

-- may this login open the Budget page? (for the menu; budget_month asks again)
create or replace function public.budget_open() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_main_director() or private.in_office(), false);
$$;

-- budget_month of SQL 325 becomes the Director's part, kept word for word; public.budget_month chooses who gets what
do $$ declare f text; g text; begin
  f := replace(pg_get_functiondef('public.budget_month(date)'::regprocedure), chr(13), '');
  if position('budget_office' in f) = 0 then
    g := replace(f, 'FUNCTION public.budget_month(', 'FUNCTION private.budget_director(');
    if g = f or position('is_main_director()' in g) = 0 then raise exception 'budget_month is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;
revoke execute on function private.budget_director(date) from public;

create or replace function private.budget_office(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare now_m date := date_trunc('month', current_date)::date; m date := date_trunc('month', coalesce(p_month, current_date))::date; upto date; r jsonb;
begin
  if m > now_m + interval '1 month' or m < now_m - interval '11 months' then raise exception 'Choose one of the last 12 months or the next month.' using errcode = '22023'; end if;
  upto := least((m + interval '1 month')::date - 1, current_date);
  with cost as (select e.outlet_id, sum(e.amount) spent from public.outlet_expenses e where e.kind not in ('cashout', 'deposit') and e.exp_date between m and upto group by 1),
  every_line as (
    -- the same records as business_numbers (SQL 300)
    select 'office' line, 1 o, 'Cash vouchers' label, coalesce((select sum(v.amount) from public.cash_vouchers v where v.csh_date between m and upto and coalesce(v.status, 'paid') <> 'cancelled'), 0) spent
    union all select 'suppliers', 2, 'Billing payments', coalesce((select sum(v.amount_php) from public.pay_vouchers v where v.pay_date between m and upto), 0)
    union all select 'store:' || o.id, 3, coalesce(o.code, o.name), coalesce(c.spent, 0) from public.outlets o left join cost c on c.outlet_id = o.id
      where coalesce(o.status, 'active') = 'active' or coalesce(c.spent, 0) > 0 or exists (select 1 from private.budget_lines b where b.month = m and b.line = 'store:' || o.id))
  select jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'day', current_date, 'open', false, 'look', true,
    'saved', exists (select 1 from private.budget_lines b where b.month = m and b.line not in ('in', 'salaries')),
    'lines', (select jsonb_agg(jsonb_build_object('line', l.line, 'label', l.label, 'budget', b.amount, 'spent', l.spent) order by l.o, l.label)
       from every_line l left join private.budget_lines b on b.month = m and b.line = l.line)) into r;
  return r;
end $$;
revoke execute on function private.budget_office(date) from public;

create or replace function public.budget_month(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.is_main_director(), false) then return private.budget_director(p_month); end if;
  if coalesce(private.in_office(), false) then return private.budget_office(p_month); end if;
  raise exception 'Not allowed' using errcode = '42501';
end $$;

revoke execute on function public.budget_open(), public.budget_month(date) from public, anon;
grant execute on function public.budget_open(), public.budget_month(date) to authenticated;
commit;
notify pgrst, 'reload schema';
select '339 OK - the Budget page is open for ' || (select count(*) from public.employees e where e.profile_id is not null and e.status <> 'terminated' and coalesce(e.work_location, '') in ('REGIONAL OFFICE MANILA', 'REGIONAL OFFICE DHAKA', 'OPERATIONAL OFFICE', 'EO OFFICE')
  and not exists (select 1 from public.outlet_staff s where s.employee_id = e.id) and not exists (select 1 from public.pay_company_staff s where s.employee_id = e.id)) || ' office employees (to look only)' as result;
