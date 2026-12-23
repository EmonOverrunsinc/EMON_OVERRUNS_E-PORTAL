-- =====================================================================
-- 310: MANUFACTURING (3.99.738): one line of work for every lot, from the purchase to the shipped boxes.
--   BUY (the approved lot purchase) > RECEIVED in the warehouse > COMPLETED (checked, ready) > BOXED > SHIPPED (its e-bill)
--  * mfg_entries: what was done on a lot each day: pcs received, rejected, completed, boxed, shipped, and the costs (BDT)
--  * a step never has more pcs than the step before it, so a mistake is found while it is typed
--  * the cost of one good piece = the price of the pcs received + the warehouse costs, divided by the pcs not rejected
-- A new access "15 Manufacturing". The Director and the Co-Admin have it; an entry is taken back by the Director only.
-- It adds one table and its functions; no saved record is changed. Needs 012, 023, 050 and 100. Safe to run again.
-- =====================================================================

create table if not exists public.mfg_entries (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  lot_id uuid not null references public.purchase_orders(id) on delete restrict,
  kind text not null check (kind in ('received', 'rejected', 'completed', 'boxed', 'shipped', 'cost', 'closed')),
  day date not null,
  pcs integer not null default 0 check (pcs between 0 and 10000000),
  boxes integer not null default 0 check (boxes between 0 and 1000000),
  amount numeric(14,2) not null default 0 check (amount >= 0),
  label text check (char_length(label) <= 80),
  note text check (char_length(note) <= 300),
  stock_bill_id uuid references public.stock_bills(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  check (case kind when 'cost' then amount > 0 and pcs = 0 and boxes = 0
                   when 'closed' then pcs = 0 and boxes = 0 and amount = 0
                   when 'boxed' then pcs > 0 and boxes > 0 and amount = 0
                   when 'shipped' then pcs > 0 and boxes > 0 and amount = 0
                   else pcs > 0 and boxes = 0 and amount = 0 end)
);
create index if not exists mfg_entries_by_lot on public.mfg_entries (lot_id, seq);
create index if not exists mfg_entries_by_bill on public.mfg_entries (stock_bill_id) where stock_bill_id is not null;
create index if not exists mfg_entries_created_by_idx on public.mfg_entries (created_by);

-- read with the access; written only by the functions below
alter table public.mfg_entries enable row level security;
revoke all on public.mfg_entries from anon, authenticated;
grant select on public.mfg_entries to authenticated;
drop policy if exists "manufacturing: read" on public.mfg_entries;
create policy "manufacturing: read" on public.mfg_entries for select to authenticated using ((select public.has_module('manufacturing')));
do $$ begin -- the same device rule as every other table (update 290)
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.mfg_entries;
    create policy "approved device only" on public.mfg_entries as restrictive for all to authenticated
      using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;

-- the totals of the lots; a lot is OPEN until every good piece is shipped or the Director finishes it
create or replace function private.mfg_totals(p_lot uuid default null)
returns table (lot_id uuid, received bigint, rejected bigint, completed bigint, boxed bigint, boxes bigint, shipped bigint, shipped_boxes bigint, costs numeric, closed boolean, last_day date)
language sql stable security definer set search_path = '' as $$
  select e.lot_id,
    coalesce(sum(e.pcs) filter (where e.kind = 'received'), 0), coalesce(sum(e.pcs) filter (where e.kind = 'rejected'), 0),
    coalesce(sum(e.pcs) filter (where e.kind = 'completed'), 0), coalesce(sum(e.pcs) filter (where e.kind = 'boxed'), 0),
    coalesce(sum(e.boxes) filter (where e.kind = 'boxed'), 0), coalesce(sum(e.pcs) filter (where e.kind = 'shipped'), 0),
    coalesce(sum(e.boxes) filter (where e.kind = 'shipped'), 0), coalesce(sum(e.amount) filter (where e.kind = 'cost'), 0),
    bool_or(e.kind = 'closed'), max(e.day)
  from public.mfg_entries e where p_lot is null or e.lot_id = p_lot group by e.lot_id
$$;
revoke execute on function private.mfg_totals(uuid) from public, anon, authenticated;

-- one lot with its totals, its step and the cost of a piece
create or replace function private.mfg_row(p public.purchase_orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'lot_no', p.po_no, 'name', p.lot_name, 'date', p.po_date, 'bought', p.total_qty, 'price', p.total_amount,
      'arrived', (p.arrived_at at time zone 'Asia/Manila')::date, 'received', t.received, 'rejected', t.rejected, 'completed', t.completed, 'boxed', t.boxed,
      'boxes', t.boxes, 'shipped', t.shipped, 'shipped_boxes', t.shipped_boxes, 'costs', t.costs, 'last_day', t.last_day,
      'step', case when t.closed then 'done' when t.received = 0 then 'buy'
                   when t.shipped > 0 and t.shipped = t.received - t.rejected and t.received >= p.total_qty then 'done'
                   when t.boxed > t.shipped then 'ready' when t.completed > t.boxed then 'completed'
                   when t.received - t.rejected > t.completed then 'warehouse'
                   when t.received < p.total_qty then 'buy' else 'done' end,
      'cost_pc', case when t.received - t.rejected > 0 and p.total_qty > 0
                      then round((p.total_amount / p.total_qty * t.received + t.costs) / (t.received - t.rejected), 2) end)
  from (select coalesce(max(x.received), 0) received, coalesce(max(x.rejected), 0) rejected, coalesce(max(x.completed), 0) completed, coalesce(max(x.boxed), 0) boxed,
               coalesce(max(x.boxes), 0) boxes, coalesce(max(x.shipped), 0) shipped, coalesce(max(x.shipped_boxes), 0) shipped_boxes, coalesce(max(x.costs), 0) costs,
               coalesce(bool_or(x.closed), false) closed, max(x.last_day) last_day from private.mfg_totals(p.id) x) t
$$;
revoke execute on function private.mfg_row(public.purchase_orders) from public, anon, authenticated;

-- the list: the lots in work. A lot bought more than 120 days ago with nothing recorded here is old work: only with p_all
create or replace function public.mfg_lots(p_all boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.has_module('manufacturing'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(private.mfg_row(p) order by p.po_date desc, p.po_no desc), '[]') from public.purchase_orders p
    where p.status = 'approved' and (coalesce(p_all, false) or p.po_date > (now() at time zone 'Asia/Manila')::date - 120
      or exists (select 1 from public.mfg_entries e where e.lot_id = p.id and e.created_at > now() - interval '120 days')));
end $$;

-- one lot: its totals, what was recorded, its e-bills with the boxes that arrived and were sold (counted by the batch no),
-- and the newest e-bills to choose from
create or replace function public.mfg_lot(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare p public.purchase_orders;
begin
  if not coalesce(public.has_module('manufacturing'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into p from public.purchase_orders where id = p_id and status = 'approved';
  if not found then return null; end if;
  return private.mfg_row(p) || jsonb_build_object(
    'items', p.items,
    'entries', (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'day', e.day, 'pcs', e.pcs, 'boxes', e.boxes, 'amount', e.amount, 'label', e.label, 'note', e.note,
        'by', e.created_by_name, 'at', e.created_at, 'bill_no', b.bill_no, 'batch', b.batch_no) order by e.seq desc), '[]')
      from public.mfg_entries e left join public.stock_bills b on b.id = e.stock_bill_id where e.lot_id = p.id),
    'bills', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'bill_no', b.bill_no, 'batch', b.batch_no, 'boxes', b.total_boxes, 'status', b.status, 'ship_date', b.shipment_date,
        'arrived', (select count(*) from public.box_stock x where b.batch_no <> '' and upper(x.batch) = upper(b.batch_no) and x.arrival_date is not null),
        'sold', (select count(*) from public.box_stock x where b.batch_no <> '' and upper(x.batch) = upper(b.batch_no) and (coalesce(x.price, 0) > 0 or x.sold_date is not null))) order by b.bill_date desc, b.bill_no desc), '[]')
      from public.stock_bills b where b.id in (select e.stock_bill_id from public.mfg_entries e where e.lot_id = p.id and e.stock_bill_id is not null)),
    'choose', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'bill_no', b.bill_no, 'batch', b.batch_no, 'boxes', b.total_boxes) order by b.bill_date desc, b.bill_no desc), '[]')
      from (select * from public.stock_bills order by bill_date desc, bill_no desc limit 40) b));
