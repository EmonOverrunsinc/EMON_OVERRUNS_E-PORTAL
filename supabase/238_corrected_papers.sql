-- 3.99.664: CORRECTED PAPERS, AND MAJOR CHANGES BY STAFF NEED THE DIRECTOR
--  * A paper shows a small CORRECTED mark at the top when MAJOR data of its record was changed after it was made
--    (an edit or an approved correction: the same). A change of only the date, a reference or a note is NOT counted.
--  * doc_version() also gives corrected_at: when the last major change was made
--  * Daily Sales Report: a change of the day's sales, expenses or cash out by the Director is now kept in the change log
--  * Employee details changed by the Director are kept in the change log (field names only, no private values)
--  * Collection Voucher: a MAJOR change by an employee (amount, received from, method, customer / employee) is not saved
--    at once: it is sent to the Director (notifications: Approve / Reject). It is saved only when the Director approves.
--    A change of only the date, the reference no or the note is saved at once, as before (the person who made it, 24 hours).
-- Needs 179 and 156. Safe to run again.

-- 1) which changes are MAJOR: every detail except dates, references, notes and bookkeeping
create schema if not exists private;
create or replace function private.edit_minor_key(k text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(k ~* '(^|_)date(_|$)|_at$|^(updated|edited|created|verified|printed)_|_by_name$|_by$|^edit_count$|(^|_)(ref|reference)(_no|_number)?$|^po_number$|(^|_)notes?(_|$)|(^|_)remarks?$', false);
$$;
create or replace function private.edit_is_major(p jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p) = 'object' and exists (select 1 from jsonb_object_keys(p) k where not private.edit_minor_key(k)), false);
$$;

-- 2) the change log keeps who asked for an approved change (filled by the approval below)
create or replace function private.rc_requested_by() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.requested_by_name is null then new.requested_by_name := nullif(current_setting('eo.requested_by', true), ''); end if;
  if new.request_no is null then new.request_no := nullif(current_setting('eo.request_no', true), ''); end if;
  return new;
end $$;
drop trigger if exists rc_requested_by on public.record_changes;
create trigger rc_requested_by before insert on public.record_changes for each row execute function private.rc_requested_by();

-- 3) Daily Sales Report: every change of the day's sales, expenses and cash out is kept (only the Director changes them)
create or replace function private.log_shop_edit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); ch jsonb := '{}'; pv jsonb := '{}'; k text;
begin
  if auth.uid() is null then return new; end if;
  for k in select key from jsonb_each(n) where key not in ('updated_at', 'edit_count') loop
    if (o -> k) is distinct from (n -> k) then ch := ch || jsonb_build_object(k, n -> k); pv := pv || jsonb_build_object(k, o -> k); end if;
  end loop;
  if ch <> '{}' then
    insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
    values (tg_table_name, new.id, 'edited', ch, pv, coalesce(n ->> 'sale_date', n ->> 'exp_date', ''), auth.uid(),
            (select full_name from public.profiles where id = auth.uid()));
  end if;
  return new;
end $$;
revoke execute on function private.log_shop_edit() from public, anon, authenticated;
drop trigger if exists log_shop_edit on public.outlet_sales;
create trigger log_shop_edit after update on public.outlet_sales for each row execute function private.log_shop_edit();
drop trigger if exists log_shop_edit on public.outlet_expenses;
create trigger log_shop_edit after update on public.outlet_expenses for each row execute function private.log_shop_edit();

-- a Daily Sales Report changed before this update (its paper already said CORRECTED) keeps its CORRECTED mark
insert into public.record_changes (target_table, target_id, action, changes, target_label, actor_name, created_at)
-- (outlet_sales may have no updated_at column: it is read from the row as JSON, so nothing breaks when it is missing)
select 'outlet_sales', s.id, 'edited', jsonb_build_object('sales', 'changed before the change log'), s.sale_date::text, 'BEFORE UPDATE 238', (to_jsonb(s) ->> 'updated_at')::timestamptz
  from public.outlet_sales s
 where (to_jsonb(s) ->> 'updated_at') is not null
   and date_trunc('minute', (to_jsonb(s) ->> 'updated_at')::timestamptz) <> date_trunc('minute', s.created_at)
   and not exists (select 1 from public.record_changes r where r.target_id = s.id);

