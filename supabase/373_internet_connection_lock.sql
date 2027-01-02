-- 3.99.926: THE INTERNET CONNECTION, AND NO SECOND PAYMENT BEFORE THE DATE
--  * a store and the office keep their internet connection: the Account No and the service (SMART HOME WIFI). Each new payment
--    keeps the service too, for the receipt
--  * a paid internet bill is locked until its date (paid DEC 31 2026 for 30 days: again on JAN 30 2027)
--  * a paid rent of a store is locked until the next rent date. The rest of a rent paid in part stays open
--  * 8 AM: a warning to EMON HASAN 2 days before the internet expires, and on the day itself
-- Corrections stay possible. No saved bill or payment is changed. Run 360 first. Safe to run again.
begin;

do $$ begin
  if to_regprocedure('public.outlet_bill_edit(uuid,date,text,numeric,text,text,integer)') is null then raise exception 'Run 360_internet_bill.sql first'; end if;
end $$;

-- ---------- 1. the connection: one for each store (outlet_id) and one for the office (no outlet_id) ----------
create table if not exists public.net_connections (
  id uuid primary key default gen_random_uuid(),
  outlet_id uuid references public.outlets (id),
  account_no text not null check (btrim(account_no) <> '' and char_length(account_no) <= 40),
  service text not null check (btrim(service) <> '' and char_length(service) <= 60),
  created_at timestamptz not null default now(), created_by uuid, created_by_name text,
  changed_at timestamptz, ended_at timestamptz);
create unique index if not exists net_connections_one on public.net_connections (coalesce(outlet_id, '00000000-0000-0000-0000-000000000000')) where ended_at is null;
alter table public.net_connections enable row level security;
revoke all on public.net_connections from public, anon, authenticated;
grant select on public.net_connections to authenticated; -- written only by the function below
-- a store's: who sees the store; the office's: who sees the Office Ledger
drop policy if exists "internet: read" on public.net_connections;
create policy "internet: read" on public.net_connections for select to authenticated using (
  case when outlet_id is null then (select public.budget_open()) else exists (select 1 from public.outlets o where o.id = outlet_id) end);
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.net_connections;
    create policy "approved device only" on public.net_connections as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
  if to_regprocedure('private.ledger_keep()') is not null then
    drop trigger if exists zz_ledger_keep on public.net_connections;
    create trigger zz_ledger_keep after delete on public.net_connections for each row execute function private.ledger_keep();
  end if;
  if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if;
end $$;

alter table public.outlet_expenses add column if not exists bill_name text;
alter table public.office_expenses add column if not exists bill_name text;

-- the connections of the bills paid until now: the number and the company of the last bill
insert into public.net_connections (outlet_id, account_no, service, created_at, created_by_name)
  select distinct on (e.outlet_id) e.outlet_id, e.bill_no, left(coalesce(nullif(upper(btrim(e.payee)), ''), 'INTERNET'), 60),
      min(e.created_at) over (partition by e.outlet_id), e.created_by_name
    from public.outlet_expenses e where e.bill = 'internet' and not exists (select 1 from public.net_connections c where c.outlet_id = e.outlet_id)
    order by e.outlet_id, e.exp_date desc, e.created_at desc;
insert into public.net_connections (outlet_id, account_no, service, created_at, created_by_name)
  select null, e.bill_no, left(coalesce(nullif(upper(btrim(e.paid_to)), ''), 'INTERNET'), 60), min(e.created_at) over (), e.created_by_name
    from public.office_expenses e where e.category = 'internet' and e.status = 'saved' and e.bill_no is not null and not exists (select 1 from public.net_connections c where c.outlet_id is null)
    order by e.exp_date desc, e.created_at desc limit 1;

