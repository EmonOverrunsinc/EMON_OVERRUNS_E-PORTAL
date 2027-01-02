-- =====================================================================
-- 368 (3.99.924): AN ADVANCE COMES OFF THE SALARY BY ITSELF, A REFERENCE NUMBER ON EVERY CREDIT AND DEBIT, AN ACCOUNT NO FOR EVERY
-- EMPLOYEE, AND THE SAVED GCASH OR BANK ACCOUNT (asked by EMON HASAN, 2027-01-03).
-- A. ADVANCE. An advance of 5,000 for December is credited. When the December salary of 15,000 is issued, the server takes the 5,000 off and
--    credits 10,000, and both are linked (salary_advance_cuts). Nobody types or changes the deduction.
--    - several advances: all of that month and of the months before, the oldest first
--    - an advance that is more than the salary: the salary is credited as 0, the rest comes off the next salary
--    - an advance that is corrected before the salary: the corrected amount counts; after that it can't go below what is taken off already
--    - old records: what was typed as a deduction is linked to its advance, so it is never taken off again. An old advance with a salary issued
--      after it and no deduction counts as settled. No saved amount is changed
-- B. REFERENCE. One running number for all credits and debits: 00001, 00002 ... from 00001 again each year. It stands in its own table, so no
--    signed or locked record is touched. Old records get theirs in the order they were made. A number is never used twice; the number of a
--    deleted record is not given again. All the parts of one withdrawal have one number.
--    FOR OTHER PAGES (store cash and later): create trigger ab_money_ref after insert on public.YOUR_TABLE for each row execute function
--    private.money_ref_row(); or call private.money_ref_give(record id, 'credit' or 'debit', made at). Read with public.money_refs(ids).
-- C. ACCOUNT NO. Every employee gets a number such as 200002701: 20000, the year, then 01, 02 ... from 01 again each year (after 99 comes 100, so
--    a number never comes twice). It is made by itself when the employee is approved, and nobody can change or delete it. It stands in its own
--    table: the signed employee records stay as they are. The old UID stays in the database and in the search.
-- D. GCASH OR BANK ACCOUNT of the employee, in its own table. The Director adds and changes it; the employee and staff can only add one that is not
--    there yet. A withdrawal to GCash or a bank goes only to the saved account, which stays written with that withdrawal. The number is full
--    for the Director and the employee; other staff see the last 4 digits.
-- Needs 364 and 366. Safe to run again. The last line says "368 OK".
-- =====================================================================
begin;
set local lock_timeout = '10s';
do $$ begin if to_regclass('public.salary_fixes') is null then raise exception 'Run SQL 364 and 366 first.'; end if; end $$;

-- ---------- A. ADVANCE ----------
create table if not exists public.salary_advance_cuts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  advance_id uuid not null references public.payslips(id) on delete cascade,
  salary_id uuid references public.payslips(id) on delete cascade, -- null: an old advance that counts as settled
  amount numeric(14,2) not null check (amount > 0),
  hand boolean not null default false,                             -- typed by hand before this file
  made_at timestamptz not null default clock_timestamp());
create unique index if not exists salary_advance_cuts_pair on public.salary_advance_cuts (advance_id, salary_id);
create index if not exists salary_advance_cuts_salary on public.salary_advance_cuts (salary_id);
create index if not exists salary_advance_cuts_employee on public.salary_advance_cuts (employee_id);
do $$ begin
  alter table public.salary_advance_cuts enable row level security;
  revoke all on public.salary_advance_cuts from public, anon, authenticated;
  grant select on public.salary_advance_cuts to authenticated; -- written only by the triggers here
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.salary_advance_cuts;
    create policy "approved device only" on public.salary_advance_cuts as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
  drop policy if exists "salary_advance_cuts: read" on public.salary_advance_cuts;
  create policy "salary_advance_cuts: read" on public.salary_advance_cuts for select to authenticated using ((select public.is_admin()) or (select public.has_module('employees'))
    or exists (select 1 from public.employees e where e.id = employee_id and e.profile_id = (select auth.uid())));
end $$;

