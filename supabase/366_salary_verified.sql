-- =====================================================================
-- 366 (3.99.916): VERIFIED LOCKS A SALARY TRANSACTION; A MISTAKE AFTER THAT IS A NEW CREDIT OR DEBIT (asked by EMON HASAN, 2027-01-02).
-- 1. Until the Director presses VERIFIED, the Director can edit a salary credit (salary, bonus, advance, other) or a withdrawal. The checks run
--    again, and what it was before, the reason, who and when are kept in salary_edits.
-- 2. VERIFIED: nobody edits or deletes it any more, the Director too. The signed papers of it stay as well.
-- 3. CORRECTION of a verified transaction, with its reason and the number of the wrong one:
--      CREDIT  the amount goes into the salary account (a new salary credit)
--      DEBIT   the amount goes off the account. What is not in the account now is taken from the next salary, so a balance is never below 0.
--    The Budget counts money that really went out: a debit for a wrong salary moves no money; a debit for a withdrawal that was more than
--    written counts as paid; a credit for a withdrawal that was less than written is taken off the salaries paid.
-- No saved salary or payment is changed by this file. Needs 364. Safe to run again. The last line says "366 OK".
-- =====================================================================
begin;
set local lock_timeout = '10s';
do $$ begin if to_regclass('public.salary_withdrawals') is null or to_regprocedure('private.salary_closing(uuid)') is null then raise exception 'Run SQL 364 first.'; end if; end $$;

create table if not exists public.salary_marks ( -- a verified salary credit (payslip) or payment
  record_id uuid primary key, kind text not null check (kind in ('credit', 'debit')), employee_id uuid not null references public.employees(id) on delete cascade,
  verified_by_name text, verified_at timestamptz not null default clock_timestamp());
create table if not exists public.salary_edits (
  id uuid primary key default gen_random_uuid(), record_id uuid not null, employee_id uuid not null references public.employees(id) on delete cascade, no text,
  before jsonb not null, after jsonb not null, reason text not null check (char_length(reason) between 3 and 200), edited_by_name text, edited_at timestamptz not null default clock_timestamp());
create table if not exists public.salary_fixes (
  id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.employees(id) on delete cascade, kind text not null check (kind in ('credit', 'debit')),
  of_id uuid not null, of_kind text not null check (of_kind in ('credit', 'debit')), of_no text not null, amount numeric(14,2) not null check (amount > 0),
  taken numeric(14,2) not null default 0 check (taken >= 0 and taken <= amount), -- of a debit: what was taken from the account already
  slip_id uuid, reason text not null check (char_length(reason) between 3 and 200), made_by_name text, made_at timestamptz not null default clock_timestamp());
