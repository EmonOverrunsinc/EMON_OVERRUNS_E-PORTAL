-- 362: THE INVENTORY PAGE IS ABOUT SALES (3.99.899), for EMON HASAN only
--  * what was sold: today, this month, this year, each of the last 6 months, and each product (sold, and what is still left)
--  * every sold box in one list, with its day, customer, invoice and amount
--  * a box marked sold in any way is counted: on a completed order, or by a date, a price or an invoice no in the Box Sheet.
--    Its day is the day of the order, else the date in the Box Sheet, else the day of its invoice. Without any of them it
--    stands in the list and in the totals of its product, but in no month.
-- Every number comes from the records already saved. No record is changed. Safe to run again.
begin;

do $$ begin
  if to_regclass('public.box_book') is null or to_regclass('public.box_shares') is null then
    raise exception 'Run 312_box_ledger.sql and 313_open_box.sql first, then this file again.'; end if;
end $$;

-- one line for each sale of a box (an open box sold to two customers has two lines); amount null = no price is saved
create or replace function private.box_sale_lines()
returns table (serial_no text, product text, day date, pcs integer, amount numeric, customer text, invoice_no text, invoice_id uuid, order_id uuid, finished boolean)
language sql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
  with book as materialized (
    select b.serial_no, b.product, b.qty, b.price, b.sold_date, b.sheet_invoice, b.order_id, b.state from public.box_book b),
  line as (
    select s.serial_no, coalesce(k.product, ob.items) product, s.sold_at::date as day, s.pcs, nullif(s.total, 0) amount, s.customer_name customer, s.invoice_no, s.invoice_id, s.order_id,
      coalesce(k.state = 'sold', true) finished
      from public.box_sales s left join book k on k.serial_no = s.serial_no
      left join lateral (select o.items from public.customer_order_boxes o where o.order_id = s.order_id and o.serial_no = s.serial_no limit 1) ob on true
    union all
    select k.serial_no, k.product, coalesce(o.completed_at::date, k.sold_date, i.invoice_date), k.qty, nullif(round(k.qty * coalesce(k.price, 0), 2), 0),
      upper(trim(concat_ws(' ', c.first_name, c.middle_name, c.last_name))), coalesce(i.invoice_no, k.sheet_invoice), i.id, o.id, true
      from book k left join public.customer_orders o on o.id = k.order_id and o.status = 'completed'
      left join public.customer_invoices i on i.invoice_no = upper(trim(k.sheet_invoice))
      left join public.customers c on c.id = coalesce(o.customer_id, i.customer_id)
      where k.state = 'sold' and not exists (select 1 from public.box_sales s where s.serial_no = k.serial_no))
  select l.serial_no, coalesce(nullif(upper(trim(regexp_replace(l.product, '\s+', ' ', 'g'))), ''), 'NO NAME'), l.day, coalesce(l.pcs, 0), l.amount, nullif(l.customer, ''), nullif(l.invoice_no, ''),
    l.invoice_id, l.order_id, l.finished from line l;
$$;
revoke execute on function private.box_sale_lines() from public, anon, authenticated;

