-- 3.99.435: A UID FOR EVERY CUSTOMER AND EVERY EMPLOYEE
--  * customers: C-UID 4827-1593-0264 · employees: E-UID 7316-0482-5591 (12 random digits)
--  * given at once to everyone who has none, and to every new customer and employee
--  * it never changes, and a UID is never given twice (also after a delete): the register of UIDs is kept forever
--  * uid_find(): the top search finds the person from the UID written any way (C-UID 4827-1593-0264, cuid482715930264,
--    482715930264)
-- Safe to run again.

create table if not exists public.person_uids (
  uid text primary key,
  kind text not null check (kind in ('customer', 'employee')),
  person_id uuid not null,
  created_at timestamptz not null default now()
);
create unique index if not exists person_uids_person_idx on public.person_uids(kind, person_id);
alter table public.person_uids enable row level security;
revoke all on table public.person_uids from anon, authenticated;
drop trigger if exists keep_log_row on public.person_uids;
create trigger keep_log_row before update or delete on public.person_uids for each row execute function public.keep_log_row();

alter table public.customers add column if not exists uid text;
alter table public.employees add column if not exists uid text;
create unique index if not exists customers_uid_uq on public.customers(uid) where uid is not null;
create unique index if not exists employees_uid_uq on public.employees(uid) where uid is not null;

-- a new UID: C-UID / E-UID and 12 random digits in 3 groups, written in the register (never twice)
create or replace function private.new_uid(p_kind text, p_person uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare d text; u text; tries int := 0;
begin
  select uid into u from public.person_uids where kind = p_kind and person_id = p_person;
  if u is not null then return u; end if;
  loop
    tries := tries + 1;
    d := lpad((floor(random() * 1e12))::bigint::text, 12, '0');
    continue when left(d, 1) = '0';
    u := case when p_kind = 'customer' then 'C' else 'E' end || '-UID ' || substr(d, 1, 4) || '-' || substr(d, 5, 4) || '-' || substr(d, 9, 4);
    begin
      insert into public.person_uids (uid, kind, person_id) values (u, p_kind, p_person);
      return u;
    exception when unique_violation then
      if tries > 50 then raise exception 'Could not make a UID'; end if;
    end;
  end loop;
end $$;
revoke execute on function private.new_uid(text, uuid) from public, anon, authenticated;

-- given when the person is made, and never changed
create or replace function public.keep_person_uid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text := case when tg_table_name = 'customers' then 'customer' else 'employee' end;
begin
  if tg_op = 'UPDATE' and old.uid is not null then
    new.uid := old.uid;
  elsif new.uid is null then
    new.uid := private.new_uid(k, new.id);
  end if;
  return new;
end $$;
revoke execute on function public.keep_person_uid() from public, anon, authenticated;
drop trigger if exists keep_person_uid on public.customers;
create trigger keep_person_uid before insert or update of uid on public.customers for each row execute function public.keep_person_uid();
drop trigger if exists keep_person_uid on public.employees;
create trigger keep_person_uid before insert or update of uid on public.employees for each row execute function public.keep_person_uid();

-- everyone who has no UID yet gets one now (saved records may be locked: the change is allowed for this only)
do $$
declare r record; n int := 0;
begin
  perform public.allow_record_change();
  for r in select id from public.customers where uid is null loop
    update public.customers set uid = private.new_uid('customer', r.id) where id = r.id; n := n + 1;
  end loop;
  for r in select id from public.employees where uid is null loop
    update public.employees set uid = private.new_uid('employee', r.id) where id = r.id; n := n + 1;
  end loop;
  perform set_config('eo.allow_change', '', true);
  raise notice '183: % UID(s) given', n;
end $$;

-- the top search: the person from a UID written any way (staff only; the page itself still checks who may open it)
create or replace function public.uid_find(p_q text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with q as (select right(regexp_replace(coalesce(p_q, ''), '\D', '', 'g'), 12) as d,
                    upper(left(regexp_replace(coalesce(p_q, ''), '[^A-Za-z]', '', 'g'), 1)) as k)
  select case when not public.is_staff() or length((select d from q)) <> 12 then null else (
    select jsonb_build_object('kind', u.kind, 'id', u.person_id, 'uid', u.uid)
      from public.person_uids u, q
     where regexp_replace(u.uid, '\D', '', 'g') = q.d and (q.k not in ('C', 'E') or left(u.uid, 1) = q.k)
     limit 1) end;
$$;
revoke execute on function public.uid_find(text) from public, anon;
grant execute on function public.uid_find(text) to authenticated;

notify pgrst, 'reload schema';
select '183 OK - UIDs: ' || (select count(*) from public.customers where uid is not null) || ' customers, '
       || (select count(*) from public.employees where uid is not null) || ' employees' as result;
