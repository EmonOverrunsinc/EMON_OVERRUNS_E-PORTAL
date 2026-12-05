-- 3.99.519: THE UNPAID ID CARD FEE VOUCHER CAN BE RECEIVED (PAID)
-- Since 192 the PHP 150 ID card fee paid by cash or GCash is an UNPAID Collection Voucher. The old lock of 170 stopped every
-- change of its status, so Receive Payment said "The ID card fee voucher ... is locked".
-- Now: while UNPAID, the voucher can be received once (PAID) and the way to pay (cash / GCash) can change; the amount and the
-- payer never change. Once PAID it is locked for good. It can never be deleted.
-- Needs 170 and 192. Safe to run again.

create or replace function public.card_fee_lock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.employee_cards c where c.fee_cv_id = old.id) then
    if tg_op = 'DELETE' then raise exception 'The ID card fee voucher % cannot be deleted.', old.cv_no; end if;
    if old.status = 'unpaid' then
      -- the fee is being paid (or cash / GCash changes): the amount and the payer stay as they are
      if new.amount is distinct from old.amount then
        raise exception 'The ID card fee is PHP %. Write % as the amount received.', to_char(old.amount, 'FM999,990.00'), trim_scale(old.amount);
      end if;
      if new.received_from is distinct from old.received_from or new.status not in ('unpaid', 'paid') then
        raise exception 'The ID card fee voucher % is locked.', old.cv_no;
      end if;
    elsif new.cv_date is distinct from old.cv_date or new.amount is distinct from old.amount or new.status is distinct from old.status
       or new.received_from is distinct from old.received_from or new.method is distinct from old.method then
      raise exception 'The ID card fee voucher % is paid: it is locked.', old.cv_no;
    end if;
  end if;
  return coalesce(new, old);
end $$;
revoke execute on function public.card_fee_lock() from public, anon, authenticated;
drop trigger if exists card_fee_lock on public.collection_vouchers;
create trigger card_fee_lock before update or delete on public.collection_vouchers for each row execute function public.card_fee_lock();

notify pgrst, 'reload schema';

select case when position('old.status = ''unpaid''' in pg_get_functiondef('public.card_fee_lock()'::regprocedure)) > 0
  then '209 OK - the unpaid ID card fee voucher can be received (PAID); once paid it is locked'
  else 'NOT READY - send this message to Claude' end as result;