create or replace function public.inventory_sales() returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare today date := current_date; m date := date_trunc('month', current_date)::date; r jsonb;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;

  with sale as materialized (select * from private.box_sale_lines()),
  span(k, a, b) as (values ('today', today, today), ('month', m, today), ('before', (m - interval '1 month')::date, (today - interval '1 month')::date),
    ('year', date_trunc('year', today)::date, today), ('all', null, null)),
  sums as (select p.k, count(distinct s.serial_no) boxes, coalesce(sum(s.pcs), 0) pcs, coalesce(sum(s.amount), 0) amount, count(s.serial_no) filter (where s.amount is null) no_price
    from span p left join sale s on p.a is null or s.day between p.a and p.b group by 1),
  months as (select g::date first, count(distinct s.serial_no) boxes, coalesce(sum(s.amount), 0) amount from generate_series(m - interval '5 months', m, interval '1 month') g
    left join sale s on s.day >= g and s.day < g + interval '1 month' and s.day <= today group by 1),
  held as (select coalesce(nullif(upper(trim(regexp_replace(b.product, '\s+', ' ', 'g'))), ''), 'NO NAME') product, b.state, b.pcs_left, b.qty from public.box_book b where b.state <> 'sold'),
  left_over as (select product, count(*) filter (where state = 'stock') ready, coalesce(sum(pcs_left) filter (where state = 'stock'), 0) ready_pcs, count(*) boxes_left from held group by 1),
  sold as (select product, count(distinct serial_no) filter (where finished) sold, sum(pcs) pcs, coalesce(sum(amount), 0) amount, max(day) last,
    count(distinct serial_no) filter (where day between m and today) month_boxes, coalesce(sum(amount) filter (where day between m and today), 0) month_amount from sale group by 1)
  select jsonb_build_object('day', today,
    'sold', (select jsonb_object_agg(k, jsonb_build_object('boxes', boxes, 'pcs', pcs, 'amount', amount, 'no_price', no_price)) from sums),
    'no_day', (select count(distinct serial_no) from sale where day is null),
    'months', (select jsonb_agg(jsonb_build_object('m', to_char(first, 'YYYY-MM'), 'boxes', boxes, 'amount', amount) order by first) from months),
    'left', (select jsonb_build_object('ready', count(*) filter (where state = 'stock'), 'ready_pcs', coalesce(sum(pcs_left) filter (where state = 'stock'), 0),
      'order', count(*) filter (where state = 'order'), 'coming', count(*) filter (where state in ('prepared', 'shipped'))) from held),
    'products', (select coalesce(jsonb_agg(to_jsonb(p) order by p.month_amount desc, p.month_boxes desc, p.last desc nulls last, p.pcs desc, p.product), '[]') from (
      select product, coalesce(s.sold, 0) sold, coalesce(s.pcs, 0) pcs, coalesce(s.amount, 0) amount, s.last, coalesce(s.month_boxes, 0) month_boxes, coalesce(s.month_amount, 0) month_amount,
        coalesce(l.ready, 0) ready, coalesce(l.ready_pcs, 0) ready_pcs, coalesce(l.boxes_left, 0) boxes_left from sold s full join left_over l using (product)) p)) into r;
  return r;
end $$;
revoke execute on function public.inventory_sales() from public, anon;
grant execute on function public.inventory_sales() to authenticated;

-- the sold boxes, the newest first, 20 at a time; the search finds a number with or without its dashes and spaces
create or replace function public.inventory_sold(p_find text default '', p_from integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q text := upper(trim(coalesce(p_find, ''))); k text := regexp_replace(upper(coalesce(p_find, '')), '[^A-Z0-9]', '', 'g'); r jsonb;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  with hit as materialized (select * from private.box_sale_lines() s where q = '' or position(q in concat_ws(' ', s.product, s.customer)) > 0
    or (k <> '' and (position(k in regexp_replace(s.serial_no, '[^A-Z0-9]', '', 'g')) > 0 or position(k in regexp_replace(coalesce(s.invoice_no, ''), '[^A-Z0-9]', '', 'g')) > 0)))
  select jsonb_build_object('n', (select count(*) from hit), 'rows', (select coalesce(jsonb_agg(to_jsonb(h)), '[]') from
    (select * from hit order by day desc nulls last, serial_no, order_id limit 20 offset greatest(coalesce(p_from, 0), 0)) h)) into r;
  return r;
end $$;
revoke execute on function public.inventory_sold(text, integer) from public, anon;
grant execute on function public.inventory_sold(text, integer) to authenticated;
commit;
notify pgrst, 'reload schema';
select '362 OK - the Inventory page shows the sales (' || (select count(distinct serial_no) from private.box_sale_lines() where finished) || ' boxes sold and finished)' as result;
