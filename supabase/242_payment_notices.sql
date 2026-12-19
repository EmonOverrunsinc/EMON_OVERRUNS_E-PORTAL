-- 3.99.687: PAYMENT NOTICE RECORD. Every Payment Notice printed and every reminder message copied (customer page ›
-- follow-up card) gets its own NOTICE ref no (NOTICE-<account no>-<date>-<no>) and is kept: when, who sent it, which
-- customer, the amounts and the invoices. Searching the ref no in the search bar shows that record. Safe to run again.

create table if not exists public.payment_notices (
  id uuid primary key default gen_random_uuid(),
  ref_no text not null unique,
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind text not null default 'notice' check (kind in ('notice', 'message', 'email')),
  total numeric(14, 2) not null default 0,
  overdue numeric(14, 2) not null default 0,
  invoices jsonb not null default '[]'::jsonb,
  sent_by uuid default auth.uid(),
  sent_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists payment_notices_customer_idx on public.payment_notices (customer_id, created_at desc);
alter table public.payment_notices enable row level security; -- no policy: read and written only by the functions below
revoke all on public.payment_notices from anon, authenticated;

-- a new notice: its ref no, kept with who sent it and when
create or replace function public.notice_issue(p_customer uuid, p_kind text, p_total numeric, p_overdue numeric, p_invoices jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare acct text; day text; n int; ref text; rec public.payment_notices;
begin
  if not coalesce(public.is_active() and (public.is_admin() or public.is_staff()), false) then raise exception 'Not allowed.'; end if;
  if p_kind not in ('notice', 'message', 'email') then raise exception 'Unknown notice type.'; end if;
  select regexp_replace(coalesce(nullif(c.account_no, ''), c.application_no, ''), '\W', '', 'g') into acct from public.customers c where c.id = p_customer;
  if not found then raise exception 'Customer not found.'; end if;
  perform pg_advisory_xact_lock(hashtext('notice:' || p_customer::text));
  day := to_char(now() at time zone 'Asia/Manila', 'YYYYMMDD');
  select count(*) + 1 into n from public.payment_notices where ref_no like 'NOTICE-' || acct || '-' || day || '-%';
  ref := 'NOTICE-' || acct || '-' || day || '-' || lpad(n::text, 2, '0');
  insert into public.payment_notices (ref_no, customer_id, kind, total, overdue, invoices, sent_by, sent_by_name)
  values (ref, p_customer, p_kind, coalesce(p_total, 0), coalesce(p_overdue, 0),
          case when jsonb_typeof(p_invoices) = 'array' then p_invoices else '[]'::jsonb end,
          auth.uid(), (select full_name from public.profiles where id = auth.uid()))
  returning * into rec;
  return to_jsonb(rec);
end $$;

-- find notices by their ref no (all of it or a part), or the notices of one customer (newest first)
create or replace function public.notice_find(p_ref text default null, p_customer uuid default null)
returns setof jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(n) || jsonb_build_object('customer_name', trim(concat_ws(' ', c.first_name, c.last_name)), 'account_no', c.account_no)
    from public.payment_notices n join public.customers c on c.id = n.customer_id
   where public.is_active() and (public.is_admin() or public.is_staff())
     and ((p_ref is not null and length(trim(p_ref)) >= 4 and n.ref_no ilike '%' || trim(p_ref) || '%') or (p_customer is not null and n.customer_id = p_customer))
   order by n.created_at desc
   limit 50;
$$;

revoke execute on function public.notice_issue(uuid, text, numeric, numeric, jsonb) from public, anon;
grant execute on function public.notice_issue(uuid, text, numeric, numeric, jsonb) to authenticated;
revoke execute on function public.notice_find(text, uuid) from public, anon;
grant execute on function public.notice_find(text, uuid) to authenticated;

notify pgrst, 'reload schema';

select '242 OK - payment notice record' as result;
