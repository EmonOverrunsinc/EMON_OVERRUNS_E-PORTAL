-- 3.99.646 / 3.99.649: THE DIRECTOR CHOOSES THE STORE ACCOUNT (one time), THEN IT IS LOCKED
-- The system no longer makes a store's account by itself: a new store starts with no Store Account.
-- The empty accounts the system made (update 234) are taken off their stores and closed (only when still empty:
-- no invoice, payment, purchase order or credit memo). An account that has records stays and is locked.
-- On a store's Store Account window the Director chooses one approved, active customer account that is not another
-- store's account. After that the Store Account is LOCKED: nobody can change it, and its name stays.
-- Needs 234. Safe to run again.

-- the lock allows this one change (made by shop_account_set only)
create or replace function public.outlets_customer_locked() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('eo.shop_relink', true), '') = 'on' then return new; end if;
  if old.customer_id is not null and new.customer_id is distinct from old.customer_id then
    raise exception 'The Store Account of % is locked and cannot be changed', old.code;
  end if;
  if old.customer_id is null and new.customer_id is not null and coalesce(current_setting('eo.shop_link', true), '') <> 'on' then
    raise exception 'The Store Account is set by the system or chosen by the Director';
  end if;
  return new;
end;
$$;
revoke execute on function public.outlets_customer_locked() from public, anon, authenticated;

-- is this the empty account the system made for the store?
create or replace function public.shop_account_is_blank(p_customer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.customer_events e where e.customer_id = p_customer and e.note like 'Shop account of % · made by the system')
    and not exists (select 1 from public.customer_invoices i where i.customer_id = p_customer)
    and not exists (select 1 from public.payments_received p where p.customer_id = p_customer)
    and not exists (select 1 from public.credit_memos m where m.customer_id = p_customer)
    and not exists (select 1 from public.customer_orders q where q.customer_id = p_customer);
$$;
revoke execute on function public.shop_account_is_blank(uuid) from public, anon;
grant execute on function public.shop_account_is_blank(uuid) to authenticated;

create or replace function public.shop_account_set(p_outlet uuid, p_customer uuid) returns uuid
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare
  o public.outlets;
  c public.customers;
  old_id uuid;
  who text := (select full_name from public.profiles where id = auth.uid());
begin
  if not public.is_admin() then raise exception 'Only the Director chooses the Store Account'; end if;
  select * into o from public.outlets where id = p_outlet for update;
  if o.id is null then raise exception 'Store not found'; end if;
  select * into c from public.customers where id = p_customer;
  if c.id is null then raise exception 'Customer account not found'; end if;
  if o.customer_id = c.id then return c.id; end if;
  if c.status <> 'active' then raise exception 'Choose an approved (active) customer account'; end if;
  if exists (select 1 from public.outlets x where x.customer_id = c.id and x.id <> o.id) then
    raise exception 'This account is already the Store Account of another store';
  end if;
  old_id := o.customer_id;
  if old_id is not null and not public.shop_account_is_blank(old_id) then
    raise exception 'The Store Account of % is locked and cannot be changed', o.code;
  end if;
  perform set_config('eo.shop_relink', 'on', true);
  update public.outlets set customer_id = c.id where id = o.id;
  perform set_config('eo.shop_relink', 'off', true);
  insert into public.customer_events (customer_id, action, note, actor, actor_name)
  values (c.id, 'store account', 'Chosen as the Store Account of ' || o.code || ' · locked', auth.uid(), who);
  if old_id is not null then -- the empty account the system made is not needed any more
    perform public.allow_record_change();
    update public.customers set status = 'closed', status_note = 'Not used: the Director chose another Store Account for ' || o.code
     where id = old_id;
    insert into public.customer_events (customer_id, action, note, actor, actor_name)
    values (old_id, 'closed', 'Not used: the Director chose another Store Account for ' || o.code, auth.uid(), who);
  end if;
  return c.id;
end;
$$;
revoke execute on function public.shop_account_set(uuid, uuid) from public, anon;
grant execute on function public.shop_account_set(uuid, uuid) to authenticated;

-- 3.99.649: no account made by itself for a new store
drop trigger if exists outlets_make_account on public.outlets;

-- 3.99.649: the empty accounts the system made are taken off their stores and closed
do $$
declare r record;
begin
  for r in select o.id, o.code, o.customer_id from public.outlets o
            where o.customer_id is not null and public.shop_account_is_blank(o.customer_id) order by o.code loop
    begin
      perform set_config('eo.shop_relink', 'on', true);
      update public.outlets set customer_id = null where id = r.id;
      perform set_config('eo.shop_relink', 'off', true);
      perform public.allow_record_change();
      update public.customers set status = 'closed', status_note = 'Not used: the Director chooses the Store Account of ' || r.code
       where id = r.customer_id and status <> 'closed';
      insert into public.customer_events (customer_id, action, note, actor_name)
      values (r.customer_id, 'closed', 'Not used: the Director chooses the Store Account of ' || r.code, 'E-PORTAL');
    exception when others then
      perform set_config('eo.shop_relink', 'off', true);
      raise warning 'The empty account of % was not taken off: %', r.code, sqlerrm;
    end;
  end loop;
end $$;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.shop_account_set(uuid, uuid)') is not null
    and not exists (select 1 from pg_trigger where tgname = 'outlets_make_account')
  then 'UPDATE 235 READY - stores start with no account; the Director chooses it once, then it is locked ('
       || (select count(*) from public.outlets where customer_id is null) || ' stores waiting for an account)'
  else 'NOT READY - send this message to Claude' end as result;
