-- =====================================================================
-- 316: STORE SALES EDITS BY REQUEST, AND WHO MAY APPROVE WHAT. Safe to run again. It changes no saved record.
-- 1. A store employee does not change a saved sales report. The employee sends the change to the office: with the scan of
--    the own ID card, or without it (no camera). The office sees which one it was.
-- 2. EMON HASAN gives an employee ONE area (Stores, or Sales and Payments) and ticks the requests of that area.
--    An employee who works in a store decides only for that store. Nobody decides an own request.
-- 3. A request goes to the employees with the tick. It goes to the Director only when nobody with the tick is at work
--    today, or when he ticked it for himself. He always sees every request in the Requests list.
-- 4. An approved change of the sales waits for VERIFIED again, as before.
-- Needs 314 and 315. Run it before the version 3.99.747 is merged. The last line says "316 OK".
-- =====================================================================
do $$ begin
  if to_regclass('public.sales_checks') is null then raise exception 'Run 314_sales_check.sql first, then this file again.'; end if;
  if to_regprocedure('public.request_list()') is null then raise exception 'Run 315_requests.sql first, then this file again.'; end if;
end $$;

-- ---------- 1. the areas, and who has which ----------
create or replace function private.request_areas() returns table (area text, area_label text, kind text, label text, n integer)
language sql immutable set search_path = '' as $$
  values ('stores', 'Stores', 'sale_edit', 'Store sales edits', 1), ('stores', 'Stores', 'closure', 'Non-working days of a store', 2),
         ('sales', 'Sales and Payments', 'edit', 'Changes of collection vouchers', 3), ('sales', 'Sales and Payments', 'print', 'Print and download of invoices and payments', 4)
$$;
create table if not exists private.request_access (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  area text,                              -- null: the Director's own choice (any area)
  kinds text[] not null default '{}',
  updated_at timestamptz not null default now(), updated_by uuid);
alter table private.request_access enable row level security;
revoke all on private.request_access from public, anon, authenticated;

-- a login that EMON HASAN gave this request (an employee of a store: only that store)
create or replace function private.has_request(p_user uuid, p_kind text, p_outlet uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.request_access a join public.profiles p on p.id = a.profile_id
    where a.profile_id = p_user and p.status = 'active' and p.role in ('staff', 'coadmin') and p_kind = any (a.kinds)
      and (p_outlet is null
        or not exists (select 1 from public.outlet_staff s join public.employees e on e.id = s.employee_id where e.profile_id = p_user)
        or exists (select 1 from public.outlet_staff s join public.employees e on e.id = s.employee_id where e.profile_id = p_user and s.outlet_id = p_outlet)))
$$;
-- the employees who get it now: with the tick, at work today, not the one who asks
create or replace function private.request_people(p_kind text, p_outlet uuid, p_by uuid) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select a.profile_id from private.request_access a
   where a.profile_id is distinct from p_by and private.has_request(a.profile_id, p_kind, p_outlet)
     and not exists (select 1 from public.employees e where e.profile_id = a.profile_id and e.status <> 'active')
     and not exists (select 1 from public.staff_days d join public.employees e on e.id = d.employee_id where e.profile_id = a.profile_id and d.day = public.manila_today() and d.kind = 'off')
