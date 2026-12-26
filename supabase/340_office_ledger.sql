-- 3.99.825: THE OFFICE LEDGER: every expense of the office in one book, and the Budget counts it by itself
--  * EMON HASAN and the employees of the office see the book (the same people as the Budget page, SQL 339);
--    an office employee needs the access "11 Manila Office" and an active E-Signature to write in it
--  * nothing is deleted: a wrong expense is corrected (EMON HASAN always, an employee only the own one on the same day)
--    or cancelled by EMON HASAN; it stays in the book, marked CANCELLED, and is not counted
--  * salaries, billing payments and cash vouchers are counted already: the server asks before the same money is written twice
--  * Budget: a new line "Office expenses"; Analysis: a new line in Money Out
-- No saved record is changed. Run 339 first. Safe to run again.
begin;

do $$ begin
  if to_regprocedure('public.budget_open()') is null or to_regprocedure('private.budget_office(date)') is null then raise exception 'Run 339_budget_office.sql first'; end if;
  if to_regprocedure('private.ledger_keep()') is null then raise exception 'Run 319_ledger_kept.sql first'; end if;
end $$;

-- ---------- 1. the book ----------
create table if not exists public.office_expenses (
  id uuid primary key default gen_random_uuid(),
  exp_no text not null unique,
  exp_date date not null,
  category text not null check (category in ('rent', 'utilities', 'internet', 'supplies', 'transport', 'food', 'repairs', 'permits', 'equipment', 'other')),
  paid_to text not null check (btrim(paid_to) <> ''),
  amount numeric(14, 2) not null check (amount > 0),
  method text not null default 'cash' check (method in ('cash', 'bank', 'gcash', 'check', 'other')),
  reference_no text,
  note text,
  status text not null default 'saved' check (status in ('saved', 'cancelled')),
  cancelled_at timestamptz, cancelled_by_name text, cancel_note text,
  corrected_at timestamptz,
  created_by uuid default auth.uid(), created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists office_expenses_date on public.office_expenses (exp_date desc);
alter table public.office_expenses enable row level security;
-- read only: every change goes through the two functions below
revoke all on public.office_expenses from public, anon, authenticated;
grant select on public.office_expenses to authenticated;
drop policy if exists "office expenses: read" on public.office_expenses;
create policy "office expenses: read" on public.office_expenses for select to authenticated using ((select public.budget_open()));
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.office_expenses;
    create policy "approved device only" on public.office_expenses as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;
drop trigger if exists zz_ledger_keep on public.office_expenses;
create trigger zz_ledger_keep after delete on public.office_expenses for each row execute function private.ledger_keep();
do $$ begin if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if; end $$;

-- the same money already written somewhere? only the kind, the number and the date are told, never a name
create or replace function private.office_expense_twice(p_id uuid, p_date date, p_amount numeric) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(t, ', ') from (
    select 'Office Ledger ' || x.exp_no || ' of ' || upper(to_char(x.exp_date, 'Mon-DD-YYYY')) t from public.office_expenses x
      where x.amount = p_amount and x.exp_date = p_date and x.status = 'saved' and x.id is distinct from p_id
    union all select 'Cash Voucher ' || v.csh_no || ' of ' || upper(to_char(v.csh_date, 'Mon-DD-YYYY')) from public.cash_vouchers v
      where v.amount = p_amount and v.csh_date between p_date - 3 and p_date + 3 and coalesce(v.status, 'paid') <> 'cancelled'
    union all select 'Billing payment ' || v.voucher_no || ' of ' || upper(to_char(v.pay_date, 'Mon-DD-YYYY')) from public.pay_vouchers v
      where v.amount_php = p_amount and v.pay_date between p_date - 3 and p_date + 3
    union all select 'Store expense of ' || o.code || ' of ' || upper(to_char(e.exp_date, 'Mon-DD-YYYY')) from public.outlet_expenses e join public.outlets o on o.id = e.outlet_id
      where e.amount = p_amount and e.exp_date = p_date and e.kind not in ('cashout', 'deposit')
    limit 5) x;
$$;

-- p_id null = a new expense. Gives {"id", "no"}, or {"twice": "Cash Voucher CSH-..."} and saves nothing until p_data has "sure": true
create or replace function public.office_expense_save(p_id uuid, p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare
  boss boolean := coalesce(public.is_main_director(), false); old public.office_expenses; me text; d date; amt numeric; raw text := btrim(coalesce(p_data ->> 'amount', ''));
  cat text := p_data ->> 'category'; who text := left(upper(btrim(coalesce(p_data ->> 'paid_to', ''))), 120); m text := coalesce(nullif(p_data ->> 'method', ''), 'cash');
  ref text := left(nullif(btrim(coalesce(p_data ->> 'reference_no', '')), ''), 80); nt text := left(nullif(btrim(coalesce(p_data ->> 'note', '')), ''), 500); twice text; y text; new_id uuid; new_no text; was jsonb; now_is jsonb;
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
  if coalesce(p_data ->> 'sure', '') <> 'true' and (p_id is null or old.amount <> amt or old.exp_date <> d) then
    twice := private.office_expense_twice(p_id, d, amt);
    if twice is not null then return jsonb_build_object('twice', twice); end if;
  end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  if p_id is null then
    y := to_char(d, 'YYYY');
    new_no := 'OEX-' || y || '-' || lpad(public.next_counter('OEX-' || y)::text, 4, '0');
    insert into public.office_expenses (exp_no, exp_date, category, paid_to, amount, method, reference_no, note, created_by, created_by_name)
      values (new_no, d, cat, who, amt, m, ref, nt, auth.uid(), left(coalesce(me, ''), 120)) returning id into new_id;
    return jsonb_build_object('id', new_id, 'no', new_no);
  end if;
  -- a correction: what it was stays in the Change Log
  was := jsonb_build_object('exp_date', old.exp_date, 'category', old.category, 'paid_to', old.paid_to, 'amount', old.amount, 'method', old.method, 'reference_no', old.reference_no, 'note', old.note);
  now_is := jsonb_build_object('exp_date', d, 'category', cat, 'paid_to', who, 'amount', amt::numeric(14, 2), 'method', m, 'reference_no', ref, 'note', nt);
  if was <> now_is then
    update public.office_expenses x set exp_date = d, category = cat, paid_to = who, amount = amt, method = m, reference_no = ref, note = nt, corrected_at = now() where x.id = p_id;
    insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
      select 'office_expenses', p_id, 'edited', jsonb_object_agg(k.key, k.value), jsonb_object_agg(k.key, was -> k.key), old.exp_no, auth.uid(), me
        from jsonb_each(now_is) k where k.value is distinct from was -> k.key;
  end if;
  return jsonb_build_object('id', p_id, 'no', old.exp_no);
end $$;

create or replace function public.office_expense_cancel(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare old public.office_expenses; me text;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if coalesce(btrim(p_note), '') = '' then raise exception 'Please write why it is cancelled.' using errcode = '22023'; end if;
  select * into old from public.office_expenses x where x.id = p_id for update;
  if old.id is null then raise exception 'This expense was not found.' using errcode = '22023'; end if;
  if old.status = 'cancelled' then raise exception 'This expense is cancelled already.' using errcode = '22023'; end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  update public.office_expenses x set status = 'cancelled', cancelled_at = now(), cancelled_by_name = left(coalesce(me, ''), 120), cancel_note = left(btrim(p_note), 300) where x.id = p_id;
  insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
    values ('office_expenses', p_id, 'edited', jsonb_build_object('status', 'cancelled', 'cancel_note', left(btrim(p_note), 300)), jsonb_build_object('status', 'saved'), old.exp_no, auth.uid(), me);
end $$;
revoke execute on function private.office_expense_twice(uuid, date, numeric) from public;
revoke execute on function public.office_expense_save(uuid, jsonb), public.office_expense_cancel(uuid, text) from public, anon;
grant execute on function public.office_expense_save(uuid, jsonb), public.office_expense_cancel(uuid, text) to authenticated;

-- ---------- 2. the receipt photos: seen by the same people as the book ----------
do $$ declare d text; g text; f text; begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = 'public.attachments'::regclass and c.conname = 'attachments_owner_type_check';
  if d is null then raise exception 'The rule of the uploaded files is different on this server: send this message to Claude'; end if;
  if position('''office_expense''' in d) = 0 then
    g := replace(d, '''outlet_expense''::text', '''outlet_expense''::text, ''office_expense''::text');
    if g = d then raise exception 'The rule of the uploaded files is different on this server: send this message to Claude'; end if;
    execute 'alter table public.attachments drop constraint attachments_owner_type_check';
    execute 'alter table public.attachments add constraint attachments_owner_type_check ' || g;
  end if;
  f := replace(pg_get_functiondef('public.can_see_kind(text)'::regprocedure), chr(13), '');
  if position('''office_expense''' in f) = 0 then
    g := replace(f, 'when ''outlet_expense'' then public.has_module(''outlets'')', 'when ''outlet_expense'' then public.has_module(''outlets'')
    when ''office_expense'' then public.budget_open()');
    if g = f then raise exception 'can_see_kind is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;

-- ---------- 3. the Budget and the Analysis count the book ----------
do $$ declare c text; begin
  for c in select x.conname from pg_constraint x where x.conrelid = 'private.budget_lines'::regclass and x.contype = 'c' and position('suppliers' in pg_get_constraintdef(x.oid)) > 0 loop
    execute format('alter table private.budget_lines drop constraint %I', c);
  end loop;
  alter table private.budget_lines add constraint budget_lines_line_check check (line in ('in', 'salaries', 'expenses', 'office', 'suppliers') or line ~ '^store:[0-9a-f-]{36}$');
end $$;

do $$ declare f text; g text; r record; begin
  for r in select * from (values
    ('public.business_numbers()', 'union all select v.pay_date, ''suppliers'', v.amount_php from public.pay_vouchers v where v.pay_date >= first',
      'union all select v.pay_date, ''suppliers'', v.amount_php from public.pay_vouchers v where v.pay_date >= first
    union all select x.exp_date, ''expenses'', x.amount from public.office_expenses x where x.exp_date >= first and x.status = ''saved'''),
    ('private.budget_director(date)', '(''suppliers'', 4, ''Billing payments'', array[''suppliers''])', '(''suppliers'', 4, ''Billing payments'', array[''suppliers'']), (''expenses'', 2, ''Office expenses'', array[''expenses''])'),
    ('private.budget_office(date)', 'union all select ''suppliers'', 2, ''Billing payments''',
      'union all select ''expenses'', 0, ''Office expenses'', coalesce((select sum(x.amount) from public.office_expenses x where x.exp_date between m and upto and x.status = ''saved''), 0)
    union all select ''suppliers'', 2, ''Billing payments''')) v(fn, old, new) loop
    f := replace(pg_get_functiondef(r.fn::regprocedure), chr(13), '');
    if position('''expenses''' in f) > 0 then continue; end if;
    g := replace(f, r.old, r.new);
    if g = f then raise exception '% is different on this server: send this message to Claude', r.fn; end if;
    execute g;
  end loop;
end $$;
commit;
notify pgrst, 'reload schema';
select '340 OK - the Office Ledger is ready (' || (select count(*) from public.office_expenses) || ' expenses) and the Budget counts it' as result;
