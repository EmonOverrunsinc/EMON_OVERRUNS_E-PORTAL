-- =====================================================================
-- 312: THE BOX LEDGER (3.99.741): a record no for every box, and the status of every box by itself
--  * RECORD NO, e.g. AA2026010001: AA = the batch (its own letters, never twice in one year), 2026 = the year,
--    01 = the serial no of the batch in that year (01, 02, 03 ...), 0001 = the box in the batch. 76 boxes in a batch: 0001 to 0076.
--    The system gives it when the box is saved. Nobody can change it or use it again, also when the box is taken out.
--  * TRX ID: every record gets one too
--  * STATUS: PREPARED > SHIPPED (it has a date of ship) > WAREHOUSE (it has a released or arrival date) > ON ORDER (its
--    serial no is on a purchase order) > SOLD (invoiced, or sold in the sheet)
-- It adds two tables and two views; no saved box is changed. Needs 050, 100 and 280. Safe to run again.
-- =====================================================================

create table if not exists public.box_batches (
  id uuid primary key default gen_random_uuid(),
  batch text not null,
  year integer not null check (year between 2000 and 2100),
  batch_no integer not null check (batch_no > 0), -- 1 = the first batch of the year
  letters text not null check (letters ~ '^[A-Z]{2,4}$'),
  created_at timestamptz not null default now(),
  unique (batch, year), unique (year, batch_no), unique (year, letters)
);
create table if not exists public.box_records (
  id uuid primary key default gen_random_uuid(), -- its TRX ID
  serial_no text not null unique,
  batch_id uuid not null references public.box_batches(id) on delete restrict,
  seq integer not null check (seq > 0),
  record_no text not null unique,
  created_at timestamptz not null default now(),
  unique (batch_id, seq)
);

