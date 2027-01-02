-- 372: THE MAIN ACCOUNT OF EMON OVERRUNS (3.99.925). Only EMON HASAN.
--  * The company's own money like a bank account: money in is a CREDIT, money out a DEBIT, the balance is what the company has.
--  * The lines are the saved records (the same ones as Money In and Out in Analysis), read each time: nothing is copied or changed.
--    A salary stands on the day it was paid. A store's sales count after they are VERIFIED.
--  * The start: EMON HASAN writes once what the company has (bank, GCash and cash together). A later change is a new row; the old stays.
-- Safe to run more than once.
begin;
do $$ begin
  if to_regprocedure('public.is_main_director()') is null or to_regclass('private.office_sales') is null or to_regclass('public.office_expenses') is null or to_regclass('public.salary_fixes') is null then
    raise exception 'Run 314, 325, 340 and 366 first.'; end if;
end $$;

create table if not exists public.company_account_starts (
  id bigint generated always as identity primary key,
  start_day date not null,
  amount numeric(14,2) not null,
  set_by uuid default auth.uid(),
  set_by_name text,
  set_at timestamptz not null default now()
);
alter table public.company_account_starts enable row level security;
revoke all on public.company_account_starts from public, anon, authenticated; -- read and written only by the functions below
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.company_account_starts;
    create policy "approved device only" on public.company_account_starts as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;

-- every peso in (+) and out (-) from a day on, one line each
create or replace function private.company_flow(p_from date, p_to date)
returns table (day date, at timestamptz, kind text, id uuid, no text, who text, way text, amount numeric, link text)
language sql stable security definer set search_path = '' as $$
  with own as (select o.customer_id, (o.created_at at time zone 'Asia/Manila')::date since from public.outlets o where o.customer_id is not null)
  select s.sale_date, (s.sale_date::timestamp at time zone 'Asia/Manila'), 'sales', s.id, null, o.code, null, s.total::numeric, 'outlet/' || s.outlet_id || '/' || to_char(s.sale_date, 'YYYY-MM')
    from private.office_sales s join public.outlets o on o.id = s.outlet_id where s.sale_date between p_from and p_to and s.total <> 0
  union all select p.paid_date, p.created_at, 'payment', p.id, p.receipt_no, upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)), p.method, p.amount, 'payment/' || p.id
    from public.payments_received p left join public.customers c on c.id = p.customer_id
    where p.paid_date between p_from and p_to and not exists (select 1 from own where own.customer_id = p.customer_id and p.paid_date >= own.since)
  union all select v.cv_date, v.created_at, 'collection', v.id, v.cv_no, upper(v.received_from), v.method, v.amount, 'collection/' || v.id
    from public.collection_vouchers v where v.cv_date between p_from and p_to and coalesce(v.status, 'paid') = 'paid' and v.method <> 'account'
  union all select e.exp_date, e.created_at, 'store_cost', e.id, null, o.code || ' · ' || upper(coalesce(nullif(e.payee, ''), e.kind)), null, -e.amount, 'outlet/' || e.outlet_id || '/' || to_char(e.exp_date, 'YYYY-MM')
    from public.outlet_expenses e join public.outlets o on o.id = e.outlet_id where e.exp_date between p_from and p_to and e.kind not in ('cashout', 'deposit')
  union all select x.pay_date, x.created_at, 'salary', x.id, x.payment_no, upper(concat_ws(' ', m.first_name, nullif(m.middle_name, ''), m.last_name)), x.method, -x.amount, 'payslip/' || x.payslip_id || '/' || x.id
    from public.salary_payments x left join public.employees m on m.id = x.employee_id where x.pay_date between p_from and p_to and coalesce(x.method, '') not in ('ID CARD FEE', 'CORRECTION')
  union all select x.pay_date, x.created_at, 'salary', x.id, x.payslip_no, upper(concat_ws(' ', m.first_name, nullif(m.middle_name, ''), m.last_name)), null, -x.net_pay, 'payslip/' || x.id
    from public.payslips x left join public.employees m on m.id = x.employee_id where x.pay_date between p_from and p_to and x.issued_at is null and x.net_pay > 0
  -- a withdrawal that was less than written: the rest never went out
  union all select (c.made_at at time zone 'Asia/Manila')::date, c.made_at, 'salary_back', c.id, c.of_no, upper(concat_ws(' ', m.first_name, nullif(m.middle_name, ''), m.last_name)), null, c.amount, 'payslip/' || c.slip_id
    from public.salary_fixes c left join public.employees m on m.id = c.employee_id where c.kind = 'credit' and c.of_kind = 'debit' and (c.made_at at time zone 'Asia/Manila')::date between p_from and p_to
  union all select v.csh_date, v.created_at, 'voucher', v.id, v.csh_no, upper(v.paid_to), v.method, -v.amount, null
    from public.cash_vouchers v where v.csh_date between p_from and p_to and coalesce(v.status, 'paid') <> 'cancelled'
  union all select v.pay_date, v.created_at, 'billing', v.id, v.voucher_no, upper(k.name), v.method, -v.amount_php, 'voucher/' || v.id
    from public.pay_vouchers v left join public.pay_companies k on k.id = v.company_id where v.pay_date between p_from and p_to and v.amount_php > 0
  union all select x.exp_date, x.created_at, 'office', x.id, x.exp_no, upper(x.paid_to), x.method, -x.amount, 'officeledger/' || to_char(x.exp_date, 'YYYY-MM')
    from public.office_expenses x where x.exp_date between p_from and p_to and x.status = 'saved'
