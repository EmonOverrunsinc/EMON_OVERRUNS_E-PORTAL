-- =====================================================================
-- 313: THE OPEN BOX (3.99.742): one box shared by two or more customers or stores
--  * An employee gives only a part of the pcs of a box to an order. The box is then an OPEN BOX: the rest of its pcs stays
--    ready to sell, and another order can take all of the rest or a part of it.
--  * The pcs of all the orders together can never be more than the pcs of the box. A cancelled order gives its pcs back.
--  * A box that was never shared works as before: one box, one order.
--  * Every order keeps its own line and its own invoice; the box shows the total.
-- It adds one table; no saved record is changed. Needs 312. Safe to run again.
-- =====================================================================
do $$ begin
  if to_regclass('public.box_book') is null then raise exception 'Run 312_box_ledger.sql first, then this file again.'; end if;
end $$;

create table if not exists public.box_shares (
  serial_no text primary key,
  opened_at timestamptz not null default now(),
  opened_by_name text
);
alter table public.box_shares enable row level security;
revoke all on public.box_shares from anon, authenticated;
grant select on public.box_shares to authenticated;
drop policy if exists "open box: read" on public.box_shares;
create policy "open box: read" on public.box_shares for select to authenticated using ((select public.is_admin()) or (select public.co_can_read()));
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.box_shares;
    create policy "approved device only" on public.box_shares as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;

-- the pcs of a box on the orders that are not cancelled, without one order
create or replace function private.box_out(p_serial text, p_but uuid default null) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(b.pcs), 0)::integer from public.customer_order_boxes b join public.customer_orders o on o.id = b.order_id
  where b.serial_no = p_serial and o.status <> 'cancelled' and o.id is distinct from p_but;
$$;
revoke execute on function private.box_out(text, uuid) from public, anon, authenticated;