-- read by the people who read the box sheet; written only by the system
do $$ declare t text; begin
  foreach t in array array['box_batches', 'box_records'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "box ledger: read" on public.%I', t);
    execute format('create policy "box ledger: read" on public.%I for select to authenticated using ((select public.is_admin()) or (select public.co_can_read()))', t);
    if to_regprocedure('public.known_device()') is not null then -- the same device rule as every other table (update 290)
      execute format('drop policy if exists "approved device only" on public.%I', t);
      execute format('create policy "approved device only" on public.%I as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()))', t);
    end if;
  end loop;
end $$;

-- a record is never changed or deleted
create or replace function public.box_record_locked() returns trigger
language plpgsql set search_path = '' as $$
begin raise exception 'The record no of a box is locked. It cannot be changed or deleted.'; end $$;
revoke execute on function public.box_record_locked() from public, anon, authenticated;
drop trigger if exists box_record_locked on public.box_records;
create trigger box_record_locked before update or delete on public.box_records for each row execute function public.box_record_locked();
drop trigger if exists box_batch_locked on public.box_batches;
create trigger box_batch_locked before update or delete on public.box_batches for each row execute function public.box_record_locked();

-- 0 = AA, 1 = AB ... 675 = ZZ, 676 = AAA ...
create or replace function private.batch_letters(n integer) returns text
language plpgsql immutable set search_path = '' as $$
declare size integer := 2; r text := '';
begin
  while n >= power(26, size) loop n := n - power(26, size)::integer; size := size + 1; end loop;
  for i in 1..size loop r := chr(65 + n % 26) || r; n := n / 26; end loop;
  return r;
end $$;
revoke execute on function private.batch_letters(integer) from public, anon, authenticated;

-- gives a record no to every box that has a batch and no record no yet
create or replace function private.box_numbers() returns integer
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Manila')::date; n integer;
begin
  if not exists (select 1 from public.box_stock b where trim(coalesce(b.batch, '')) <> '' and not exists (select 1 from public.box_records r where r.serial_no = b.serial_no)) then return 0; end if;
  perform pg_advisory_xact_lock(hashtext('box_numbers')); -- one at a time: no number twice
  drop table if exists pg_temp.box_new;
  -- the year of a box: its own dates; a box with no date: the year its batch has already, else this year
  create temp table box_new on commit drop as
    select x.serial_no, x.batch, x.d, coalesce(extract(year from x.d)::integer,
        (select max(k.year) from public.box_batches k where k.batch = x.batch), extract(year from max(x.d) over (partition by x.batch))::integer, extract(year from today)::integer) as year
    from (select b.serial_no, upper(trim(b.batch)) batch, coalesce(b.ship_date, b.release_date, b.arrival_date) d from public.box_stock b
      where trim(coalesce(b.batch, '')) <> '' and not exists (select 1 from public.box_records r where r.serial_no = b.serial_no)) x;
  insert into public.box_batches (batch, year, batch_no, letters)
  select n.batch, n.year, n.batch_no, private.batch_letters(n.batch_no - 1)
    from (select g.batch, g.year, (row_number() over (partition by g.year order by g.d nulls last, g.batch))::integer
          + coalesce((select max(k.batch_no) from public.box_batches k where k.year = g.year), 0) as batch_no
        from (select w.batch, w.year, min(w.d) d from pg_temp.box_new w group by 1, 2) g
        where not exists (select 1 from public.box_batches k where k.batch = g.batch and k.year = g.year)) n;
  insert into public.box_records (serial_no, batch_id, seq, record_no)
  select x.serial_no, x.id, x.seq, x.letters || x.year || lpad(x.batch_no::text, greatest(2, length(x.batch_no::text)), '0') || lpad(x.seq::text, greatest(4, length(x.seq::text)), '0')
    from (select w.serial_no, k.id, k.letters, k.year, k.batch_no,
        (row_number() over (partition by k.id order by w.serial_no))::integer + coalesce((select max(r.seq) from public.box_records r where r.batch_id = k.id), 0) seq
      from pg_temp.box_new w join public.box_batches k on k.batch = w.batch and k.year = w.year) x;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function private.box_numbers() from public, anon, authenticated;

create or replace function public.box_stock_numbers() returns trigger
language plpgsql security definer set search_path = '' as $$
begin perform private.box_numbers(); return null; end $$;
revoke execute on function public.box_stock_numbers() from public, anon, authenticated;
drop trigger if exists box_stock_numbers on public.box_stock;
create trigger box_stock_numbers after insert or update on public.box_stock for each statement execute function public.box_stock_numbers();

-- every box with its record no, its status, its order and invoice, and the company, code and area of the sheet
create or replace view public.box_book with (security_invoker = true) as
select b.serial_no, b.product, b.brand, b.ctn, b.style, b.qty, b.batch, b.price, b.arrival_date, b.ship_date, b.release_date, b.sold_date, b.sheet_invoice, b.work_place,
  b.extra, b.added_at, b.added_by_name, r.record_no, r.id as trx_id, o.id as order_id, o.order_no, coalesce(s.invoice_no, b.sheet_invoice) as invoice_no,
  coalesce(b.extra ->> 'COMPANY', b.extra ->> 'SHIPPING COMPANY', b.extra ->> 'COMPANY NAME', '') as company,
  coalesce(b.extra ->> 'CODE', b.extra ->> 'COMPANY CODE', b.extra ->> 'SHIPPING CODE', '') as company_code,
  coalesce(b.extra ->> 'AREA', b.extra ->> 'AREA NAME', '') as area,
  case when s.serial_no is not null or o.status = 'completed' or coalesce(b.price, 0) > 0 or b.sold_date is not null or coalesce(b.sheet_invoice, '') <> '' then 'sold'
       when o.id is not null then 'order'
       when b.release_date is not null or b.arrival_date is not null then 'stock'
       when b.ship_date is not null then 'shipped'
       when b.added_at is not null or f.ship then 'prepared'
       when f.arr then 'shipped' else 'stock' end as state
from public.box_stock b
cross join (select exists (select 1 from public.box_stock where ship_date is not null) as ship, exists (select 1 from public.box_stock where arrival_date is not null) as arr) f
left join public.box_records r on r.serial_no = b.serial_no
left join lateral (select co.id, co.order_no, co.status from public.customer_order_boxes ob join public.customer_orders co on co.id = ob.order_id
  where ob.serial_no = b.serial_no and co.status <> 'cancelled' order by co.created_at desc limit 1) o on true
left join lateral (select x.serial_no, x.invoice_no from public.box_sales x where x.serial_no = b.serial_no limit 1) s on true;
revoke all on public.box_book from anon, authenticated;
grant select on public.box_book to authenticated;

-- every batch: how many boxes, where they are, and what the sheet says about the shipment
create or replace view public.box_batch_book with (security_invoker = true) as
select upper(trim(b.batch)) as batch, min(b.record_no) as first_no, max(b.record_no) as last_no, count(*)::integer as boxes, sum(b.qty)::bigint as pcs,
  min(b.ship_date) as ship_date, max(b.release_date) as release_date, max(nullif(b.company, '')) as company, max(nullif(b.company_code, '')) as company_code, max(nullif(b.area, '')) as area,
  (count(*) filter (where b.state = 'prepared'))::integer as prepared, (count(*) filter (where b.state = 'shipped'))::integer as shipped, (count(*) filter (where b.state = 'stock'))::integer as stock,
  (count(*) filter (where b.state = 'order'))::integer as on_order, (count(*) filter (where b.state = 'sold'))::integer as sold
from public.box_book b where trim(coalesce(b.batch, '')) <> '' group by 1;
revoke all on public.box_batch_book from anon, authenticated;
grant select on public.box_batch_book to authenticated;

do $$ begin perform private.box_numbers(); end $$; -- the boxes saved already get their record no now

notify pgrst, 'reload schema';
select '312 OK - box ledger ready (' || (select count(*) from public.box_records) || ' boxes in ' || (select count(*) from public.box_batches) || ' batches)' as result;