-- 4) employee details changed by the Director: kept in the change log (the field names only; private values are not copied)
do $$
begin
  if to_regprocedure('private.director_edit_employee_core(uuid,jsonb)') is null and to_regprocedure('public.director_edit_employee(uuid,jsonb)') is not null then
    alter function public.director_edit_employee(uuid, jsonb) rename to director_edit_employee_core;
    alter function public.director_edit_employee_core(uuid, jsonb) set schema private;
  end if;
end $$;
revoke execute on function private.director_edit_employee_core(uuid, jsonb) from public, anon, authenticated;
create or replace function public.director_edit_employee(p_id uuid, p_changes jsonb) returns public.employees
language plpgsql security definer set search_path = '' as $$
declare o jsonb; e public.employees; n jsonb; ch jsonb := '{}'; k text;
begin
  select to_jsonb(x) into o from public.employees x where x.id = p_id;
  e := private.director_edit_employee_core(p_id, p_changes);
  n := to_jsonb(e);
  for k in select jsonb_object_keys(case when jsonb_typeof(p_changes) = 'object' then p_changes else '{}'::jsonb end) loop
    if (o -> k) is distinct from (n -> k) then ch := ch || jsonb_build_object(k, null); end if;
  end loop;
  if ch <> '{}' then
    insert into public.record_changes (target_table, target_id, action, changes, target_label, actor, actor_name)
    values ('employees', p_id, 'edited', ch, e.employee_no, auth.uid(), (select full_name from public.profiles where id = auth.uid()));
  end if;
  return e;
end $$;
revoke execute on function public.director_edit_employee(uuid, jsonb) from public, anon;
grant execute on function public.director_edit_employee(uuid, jsonb) to authenticated;

-- 5) the version of a record, and when it was last CORRECTED (a major change; a Daily Sales Report also counts its expenses)
create or replace function public.doc_version(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with ch as (
    select r.created_at, r.changes from public.record_changes r
     where r.action in ('correction', 'correction approved', 'edited', 'order changed')
       and (r.target_id = p_id or r.target_id in (select e.id from public.outlet_expenses e
              join public.outlet_sales s on s.outlet_id = e.outlet_id and s.sale_date = e.exp_date where s.id = p_id))
  ), corr as (select max(created_at) as at from ch where private.edit_is_major(changes))
  select case when auth.uid() is null then null
    when not public.is_staff() then jsonb_build_object('corrected_at', (select at from corr))
    else jsonb_build_object(
    'version', 1 + (select count(*) from public.record_changes r where r.target_id = p_id
                     and r.action in ('correction', 'correction approved', 'edited', 'order changed')),
    'revised_at', (select max(r.created_at) from public.record_changes r where r.target_id = p_id
                     and r.action in ('correction', 'correction approved', 'edited', 'order changed')),
    'printed', exists (select 1 from public.document_prints d where d.doc_id = p_id),
    'corrected_at', (select at from corr)) end;
$$;
revoke execute on function public.doc_version(uuid) from public, anon;
grant execute on function public.doc_version(uuid) to authenticated;

-- 6) changes waiting for the Director
create table if not exists public.edit_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text not null,
  kind text not null check (kind in ('collection')),
  target_id uuid not null,
  target_label text,
  title text not null,
  body text,
  link text,
  changes jsonb not null,
  previous jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by uuid references public.profiles(id) on delete set null default auth.uid(),
  requested_by_name text,
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text
);
create index if not exists edit_requests_target_idx on public.edit_requests (target_id, status);
create unique index if not exists edit_requests_one_pending on public.edit_requests (kind, target_id) where status = 'pending';
alter table public.edit_requests enable row level security;
revoke all on table public.edit_requests from anon, authenticated;
grant select on table public.edit_requests to authenticated;
drop policy if exists "er: read" on public.edit_requests;
create policy "er: read" on public.edit_requests for select to authenticated
  using ((select public.is_admin()) or requested_by = (select auth.uid()));

