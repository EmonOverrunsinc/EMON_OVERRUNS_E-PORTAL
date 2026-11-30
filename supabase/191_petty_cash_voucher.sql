-- 3.99.461: PETTY CASH VOUCHER: money paid out of the office cash on its own (no collection voucher with it). Same
-- numbering as the office Cash Vouchers (CSH-2026-0001), kept forever, cancelled only by the Director (SQL 188).
-- Needs 175 and 188. Safe to run again.

alter table public.cash_vouchers alter column collection_id drop not null;

create or replace function public.create_petty_cash(p_data jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare me text; d date; amt numeric; who text; m text; cs uuid; csno text; y text;
begin
  if not (public.is_admin() or (public.is_staff() and public.can_write('eooffice'))) then raise exception 'Not allowed.'; end if;
  d := coalesce(nullif(p_data->>'date', '')::date, current_date);
  if d > current_date then raise exception 'The date cannot be in the future.'; end if;
  amt := round(coalesce(nullif(p_data->>'amount', '')::numeric, 0), 2);
  who := left(upper(trim(coalesce(p_data->>'paid_to', ''))), 120);
  m := coalesce(nullif(p_data->>'method', ''), 'cash');
  if amt <= 0 then raise exception 'Type the amount.'; end if;
  if who = '' then raise exception 'Type who the money is paid to.'; end if;
  if coalesce(trim(p_data->>'purpose'), '') = '' then raise exception 'Type the purpose.'; end if;
  if m not in ('cash', 'bank', 'gcash', 'check', 'other') then raise exception 'Choose the method.'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  y := to_char(d, 'YYYY');
  csno := 'CSH-' || y || '-' || lpad(public.next_counter('DC-CSH-' || y)::text, 4, '0');
  insert into public.cash_vouchers (csh_no, csh_date, paid_to, amount, method, reference_no, purpose, collection_id, created_by_name)
  values (csno, d, who, amt, m, nullif(trim(coalesce(p_data->>'reference_no', '')), ''), left('PETTY CASH · ' || upper(trim(p_data->>'purpose')), 300), null, left(coalesce(me, ''), 120))
  returning id into cs;
  insert into public.document_codes (kind, record_id, old_no, code, doc_date) values ('CSH', cs, null, csno, d) on conflict do nothing;
  return jsonb_build_object('cash_id', cs, 'csh_no', csno);
end $$;
revoke execute on function public.create_petty_cash(jsonb) from public, anon;
grant execute on function public.create_petty_cash(jsonb) to authenticated;

notify pgrst, 'reload schema';

select '191 OK - petty cash vouchers' as result;
