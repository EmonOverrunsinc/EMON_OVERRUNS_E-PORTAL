-- 351 (3.99.861): EVERY PURCHASE ORDER NEEDS ITS DELIVERY PERSON. Asked by EMON HASAN on 2026-12-28.
-- * A purchase order (PO-…, the order of a customer) is delivered and completed only when it has a person assigned: an
--   employee who is VERIFIED (approved by the Director) and ACTIVE (not suspended, frozen or terminated), or a Director.
-- * A Director who delivers the order himself is chosen in the same list and saved on the order in the same way.
-- * Only the person assigned (signed in) or a Director sends the delivery; a paper opened without signing in can no longer.
--   The Director still approves what an employee sent, as before.
-- * Orders completed or cancelled before stay as they are. No saved record is changed.
-- Run it BEFORE the new portal version. Needs 140 and 249. Safe to run again.

do $$ begin
  if to_regprocedure('public.order_assign(uuid,uuid[])') is null then raise exception 'Run 140_order_delivery_assign.sql first, then this file again.'; end if;
  if to_regprocedure('public.person_name(text,text,text)') is null then raise exception 'Run 249_full_names_everywhere.sql first, then this file again.'; end if;
end $$;

-- 1. a Director may have no employee record: then the row keeps the login only
alter table public.order_assignees add column if not exists id uuid not null default gen_random_uuid();
do $$ begin
  if exists (select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = 'public.order_assignees'::regclass and i.indisprimary and a.attname = 'employee_id') then
    alter table public.order_assignees drop constraint order_assignees_pkey;
    alter table public.order_assignees add constraint order_assignees_pkey primary key (id);
  end if;
end $$;
alter table public.order_assignees alter column employee_id drop not null;
alter table public.order_assignees add column if not exists is_director boolean not null default false;
create unique index if not exists order_assignees_employee on public.order_assignees (order_id, employee_id) where employee_id is not null;
create unique index if not exists order_assignees_login on public.order_assignees (order_id, profile_id) where employee_id is null;
alter table public.order_assignees drop constraint if exists order_assignees_person;
alter table public.order_assignees add constraint order_assignees_person check (employee_id is not null or profile_id is not null);

-- 2. who can deliver today: the Directors, then the verified and active employees
create or replace function private.delivery_persons()
returns table (id uuid, employee_id uuid, profile_id uuid, full_name text, employee_no text, job_position text, work_location text, is_director boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce(e.id, p.id), e.id, p.id, coalesce(nullif(btrim(p.full_name), ''), 'DIRECTOR'), e.employee_no, 'DIRECTOR', e.work_location, true
    from public.profiles p
    left join lateral (select x.* from public.employees x where x.profile_id = p.id order by (x.status = 'active') desc, x.created_at limit 1) e on true
    where p.role = 'admin' and p.status = 'active'
  union all
  select e.id, e.id, e.profile_id, public.person_name(e.first_name, e.middle_name, e.last_name), e.employee_no, e.position, e.work_location, false
    from public.employees e
    where e.status = 'active' and coalesce(e.approval_status, 'approved') = 'approved' and e.frozen_at is null
      and not exists (select 1 from public.profiles p where p.id = e.profile_id and p.role = 'admin' and p.status = 'active');
$$;
revoke execute on function private.delivery_persons() from public;

drop function if exists public.delivery_people();
create function public.delivery_people() returns table (id uuid, full_name text, employee_no text, "position" text, work_location text, has_login boolean, is_director boolean)
language sql stable security definer set search_path = '' as $$
  select d.id, d.full_name, d.employee_no, d.job_position, d.work_location, d.profile_id is not null, d.is_director
  from private.delivery_persons() d
  where public.is_active() and (public.qc_can_write() or public.is_admin())
  order by d.is_director desc, (coalesce(d.work_location, '') ilike '%manila%') desc, d.full_name;
$$;
revoke execute on function public.delivery_people() from public, anon;
grant execute on function public.delivery_people() to authenticated;

-- 3. the persons of an order, and if each can still deliver (ok)
create or replace function private.order_persons(p_order uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', coalesce(a.employee_id, a.profile_id), 'full_name', a.full_name, 'employee_no', a.employee_no,
      'is_director', a.is_director, 'assigned_at', a.assigned_at, 'assigned_by_name', a.assigned_by_name,
      'ok', d.id is not null, 'mine', coalesce(a.profile_id = auth.uid(), false)) order by a.is_director desc, a.assigned_at, a.full_name), '[]'::jsonb)
    from public.order_assignees a
    left join private.delivery_persons() d on d.id = coalesce(a.employee_id, a.profile_id)
    where a.order_id = p_order;
$$;
revoke execute on function private.order_persons(uuid) from public;

