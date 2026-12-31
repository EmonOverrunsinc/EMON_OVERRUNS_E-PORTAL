-- 3.99.882: THE INTERNET BILL OF EVERY STORE AND OF THE OFFICE
--  * a paid internet bill keeps its number (account or SIM number) and how many days are paid (30): the page shows
--    EXP JAN 30 2027 (the day it was paid + the days)
--  * a store's internet is a "Bills / Utilities" expense of the store, the office's is an "Internet and Phone" expense of the
--    Office Ledger: both are counted where they were counted before
--  * only the Director corrects a store's internet bill
-- No saved record is changed. Run 340 first. Safe to run again.
begin;

do $$ begin
  if to_regprocedure('public.office_expense_save(uuid,jsonb)') is null then raise exception 'Run 340_office_ledger.sql first'; end if;
  if to_regprocedure('public.outlet_expense_edit(uuid,date,text,text,numeric,text)') is null then raise exception 'Run 147_outlet_expense_edit.sql first'; end if;
end $$;

-- ---------- 1. the stores ----------
alter table public.outlet_expenses add column if not exists bill text;
alter table public.outlet_expenses add column if not exists bill_no text;
alter table public.outlet_expenses add column if not exists valid_days integer;
alter table public.outlet_expenses drop constraint if exists outlet_expenses_bill_check;
alter table public.outlet_expenses add constraint outlet_expenses_bill_check check (
  (bill is null and bill_no is null and valid_days is null)
  or (bill = 'internet' and kind = 'bills' and bill_no is not null and btrim(bill_no) <> '' and char_length(bill_no) <= 40
      and valid_days is not null and valid_days between 1 and 366));
create index if not exists outlet_expenses_bill on public.outlet_expenses (outlet_id, exp_date desc) where bill is not null;

