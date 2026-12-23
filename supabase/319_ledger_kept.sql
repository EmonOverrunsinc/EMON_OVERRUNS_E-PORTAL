-- 3.99.769: THE LEDGER IS KEPT FOR GOOD
--  * A record that is deleted leaves the lists, but a full copy of it stays here for good, with who deleted it and when.
--    Nobody can change or delete a copy, EMON HASAN included.
--  * Only EMON HASAN downloads records, after the password or passkey, and every download is written down for good.
-- Needs 168 and 321. Safe to run again.
begin;
create schema if not exists private;

create table if not exists private.ledger_kept (
  id bigint generated always as identity primary key,
  kept_at timestamptz not null default now(),
  tbl text not null,
  record_id text,
  data jsonb not null,
  by_id uuid,
  by_name text
);
create index if not exists ledger_kept_at_idx on private.ledger_kept (kept_at desc);
create table if not exists private.ledger_downloads (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by_id uuid not null,
  what text not null,
  kind text not null,
  rows int not null,
  records text[] not null default '{}'
);
alter table private.ledger_kept enable row level security;
alter table private.ledger_downloads enable row level security;
revoke all on table private.ledger_kept, private.ledger_downloads from public, anon, authenticated;

-- 1) nobody changes, deletes or empties the two books (the lock of the logs, SQL 168)
do $$
declare t text;
begin
  foreach t in array array['ledger_kept', 'ledger_downloads'] loop
    execute format('drop trigger if exists keep_log_row on private.%I', t);
    execute format('create trigger keep_log_row before update or delete on private.%I for each row execute function public.keep_log_row()', t);
    execute format('drop trigger if exists keep_log_all on private.%I', t);
    execute format('create trigger keep_log_all before truncate on private.%I for each statement execute function public.keep_log_row()', t);
  end loop;
end $$;

-- 2) a deleted record of the ledger is copied first
create or replace function private.ledger_keep() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o jsonb := to_jsonb(old);
begin
  insert into private.ledger_kept (tbl, record_id, data, by_id, by_name)
  values (tg_table_name, coalesce(o ->> 'id', o ->> 'serial_no'), o, auth.uid(), (select p.full_name from public.profiles p where p.id = auth.uid()));
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['customers', 'customer_invoices', 'payments_received', 'payment_links', 'credit_memos', 'order_letters', 'customer_orders', 'customer_order_boxes',
    'box_stock', 'box_sales', 'box_shares', 'stock_bills', 'stock_bill_entries', 'purchase_orders', 'mfg_entries', 'qc_tests', 'outlets', 'outlet_sales', 'outlet_expenses',
    'store_counts', 'employees', 'payslips', 'salary_payments', 'projects', 'project_payments', 'pay_companies', 'pay_accounts', 'pay_vouchers', 'collection_vouchers',
    'cash_vouchers', 'order_insurance', 'attachments'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists zz_ledger_keep on public.%I', t);
    execute format('create trigger zz_ledger_keep after delete on public.%I for each row execute function private.ledger_keep()', t);
  end loop;
end $$;

-- 3) EMON HASAN only, and only in the 10 minutes after the password or passkey (the key of SQL 321)
create or replace function private.ledger_open() returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN.' using errcode = '42501'; end if;
  return exists (select 1 from private.work_keys k where k.session_id = private.my_session() and k.user_id = auth.uid() and k.until > now());
end $$;
create or replace function public.ledger_download(p_what text, p_kind text, p_rows int, p_records text[] default '{}') returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.ledger_open() then return jsonb_build_object('ok', false, 'locked', true); end if;
  insert into private.ledger_downloads (by_id, what, kind, rows, records)
  values (auth.uid(), left(coalesce(nullif(btrim(p_what), ''), 'Records'), 120), left(coalesce(p_kind, 'file'), 20), greatest(coalesce(p_rows, 0), 0),
          (select coalesce(array_agg(left(x, 80)), '{}') from unnest(p_records[1:5000]) x));
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.ledger_book() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.ledger_open() then return jsonb_build_object('locked', true); end if;
  return jsonb_build_object('locked', false,
    'deleted', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (select k.id, k.kept_at as at, k.tbl, k.data, k.by_name from private.ledger_kept k where k.tbl <> 'attachments' order by k.id desc limit 500) x),
    'downloads', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (select d.id, d.at, d.what, d.kind, d.rows from private.ledger_downloads d order by d.id desc limit 500) x));
end $$;
revoke execute on function private.ledger_keep(), private.ledger_open() from public, anon, authenticated;
revoke execute on function public.ledger_download(text, text, int, text[]), public.ledger_book() from public, anon;
grant execute on function public.ledger_download(text, text, int, text[]), public.ledger_book() to authenticated;
commit;
notify pgrst, 'reload schema';
select '319 OK - deleted records of ' || count(*) || ' kinds are kept for good' as result from pg_trigger where tgname = 'zz_ledger_keep';
