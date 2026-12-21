-- =====================================================================
-- EMON OVERRUNS E-PORTAL - Update 3.99.721: the BOX SHEET (Billing) with SERIAL NO and WORK PLACE, and no more AI
-- 1. box_stock.work_place: where the box is (a shop, an office, the warehouse).
--    box_stock.added_at / added_by_name: a box typed in the portal (Billing > Box Sheet > Add Box).
-- 2. box_save(box): the Director adds a box or changes it. box_remove(serial no): takes out a box typed in the portal.
-- 3. replace_box_stock (Read Sheet / CSV): boxes typed in the portal stay when the Google Sheet does not have them, and
--    a work place stays when the sheet has no WORK PLACE column. Everything else works as before.
-- 4. The AI may not issue a coverage by itself any more: EMON HASAN checks every payment slip.
-- No record is deleted. Needs 100_box_arrival.sql. Safe to run again.
-- =====================================================================
do $$ begin
  if to_regprocedure('public.box_date(text)') is null then raise exception 'Update 280: run 100_box_arrival.sql first, then run this again.'; end if;
end $$;

alter table public.box_stock add column if not exists work_place text check (char_length(work_place) <= 80);
alter table public.box_stock add column if not exists added_at timestamptz;
alter table public.box_stock add column if not exists added_by_name text;

-- one box written in the form of the sheet -> a row of box_stock (the same checks for the sheet and for Add Box)
create or replace function public.box_row(r jsonb) returns public.box_stock
language plpgsql stable set search_path = '' as $$
declare b public.box_stock;
begin
  b.serial_no := left(upper(regexp_replace(trim(coalesce(r ->> 'serial_no', '')), '\s+', ' ', 'g')), 60);
  b.product := nullif(left(trim(coalesce(r ->> 'product', '')), 120), '');
  b.brand := nullif(left(trim(coalesce(r ->> 'brand', '')), 80), '');
  b.ctn := nullif(left(trim(coalesce(r ->> 'ctn', '')), 30), '');
  b.style := nullif(left(upper(trim(coalesce(r ->> 'style', ''))), 30), '');
  b.qty := case when trim(coalesce(r ->> 'qty', '')) ~ '^\d{1,9}(\.\d+)?$' then round(trim(r ->> 'qty')::numeric)::integer else 0 end;
  b.batch := nullif(left(upper(trim(coalesce(r ->> 'batch', ''))), 40), '');
  b.price := case when replace(trim(coalesce(r ->> 'price', '')), ',', '') ~ '^\d{1,9}(\.\d{1,4})?$' then round(replace(trim(r ->> 'price'), ',', '')::numeric, 2) end;
  b.arrival_date := public.box_date(r ->> 'arrival');
  b.ship_date := public.box_date(r ->> 'ship');
  b.release_date := public.box_date(r ->> 'released');
  b.sold_date := public.box_date(r ->> 'sold_on');
  b.sheet_invoice := nullif(left(upper(trim(coalesce(r ->> 'invoice', ''))), 40), '');
  b.extra := case when jsonb_typeof(r -> 'extra') = 'object' and length((r -> 'extra')::text) <= 4000 then r -> 'extra' else '{}'::jsonb end;
  b.work_place := nullif(left(upper(trim(coalesce(r ->> 'work_place', ''))), 80), '');
  return b;
end;
$$;
revoke execute on function public.box_row(jsonb) from public, anon, authenticated;

