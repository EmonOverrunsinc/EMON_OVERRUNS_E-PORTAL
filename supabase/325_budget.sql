-- 3.99.775: THE MONTHLY BUDGET, for EMON HASAN only
--  * one amount a month for each cost: every store, salaries, cash vouchers, billing payments; and the money in he aims for
--  * what is really spent comes from the records already saved (the same numbers as Analysis, SQL 300); nothing is typed twice
--  * a month that is over keeps its budget: it cannot be changed any more
-- No record is changed. Safe to run again.
begin;

do $$ begin
  if to_regprocedure('public.business_numbers()') is null or to_regprocedure('public.is_main_director()') is null then raise exception 'Run 300_business_analysis.sql and 301_analysis_emon_only.sql first'; end if;
end $$;

create table if not exists private.budget_lines (
  month date not null check (extract(day from month) = 1),
  line text not null check (line in ('in', 'salaries', 'office', 'suppliers') or line ~ '^store:[0-9a-f-]{36}$'),
  amount numeric(14, 2) not null check (amount >= 0),
  saved_by uuid default auth.uid(),
  saved_at timestamptz not null default now(),
  primary key (month, line));
revoke all on table private.budget_lines from public, anon, authenticated;

-- one month: each line with its budget, what is spent and the average of the 3 full months before
create or replace function public.budget_month(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare
  now_m date := date_trunc('month', current_date)::date; m date := date_trunc('month', coalesce(p_month, current_date))::date;
  back date; nums jsonb; r jsonb;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m > now_m + interval '1 month' or m < now_m - interval '11 months' then raise exception 'Choose one of the last 12 months or the next month.' using errcode = '22023'; end if;
  back := (least(m, now_m) - interval '3 months')::date;
  nums := public.business_numbers() -> 'months';

  with mon as (select (x ->> 'm' || '-01')::date d, x - 'm' v from jsonb_array_elements(nums) x),
  -- a month with no record at all is not part of the average (the portal was not used yet)
  used as (select greatest(count(*), 1) n from mon where d >= back and d < least(m, now_m) and v <> '{}'::jsonb),
  main as (
    select k.line, k.o, k.label,
      coalesce((select sum((mon.v ->> g)::numeric) from mon, unnest(k.g) g where mon.d = m), 0) spent,
      coalesce((select sum((mon.v ->> g)::numeric) from mon, unnest(k.g) g where mon.d >= back and mon.d < least(m, now_m)), 0) before
    from (values ('in', 0, 'Money in', array['stores', 'customers', 'collections']), ('salaries', 2, 'Salaries', array['salaries']),
      ('office', 3, 'Cash vouchers', array['office']), ('suppliers', 4, 'Billing payments', array['suppliers'])) k(line, o, label, g)),
  cost as (
    select e.outlet_id, coalesce(sum(e.amount) filter (where e.exp_date >= m and e.exp_date < m + interval '1 month'), 0) spent,
      coalesce(sum(e.amount) filter (where e.exp_date >= back and e.exp_date < least(m, now_m)), 0) before
    from public.outlet_expenses e where e.kind not in ('cashout', 'deposit') and e.exp_date >= back and e.exp_date <= current_date group by 1), -- cash moved, not spent
  store as (
    select 'store:' || o.id line, 1 o, coalesce(o.code, o.name) label, coalesce(c.spent, 0) spent, coalesce(c.before, 0) before
    from public.outlets o left join cost c on c.outlet_id = o.id
    where coalesce(o.status, 'active') = 'active' or coalesce(c.spent, 0) > 0 or exists (select 1 from private.budget_lines b where b.month = m and b.line = 'store:' || o.id)),
  every_line as (select * from main union all select * from store)
  select jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'day', current_date, 'open', m >= now_m,
    'saved', exists (select 1 from private.budget_lines b where b.month = m),
    'saved_at', (select max(b.saved_at) from private.budget_lines b where b.month = m),
    'lines', (select jsonb_agg(jsonb_build_object('line', l.line, 'label', l.label, 'budget', b.amount, 'spent', l.spent, 'avg', round(l.before / used.n, 2)) order by l.o, l.label)
       from every_line l cross join used left join private.budget_lines b on b.month = m and b.line = l.line)) into r;
  return r;
end $$;

-- p_lines: {"salaries": 50000, "store:<id>": 12000, ...}
create or replace function public.budget_save(p_month date, p_lines jsonb) returns void
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare now_m date := date_trunc('month', current_date)::date; m date := date_trunc('month', p_month)::date; k text; v text;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m is null or m < now_m then raise exception 'This month is over. Its budget cannot be changed.' using errcode = '22023'; end if;
  if m > now_m + interval '1 month' then raise exception 'Only this month and the next month can be planned.' using errcode = '22023'; end if;
  if jsonb_typeof(p_lines) is distinct from 'object' or p_lines = '{}'::jsonb then raise exception 'Please enter the budget.' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each_text(p_lines) loop
    if k like 'store:%' and not exists (select 1 from public.outlets o where 'store:' || o.id = k) then raise exception 'This store was not found.' using errcode = '22023'; end if;
    if v is null or v !~ '^\d{1,11}(\.\d{1,2})?$' then raise exception 'Please check the amounts.' using errcode = '22023'; end if;
    insert into private.budget_lines as b (month, line, amount) values (m, k, v::numeric)
      on conflict (month, line) do update set amount = excluded.amount, saved_by = auth.uid(), saved_at = now() where b.amount <> excluded.amount;
  end loop;
end $$;

revoke execute on function public.budget_month(date), public.budget_save(date, jsonb) from public, anon;
grant execute on function public.budget_month(date), public.budget_save(date, jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';
select '325 OK - the monthly budget is ready for ' || coalesce((select upper(p.full_name) from public.profiles p where p.id = public.main_director_id()), '(no Director login yet)') as result;