$$;
revoke all on function private.company_flow(date, date) from public, anon, authenticated;

create or replace function public.company_account(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare s public.company_account_starts; today date := (now() at time zone 'Asia/Manila')::date; m date; a date; b date; opening numeric;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.company_account_starts x order by x.id desc limit 1;
  if s.id is null then return jsonb_build_object('start', null, 'today', today); end if;
  m := date_trunc('month', greatest(least(coalesce(p_month, today), today), s.start_day))::date;
  a := greatest(m, s.start_day); b := least((m + interval '1 month - 1 day')::date, today);
  opening := s.amount + coalesce((select sum(f.amount) from private.company_flow(s.start_day, a - 1) f), 0);
  return jsonb_build_object(
    'start', jsonb_build_object('day', s.start_day, 'amount', s.amount, 'by', s.set_by_name, 'at', s.set_at),
    'today', today, 'month', m, 'from', a, 'to', b, 'opening', opening,
    'balance', s.amount + coalesce((select sum(f.amount) from private.company_flow(s.start_day, today) f), 0),
    'lines', (select coalesce(jsonb_agg(to_jsonb(f) order by f.day, f.at, f.id), '[]') from private.company_flow(a, b) f),
    -- money that is saved but not in the balance: shown under the list, so that nothing is missing in silence
    'not_counted', jsonb_build_object(
      'sales', (select jsonb_build_object('n', count(*), 'sum', coalesce(sum(x.total), 0)) from public.outlet_sales x where x.sale_date between a and b and not exists (select 1 from private.office_sales o where o.id = x.id)),
      'bdt', (select jsonb_build_object('n', count(*), 'sum', coalesce(sum(x.amount_bdt), 0)) from public.pay_vouchers x where x.pay_date between a and b and coalesce(x.amount_php, 0) = 0),
      'projects', (select jsonb_build_object('n', count(*), 'sum', coalesce(sum(x.amount), 0)) from public.project_payments x where x.pay_date between a and b)));
end $$;

create or replace function public.company_account_start(p_day date, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.company_account_starts; today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_day is null or p_day > today then raise exception 'Choose the day, today or before.' using errcode = '22023'; end if;
  if p_amount is null or p_amount < 0 or p_amount <> round(p_amount, 2) or p_amount > 99999999999 then raise exception 'Check the amount.' using errcode = '22023'; end if;
  insert into public.company_account_starts (start_day, amount, set_by, set_by_name)
    values (p_day, p_amount, auth.uid(), (select p.full_name from public.profiles p where p.id = auth.uid())) returning * into s;
  return to_jsonb(s);
end $$;
revoke execute on function public.company_account(date), public.company_account_start(date, numeric) from public, anon;
grant execute on function public.company_account(date), public.company_account_start(date, numeric) to authenticated;
commit;
notify pgrst, 'reload schema';
select '372 OK' as result;
