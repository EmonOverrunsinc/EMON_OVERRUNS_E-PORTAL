-- 3.99.464: THE PHP 150 ID CARD FEE IS PAID BEFORE THE CARD IS RELEASED
-- * Salary: PHP 150 is taken at once from an issued payslip that still owes the employee PHP 150 or more (the fee is PAID).
-- * Cash or GCash: an UNPAID Collection Voucher of PHP 150 is made; the employee pays it at the office (or by GCash /
--   InstaPay QR) and the voucher is received as usual (PAID).
-- * The signed release record can be saved (COLLECTED) only after the fee is paid.
-- Needs 170, 171, 186. Safe to run again.

do $$ begin
  alter table public.employee_cards drop constraint if exists employee_cards_fee_method_check;
  alter table public.employee_cards add constraint employee_cards_fee_method_check check (fee_method is null or fee_method in ('cash', 'salary', 'gcash'));
end $$;

-- is the fee paid?
create or replace function private.card_fee_paid(p_card uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select c.fee_deducted_at is not null
      or exists (select 1 from public.collection_vouchers v where v.id = c.fee_cv_id and v.status = 'paid')
    from public.employee_cards c where c.id = p_card;
$$;
revoke execute on function private.card_fee_paid(uuid) from public;

-- the card's fee for the screen: paid or not, how, the voucher
create or replace function public.card_fee_state(p_card uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('paid', private.card_fee_paid(c.id), 'method', c.fee_method, 'deducted_at', c.fee_deducted_at,
           'cv_id', c.fee_cv_id, 'cv_no', v.cv_no, 'cv_status', v.status,
           'salary_ok', exists (select 1 from public.payslip_balances b where b.employee_id = c.employee_id and b.issued_at is not null and b.balance >= 150))
    from public.employee_cards c left join public.collection_vouchers v on v.id = c.fee_cv_id
   where c.id = p_card and public.is_admin();
$$;
revoke execute on function public.card_fee_state(uuid) from public, anon;
grant execute on function public.card_fee_state(uuid) to authenticated;

-- settle the fee: salary (taken now), cash or gcash (an UNPAID voucher to pay at the office)
create or replace function public.card_fee_settle(p_card uuid, p_how text) returns jsonb
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare c public.employee_cards; e public.employees; me text; ps record; pno text; cv uuid; ym text := to_char(current_date, 'YYYYMM');
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into c from public.employee_cards where id = p_card for update;
  if c.id is null then raise exception 'ID card not found.'; end if;
  if private.card_fee_paid(c.id) then return public.card_fee_state(c.id); end if;
  select * into e from public.employees where id = c.employee_id;
  select full_name into me from public.profiles where id = auth.uid();
  perform set_config('eo.allow_change', 'on', true);
  if p_how = 'salary' then
    select b.id, b.payslip_no into ps from public.payslip_balances b
     where b.employee_id = e.id and b.issued_at is not null and b.balance >= 150 order by b.issued_at limit 1;
    if ps.id is null then raise exception 'No salary of PHP 150 is due now. Choose Cash or GCash.'; end if;
    pno := 'SP-' || to_char(current_date, 'YYYYMM') || '-' || lpad(public.next_counter('SP' || to_char(current_date, 'YYYYMM'))::text, 3, '0');
    insert into public.salary_payments (payment_no, employee_id, payslip_id, amount, pay_date, method, reference_no, notes, card_no, created_by, created_by_name)
    values (pno, e.id, ps.id, 150, current_date, 'ID CARD FEE', left(c.card_no, 60), left('ID CARD FEE ' || c.card_no || ' · taken from payslip ' || coalesce(ps.payslip_no, ''), 300),
            c.card_no, auth.uid(), left(coalesce(me, ''), 120));
    update public.employee_cards set fee_method = 'salary', fee_deducted_at = now(), fee_payslip_id = ps.id where id = c.id;
  elsif p_how in ('cash', 'gcash') then
    -- an unpaid voucher already made for this card: keep it (change only the method)
    if c.fee_cv_id is not null and exists (select 1 from public.collection_vouchers v where v.id = c.fee_cv_id and v.status = 'unpaid') then
      update public.collection_vouchers set method = p_how where id = c.fee_cv_id;
    else
      insert into public.collection_vouchers (cv_no, cv_date, issued_on, pay_by, received_from, amount, method, note, status, employee_id, created_by, created_by_name)
      values ('CV-' || ym || '-' || lpad(public.next_counter('CV' || ym)::text, 3, '0'), current_date, current_date, current_date + 7,
              left(upper(trim(e.first_name || ' ' || e.last_name)), 120), 150, p_how,
              left('EMPLOYEE ID CARD FEE · ' || c.card_no || ' · ' || coalesce(e.employee_no, ''), 300), 'unpaid', e.id, auth.uid(), left(coalesce(me, ''), 120))
      returning id into cv;
      update public.employee_cards set fee_cv_id = cv where id = c.id;
    end if;
    update public.employee_cards set fee_method = p_how where id = c.id;
  else
    raise exception 'Choose Salary, Cash or GCash.';
  end if;
  perform set_config('eo.allow_change', '', true);
  return public.card_fee_state(c.id);
end $$;
revoke execute on function public.card_fee_settle(uuid, text) from public, anon;
grant execute on function public.card_fee_settle(uuid, text) to authenticated;

-- sending to printing no longer settles the fee (it is settled before the release)
create or replace function public.card_send_printing(p_card uuid, p_fee text default 'auto') returns public.employee_cards
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards;
begin
  c := private.card_step(p_card, array['generated'], 'waiting_print');
  update public.employee_cards set printing_at = now() where id = c.id returning * into c;
  return c;
end $$;

-- COLLECTED (the signed release record) only after the fee is paid
create or replace function public.card_collected(p_card uuid, p_attachment uuid) returns public.employee_cards
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards;
begin
  select * into c from public.employee_cards where id = p_card;
  if not coalesce(private.card_fee_paid(p_card), false) then raise exception 'The PHP 150 card fee is not paid yet.'; end if;
  if not exists (select 1 from public.attachments a where a.id = p_attachment and a.owner_type = 'employee' and a.owner_id = c.employee_id and a.kind = 'id_collection') then
    raise exception 'Upload or scan the signed release record first.';
  end if;
  c := private.card_step(p_card, array['received'], 'collected');
  update public.employee_cards set collected_at = now(), collection_att_id = p_attachment where id = c.id returning * into c;
  return c;
end $$;

notify pgrst, 'reload schema';

select '192 OK - ID card fee paid before the release' as result;