create or replace function public.order_team(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.co_can_read(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return private.order_persons(p_order);
end $$;
revoke execute on function public.order_team(uuid) from public, anon;
grant execute on function public.order_team(uuid) to authenticated;

-- the same for the Complete Delivery page (opened by the secret code of the paper; the names are printed on that paper)
create or replace function public.delivery_team(p_no text, p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare o public.customer_orders;
begin
  o := public.co_by_paper(p_no, p_code);
  return jsonb_build_object('director', coalesce(public.is_admin(), false), 'team', private.order_persons(o.id));
end $$;
revoke execute on function public.delivery_team(text, text) from public;
grant execute on function public.delivery_team(text, text) to anon, authenticated;

-- 4. assign: the list replaces the one before; at least one person; each new one is told and written in the tracking
create or replace function public.order_assign(p_order uuid, p_employees uuid[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare o public.customer_orders; d record; me text; n integer := 0; want uuid[];
begin
  if not coalesce(public.is_active() and (public.qc_can_write() or public.is_admin()), false) then raise exception 'You cannot assign the delivery of an order.'; end if;
  select * into o from public.customer_orders where id = p_order for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('pending', 'approved') then raise exception 'Order % is %: its delivery cannot be assigned.', o.order_no, upper(o.status); end if;
  if o.delivery_request_at is not null and exists (select 1 from public.order_assignees a where a.order_id = p_order) then
    raise exception 'The delivery of order % was sent already: it waits for the Director''s approval.', o.order_no;
  end if;
  select coalesce(array_agg(distinct x), '{}') into want from unnest(p_employees) x where x is not null;
  if cardinality(want) = 0 then raise exception 'Choose who delivers order %: an employee or a Director.', o.order_no; end if;
  if (select count(*) from private.delivery_persons() p where p.id = any(want)) <> cardinality(want) then
    raise exception 'Only a verified and active employee, or a Director, can be assigned. Open the list again.';
  end if;
  me := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), '');
  delete from public.order_assignees a where a.order_id = p_order and not (coalesce(a.employee_id, a.profile_id) = any(want));
  for d in select * from private.delivery_persons() p where p.id = any(want) order by p.is_director desc, p.full_name loop
    n := n + 1;
    -- assigned before: only the login is made right (an employee who got a login later)
    update public.order_assignees a set profile_id = d.profile_id, is_director = d.is_director
      where a.order_id = p_order and coalesce(a.employee_id, a.profile_id) = d.id;
    if found then continue; end if;
    insert into public.order_assignees (order_id, employee_id, profile_id, employee_no, full_name, assigned_by_name, is_director)
    values (p_order, d.employee_id, d.profile_id, d.employee_no, left(d.full_name, 120), left(me, 120), d.is_director);
    insert into public.order_tracking (order_id, step, by_id, by_name, employee_id, employee_name)
    values (p_order, 'assigned', auth.uid(), left(me, 120), d.employee_id, left(d.full_name, 120));
    if d.profile_id is not null and d.profile_id is distinct from auth.uid() then
      perform public.notify_user(d.profile_id, 'Delivery assigned to you: ' || o.order_no,
        'Order ' || o.order_no || ' · ' || coalesce(o.total_boxes, 0) || ' box(es). Open Delivery on your dashboard.', 'dashboard');
    end if;
  end loop;
  return n;
end $$;
revoke execute on function public.order_assign(uuid, uuid[]) from public, anon;
grant execute on function public.order_assign(uuid, uuid[]) to authenticated;

-- 5. THE RULE, on the order itself, so no page and no function can go around it: a delivery is sent, and an order is
--    completed, only with its person
create or replace function private.order_needs_person() returns trigger
language plpgsql security definer set search_path = '' as $$
declare sent boolean := new.delivery_request_at is not null and old.delivery_request_at is null;
  done boolean := new.status = 'completed' and old.status is distinct from 'completed'; director boolean;
begin
  if not (sent or done) then return new; end if;
  if not exists (select 1 from public.order_assignees a where a.order_id = new.id) then
    raise exception 'Order % has no delivery person. Assign an employee or a Director first.', new.order_no;
  end if;
  -- a delivery sent before by its person can be approved, also when that person left in between
  if done and old.delivery_request_at is null or sent then
    if not exists (select 1 from public.order_assignees a join private.delivery_persons() d on d.id = coalesce(a.employee_id, a.profile_id) where a.order_id = new.id) then
      raise exception 'The person assigned to order % is not a verified and active employee now. Assign another one.', new.order_no;
    end if;
  end if;
  director := coalesce(public.is_admin(), false);
  if done and not director then
    raise exception 'Order % is completed by the Director, after the person assigned sends the delivery.', new.order_no;
  end if;
  if sent and not director and not exists (select 1 from public.order_assignees a join private.delivery_persons() d on d.id = coalesce(a.employee_id, a.profile_id)
      where a.order_id = new.id and a.profile_id = auth.uid()) then
    raise exception 'Only the person assigned to order % can send its delivery. Sign in with that login first.', new.order_no;
  end if;
  return new;
end $$;
revoke execute on function private.order_needs_person() from public;
drop trigger if exists order_needs_person on public.customer_orders;
create trigger order_needs_person before update of status, delivery_request_at on public.customer_orders
  for each row execute function private.order_needs_person();

notify pgrst, 'reload schema';

select case when to_regprocedure('public.order_team(uuid)') is not null and to_regprocedure('public.delivery_team(text,text)') is not null
    and exists (select 1 from pg_trigger where tgname = 'order_needs_person' and tgrelid = 'public.customer_orders'::regclass)
  then '351 OK - every purchase order needs its delivery person. Open orders without one: '
    || (select count(*) from public.customer_orders o where o.status in ('pending', 'approved') and not exists (select 1 from public.order_assignees a where a.order_id = o.id))
  else 'NOT READY - send this message to Claude' end as result;
