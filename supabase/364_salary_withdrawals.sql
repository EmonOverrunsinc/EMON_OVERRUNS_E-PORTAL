-- =====================================================================
-- 364 (3.99.914): A SALARY WITHDRAWAL IS CHECKED LIKE IN A BANK (asked by EMON HASAN, 2027-01-02). Safe to run again.
-- 1. WITHDRAW: the EOID of the employee is typed or the ID card is scanned. No valid EOID: no withdrawal, for the Director too.
--    Then the server makes five checks in one step, with the account locked, so two withdrawals at the same moment never both pass:
--      the EOID is valid now and is the one of this account · the money is in the account · the balance matches all saved records ·
--      clearance (no other open withdrawal, not the same amount twice in 24 hours, not more than 3 in 24 hours) · the account is not on hold.
-- 2. All fine: the amount is SET ASIDE and the withdrawal slip is validated. The employee signs it, then the money is paid (the EOID and
--    the account are compared once more). It can be cancelled as long as it is not paid: the amount is free again.
-- 3. Another check that fails: the withdrawal is ON HOLD with its reason. Only the Director releases it, never without the money in the account.
-- 4. The Director can put one salary account on hold, without stopping the sign in or the ID card.
-- 5. BLACKLISTED (blocked with a BL record, or terminated): no new salary. What is left in the account is withdrawn by the Director only,
--    once, the full amount, so the account is at 0; the EOID is found but need not be valid. Everything else is checked as always.
--    The blacklist of the employees is read with blacklist_employees(). The check against a new profile (SQL 318) works from the block on.
-- Nothing of a saved salary or payment is changed. Needs 063, 103, 317, 352 and 358.
-- Run it BEFORE the version 3.99.914 is merged. The last line says "364 OK".
-- =====================================================================
begin;
set local lock_timeout = '10s';
do $$ begin
  if to_regclass('public.salary_checks') is null or to_regclass('public.block_records') is null or to_regprocedure('private.my_name()') is null
    or to_regprocedure('private.php(numeric)') is null or to_regprocedure('public.delete_salary_payment(uuid)') is null then
    raise exception 'SQL 066, 314, 344, 352 or 358 is not on this server. Send this message to Claude.'; end if;
end $$;

-- a salary account on hold
create table if not exists public.salary_holds (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  reason text not null check (char_length(reason) between 3 and 200),
  held_by_name text, held_at timestamptz not null default clock_timestamp()
);
-- the withdrawals. parts: [{"slip", "month", "amount", "no", "payment"}]: the salaries the money comes from, the oldest first.
-- The first payment gets the id of the withdrawal: one TRX ID from the slip to the record
create table if not exists public.salary_withdrawals (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  balance_before numeric(14,2) not null,
  parts jsonb not null default '[]',
  pay_date date not null,
  method text not null check (method in ('CASH', 'GCASH', 'BANK TRANSFER')),
  reference_no text check (char_length(reference_no) <= 60),
  notes text check (char_length(notes) <= 200),
  eoid text not null, card_no text, -- the EOID that was checked; card_no: when the card itself was scanned
  checks jsonb not null,
  status text not null check (status in ('ready', 'hold', 'paid', 'cancelled')),
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default clock_timestamp(),
  released_by_name text, released_at timestamptz, release_note text,
  paid_by_name text, paid_at timestamptz,
  cancelled_by_name text, cancelled_at timestamptz, cancel_note text
);
create index if not exists salary_withdrawals_employee on public.salary_withdrawals (employee_id, created_at desc);
create index if not exists salary_withdrawals_open on public.salary_withdrawals (status) where status in ('ready', 'hold');

do $$ declare t text; begin
  foreach t in array array['salary_holds', 'salary_withdrawals'] loop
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
  end loop;
  if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if;
end $$;
drop policy if exists "salary holds: read" on public.salary_holds;
create policy "salary holds: read" on public.salary_holds for select to authenticated using ((select public.is_admin()) or (select public.has_module('employees')));
-- the employee sees the own ones that passed the checks; what is on hold is between the office and the Director
drop policy if exists "salary withdrawals: read" on public.salary_withdrawals;
create policy "salary withdrawals: read" on public.salary_withdrawals for select to authenticated
  using ((select public.is_admin()) or (select public.has_module('employees'))
         or (status in ('ready', 'paid') and exists (select 1 from public.employees e where e.id = employee_id and e.profile_id = (select auth.uid()))));