create index if not exists salary_marks_employee on public.salary_marks (employee_id);
create index if not exists salary_edits_record on public.salary_edits (record_id, edited_at);
create index if not exists salary_edits_employee on public.salary_edits (employee_id);
create index if not exists salary_fixes_employee on public.salary_fixes (employee_id, made_at);
do $$ declare t text; begin
  foreach t in array array['salary_marks', 'salary_edits', 'salary_fixes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t); -- written only by the functions here
    if to_regprocedure('public.known_device()') is not null then
      execute format('drop policy if exists "approved device only" on public.%I', t);
      execute format('create policy "approved device only" on public.%I as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()))', t);
    end if;
    if to_regprocedure('private.ledger_keep()') is not null then
      execute format('drop trigger if exists zz_ledger_keep on public.%I', t);
      execute format('create trigger zz_ledger_keep after delete on public.%I for each row execute function private.ledger_keep()', t);
    end if;
    execute format('drop policy if exists "%s: read" on public.%I', t, t);
    execute format('create policy "%s: read" on public.%I for select to authenticated using ((select public.is_admin()) or (select public.has_module(''employees''))%s)', t, t,
      case when t <> 'salary_edits' then ' or exists (select 1 from public.employees e where e.id = employee_id and e.profile_id = (select auth.uid()))' else '' end);
  end loop;
  if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if;
end $$;

-- ---------- the lock ----------
create or replace function private.salary_locked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and to_jsonb(new) = to_jsonb(old) then return new; end if;
  if auth.uid() is not null and exists (select 1 from public.salary_marks m where m.record_id = old.id) then
    raise exception 'Verified. It cannot be changed or deleted. Add a correction.' using errcode = '42501'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists aa_salary_locked on public.payslips;
create trigger aa_salary_locked before update or delete on public.payslips for each row execute function private.salary_locked();
drop trigger if exists aa_salary_locked on public.salary_payments;
create trigger aa_salary_locked before update or delete on public.salary_payments for each row execute function private.salary_locked();
-- the signed papers of a verified transaction (a receipt is kept with its salary, under the payment no)
create or replace function private.salary_paper_locked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and old.owner_type = 'payslip' and (case when old.kind = 'receipt'
      then exists (select 1 from public.salary_payments p join public.salary_marks m on m.record_id = p.id where p.payslip_id = old.owner_id and starts_with(old.file_name, p.payment_no || ' '))
      else exists (select 1 from public.salary_marks m where m.record_id = old.owner_id) end) then
    raise exception 'Verified. Its signed paper stays.' using errcode = '42501'; end if;
  return old;
end $$;
drop trigger if exists aa_salary_paper_locked on public.attachments;
create trigger aa_salary_paper_locked before delete on public.attachments for each row execute function private.salary_paper_locked();

-- all the payments of one withdrawal belong together
create or replace function private.salary_group(p_id uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce((select array_agg((x ->> 'payment')::uuid) from public.salary_withdrawals w, jsonb_array_elements(w.parts) x where w.status = 'paid' and w.parts @> jsonb_build_array(jsonb_build_object('payment', p_id))), array[p_id])
$$;

-- ---------- 1. VERIFIED ----------
create or replace function public.salary_verify(p_ids uuid[]) returns int
language plpgsql volatile security definer set search_path = '' as $$
declare i uuid; n int := 0; k int;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  foreach i in array coalesce(p_ids, '{}') loop
    if exists (select 1 from public.salary_checks c where c.payslip_id = i and c.status = 'waiting') then raise exception 'Approve this salary first.'; end if;
    insert into public.salary_marks (record_id, kind, employee_id, verified_by_name)
      select s.id, 'credit', s.employee_id, private.my_name() from public.payslips s where s.id = i
      union all select p.id, 'debit', p.employee_id, private.my_name() from public.salary_payments p where p.id = any (private.salary_group(i))
      on conflict do nothing;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;

create or replace function private.salary_edit_start(p_employee uuid, p_ids uuid[], p_reason text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason.'; end if;
  perform 1 from public.employees where id = p_employee for update;
  if exists (select 1 from public.salary_marks m where m.record_id = any (p_ids)) then raise exception 'Verified. It cannot be changed or deleted. Add a correction.'; end if;
end $$;

-- ---------- 2. edit a salary credit before it is verified ----------
create or replace function public.salary_edit_credit(p_id uuid, p_data jsonb, p_reason text) returns public.payslips
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare o public.payslips; s public.payslips; t text; m date; a numeric[]; sss numeric; used numeric; dup text;
begin
  select * into o from public.payslips where id = p_id;
  if o.id is null then raise exception 'Salary not found.'; end if;
  perform private.salary_edit_start(o.employee_id, array[p_id], p_reason);
  select * into o from public.payslips where id = p_id for update;
  if o.issued_at is null then raise exception 'This salary is from before the salary accounts. It stays as it is.'; end if;
  t := coalesce(nullif(p_data ->> 'pay_type', ''), o.pay_type);
  m := date_trunc('month', coalesce(nullif(p_data ->> 'period_month', '')::date, o.period_month))::date;
  if t not in ('salary', 'advance', 'bonus', 'other') then raise exception 'Choose the type.'; end if;
  if t = 'salary' then
    select payslip_no into dup from public.payslips where employee_id = o.employee_id and pay_type = 'salary' and period_month = m and id <> p_id limit 1;
    if dup is not null then raise exception 'The salary of this month is issued already (%).', dup; end if;
  end if;
  select array_agg(round(coalesce(nullif(p_data ->> k, '')::numeric, 0), 2) order by n) into a from unnest(array['basic_pay', 'allowances', 'overtime_pay', 'bonus', 'advance_amount', 'advance_deduction', 'other_deductions', 'sss_deduction']) with ordinality u(k, n);
  sss := a[8];
  if exists (select 1 from unnest(a) x where x < 0) then raise exception 'An amount cannot be less than 0.'; end if;
  used := coalesce((select sum(p.amount) from public.salary_payments p where p.payslip_id = p_id), 0) + private.salary_aside(p_id);
  if a[1] + a[2] + a[3] + a[4] + a[5] - a[6] - a[7] - sss < greatest(used, 0.01) then
    raise exception '%', case when used > 0 then private.php(used) || ' of this salary is withdrawn or set aside. It cannot be less.' else 'The net salary must be more than 0.' end; end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.payslips set pay_type = t, period_month = m, pay_date = coalesce(nullif(p_data ->> 'pay_date', '')::date, pay_date), basic_pay = a[1], allowances = a[2], overtime_pay = a[3], bonus = a[4], advance_amount = a[5],
      advance_deduction = a[6], other_deductions = a[7] + sss, sss_deduction = sss, deduction_note = nullif(left(btrim(coalesce(p_data ->> 'deduction_note', '')), 200), ''), notes = nullif(left(btrim(coalesce(p_data ->> 'notes', '')), 500), '')
    where id = p_id returning * into s;
  -- a signed copy of what it was before is kept, but it is not the signed copy any more
  update public.attachments set kind = 'other', file_name = left('BEFORE EDIT · ' || file_name, 200) where owner_type = 'payslip' and owner_id = p_id and kind not in ('receipt', 'other') and s.net_pay <> o.net_pay;
  perform set_config('eo.allow_change', '', true);
  insert into public.salary_edits (record_id, employee_id, no, before, after, reason, edited_by_name) values (p_id, s.employee_id, s.payslip_no, to_jsonb(o), to_jsonb(s), left(btrim(p_reason), 200), private.my_name());
  perform private.salary_settle(s.employee_id);
  return s;
end $$;

-- ---------- 3. edit a withdrawal before it is verified: the checks run again; the numbers and the TRX ID stay ----------
create or replace function public.salary_edit_debit(p_id uuid, p_amount numeric, p_date date, p_method text, p_ref text, p_notes text, p_reason text) returns uuid
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare p public.salary_payments; w public.salary_withdrawals; ids uuid[]; old jsonb; f record; rest numeric := round(coalesce(p_amount, 0), 2); x numeric; np jsonb := '[]'; k jsonb; bad text; meth text := upper(btrim(coalesce(p_method, '')));
  ref text := nullif(left(btrim(coalesce(p_ref, '')), 60), ''); note text := nullif(left(btrim(coalesce(p_notes, '')), 200), ''); ym text; i uuid; no text; free uuid[]; nos text[]; n int := 0; v jsonb; closing boolean;
begin
  select * into p from public.salary_payments where id = p_id;
  if p.id is null then raise exception 'Withdrawal not found.'; end if;
  if p.method in ('ID CARD FEE', 'CORRECTION', 'CASH CORRECTION') then raise exception 'This one is made by the system. It cannot be edited.'; end if;
  ids := private.salary_group(p_id);
  perform private.salary_edit_start(p.employee_id, ids, p_reason);
  if rest <= 0 then raise exception 'Enter the amount.'; end if;
  if p_date is null or p_date > current_date then raise exception 'The date cannot be after today.'; end if;
  if meth not in ('CASH', 'GCASH', 'BANK TRANSFER') then raise exception 'Choose Cash, GCash or Bank.'; end if;
  if meth <> 'CASH' and ref is null then raise exception 'Enter the reference no of the transfer.'; end if;
  if meth = 'CASH' then ref := null; end if;
  select q.payment_no into bad from public.salary_payments q where q.id <> all (ids) and upper(q.reference_no) = upper(ref) and q.method = meth limit 1;
  if bad is not null then raise exception 'The reference no % is already used in %.', ref, bad; end if;
  select * into w from public.salary_withdrawals s where s.status = 'paid' and s.parts @> jsonb_build_array(jsonb_build_object('payment', p_id)) for update;
  -- the checks again: the EOID of the withdrawal, and no hold since
  closing := private.salary_closing(p.employee_id);
  if w.id is not null then
    v := private.eoid_now(w.eoid);
    if not (v ->> 'found')::boolean or (v ->> 'employee_id')::uuid is distinct from w.employee_id then raise exception 'The EOID and the salary account do not match.'; end if;
    if v ->> 'state' <> 'VALID' and not closing then raise exception 'The EOID is not valid: %. No edit.', v ->> 'state'; end if;
  end if;
  bad := private.salary_stop(p.employee_id, null, closing);
  if bad is not null then raise exception '%. No edit.', bad; end if;
  select jsonb_agg(to_jsonb(q) order by q.payment_no), array_agg(q.id order by (q.id = w.id) desc nulls last, q.payment_no), array_agg(q.payment_no order by (q.id = w.id) desc nulls last, q.payment_no) into old, free, nos from public.salary_payments q where q.id = any (ids);
  -- the money again, the oldest salary first, as if this withdrawal was not made
  perform set_config('eo.withdraw', p_id::text, true); perform set_config('eo.allow_change', 'on', true);
  delete from public.salary_payments where id = any (ids);
  for f in select * from private.salary_free(p.employee_id) order by ord loop
    exit when rest <= 0;
    x := least(rest, f.free); rest := rest - x; n := n + 1; i := free[n]; no := nos[n];
    if i is null then ym := to_char(p_date, 'YYYYMM'); i := gen_random_uuid(); no := 'SP-' || ym || '-' || lpad(public.next_counter('SP' || ym)::text, 3, '0'); end if;
    insert into public.salary_payments (id, payment_no, employee_id, payslip_id, amount, pay_date, method, reference_no, notes, card_no, verified_at, created_by, created_by_name, created_at)
    values (i, no, p.employee_id, f.slip, x, p_date, meth, ref, note, p.card_no, p.verified_at, p.created_by, p.created_by_name, p.created_at);
    np := np || jsonb_build_object('slip', f.slip, 'month', f.month, 'amount', x, 'no', no, 'payment', i);
  end loop;
  if rest > 0 then raise exception 'Only % can be withdrawn.', private.php(round(p_amount, 2) - rest); end if;
  perform private.salary_close_rule_after(p.employee_id);
  if round(p_amount, 2) <> (select sum((q ->> 'amount')::numeric) from jsonb_array_elements(old) q) then -- another amount: the employee signs again
    update public.attachments a set kind = 'other', file_name = left('BEFORE EDIT · ' || a.file_name, 200) where a.owner_type = 'payslip' and a.kind = 'receipt'
      and exists (select 1 from jsonb_array_elements(old) q where (q ->> 'payslip_id')::uuid = a.owner_id and starts_with(a.file_name, (q ->> 'payment_no') || ' '));
  end if;
  if w.id is not null then
    update public.salary_withdrawals set amount = round(p_amount, 2), pay_date = p_date, method = meth, reference_no = ref, notes = note, parts = np where id = w.id;
  end if;
  k := private.salary_check(p.employee_id, 0, coalesce(w.eoid, ''), w.id);
  if not (k -> 2 ->> 'ok')::boolean then raise exception '%. No edit.', k -> 2 ->> 'text'; end if;
  insert into public.salary_edits (record_id, employee_id, no, before, after, reason, edited_by_name)
    values (coalesce(w.id, p_id), p.employee_id, nos[1], old, (select jsonb_agg(to_jsonb(q) order by q.payment_no) from public.salary_payments q where q.id in (select (e ->> 'payment')::uuid from jsonb_array_elements(np) e)), left(btrim(p_reason), 200), private.my_name());
  perform set_config('eo.withdraw', '', true); perform set_config('eo.allow_change', '', true);
  return (np -> 0 ->> 'slip')::uuid;
end $$;
-- a blacklisted account is only closed in full
create or replace function private.salary_close_rule_after(p_employee uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.salary_closing(p_employee) and private.salary_balance(p_employee) > 0 then raise exception 'Blacklisted. Only the full amount can be withdrawn.'; end if;
end $$;
-- the edit above puts the payments back itself: the withdrawal stays
create or replace function private.salary_pay_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('eo.withdraw', true), '') <> '' then return null; end if;
  update public.salary_withdrawals w set parts = coalesce((select jsonb_agg(x order by o) from jsonb_array_elements(w.parts) with ordinality t(x, o) where x ->> 'payment' <> old.id::text), '[]')
    where w.employee_id = old.employee_id and w.status = 'paid' and w.parts @> jsonb_build_array(jsonb_build_object('payment', old.id));
  update public.salary_withdrawals w set status = 'cancelled', cancelled_at = now(), cancelled_by_name = private.my_name(), cancel_note = 'The payment ' || old.payment_no || ' was deleted'
    where w.employee_id = old.employee_id and w.status = 'paid' and w.parts = '[]';
  return null;
end $$;

-- ---------- 4. CORRECTION ----------
-- takes what is still to deduct from the money in the account, the oldest salary first
create or replace function private.salary_settle(p_employee uuid) returns void
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare x public.salary_fixes; f record; n numeric; ym text := to_char(current_date, 'YYYYMM'); was text := coalesce(current_setting('eo.withdraw', true), '');
begin
  if not exists (select 1 from public.salary_fixes s where s.employee_id = p_employee and s.kind = 'debit' and s.taken < s.amount) then return; end if;
  perform set_config('eo.withdraw', 'correction', true);
  for x in select * from public.salary_fixes s where s.employee_id = p_employee and s.kind = 'debit' and s.taken < s.amount order by s.made_at for update loop
    for f in select * from private.salary_free(p_employee) order by ord loop
      n := least(f.free, x.amount - x.taken); exit when n <= 0;
      insert into public.salary_payments (payment_no, employee_id, payslip_id, amount, pay_date, method, reference_no, notes, created_by_name)
      values ('SP-' || ym || '-' || lpad(public.next_counter('SP' || ym)::text, 3, '0'), p_employee, f.slip, n, current_date, case when x.of_kind = 'debit' then 'CASH CORRECTION' else 'CORRECTION' end, x.of_no, left('CORRECTION OF ' || x.of_no || ' · ' || x.reason, 300), x.made_by_name);
      x.taken := x.taken + n;
      update public.salary_fixes set taken = x.taken where id = x.id;
    end loop;
  end loop;
  perform set_config('eo.withdraw', was, true);
end $$;

create or replace function public.salary_correct(p_of uuid, p_kind text, p_amount numeric, p_reason text) returns public.salary_fixes
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare m public.salary_marks; x public.salary_fixes; no text; mon date; amt numeric := round(coalesce(p_amount, 0), 2); why text := left(btrim(coalesce(p_reason, '')), 200); s public.payslips; who uuid;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('credit', 'debit') then raise exception 'Choose credit or debit.'; end if;
  if amt <= 0 then raise exception 'Enter the amount.'; end if;
  if char_length(why) < 3 then raise exception 'Write the reason.'; end if;
  select * into m from public.salary_marks where record_id = p_of;
  if m.record_id is null then raise exception 'This one is not verified yet. Edit it.'; end if;
  perform 1 from public.employees where id = m.employee_id for update;
  if m.kind = 'credit' then select y.payslip_no, y.period_month into no, mon from public.payslips y where y.id = p_of;
  else select p.payment_no, y.period_month into no, mon from public.salary_payments p join public.payslips y on y.id = p.payslip_id where p.id = p_of; end if;
  insert into public.salary_fixes (employee_id, kind, of_id, of_kind, of_no, amount, reason, made_by_name) values (m.employee_id, p_kind, p_of, m.kind, no, amt, why, private.my_name()) returning * into x;
  if p_kind = 'credit' then
    insert into public.payslips (employee_id, pay_type, period_month, pay_date, basic_pay, notes, issued_at) values (m.employee_id, 'other', mon, current_date, amt, 'CORRECTION OF ' || no || ' · ' || why, now()) returning * into s;
    update public.salary_fixes set slip_id = s.id where id = x.id;
  end if;
  perform private.salary_settle(m.employee_id);
  select e.profile_id into who from public.employees e where e.id = m.employee_id;
  if who is not null then perform public.notify_user(who, 'Salary correction of ' || no, case p_kind when 'credit' then '+ ' else '- ' end || private.php(amt) || ' · ' || why, 'profile'); end if;
  select * into x from public.salary_fixes where id = x.id;
  return x;
end $$;
-- a new salary, or a salary the Director approved: what is still to deduct goes off at once
create or replace function private.salary_settle_new() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then perform private.salary_settle(new.employee_id); end if;
  return null;
end $$;
drop trigger if exists zzz_salary_settle on public.payslips;
create trigger zzz_salary_settle after insert on public.payslips for each row when (new.issued_at is not null) execute function private.salary_settle_new();
drop trigger if exists zzz_salary_settle on public.salary_checks;
create trigger zzz_salary_settle after update of status on public.salary_checks for each row when (new.status = 'approved' and old.status is distinct from new.status) execute function private.salary_settle_new();

-- ---------- 5. the other places ----------
do $$ declare d text; g text; f text; u text; begin
  -- a correction is not a withdrawal: not counted by the clearance
  d := replace(pg_get_functiondef('private.salary_check(uuid,numeric,text,uuid)'::regprocedure), chr(13), '');
  if position('CORRECTION' in d) = 0 then
    g := replace(replace(d, 'p.method is distinct from ''ID CARD FEE''', 'coalesce(p.method, '''') not in (''ID CARD FEE'', ''CORRECTION'', ''CASH CORRECTION'')'),
      'p.amount = p_amount and p.created_at > now()', 'p.amount = p_amount and coalesce(p.method, '''') not in (''ID CARD FEE'', ''CORRECTION'', ''CASH CORRECTION'') and p.created_at > now()');
    if length(g) < length(d) + 120 then raise exception 'salary_check is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
  -- the Budget and the Analysis. SQL 342 (a salary counts in the month of its payslip) is put in first when it is not there; whatever
  -- the live function looks like, the salaries are never stopped by it: the result line below says what was done
  if to_regprocedure('public.business_numbers()') is not null then
    d := replace(pg_get_functiondef('public.business_numbers()'::regprocedure), chr(13), '');
    if position('CORRECTION' in d) = 0 then
      if position('salary_day' in d) = 0 then
        g := replace(d, 'select x.pay_date, ''salaries'', x.amount from public.salary_payments x where x.pay_date >= first and coalesce(x.method, '''') <> ''ID CARD FEE''',
          'select y.salary_day, ''salaries'', x.amount from public.salary_payments x left join public.payslips s on s.id = x.payslip_id
      cross join lateral (select case when s.period_month is null then x.pay_date else greatest(s.period_month, least(x.pay_date, (s.period_month + interval ''1 month - 1 day'')::date)) end salary_day) y
      where y.salary_day >= first and x.pay_date <= today and coalesce(x.method, '''') <> ''ID CARD FEE''');
        f := replace(g, 'select x.pay_date, ''salaries'', x.net_pay from public.payslips x where x.pay_date >= first and x.issued_at is null',
          'select y.salary_day, ''salaries'', x.net_pay from public.payslips x
      cross join lateral (select greatest(x.period_month, least(x.pay_date, (x.period_month + interval ''1 month - 1 day'')::date)) salary_day) y
      where y.salary_day >= first and x.pay_date <= today and x.issued_at is null');
        if g <> d and f <> g then d := f; end if;
      end if;
      -- written as paid, but not given: a credit for a wrong withdrawal is taken off again
      u := '
    union all select (c.made_at at time zone ''Asia/Manila'')::date, ''salaries'', -c.amount from public.salary_fixes c where c.kind = ''credit'' and c.of_kind = ''debit'' and c.made_at >= first';
      g := replace(d, 'coalesce(x.method, '''') <> ''ID CARD FEE''', 'coalesce(x.method, '''') not in (''ID CARD FEE'', ''CORRECTION'')' || u);
      if g = d then g := regexp_replace(d, '\)\s*,\s*months as \(', '
    union all select x.pay_date, ''salaries'', -x.amount from public.salary_payments x where x.pay_date >= first and x.method = ''CORRECTION''' || u || '),
  months as ('); end if;
      if g <> d then execute g; end if;
    end if;
  end if;
end $$;

revoke execute on function private.salary_locked(), private.salary_paper_locked(), private.salary_group(uuid), private.salary_edit_start(uuid, uuid[], text), private.salary_close_rule_after(uuid), private.salary_settle(uuid), private.salary_settle_new() from public, anon, authenticated;
revoke execute on function public.salary_verify(uuid[]), public.salary_edit_credit(uuid, jsonb, text), public.salary_edit_debit(uuid, numeric, date, text, text, text, text), public.salary_correct(uuid, text, numeric, text) from public, anon;
grant execute on function public.salary_verify(uuid[]), public.salary_edit_credit(uuid, jsonb, text), public.salary_edit_debit(uuid, numeric, date, text, text, text, text), public.salary_correct(uuid, text, numeric, text) to authenticated;
commit;
notify pgrst, 'reload schema';
select case when to_regprocedure('public.salary_correct(uuid,text,numeric,text)') is not null and (select count(*) from pg_trigger where tgname = 'aa_salary_locked') = 2
  then '366 OK - salary transactions: verified, edit before, correction after. Budget '
    || (select case when position('CORRECTION' in f) = 0 then 'NOT CHANGED, send this to Claude' when position('salary_day' in f) = 0 then 'OK, by pay date' else 'OK, by salary month' end from pg_get_functiondef('public.business_numbers()'::regprocedure) f) else 'NOT READY - send this message to Claude' end as result;
