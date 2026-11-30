-- 3.99.456: CANCEL AN OFFICE VOUCHER PAIR (Director only). The Cash Voucher and its linked Collection Voucher are kept and
-- marked CANCELLED with the date, who cancelled and why (they are never deleted). Needs 175. Safe to run again.

alter table public.collection_vouchers add column if not exists cancelled_at timestamptz;
alter table public.collection_vouchers add column if not exists cancelled_by_name text;
alter table public.collection_vouchers add column if not exists cancel_note text;
do $$ begin
  alter table public.collection_vouchers drop constraint if exists collection_vouchers_status_check;
  alter table public.collection_vouchers drop constraint if exists collection_vouchers_status_chk;
  alter table public.collection_vouchers add constraint collection_vouchers_status_check check (status in ('paid', 'unpaid', 'cancelled'));
end $$;

create or replace function public.cancel_office_pair(p_cash uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.cash_vouchers; me text;
begin
  if not public.is_admin() then raise exception 'Only the Director can cancel a voucher.'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Write why the voucher is cancelled.'; end if;
  select * into c from public.cash_vouchers where id = p_cash for update;
  if c.id is null then raise exception 'Voucher not found.'; end if;
  if c.status = 'cancelled' then raise exception 'This voucher is cancelled already.'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  perform set_config('eo.allow_change', 'on', true);
  update public.cash_vouchers set status = 'cancelled', cancelled_at = now(), cancelled_by_name = left(coalesce(me, ''), 120), cancel_note = left(trim(p_note), 300) where id = c.id;
  if c.collection_id is not null then
    update public.collection_vouchers set status = 'cancelled', cancelled_at = now(), cancelled_by_name = left(coalesce(me, ''), 120), cancel_note = left(trim(p_note), 300) where id = c.collection_id;
  end if;
  perform set_config('eo.allow_change', '', true);
  return jsonb_build_object('ok', true, 'csh_no', c.csh_no);
end $$;
revoke execute on function public.cancel_office_pair(uuid, text) from public, anon;
grant execute on function public.cancel_office_pair(uuid, text) to authenticated;

notify pgrst, 'reload schema';

select '188 OK - office voucher pairs can be cancelled (kept, marked CANCELLED)' as result;
