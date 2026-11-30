-- 3.99.452: THE ID CARD FEE IS SETTLED BY ITSELF (no "cash or salary deduction" question)
-- When the card is sent to printing (or an old card is activated), the portal checks the employee's issued payslips:
-- * a payslip still has PHP 150 or more unpaid: PHP 150 is taken from it as the ID card fee (a salary payment marked
--   ID CARD FEE, so the payslip balance goes down) and the card fee is PAID;
-- * no unpaid payslip: the fee waits and is taken from the next payslip (as before: Card Fee in its deductions).
-- Needs 171. Safe to run again.

create or replace function private.card_fee(p_card uuid, p_fee text) returns void
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare c public.employee_cards; e public.employees; me text; cv uuid; ym text := to_char(current_date, 'YYYYMM'); ps record; d date := current_date; pno text;
begin
  select * into c from public.employee_cards where id = p_card;
  if c.fee_method is not null then return; end if; -- the fee is already settled
  select * into e from public.employees where id = c.employee_id;
  select full_name into me from public.profiles where id = auth.uid();
  if p_fee = 'cash' then -- kept for an old call that still names cash
    insert into public.collection_vouchers (cv_no, cv_date, issued_on, received_from, amount, method, note, status, paid_at, paid_by_name, received_by,
                                            employee_id, created_by, created_by_name)
    values ('CV-' || ym || '-' || lpad(public.next_counter('CV' || ym)::text, 3, '0'), current_date, current_date,
            left(upper(trim(e.first_name || ' ' || e.last_name)), 120), 150, 'cash',
            left('EMPLOYEE ID CARD FEE · ' || c.card_no || ' · ' || coalesce(e.employee_no, ''), 300), 'paid', now(),
            left(upper(trim(e.first_name || ' ' || e.last_name)), 120), left(coalesce(me, ''), 120), e.id, auth.uid(), left(coalesce(me, ''), 120))
    returning id into cv;
    update public.employee_cards set fee_method = 'cash', fee_cv_id = cv where id = c.id;
    return;
  end if;
  -- the oldest issued payslip that still owes the employee PHP 150 or more
  select b.id, b.payslip_no into ps from public.payslip_balances b
   where b.employee_id = e.id and b.issued_at is not null and b.balance >= 150 order by b.issued_at limit 1;
  if ps.id is not null then
    pno := 'SP-' || to_char(d, 'YYYYMM') || '-' || lpad(public.next_counter('SP' || to_char(d, 'YYYYMM'))::text, 3, '0');
    insert into public.salary_payments (payment_no, employee_id, payslip_id, amount, pay_date, method, reference_no, notes, card_no, created_by, created_by_name)
    values (pno, e.id, ps.id, 150, d, 'ID CARD FEE', left(c.card_no, 60), left('ID CARD FEE ' || c.card_no || ' · taken from payslip ' || coalesce(ps.payslip_no, ''), 300),
            c.card_no, auth.uid(), left(coalesce(me, ''), 120));
    update public.employee_cards set fee_method = 'salary', fee_deducted_at = now(), fee_payslip_id = ps.id where id = c.id;
  else
    update public.employee_cards set fee_method = 'salary' where id = c.id; -- taken from the next payslip
  end if;
end $$;
revoke execute on function private.card_fee(uuid, text) from public;

-- the steps call it with 'auto' (the old default 'cash' is no longer used by the portal)
create or replace function public.card_send_printing(p_card uuid, p_fee text default 'auto') returns public.employee_cards
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards;
begin
  c := private.card_step(p_card, array['generated'], 'waiting_print');
  perform private.card_fee(c.id, coalesce(p_fee, 'auto'));
  update public.employee_cards set printing_at = now() where id = c.id returning * into c;
  return c;
end $$;
revoke execute on function public.card_send_printing(uuid, text) from public, anon;
grant execute on function public.card_send_printing(uuid, text) to authenticated;

notify pgrst, 'reload schema';

select '186 OK - ID card fee settled by itself (unpaid payslip first)' as result;