-- p_id: correct this connection (its paid bill stays paid); no p_id: a new connection takes the place of the old one
create or replace function public.net_connection_save(p_outlet uuid, p_id uuid, p_account_no text, p_service text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a text := left(upper(btrim(coalesce(p_account_no, ''))), 40); s text := left(upper(btrim(coalesce(p_service, ''))), 60); old public.net_connections; me text; k uuid;
begin
  if p_outlet is not null and not coalesce(public.is_active() and public.is_admin(), false)
    or p_outlet is null and not coalesce(public.budget_open() and public.can_write('eooffice'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if a = '' then raise exception 'Enter the Account No.' using errcode = '22023'; end if;
  if s = '' then raise exception 'Enter the service.' using errcode = '22023'; end if;
  if p_outlet is not null and not exists (select 1 from public.outlets o where o.id = p_outlet) then raise exception 'This store was not found.' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('bill:' || coalesce(p_outlet::text, 'office')));
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  select * into old from public.net_connections c where c.outlet_id is not distinct from p_outlet and c.ended_at is null for update;
  if p_id is not null then
    if old.id is distinct from p_id then raise exception 'This connection was not found.' using errcode = '22023'; end if;
    if (old.account_no, old.service) is distinct from (a, s) then
      update public.net_connections c set account_no = a, service = s, changed_at = now() where c.id = p_id;
      insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
        values ('net_connections', p_id, 'edited', jsonb_build_object('account_no', a, 'service', s), jsonb_build_object('account_no', old.account_no, 'service', old.service), 'INTERNET ' || a, auth.uid(), me);
    end if;
    return p_id;
  end if;
  if old.id is not null then update public.net_connections c set ended_at = now() where c.id = old.id; end if;
  insert into public.net_connections (outlet_id, account_no, service, created_at, created_by, created_by_name) values (p_outlet, a, s, now(), auth.uid(), left(coalesce(me, ''), 120)) returning id into k;
  return k;
end $$;
revoke execute on function public.net_connection_save(uuid, uuid, text, text) from public, anon;
grant execute on function public.net_connection_save(uuid, uuid, text, text) to authenticated;

-- ---------- 2. the locks ----------
create or replace function private.bill_day(d date) returns text language sql immutable set search_path = '' as $$ select upper(to_char(d, 'MON DD YYYY')) $$;
create or replace function private.rent_due(p_month date, p_day integer) returns date language sql immutable set search_path = '' as $$
  select date_trunc('month', p_month)::date + least(greatest(coalesce(p_day, 1), 1), extract(day from date_trunc('month', p_month) + interval '1 month - 1 day')::int) - 1
$$;

-- a store: the internet and the rent
create or replace function private.store_bill_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Manila')::date; c public.net_connections; till date; o public.outlets; m date := date_trunc('month', new.exp_date)::date; paid numeric; before_ numeric;
begin
  if new.bill = 'internet' then
    if tg_op = 'UPDATE' then return new; end if; -- a correction
    if new.exp_date > today then raise exception 'The date cannot be in the future.' using errcode = '22023'; end if;
    perform pg_advisory_xact_lock(hashtext('bill:' || new.outlet_id));
    select * into c from public.net_connections x where x.outlet_id = new.outlet_id and x.ended_at is null;
    if c.account_no = upper(btrim(new.bill_no)) then new.bill_name := c.service; end if;
    select max(e.exp_date + e.valid_days) into till from public.outlet_expenses e
      where e.outlet_id = new.outlet_id and e.bill = 'internet' and e.created_at >= coalesce(c.created_at, '-infinity') and e.exp_date + e.valid_days > new.exp_date and e.exp_date < new.exp_date + new.valid_days;
    if till is not null then raise exception 'The internet is paid. It can be paid again on %.', private.bill_day(till) using errcode = '22023'; end if;
  elsif new.kind = 'rent' then
    if tg_op = 'UPDATE' and old.kind = 'rent' and date_trunc('month', old.exp_date)::date = m and old.outlet_id = new.outlet_id then return new; end if;
    perform pg_advisory_xact_lock(hashtext('bill:' || new.outlet_id));
    select * into o from public.outlets x where x.id = new.outlet_id;
    if coalesce(o.monthly_rent, 0) <= 0 then return new; end if;
    if tg_op = 'INSERT' and new.exp_date > today then raise exception 'The date cannot be in the future.' using errcode = '22023'; end if;
    select coalesce(sum(e.amount) filter (where e.exp_date >= m), 0), coalesce(sum(e.amount) filter (where e.exp_date < m), 0) into paid, before_ from public.outlet_expenses e
      where e.outlet_id = new.outlet_id and e.kind = 'rent' and e.id <> new.id and e.exp_date >= (m - interval '1 month')::date and e.exp_date < (m + interval '1 month')::date;
    if paid >= o.monthly_rent - 0.005 then
      raise exception 'The rent of % is paid. Next rent: %.', upper(to_char(m, 'MON YYYY')), private.bill_day(private.rent_due((m + interval '1 month')::date, o.rent_day)) using errcode = '22023'; end if;
    -- the month before is paid: this month's rent opens on its date
    if tg_op = 'INSERT' and paid = 0 and before_ >= o.monthly_rent - 0.005 and today < private.rent_due(m, o.rent_day) then
      raise exception 'The rent is paid. Next rent: %.', private.bill_day(private.rent_due(m, o.rent_day)) using errcode = '22023'; end if;
  end if;
  return new;
end $$;
drop trigger if exists store_bill_lock on public.outlet_expenses;
create trigger store_bill_lock before insert or update of kind, exp_date, outlet_id on public.outlet_expenses for each row execute function private.store_bill_lock();

-- the office: the internet
create or replace function private.office_bill_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.net_connections; till date;
begin
  if new.bill_no is null then new.bill_name := null; return new; end if;
  if tg_op = 'UPDATE' and old.bill_no is not null then return new; end if; -- a correction
  perform pg_advisory_xact_lock(hashtext('bill:office'));
  select * into c from public.net_connections x where x.outlet_id is null and x.ended_at is null;
  if c.account_no = upper(btrim(new.bill_no)) then new.bill_name := c.service; end if;
  if tg_op = 'UPDATE' then return new; end if;
  select max(e.exp_date + e.valid_days) into till from public.office_expenses e
    where e.bill_no is not null and e.status = 'saved' and e.created_at >= coalesce(c.created_at, '-infinity') and e.exp_date + e.valid_days > new.exp_date and e.exp_date < new.exp_date + new.valid_days;
  if till is not null then raise exception 'The internet is paid. It can be paid again on %.', private.bill_day(till) using errcode = '22023'; end if;
  return new;
end $$;
drop trigger if exists office_bill_lock on public.office_expenses;
create trigger office_bill_lock before insert or update of bill_no on public.office_expenses for each row execute function private.office_bill_lock();

-- ---------- 3. the warning ----------
create or replace function private.bill_warning() returns integer
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Manila')::date; x record; n integer := 0;
begin
  for x in
    select c.outlet_id, coalesce(o.code, 'OFFICE') place, c.account_no, c.service, b.till
      from public.net_connections c left join public.outlets o on o.id = c.outlet_id
      cross join lateral (select max(t.till) till from (
        select e.exp_date + e.valid_days till from public.outlet_expenses e where e.outlet_id = c.outlet_id and e.bill = 'internet' and e.created_at >= c.created_at
        union all select e.exp_date + e.valid_days from public.office_expenses e where c.outlet_id is null and e.bill_no is not null and e.status = 'saved' and e.created_at >= c.created_at) t) b
     where c.ended_at is null and coalesce(o.status, 'active') = 'active' and b.till - today in (0, 2) order by 2
  loop
    perform public.notify_user(public.main_director_id(), case when x.till = today then 'Internet expires today · ' else 'Internet expires in 2 days · ' end || x.place,
      x.service || ' · ' || x.account_no || ' · ' || private.bill_day(x.till) || case when x.till = today then '. Pay the bill.' else '. It can be paid on that day.' end,
      case when x.outlet_id is null then 'officeledger' else 'outlet/' || x.outlet_id end);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function private.bill_day(date), private.rent_due(date, integer), private.store_bill_lock(), private.office_bill_lock(), private.bill_warning() from public, anon, authenticated;

-- 8:02 AM Manila = 00:02 UTC
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'emon-bill-warning';
    perform cron.schedule('emon-bill-warning', '2 0 * * *', 'select private.bill_warning()');
  end if;
end $$;
commit;
notify pgrst, 'reload schema';
select case when to_regprocedure('public.net_connection_save(uuid,uuid,text,text)') is not null and exists (select 1 from pg_trigger where tgname = 'store_bill_lock') and exists (select 1 from pg_trigger where tgname = 'office_bill_lock')
  then '373 OK - internet connection, pay lock for internet and rent' || case when exists (select 1 from pg_extension where extname = 'pg_cron') then ', warning at 8 AM' else ' (no pg_cron: no warning)' end
  else 'NOT READY - send this message to Claude' end as result;