-- what an edit of a Collection Voucher changes ({"changes": new values, "previous": old values}), read the same way as the save
create or replace function private.cv_diff(o public.collection_vouchers, p_data jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare n jsonb; ch jsonb := '{}'; pv jsonb := '{}'; k text; who boolean := p_data ? 'customer_id' or p_data ? 'employee_id';
  mth text := case when p_data ->> 'method' in ('cash','bank','gcash','check','other') then p_data ->> 'method' else 'cash' end;
begin
  n := jsonb_build_object(
    'cv_date', coalesce(nullif(p_data ->> 'cv_date', '')::date, o.cv_date),
    'received_from', left(trim(coalesce(p_data ->> 'received_from', '')), 120),
    'amount', round(coalesce(nullif(p_data ->> 'amount', '')::numeric, 0), 2),
    'method', case when o.status = 'unpaid' then o.method else mth end,
    'reference_no', nullif(left(trim(coalesce(p_data ->> 'reference_no', '')), 60), ''),
    'note', nullif(left(trim(coalesce(p_data ->> 'note', '')), 300), ''),
    'customer_id', case when who then nullif(p_data ->> 'customer_id', '')::uuid else o.customer_id end,
    'employee_id', case when who then nullif(p_data ->> 'employee_id', '')::uuid else o.employee_id end);
  for k in select key from jsonb_each(n) loop
    if (to_jsonb(o) -> k) is distinct from (n -> k) then ch := ch || jsonb_build_object(k, n -> k); pv := pv || jsonb_build_object(k, to_jsonb(o) -> k); end if;
  end loop;
  return jsonb_build_object('changes', ch, 'previous', pv);
end $$;
revoke execute on function private.cv_diff(public.collection_vouchers, jsonb) from public, anon, authenticated;

-- a Collection Voucher: an employee cannot save a MAJOR change; it goes to the Director (the save itself is kept as it is)
do $$
begin
  if to_regprocedure('private.save_collection_core(uuid,jsonb)') is null and to_regprocedure('public.save_collection(uuid,jsonb)') is not null then
    alter function public.save_collection(uuid, jsonb) rename to save_collection_core;
    alter function public.save_collection_core(uuid, jsonb) set schema private;
  end if;
end $$;
revoke execute on function private.save_collection_core(uuid, jsonb) from public, anon, authenticated;
create or replace function public.save_collection(p_id uuid, p_data jsonb)
returns public.collection_vouchers language plpgsql security definer set search_path = '' as $$
declare o public.collection_vouchers;
begin
  if p_id is not null and not public.is_admin() then
    select * into o from public.collection_vouchers where id = p_id;
    if found and private.edit_is_major(private.cv_diff(o, p_data) -> 'changes') then
      raise exception 'This change (amount, received from, method or payer) needs the Director''s approval. Reload the E-Portal and save again to send it to the Director.';
    end if;
  end if;
  return private.save_collection_core(p_id, p_data);
end $$;
revoke execute on function public.save_collection(uuid, jsonb) from public, anon;
grant execute on function public.save_collection(uuid, jsonb) to authenticated;

-- the words of a change for the Director: "Amount: PHP 5,000.00 → PHP 4,500.00 · Received From: A → B"
create or replace function private.cv_change_text(ch jsonb, pv jsonb) returns text
language sql stable set search_path = '' as $$
  select string_agg(
    case k when 'cv_date' then 'Date' when 'received_from' then 'Received From' when 'amount' then 'Amount' when 'method' then 'Method'
      when 'reference_no' then 'Reference No' when 'note' then 'Note' when 'customer_id' then 'Customer' when 'employee_id' then 'Employee' else k end
    || ': ' || x.o || ' → ' || x.n, ' · ' order by array_position(array['amount','received_from','customer_id','employee_id','method','cv_date','reference_no','note'], k))
  from jsonb_object_keys(ch) k
  cross join lateral (
    select f.v as n, g.v as o from
      (select case when k = 'amount' then 'PHP ' || to_char((ch ->> k)::numeric, 'FM999,999,999,990.00')
         when k = 'customer_id' then coalesce((select coalesce(c.account_no || ' ', '') || upper(trim(concat_ws(' ', c.first_name, c.last_name))) from public.customers c where c.id = (ch ->> k)::uuid), '—')
         when k = 'employee_id' then coalesce((select upper(trim(concat_ws(' ', e.first_name, e.last_name))) from public.employees e where e.id = (ch ->> k)::uuid), '—')
         when k = 'method' then upper(ch ->> k) else coalesce(nullif(ch ->> k, ''), '—') end) f(v),
      (select case when k = 'amount' then 'PHP ' || to_char((pv ->> k)::numeric, 'FM999,999,999,990.00')
         when k = 'customer_id' then coalesce((select coalesce(c.account_no || ' ', '') || upper(trim(concat_ws(' ', c.first_name, c.last_name))) from public.customers c where c.id = (pv ->> k)::uuid), '—')
         when k = 'employee_id' then coalesce((select upper(trim(concat_ws(' ', e.first_name, e.last_name))) from public.employees e where e.id = (pv ->> k)::uuid), '—')
         when k = 'method' then upper(pv ->> k) else coalesce(nullif(pv ->> k, ''), '—') end) g(v)
  ) x;
$$;
revoke execute on function private.cv_change_text(jsonb, jsonb) from public, anon, authenticated;

-- an employee saves a change: saved at once when it is not major (and they may still change it), else sent to the Director.
-- p_send = false only checks: {"mode": "saved"} (done), {"mode": "none"} (nothing changed) or {"mode": "needs", "text": ...};
-- p_send = true sends it: {"mode": "sent", "no": ...}
create or replace function public.edit_submit(p_kind text, p_id uuid, p_data jsonb, p_send boolean default false) returns jsonb
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare o public.collection_vouchers; d jsonb; ch jsonb; pv jsonb; me text := (select full_name from public.profiles where id = auth.uid());
  no text; txt text; ttl text; cust uuid; emp uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if p_kind is distinct from 'collection' then raise exception 'Unknown record.'; end if;
  if not public.qc_can_write() then raise exception 'Not allowed'; end if;
  select * into o from public.collection_vouchers where id = p_id for update;
  if not found then raise exception 'Collection voucher not found'; end if;
  if coalesce(trim(p_data ->> 'received_from'), '') = '' then raise exception 'Write who the money was collected from'; end if;
  if coalesce(nullif(p_data ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Write the amount collected'; end if;
  cust := nullif(p_data ->> 'customer_id', '')::uuid; emp := nullif(p_data ->> 'employee_id', '')::uuid;
  if cust is not null and emp is not null then raise exception 'Choose a customer or an employee, not both'; end if;
  if cust is not null and not exists (select 1 from public.customers where id = cust) then raise exception 'Customer not found'; end if;
  if emp is not null and not exists (select 1 from public.employees where id = emp) then raise exception 'Employee not found'; end if;
  d := private.cv_diff(o, p_data); ch := d -> 'changes'; pv := d -> 'previous';
  if ch = '{}'::jsonb then return jsonb_build_object('mode', 'none'); end if;
  -- the Director, or a small change by the person who made it (24 hours): saved at once
  if public.is_admin() or (not private.edit_is_major(ch) and o.created_by = auth.uid() and o.created_at > now() - interval '24 hours') then
    perform public.save_collection(p_id, p_data);
    return jsonb_build_object('mode', 'saved');
  end if;
  if exists (select 1 from public.edit_requests where kind = p_kind and target_id = p_id and status = 'pending') then
    raise exception 'A change of % is already waiting for the Director''s approval.', o.cv_no;
  end if;
  txt := private.cv_change_text(ch, pv);
  if not coalesce(p_send, false) then return jsonb_build_object('mode', 'needs', 'text', txt, 'major', private.edit_is_major(ch)); end if;
  no := 'CHG-' || to_char(now(), 'YYYYMM') || '-' || lpad(public.next_counter('CHG' || to_char(now(), 'YYYYMM'))::text, 3, '0');
  ttl := 'Change to approve · ' || o.cv_no;
  insert into public.edit_requests (request_no, kind, target_id, target_label, title, body, link, changes, previous, requested_by, requested_by_name)
  values (no, p_kind, p_id, o.cv_no, ttl, txt || ' · by ' || coalesce(me, 'an employee'), 'collection/' || p_id, ch, pv, auth.uid(), me);
  perform public.notify_admins(ttl, txt || ' · by ' || coalesce(me, 'an employee'), 'collection/' || p_id);
  return jsonb_build_object('mode', 'sent', 'no', no);
end $$;
revoke execute on function public.edit_submit(text, uuid, jsonb, boolean) from public, anon;
grant execute on function public.edit_submit(text, uuid, jsonb, boolean) to authenticated;

-- the Director approves (the change is saved now, as the Director's change) or rejects it; the employee is told
create or replace function public.edit_request_decide(p_id uuid, p_ok boolean, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.edit_requests; v public.collection_vouchers; d jsonb; k text; val jsonb; me text := (select full_name from public.profiles where id = auth.uid());
begin
  if not public.is_admin() then raise exception 'Only the Director decides this request.'; end if;
  select * into r from public.edit_requests where id = p_id for update;
  if not found or r.status <> 'pending' then return 'resolved'; end if;
  if coalesce(p_ok, false) and r.kind = 'collection' then
    select * into v from public.collection_vouchers where id = r.target_id;
    if not found then raise exception 'Collection voucher % no longer exists.', r.target_label; end if;
    d := jsonb_build_object('cv_date', v.cv_date, 'received_from', v.received_from, 'amount', v.amount, 'method', v.method,
      'reference_no', coalesce(v.reference_no, ''), 'note', coalesce(v.note, ''));
    if r.changes ? 'customer_id' or r.changes ? 'employee_id' then
      d := d || jsonb_build_object('customer_id', coalesce(v.customer_id::text, ''), 'employee_id', coalesce(v.employee_id::text, ''));
    end if;
    for k, val in select key, value from jsonb_each(r.changes) loop
      d := d || jsonb_build_object(k, case when jsonb_typeof(val) = 'null' then to_jsonb(''::text) else val end);
    end loop;
    perform set_config('eo.requested_by', coalesce(r.requested_by_name, ''), true);
    perform set_config('eo.request_no', r.request_no, true);
    perform public.save_collection(r.target_id, d);
    perform set_config('eo.requested_by', '', true);
    perform set_config('eo.request_no', '', true);
  end if;
  update public.edit_requests set status = case when coalesce(p_ok, false) then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_by_name = me, decided_at = now(), decision_note = nullif(left(trim(coalesce(p_note, '')), 300), '')
  where id = p_id;
  update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now()) where n.title = r.title and n.link = r.link;
  perform public.notify_user(r.requested_by, case when coalesce(p_ok, false) then 'Change approved · ' else 'Change not approved · ' end || r.target_label,
    coalesce(r.body, '') || coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), ''), r.link);
  return 'ok';
end $$;
revoke execute on function public.edit_request_decide(uuid, boolean, text) from public, anon;
grant execute on function public.edit_request_decide(uuid, boolean, text) to authenticated;

-- 7) the Director's notifications: the changes waiting show with Approve / Reject (156, with the new kind 'edit')
create or replace function public.notification_requests()
returns table (kind text, request_id uuid, revision timestamptz, title text, body text, link text)
language sql stable security definer set search_path = '' as $$
  select 'device', d.id, d.first_seen, 'New device waiting for approval',
    concat_ws(' · ', coalesce(nullif(p.full_name, ''), p.email), coalesce(nullif(d.name, ''), 'Unknown device')), 'devices'
  from public.user_devices d join public.profiles p on p.id = d.user_id
  where (select public.is_admin()) and d.status = 'pending'
  union all
  select 'closure', c.id, c.created_at, o.code || ' · Non-working day request',
    concat_ws(' · ', c.day::text, c.reason, c.requested_by_name), 'outlet/' || c.outlet_id
  from public.outlet_closures c join public.outlets o on o.id = c.outlet_id
  where (select public.is_admin()) and c.status = 'pending'
  union all
  select 'customer', o.id, o.updated_at, 'Customer order ' || o.order_no || ' to review', null, 'custorder/' || o.id
  from public.customer_orders o where (select public.is_admin()) and o.status = 'pending'
  union all
  select 'purchase', p.id, coalesce(p.updated_at, p.created_at), 'Purchase order ' || p.po_no || ' to review', p.lot_name, 'po/' || p.id
  from public.purchase_orders p where (select public.is_admin()) and p.status = 'pending'
  union all
  select 'insurance', i.id, coalesce(i.proof_at, i.created_at), 'Insurance ' || i.ins_no || ' payment to review', 'Order ' || i.order_no, 'insurance/' || i.id
  from public.order_insurance i where (select public.is_admin()) and i.status = 'review'
  union all
  select 'edit', r.id, r.created_at, r.title, r.body, r.link
  from public.edit_requests r where (select public.is_admin()) and r.status = 'pending'
  union all
  select 'transfer', t.id, t.moved_at, 'You now work at ' || split_part(t.to_place, ' · ', 1),
    'Your workplace: ' || t.to_place, null
  from (
    select x.* from public.employee_transfers x
    where x.employee_id = public.notification_employee()
    order by x.moved_at desc, x.id desc limit 1
  ) t
  where t.accepted_at is null and t.moved_by is not null;
$$;
revoke execute on function public.notification_requests() from public, anon, authenticated;

create or replace function public.notification_inbox(p_history integer default 150, p_days integer default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with own as not materialized (
    select n.* from public.notifications n where n.user_id = auth.uid()
      and (select public.is_active()) and (n.link is null or n.link not like 'chat/%')
  ), requests as materialized (
    select * from public.notification_requests()
  ), pending as materialized (
    select r.*, n.id as note_id
    from requests r
    left join lateral (
      select o.id from own o
      where (r.kind = 'device' and o.device_request_id = r.request_id
        and o.created_at = r.revision and o.link = r.link)
      or (o.title = r.title and (
        (r.kind = 'transfer' and o.created_at = r.revision)
        or (r.kind in ('customer', 'purchase', 'edit') and o.link = r.link)
        or (r.kind = 'insurance' and o.link = r.link and o.created_at = r.revision)
      ))
      order by o.id desc limit 1
    ) n on true
    where p_history >= 0
  ), history as (
    select o.* from own o
    where (p_days is null or o.created_at >= now() - make_interval(days => p_days))
      and not exists (select 1 from pending p where p.note_id = o.id)
    order by o.created_at desc, o.id desc limit greatest(0, least(p_history, 300))
  ), rows as (
    select to_jsonb(h) as item, h.created_at from history h
    union all
    select case when o.id is not null then to_jsonb(o) else jsonb_build_object(
      'id', p.kind || '/' || p.request_id, 'title', p.title, 'body', p.body,
      'link', p.link, 'created_at', p.revision, 'is_read', true) end
      || jsonb_build_object('request', jsonb_build_object('kind', p.kind, 'id', p.request_id, 'revision', p.revision)),
      coalesce(o.created_at, p.revision)
    from pending p left join own o on o.id = p.note_id
  )
  select jsonb_build_object(
    'pending', (select count(*) from requests),
    'rows', coalesce((select jsonb_agg(item order by (item ? 'request') desc, created_at desc, item->>'id' desc) from rows), '[]'::jsonb)
  );
$$;
revoke execute on function public.notification_inbox(integer, integer) from public, anon;
grant execute on function public.notification_inbox(integer, integer) to authenticated;

create or replace function public.notification_decide(
  p_kind text, p_id uuid, p_revision timestamptz, p_action text, p_note text default null
) returns text
language plpgsql security definer set search_path = '' as $$
declare emp uuid; t public.employee_transfers; r record;
begin
  if p_kind = 'transfer' then
    if p_action is distinct from 'approve' then raise exception 'Unknown action.'; end if;
    emp := public.notification_employee();
    if emp is null then raise exception 'Your active login must be linked to one employee profile.'; end if;
    perform 1 from public.employees where id = emp and profile_id = auth.uid() for update;
    if not found then return 'resolved'; end if;
    perform 1 from public.employee_transfers where id = p_id and employee_id = emp for update;
  else
    if not public.is_admin() then raise exception 'Only the Director decides this request.'; end if;
    if p_action is null or p_action not in ('approve', 'reject') then raise exception 'Unknown action.'; end if;
    case p_kind
      when 'device' then perform 1 from public.user_devices where id = p_id for update;
      when 'closure' then perform 1 from public.outlet_closures where id = p_id for update;
      when 'customer' then perform 1 from public.customer_orders where id = p_id for update;
      when 'purchase' then perform 1 from public.purchase_orders where id = p_id for update;
      when 'insurance' then perform 1 from public.order_insurance where id = p_id for update;
      when 'edit' then perform 1 from public.edit_requests where id = p_id for update;
      else raise exception 'Unknown request.';
    end case;
  end if;
  select * into r from public.notification_requests() q
  where q.kind = p_kind and q.request_id = p_id and q.revision = p_revision;
  if not found then return 'resolved'; end if;

  case p_kind
    when 'device' then perform public.device_decide(p_id, case p_action when 'approve' then 'approve' else 'block' end);
    when 'closure' then perform public.outlet_closure_decide(p_id, p_action = 'approve');
    when 'customer' then perform public.decide_customer_order(p_id, case p_action when 'approve' then 'approve' else 'cancel' end);
    when 'purchase' then perform public.decide_purchase_order(p_id, case p_action when 'approve' then 'approve' else 'cancel' end);
    when 'insurance' then perform public.decide_insurance(p_id, p_action, p_note);
    when 'edit' then perform public.edit_request_decide(p_id, p_action = 'approve', p_note);
    when 'transfer' then
      update public.employee_transfers set accepted_at = now() where id = p_id returning * into t;
      perform public.notify_admins(
        (select trim(concat_ws(' ', e.first_name, e.last_name)) from public.employees e where e.id = emp) || ' accepted the transfer',
        'READ & ACCEPTED · ' || split_part(t.to_place, ' · ', 1)
          || coalesce(' · ' || (select e.employee_no from public.employees e where e.id = emp), ''), 'employee/' || emp);
  end case;

  update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now())
  where (p_kind = 'device' and n.device_request_id = p_id
    and n.created_at = p_revision and n.link = r.link)
  or (n.title = r.title and (
    (p_kind = 'transfer' and n.user_id = auth.uid() and n.created_at = p_revision)
    or (p_kind in ('customer', 'purchase', 'edit') and n.link = r.link)
    or (p_kind = 'insurance' and n.link = r.link and n.created_at = p_revision)
  ));
  return 'ok';
end $$;
revoke execute on function public.notification_decide(text, uuid, timestamptz, text, text) from public, anon;
grant execute on function public.notification_decide(text, uuid, timestamptz, text, text) to authenticated;

notify pgrst, 'reload schema';

select 'UPDATE 238 READY - corrected papers; an employee''s major change waits for the Director'
  || case when to_regprocedure('private.save_collection_core(uuid,jsonb)') is null then ' (CHECK: voucher save not found)' else '' end as result;