-- what is set aside from one salary by the withdrawals that are ready and not paid yet
create or replace function private.salary_aside(p_slip uuid, p_not uuid default null) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((x ->> 'amount')::numeric), 0) from public.salary_withdrawals w, jsonb_array_elements(w.parts) x
   where w.status = 'ready' and w.id is distinct from p_not and (x ->> 'slip')::uuid = p_slip
$$;
-- the salaries with money that can be withdrawn now, the oldest first
create or replace function private.salary_free(p_employee uuid, p_not uuid default null) returns table (slip uuid, month date, free numeric, ord bigint)
language sql stable security definer set search_path = '' as $$
  select q.id, q.period_month, q.free, row_number() over (order by q.period_month, q.pay_date, q.created_at, q.id) from (
    select s.id, s.period_month, s.pay_date, s.created_at,
        s.net_pay - coalesce((select sum(p.amount) from public.salary_payments p where p.payslip_id = s.id), 0) - private.salary_aside(s.id, p_not) as free
      from public.payslips s where s.employee_id = p_employee and s.issued_at is not null
       and not exists (select 1 from public.salary_checks k where k.payslip_id = s.id and k.status = 'waiting')) q
   where q.free > 0
$$;
-- on the blacklist: the account is only closed, by the Director
create or replace function private.salary_closing(p_employee uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.block_records b where b.src = 'employee' and b.src_id = p_employee and b.status = 'applied')
    or exists (select 1 from public.employees e where e.id = p_employee and e.status = 'terminated')
$$;
-- every issued salary less what was paid: the same balance as the account shows
create or replace function private.salary_balance(p_employee uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(s.net_pay - coalesce((select sum(p.amount) from public.salary_payments p where p.payslip_id = s.id), 0)), 0) from public.payslips s where s.employee_id = p_employee and s.issued_at is not null
$$;
create or replace function private.salary_close_rule(p_employee uuid, p_amount numeric) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.salary_closing(p_employee) then return; end if;
  if not coalesce(public.is_admin(), false) then raise exception 'Blacklisted. Only the Director can withdraw the money left.' using errcode = '42501'; end if;
  if exists (select 1 from public.payslips s join public.salary_checks k on k.payslip_id = s.id and k.status = 'waiting' where s.employee_id = p_employee) then raise exception 'A salary waits for your approval. Decide it first, then close the account.'; end if;
  if p_amount <> private.salary_balance(p_employee) then raise exception 'Blacklisted. Only the full amount of % can be withdrawn, one time.', private.php(private.salary_balance(p_employee)); end if;
end $$;
-- why the account is stopped (null: it is not); p_since: only what came after that time; p_closing: the Director closes a blacklisted account
drop function if exists private.salary_stop(uuid, timestamptz);
create or replace function private.salary_stop(p_employee uuid, p_since timestamptz default null, p_closing boolean default false) returns text
language sql stable security definer set search_path = '' as $$
  select x.why from (
    select 1 as o, 'The salary account is on hold: ' || h.reason as why, h.held_at as at from public.salary_holds h where h.employee_id = p_employee
    union all select 2, 'Blocked: ' || b.no || case when b.status = 'waiting' then ', waiting for the Director' else '' end, coalesce(b.decided_at, b.created_at) from public.block_records b where b.src = 'employee' and b.src_id = p_employee and b.status in ('waiting', 'applied')
    union all select 3, 'The employee is frozen', e.frozen_at from public.employees e where e.id = p_employee and e.frozen_at is not null
    union all select 4, 'The employee is ' || replace(e.status, '_', ' '), null from public.employees e where e.id = p_employee and e.frozen_at is null and e.status in ('terminated', 'inactive', 'suspended')
  ) x where (p_since is null or x.at > p_since) and not (p_closing and x.o > 1) order by x.o limit 1
$$;

