-- 3.99.620: THE SHOP'S STOCK BOOK
-- The Director gives stock to a shop with a STOCK BILL: lines of category (MENS T-SHIRT, LADIES T-SHIRT …), pcs, price and
-- amount, with the total pcs and the total amount. The daily sales report gets PCS SOLD: those pcs are taken off the
-- shop's stock. The shop's cash out (and GCash) is taken off the billed amount. So the Director sees how many pcs must
-- be in the shop (to count and match) and how much is still to come. Only the Director sees and writes the stock bills;
-- they are not shown anywhere outside the shop and the Manila Office. A bill is never deleted: it is cancelled.
-- Needs 109. Safe to run again.

alter table public.outlet_sales add column if not exists pcs_sold integer;
alter table public.outlet_sales drop constraint if exists outlet_sales_pcs_sold_check;
alter table public.outlet_sales add constraint outlet_sales_pcs_sold_check check (pcs_sold is null or pcs_sold between 0 and 1000000);

create table if not exists public.shop_stock_categories (
  name text primary key check (char_length(name) between 1 and 60 and name = upper(name)),
  created_at timestamptz not null default now()
);
insert into public.shop_stock_categories (name) values
  ('MENS T-SHIRT'), ('LADIES T-SHIRT'), ('MENS POLO SHIRT'), ('LADIES BLOUSE'), ('MENS PANTS'), ('LADIES PANTS'),
  ('MENS SHORTS'), ('LADIES SHORTS'), ('KIDS WEAR'), ('DRESS'), ('JACKET'), ('OTHERS')
on conflict do nothing;

create table if not exists public.shop_stock_bills (
  id uuid primary key default gen_random_uuid(),
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  bill_no text unique,
  bill_date date not null default ((now() at time zone 'Asia/Manila')::date),
  lines jsonb not null default '[]'::jsonb check (jsonb_typeof(lines) = 'array'),
  total_qty integer not null default 0,
  total_amount numeric(14,2) not null default 0,
  note text check (char_length(note) <= 500),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz
);
create index if not exists shop_stock_bills_by_outlet on public.shop_stock_bills (outlet_id, bill_date);

-- the lines are checked and the totals made by the server; the bill no (SSB-2026-0001) is given once and never changed
create or replace function public.shop_stock_bill_fill() returns trigger
language plpgsql set search_path = '' as $$
declare
  l jsonb; q integer; p numeric; clean jsonb := '[]'::jsonb; n integer;
begin
  if jsonb_array_length(new.lines) = 0 then raise exception 'Add at least one line (category, pcs and price).'; end if;
  if jsonb_array_length(new.lines) > 100 then raise exception 'A stock bill has at most 100 lines.'; end if;
  for l in select value from jsonb_array_elements(new.lines) loop
    if coalesce(trim(l->>'category'), '') = '' or coalesce(l->>'qty', '') !~ '^\d{1,7}$' or coalesce(l->>'price', '') !~ '^\d{1,9}(\.\d{1,2})?$' then
      raise exception 'Each line needs a category, the pcs and the price.';
    end if;
    q := (l->>'qty')::integer; p := (l->>'price')::numeric;
    if q <= 0 then raise exception 'The pcs must be more than 0.'; end if;
    clean := clean || jsonb_build_array(jsonb_build_object('category', upper(left(trim(l->>'category'), 60)), 'qty', q, 'price', p, 'amount', round(q * p, 2)));
  end loop;
  new.lines := clean;
  new.total_qty := (select sum((x->>'qty')::integer) from jsonb_array_elements(clean) x);
  new.total_amount := (select sum((x->>'amount')::numeric) from jsonb_array_elements(clean) x);
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('shop_stock_bills_no'));
    select coalesce(max(substring(b.bill_no from '(\d+)$')::integer), 0) + 1 into n
      from public.shop_stock_bills b where b.bill_no like 'SSB-' || to_char(new.bill_date, 'YYYY') || '-%';
    new.bill_no := 'SSB-' || to_char(new.bill_date, 'YYYY') || '-' || lpad(n::text, 4, '0');
    new.created_by := auth.uid();
    new.created_at := now();
    new.status := 'active';
    new.updated_at := null;
  else
    new.bill_no := old.bill_no; new.outlet_id := old.outlet_id; new.created_by := old.created_by;
    new.created_by_name := old.created_by_name; new.created_at := old.created_at; new.updated_at := now();
    if old.status = 'cancelled' then raise exception 'This stock bill is cancelled.'; end if;
  end if;
  return new;
end $$;
revoke execute on function public.shop_stock_bill_fill() from public, anon, authenticated;
drop trigger if exists shop_stock_bill_fill on public.shop_stock_bills;
create trigger shop_stock_bill_fill before insert or update on public.shop_stock_bills
  for each row execute function public.shop_stock_bill_fill();

-- who may: the Director only (read, add, change, cancel); the categories: read with the Stores access, add: the Director
alter table public.shop_stock_bills enable row level security;
alter table public.shop_stock_categories enable row level security;
drop policy if exists "stock bills: read" on public.shop_stock_bills;
drop policy if exists "stock bills: add" on public.shop_stock_bills;
drop policy if exists "stock bills: change" on public.shop_stock_bills;
create policy "stock bills: read" on public.shop_stock_bills for select to authenticated using ((select public.is_admin()));
create policy "stock bills: add" on public.shop_stock_bills for insert to authenticated with check ((select public.is_admin()));
create policy "stock bills: change" on public.shop_stock_bills for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.shop_stock_bills from anon;
grant select, insert, update on public.shop_stock_bills to authenticated;
drop policy if exists "stock categories: read" on public.shop_stock_categories;
drop policy if exists "stock categories: add" on public.shop_stock_categories;
create policy "stock categories: read" on public.shop_stock_categories for select to authenticated using ((select public.is_admin()) or (select public.has_module('outlets')));
create policy "stock categories: add" on public.shop_stock_categories for insert to authenticated with check ((select public.is_admin()));
revoke all on public.shop_stock_categories from anon;
grant select, insert on public.shop_stock_categories to authenticated;

notify pgrst, 'reload schema';

select '227 OK - shop stock book ready (' || (select count(*) from public.shop_stock_categories) || ' categories)' as result;
