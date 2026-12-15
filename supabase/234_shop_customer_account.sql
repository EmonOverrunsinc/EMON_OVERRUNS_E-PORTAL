-- 3.99.642: EVERY SHOP HAS ITS OWN CUSTOMER ACCOUNT (the Stock Book is no longer used)
-- When a shop is made, the system makes its customer account by itself (SHOP <SHOP NAME>, already approved, with its
-- account no) and links it to the shop. The link is LOCKED: nobody can change it or link another account, and the
-- account's name cannot be changed. While the shop is open its account cannot be suspended, closed or rejected.
-- The shop's invoices, purchase orders, payments and statement are read from this account (the shop page shows them).
-- Shops that have no account yet get one now. A shop that already has an account keeps it.
-- Needs 109 and 228. Safe to run again.

alter table public.outlets add column if not exists customer_id uuid references public.customers(id) on delete set null;
do $$ begin
  create unique index if not exists outlets_customer_once on public.outlets (customer_id) where customer_id is not null;
exception when unique_violation then raise warning 'Two shops have the same customer account: fix that first, then run this again';
end $$;

-- ---------- 1. make a shop's account (the Director, or the system) ----------
create or replace function public.shop_account_make(p_outlet uuid) returns uuid
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare
  o public.outlets;
  cid uuid := gen_random_uuid();
  nm text;
  who text := (select full_name from public.profiles where id = auth.uid());
begin
  if not (public.is_admin() or coalesce(current_setting('eo.shop_account', true), '') = 'on') then
    raise exception 'Only the Director can make a shop account';
  end if;
  select * into o from public.outlets where id = p_outlet for update;
  if o.id is null then raise exception 'Shop not found'; end if;
  if o.customer_id is not null then return o.customer_id; end if;
  nm := upper(coalesce(nullif(btrim(o.name), ''), o.code));
  insert into public.customers (id, first_name, last_name, no_middle_name, address, location_check, address_verified,
                                business_name, application_date)
  values (cid, 'SHOP', nm, true, upper(coalesce(nullif(btrim(o.address), ''), 'METRO MANILA')), 'no_need', false,
          'EMON OVERRUNS ' || upper(o.code), current_date);
  perform public.allow_record_change();
  update public.customers set status = 'active', reviewed_by = auth.uid(), reviewed_at = now() where id = cid;
  insert into public.customer_events (customer_id, action, note, actor, actor_name)
  values (cid, 'approved', 'Shop account of ' || o.code || ' · made by the system', auth.uid(), coalesce(who, 'E-PORTAL'));
  -- no "new application" message: the account is approved already
  begin
    delete from public.notifications where link = 'customer/' || cid;
  exception when others then null;
  end;
  perform set_config('eo.shop_link', 'on', true);
  update public.outlets set customer_id = cid where id = o.id;
  perform set_config('eo.shop_link', 'off', true);
  return cid;
end;
$$;
revoke execute on function public.shop_account_make(uuid) from public, anon;
grant execute on function public.shop_account_make(uuid) to authenticated;

-- ---------- 2. a new shop gets its account by itself ----------
create or replace function public.outlets_make_account() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.customer_id is null then
    begin
      perform set_config('eo.shop_account', 'on', true);
      perform public.shop_account_make(new.id);
      perform set_config('eo.shop_account', 'off', true);
    exception when others then
      perform set_config('eo.shop_account', 'off', true);
      raise warning 'The shop account of % was not made: %', new.code, sqlerrm; -- the shop is still saved
    end;
  end if;
  return null;
end;
$$;
revoke execute on function public.outlets_make_account() from public, anon, authenticated;
drop trigger if exists outlets_make_account on public.outlets;
create trigger outlets_make_account after insert on public.outlets for each row execute function public.outlets_make_account();

-- ---------- 3. the link is locked ----------
create or replace function public.outlets_customer_locked() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.customer_id is not null and new.customer_id is distinct from old.customer_id then
    raise exception 'The customer account of % is locked to the shop and cannot be changed', old.code;
  end if;
  if old.customer_id is null and new.customer_id is not null and coalesce(current_setting('eo.shop_link', true), '') <> 'on' then
    raise exception 'The shop account is made by the system';
  end if;
  return new;
end;
$$;
revoke execute on function public.outlets_customer_locked() from public, anon, authenticated;
drop trigger if exists outlets_customer_locked on public.outlets;
create trigger outlets_customer_locked before update of customer_id on public.outlets for each row execute function public.outlets_customer_locked();

-- the account of an open shop: its name stays, and it is not suspended, closed or rejected
create or replace function public.customers_shop_locked() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o public.outlets;
begin
  select * into o from public.outlets where customer_id = old.id limit 1;
  if o.id is null then return new; end if;
  if new.status is distinct from old.status and new.status in ('suspended', 'closed', 'rejected') and o.status <> 'closed' then
    raise exception 'This is the customer account of the shop %. It is locked to the shop: close the shop first.', o.code;
  end if;
  if (new.first_name, new.last_name) is distinct from (old.first_name, old.last_name) then
    raise exception 'This is the customer account of the shop %. Its name is locked.', o.code;
  end if;
  return new;
end;
$$;
revoke execute on function public.customers_shop_locked() from public, anon, authenticated;
drop trigger if exists customers_shop_locked on public.customers;
create trigger customers_shop_locked before update of status, first_name, last_name on public.customers
  for each row execute function public.customers_shop_locked();

-- ---------- 4. every shop without an account gets one now ----------
do $$
declare r record;
begin
  perform set_config('eo.shop_account', 'on', true);
  for r in select id, code from public.outlets where customer_id is null order by code loop
    begin
      perform public.shop_account_make(r.id);
    exception when others then raise warning 'The shop account of % was not made: %', r.code, sqlerrm;
    end;
  end loop;
  perform set_config('eo.shop_account', 'off', true);
end $$;

notify pgrst, 'reload schema';

select case when not exists (select 1 from public.outlets where customer_id is null)
    and exists (select 1 from pg_trigger where tgname = 'outlets_make_account')
  then 'UPDATE 234 READY - every shop has its own customer account (' || (select count(*) from public.outlets) || ' shops)'
  else 'NOT READY - send this message to Claude' end as result;