$$;
create or replace function private.director_wants(p_kind text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.request_access a where a.profile_id = public.main_director_id() and p_kind = any (a.kinds))
$$;
-- does this request come to the login that asks (the bell, the dashboard)?
create or replace function private.comes_to_me(p_kind text, p_outlet uuid, p_by uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when public.is_admin() then (public.is_main_director() and private.director_wants(p_kind)) or not exists (select 1 from private.request_people(p_kind, p_outlet, p_by))
    else p_by is distinct from auth.uid() and public.is_staff() and private.has_request(auth.uid(), p_kind, p_outlet) end
$$;
create or replace function private.request_tell(p_kind text, p_outlet uuid, p_title text, p_body text, p_link text) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid; n int := 0;
begin
  for u in select * from private.request_people(p_kind, p_outlet, auth.uid()) loop
    perform public.notify_user(u, p_title, p_body, 'requests'); n := n + 1;
  end loop;
  if n = 0 then perform public.notify_admins(p_title, p_body, p_link);
  elsif private.director_wants(p_kind) then perform public.notify_user(public.main_director_id(), p_title, p_body, p_link); end if;
end $$;

-- ---------- 2. the change of a store's sales report ----------
create table if not exists public.sale_edits (
  id uuid primary key default gen_random_uuid(),
  request_no text not null unique,
  sale_id uuid not null references public.outlet_sales(id) on delete cascade,
  outlet_id uuid not null references public.outlets(id) on delete cascade,
  sale_date date not null,
  changes jsonb not null, previous jsonb not null,
  reason text not null check (char_length(reason) between 3 and 300),
  scanned boolean not null default false,   -- the ID card of the employee was scanned
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected')),
  requested_by uuid, requested_by_name text, created_at timestamptz not null default now(),
  decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text check (char_length(decision_note) <= 300)
);
create unique index if not exists sale_edits_one on public.sale_edits (sale_id) where status = 'waiting';
create index if not exists sale_edits_sale on public.sale_edits (sale_id);
create index if not exists sale_edits_outlet on public.sale_edits (outlet_id);
alter table public.sale_edits enable row level security;
revoke all on public.sale_edits from anon, authenticated;
grant select on public.sale_edits to authenticated;
drop policy if exists "sale edits: read" on public.sale_edits; -- who may see the sale sees its request
create policy "sale edits: read" on public.sale_edits for select to authenticated using (exists (select 1 from public.outlet_sales s where s.id = sale_id));
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.sale_edits;
    create policy "approved device only" on public.sale_edits as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;

create or replace function private.sale_edit_val(p_key text, p jsonb) returns text
language sql stable set search_path = '' as $$
  select case when p is null or jsonb_typeof(p) = 'null' then 'none' when p_key = 'sale_date' then upper(to_char((p #>> '{}')::date, 'FMMon DD YYYY'))
    when p_key in ('note', 'pcs_sold') then p #>> '{}' else private.php((p #>> '{}')::numeric) end
$$;
-- "Cash PHP 100.00 to PHP 200.00 · Pcs 3 to 5"
create or replace function private.sale_edit_text(p_ch jsonb, p_pv jsonb) returns text
language sql stable set search_path = '' as $$
  select string_agg(x.l || ' ' || private.sale_edit_val(x.k, p_pv -> x.k) || ' to ' || private.sale_edit_val(x.k, p_ch -> x.k), ' · ' order by x.n)
    from (values ('sale_date', 'Date', 1), ('total', 'Sales', 2), ('cash', 'Cash', 3), ('gcash', 'GCash', 4), ('maya', 'Maya', 5), ('bank', 'Bank', 6), ('card', 'Card', 7), ('other', 'Other', 8), ('pcs_sold', 'Pcs', 9), ('note', 'Note', 10)) x(k, l, n)
   where p_ch ? x.k
$$;

-- p_card: the QR code on the back of the own ID card; null = the phone has no camera
create or replace function public.sale_edit_request(p_sale uuid, p_data jsonb, p_reason text, p_card text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare s public.outlet_sales; w public.outlet_sales; c jsonb; o jsonb; n jsonb; ch jsonb := '{}'; pv jsonb := '{}'; k text; no text; code text; me text; why text := btrim(coalesce(p_reason, ''));
begin
  if not coalesce(public.is_staff() and public.can_write_store(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from public.outlet_sales where id = p_sale for update;
  if s.id is null or not coalesce(public.outlet_mine(s.outlet_id), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if char_length(why) < 3 then raise exception 'Write why it is changed.'; end if;
  if exists (select 1 from public.sale_edits where sale_id = s.id and status = 'waiting') then raise exception 'A change of this report is already waiting for the office.'; end if;
  if p_card is not null then
    c := public.check_employee_card(p_card);
    if not coalesce((c ->> 'found')::boolean, false) then return jsonb_build_object('ok', false, 'why', 'This is not an ID card of EMON OVERRUNS.'); end if;
    if not exists (select 1 from public.employees e where e.id = (c ->> 'employee_id')::uuid and e.profile_id = auth.uid()) then return jsonb_build_object('ok', false, 'why', 'This is not your own ID card.'); end if;
    if c ->> 'state' is distinct from 'VALID' then return jsonb_build_object('ok', false, 'why', 'Your ID card is ' || coalesce(c ->> 'state', 'not valid') || '. Send the request without the scan.'); end if;
  end if;
  -- only what the form may change
  select jsonb_object_agg(key, value) into n from jsonb_each(coalesce(p_data, '{}')) where key in ('sale_date', 'cash', 'gcash', 'maya', 'bank', 'card', 'other', 'note', 'pcs_sold');
  w := jsonb_populate_record(s, coalesce(n, '{}'));
  if w.sale_date is null or least(w.cash, w.gcash, w.maya, w.bank, w.card, w.other) < 0 or w.cash is null or w.gcash is null or w.maya is null or w.bank is null or w.card is null or w.other is null
     or coalesce(w.pcs_sold, 0) not between 0 and 1000000 or char_length(w.note) > 500 then raise exception 'Check the numbers.'; end if;
  w.total := w.cash + w.gcash + w.maya + w.bank + w.card + w.other;
  if w.total <= 0 then raise exception 'Enter the total net sales.'; end if;
  if w.sale_date > public.manila_today() then raise exception 'The date is not here yet.'; end if;
  if exists (select 1 from public.outlet_sales x where x.outlet_id = s.outlet_id and x.sale_date = w.sale_date and x.id <> s.id) then raise exception 'That date already has a sales report.'; end if;
  o := to_jsonb(s); n := to_jsonb(w);
  for k in select unnest(array['sale_date', 'cash', 'gcash', 'maya', 'bank', 'card', 'other', 'total', 'note', 'pcs_sold']) loop
    if (o -> k) is distinct from (n -> k) then ch := ch || jsonb_build_object(k, n -> k); pv := pv || jsonb_build_object(k, o -> k); end if;
  end loop;
  if ch = '{}' then return jsonb_build_object('ok', false, 'why', 'Nothing is changed.'); end if;
  me := (select full_name from public.profiles where id = auth.uid());
  code := (select x.code from public.outlets x where x.id = s.outlet_id);
  no := 'SE-' || to_char(now(), 'YYYYMM') || '-' || lpad(public.next_counter('SE' || to_char(now(), 'YYYYMM'))::text, 3, '0');
  insert into public.sale_edits (request_no, sale_id, outlet_id, sale_date, changes, previous, reason, scanned, requested_by, requested_by_name)
  values (no, s.id, s.outlet_id, s.sale_date, ch, pv, left(why, 300), p_card is not null, auth.uid(), me);
  perform private.request_tell('sale_edit', s.outlet_id, code || ' · Sales edit ' || no,
    upper(to_char(s.sale_date, 'FMMonth DD YYYY')) || ' · ' || private.sale_edit_text(ch, pv) || ' · ' || left(why, 300) || ' · by ' || coalesce(me, 'an employee') || case when p_card is null then ' · no ID scan' else ' · ID VERIFIED' end, 'requests');
  return jsonb_build_object('ok', true, 'no', no);
end $$;

-- a saved report is changed only by the Director, or by an approved request (before: a REJECTED report by the store itself)
drop policy if exists "outlets: change" on public.outlet_sales;
create policy "outlets: change" on public.outlet_sales for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop function if exists public.can_fix_sale(uuid, uuid);

-- ---------- 3. the waiting requests of the areas, and the answer ----------
create or replace function private.open_requests() returns table (kind text, id uuid, at timestamptz, no text, outlet_id uuid, by_id uuid, who text, what text, link text, details jsonb)
language sql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
  select 'sale_edit', r.id, r.created_at, r.request_no, r.outlet_id, r.requested_by, r.requested_by_name,
      o.code || ' · Sales of ' || upper(to_char(r.sale_date, 'FMMonth DD YYYY')), 'outlet/' || r.outlet_id,
      jsonb_build_array(jsonb_build_array('Change', private.sale_edit_text(r.changes, r.previous)), jsonb_build_array('Reason', r.reason), jsonb_build_array('ID Card', case when r.scanned then 'VERIFIED' else 'NOT SCANNED' end))
    from public.sale_edits r join public.outlets o on o.id = r.outlet_id where r.status = 'waiting'
  union all select 'closure', c.id, c.created_at, null, c.outlet_id, c.requested_by, c.requested_by_name, o.code || ' · Non-working day ' || upper(to_char(c.day, 'FMMonth DD YYYY')), 'outlet/' || c.outlet_id,
      jsonb_build_array(jsonb_build_array('Reason', c.reason))
    from public.outlet_closures c join public.outlets o on o.id = c.outlet_id where c.status = 'pending'
  union all select 'edit', e.id, e.created_at, e.request_no, null, e.requested_by, e.requested_by_name, 'Change of ' || e.target_label, e.link, jsonb_build_array(jsonb_build_array('Change', e.body))
    from public.edit_requests e where e.status = 'pending'
  union all select 'print', p.id, p.created_at, null, null, p.requested_by, p.requested_by_name, 'Print ' || p.label, 'printreqs', '[]'::jsonb
    from public.print_requests p where p.status = 'pending'
$$;
create or replace function private.may_decide(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_admin() or (public.is_staff() and exists (select 1 from private.open_requests() r
    where r.kind = p_kind and r.id = p_id and r.by_id is distinct from auth.uid() and private.has_request(auth.uid(), p_kind, r.outlet_id))), false)
$$;
-- an approved change is being saved now (only inside the answer)
create table if not exists private.deciding (kind text not null, record_id uuid not null, by_id uuid not null, at timestamptz not null default now());
alter table private.deciding enable row level security;
revoke all on private.deciding from public, anon, authenticated;
create or replace function private.deciding_now(p_kind text, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.deciding d where d.kind = p_kind and d.record_id = p_id and d.by_id = auth.uid() and d.at = now())
$$;

create or replace function public.sale_edit_decide(p_id uuid, p_ok boolean, p_note text default null) returns text
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare r public.sale_edits; s public.outlet_sales; o jsonb; k text; v public.outlet_sales; me text := (select full_name from public.profiles where id = auth.uid()); code text; ttl text; note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  if p_ok is null then raise exception 'Approve or reject.'; end if;
  select * into r from public.sale_edits where id = p_id for update;
  if r.id is null or r.status <> 'waiting' then return 'resolved'; end if;
  if not private.may_decide('sale_edit', p_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_ok then
    select * into s from public.outlet_sales where id = r.sale_id for update;
    o := to_jsonb(s);
    for k in select jsonb_object_keys(r.previous) loop
      if (o -> k) is distinct from (r.previous -> k) then raise exception 'The report was changed after this request. Reject it, and the store sends it again.'; end if;
    end loop;
    if exists (select 1 from public.outlet_sales x where x.outlet_id = r.outlet_id and x.sale_date = (r.changes ->> 'sale_date')::date and x.id <> r.sale_id) then raise exception 'That date already has a sales report.'; end if;
    v := jsonb_populate_record(s, r.changes);
    perform set_config('eo.requested_by', coalesce(r.requested_by_name, ''), true);
    perform set_config('eo.request_no', r.request_no, true);
    insert into private.deciding (kind, record_id, by_id) values ('sale_edit', r.sale_id, auth.uid());
    update public.outlet_sales set sale_date = v.sale_date, cash = v.cash, gcash = v.gcash, maya = v.maya, bank = v.bank, card = v.card, other = v.other, note = v.note, pcs_sold = v.pcs_sold where id = r.sale_id;
    delete from private.deciding where by_id = auth.uid();
    perform set_config('eo.requested_by', '', true);
    perform set_config('eo.request_no', '', true);
  end if;
  update public.sale_edits set status = case when p_ok then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_by_name = me, decided_at = now(), decision_note = note where id = p_id;
  code := (select x.code from public.outlets x where x.id = r.outlet_id); ttl := code || ' · Sales edit ' || r.request_no;
  update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now()) where n.title = ttl;
  if r.requested_by is distinct from auth.uid() then
    perform public.notify_user(r.requested_by, code || ' · Sales edit ' || case when p_ok then 'APPROVED' else 'NOT APPROVED' end,
      upper(to_char(r.sale_date, 'FMMonth DD YYYY')) || ' · ' || private.sale_edit_text(r.changes, r.previous) || coalesce(' · ' || note, ''), 'outlet/' || r.outlet_id);
  end if;
  return 'ok';
end $$;

-- one answer for the four kinds
create or replace function public.request_answer(p_kind text, p_id uuid, p_ok boolean, p_note text default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if p_ok is null then raise exception 'Approve or reject.'; end if;
  if not exists (select 1 from private.request_areas() a where a.kind = p_kind) then raise exception 'Unknown request.'; end if;
  if not coalesce(public.is_staff(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select count(*) into n from private.open_requests() r where r.kind = p_kind and r.id = p_id;
  if n = 0 then return 'resolved'; end if;
  if not private.may_decide(p_kind, p_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  case p_kind
    when 'sale_edit' then return public.sale_edit_decide(p_id, p_ok, p_note);
    when 'closure' then perform public.outlet_closure_decide(p_id, p_ok);
    when 'edit' then return public.edit_request_decide(p_id, p_ok, p_note);
    when 'print' then perform public.decide_print(p_id, p_ok);
  end case;
  return 'ok';
end $$;

-- what this login may decide, and how many wait (the menu, the dashboard)
create or replace function public.my_requests() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when coalesce(public.is_staff(), false) then jsonb_build_object(
    'kinds', coalesce((select jsonb_agg(a.kind order by a.n) from private.request_areas() a where public.is_admin()
      or exists (select 1 from private.request_access x join public.profiles p on p.id = x.profile_id where x.profile_id = auth.uid() and p.role in ('staff', 'coadmin') and a.kind = any (x.kinds))), '[]'),
    'waiting', coalesce((select jsonb_object_agg(t.kind, t.c) from (select r.kind, count(*) c from private.open_requests() r where private.comes_to_me(r.kind, r.outlet_id, r.by_id) group by r.kind) t), '{}'))
  else '{"kinds": [], "waiting": {}}'::jsonb end
$$;

-- the page Settings > Login & Access
create or replace function public.request_access_get(p_profile uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN.' using errcode = '42501'; end if;
  return jsonb_build_object('areas', (select jsonb_agg(jsonb_build_object('area', t.area, 'label', t.l, 'kinds', t.k) order by t.n)
      from (select a.area, min(a.area_label) l, min(a.n) n, jsonb_agg(jsonb_build_object('kind', a.kind, 'label', a.label) order by a.n) k from private.request_areas() a group by a.area) t),
    'area', (select x.area from private.request_access x where x.profile_id = p_profile),
    'kinds', coalesce((select to_jsonb(x.kinds) from private.request_access x where x.profile_id = p_profile), '[]'));
end $$;
create or replace function public.request_access_set(p_profile uuid, p_area text, p_kinds text[]) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare k text[] := (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(p_kinds, '{}')) x where x is not null); own boolean := p_profile = auth.uid();
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_profile) then raise exception 'Login not found.'; end if;
  if exists (select 1 from unnest(k) x where not exists (select 1 from private.request_areas() a where a.kind = x and (own or a.area = p_area))) then raise exception 'One employee has one area at a time.'; end if;
  if cardinality(k) = 0 then delete from private.request_access where profile_id = p_profile; return; end if;
  insert into private.request_access (profile_id, area, kinds, updated_by) values (p_profile, case when own then null else p_area end, k, auth.uid())
  on conflict (profile_id) do update set area = excluded.area, kinds = excluded.kinds, updated_at = now(), updated_by = excluded.updated_by;
end $$;

-- the list: the Director sees every request; an employee only the requests of the own area
create or replace function public.request_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k record; o jsonb := '[]'; x jsonb; boss boolean := coalesce(public.is_admin(), false);
begin
  if not boss and jsonb_array_length(public.my_requests() -> 'kinds') = 0 then raise exception 'Only the Director.'; end if;
  if boss then
    for k in select * from private.request_kinds order by kind loop
      select coalesce(jsonb_agg(jsonb_build_object('kind', k.kind, 'label', k.label, 'paper', true, 'ask', k.ask, 'id', r.request_id, 'at', r.revision, 'no', r.request_no,
          'person', r.person, 'what', r.what, 'status', r.status, 'decided_at', r.decided_at, 'decided_by', r.decided_by, 'link', r.link,
          'printed', exists (select 1 from private.trx_codes t where t.kind = k.kind and t.record_id = r.request_id and t.revision = r.revision))), '[]')
        into x from (select * from private.request_rows(k.kind) q order by (q.status = 'waiting') desc, q.revision desc limit 300) r;
      o := o || x;
    end loop;
    -- decided on their own page
    select o || coalesce(jsonb_agg(jsonb_build_object('kind', n.kind, 'paper', false, 'id', n.request_id, 'at', n.revision, 'person', n.title, 'what', n.body, 'status', 'waiting', 'link', n.link)), '[]')
      into o from public.notification_requests() n where n.kind <> 'transfer' and not exists (select 1 from private.request_kinds q where q.kind = n.kind) and not exists (select 1 from private.request_areas() a where a.kind = n.kind);
    select o || coalesce(jsonb_agg(jsonb_build_object('kind', p.k, 'paper', false, 'id', p.id, 'at', p.at, 'no', p.no, 'person', p.who, 'what', p.what, 'status', 'waiting', 'link', p.link)), '[]') into o
      from (select 'correction' k, c.id, c.created_at at, c.request_no no, c.requested_by_name who, 'Correction of ' || coalesce(c.target_label, 'a record') what, 'changes' link from public.change_requests c where c.status = 'pending'
        union all select 'job', j.id, j.created_at, j.application_no, j.full_name, 'Job application' || coalesce(' · ' || j.position_title, ''), 'jobapp/' || j.id from public.job_applications j where j.status = 'submitted') p;
  end if;
  -- decided from the list
  select o || coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'label', a.label, 'paper', false, 'answer', true, 'id', r.id, 'at', r.at, 'no', r.no, 'person', r.who, 'what', r.what, 'details', r.details, 'status', 'waiting', 'link', case when boss then r.link end)), '[]')
    into o from private.open_requests() r join private.request_areas() a on a.kind = r.kind
   where boss or (r.by_id is distinct from auth.uid() and private.has_request(auth.uid(), r.kind, r.outlet_id));
  select o || coalesce(jsonb_agg(jsonb_build_object('kind', 'sale_edit', 'label', 'Store sales edits', 'paper', false, 'id', r.id, 'at', r.created_at, 'no', r.request_no, 'person', r.requested_by_name,
      'what', t.code || ' · Sales of ' || upper(to_char(r.sale_date, 'FMMonth DD YYYY')), 'details', jsonb_build_array(jsonb_build_array('Change', private.sale_edit_text(r.changes, r.previous)), jsonb_build_array('Reason', r.reason),
        jsonb_build_array('ID Card', case when r.scanned then 'VERIFIED' else 'NOT SCANNED' end), jsonb_build_array('Note', r.decision_note)),
      'status', r.status, 'decided_at', r.decided_at, 'decided_by', r.decided_by_name)), '[]')
    into o from (select * from public.sale_edits e where e.status <> 'waiting' and (boss or (private.has_request(auth.uid(), 'sale_edit', e.outlet_id) and e.requested_by is distinct from auth.uid())) order by e.decided_at desc limit 200) r join public.outlets t on t.id = r.outlet_id;
  return o;
end $$;

-- ---------- 4. the functions that were for the Director only ----------
create or replace function private.patch_316(p_fn regprocedure, variadic p text[]) returns void
language plpgsql set search_path = '' as $$
declare f text := replace(pg_get_functiondef(p_fn), chr(13), ''); g text := f; i int; -- a file pasted from Windows keeps chr(13) at every line end
begin
  p := array(select replace(x, chr(13), '') from unnest(p) with ordinality u(x, n) order by n);
  for i in 1 .. array_length(p, 1) by 2 loop
    if position(p[i + 1] in g) > 0 then continue; end if; -- done before
    if position(p[i] in g) = 0 then perform set_config('eo.bad_316', concat_ws(', ', nullif(current_setting('eo.bad_316', true), ''), p_fn::text || ' (' || (i + 1) / 2 || ')'), true); return; end if;
    g := replace(g, p[i], p[i + 1]);
  end loop;
  if g <> f then execute g; end if;
end $$;
-- the employee's print request: its message goes to the employees with the tick
create or replace function public.request_print(p_kind text, p_record uuid, p_label text) returns public.print_requests
language plpgsql security definer set search_path = '' as $$
declare r public.print_requests; me text;
begin
  if not public.is_active() then raise exception 'Not allowed'; end if;
  if p_kind not in ('invoice', 'payment', 'soa') then raise exception 'Unknown document'; end if;
  select * into r from public.print_requests where requested_by = auth.uid() and kind = p_kind and record_id = p_record and status = 'pending' limit 1;
  if found then return r; end if;
  me := (select full_name from public.profiles where id = auth.uid());
  insert into public.print_requests (kind, record_id, label, requested_by, requested_by_name)
  values (p_kind, p_record, left(coalesce(nullif(trim(p_label), ''), p_kind), 200), auth.uid(), me) returning * into r;
  perform private.request_tell('print', null, 'Print request: ' || r.label, coalesce(me, 'An employee') || ' asks to print / download ' || r.label, 'printreqs');
  return r;
end $$;
revoke execute on function public.request_print(text, uuid, text) from public, anon;
grant execute on function public.request_print(text, uuid, text) to authenticated;

do $$ begin
  perform set_config('eo.bad_316', '', true);
  perform private.patch_316('public.outlet_closure_decide(uuid,boolean)', 'if not public.is_admin() then', 'if not private.may_decide(''closure'', p_id) then');
  perform private.patch_316('public.decide_print(uuid,boolean)', 'if not public.is_admin() then', 'if not private.may_decide(''print'', p_id) then');
  perform private.patch_316('public.edit_request_decide(uuid,boolean,text)', 'if not public.is_admin() then', 'if not private.may_decide(''edit'', p_id) then',
    'perform public.save_collection(r.target_id, d);', 'insert into private.deciding (kind, record_id, by_id) values (''edit'', r.target_id, auth.uid());
    perform public.save_collection(r.target_id, d);
    delete from private.deciding where by_id = auth.uid();');
  perform private.patch_316('public.save_collection(uuid,jsonb)', 'p_id is not null and not public.is_admin()', 'p_id is not null and not private.deciding_now(''edit'', p_id) and not public.is_admin()');
  perform private.patch_316('private.save_collection_core(uuid,jsonb)', 'if not public.qc_can_write() then', 'if not (public.qc_can_write() or private.deciding_now(''edit'', p_id)) then',
    'if not public.is_admin() then', 'if not (public.is_admin() or private.deciding_now(''edit'', p_id)) then');
  -- the messages go to the employees with the tick
  perform private.patch_316('public.outlet_closure_request(uuid,date[],text)', 'perform public.notify_admins(', 'perform private.request_tell(''closure'', p_outlet, ');
  perform private.patch_316('public.edit_submit(text,uuid,jsonb,boolean)', 'perform public.notify_admins(', 'perform private.request_tell(''edit'', null, ');
  -- an approved edit: the Director is asked at 11:30 PM (CHANGED), no other message
  perform private.patch_316('public.outlet_sales_notify()', 'if public.is_admin() then return null; end if;', 'if public.is_admin() or private.deciding_now(''sale_edit'', new.id) then return null; end if;');
  -- the bell
  perform private.patch_316('public.notification_requests()',
    'where (select public.is_admin()) and c.status = ''pending''', 'where c.status = ''pending'' and private.comes_to_me(''closure'', c.outlet_id, c.requested_by)',
    'from public.edit_requests r where (select public.is_admin()) and r.status = ''pending''', 'from public.edit_requests r where r.status = ''pending'' and private.comes_to_me(''edit'', null, r.requested_by)
  union all
  select ''sale_edit'', s.id, s.created_at, o.code || '' · Sales edit '' || s.request_no,
    concat_ws('' · '', private.sale_edit_text(s.changes, s.previous), s.reason, s.requested_by_name), ''requests''
  from public.sale_edits s join public.outlets o on o.id = s.outlet_id where s.status = ''waiting'' and private.comes_to_me(''sale_edit'', s.outlet_id, s.requested_by)');
  perform private.patch_316('public.notification_decide(text,uuid,timestamptz,text,text)',
    'if not public.is_admin() then raise', 'if not (public.is_admin() or (p_kind in (''closure'', ''edit'', ''sale_edit'') and private.may_decide(p_kind, p_id))) then raise',
    'when ''edit'' then perform 1 from public.edit_requests where id = p_id for update;', 'when ''edit'' then perform 1 from public.edit_requests where id = p_id for update; when ''sale_edit'' then perform 1 from public.sale_edits where id = p_id for update;',
    'when ''edit'' then perform public.edit_request_decide(p_id, p_action = ''approve'', p_note);', 'when ''edit'' then perform public.edit_request_decide(p_id, p_action = ''approve'', p_note); when ''sale_edit'' then perform public.sale_edit_decide(p_id, p_action = ''approve'', p_note);');
  if current_setting('eo.bad_316', true) <> '' then raise exception 'Different on this server: %. Nothing was changed. Send this message to Claude.', current_setting('eo.bad_316', true); end if;
end $$;
drop function private.patch_316(regprocedure, text[]);


revoke execute on function private.has_request(uuid, text, uuid), private.request_people(text, uuid, uuid), private.director_wants(text), private.comes_to_me(text, uuid, uuid), private.request_tell(text, uuid, text, text, text),
  private.request_areas(), private.sale_edit_text(jsonb, jsonb), private.sale_edit_val(text, jsonb), private.open_requests(), private.may_decide(text, uuid), private.deciding_now(text, uuid) from public, anon, authenticated;
revoke execute on function public.sale_edit_request(uuid, jsonb, text, text), public.sale_edit_decide(uuid, boolean, text), public.request_answer(text, uuid, boolean, text), public.my_requests(),
  public.request_access_get(uuid), public.request_access_set(uuid, text, text[]), public.request_list() from public, anon;
grant execute on function public.sale_edit_request(uuid, jsonb, text, text), public.sale_edit_decide(uuid, boolean, text), public.request_answer(text, uuid, boolean, text), public.my_requests(),
  public.request_access_get(uuid), public.request_access_set(uuid, text, text[]), public.request_list() to authenticated;

do $$ begin if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if; end $$;
notify pgrst, 'reload schema';
select '316 OK - sales edits by request, ' || (select count(*) from private.request_access) || ' logins with request access' as result;