create or replace function public.replace_box_stock(p_rows jsonb, p_source text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; me text := (select full_name from public.profiles where id = auth.uid());
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director can read the box database'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'The sheet has no boxes (the serial no column is empty).'; end if;
  if jsonb_array_length(p_rows) > 100000 then raise exception 'Up to 100,000 boxes can be read.'; end if;
  -- every box of the sheet comes in with read_at = now(); what is left with an older read_at is not in the sheet
  insert into public.box_stock as t (serial_no, product, brand, ctn, style, qty, batch, price, arrival_date, ship_date, release_date, sold_date, sheet_invoice, extra, work_place, read_at)
  select distinct on (x.serial_no) x.serial_no, x.product, x.brand, x.ctn, x.style, x.qty, x.batch, x.price, x.arrival_date, x.ship_date, x.release_date, x.sold_date, x.sheet_invoice, x.extra, x.work_place, now()
  from jsonb_array_elements(p_rows) with ordinality as e(r, ord), lateral public.box_row(e.r) x
  where x.serial_no <> ''
  order by x.serial_no, e.ord desc
  on conflict (serial_no) do update set product = excluded.product, brand = excluded.brand, ctn = excluded.ctn, style = excluded.style, qty = excluded.qty,
    batch = excluded.batch, price = excluded.price, arrival_date = excluded.arrival_date, ship_date = excluded.ship_date, release_date = excluded.release_date,
    sold_date = excluded.sold_date, sheet_invoice = excluded.sheet_invoice, extra = excluded.extra, work_place = coalesce(excluded.work_place, t.work_place), read_at = excluded.read_at;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'The sheet has no boxes (the serial no column is empty).'; end if;
  delete from public.box_stock where read_at is distinct from now() and added_at is null;
  insert into public.ai_settings (key, value, updated_by_name, updated_at)
  values ('box_sheet_read', jsonb_build_object('boxes', n, 'source', left(coalesce(p_source, ''), 300), 'read_at', now(),
    'has_arrival', exists (select 1 from public.box_stock where arrival_date is not null)), me, now())
  on conflict (key) do update set value = excluded.value, updated_by_name = excluded.updated_by_name, updated_at = excluded.updated_at;
  return n;
end;
$$;
revoke execute on function public.replace_box_stock(jsonb, text) from public, anon;
grant execute on function public.replace_box_stock(jsonb, text) to authenticated;

-- ADD BOX (p_new true: the serial no must be new) or change a box
create or replace function public.box_save(p_box jsonb, p_new boolean default true) returns public.box_stock
language plpgsql security definer set search_path = '' as $$
declare b public.box_stock; me text := (select full_name from public.profiles where id = auth.uid());
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director can add or change a box'; end if;
  b := public.box_row(p_box);
  if b.serial_no = '' then raise exception 'Please enter the serial no of the box.'; end if;
  if p_new then
    insert into public.box_stock (serial_no, product, brand, ctn, style, qty, batch, price, arrival_date, work_place, added_at, added_by_name)
    values (b.serial_no, b.product, b.brand, b.ctn, b.style, b.qty, b.batch, b.price, b.arrival_date, b.work_place, now(), coalesce(me, ''))
    on conflict (serial_no) do nothing returning * into b;
    if not found then raise exception 'Serial no % is already in the box sheet.', upper(trim(p_box ->> 'serial_no')); end if;
  else
    update public.box_stock set product = b.product, brand = b.brand, ctn = b.ctn, style = b.style, qty = b.qty, batch = b.batch, price = b.price,
      arrival_date = b.arrival_date, work_place = b.work_place where serial_no = b.serial_no returning * into b;
    if not found then raise exception 'This box is not in the box sheet any more.'; end if;
  end if;
  return b;
end;
$$;
revoke execute on function public.box_save(jsonb, boolean) from public, anon;
grant execute on function public.box_save(jsonb, boolean) to authenticated;

-- a box typed in the portal by mistake; a box of the Google Sheet is taken out in the Google Sheet
create or replace function public.box_remove(p_serial text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director can remove a box'; end if;
  if exists (select 1 from public.customer_order_boxes where serial_no = p_serial) then raise exception 'Box % is on a purchase order and cannot be removed.', p_serial; end if;
  delete from public.box_stock where serial_no = p_serial and added_at is not null;
  if not found then raise exception 'Only a box added in the portal can be removed here. Remove it in the Google Sheet.'; end if;
end;
$$;
revoke execute on function public.box_remove(text) from public, anon;
grant execute on function public.box_remove(text) to authenticated;

-- 4. no coverage is issued by the AI: only decide_insurance (EMON HASAN) issues it
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'eva_issue_insurance' loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
select 'UPDATE 280 READY' as result;