-- what an advance is worth now: with its corrections (366)
create or replace function private.advance_worth(p_id uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select s.net_pay + coalesce((select sum(case f.kind when 'credit' then f.amount else -f.amount end) from public.salary_fixes f where f.of_id = s.id), 0) from public.payslips s where s.id = p_id
$$;
-- the advances that are still to take off: for the salary of p_month, made until p_before, without what p_salary itself took off; the oldest first, up to p_cap
create or replace function private.advance_plan(p_employee uuid, p_month date, p_before timestamptz, p_salary uuid, p_cap numeric)
returns table (advance uuid, no text, month date, day date, amount numeric)
language sql stable security definer set search_path = '' as $$
  select q.id, q.payslip_no, q.period_month, q.pay_date, least(q.free, coalesce(p_cap, q.total) - q.run + q.free) from (
    select o.*, sum(o.free) over (order by o.period_month, o.created_at, o.id) run, sum(o.free) over () total from (
      select s.id, s.payslip_no, s.period_month, s.pay_date, s.created_at, private.advance_worth(s.id)
        - coalesce((select sum(c.amount) from public.salary_advance_cuts c where c.advance_id = s.id and c.salary_id is distinct from p_salary), 0)
        - coalesce((select sum(c.amount) from public.salary_advance_cuts c where c.advance_id = s.id and c.salary_id is null and p_salary is null), 0) free
      from public.payslips s where s.employee_id = p_employee and s.pay_type = 'advance' and (p_month is null or s.period_month <= p_month) and (p_before is null or s.created_at <= p_before)
        and not exists (select 1 from public.salary_checks k where k.payslip_id = s.id and k.status = 'waiting')) o
    where o.free > 0) q
  where coalesce(p_cap, q.total) - q.run + q.free > 0 order by q.run
$$;

create or replace function private.advance_off() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare cap numeric; cut numeric; who text; gone numeric;
begin
  if auth.uid() is null then return new; end if; -- a record that is brought back keeps what it had
  if tg_op = 'UPDATE' and old.pay_type = 'advance' then
    select sum(c.amount), string_agg(s.payslip_no, ', ') into cut, who from public.salary_advance_cuts c left join public.payslips s on s.id = c.salary_id where c.advance_id = old.id;
    if cut > 0 and (new.pay_type <> 'advance' or new.basic_pay + new.allowances + new.overtime_pay + new.bonus + new.advance_amount - new.other_deductions + private.advance_worth(old.id) - old.net_pay < cut) then
      raise exception '% of this advance is deducted already%. It cannot be less.', private.php(cut), coalesce(' (' || who || ')', ''); end if;
  end if;
  if new.pay_type <> 'salary' then new.advance_deduction := 0; return new; end if;
  cap := new.basic_pay + new.allowances + new.overtime_pay + new.bonus + new.advance_amount - new.other_deductions;
  if tg_op = 'INSERT' then
    perform 1 from public.employees where id = new.employee_id for update; -- two at once: one after the other
    new.advance_deduction := coalesce((select sum(p.amount) from private.advance_plan(new.employee_id, new.period_month, null, null, greatest(cap, 0)) p), 0);
    return new;
  end if;
  if row(new.pay_type, new.period_month, cap) is not distinct from row(old.pay_type, old.period_month, old.basic_pay + old.allowances + old.overtime_pay + old.bonus + old.advance_amount - old.other_deductions) then
    new.advance_deduction := old.advance_deduction; return new; end if;
  gone := coalesce((select sum(p.amount) from public.salary_payments p where p.payslip_id = old.id), 0) + private.salary_aside(old.id);
  cap := greatest(cap - gone, 0);
  if old.advance_deduction > coalesce((select sum(c.amount) from public.salary_advance_cuts c where c.salary_id = old.id and not c.hand), 0) then new.advance_deduction := least(old.advance_deduction, cap); -- typed by hand before
  else new.advance_deduction := coalesce((select sum(p.amount) from private.advance_plan(new.employee_id, new.period_month, old.created_at, old.id, cap) p), 0); end if;
  return new;
end $$;
drop trigger if exists ab_advance_off on public.payslips;
create trigger ab_advance_off before insert or update on public.payslips for each row execute function private.advance_off();

-- the link between the salary and its advances
create or replace function private.advance_link() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare byhand boolean := auth.uid() is null;
begin
  if tg_op = 'UPDATE' then
    if new.advance_deduction = old.advance_deduction and new.period_month = old.period_month and new.pay_type = old.pay_type then return null; end if;
    byhand := byhand or exists (select 1 from public.salary_advance_cuts c where c.salary_id = new.id and c.hand);
    delete from public.salary_advance_cuts where salary_id = new.id;
  end if;
  if new.pay_type = 'salary' and new.advance_deduction > 0 then
    insert into public.salary_advance_cuts (employee_id, advance_id, salary_id, amount, hand)
    select new.employee_id, p.advance, new.id, p.amount, byhand from private.advance_plan(new.employee_id, case when byhand then null else new.period_month end, case when tg_op = 'UPDATE' or byhand then new.created_at end, new.id, new.advance_deduction) p;
  end if;
  return null;
end $$;
drop trigger if exists ab_advance_link on public.payslips;
create trigger ab_advance_link after insert or update on public.payslips for each row execute function private.advance_link();

create or replace function private.advance_keep() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare who text; free numeric;
begin
  if tg_op = 'DELETE' then
    select string_agg(s.payslip_no, ', ') into who from public.salary_advance_cuts c join public.payslips s on s.id = c.salary_id where c.advance_id = old.id;
    if who is not null and auth.uid() is not null and exists (select 1 from public.employees e where e.id = old.employee_id) then raise exception 'This advance is deducted from % already. It stays.', who; end if;
    return old;
  end if;
  if new.kind = 'debit' and auth.uid() is not null and exists (select 1 from public.payslips s where s.id = new.of_id and s.pay_type = 'advance') then
    free := private.advance_worth(new.of_id) - coalesce((select sum(c.amount) from public.salary_advance_cuts c where c.advance_id = new.of_id), 0);
    if new.amount > free then raise exception '%', case when free > 0 then 'Only ' || private.php(free) || ' of this advance is still to deduct.' else 'This advance is deducted from the salary already.' end; end if;
  end if;
  return new;
end $$;
drop trigger if exists ab_advance_keep on public.payslips;
create trigger ab_advance_keep before delete on public.payslips for each row when (old.pay_type = 'advance') execute function private.advance_keep();
drop trigger if exists ab_advance_keep on public.salary_fixes;
create trigger ab_advance_keep before insert on public.salary_fixes for each row execute function private.advance_keep();

-- for Issue Salary: what comes off. p_salary: the salary that is edited
create or replace function public.salary_advances(p_employee uuid, p_salary uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.payslips;
begin
  if not coalesce(public.can_write('employees'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.payslips where id = p_salary and employee_id = p_employee;
  return jsonb_build_object(
    'fixed', case when s.advance_deduction > coalesce((select sum(c.amount) from public.salary_advance_cuts c where c.salary_id = s.id and not c.hand), 0) then s.advance_deduction end,
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', p.advance, 'no', p.no, 'month', p.month, 'day', p.day, 'amount', p.amount) order by p.month, p.day) from private.advance_plan(p_employee, null, s.created_at, s.id, null) p), '[]'));
end $$;

-- the old records, one time only: what was typed by hand is linked to the advance before it; an advance with a later salary and no deduction is settled
create table if not exists private.done_368 (what text primary key, at timestamptz not null default now(), note text);
do $$ declare s record; begin
  if exists (select 1 from private.done_368 where what = 'advances') then return; end if;
  for s in select * from public.payslips where advance_deduction > 0 order by created_at, id loop
    insert into public.salary_advance_cuts (employee_id, advance_id, salary_id, amount, hand)
    select s.employee_id, p.advance, s.id, p.amount, true from private.advance_plan(s.employee_id, null, s.created_at, s.id, s.advance_deduction) p;
  end loop;
  with old as (
    insert into public.salary_advance_cuts (employee_id, advance_id, salary_id, amount, hand)
    select a.employee_id, a.id, null, private.advance_worth(a.id), true from public.payslips a
     where a.pay_type = 'advance' and private.advance_worth(a.id) > 0 and not exists (select 1 from public.salary_advance_cuts c where c.advance_id = a.id)
       and exists (select 1 from public.payslips l where l.employee_id = a.employee_id and l.pay_type = 'salary' and l.created_at > a.created_at and l.period_month >= a.period_month)
    returning advance_id, amount)
  insert into private.done_368 (what, note) select 'advances', (select string_agg(p.payslip_no || ' ' || private.php(old.amount), ', ' order by p.payslip_no) from old join public.payslips p on p.id = old.advance_id);
end $$;

-- ---------- B. REFERENCE ----------
create table if not exists private.money_ref_last (year int primary key, n int not null);
create table if not exists private.money_ref (
  record_id uuid primary key, year int not null, n int not null check (n > 0), kind text not null check (kind in ('credit', 'debit')),
  lead boolean not null default true, -- false: another part of the same withdrawal
  at timestamptz not null default clock_timestamp());
create unique index if not exists money_ref_once on private.money_ref (year, n) where lead;
create index if not exists money_ref_no on private.money_ref (n, year);
alter table private.money_ref enable row level security; alter table private.money_ref_last enable row level security; alter table private.done_368 enable row level security;
revoke all on private.money_ref, private.money_ref_last, private.done_368 from public, anon, authenticated;

-- gives the next number of the year (Manila); asked again for the same record: the same number. The counter row is locked until the record is saved
create or replace function private.money_ref_give(p_id uuid, p_kind text, p_at timestamptz default now()) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare y int := extract(year from p_at at time zone 'Asia/Manila'); k int;
begin
  select m.n into k from private.money_ref m where m.record_id = p_id;
  if k is not null then return k; end if;
  insert into private.money_ref_last as l (year, n) values (y, 1) on conflict (year) do update set n = l.n + 1 returning l.n into k;
  insert into private.money_ref (record_id, year, n, kind) values (p_id, y, k, p_kind);
  return k;
end $$;
-- the withdrawal a payment belongs to, or the payment itself
create or replace function private.money_ref_lead(p_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce((select w.id from public.salary_withdrawals w where w.id = p_id or w.parts @> jsonb_build_array(jsonb_build_object('payment', p_id)) order by w.id = p_id desc limit 1), p_id)
$$;
create or replace function private.money_ref_row() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare r jsonb := to_jsonb(new); i uuid := (r ->> 'id')::uuid; g uuid; w text := coalesce(current_setting('eo.withdraw', true), '');
begin
  if tg_table_name = 'salary_payments' then
    g := private.money_ref_lead(i);
    if g = i and w ~ '^[0-9a-f-]{36}$' then g := private.money_ref_lead(w::uuid); end if; -- a new part while the withdrawal is edited (366)
    perform private.money_ref_give(g, 'debit');
    if g <> i then insert into private.money_ref (record_id, year, n, kind, lead) select i, m.year, m.n, m.kind, false from private.money_ref m where m.record_id = g on conflict (record_id) do nothing; end if;
  elsif tg_table_name = 'store_cash_moves' then
    if r ->> 'status' = 'done' then perform private.money_ref_give(i, case when (r ->> 'amount')::numeric < 0 then 'credit' else 'debit' end); end if;
  else perform private.money_ref_give(i, 'credit'); end if;
  return null;
end $$;
drop trigger if exists ab_money_ref on public.payslips;
create trigger ab_money_ref after insert on public.payslips for each row execute function private.money_ref_row();
drop trigger if exists ab_money_ref on public.salary_payments;
create trigger ab_money_ref after insert on public.salary_payments for each row execute function private.money_ref_row();
do $$ begin if to_regclass('public.store_cash_moves') is not null then
  drop trigger if exists ab_money_ref on public.store_cash_moves;
  create trigger ab_money_ref after insert or update of status on public.store_cash_moves for each row execute function private.money_ref_row();
end if; end $$;

-- the old records, in the order they were made
do $$ declare x record; q text := 'select s.id, ''credit'' kind, s.created_at at from public.payslips s union all select p.id, ''debit'', p.created_at from public.salary_payments p'; begin
  if to_regclass('public.store_cash_moves') is not null then q := q || ' union all select c.id, case when c.amount < 0 then ''credit'' else ''debit'' end, coalesce(c.done_at, c.created_at) from public.store_cash_moves c where c.status = ''done'''; end if;
  for x in execute 'select z.*, private.money_ref_lead(z.id) lead from (' || q || ') z where not exists (select 1 from private.money_ref m where m.record_id = z.id) order by z.at, z.kind, z.id' loop
    perform private.money_ref_give(x.lead, x.kind, x.at);
    if x.lead <> x.id then insert into private.money_ref (record_id, year, n, kind, lead) select x.id, m.year, m.n, m.kind, false from private.money_ref m where m.record_id = x.lead on conflict (record_id) do nothing; end if;
  end loop;
end $$;

-- {"record id": "2027-00012"} for the records on the screen
create or replace function public.money_refs(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.is_active() then coalesce((select jsonb_object_agg(m.record_id, m.year || '-' || lpad(m.n::text, greatest(5, length(m.n::text)), '0')) from private.money_ref m where m.record_id = any (p_ids[1:5000])), '{}') else '{}' end
$$;
-- the search: 00012 (the newest year first) or 2026-00012. Only what the person may open
create or replace function public.money_ref_find(p_no int, p_year int default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.record_id, 'year', m.year, 'kind', m.kind) order by m.year desc), '[]') from private.money_ref m
   where m.n = p_no and m.lead and (p_year is null or m.year = p_year) and (coalesce(public.is_admin(), false)
     or exists (select 1 from public.employees e where (coalesce(public.has_module('employees'), false) or e.profile_id = auth.uid())
       and e.id in (select s.employee_id from public.payslips s where s.id = m.record_id union all select p.employee_id from public.salary_payments p where p.id = m.record_id)))
$$;

-- the log of the work (321): the REFERENCE of every credit and debit, so that it can be matched
do $$ declare d text; g text; begin
  if to_regprocedure('public.work_day(date)') is not null then
    d := replace(pg_get_functiondef('public.work_day(date)'::regprocedure), chr(13), '');
    if position('money_ref' in d) = 0 then
      g := replace(d, 'l.label, l.fields', 'l.label, l.fields, (select lpad(m.n::text, greatest(5, length(m.n::text)), ''0'') from private.money_ref m where m.record_id::text = l.record_id) as ref');
      if g <> d then execute g; end if;
    end if;
  end if;
end $$;

-- ---------- C. ACCOUNT NO ----------
create table if not exists public.employee_accounts (
  employee_id uuid primary key,  -- no link that deletes: the number of a deleted employee is not given again
  account_no text not null unique, year int not null, n int not null check (n > 0),
  made_at timestamptz not null default clock_timestamp(), unique (year, n));
do $$ begin
  alter table public.employee_accounts enable row level security;
  revoke all on public.employee_accounts from public, anon, authenticated;
  grant select on public.employee_accounts to authenticated; -- made only by the function here
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.employee_accounts;
    create policy "approved device only" on public.employee_accounts as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
  drop policy if exists "employee_accounts: read" on public.employee_accounts;
  create policy "employee_accounts: read" on public.employee_accounts for select to authenticated using ((select public.is_admin()) or (select public.has_module('employees'))
    or exists (select 1 from public.employees e where e.id = employee_id and e.profile_id = (select auth.uid())));
end $$;
create or replace function private.account_locked() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The Account No is locked. It cannot be changed or deleted.' using errcode = '42501'; end $$;
drop trigger if exists aa_account_locked on public.employee_accounts;
create trigger aa_account_locked before update or delete on public.employee_accounts for each row execute function private.account_locked();
drop trigger if exists aa_account_locked_all on public.employee_accounts;
create trigger aa_account_locked_all before truncate on public.employee_accounts for each statement execute function private.account_locked();

create or replace function private.account_give(p_employee uuid, p_at timestamptz default now()) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare y int := extract(year from p_at at time zone 'Asia/Manila'); k int; a text;
begin
  perform pg_advisory_xact_lock(hashtext('employee_accounts')); -- two at once: one after the other
  select x.account_no into a from public.employee_accounts x where x.employee_id = p_employee;
  if a is not null then return a; end if;
  select coalesce(max(x.n), 0) + 1 into k from public.employee_accounts x where x.year = y;
  insert into public.employee_accounts (employee_id, account_no, year, n) values (p_employee, '20000' || lpad((y % 100)::text, 2, '0') || lpad(k::text, greatest(2, length(k::text)), '0'), y, k) returning account_no into a;
  return a;
end $$;
create or replace function private.account_new() returns trigger language plpgsql volatile security definer set search_path = '' as $$
begin perform private.account_give(new.id); return null; end $$;
drop trigger if exists ab_account_new on public.employees;
create trigger ab_account_new after insert on public.employees for each row when (new.approval_status is distinct from 'pending') execute function private.account_new();
drop trigger if exists ab_account_approved on public.employees;
create trigger ab_account_approved after update of approval_status on public.employees for each row when (old.approval_status = 'pending' and new.approval_status is distinct from 'pending') execute function private.account_new();
do $$ declare e record; begin -- the employees of before, by the year and in the order they were made
  for e in select id, created_at from public.employees where approval_status is distinct from 'pending' order by created_at, employee_no, id loop perform private.account_give(e.id, e.created_at); end loop;
end $$;

-- ---------- D. GCASH OR BANK ACCOUNT OF THE EMPLOYEE ----------
create table if not exists public.employee_pay_accounts (
  id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null check (kind in ('GCASH', 'BANK TRANSFER')), bank text, holder text not null, number text not null,
  made_by_name text, made_at timestamptz not null default clock_timestamp(), gone_by_name text, gone_at timestamptz); -- a change keeps the old line
create unique index if not exists employee_pay_accounts_now on public.employee_pay_accounts (employee_id, kind) where gone_at is null;
create index if not exists employee_pay_accounts_employee on public.employee_pay_accounts (employee_id);
-- the account a withdrawal was made to: a later change in the profile does not change it
create table if not exists public.salary_withdrawal_accounts (
  withdrawal_id uuid primary key references public.salary_withdrawals(id) on delete cascade,
  method text not null, bank text, holder text not null, number text not null, made_at timestamptz not null default clock_timestamp());
do $$ declare t text; begin
  foreach t in array array['employee_pay_accounts', 'salary_withdrawal_accounts'] loop
    execute format('alter table public.%I enable row level security', t); -- no policy that opens it: read and saved only by the functions here
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    if to_regprocedure('public.known_device()') is not null then
      execute format('drop policy if exists "approved device only" on public.%I', t);
      execute format('create policy "approved device only" on public.%I as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()))', t);
    end if;
  end loop;
end $$;
-- 'all': the Director and the employee; 'last': other staff with Employees, the last 4 digits only
create or replace function private.pay_account_sight(p_employee uuid) returns text language sql stable security definer set search_path = '' as $$
  select case when to_regprocedure('public.known_device()') is not null and not coalesce(public.known_device(), false) then null
    when public.is_admin() or exists (select 1 from public.employees e where e.id = p_employee and e.profile_id = auth.uid()) then 'all'
    when coalesce(public.has_module('employees'), false) then 'last' end $$;
create or replace function private.number_for(p_number text, p_sight text) returns text language sql immutable set search_path = '' as $$
  select case when p_sight = 'all' then p_number else repeat('*', greatest(length(p_number) - 4, 0)) || right(p_number, 4) end $$;
create or replace function public.employee_pay_accounts(p_employee uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s text := private.pay_account_sight(p_employee);
begin
  if s is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('gcash', null, 'bank', null) || coalesce((select jsonb_object_agg(case a.kind when 'GCASH' then 'gcash' else 'bank' end,
    jsonb_build_object('bank', a.bank, 'holder', a.holder, 'number', private.number_for(a.number, s))) from public.employee_pay_accounts a where a.employee_id = p_employee and a.gone_at is null), '{}');
end $$;
-- the Director adds, changes and removes (empty number); the employee and staff only add what is not there yet
create or replace function public.employee_pay_account_save(p_employee uuid, p_kind text, p_number text, p_holder text, p_bank text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare k text := case lower(btrim(coalesce(p_kind, ''))) when 'gcash' then 'GCASH' when 'bank' then 'BANK TRANSFER' end; n text := regexp_replace(coalesce(p_number, ''), '[^0-9]', '', 'g');
  h text := upper(regexp_replace(btrim(coalesce(p_holder, '')), '\s+', ' ', 'g')); b text := upper(regexp_replace(btrim(coalesce(p_bank, '')), '\s+', ' ', 'g')); o public.employee_pay_accounts;
begin
  if coalesce(private.pay_account_sight(p_employee) = 'all' or public.can_write('employees'), false) is not true then raise exception 'Not allowed' using errcode = '42501'; end if;
  if k is null then raise exception 'Choose GCash or Bank.'; end if;
  perform 1 from public.employees e where e.id = p_employee for update; if not found then raise exception 'Employee not found.'; end if;
  select * into o from public.employee_pay_accounts a where a.employee_id = p_employee and a.kind = k and a.gone_at is null;
  if n = '' then
    if o.id is null then return public.employee_pay_accounts(p_employee); end if;
  else
    if k = 'GCASH' then
      n := regexp_replace(n, '^63(9\d{9})$', '0\1'); b := null;
      if n !~ '^09\d{9}$' then raise exception 'The GCash number has 11 digits and starts with 09.'; end if;
    else
      if n !~ '^\d{6,20}$' then raise exception 'The bank account number has 6 to 20 digits.'; end if;
      if length(b) not between 2 and 60 then raise exception 'Enter the bank.'; end if;
    end if;
    if length(h) not between 2 and 100 then raise exception 'Enter the account name.'; end if;
    if (o.number, o.holder, coalesce(o.bank, '')) = (n, h, coalesce(b, '')) then return public.employee_pay_accounts(p_employee); end if;
  end if;
  if o.id is not null then
    if not public.is_admin() then raise exception 'Only the Director changes a saved account.' using errcode = '42501'; end if;
    update public.employee_pay_accounts set gone_at = now(), gone_by_name = private.my_name() where id = o.id;
  end if;
  if n <> '' then insert into public.employee_pay_accounts (employee_id, kind, bank, holder, number, made_by_name) values (p_employee, k, b, h, n, private.my_name()); end if;
  return public.employee_pay_accounts(p_employee);
end $$;
-- a withdrawal to GCash or a bank goes to the saved account only, and keeps it
create or replace function private.withdrawal_account() returns trigger language plpgsql volatile security definer set search_path = '' as $$
declare a public.employee_pay_accounts;
begin
  if tg_op = 'UPDATE' then delete from public.salary_withdrawal_accounts x where x.withdrawal_id = new.id; end if;
  if new.method in ('GCASH', 'BANK TRANSFER') then
    select * into a from public.employee_pay_accounts x where x.employee_id = new.employee_id and x.kind = new.method and x.gone_at is null;
    if a.id is null then raise exception 'No % account is saved for this employee. Add it first.', case new.method when 'GCASH' then 'GCash' else 'bank' end; end if;
    insert into public.salary_withdrawal_accounts (withdrawal_id, method, bank, holder, number) values (new.id, new.method, a.bank, a.holder, a.number);
  end if;
  return null;
end $$;
drop trigger if exists ab_withdrawal_account on public.salary_withdrawals;
create trigger ab_withdrawal_account after insert on public.salary_withdrawals for each row execute function private.withdrawal_account();
drop trigger if exists ab_withdrawal_account_method on public.salary_withdrawals;
create trigger ab_withdrawal_account_method after update on public.salary_withdrawals for each row when (old.method is distinct from new.method) execute function private.withdrawal_account();
-- {"withdrawal id": {bank, holder, number}}
create or replace function public.salary_withdrawal_accounts(p_ids uuid[]) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(a.withdrawal_id, jsonb_build_object('bank', a.bank, 'holder', a.holder, 'number', private.number_for(a.number, s.v))), '{}')
  from public.salary_withdrawal_accounts a join public.salary_withdrawals w on w.id = a.withdrawal_id cross join lateral (select private.pay_account_sight(w.employee_id) v) s
  where a.withdrawal_id = any (p_ids) and s.v is not null $$;

revoke execute on function private.advance_worth(uuid), private.advance_plan(uuid, date, timestamptz, uuid, numeric), private.advance_off(), private.advance_link(), private.advance_keep(),
  private.money_ref_give(uuid, text, timestamptz), private.money_ref_lead(uuid), private.money_ref_row(),
  private.account_locked(), private.account_give(uuid, timestamptz), private.account_new(),
  private.pay_account_sight(uuid), private.number_for(text, text), private.withdrawal_account() from public, anon, authenticated;
revoke execute on function public.salary_advances(uuid, uuid), public.money_refs(uuid[]), public.money_ref_find(int, int),
  public.employee_pay_accounts(uuid), public.employee_pay_account_save(uuid, text, text, text, text), public.salary_withdrawal_accounts(uuid[]) from public, anon;
grant execute on function public.salary_advances(uuid, uuid), public.money_refs(uuid[]), public.money_ref_find(int, int),
  public.employee_pay_accounts(uuid), public.employee_pay_account_save(uuid, text, text, text, text), public.salary_withdrawal_accounts(uuid[]) to authenticated;
commit;
notify pgrst, 'reload schema';
select '368 OK - ' || (select count(*) from private.money_ref where lead) || ' reference numbers and ' || (select count(*) from public.employee_accounts) || ' account numbers given. Advances still to deduct: '
  || coalesce((select string_agg(s.payslip_no || ' ' || private.php(p.amount), ', ') from public.employees e cross join lateral private.advance_plan(e.id, null, null, null, null) p join public.payslips s on s.id = p.advance), 'none')
  || '. Old advances counted as settled: ' || coalesce((select note from private.done_368 where what = 'advances'), 'none')
  || case when to_regprocedure('public.work_day(date)') is not null and position('money_ref' in pg_get_functiondef('public.work_day(date)'::regprocedure)) = 0 then '. LOG NOT CHANGED, send this to Claude' else '' end as result;
