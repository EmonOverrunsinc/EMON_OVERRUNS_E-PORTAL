-- 3.99.577: NO FEE FOR THE ID CARD. The EOID card (new, renewal, reissue) is free.
-- * No PHP 150 is taken any more: Send to Printing, Release and Activate never ask for a fee.
-- * A fee still waiting for the next payslip is dropped (nothing is taken from the next salary).
-- * Old records stay as they are: fees already taken from a salary and fee vouchers already made are kept.
-- Safe to run again.

-- no fee is charged
create or replace function private.card_fee(p_card uuid, p_fee text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  return; -- 3.99.577: the ID card is free
end $$;
revoke execute on function private.card_fee(uuid, text) from public;

-- the release never waits for a fee
create or replace function private.card_fee_paid(p_card uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select true; -- 3.99.577: the ID card is free
$$;
revoke execute on function private.card_fee_paid(uuid) from public;

-- nothing is added to a payslip for an ID card
create or replace function public.card_fees_to_deduct(p_employee uuid) returns table (card_id uuid, card_no text, amount numeric)
language sql stable security definer set search_path = '' as $$
  select null::uuid, null::text, null::numeric where false; -- 3.99.577: the ID card is free
$$;
revoke execute on function public.card_fees_to_deduct(uuid) from public, anon;
grant execute on function public.card_fees_to_deduct(uuid) to authenticated;

-- a fee that was still waiting for the next payslip is dropped
update public.employee_cards set fee_method = null where fee_method = 'salary' and fee_deducted_at is null;

notify pgrst, 'reload schema';

select case when pg_get_functiondef('private.card_fee_paid(uuid)'::regprocedure) like '%select true%'
  and not exists (select 1 from public.employee_cards where fee_method = 'salary' and fee_deducted_at is null)
  then '220 OK - the ID card is free (no fee)'
  else 'NOT READY - send this message to Claude' end as result;
