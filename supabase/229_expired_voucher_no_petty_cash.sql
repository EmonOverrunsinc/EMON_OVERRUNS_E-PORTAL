-- 229: (1) An unpaid collection voucher past its pay-by date is CANCELLED (expired) and can never be paid.
--      (2) Petty Cash is removed: no new petty cash voucher can be made.

create or replace function public.cv_expired_no_pay() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'unpaid' and new.status = 'paid' and old.pay_by is not null
     and old.pay_by < (now() at time zone 'Asia/Manila')::date then
    raise exception 'Voucher % expired on % and was cancelled. It cannot be paid. Make a new voucher.',
      old.cv_no, to_char(old.pay_by, 'FMMonth DD YYYY');
  end if;
  return new;
end $$;

drop trigger if exists collection_vouchers_expired_no_pay on public.collection_vouchers;
create trigger collection_vouchers_expired_no_pay before update on public.collection_vouchers
  for each row execute function public.cv_expired_no_pay();

do $$ begin
  if to_regprocedure('public.create_petty_cash(jsonb)') is not null then
    revoke execute on function public.create_petty_cash(jsonb) from public, anon, authenticated;
  end if;
end $$;

notify pgrst, 'reload schema';

select 'UPDATE 229 READY - expired vouchers cannot be paid; Petty Cash is off' as result;
