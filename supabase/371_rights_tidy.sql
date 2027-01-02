-- =====================================================================
-- 371 (3.99.930): ACCESS RIGHTS, ONE MORE WALL. No saved record is changed. Safe to run again. The last line says "371 OK".
-- 1. A visitor who is not signed in has no right on any table, except to read the three public ones (the logo and the switches,
--    the open jobs, the office hours). Until now only the rules of each table (RLS) answered a visitor with nothing.
--    The same for tables that are made later.
-- 2. A signed-in login keeps read, add, change and delete (each with its rule). Empty a table, add a trigger or a link: never needed, off.
-- 3. A salary is paid out only by the withdrawal with its checks (SQL 364). The function of the old pages is closed.
-- 4. Nobody handles the withdrawal of the own salary, except the Director.
-- 5. A store day that the Director VERIFIED is closed: only the Director adds a cost, a cash out or a deposit to it.
-- Needs 364 and 365.
-- =====================================================================
begin;
set local lock_timeout = '10s';
do $$ begin
  if to_regclass('public.salary_withdrawals') is null or to_regprocedure('private.store_cash_locked(uuid,date)') is null then raise exception 'Run SQL 364 and 365 first.'; end if;
end $$;

-- ---------- 1 and 2. the tables ----------
do $$ declare t record; begin
  for t in select c.oid::regclass as tbl, c.relname from pg_catalog.pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
     and not exists (select 1 from pg_catalog.pg_depend d where d.objid = c.oid and d.deptype = 'e') loop
    execute format('revoke all on %s from public, anon', t.tbl);
    execute format('revoke truncate, trigger, references on %s from authenticated', t.tbl);
    if t.relname in ('company_settings', 'job_positions', 'office_hours') then execute format('grant select on %s to anon', t.tbl); end if;
  end loop;
end $$;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;

-- ---------- 3. the old way to pay a salary ----------
do $$ declare f record; begin
  for f in select p.oid::regprocedure as fn from pg_catalog.pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'pay_salary' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.fn);
  end loop;
end $$;

-- ---------- 4. not the own withdrawal ----------
create or replace function private.salary_not_own() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not coalesce(public.is_admin(), false)
     and exists (select 1 from public.employees e where e.id = new.employee_id and e.profile_id = auth.uid()) then
    raise exception 'This is your own salary. Another person must do it.' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists aa_salary_not_own on public.salary_withdrawals;
create trigger aa_salary_not_own before insert or update on public.salary_withdrawals for each row execute function private.salary_not_own();

-- ---------- 5. a verified store day ----------
create or replace function private.store_day_closed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and new.kind in ('daily', 'cashout', 'deposit') and not coalesce(public.is_admin(), false) and private.store_cash_locked(new.outlet_id, new.exp_date) then
    raise exception 'The sales of this day are VERIFIED. Ask the Director.' using errcode = '42501'; end if;
  return new;
end $$;
drop trigger if exists aa_store_day_closed on public.outlet_expenses;
create trigger aa_store_day_closed before insert on public.outlet_expenses for each row execute function private.store_day_closed();

revoke execute on function private.salary_not_own(), private.store_day_closed() from public, anon, authenticated;
commit;
notify pgrst, 'reload schema';
select case when not exists (select 1 from information_schema.role_table_grants g where g.table_schema = 'public' and g.grantee = 'anon' and g.table_name not in ('company_settings', 'job_positions', 'office_hours'))
    and (select count(*) from pg_catalog.pg_trigger where tgname in ('aa_salary_not_own', 'aa_store_day_closed')) = 2
  then '371 OK - visitors have no right on the tables, salaries are paid only with the checks' else 'NOT READY - send this message to Claude' end as result;
