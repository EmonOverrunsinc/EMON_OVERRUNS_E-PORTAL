-- 3.99.793: ONE USER AGREEMENT, and more proof kept with it
-- RUN THIS ONLY AFTER VERSION 3.99.793 IS LIVE: from this moment everyone agrees again at the next page they open.
--  * one USER AGREEMENT takes the place of the Portal Terms of Use and the Employee Agreement. The agreements already
--    accepted stay saved and are not touched: they still open and print with their own text.
--  * when a person agrees, the SERVER keeps: name, EOID, position, mobile, address, date hired, store or office, photo,
--    sign-in time, trusted device or not, when the agreement was opened and submitted, and the name the person typed.
--    No ID numbers, bank details or passwords. The QR check of a paper never shows these details.
--  * the DEVICE REGISTRATION paper: the person, the agreement record and the device, to be signed by hand.
-- Needs 079, 322 and 328. Safe to run again.
-- To go back to the old two agreements:
--   update public.company_settings set legal_version = '4.00 · NOVEMBER 30 2026' where id = 1;
begin;
set local lock_timeout = '10s';

do $$ begin
  if to_regclass('private.legal_numbers') is null then raise exception 'Run 328_agreement_numbers.sql first, then this file again.'; end if;
  if to_regprocedure('private.my_device()') is null then raise exception 'Run 322_trusted_devices.sql first, then this file again.'; end if;
  if to_regclass('public.outlet_staff') is null then raise exception 'Run 109_outlets.sql first, then this file again.'; end if;
end $$;

-- ---------- 1. has this login agreed? From version 5 on there is one agreement, for every login ----------
create or replace function private.one_agreement(p_ver text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(substring(p_ver from '^\s*(\d+)\.')::int >= 5, false);
$$;
create or replace function public.legal_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  with v as (select coalesce((select s.legal_version from public.company_settings s where s.id = 1), '') as ver)
  select (select ver from v) = ''
    or case when private.one_agreement((select ver from v))
      then exists (select 1 from public.legal_acceptances a where a.user_id = auth.uid() and a.terms_version = 'USER ' || (select ver from v))
      else exists (select 1 from public.legal_acceptances a where a.user_id = auth.uid() and a.terms_version = 'PORTAL ' || (select ver from v))
        and (coalesce((select p.role from public.profiles p where p.id = auth.uid()), '') not in ('staff', 'coadmin')
             or exists (select 1 from public.legal_acceptances a where a.user_id = auth.uid() and a.terms_version = 'EMPLOYEE ' || (select ver from v)))
      end;
$$;
revoke execute on function private.one_agreement(text) from public, anon, authenticated;
revoke execute on function public.legal_ok() from public, anon;
grant execute on function public.legal_ok() to authenticated;

-- ---------- 2. what the portal knows about the person: no ID numbers, no bank details, no salary ----------
create or replace function private.person_card(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'full_name', upper(coalesce(nullif(public.person_name(e.first_name, e.middle_name, e.last_name), ''), nullif(btrim(p.full_name), ''), p.email)),
    'employee_no', e.employee_no, 'position', e.position, 'phone', nullif(left(btrim(e.phone), 40), ''), 'address', nullif(left(btrim(e.address), 300), ''),
    'date_hired', e.date_hired, 'photo_path', nullif(e.photo_path, ''),
    'work_place', coalesce((select o.name from public.outlet_staff s join public.outlets o on o.id = s.outlet_id where s.employee_id = e.id order by s.assigned_at desc limit 1),
      nullif(left(btrim(e.work_location), 200), ''))))
  from public.profiles p
  left join lateral (select x.* from public.employees x where x.profile_id = p.id order by x.created_at desc limit 1) e on true
  where p.id = p_user;
$$;
revoke execute on function private.person_card(uuid) from public, anon, authenticated;

