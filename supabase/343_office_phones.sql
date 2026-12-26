-- =====================================================================
-- 343: OFFICE PHONES (EMON HASAN). Safe to run again.
-- The short numbers of the office phones (101, 102, 103 ...) and the address of the Ubuntu PC that connects them, so the
-- BMS can show a Call button that opens Linphone with the right number.
--  * the Director writes the list (Settings > Office Phones); every active employee can read it to call
--  * NO password of a phone is kept here: the passwords are only on the Ubuntu PC (sudo emon-phone cards)
-- New private tables only: no saved record is changed.
-- =====================================================================
begin;

create table if not exists private.office_phone_server (
  id boolean primary key default true check (id),
  address text not null default '',
  updated_at timestamptz not null default now(), updated_by uuid
);
create table if not exists private.office_phones (
  number text primary key check (number ~ '^[1-9][0-9]{2}$' and number <> '600'), -- 600 is the sound test
  name text not null check (btrim(name) <> ''),
  profile_id uuid unique references public.profiles (id) on delete set null -- empty: a phone of a place (OFFICE, WAREHOUSE)
);
alter table private.office_phone_server enable row level security;
alter table private.office_phones enable row level security;
revoke all on private.office_phone_server, private.office_phones from public, anon, authenticated;

-- the first list is the one the Ubuntu PC starts with; the Director's own login gets 101
do $$ begin
  if not exists (select 1 from private.office_phone_server) then
    insert into private.office_phone_server (address) values ('');
    insert into private.office_phones (number, name, profile_id) values
      ('101', 'EMON HASAN', (select p.id from public.profiles p where p.role = 'admin' and p.status = 'active' and upper(p.full_name) like '%EMON%HASAN%' order by p.created_at limit 1)),
      ('102', 'OFFICE', null), ('103', 'WAREHOUSE', null) on conflict do nothing;
  end if;
end $$;

create or replace function public.office_phones() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when public.is_staff() and public.known_device() then jsonb_build_object(
    'address', coalesce((select s.address from private.office_phone_server s), ''),
    'phones', coalesce((select jsonb_agg(jsonb_build_object('number', o.number, 'name', o.name, 'profile_id', o.profile_id) order by o.number) from private.office_phones o), '[]'::jsonb)) end;
$$;

-- the whole list is saved at once: what is not in it is removed
create or replace function public.office_phones_save(p_address text, p_phones jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a text := btrim(coalesce(p_address, '')); r record; n int := 0;
begin
  if not public.is_admin() or not public.known_device() then raise exception 'Only the Director changes the office phones.'; end if;
  -- an address of the office network only (10.x, 172.16-31.x, 192.168.x): the phones are never reached over the internet
  if a <> '' and a !~ '^(10(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}|172\.(1[6-9]|2\d|3[01])(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2}|192\.168(\.(25[0-5]|2[0-4]\d|1?\d?\d)){2})$' then
    raise exception 'Type the address of the Ubuntu PC in the office network, for example 192.168.1.200.'; end if;
  if jsonb_typeof(coalesce(p_phones, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_phones, '[]'::jsonb)) > 200 then raise exception 'The list of phones cannot be read.'; end if;
  delete from private.office_phones;
  for r in select btrim(coalesce(x ->> 'number', '')) as number, upper(btrim(regexp_replace(coalesce(x ->> 'name', ''), '\s+', ' ', 'g'))) as name, nullif(x ->> 'profile_id', '')::uuid as profile_id
             from jsonb_array_elements(coalesce(p_phones, '[]'::jsonb)) x loop
    if r.number !~ '^[1-9][0-9]{2}$' or r.number = '600' then raise exception 'The number "%" must have 3 digits, for example 104 (600 is the sound test).', r.number; end if;
    if r.name = '' or length(r.name) > 60 then raise exception 'Write a name for phone %.', r.number; end if;
    if exists (select 1 from private.office_phones o where o.number = r.number) then raise exception 'The number % is in the list two times.', r.number; end if;
    if exists (select 1 from private.office_phones o where o.profile_id = r.profile_id) then raise exception '% : this person already has another number.', r.number; end if;
    if r.profile_id is not null and not exists (select 1 from public.profiles p where p.id = r.profile_id and p.role in ('admin', 'coadmin', 'staff') and p.status = 'active') then
      raise exception '% : choose an active employee.', r.number; end if;
    insert into private.office_phones (number, name, profile_id) values (r.number, r.name, r.profile_id); n := n + 1;
  end loop;
  insert into private.office_phone_server (id, address, updated_at, updated_by) values (true, a, now(), auth.uid())
    on conflict (id) do update set address = excluded.address, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return public.office_phones();
end;
$$;
revoke execute on function public.office_phones(), public.office_phones_save(text, jsonb) from public, anon;
grant execute on function public.office_phones(), public.office_phones_save(text, jsonb) to authenticated;

commit;
notify pgrst, 'reload schema';

select '343 OK - office phones: ' || count(*) || ' numbers. Write the address of the Ubuntu PC in Settings > Office Phones' as result from private.office_phones;
