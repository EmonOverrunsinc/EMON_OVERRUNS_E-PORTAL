-- 337 (3.99.806): ID CARD TYPES, VALIDITY AND FEES. Asked by EMON HASAN on 2026-12-25; this ends "the ID card is free" (220)
-- for every card made from now on.
-- * Generate New ID asks two things: the CARD TYPE (NFC, PVC, LAMINATED) and VALID FOR (3 months, 6 months, 1 year, 2 years).
-- * 3 months = the TEMPORARY EMPLOYEE ID design; 6 months and more = the EMPLOYEE IDENTIFICATION CARD design. Automatic, locked.
-- * The bill is made by itself: an UNPAID collection voucher with every fee on its own line. Paid = the COLLECTION RECEIPT (A5).
-- * Each new card is billed, also after a lost or cancelled card. Cards made before this stay as they are (no type, no bill).
-- * A card undone or cancelled before it is printed: its unpaid bill is cancelled too.
-- TO CHANGE A PRICE: change the number in private.card_prices() below and run this file again. Old bills keep their amounts.
-- Run it BEFORE the new portal version. Needs 209, 229, 237 and 249. Safe to run again.

alter table public.employee_cards add column if not exists card_type text;
alter table public.employee_cards add column if not exists valid_months int;
alter table public.collection_vouchers add column if not exists items jsonb;
do $$ begin
  alter table public.employee_cards drop constraint if exists employee_cards_type_check;
  alter table public.employee_cards add constraint employee_cards_type_check
    check ((card_type is null) = (valid_months is null) and (card_type is null or (card_type in ('nfc', 'pvc', 'laminated') and valid_months in (3, 6, 12, 24))));
end $$;

-- THE PRICES (PHP)
create or replace function private.card_prices() returns jsonb
language sql immutable set search_path = '' as $$
  select '{"type":  {"nfc": 200, "pvc": 150, "laminated": 50},
           "valid": {"3": 20, "6": 30, "12": 50, "24": 50},
           "id_fee": 30,
           "system_fee": 10}'::jsonb;
$$;
revoke execute on function private.card_prices() from public;

create or replace function public.card_prices() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin() then private.card_prices() end;
$$;
revoke execute on function public.card_prices() from public, anon;
grant execute on function public.card_prices() to authenticated;

