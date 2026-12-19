-- 247: NOTICE REF NO made by the system as EO + date + number of the day: EO20261220001, EO20261220002 ... (one count
-- for all customers, Philippine date). The message preview shows the next number before Confirm. Notices sent before
-- keep their old NOTICE-... number (the customer may have it). Safe to run again.

create or replace function public.notice_issue(p_customer uuid, p_kind text, p_total numeric, p_overdue numeric, p_invoices jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare day text; n int; ref text; rec public.payment_notices;
begin
  if not coalesce(public.is_active() and (public.is_admin() or public.is_staff()), false) then raise exception 'Not allowed.'; end if;
  if p_kind not in ('notice', 'message', 'email') then raise exception 'Unknown notice type.'; end if;
  perform 1 from public.customers c where c.id = p_customer;
  if not found then raise exception 'Customer not found.'; end if;
  perform pg_advisory_xact_lock(hashtext('notice-ref-day'));
  day := to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD');
  select coalesce(max(substr(ref_no, 11)::int), 0) + 1 into n from public.payment_notices where ref_no ~ ('^EO' || day || '[0-9]{3,}$');
  ref := 'EO' || day || lpad(n::text, 3, '0');
  insert into public.payment_notices (ref_no, customer_id, kind, total, overdue, invoices, sent_by, sent_by_name)
  values (ref, p_customer, p_kind, coalesce(p_total, 0), coalesce(p_overdue, 0),
          case when jsonb_typeof(p_invoices) = 'array' then p_invoices else '[]'::jsonb end,
          auth.uid(), (select full_name from public.profiles where id = auth.uid()))
  returning * into rec;
  return to_jsonb(rec);
end $$;

-- the next ref no (shown in the preview; Confirm gives it)
create or replace function public.notice_next() returns text
language plpgsql stable security definer set search_path = '' as $$
declare day text := to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD'); n int;
begin
  if not coalesce(public.is_active() and (public.is_admin() or public.is_staff()), false) then raise exception 'Not allowed.'; end if;
  select coalesce(max(substr(ref_no, 11)::int), 0) + 1 into n from public.payment_notices where ref_no ~ ('^EO' || day || '[0-9]{3,}$');
  return 'EO' || day || lpad(n::text, 3, '0');
end $$;

revoke execute on function public.notice_issue(uuid, text, numeric, numeric, jsonb) from public, anon;
grant execute on function public.notice_issue(uuid, text, numeric, numeric, jsonb) to authenticated;
revoke execute on function public.notice_next() from public, anon;
grant execute on function public.notice_next() to authenticated;

notify pgrst, 'reload schema';

select '247 OK - notice ref no is now EO' || to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD') || '001 style' as result;