-- a typed name is compared by its letters only: capitals, spaces, dots and accents make no difference
create or replace function private.name_letters(p text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(translate(upper(coalesce(p, '')), 'ÁÀÂÄÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÑÇáàâäãåéèêëíìîïóòôöõúùûüñç', 'AAAAAAEEEEIIIIOOOOOUUUUNCAAAAAAEEEEIIIIOOOOOUUUUNC'), '[[:space:][:punct:]]', '', 'g');
$$;
revoke execute on function private.name_letters(text) from public, anon, authenticated;

-- ---------- 3. when the agreement was opened, by the clock of the server ----------
create table if not exists private.legal_opens (
  user_id uuid not null references public.profiles (id) on delete cascade,
  terms_version text not null,
  opened_at timestamptz not null default now(),
  primary key (user_id, terms_version)
);
alter table private.legal_opens enable row level security;
revoke all on private.legal_opens from public, anon, authenticated;

create or replace function public.legal_open() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare ver text := (select s.legal_version from public.company_settings s where s.id = 1);
begin
  if auth.uid() is null or not exists (select 1 from public.profiles p where p.id = auth.uid()) then raise exception 'Sign in first'; end if;
  if private.one_agreement(ver) then
    insert into private.legal_opens (user_id, terms_version) values (auth.uid(), 'USER ' || ver)
    on conflict (user_id, terms_version) do update set opened_at = now();
  end if;
  return jsonb_build_object('name', private.person_card(auth.uid()) ->> 'full_name', 'at', now());
end $$;
revoke execute on function public.legal_open() from public, anon;
grant execute on function public.legal_open() to authenticated;

-- ---------- 4. the person agrees ----------
create or replace function public.accept_legal_terms(p_version text, p_hash text, p_device text, p_details jsonb, p_location jsonb, p_signature text)
returns public.legal_acceptances
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare p public.profiles; r public.legal_acceptances; n int; emp record; d jsonb; ver text; card jsonb; typed text; who text; dev public.user_devices; f record;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into p from public.profiles where id = auth.uid();
  if not found then raise exception 'Profile not found'; end if;
  p_version := left(trim(p_version), 40);
  select * into r from public.legal_acceptances where user_id = p.id and terms_version = p_version;
  if found then return r; end if;
  ver := coalesce((select s.legal_version from public.company_settings s where s.id = 1), '');
  if private.one_agreement(ver) and p_version is distinct from 'USER ' || ver then
    raise exception 'There is a new USER AGREEMENT. Close the ERP System and open it again.'; end if;
  if p_version like 'USER %' and p_version is distinct from 'USER ' || ver then raise exception 'This USER AGREEMENT is not open yet.'; end if;
  who := p.full_name;
  d := coalesce(public.legal_clean(p_details), '{}'::jsonb);
  if p_version like 'USER %' then
    if lower(trim(coalesce(p_hash, ''))) !~ '^[0-9a-f]{64}$' then raise exception 'The text of the agreement is missing. Open the ERP System again.'; end if;
    card := private.person_card(p.id);
    typed := nullif(left(regexp_replace(trim(coalesce(d ->> 'typed_name', '')), '\s+', ' ', 'g'), 160), '');
    if typed is null then raise exception 'Type your full name.'; end if;
    if private.name_letters(typed) not in (private.name_letters(card ->> 'full_name'), private.name_letters(p.full_name)) then
      raise exception 'The name is not the same as your record: %', card ->> 'full_name'; end if;
    if (d ->> 'read_to_end') is distinct from 'true' then raise exception 'Read the agreement to the end first.'; end if;
    who := card ->> 'full_name';
    dev := private.my_device();
    select * into f from private.login_from();
    -- what the server knows is written over anything the device sent under the same name
    d := (d - array['full_name', 'employee_no', 'position', 'phone', 'address', 'date_hired', 'photo_path', 'work_place', 'signed_in_at', 'opened_at', 'device_name', 'trusted', 'place'])
      || card || jsonb_strip_nulls(jsonb_build_object('kept', 2, 'typed_name', upper(typed),
        'signed_in_at', (select s.created_at from auth.sessions s where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid and s.user_id = p.id),
        'opened_at', (select o.opened_at from private.legal_opens o where o.user_id = p.id and o.terms_version = p_version),
        'device_name', nullif(dev.name, ''), 'trusted', dev.trusted, 'place', nullif(concat_ws(', ', f.place, f.country), '')));
  else
    select e.employee_no, e.position into emp from public.employees e where e.profile_id = p.id limit 1;
    d := d || jsonb_strip_nulls(jsonb_build_object('employee_no', emp.employee_no, 'position', emp.position));
  end if;
  d := d || jsonb_strip_nulls(jsonb_build_object('login_id', p.id, 'email', p.email, 'username', p.username, 'role', p.role));
  select count(*) + 1 into n from public.legal_acceptances where accepted_at::date = current_date;
  insert into public.legal_acceptances (ref_no, user_id, full_name, email, role, terms_version, terms_hash, device, ip_address, details, location, signature)
  values ('LT-' || to_char(now(), 'YYYYMMDD') || lpad(n::text, 3, '0') || '-' || upper(substr(md5(p.id::text || clock_timestamp()::text), 1, 4)),
    p.id, who, p.email, p.role, p_version, lower(trim(p_hash)), left(p_device, 400), public.legal_ip(),
    d, public.legal_clean(p_location, 600), null)
  returning * into r;
  return r;
end;
$$;
revoke execute on function public.accept_legal_terms(text, text, text, jsonb, jsonb, text) from public, anon;
grant execute on function public.accept_legal_terms(text, text, text, jsonb, jsonb, text) to authenticated;

-- ---------- 5. DEVICE REGISTRATION: the paper the employee signs by hand ----------
-- the request also keeps the browser and the screen of the device (SQL 322 keeps the model, serial number, phone and reason)
do $$ declare f text := replace(pg_get_functiondef('public.device_request(jsonb)'::regprocedure), chr(13), '');
  a text := $q$'reason', nullif(left(upper(trim(p_data ->> 'reason')), 200), '')$q$; begin
  if position('''browser''' in f) = 0 then
    if position(a in f) = 0 then raise exception 'device_request() is not the one of SQL 322. Send this line to Claude.'; end if;
    execute replace(f, a, a || $q$, 'browser', nullif(left(trim(p_data ->> 'browser'), 300), ''), 'screen', nullif(left(trim(p_data ->> 'screen'), 40), '')$q$);
  end if;
end $$;

-- each registration gets its number by itself with its first paper: the year and five digits, 202600001, 202600002 ...
-- (as the agreements, SQL 328). It is never typed by hand, never used twice and never changed
create table if not exists private.device_reg_numbers (
  device_id uuid primary key,
  year int not null,
  n int not null check (n > 0),
  no text generated always as (year::text || lpad(n::text, greatest(5, length(n::text)), '0')) stored unique,
  given_at timestamptz not null default now(),
  unique (year, n)
);
alter table private.device_reg_numbers enable row level security;
revoke all on private.device_reg_numbers from public, anon, authenticated;
create or replace function private.device_reg_keep() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The number of a device registration cannot be changed or deleted';
end $$;
drop trigger if exists device_reg_keep on private.device_reg_numbers;
create trigger device_reg_keep before update or delete on private.device_reg_numbers for each row execute function private.device_reg_keep();
create or replace function private.device_reg_no(p_device uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare y int := extract(year from now() at time zone 'Asia/Manila'); v text;
begin
  select d.no into v from private.device_reg_numbers d where d.device_id = p_device;
  if v is not null then return v; end if;
  perform pg_advisory_xact_lock(hashtext('device_reg_numbers'));
  insert into private.device_reg_numbers (device_id, year, n)
  select p_device, y, coalesce(max(d.n), 0) + 1 from private.device_reg_numbers d where d.year = y
  on conflict (device_id) do nothing;
  select d.no into v from private.device_reg_numbers d where d.device_id = p_device;
  return v;
end $$;
revoke execute on function private.device_reg_no(uuid) from public, anon, authenticated;

-- a person's own paper, only from a device that is open; EMON HASAN: the paper of any device
create or replace function public.device_paper(p_device uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.user_devices; q public.device_requests; a public.legal_acceptances; boss boolean := coalesce(public.is_main_director(), false);
begin
  if auth.uid() is null or not coalesce(public.is_active(), false) then raise exception 'This device is not open yet.'; end if;
  if p_device is not null then select * into d from public.user_devices x where x.id = p_device and (x.user_id = auth.uid() or boss);
  else
    select * into d from public.user_devices x where x.user_id = auth.uid()
      and x.id = coalesce((select r.device from public.device_requests r where r.user_id = auth.uid() and r.status = 'waiting' limit 1), (select t.id from private.trusted_device(auth.uid()) t));
  end if;
  if d.id is null then raise exception 'Device not found.'; end if;
  select * into q from public.device_requests r where r.device = d.id and r.status in ('waiting', 'approved') order by r.asked_at desc limit 1;
  select * into a from public.legal_acceptances x where x.user_id = d.user_id order by x.accepted_at desc limit 1;
  return jsonb_build_object(
    'person', private.person_card(d.user_id) - 'photo_path' || jsonb_build_object('email', (select p.email from public.profiles p where p.id = d.user_id),
      'work_address', (select nullif(btrim(o.address), '') from public.employees e join public.outlet_staff s on s.employee_id = e.id join public.outlets o on o.id = s.outlet_id
        where e.profile_id = d.user_id order by e.created_at desc, s.assigned_at desc limit 1)),
    'device', jsonb_build_object('id', d.id, 'name', d.name,
      'no', case when d.trusted or q.status = 'waiting' then private.device_reg_no(d.id) end, 'ip', d.ip_address, 'country', d.country, 'first_seen', d.first_seen, 'trusted', d.trusted, 'how', d.how,
      'decided_at', d.decided_at, 'decided_by_name', d.decided_by_name),
    'request', case when q.id is not null then jsonb_build_object('data', q.data, 'asked_at', q.asked_at, 'status', q.status, 'ip', q.ip, 'place', q.place, 'country', q.country) end,
    'agreement', case when a.id is not null then jsonb_build_object('no', (select l.no from private.legal_numbers l where l.acceptance_id = a.id), 'terms_version', a.terms_version,
      'accepted_at', a.accepted_at, 'ip', a.ip_address, 'location', a.location, 'typed_name', a.details ->> 'typed_name',
      'device', coalesce(a.details ->> 'device_name', a.details ->> 'device'), 'browser', a.details ->> 'user_agent', 'screen', a.details ->> 'screen') end);
end $$;
revoke execute on function public.device_paper(uuid) from public, anon;
grant execute on function public.device_paper(uuid) to authenticated;

-- ---------- 6. from now on: the USER AGREEMENT ----------
update public.company_settings set legal_version = '5.00 · DECEMBER 25 2026' where id = 1 and not private.one_agreement(coalesce(legal_version, ''));

commit;
notify pgrst, 'reload schema';
select '329 OK - USER AGREEMENT ' || (select s.legal_version from public.company_settings s where s.id = 1) || '; everyone agrees at the next page they open; '
  || (select count(*) from public.legal_acceptances a where a.terms_version not like 'USER %') || ' older agreements stay as they are' as result;