create or replace function public.outlet_bill_edit(p_id uuid, p_date date, p_payee text, p_amount numeric, p_note text, p_bill_no text, p_days integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare x public.outlet_expenses; n integer;
begin
  if not coalesce(public.is_active() and public.is_admin(), false) then raise exception 'Only the Director changes a store bill.' using errcode = '42501'; end if;
  select * into x from public.outlet_expenses where id = p_id for update;
  if x.id is null or x.bill is null then raise exception 'Bill not found.'; end if;
  if p_date is null then raise exception 'Choose the date.'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount.'; end if;
  if coalesce(btrim(p_bill_no), '') = '' then raise exception 'Enter the internet number.'; end if;
  if p_days is null or p_days not between 1 and 366 then raise exception 'Check the days paid (1 to 366).'; end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.outlet_expenses set exp_date = p_date, amount = p_amount, payee = nullif(left(btrim(coalesce(p_payee, '')), 120), ''),
    note = nullif(left(btrim(coalesce(p_note, '')), 300), ''), bill_no = left(upper(btrim(p_bill_no)), 40), valid_days = p_days,
    edit_count = coalesce(edit_count, 0) + 1
  where id = p_id returning edit_count into n;
  perform set_config('eo.allow_change', '', true);
  return n;
end $$;
revoke execute on function public.outlet_bill_edit(uuid, date, text, numeric, text, text, integer) from public, anon;
grant execute on function public.outlet_bill_edit(uuid, date, text, numeric, text, text, integer) to authenticated;

-- ---------- 2. the office: the same number and days on an "Internet and Phone" expense ----------
alter table public.office_expenses add column if not exists bill_no text;
alter table public.office_expenses add column if not exists valid_days integer;
alter table public.office_expenses drop constraint if exists office_expenses_bill_check;
alter table public.office_expenses add constraint office_expenses_bill_check check (
  (bill_no is null and valid_days is null)
  or (category = 'internet' and bill_no is not null and btrim(bill_no) <> '' and char_length(bill_no) <= 40
      and valid_days is not null and valid_days between 1 and 366));

-- the save of SQL 340, with the number and the days
create or replace function public.office_expense_save(p_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare
  boss boolean := coalesce(public.is_main_director(), false); old public.office_expenses; me text; d date; amt numeric; raw text := btrim(coalesce(p_data ->> 'amount', ''));
  cat text := p_data ->> 'category'; who text := left(upper(btrim(coalesce(p_data ->> 'paid_to', ''))), 120); m text := coalesce(nullif(p_data ->> 'method', ''), 'cash');
  ref text := left(nullif(btrim(coalesce(p_data ->> 'reference_no', '')), ''), 80); nt text := left(nullif(btrim(coalesce(p_data ->> 'note', '')), ''), 500); twice text; y text; new_id uuid; new_no text; was jsonb; now_is jsonb;
  bno text; vd integer; -- 3.99.882: the internet number and how many days are paid
begin
  if not coalesce(public.budget_open() and public.can_write('eooffice'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_id is not null then
    select * into old from public.office_expenses x where x.id = p_id for update;
    if old.id is null then raise exception 'This expense was not found.' using errcode = '22023'; end if;
    if old.status = 'cancelled' then raise exception 'This expense is cancelled. It cannot be changed.' using errcode = '22023'; end if;
    if not boss and (old.created_by is distinct from auth.uid() or old.created_at::date <> current_date) then raise exception 'Only EMON HASAN can correct this expense now.' using errcode = '42501'; end if;
  end if;
  begin d := (p_data ->> 'date')::date; exception when others then d := null; end;
  if d is null then raise exception 'Please select the date.' using errcode = '22023'; end if;
  if d > current_date then raise exception 'The date cannot be in the future.' using errcode = '22023'; end if;
  if d < date '2020-01-01' or (not boss and d < (date_trunc('month', current_date) - interval '1 month')::date) then raise exception 'This date is too old.' using errcode = '22023'; end if;
  if raw !~ '^\d{1,11}(\.\d{1,2})?$' or raw::numeric <= 0 then raise exception 'Please check the amount.' using errcode = '22023'; end if;
  amt := raw::numeric;
  if cat is null or cat not in ('rent', 'utilities', 'internet', 'supplies', 'transport', 'food', 'repairs', 'permits', 'equipment', 'other') then raise exception 'Please choose the type.' using errcode = '22023'; end if;
  if who = '' then raise exception 'Please enter who was paid.' using errcode = '22023'; end if;
  if m not in ('cash', 'bank', 'gcash', 'check', 'other') then raise exception 'Please choose how it was paid.' using errcode = '22023'; end if;
  -- an older screen does not send the number and the days: what is saved stays
  if cat = 'internet' then
    bno := case when p_data ? 'bill_no' then left(nullif(upper(btrim(coalesce(p_data ->> 'bill_no', ''))), ''), 40) else old.bill_no end;
    if bno is not null then
      if p_data ? 'valid_days' then
        if coalesce(p_data ->> 'valid_days', '') !~ '^\d{1,3}$' or (p_data ->> 'valid_days')::int not between 1 and 366 then raise exception 'Check the days paid (1 to 366).' using errcode = '22023'; end if;
        vd := (p_data ->> 'valid_days')::int;
      else vd := coalesce(old.valid_days, 30); end if;
    end if;
  end if;
  if coalesce(p_data ->> 'sure', '') <> 'true' and (p_id is null or old.amount <> amt or old.exp_date <> d) then
    twice := private.office_expense_twice(p_id, d, amt);
    if twice is not null then return jsonb_build_object('twice', twice); end if;
  end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  if p_id is null then
    y := to_char(d, 'YYYY');
    new_no := 'OEX-' || y || '-' || lpad(public.next_counter('OEX-' || y)::text, 4, '0');
    insert into public.office_expenses (exp_no, exp_date, category, paid_to, amount, method, reference_no, note, bill_no, valid_days, created_by, created_by_name)
      values (new_no, d, cat, who, amt, m, ref, nt, bno, vd, auth.uid(), left(coalesce(me, ''), 120)) returning id into new_id;
    return jsonb_build_object('id', new_id, 'no', new_no);
  end if;
  -- a correction: what it was stays in the Change Log
  was := jsonb_build_object('exp_date', old.exp_date, 'category', old.category, 'paid_to', old.paid_to, 'amount', old.amount, 'method', old.method, 'reference_no', old.reference_no, 'note', old.note, 'bill_no', old.bill_no, 'valid_days', old.valid_days);
  now_is := jsonb_build_object('exp_date', d, 'category', cat, 'paid_to', who, 'amount', amt::numeric(14, 2), 'method', m, 'reference_no', ref, 'note', nt, 'bill_no', bno, 'valid_days', vd);
  if was <> now_is then
    update public.office_expenses x set exp_date = d, category = cat, paid_to = who, amount = amt, method = m, reference_no = ref, note = nt, bill_no = bno, valid_days = vd, corrected_at = now() where x.id = p_id;
    insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
      select 'office_expenses', p_id, 'edited', jsonb_object_agg(k.key, k.value), jsonb_object_agg(k.key, was -> k.key), old.exp_no, auth.uid(), me
        from jsonb_each(now_is) k where k.value is distinct from was -> k.key;
  end if;
  return jsonb_build_object('id', p_id, 'no', old.exp_no);
end $$;
revoke execute on function public.office_expense_save(uuid, jsonb) from public, anon;
grant execute on function public.office_expense_save(uuid, jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';
select case when to_regprocedure('public.outlet_bill_edit(uuid,date,text,numeric,text,text,integer)') is not null
    and position('valid_days' in pg_get_functiondef('public.office_expense_save(uuid,jsonb)'::regprocedure)) > 0
  then '360 OK - the internet bill of the stores and the office' else 'NOT READY - send this message to Claude' end as result;