-- the pcs a box gives to an order. p_part: the pcs asked for (null: all that is left). It checks what is left and opens the box
create or replace function private.box_take(p_serial text, p_order uuid, p_part integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare total integer; free integer;
begin
  select qty into total from public.box_stock where serial_no = p_serial;
  if coalesce(total, 0) <= 0 then raise exception 'Box % has no pcs in the box sheet, so it cannot be shared', p_serial; end if;
  free := total - private.box_out(p_serial, p_order);
  if free <= 0 then raise exception 'Box % has no pcs left', p_serial; end if;
  if p_part is null then return free; end if;
  if p_part <= 0 then raise exception 'Write how many pcs of box % this order takes', p_serial; end if;
  if p_part > free then raise exception 'Box % has only % pcs left', p_serial, free; end if;
  if p_part < total then
    insert into public.box_shares (serial_no, opened_by_name) values (p_serial, (select full_name from public.profiles where id = auth.uid())) on conflict (serial_no) do nothing;
  end if;
  return p_part;
end $$;
revoke execute on function private.box_take(text, uuid, integer) from public, anon, authenticated;

-- a box fills its order line from the box sheet; the pcs of a shared box are the pcs this order takes
CREATE OR REPLACE FUNCTION public.co_box_from_stock()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.box_stock;
begin
  select * into s from public.box_stock where serial_no = new.serial_no;
  if found then
    new.items := coalesce(nullif(trim(s.product), ''), new.items);
    new.brand := coalesce(nullif(nullif(trim(s.brand), ''), '-'), new.brand);
    new.ctn := coalesce(nullif(trim(s.ctn), ''), new.ctn);
    new.code := coalesce(nullif(upper(trim(s.style)), ''), new.code);
    new.pcs := case when exists (select 1 from public.box_shares h where h.serial_no = new.serial_no) then new.pcs when s.qty > 0 then s.qty else new.pcs end;
    new.batch_no := coalesce(nullif(upper(trim(s.batch)), ''), new.batch_no);
  end if;
  return new;
end;
$function$;

-- adds a box to an order. part = true: only these pcs, the rest of the box stays ready to sell
CREATE OR REPLACE FUNCTION public.add_order_box(p_order uuid, p_data jsonb)
 RETURNS customer_order_boxes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare part integer := case when (p_data ->> 'part')::boolean then round(greatest(coalesce(nullif(p_data ->> 'pcs', '')::numeric, 0), 0)) end; take integer; o public.customer_orders; b public.customer_order_boxes; s text; other text; me text := (select full_name from public.profiles where id = auth.uid());
begin
  if not public.qc_can_write() and coalesce(current_setting('eo.paper_order', true), '') is distinct from p_order::text then raise exception 'Not allowed'; end if;
  select * into o from public.customer_orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if o.status not in ('pending','approved') and not (o.status = 'completed' and public.is_admin()) then raise exception 'Order % is %: boxes cannot be added', o.order_no, upper(o.status); end if;
  s := nullif(left(upper(regexp_replace(trim(coalesce(p_data ->> 'serial_no', '')), '\s+', ' ', 'g')), 60), '');
  if s is null then
    if coalesce(trim(p_data ->> 'items'), '') = '' and coalesce(nullif(p_data ->> 'pcs', '')::numeric, 0) <= 0 then
      raise exception 'Write the serial no, or the items and pcs';
    end if;
  else
    perform pg_advisory_xact_lock(hashtext('order box ' || s)); -- the same box scanned on two orders at the same moment
    if exists (select 1 from public.customer_order_boxes where order_id = p_order and serial_no = s) then raise exception 'Box % is on this order already', s; end if;
    select x.order_no into other from public.customer_order_boxes y join public.customer_orders x on x.id = y.order_id
    where y.serial_no = s and x.status <> 'cancelled' and x.id <> p_order limit 1;
    if part is not null and not public.qc_can_write() then raise exception 'Only an employee with Office access can share a box'; end if;
    if exists (select 1 from public.box_shares h where h.serial_no = s) then
      if other is null and part is null then delete from public.box_shares where serial_no = s; -- it is whole again
      else take := private.box_take(s, p_order, part); end if;
    elsif other is not null then raise exception 'Box % is on order % already', s, other;
    elsif part is not null then take := private.box_take(s, p_order, part); end if;
  end if;
  if (select count(*) from public.customer_order_boxes where order_id = p_order) >= 500 then raise exception 'An order has up to 500 boxes'; end if;
  insert into public.customer_order_boxes (order_id, serial_no, code, batch_no, items, pcs, remarks, added_how, added_by_name)
  values (p_order, s, nullif(left(upper(trim(coalesce(p_data ->> 'code', ''))), 30), ''), nullif(left(upper(trim(coalesce(p_data ->> 'batch_no', ''))), 40), ''),
    nullif(left(trim(coalesce(p_data ->> 'items', '')), 120), ''), coalesce(take, round(greatest(coalesce(nullif(p_data ->> 'pcs', '')::numeric, 0), 0))),
    nullif(left(trim(coalesce(p_data ->> 'remarks', '')), 120), ''), case when p_data ->> 'added_how' in ('scan','photo','typed') then p_data ->> 'added_how' else 'typed' end, me)
  returning * into b;
  update public.customer_orders set updated_at = now() where id = p_order;
  return b;
end;
$function$;

-- changes a box of an order; the pcs of a shared box are checked against what is left
CREATE OR REPLACE FUNCTION public.change_order_box(p_box uuid, p_data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare b public.customer_order_boxes; st text; no text;
begin
  if not public.qc_can_write() then raise exception 'Not allowed'; end if;
  select * into b from public.customer_order_boxes where id = p_box;
  if not found then raise exception 'Box not found'; end if;
  select status, order_no into st, no from public.customer_orders where id = b.order_id for update;
  if st not in ('pending','approved') and not (st = 'completed' and public.is_admin()) then raise exception 'Order % is %: its boxes cannot be changed', no, upper(st); end if;
  if p_data is null then
    delete from public.customer_order_boxes where id = p_box;
  else
    if b.serial_no is not null and ((p_data ->> 'part')::boolean or exists (select 1 from public.box_shares h where h.serial_no = b.serial_no)) then
      perform pg_advisory_xact_lock(hashtext('order box ' || b.serial_no));
      perform private.box_take(b.serial_no, b.order_id, round(greatest(coalesce(nullif(p_data ->> 'pcs', '')::numeric, 0), 0))::integer);
    end if;
    update public.customer_order_boxes set code = nullif(left(upper(trim(coalesce(p_data ->> 'code', ''))), 30), ''),
      batch_no = nullif(left(upper(trim(coalesce(p_data ->> 'batch_no', ''))), 40), ''), items = nullif(left(trim(coalesce(p_data ->> 'items', '')), 120), ''),
      pcs = round(greatest(coalesce(nullif(p_data ->> 'pcs', '')::numeric, 0), 0)), remarks = nullif(left(trim(coalesce(p_data ->> 'remarks', '')), 120), '')
    where id = p_box;
  end if;
  update public.customer_orders set updated_at = now() where id = b.order_id;
end;
$function$;

-- the order paper finds a box: an open box shows the pcs that are left
do $$ declare f text; begin
  if to_regprocedure('public.delivery_find_box(text,text,text)') is null then return; end if;
  f := replace(pg_get_functiondef('public.delivery_find_box(text,text,text)'::regprocedure), chr(13), '');
  if position('box_shares' in f) = 0 then
    f := replace(f, '''qty'', s.qty,', '''qty'', case when exists (select 1 from public.box_shares h where h.serial_no = s.serial_no) then greatest(s.qty - private.box_out(s.serial_no), 0) else s.qty end,');
    if position('box_shares' in f) = 0 then raise exception 'delivery_find_box is different on this server: send this message to Claude'; end if;
    execute f;
  end if;
end $$;

-- every box with its status; an open box is ready to sell until its last pcs
create or replace view public.box_book with (security_invoker = true) as
select b.serial_no, b.product, b.brand, b.ctn, b.style, b.qty, b.batch, b.price, b.arrival_date, b.ship_date, b.release_date, b.sold_date, b.sheet_invoice, b.work_place,
  b.extra, b.added_at, b.added_by_name, r.record_no, r.id as trx_id, o.id as order_id, o.order_no, coalesce(s.invoice_no, b.sheet_invoice) as invoice_no,
  coalesce(b.extra ->> 'COMPANY', b.extra ->> 'SHIPPING COMPANY', b.extra ->> 'COMPANY NAME', '') as company,
  coalesce(b.extra ->> 'CODE', b.extra ->> 'COMPANY CODE', b.extra ->> 'SHIPPING CODE', '') as company_code,
  coalesce(b.extra ->> 'AREA', b.extra ->> 'AREA NAME', '') as area,
  case when u.shared and u.used >= b.qty and u.waiting = 0 then 'sold'
       when u.shared and u.used >= b.qty then 'order'
       when not u.shared and (s.serial_no is not null or o.status = 'completed' or coalesce(b.price, 0) > 0 or b.sold_date is not null or coalesce(b.sheet_invoice, '') <> '') then 'sold'
       when o.id is not null and not u.shared then 'order'
       when b.release_date is not null or b.arrival_date is not null then 'stock'
       when b.ship_date is not null then 'shipped'
       when b.added_at is not null or f.ship then 'prepared'
       when f.arr then 'shipped' else 'stock' end as state,
  (u.shared and u.used < b.qty) as is_open, u.shared, u.used as pcs_out, case when u.shared then greatest(b.qty - u.used, 0) when u.n > 0 then 0 else b.qty end as pcs_left
from public.box_stock b
cross join (select exists (select 1 from public.box_stock where ship_date is not null) as ship, exists (select 1 from public.box_stock where arrival_date is not null) as arr) f
cross join lateral (select x.n > 0 and exists (select 1 from public.box_shares h where h.serial_no = b.serial_no) as shared, x.used, x.waiting, x.n
  from (select coalesce(sum(ob.pcs), 0)::integer as used, count(*) as n, count(*) filter (where co.status <> 'completed') as waiting from public.customer_order_boxes ob
    join public.customer_orders co on co.id = ob.order_id where ob.serial_no = b.serial_no and co.status <> 'cancelled') x) u
left join public.box_records r on r.serial_no = b.serial_no
left join lateral (select co.id, co.order_no, co.status from public.customer_order_boxes ob join public.customer_orders co on co.id = ob.order_id
  where ob.serial_no = b.serial_no and co.status <> 'cancelled' order by co.created_at desc limit 1) o on true
left join lateral (select x.serial_no, x.invoice_no from public.box_sales x where x.serial_no = b.serial_no limit 1) s on true;
revoke all on public.box_book from anon, authenticated;
grant select on public.box_book to authenticated;

create or replace view public.box_batch_book with (security_invoker = true) as
select upper(trim(b.batch)) as batch, min(b.record_no) as first_no, max(b.record_no) as last_no, count(*)::integer as boxes, sum(b.qty)::bigint as pcs,
  min(b.ship_date) as ship_date, max(b.release_date) as release_date, max(nullif(b.company, '')) as company, max(nullif(b.company_code, '')) as company_code, max(nullif(b.area, '')) as area,
  (count(*) filter (where b.state = 'prepared'))::integer as prepared, (count(*) filter (where b.state = 'shipped'))::integer as shipped, (count(*) filter (where b.state = 'stock'))::integer as stock,
  (count(*) filter (where b.state = 'order'))::integer as on_order, (count(*) filter (where b.state = 'sold'))::integer as sold,
  (count(*) filter (where b.is_open))::integer as open_boxes, coalesce(sum(b.pcs_left), 0)::bigint as pcs_left
from public.box_book b where trim(coalesce(b.batch, '')) <> '' group by 1;
revoke all on public.box_batch_book from anon, authenticated;
grant select on public.box_batch_book to authenticated;

-- the Analysis page counts the rest of an open box as stock
do $$ declare f text; g text; begin
  if to_regprocedure('public.business_numbers()') is null then return; end if;
  f := replace(pg_get_functiondef('public.business_numbers()'::regprocedure), chr(13), '');
  if position('is_open' in f) = 0 then
    g := replace(f, 'ob.serial_no = b.serial_no and co.status <> ''cancelled''))', 'ob.serial_no = b.serial_no and co.status <> ''cancelled'')
    union all select b.product, b.pcs_left, coalesce(b.arrival_date, b.added_at::date) from public.box_book b where b.is_open and (b.arrival_date is not null or not arrivals))');
    if g = f then raise exception 'business_numbers is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;

notify pgrst, 'reload schema';
select '313 OK - open box ready (' || (select count(*) from public.box_book where is_open) || ' open boxes)' as result;
