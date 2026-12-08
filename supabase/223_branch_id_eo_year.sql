-- 3.99.587: THE BRANCH ID IS 6 LETTERS / NUMBERS: EO + the year the shop opened (2 digits) + the system serial (2 digits).
--   SHOP-1 = EO2301 · SHOP-2 = EO2602 · the next shop made in 2026 = EO2603, one made in 2027 = EO2704 …
-- Made by the system when the shop is made, never changed after (the lock of 124 stays). Needs 124. Safe to run again.

-- a new Branch ID: EO + this year + the next serial (after the highest serial in use)
create or replace function public.new_branch_id() returns text
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare n int; v text;
begin
  select coalesce(max((substring(o.branch_id from '^EO[0-9]{2}([0-9]{2,})$'))::int), 0) + 1 into n from public.outlets o;
  loop
    v := 'EO' || to_char(now(), 'YY') || lpad(n::text, 2, '0');
    exit when not exists (select 1 from public.outlets o where o.branch_id = v);
    n := n + 1;
  end loop;
  return v;
end $$;
revoke execute on function public.new_branch_id() from public, anon, authenticated;

-- the shops made before get the new Branch ID now (the lock is switched off for this one change only)
do $$
declare r record; n int;
begin
  alter table public.outlets disable trigger outlets_branch_id;
  -- 1. the old ones out of the way (the unique index)
  update public.outlets set branch_id = null where branch_id is not null and branch_id !~ '^EO[0-9]{4,}$';
  -- 2. SHOP-1 and SHOP-2 as the Director asked
  update public.outlets set branch_id = 'EO2301' where upper(regexp_replace(code, '[^A-Za-z0-9]', '', 'g')) = 'SHOP1' and branch_id is distinct from 'EO2301'
    and not exists (select 1 from public.outlets x where x.branch_id = 'EO2301');
  update public.outlets set branch_id = 'EO2602' where upper(regexp_replace(code, '[^A-Za-z0-9]', '', 'g')) = 'SHOP2' and branch_id is distinct from 'EO2602'
    and not exists (select 1 from public.outlets x where x.branch_id = 'EO2602');
  -- 3. every other shop, oldest first: the year it was made + the next serial
  select coalesce(max((substring(branch_id from '^EO[0-9]{2}([0-9]{2,})$'))::int), 0) into n from public.outlets;
  for r in select id, created_at from public.outlets where branch_id is null order by created_at, code loop
    n := n + 1;
    update public.outlets set branch_id = 'EO' || to_char(r.created_at at time zone 'Asia/Manila', 'YY') || lpad(n::text, 2, '0') where id = r.id;
  end loop;
  alter table public.outlets enable trigger outlets_branch_id;
end $$;

notify pgrst, 'reload schema';

select code || ' = ' || branch_id as result from public.outlets order by code;