end $$;

-- each step holds at most the pcs of the step before it
create or replace function private.mfg_check(p_lot uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare t record;
begin
  select * into t from private.mfg_totals(p_lot);
  if not found then return; end if;
  if t.rejected + t.completed > t.received then
    raise exception 'Only % pcs were received. Completed and rejected together cannot be more (%).', t.received, t.rejected + t.completed; end if;
  if t.boxed > t.completed then raise exception 'Only % pcs are completed. % pcs cannot be in boxes.', t.completed, t.boxed; end if;
  if t.shipped > t.boxed or t.shipped_boxes > t.boxes then
    raise exception 'Only % boxes with % pcs are ready. % boxes with % pcs cannot be shipped.', t.boxes, t.boxed, t.shipped_boxes, t.shipped; end if;
end $$;
revoke execute on function private.mfg_check(uuid) from public, anon, authenticated;

create or replace function public.mfg_save(p_lot uuid, p_kind text, p_data jsonb default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare p public.purchase_orders; today date := (now() at time zone 'Asia/Manila')::date; d date; bill uuid; r uuid;
begin
  if not coalesce(public.can_write('manufacturing'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_kind = 'closed' and not coalesce(public.is_admin(), false) then raise exception 'Only the Director finishes a lot' using errcode = '42501'; end if;
  select * into p from public.purchase_orders where id = p_lot for share;
  if not found or p.status <> 'approved' then raise exception 'This lot purchase is not approved'; end if;
  perform pg_advisory_xact_lock(hashtext('mfg:' || p_lot::text)); -- two people on the same lot: one after the other
  if exists (select 1 from public.mfg_entries e where e.lot_id = p_lot and e.kind = 'closed') then raise exception 'This lot is finished'; end if;
  d := coalesce(nullif(p_data ->> 'day', '')::date, today);
  if d > today + 1 or d < p.po_date - 365 then raise exception 'Check the date'; end if;
  if p_kind = 'cost' and coalesce(trim(p_data ->> 'label'), '') = '' then raise exception 'Write what the cost is for'; end if;
  if p_kind = 'shipped' and coalesce(p_data ->> 'bill', '') <> '' then
    select b.id into bill from public.stock_bills b where b.id = (p_data ->> 'bill')::uuid;
    if bill is null then raise exception 'E-bill not found'; end if;
  end if;
  insert into public.mfg_entries (lot_id, kind, day, pcs, boxes, amount, label, note, stock_bill_id, created_by, created_by_name)
  values (p_lot, p_kind, d,
    case when p_kind in ('cost', 'closed') then 0 else coalesce(nullif(p_data ->> 'pcs', '')::integer, 0) end,
    case when p_kind in ('boxed', 'shipped') then coalesce(nullif(p_data ->> 'boxes', '')::integer, 0) else 0 end,
    case when p_kind = 'cost' then round(coalesce(nullif(p_data ->> 'amount', '')::numeric, 0), 2) else 0 end,
    case when p_kind = 'cost' then upper(left(trim(p_data ->> 'label'), 80)) end, nullif(left(trim(coalesce(p_data ->> 'note', '')), 300), ''), bill,
    auth.uid(), (select x.full_name from public.profiles x where x.id = auth.uid()))
  returning id into r;
  perform private.mfg_check(p_lot);
  return r;
end $$;

-- the e-bill is often made after the boxes left: it is put on the shipment later (once; a wrong one: take the entry back)
create or replace function public.mfg_bill(p_entry uuid, p_bill uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.can_write('manufacturing'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.stock_bills b where b.id = p_bill) then raise exception 'E-bill not found'; end if;
  update public.mfg_entries set stock_bill_id = p_bill where id = p_entry and kind = 'shipped' and stock_bill_id is null;
  if not found then raise exception 'This shipment has its e-bill already'; end if;
end $$;

-- the Director takes back a wrong entry (taking back "finished" opens the lot again)
create or replace function public.mfg_undo(p_entry uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare lot uuid;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director takes back an entry' using errcode = '42501'; end if;
  select e.lot_id into lot from public.mfg_entries e where e.id = p_entry;
  if lot is null then raise exception 'Entry not found'; end if;
  perform pg_advisory_xact_lock(hashtext('mfg:' || lot::text));
  delete from public.mfg_entries where id = p_entry;
  perform private.mfg_check(lot);
end $$;

revoke execute on function public.mfg_lots(boolean), public.mfg_lot(uuid), public.mfg_save(uuid, text, jsonb), public.mfg_undo(uuid), public.mfg_bill(uuid, uuid) from public, anon;
grant execute on function public.mfg_lots(boolean), public.mfg_lot(uuid), public.mfg_save(uuid, text, jsonb), public.mfg_undo(uuid), public.mfg_bill(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
select '310 OK - manufacturing ready (' || (select count(*) from public.purchase_orders where status = 'approved') || ' approved lots)' as result;
