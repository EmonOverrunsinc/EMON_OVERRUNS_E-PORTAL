-- 3.99.783: ONE INVENTORY PAGE, for EMON HASAN only
--  * where the goods are now: at the factory (from Manufacturing), in boxes (from the Box Sheet) and in the stores (from the counts)
--  * each product: ready to sell, on the way, sold in the last 90 days, and how many days the stock lasts at that speed
-- Every number comes from the records already saved. No record is changed. Safe to run again.
begin;

do $$ begin
  if to_regclass('public.box_book') is null or to_regprocedure('public.mfg_lots(boolean)') is null or to_regprocedure('public.store_stock()') is null then
    raise exception 'Run 310_manufacturing.sql, 311_store_stock.sql, 312_box_ledger.sql and 313_open_box.sql first'; end if;
end $$;

create or replace function public.inventory_book() returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare today date := current_date; r jsonb;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;

  with box as materialized (
    select b.serial_no, coalesce(nullif(upper(trim(regexp_replace(b.product, '\s+', ' ', 'g'))), ''), 'NO NAME') product, b.state, coalesce(b.qty, 0) qty, coalesce(b.pcs_left, 0) pcs_left,
      b.sold_date, coalesce(b.arrival_date, b.added_at::date) since from public.box_book b),
  -- the boxes on orders not completed yet (of an open box: only the pcs of the order)
  ordered as (
    select x.product, ob.serial_no, coalesce(ob.pcs, 0) pcs from public.customer_order_boxes ob
      join public.customer_orders o on o.id = ob.order_id and o.status not in ('cancelled', 'completed') join box x on x.serial_no = ob.serial_no and x.state <> 'sold'),
  -- sold on an order, or marked sold in the Box Sheet only
  sold as (
    select x.product, s.serial_no, s.pcs, (s.sold_at)::date d from public.box_sales s join box x on x.serial_no = s.serial_no
    union all select x.product, x.serial_no, x.qty, x.sold_date from box x
      where x.state = 'sold' and x.sold_date is not null and not exists (select 1 from public.box_sales s where s.serial_no = x.serial_no)),
  held as (
    select product, count(*) filter (where state = 'stock') boxes, coalesce(sum(pcs_left) filter (where state = 'stock'), 0) pcs,
      coalesce(sum(qty) filter (where state in ('prepared', 'shipped')), 0) coming, min(since) filter (where state = 'stock') since from box group by 1),
  product as (
    select h.*, coalesce(o.n, 0) ordered, coalesce(s.n, 0) sold, s.last_sold from held h
      left join (select product, sum(pcs) n from ordered group by 1) o using (product)
      left join (select product, sum(pcs) filter (where d between today - 89 and today) n, max(d) last_sold from sold group by 1) s using (product)),
  judged as (
    select p.*, case when p.sold > 0 then floor(p.pcs * 90.0 / p.sold)::int end lasts,
      case when p.sold > 0 and p.pcs = 0 then 'out' when p.sold > 0 and p.pcs * 90.0 / p.sold < 30 then 'low'
           when p.pcs > 0 and p.sold = 0 and p.since < today - 60 then 'slow' when p.pcs > 0 then 'ok' else 'none' end mark
    from product p),
  lot as (
    select greatest((l ->> 'bought')::numeric - (l ->> 'received')::numeric, 0) receive, (l ->> 'received')::numeric - (l ->> 'rejected')::numeric - (l ->> 'completed')::numeric work,
      (l ->> 'completed')::numeric - (l ->> 'boxed')::numeric ready from jsonb_array_elements(public.mfg_lots(false)) l where l ->> 'step' <> 'done'),
  store as (select (s ->> 'day') is not null counted, (s ->> 'now')::numeric n from jsonb_array_elements(public.store_stock()) s where coalesce(s ->> 'status', 'active') = 'active')
  select jsonb_build_object('day', today,
    'factory', (select jsonb_build_object('receive', coalesce(sum(receive), 0), 'work', coalesce(sum(work), 0), 'ready', coalesce(sum(ready), 0)) from lot),
    'boxes', (select jsonb_object_agg(k.k, jsonb_build_object('boxes', (select count(*) from box b where b.state = k.k),
        'pcs', (select coalesce(sum(case when k.k = 'stock' then b.pcs_left else b.qty end), 0) from box b where b.state = k.k))) from unnest(array['prepared', 'shipped', 'stock']) k(k))
      || jsonb_build_object('order', (select jsonb_build_object('boxes', count(distinct serial_no), 'pcs', coalesce(sum(pcs), 0)) from ordered)),
    'stores', (select jsonb_build_object('pcs', coalesce(sum(n) filter (where counted), 0), 'counted', count(*) filter (where counted), 'stores', count(*)) from store),
    'products', (select coalesce(jsonb_agg(to_jsonb(j) order by array_position(array['out', 'low', 'slow', 'ok', 'none'], j.mark), j.sold desc, j.pcs desc, j.product), '[]') from judged j
      where j.pcs > 0 or j.coming > 0 or j.ordered > 0 or j.sold > 0)) into r;
  return r;
end $$;
revoke execute on function public.inventory_book() from public, anon;
grant execute on function public.inventory_book() to authenticated;
commit;
notify pgrst, 'reload schema';
select '327 OK - the inventory page is ready (' || (select count(*) from public.box_stock) || ' boxes in the Box Sheet)' as result;
