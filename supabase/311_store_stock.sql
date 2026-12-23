-- =====================================================================
-- 311: STORE STOCK (3.99.740): how many pcs each store must have.
--   last count + pcs invoiced to its Store Account - pcs returned - pcs sold (Pcs Sold of the daily sales) = pcs now
--  * store_counts: the pcs counted in a store at the end of a day. The next count shows what is missing or over.
--  * nothing is typed twice: the pcs come from the invoices, the approved returns and the daily sales already saved
-- A store's own employee may save a count but does not see the system's number (an honest count); the Director sees all
-- and takes back a wrong count. It adds one table and its functions; no saved record is changed.
-- Needs 109, 110, 205, 227 and 234. Safe to run again.
-- =====================================================================

alter table public.outlet_sales add column if not exists pcs_sold integer;

create table if not exists public.store_counts (
  id uuid primary key default gen_random_uuid(),
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  day date not null,
  pcs integer not null check (pcs between 0 and 10000000),
  note text check (char_length(note) <= 300),
  created_by uuid references public.profiles(id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (outlet_id, day)
);
create index if not exists store_counts_created_by_idx on public.store_counts (created_by);

-- the Director reads the table (data backup); everyone else only through the functions below
alter table public.store_counts enable row level security;
revoke all on public.store_counts from anon, authenticated;
grant select on public.store_counts to authenticated;
drop policy if exists "store counts: read" on public.store_counts;
create policy "store counts: read" on public.store_counts for select to authenticated using ((select public.is_admin()));
do $$ begin -- the same device rule as every other table (update 290)
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.store_counts;
    create policy "approved device only" on public.store_counts as restrictive for all to authenticated
      using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;

-- the pcs in and out of a store after one day, up to and with another day
create or replace function private.store_moves(p_outlet uuid, p_after date, p_to date)
returns table (pcs_in bigint, returned bigint, sold bigint, days_no_pcs bigint, invoices_no_pcs bigint)
language sql stable security definer set search_path = '' as $$
  with o as (select id, customer_id from public.outlets where id = p_outlet),
  i as (select coalesce(sum(x.total_pcs), 0) n, count(*) filter (where x.total_pcs = 0) z from public.customer_invoices x, o
        where x.customer_id = o.customer_id and x.invoice_date > p_after and x.invoice_date <= p_to),
  r as (select coalesce(sum(x.qty), 0) n from public.credit_memos x, o
        where x.customer_id = o.customer_id and x.is_return and x.return_kind = 'return' and x.status in ('approved', 'paid') and x.memo_date > p_after and x.memo_date <= p_to),
  s as (select coalesce(sum(x.pcs_sold), 0) n, count(*) filter (where x.pcs_sold is null and x.total > 0) z from public.outlet_sales x, o
        where x.outlet_id = o.id and x.sale_date > p_after and x.sale_date <= p_to)
  select i.n, r.n, s.n, s.z, i.z from i, r, s
$$;
revoke execute on function private.store_moves(uuid, date, date) from public, anon, authenticated;

-- every store for the Director: its last count, what came in and went out since, the pcs now, and the last difference
create or replace function public.store_stock() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name, 'status', o.status, 'customer_id', o.customer_id,
      'day', c.day, 'counted', c.pcs, 'in', m.pcs_in, 'returned', m.returned, 'sold', m.sold, 'now', c.pcs + m.pcs_in - m.returned - m.sold,
      'days_no_pcs', m.days_no_pcs, 'invoices_no_pcs', m.invoices_no_pcs,
      'diff', c.pcs - (b.pcs + n.pcs_in - n.returned - n.sold)) order by o.code), '[]')
    from public.outlets o
    left join lateral (select * from public.store_counts x where x.outlet_id = o.id order by x.day desc limit 1) c on true
    left join lateral private.store_moves(o.id, c.day, today) m on c.day is not null
    left join lateral (select * from public.store_counts x where x.outlet_id = o.id and x.day < c.day order by x.day desc limit 1) b on true
    left join lateral private.store_moves(o.id, b.day, c.day) n on b.day is not null);
end $$;

-- the counts of one store, newest first. The system's number and the difference: only for the Director
create or replace function public.store_counts_of(p_outlet uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare boss boolean := coalesce(public.is_admin(), false);
begin
  if not (boss or (coalesce(public.has_module('outlets'), false) and coalesce(public.outlet_mine(p_outlet), false))) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'day', c.day, 'pcs', c.pcs, 'note', c.note, 'by', c.created_by_name)
      || case when boss then jsonb_build_object('system', b.pcs + m.pcs_in - m.returned - m.sold) else '{}' end order by c.day desc), '[]')
    from (select * from public.store_counts x where x.outlet_id = p_outlet order by x.day desc limit 24) c
    left join lateral (select * from public.store_counts x where x.outlet_id = p_outlet and x.day < c.day order by x.day desc limit 1) b on boss
    left join lateral private.store_moves(p_outlet, b.day, c.day) m on b.day is not null);
end $$;

create or replace function public.store_count_save(p_outlet uuid, p_day date, p_pcs integer, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Manila')::date; last date; r uuid;
begin
  if not (coalesce(public.is_admin(), false) or (coalesce(public.can_write_store(), false) and coalesce(public.outlet_mine(p_outlet), false))) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.outlets where id = p_outlet for update; -- two counts of one store: one after the other
  if not found then raise exception 'Store not found'; end if;
  if p_day is null or p_day > today or p_day < today - 60 then raise exception 'Check the date'; end if;
  if p_pcs is null or p_pcs < 0 then raise exception 'Enter the pcs counted'; end if;
  select max(day) into last from public.store_counts where outlet_id = p_outlet;
  if last = p_day then raise exception 'This day has its count already. EMON HASAN can take it back.'; end if;
  if last > p_day then raise exception 'A newer count is saved already (%).', to_char(last, 'MM/DD/YYYY'); end if;
  insert into public.store_counts (outlet_id, day, pcs, note, created_by, created_by_name)
  values (p_outlet, p_day, p_pcs, nullif(left(trim(coalesce(p_note, '')), 300), ''), auth.uid(), (select x.full_name from public.profiles x where x.id = auth.uid()))
  returning id into r;
  return r;
end $$;

create or replace function public.store_count_undo(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director takes back a count' using errcode = '42501'; end if;
  delete from public.store_counts where id = p_id;
  if not found then raise exception 'Count not found'; end if;
end $$;

revoke execute on function public.store_stock(), public.store_counts_of(uuid), public.store_count_save(uuid, date, integer, text), public.store_count_undo(uuid) from public, anon;
grant execute on function public.store_stock(), public.store_counts_of(uuid), public.store_count_save(uuid, date, integer, text), public.store_count_undo(uuid) to authenticated;

notify pgrst, 'reload schema';
select '311 OK - store stock ready (' || (select count(*) from public.outlets) || ' stores)' as result;
