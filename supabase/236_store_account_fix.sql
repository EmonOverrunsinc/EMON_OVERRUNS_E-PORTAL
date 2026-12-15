-- 3.99.655: TAKE EMON HASAN'S ACCOUNT OFF THE TAGUIG AND NOVALICHES STORES
-- EMON HASAN's customer account was set as the Store Account of the Taguig and Novaliches stores. This takes it off
-- those two stores only (the account itself, its invoices and payments stay as they are). The two stores then have
-- no Store Account: open each store > Store Account > Choose Store Account, and choose the right account (locked).
-- At the end it lists every store with its Store Account now.
-- Needs 235. Safe to run again.

do $$
declare r record;
begin
  for r in
    select o.id, o.code, c.id as cid
      from public.outlets o
      join public.customers c on c.id = o.customer_id
     where (o.name ilike '%TAGUIG%' or o.name ilike '%NOVALICHES%' or o.address ilike '%TAGUIG%' or o.address ilike '%NOVALICHES%')
       and concat_ws(' ', c.first_name, c.middle_name, c.last_name) ilike '%EMON%HASAN%'
  loop
    perform set_config('eo.shop_relink', 'on', true);
    update public.outlets set customer_id = null where id = r.id;
    perform set_config('eo.shop_relink', 'off', true);
    insert into public.customer_events (customer_id, action, note, actor_name)
    values (r.cid, 'store account', 'Taken off the store ' || r.code || ' (not its Store Account)', 'E-PORTAL');
    raise notice 'EMON HASAN''s account taken off %', r.code;
  end loop;
end $$;

notify pgrst, 'reload schema';

-- every store and its Store Account now
select o.code as store, o.name as store_name,
       coalesce(concat_ws(' ', c.first_name, c.middle_name, c.last_name), '— none (choose it on the store page) —') as store_account,
       c.account_no
  from public.outlets o
  left join public.customers c on c.id = o.customer_id
 order by o.code;