-- an EOID typed (EOID-2026-07, EOID-2026-0007, 2026-07) or the code of a scanned ID card: whose it is and if it is valid at this moment
create or replace function private.eoid_now(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare t text := upper(btrim(coalesce(p_code, ''))); m text[]; c public.employee_cards; e public.employees; scan boolean := false;
begin
  m := regexp_match(t, '^EMONID\|(EOID-[0-9]{4}-[0-9]{4,})\|([0-9A-F]{40})$');
  if m is not null then
    select k.* into c from public.employee_cards k join private.employee_card_keys s on s.card_id = k.id and s.secret = m[2] where k.card_no = m[1];
    if c.id is null then return jsonb_build_object('found', false); end if;
    scan := true;
    select * into e from public.employees where id = c.employee_id;
  else
    m := regexp_match(t, '^(?:EOID)?[- ]?(20[0-9]{2})[- ]?([0-9]{2,6})$');
    if m is null then return jsonb_build_object('found', false); end if;
    select * into e from public.employees x where x.employee_no = 'EOID-' || m[1] || '-' || lpad(ltrim(m[2], '0'), greatest(4, char_length(ltrim(m[2], '0'))), '0');
    if e.id is null then return jsonb_build_object('found', false); end if;
    select * into c from public.employee_cards k where k.employee_id = e.id order by (k.status = 'active') desc, k.issued_at desc limit 1;
  end if;
  return jsonb_build_object('found', true, 'scanned', scan, 'employee_id', e.id, 'eoid', e.employee_no, 'name', upper(public.person_name(e.first_name, e.middle_name, e.last_name)), 'position', e.position,
    'card_no', c.card_no, 'valid_until', c.valid_until, 'state', case when coalesce(e.employee_no, '') !~ '^EOID-[0-9]{4}-[0-9]{4,}$' then 'NO EOID'
      when c.status = 'blacklisted' or exists (select 1 from public.block_records b where b.src = 'employee' and b.src_id = e.id and b.status = 'applied') then 'BLOCKED'
      when e.frozen_at is not null then 'FROZEN' when e.status <> 'active' then upper(e.status) when c.id is null then 'NO ID CARD' when c.status <> 'active' then upper(c.status)
      when c.valid_until < current_date then 'EXPIRED' when c.activated_at is null then 'NOT ACTIVATED' else 'VALID' end);
end $$;
create or replace function public.salary_eoid(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb;
begin
  if not coalesce(public.can_write('employees'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform private.guard('salary_eoid', 30);
  v := private.eoid_now(p_code);
  return v || jsonb_build_object('closing', coalesce(private.salary_closing((v ->> 'employee_id')::uuid), false));
end $$;

-- THE FIVE CHECKS: [{"key", "ok", "text"}] in the order of the screen
create or replace function private.salary_check(p_employee uuid, p_amount numeric, p_eoid text, p_not uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare v jsonb := private.eoid_now(p_eoid); r jsonb := '[]'; free numeric; why text; n int; closing boolean := coalesce(public.is_admin(), false) and private.salary_closing(p_employee);
begin
  -- 1. the EOID: valid at this moment, and its employee is the owner of this account
  why := case when not (v ->> 'found')::boolean then 'This EOID was not found' when (v ->> 'employee_id')::uuid is distinct from p_employee then 'This is the EOID of another employee' when v ->> 'state' <> 'VALID' and not closing then 'The EOID is not valid: ' || (v ->> 'state') end;
  r := r || jsonb_build_object('key', 'eoid', 'ok', why is null, 'text', coalesce(why, case when closing then 'The EOID matches the account. Blacklisted, closed by the Director' else 'The EOID is valid and matches the account' end));
  -- 2. the money
  select coalesce(sum(f.free), 0) into free from private.salary_free(p_employee, p_not) f;
  r := r || jsonb_build_object('key', 'money', 'ok', p_amount <= free, 'text', case when p_amount <= free then private.php(free) || ' is in the account' else 'Only ' || private.php(free) || ' can be withdrawn' end);
  -- 3. the records: nothing paid above its salary, nothing set aside above what is left, every payment on a salary of the same employee
  why := null;
  select 'More was paid than the salary ' || s.payslip_no into why from public.payslips s where s.employee_id = p_employee and s.issued_at is not null
     and s.net_pay < coalesce((select sum(p.amount) from public.salary_payments p where p.payslip_id = s.id), 0) + private.salary_aside(s.id, p_not) limit 1;
  if why is null then select 'The payment ' || p.payment_no || ' is on the salary of another employee' into why from public.salary_payments p join public.payslips s on s.id = p.payslip_id
     where (p.employee_id = p_employee or s.employee_id = p_employee) and p.employee_id <> s.employee_id limit 1; end if;
  if why is null then select 'The withdrawal ' || (x ->> 'no') || ' has no payment of the same amount' into why from public.salary_withdrawals w, jsonb_array_elements(w.parts) x
     where w.employee_id = p_employee and w.status = 'paid' and not exists (select 1 from public.salary_payments p where p.id = (x ->> 'payment')::uuid and p.amount = (x ->> 'amount')::numeric and p.payslip_id = (x ->> 'slip')::uuid) limit 1; end if;
  r := r || jsonb_build_object('key', 'records', 'ok', why is null, 'text', coalesce(why, 'The balance matches all saved records'));
  -- 4. clearance
  why := null;
  select 'Another withdrawal of ' || private.php(w.amount) || ' is still open' into why from public.salary_withdrawals w where w.employee_id = p_employee and w.status in ('ready', 'hold') and w.id is distinct from p_not limit 1;
  if why is null then select 'The same amount was withdrawn in the last 24 hours (' || p.payment_no || ')' into why from public.salary_payments p
     where p.employee_id = p_employee and p.amount = p_amount and p.created_at > now() - interval '24 hours' limit 1; end if;
  if why is null then select 'The same amount was withdrawn in the last 24 hours' into why from public.salary_withdrawals w
     where w.employee_id = p_employee and w.status = 'paid' and w.amount = p_amount and w.paid_at > now() - interval '24 hours' limit 1; end if;
  if why is null then
    select count(distinct coalesce((select w.id from public.salary_withdrawals w where w.employee_id = p_employee and w.status = 'paid' and w.parts @> jsonb_build_array(jsonb_build_object('payment', p.id))), p.id)) into n
      from public.salary_payments p where p.employee_id = p_employee and p.created_at > now() - interval '24 hours' and p.method is distinct from 'ID CARD FEE';
    if n >= 3 then why := n || ' withdrawals in the last 24 hours already'; end if;
  end if;
  r := r || jsonb_build_object('key', 'clear', 'ok', why is null, 'text', coalesce(why, 'No duplicate and nothing suspicious'));
  -- 5. hold, freeze, block
  why := private.salary_stop(p_employee, null, closing);
  r := r || jsonb_build_object('key', 'stop', 'ok', why is null, 'text', coalesce(why, case when closing then 'The Director closes this account' else 'No hold, freeze or block' end));
  return r;
end $$;

-- the salaries the money comes from, with their withdrawal numbers
create or replace function private.salary_parts(p_employee uuid, p_amount numeric, p_date date, p_not uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f record; rest numeric := p_amount; x numeric; r jsonb := '[]'; ym text := to_char(p_date, 'YYYYMM');
begin
  for f in select * from private.salary_free(p_employee, p_not) order by ord loop
    exit when rest <= 0;
    x := least(rest, f.free); rest := rest - x;
    r := r || jsonb_build_object('slip', f.slip, 'month', f.month, 'amount', x, 'no', 'SP-' || ym || '-' || lpad(public.next_counter('SP' || ym)::text, 3, '0'),
      'payment', case when r = '[]' then p_not else gen_random_uuid() end);
  end loop;
  if rest > 0 then raise exception 'Only % can be withdrawn.', private.php(p_amount - rest); end if;
  return r;
end $$;

-- 1. WITHDRAW: all the checks, then READY (set aside) or ON HOLD
create or replace function public.salary_withdraw(p_employee uuid, p_amount numeric, p_date date, p_method text, p_notes text, p_eoid text) returns public.salary_withdrawals
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare e public.employees; w public.salary_withdrawals; k jsonb; v jsonb; amt numeric := round(coalesce(p_amount, 0), 2); d date := coalesce(p_date, current_date); ok boolean; bal numeric; i uuid := gen_random_uuid(); m text := upper(btrim(coalesce(p_method, 'CASH'))); bad text;
begin
  if not coalesce(public.can_write('employees'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if amt <= 0 then raise exception 'Enter the amount.'; end if;
  if d > current_date then raise exception 'The date cannot be after today.'; end if;
  if m not in ('CASH', 'GCASH', 'BANK TRANSFER') then raise exception 'Choose Cash, GCash or Bank.'; end if;
  v := private.eoid_now(p_eoid);
  if not public.is_admin() and not coalesce((v ->> 'scanned')::boolean, false) then raise exception 'Scan the QR code on the employee''s ID card first.'; end if;
  select * into e from public.employees where id = p_employee for update; -- one withdrawal of an account at a time
  if e.id is null then raise exception 'Employee not found.'; end if;
  perform 1 from public.payslips s where s.employee_id = p_employee for update;
  perform private.salary_close_rule(p_employee, amt);
  k := private.salary_check(p_employee, amt, p_eoid, null);
  if not (k -> 0 ->> 'ok')::boolean then raise exception '%. No withdrawal.', k -> 0 ->> 'text'; end if; -- no valid EOID, no withdrawal (EMON HASAN)
  ok := not exists (select 1 from jsonb_array_elements(k) x where not (x ->> 'ok')::boolean);
  bal := private.salary_balance(p_employee);
  insert into public.salary_withdrawals (id, employee_id, amount, balance_before, parts, pay_date, method, notes, eoid, card_no, checks, status, created_by, created_by_name)
  values (i, p_employee, amt, bal, case when ok then private.salary_parts(p_employee, amt, d, i) else '[]' end, d, m, nullif(left(btrim(coalesce(p_notes, '')), 200), ''),
    v ->> 'eoid', case when (v ->> 'scanned')::boolean then v ->> 'card_no' end,
    k, case when ok then 'ready' else 'hold' end, auth.uid(), private.my_name()) returning * into w;
  if not ok and not public.is_admin() then
    select x ->> 'text' into bad from jsonb_array_elements(k) x where not (x ->> 'ok')::boolean limit 1;
    perform public.notify_admins('Salary withdrawal on hold', upper(public.person_name(e.first_name, e.middle_name, e.last_name)) || ' · ' || private.php(amt) || ' · ' || bad, 'employee/' || e.id);
  end if;
  return w;
end $$;

-- 2. the Director releases a withdrawal that is on hold; the money and the records are checked again and never skipped
create or replace function public.salary_withdraw_release(p_id uuid, p_note text) returns public.salary_withdrawals
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare w public.salary_withdrawals; k jsonb; bad text; who uuid;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director releases a withdrawal.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'Write why it is released.'; end if;
  select employee_id into who from public.salary_withdrawals where id = p_id;
  perform 1 from public.employees where id = who for update;
  select * into w from public.salary_withdrawals where id = p_id for update;
  if w.id is null or w.status <> 'hold' then raise exception 'This withdrawal is not on hold any more.'; end if;
  perform private.salary_close_rule(w.employee_id, w.amount);
  k := private.salary_check(w.employee_id, w.amount, w.eoid, w.id);
  select x ->> 'text' into bad from jsonb_array_elements(k) x where x ->> 'key' in ('eoid', 'money', 'records') and not (x ->> 'ok')::boolean limit 1;
  if bad is not null then raise exception 'It cannot be released. %.', bad; end if;
  update public.salary_withdrawals set status = 'ready', parts = private.salary_parts(w.employee_id, w.amount, w.pay_date, w.id), released_by_name = private.my_name(), released_at = now(), release_note = left(btrim(p_note), 200),
    balance_before = private.salary_balance(w.employee_id)
   where id = w.id returning * into w;
  return w;
end $$;

-- 3. PAID: the employee signed the slip and gets the money. What was stopped since the checks goes on hold again
create or replace function public.salary_withdraw_pay(p_id uuid, p_signed boolean, p_ref text default null) returns public.salary_withdrawals
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare w public.salary_withdrawals; e public.employees; x jsonb; v jsonb; why text; who uuid; me text := private.my_name(); ref text := nullif(left(btrim(coalesce(p_ref, '')), 60), ''); s public.payslips; paid numeric; closing boolean;
begin
  if not coalesce(public.can_write('employees'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_signed is not true then raise exception 'The employee signs the withdrawal slip first.'; end if;
  select employee_id into who from public.salary_withdrawals where id = p_id;
  select * into e from public.employees where id = who for update;
  select * into w from public.salary_withdrawals where id = p_id for update;
  if w.id is null or w.status <> 'ready' then raise exception 'This withdrawal is % already.', coalesce(upper(w.status), 'GONE'); end if;
  -- the checked EOID once more: still valid, and still the one of the owner of this account
  v := private.eoid_now(w.eoid);
  if not (v ->> 'found')::boolean or (v ->> 'employee_id')::uuid is distinct from w.employee_id then raise exception 'The EOID and the salary account do not match. No withdrawal.'; end if;
  perform private.salary_close_rule(w.employee_id, w.amount);
  closing := private.salary_closing(w.employee_id);
  if v ->> 'state' <> 'VALID' and not closing then raise exception 'The EOID is not valid: %. No withdrawal.', v ->> 'state'; end if;
  why := private.salary_stop(w.employee_id, coalesce(w.released_at, w.created_at), closing);
  if why is not null then
    update public.salary_withdrawals set status = 'hold', parts = '[]', checks = (select jsonb_agg(case when q ->> 'key' = 'stop' then jsonb_build_object('key', 'stop', 'ok', false, 'text', why) else q end order by o) from jsonb_array_elements(w.checks) with ordinality t(q, o)) where id = w.id returning * into w;
    return w;
  end if;
  if w.method <> 'CASH' and ref is null then raise exception 'Enter the reference no of the transfer.'; end if;
  if ref is not null and w.method <> 'CASH' then
    select p.payment_no into why from public.salary_payments p where upper(p.reference_no) = upper(ref) and p.method = w.method limit 1;
    if why is not null then raise exception 'The reference no % is already used in %.', ref, why; end if;
  end if;
  perform set_config('eo.withdraw', w.id::text, true);
  for x in select q from jsonb_array_elements(w.parts) q loop
    select * into s from public.payslips where id = (x ->> 'slip')::uuid for update;
    select coalesce(sum(p.amount), 0) into paid from public.salary_payments p where p.payslip_id = s.id;
    if s.id is null or (x ->> 'amount')::numeric > s.net_pay - paid then raise exception 'The salary was changed after the checks. Cancel this withdrawal and start again.'; end if;
    insert into public.salary_payments (id, payment_no, employee_id, payslip_id, amount, pay_date, method, reference_no, notes, card_no, created_by_name)
    values ((x ->> 'payment')::uuid, x ->> 'no', w.employee_id, s.id, (x ->> 'amount')::numeric, w.pay_date, w.method, ref,
      left(concat_ws(' · ', w.notes, case when w.card_no is null then 'EOID checked, ID card not scanned' end), 300), w.card_no, me);
  end loop;
  perform set_config('eo.withdraw', '', true);
  update public.salary_withdrawals set status = 'paid', reference_no = ref, paid_by_name = me, paid_at = now() where id = w.id returning * into w;
  if e.profile_id is not null then
    perform public.notify_user(e.profile_id, 'Salary withdrawal - ' || (w.parts -> 0 ->> 'no'), private.php(w.amount) || ' withdrawn. ' || private.php(w.balance_before - w.amount) || ' left in your salary account.', 'payslip/' || (w.parts -> 0 ->> 'slip'));
  end if;
  return w;
end $$;

-- 4. cancelled before it is paid: the amount is free again
create or replace function public.salary_withdraw_cancel(p_id uuid, p_note text default null) returns public.salary_withdrawals
language plpgsql volatile security definer set search_path = '' as $$
declare w public.salary_withdrawals;
begin
  if not coalesce(public.can_write('employees'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into w from public.salary_withdrawals where id = p_id for update;
  if w.id is null or w.status not in ('ready', 'hold') then raise exception 'This withdrawal is % already.', coalesce(upper(w.status), 'GONE'); end if;
  update public.salary_withdrawals set status = 'cancelled', cancelled_by_name = private.my_name(), cancelled_at = now(), cancel_note = nullif(left(btrim(coalesce(p_note, '')), 200), '') where id = w.id returning * into w;
  return w;
end $$;

-- 5. the Director holds or opens one salary account
create or replace function public.salary_account_hold(p_employee uuid, p_hold boolean, p_reason text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director holds a salary account.' using errcode = '42501'; end if;
  if not p_hold then delete from public.salary_holds where employee_id = p_employee; return; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason.'; end if;
  insert into public.salary_holds (employee_id, reason, held_by_name) values (p_employee, left(btrim(p_reason), 200), private.my_name())
    on conflict (employee_id) do update set reason = excluded.reason, held_by_name = excluded.held_by_name, held_at = clock_timestamp();
end $$;

-- a payment made another way (an older open page) never takes the money that is set aside, and never passes a hold
create or replace function private.salary_pay_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare why text; net numeric; paid numeric; aside numeric;
begin
  if auth.uid() is null or coalesce(current_setting('eo.withdraw', true), '') <> '' or new.method = 'ID CARD FEE' then return new; end if;
  why := private.salary_stop(new.employee_id);
  if why is not null then raise exception '%.', why; end if;
  aside := private.salary_aside(new.payslip_id);
  if aside > 0 then
    select s.net_pay into net from public.payslips s where s.id = new.payslip_id;
    select coalesce(sum(p.amount), 0) into paid from public.salary_payments p where p.payslip_id = new.payslip_id;
    if new.amount > net - paid - aside then raise exception '% of this salary is set aside for an open withdrawal.', private.php(aside); end if;
  end if;
  return new;
end $$;
drop trigger if exists aa_salary_pay_guard on public.salary_payments;
create trigger aa_salary_pay_guard before insert on public.salary_payments for each row execute function private.salary_pay_guard();
-- a payment the Director deletes: its withdrawal is cancelled, so the records still match
create or replace function private.salary_pay_gone() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.salary_withdrawals w set parts = coalesce((select jsonb_agg(x order by o) from jsonb_array_elements(w.parts) with ordinality t(x, o) where x ->> 'payment' <> old.id::text), '[]')
    where w.employee_id = old.employee_id and w.status = 'paid' and w.parts @> jsonb_build_array(jsonb_build_object('payment', old.id));
  update public.salary_withdrawals w set status = 'cancelled', cancelled_at = now(), cancelled_by_name = private.my_name(), cancel_note = 'The payment ' || old.payment_no || ' was deleted'
    where w.employee_id = old.employee_id and w.status = 'paid' and w.parts = '[]';
  return null;
end $$;
drop trigger if exists zz_salary_pay_gone on public.salary_payments;
create trigger zz_salary_pay_gone after delete on public.salary_payments for each row execute function private.salary_pay_gone();

-- blacklisted: no new salary
create or replace function private.salary_blacklisted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and private.salary_closing(new.employee_id) then raise exception 'Blacklisted. No new salary can be issued.'; end if;
  return new;
end $$;
drop trigger if exists aa_salary_blacklisted on public.payslips;
create trigger aa_salary_blacklisted before insert on public.payslips for each row execute function private.salary_blacklisted();

-- the blacklist of the employees, with the money still in the account: at 0 the person is in the Blacklist area for good
create or replace function public.blacklist_employees() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(q) order by q.at desc nulls last), '[]') from (
    select e.id, e.employee_no as account, upper(public.person_name(e.first_name, e.middle_name, e.last_name)) as name, b.no, coalesce(b.reason, 'TERMINATED') as reason, coalesce(b.status, 'applied') as status,
        case b.status when 'waiting' then b.created_at when 'lifted' then b.lifted_at else b.decided_at end as at, private.salary_balance(e.id) as balance,
        (select count(*) from private.blacklist_links l where l.src = 'employee' and l.src_id = e.id) as tries
      from public.employees e left join lateral (select * from public.block_records x where x.src = 'employee' and x.src_id = e.id and x.status <> 'rejected' order by (x.status in ('waiting', 'applied')) desc, x.created_at desc limit 1) b on true
     where b.id is not null or e.status = 'terminated') q);
end $$;

revoke execute on function public.blacklist_employees() from public, anon;
grant execute on function public.blacklist_employees() to authenticated;
revoke execute on function private.salary_closing(uuid), private.salary_balance(uuid), private.salary_close_rule(uuid, numeric), private.salary_blacklisted(), private.eoid_now(text), private.salary_aside(uuid, uuid), private.salary_free(uuid, uuid), private.salary_stop(uuid, timestamptz, boolean), private.salary_check(uuid, numeric, text, uuid),
  private.salary_parts(uuid, numeric, date, uuid), private.salary_pay_guard(), private.salary_pay_gone() from public, anon, authenticated;
revoke execute on function public.salary_eoid(text), public.salary_withdraw(uuid, numeric, date, text, text, text), public.salary_withdraw_release(uuid, text), public.salary_withdraw_pay(uuid, boolean, text),
  public.salary_withdraw_cancel(uuid, text), public.salary_account_hold(uuid, boolean, text) from public, anon;
grant execute on function public.salary_eoid(text), public.salary_withdraw(uuid, numeric, date, text, text, text), public.salary_withdraw_release(uuid, text), public.salary_withdraw_pay(uuid, boolean, text),
  public.salary_withdraw_cancel(uuid, text), public.salary_account_hold(uuid, boolean, text) to authenticated;
commit;
notify pgrst, 'reload schema';
select case when to_regprocedure('public.salary_withdraw(uuid,numeric,date,text,text,text)') is not null and to_regclass('public.salary_withdrawals') is not null
  then '364 OK - salary withdrawals with checks, hold and set aside' else 'NOT READY - send this message to Claude' end as result;