-- the lines of one card's bill
create or replace function private.card_fee_items(p_type text, p_months int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_array(
    jsonb_build_object('label', upper(p_type) || ' CARD', 'amount', (p -> 'type' ->> p_type)::numeric),
    jsonb_build_object('label', 'VALIDITY ' || case p_months when 12 then '1 YEAR' when 24 then '2 YEARS' else p_months || ' MONTHS' end, 'amount', (p -> 'valid' ->> p_months::text)::numeric),
    jsonb_build_object('label', 'ID FEE', 'amount', (p ->> 'id_fee')::numeric),
    jsonb_build_object('label', 'SYSTEM DEVELOPMENT FEE', 'amount', (p ->> 'system_fee')::numeric))
  from private.card_prices() p;
$$;
revoke execute on function private.card_fee_items(text, int) from public;

-- without p_type (the portal before 3.99.806) it works as in 237: automatic valid date, no bill
drop function if exists public.issue_employee_card(uuid, int);
create or replace function public.issue_employee_card(p_employee uuid, p_months int default null, p_type text default null) returns public.employee_cards
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare e public.employees; sig text; c public.employee_cards; me text; prev public.employee_cards; q public.card_reissue_requests;
        till date; note text; lines jsonb; cv uuid; ym text := to_char(current_date, 'YYYYMM');
begin
  if not public.is_admin() then raise exception 'Only the Director can generate an ID card.'; end if;
  if p_type is not null and (p_type not in ('nfc', 'pvc', 'laminated') or p_months is null or p_months not in (3, 6, 12, 24)) then
    raise exception 'Choose the card type and how long the card is valid.'; end if;
  select * into e from public.employees where id = p_employee;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.status = 'terminated' then raise exception 'A terminated employee cannot get an ID card.'; end if;
  if coalesce(e.approval_status, 'approved') <> 'approved' then raise exception 'Approve the employee first.'; end if;
  if nullif(trim(coalesce(e.photo_path, '')), '') is null then raise exception 'Add the employee''s photo first.'; end if;
  select p.signature_status into sig from public.profiles p where p.id = e.profile_id;
  if sig is distinct from 'approved' and nullif(trim(coalesce(e.signature_path, '')), '') is null then raise exception 'The employee needs an approved signature first.'; end if;
  if nullif(trim(coalesce(e.first_name, '')), '') is null or nullif(trim(coalesce(e.last_name, '')), '') is null
     or nullif(trim(coalesce(e.position, '')), '') is null then raise exception 'Complete the employee''s name and position first.'; end if;
  -- one card at a time: a card in use is cancelled first
  select * into c from public.employee_cards where employee_id = p_employee and status = 'active' and coalesce(valid_until, current_date) >= current_date
   order by issued_at desc limit 1;
  if c.id is not null then raise exception 'Card % is still in use. Cancel it first, then generate the new card.', c.card_no; end if;
  select * into prev from public.employee_cards where employee_id = p_employee and coalesce(ended_note, '') <> 'MADE BY MISTAKE · UNDONE'
   order by issued_at desc limit 1;
  select * into q from public.card_reissue_requests where employee_id = p_employee and status = 'approved' and new_card_id is null
   order by decided_at desc limit 1;
  if p_type is not null then
    till := (current_date + make_interval(months => p_months))::date;
    note := case when prev.id is null then 'FIRST CARD' when q.kind = 'renewal' then 'RENEWAL' else 'REISSUE' end || ' · '
      || case p_months when 12 then '1 YEAR' when 24 then '2 YEARS' else p_months || ' MONTHS' end || ' VALID';
  elsif prev.id is null then
    till := (current_date + interval '3 months')::date; note := 'FIRST CARD · 3 MONTHS VALID';
  elsif prev.valid_until >= current_date and coalesce(q.kind, '') <> 'renewal' then
    till := prev.valid_until; note := 'REISSUE · SAME VALID UNTIL AS ' || prev.card_no;
  else
    till := (current_date + interval '1 year')::date; note := case when q.kind = 'renewal' then 'RENEWAL' else 'REISSUE' end || ' · 1 YEAR VALID';
  end if;
  c := private.issue_card(p_employee, auth.uid());
  select full_name into me from public.profiles where id = auth.uid();
  if p_type is not null then -- the bill
    lines := private.card_fee_items(p_type, p_months);
    insert into public.collection_vouchers (cv_no, cv_date, issued_on, pay_by, received_from, amount, method, note, items, status, employee_id, payer_no, created_by, created_by_name)
    values ('CV-' || ym || '-' || lpad(public.next_counter('CV' || ym)::text, 3, '0'), current_date, current_date, current_date + 30,
            left(upper(public.person_name(e.first_name, e.middle_name, e.last_name)), 120), (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(lines) x), 'cash',
            left('EMPLOYEE ID CARD FEE · ' || c.card_no || ' · ' || coalesce(e.employee_no, ''), 300), lines, 'unpaid', e.id, e.employee_no, auth.uid(), left(coalesce(me, ''), 120))
    returning id into cv;
  end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.employee_cards set stage = 'generated', valid_until = till, card_type = p_type, valid_months = case when p_type is not null then p_months end,
         fee_method = case when cv is not null then 'cash' end, fee_cv_id = cv,
         steps = jsonb_build_array(jsonb_build_object('step', 'generated', 'at', now(), 'by', me, 'note', note))
   where id = c.id returning * into c;
  perform set_config('eo.allow_change', '', true);
  return c;
end $$;
revoke execute on function public.issue_employee_card(uuid, int, text) from public, anon;
grant execute on function public.issue_employee_card(uuid, int, text) to authenticated;

-- a card undone, or cancelled before it is printed: its unpaid bill ends too (it shows CANCELLED · EXPIRED)
create or replace function private.card_bill_end() returns trigger
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
begin
  update public.collection_vouchers set pay_by = current_date - 1 where id = new.fee_cv_id and status = 'unpaid';
  return null;
end $$;
revoke execute on function private.card_bill_end() from public;
drop trigger if exists employee_cards_bill_end on public.employee_cards;
create trigger employee_cards_bill_end after update of status on public.employee_cards for each row
  when (old.status = 'active' and new.status <> 'active' and new.stage = 'generated' and new.fee_cv_id is not null)
  execute function private.card_bill_end();

-- a bill not paid within its 30 days: the Director opens the same bill for 30 more days
create or replace function public.card_bill_extend(p_card uuid) returns date
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare d date;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  update public.collection_vouchers v set pay_by = current_date + 30 from public.employee_cards c
   where c.id = p_card and c.status = 'active' and v.id = c.fee_cv_id and v.status = 'unpaid' and v.pay_by < current_date returning v.pay_by into d;
  if d is null then raise exception 'This bill is paid or still open.'; end if;
  return d;
end $$;
revoke execute on function public.card_bill_extend(uuid) from public, anon;
grant execute on function public.card_bill_extend(uuid) to authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.issue_employee_card(uuid,integer,text)') is not null
    and to_regprocedure('public.issue_employee_card(uuid,integer)') is null
    and (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(private.card_fee_items('nfc', 12)) x) > 0
  then 'UPDATE 337 READY - ID card types and fees. NFC card for 1 year: PHP ' || (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(private.card_fee_items('nfc', 12)) x)
  else 'NOT READY - send this message to Claude' end as result;
