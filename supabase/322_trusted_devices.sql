-- =====================================================================
-- 322: ONE TRUSTED DEVICE FOR EACH PERSON. Safe to run again. Run 315, 320 and 321 first.
-- 1. Each person has ONE trusted device. It never expires. The person asks for it with a printed request, EMON HASAN approves.
-- 2. Every other device is opened from the trusted device: it asks "Are you signing in on a new device?".
--    NO blocks the new device and tells EMON HASAN at once. YES gives a code and a QR code, good for 5 minutes, one time.
-- 3. Another device works for 1 month, then it must be opened again. It stays in the list.
-- 4. Asking again waits 3, 6, 12, 24 ... minutes; after 1 day it starts at 3 again.
-- 5. TODAY'S DEVICES KEEP WORKING: the device each person used last is the trusted one; EMON HASAN's others work 1 month.
-- IF EMON HASAN'S TRUSTED DEVICE IS LOST: sign in on a new one and confirm with the email code or Face ID (320), or run
--   select private.open_my_newest_device();
-- The last line says "322 OK".
-- =====================================================================
do $$ begin
  if to_regprocedure('public.device_hold()') is null then raise exception 'Run 320_login_watch.sql first, then this file again.'; end if;
end $$;
set local lock_timeout = '10s';

-- ---------- 1. the devices ----------
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'user_devices' and column_name = 'trusted') then
    alter table public.user_devices add column trusted boolean not null default false, add column expires_at timestamptz, add column waits_for text;
    update public.user_devices d set trusted = x.nr = 1, expires_at = case when x.nr > 1 then now() + interval '1 month' end
      from (select u.id, row_number() over (partition by u.user_id order by u.last_seen desc, u.id) as nr from public.user_devices u where u.status = 'approved') x where x.id = d.id;
    update public.user_devices d set waits_for = 'director' where d.status = 'pending' and d.held is null;
  end if;
end $$;
create unique index if not exists user_devices_one_trusted on public.user_devices (user_id) where trusted;

-- a device that is opened works for 1 month; the trusted one has no end; a blocked or removed device is not trusted any more
create or replace function private.device_life() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') and not new.trusted
    and not (tg_op = 'UPDATE' and old.held is not null and coalesce(old.expires_at > now(), false)) then new.expires_at := now() + interval '1 month'; end if;
  if new.status in ('blocked', 'removed') then new.trusted := false; end if;
  if new.trusted then new.expires_at := null; end if;
  if new.status <> 'pending' then new.waits_for := null; end if;
  return new;
end $$;
drop trigger if exists zz_device_life on public.user_devices;
create trigger zz_device_life before insert or update on public.user_devices for each row execute function private.device_life();
-- SQL 270 closed every other device when one was approved: not any more
drop trigger if exists one_device on public.user_devices;

-- no data for a device after its month
do $$ declare f text := replace(pg_get_functiondef('public.device_ok()'::regprocedure), chr(13), ''); begin
  if position('expires_at' in f) = 0 then
    if position('d.status = ''approved'')' in f) = 0 then raise exception 'device_ok() is not the one of SQL 290. Send this line to Claude.'; end if;
    execute replace(f, 'd.status = ''approved'')', 'd.status = ''approved'' and (d.expires_at is null or d.expires_at > now()))');
  end if;
end $$;

-- the secret number of a device is given to EMON HASAN only (with it, one device could say it is another)
revoke select on public.user_devices from authenticated, anon;
grant select (id, user_id, name, status, how, ip_address, first_seen, last_seen, decided_by, decided_by_name, decided_at, country, held, held_at, trusted, expires_at, waits_for) on public.user_devices to authenticated;
create or replace view public.user_devices_list with (security_invoker = false, security_barrier = true) as
  select d.id, d.user_id, case when public.is_admin() then d.device_id end as device_id, d.name, d.status, d.how, d.ip_address, d.first_seen, d.last_seen, d.decided_by, d.decided_by_name, d.decided_at,
    p.full_name, p.email, p.role, d.trusted, d.expires_at, d.waits_for
  from public.user_devices d join public.profiles p on p.id = d.user_id
  where (select public.known_device()) and ((select public.is_admin()) or d.user_id = (select auth.uid()));
revoke all on public.user_devices_list from anon, authenticated;
grant select on public.user_devices_list to authenticated;

-- ---------- 2. the questions and the codes (only the system reads them) ----------
create table if not exists private.device_asks (id uuid primary key default gen_random_uuid(), user_id uuid not null, device uuid not null references public.user_devices (id) on delete cascade,
  at timestamptz not null default now(), answer text check (answer in ('yes', 'no')), answered_at timestamptz);
create index if not exists device_asks_user on private.device_asks (user_id, at desc);
create index if not exists device_asks_device on private.device_asks (device, at desc);
create table if not exists private.device_codes (id uuid primary key default gen_random_uuid(), user_id uuid not null, device uuid references public.user_devices (id) on delete cascade,
  code text not null, qr text not null, at timestamptz not null default now(), until timestamptz not null, tries int not null default 0, used_at timestamptz);
create index if not exists device_codes_user on private.device_codes (user_id, at desc);
create index if not exists device_codes_device on private.device_codes (device);

-- the device this request comes from
create or replace function private.my_device() returns public.user_devices language sql stable security definer set search_path = '' as $$
  select d.* from public.user_devices d join public.profiles p on p.id = d.user_id and p.status = 'active'
   where d.user_id = auth.uid() and d.device_id = (select f.dev from private.login_from() f);
$$;
create or replace function private.trusted_device(p_user uuid) returns public.user_devices language sql stable security definer set search_path = '' as $$
  select d.* from public.user_devices d where d.user_id = p_user and d.trusted and d.status = 'approved';
$$;
create or replace function private.need_trusted() returns public.user_devices language plpgsql stable security definer set search_path = '' as $$
declare d public.user_devices;
begin
  d := private.my_device();
  if d.id is null or not d.trusted or d.status <> 'approved' then raise exception 'Only your trusted device can do this.'; end if;
  return d;
end $$;
create or replace function private.code_hash(p_id uuid, p_text text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_id::text || ':' || p_text, 'UTF8')), 'hex');
$$;

-- ---------- 3. each sign in ----------
create or replace function public.device_check(p_device text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); p public.profiles; d public.user_devices; on_ boolean; grace timestamptz; st text; how_ text; nm text; t public.user_devices; ask boolean := false; to_ text;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if p_device is null or p_device !~ '^[A-Za-z0-9-]{16,64}$' then raise exception 'This device has no device ID. Allow the browser to keep site data and try again.'; end if;
  select * into p from public.profiles where id = uid;
  if not found then raise exception 'Your profile is not ready yet.'; end if;
  select coalesce(s.device_approval, true), s.device_grace_until into on_, grace from public.company_settings s where s.id = 1;
  on_ := coalesce(on_, true);
  nm := left(upper(trim(coalesce(p_name, ''))), 120);
  t := private.trusted_device(uid);
  to_ := case when t.id is null then 'director' else 'person' end;
  select * into d from public.user_devices where user_id = uid and device_id = p_device for update;
  if not found then
    if not exists (select 1 from public.user_devices where user_id = uid) then st := 'approved'; how_ := 'FIRST DEVICE · REGISTERED AUTOMATICALLY';
    elsif grace is not null and now() < grace then st := 'approved'; how_ := 'DEVICE IN USE · REGISTERED AUTOMATICALLY';
    elsif not on_ then st := 'approved'; how_ := 'REGISTERED AUTOMATICALLY (DEVICE APPROVAL OFF)';
    else st := 'pending'; how_ := null; end if;
    insert into public.user_devices (user_id, device_id, name, status, how, ip_address, waits_for)
      values (uid, p_device, nm, st, how_, public.legal_ip(), to_)
      on conflict (user_id, device_id) do nothing returning * into d;
    if not found then select * into d from public.user_devices where user_id = uid and device_id = p_device;
    else ask := d.status = 'pending'; end if;
  else
    -- a removed device that signs in again, and a device after its month, must be opened again
    if d.status = 'removed' and not (coalesce(d.how, '') like 'REPLACED%' and not private.signed_in_since(d.decided_at)) then
      update public.user_devices set status = case when on_ then 'pending' else 'approved' end, how = case when on_ then null else 'REGISTERED AUTOMATICALLY (DEVICE APPROVAL OFF)' end,
        decided_by = null, decided_by_name = null, decided_at = null, first_seen = now(), waits_for = to_ where id = d.id;
      ask := on_;
    elsif on_ and d.status = 'approved' and d.expires_at <= now() then
      update public.user_devices set status = 'pending', how = 'EXPIRED AFTER 1 MONTH', decided_by = null, decided_by_name = null, decided_at = null, first_seen = now(), waits_for = to_ where id = d.id;
      ask := true;
    end if;
    update public.user_devices set last_seen = now(), ip_address = coalesce(public.legal_ip(), ip_address), name = coalesce(nullif(nm, ''), name),
      waits_for = case when status = 'pending' and held is null then to_ end where id = d.id returning * into d;
  end if;
  -- EMON HASAN is told only when the person has no trusted device (or the new screens are not live yet, so nothing can ask it)
  if ask and d.status = 'pending' and (t.id is null or not exists (select 1 from private.device_asks)) then
    perform public.notify_device_request(d.id, 'NEW DEVICE WAITING FOR APPROVAL',
      coalesce(nullif(p.full_name, ''), p.email, 'A login') || ' signed in on a new device: ' || coalesce(nullif(d.name, ''), 'UNKNOWN DEVICE') || '. Approve or block it on Devices.');
  end if;
  return jsonb_build_object('status', case when not on_ and d.status <> 'blocked' then 'approved' else d.status end, 'id', d.id, 'name', d.name,
    'how', d.how, 'admin', p.role = 'admin', 'grace_until', grace, 'approval', on_, 'trusted', d.trusted, 'expires_at', d.expires_at);
end $$;

-- ---------- 4. the new device: ask the trusted device, then enter its code or scan its QR code ----------
create or replace function public.device_ask(p_send boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.user_devices; t public.user_devices; a private.device_asks; n int; next_ timestamptz; f record; nm text; r jsonb;
begin
  d := private.my_device();
  if d.id is null then raise exception 'Sign in first.'; end if;
  perform 1 from public.user_devices x where x.id = d.id for update;
  t := private.trusted_device(d.user_id);
  select to_jsonb(q) - 'user_id' - 'device' || jsonb_build_object('trx', private.device_trx(q.id, q.asked_at)) into r from public.device_requests q where q.user_id = d.user_id and q.status = 'waiting';
  if d.status <> 'pending' or d.held is not null or t.id is null then return jsonb_build_object('status', d.status, 'trusted', null, 'request', r, 'list', exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'trx_code')); end if;
  select count(*), max(x.at) into n, next_ from private.device_asks x where x.device = d.id and x.at > now() - interval '1 day';
  next_ := next_ + interval '3 minutes' * power(2, n - 1);
  if p_send and (n = 0 or now() >= next_) then
    if (select count(*) from private.device_asks x where x.user_id = d.user_id and x.at > now() - interval '1 day') >= 30 then raise exception 'Too many requests today. Try again tomorrow, or ask EMON HASAN.'; end if;
    insert into private.device_asks (user_id, device) values (d.user_id, d.id);
    select * into f from private.login_from();
    perform public.notify_user(d.user_id, 'ARE YOU SIGNING IN ON A NEW DEVICE?', coalesce(nullif(d.name, ''), 'NEW DEVICE') || coalesce(' · ' || f.place, '') || coalesce(' · IP ' || f.ip, '') || '. Answer YES or NO on your trusted device.', 'newdevice');
    perform private.login_note(d.user_id, 'device_asked', false, null, d.name);
    n := n + 1; next_ := now() + interval '3 minutes' * power(2, n - 1);
  end if;
  select * into a from private.device_asks x where x.device = d.id order by x.at desc limit 1;
  return jsonb_build_object('status', d.status, 'trusted', coalesce(nullif(t.name, ''), 'YOUR TRUSTED DEVICE'), 'asked', a.at, 'answer', a.answer,
    'wait', case when n > 0 then greatest(0, ceil(extract(epoch from next_ - now())))::int else 0 end, 'request', r, 'list', exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'trx_code'));
end $$;

create or replace function public.device_use(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.user_devices; c private.device_codes; v text := trim(coalesce(p_code, '')); ok boolean; t public.user_devices;
begin
  d := private.my_device();
  if d.id is null then raise exception 'Sign in first.'; end if;
  if d.status = 'approved' then return jsonb_build_object('status', 'approved'); end if;
  if d.status <> 'pending' or d.held is not null then raise exception 'This device cannot be opened with a code.'; end if;
  t := private.trusted_device(d.user_id);
  select * into c from private.device_codes x where x.user_id = d.user_id and x.used_at is null and x.until > now() and x.tries < 5 order by x.at desc limit 1 for update;
  if c.id is null or t.id is null then return jsonb_build_object('status', 'pending', 'error', 'There is no code now, or it is older than 5 minutes. Make a new one on your trusted device.'); end if;
  ok := (c.device is null or c.device = d.id) and (case when v ~ '^EODEV:' then c.qr = private.code_hash(c.id, substr(v, 7)) else c.code = private.code_hash(c.id, regexp_replace(v, '\D', '', 'g')) end);
  if not ok then
    update private.device_codes set tries = tries + 1 where id = c.id;
    perform private.login_note(d.user_id, 'device_code_wrong', true, null, d.name);
    return jsonb_build_object('status', 'pending', 'error', case when c.tries >= 4 then '5 wrong codes. Make a new code on your trusted device.' else 'Wrong code. ' || 4 - c.tries || ' tries left.' end);
  end if;
  update private.device_codes set used_at = now() where id = c.id;
  update public.user_devices set status = 'approved', how = 'OPENED FROM THE TRUSTED DEVICE', decided_at = now(), decided_by = d.user_id,
    decided_by_name = (select upper(p.full_name) from public.profiles p where p.id = d.user_id) where id = d.id;
  perform public.notify_user(d.user_id, 'NEW DEVICE ADDED', coalesce(nullif(d.name, ''), 'A device') || ' works now for 1 month. Not you? Remove it in My Profile > My Devices and change your password.', 'profile');
  return jsonb_build_object('status', 'approved');
end $$;

-- ---------- 5. the trusted device: the question, YES or NO, and the code ----------
create or replace function private.device_code_new(p_user uuid, p_device uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare i uuid := gen_random_uuid(); code_ text; qr_ text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  code_ := lpad((('x' || substr(encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 12))::bit(48)::bigint % 1000000)::text, 6, '0');
  update private.device_codes set until = now() where user_id = p_user and used_at is null and until > now(); -- only the newest code works
  insert into private.device_codes (id, user_id, device, code, qr, until) values (i, p_user, p_device, private.code_hash(i, code_), private.code_hash(i, qr_), now() + interval '5 minutes');
  if random() < 0.05 then delete from private.device_codes where at < now() - interval '30 days'; end if;
  return jsonb_build_object('code', code_, 'qr', 'EODEV:' || qr_, 'seconds', 300);
end $$;
create or replace function public.device_asks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare d public.user_devices;
begin
  d := private.my_device();
  if d.id is null or not d.trusted or d.status <> 'approved' then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'name', x.name, 'ip', x.ip_address, 'country', x.country, 'place', x.place) order by x.at desc) from (
    select distinct on (a.device) a.id, a.at, u.name, u.ip_address, u.country, (select l.place from public.login_log l where l.device_id = u.device_id and l.user_id = u.user_id and l.place is not null order by l.at desc limit 1) as place
      from private.device_asks a join public.user_devices u on u.id = a.device and u.status = 'pending'
     where a.user_id = d.user_id and a.answer is null and a.at > now() - interval '1 hour' order by a.device, a.at desc) x), '[]');
end $$;
create or replace function public.device_answer(p_id uuid, p_yes boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t public.user_devices; a private.device_asks; d public.user_devices; nm text;
begin
  t := private.need_trusted();
  if p_yes is null then raise exception 'Answer yes or no.'; end if;
  select * into a from private.device_asks x where x.id = p_id and x.user_id = t.user_id and x.at > now() - interval '1 hour' for update;
  select * into d from public.user_devices u where u.id = a.device and u.status = 'pending' for update;
  if d.id is null or a.answer = 'no' then return jsonb_build_object('old', true); end if;
  update private.device_asks set answer = case when p_yes then 'yes' else 'no' end, answered_at = now() where device = d.id and at > now() - interval '1 day' and answer is distinct from 'no';
  update public.notifications set is_read = true where user_id = t.user_id and link = 'newdevice' and not is_read;
  if p_yes then
    perform private.login_note(t.user_id, 'device_yes', false, coalesce(nullif(d.name, ''), 'NEW DEVICE'), t.name);
    return private.device_code_new(t.user_id, d.id);
  end if;
  select upper(coalesce(nullif(p.full_name, ''), p.email)) into nm from public.profiles p where p.id = t.user_id;
  update private.device_codes set until = now() where user_id = t.user_id and used_at is null and until > now();
  update public.user_devices set status = 'blocked', how = 'BLOCKED: ' || nm || ' SAID IT IS NOT THEM', decided_at = now(), decided_by = t.user_id, decided_by_name = nm where id = d.id;
  insert into public.login_log (user_id, person, event, suspicious, note, device_id, device_name, ip, country) values (t.user_id, nm, 'device_no', true, 'THE PERSON SAID: NOT ME', d.device_id, d.name, d.ip_address, d.country);
  perform private.login_alarm('LOGIN BLOCKED: NOT THE PERSON', nm || ' said NO to a new device: ' || coalesce(nullif(d.name, ''), 'DEVICE') || coalesce(' · IP ' || d.ip_address, '') || '. Somebody knows the password: change it.');
  return jsonb_build_object('blocked', true);
end $$;
-- the QR code and the code without a question first (My Devices > Add a Device)
create or replace function public.device_code() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t public.user_devices;
begin
  t := private.need_trusted();
  return private.device_code_new(t.user_id, null);
end $$;

-- ---------- 6. the request for a trusted device ----------
create table if not exists public.device_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  device uuid not null references public.user_devices (id) on delete cascade,
  full_name text not null, employee_no text, device_name text not null,
  data jsonb not null default '{}',
  ip text, country text, place text,
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected', 'cancelled')),
  asked_at timestamptz not null default now(), decided_at timestamptz, decided_by uuid, decided_by_name text, note text
);
create unique index if not exists device_requests_one on public.device_requests (user_id) where status = 'waiting';
create index if not exists device_requests_user on public.device_requests (user_id, asked_at desc);
create index if not exists device_requests_device on public.device_requests (device);
alter table public.device_requests enable row level security;
revoke all on public.device_requests from public, anon, authenticated;
grant select on public.device_requests to authenticated;
drop policy if exists "device request: own or director" on public.device_requests;
create policy "device request: own or director" on public.device_requests for select to authenticated using ((select public.is_admin()) or user_id = (select auth.uid()));
drop policy if exists "approved device only" on public.device_requests;
create policy "approved device only" on public.device_requests as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));

-- the TRX ID of the printed request (SQL 315): given to the person who asks, never to the one who approves
create or replace function private.device_trx(p_id uuid, p_at timestamptz) returns text language plpgsql volatile security definer set search_path = '' as $$
begin
  if not exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'trx_code') then return null; end if;
  return private.trx_code('device', p_id, p_at);
end $$;
-- from the device that will be the trusted one, also when it is not open yet
create or replace function public.device_request(p_data jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d public.user_devices; f record; nm text; no_ text; j jsonb; q public.device_requests;
begin
  d := private.my_device();
  if d.id is null then raise exception 'Sign in first.'; end if;
  if d.trusted then raise exception 'This is your trusted device already.'; end if;
  if d.status not in ('approved', 'pending') or d.held is not null then raise exception 'This device is stopped. It cannot be your trusted device now.'; end if;
  j := jsonb_strip_nulls(jsonb_build_object('model', nullif(left(upper(trim(p_data ->> 'model')), 80), ''), 'serial', nullif(left(upper(trim(p_data ->> 'serial')), 60), ''),
    'phone', nullif(left(trim(p_data ->> 'phone'), 40), ''), 'reason', nullif(left(upper(trim(p_data ->> 'reason')), 200), '')));
  if not (j ?& array['model', 'serial', 'phone', 'reason']) then raise exception 'Fill in the brand and model, the serial number, your phone number and the reason.'; end if;
  if (select count(*) from public.device_requests x where x.user_id = d.user_id and x.asked_at > now() - interval '1 day') >= 5 then raise exception 'You sent 5 requests today. Try again tomorrow.'; end if;
  select upper(coalesce(nullif(p.full_name, ''), p.email)) into nm from public.profiles p where p.id = d.user_id;
  select e.employee_no into no_ from public.employees e where e.profile_id = d.user_id limit 1;
  select * into f from private.login_from();
  update public.device_requests set status = 'cancelled', decided_at = now() where user_id = d.user_id and status = 'waiting';
  insert into public.device_requests (user_id, device, full_name, employee_no, device_name, data, ip, country, place)
    values (d.user_id, d.id, nm, no_, coalesce(nullif(d.name, ''), 'DEVICE'), j, f.ip, f.country, f.place) returning * into q;
  insert into public.notifications (user_id, title, body, link) select p.id, 'TRUSTED DEVICE REQUEST', nm || ' · ' || q.device_name || ' · WAITING FOR REVIEW', 'requests' from public.profiles p where p.role = 'admin' and p.status = 'active';
  perform private.login_note(d.user_id, 'trust_asked', false, null, d.name);
  return to_jsonb(q) - 'user_id' - 'device' || jsonb_build_object('trx', private.device_trx(q.id, q.asked_at));
end $$;

-- the approve function of the Requests list calls this one after the paper matched and EMON HASAN confirmed. No browser can.
create or replace function private.device_request_decide(p_id uuid, p_ok boolean, p_note text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare q public.device_requests; d public.user_devices; me text;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN decides a trusted device.'; end if;
  if coalesce(p_ok, false) then perform private.request_gate('device', p_id); end if; -- SQL 315: the paper matched and the password or passkey is right
  select * into q from public.device_requests where id = p_id and status = 'waiting' for update;
  if q.id is null then raise exception 'This request is not waiting any more.'; end if;
  select upper(coalesce(nullif(p.full_name, ''), p.email)) into me from public.profiles p where p.id = auth.uid();
  if coalesce(p_ok, false) then
    select * into d from public.user_devices where id = q.device for update;
    if d.status in ('blocked', 'removed') then raise exception 'This device is blocked or removed. The person must sign in and ask again.'; end if;
    update public.user_devices set status = 'removed', trusted = false, how = 'REPLACED BY ' || q.device_name, decided_at = now(), decided_by = auth.uid(), decided_by_name = me where user_id = q.user_id and trusted and id <> d.id;
    update public.user_devices set status = 'approved', trusted = true, held = null, held_at = null, how = 'TRUSTED DEVICE · APPROVED BY ' || me, decided_at = now(), decided_by = auth.uid(), decided_by_name = me where id = d.id;
    insert into public.login_log (user_id, person, event, note, device_id, device_name) values (q.user_id, q.full_name, 'trusted', 'APPROVED BY ' || me, d.device_id, d.name);
  end if;
  update public.device_requests set status = case when coalesce(p_ok, false) then 'approved' else 'rejected' end, decided_at = now(), decided_by = auth.uid(), decided_by_name = me, note = left(p_note, 300) where id = q.id;
  perform public.notify_user(q.user_id, case when coalesce(p_ok, false) then 'THIS IS YOUR TRUSTED DEVICE NOW' else 'YOUR DEVICE REQUEST IS NOT APPROVED' end, q.device_name || coalesce(' · ' || nullif(left(p_note, 300), ''), ''), 'profile');
end $$;

-- ---------- 7. each person sees the own devices ----------
create or replace function public.my_devices() returns jsonb
language sql volatile security definer set search_path = '' as $$
  select jsonb_build_object('list', exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname = 'trx_code'), 'trusted_here', coalesce((select m.trusted and m.status = 'approved' from private.my_device() m), false),
    'request', (select to_jsonb(q) - 'user_id' - 'device' || jsonb_build_object('trx', private.device_trx(q.id, q.asked_at)) from public.device_requests q where q.user_id = auth.uid() and q.status = 'waiting'),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'here', d.id = (select m.id from private.my_device() m), 'trusted', d.trusted, 'last', d.last_seen, 'ends', d.expires_at,
      'status', case when d.status = 'pending' and d.held is not null then 'stopped' when d.expires_at <= now() and d.status in ('approved', 'pending') then 'expired' else d.status end) order by d.trusted desc, d.last_seen desc)
      from public.user_devices d where d.user_id = auth.uid() and d.status <> 'removed'), '[]'))
  where (select public.is_active());
$$;

-- the Requests list of EMON HASAN (SQL 315): what it shows, what must match the paper, and what an approval does
do $do$ begin
  if to_regclass('private.request_kinds') is null then return; end if;
  execute $f$create or replace function private.req_device() returns setof private.request_row language sql stable security definer set search_path = '' as $$
    select q.id, q.asked_at, null, q.full_name, q.device_name, q.status, q.decided_at, q.decided_by_name, 'logins/' || q.user_id, array[q.user_id],
      jsonb_build_object('name', jsonb_build_array(q.full_name), 'serial', jsonb_build_array(q.data ->> 'serial')),
      jsonb_build_array(jsonb_build_array('Employee No', q.employee_no), jsonb_build_array('Device', q.device_name), jsonb_build_array('Brand and Model', q.data ->> 'model'),
        jsonb_build_array('Serial Number', q.data ->> 'serial'), jsonb_build_array('Phone Number', q.data ->> 'phone'), jsonb_build_array('Reason', q.data ->> 'reason'),
        jsonb_build_array('Place', concat_ws(', ', q.place, q.country)), jsonb_build_array('IP Address', q.ip))
    from public.device_requests q where q.status <> 'cancelled'; $$;$f$;
  execute $f$create or replace function private.req_device_decide(p_id uuid, p_action text, p_note text) returns void language sql volatile security definer set search_path = '' as $$
    select private.device_request_decide(p_id, p_action = 'approve', p_note); $$;$f$;
  revoke execute on function private.req_device(), private.req_device_decide(uuid, text, text) from public, anon, authenticated;
  insert into private.request_kinds (kind, label, rows_fn, decide_fn, ask) values ('device', 'Device', 'private.req_device', 'private.req_device_decide',
    '[{"key":"name","label":"Applicant''s full name"},{"key":"serial","label":"Serial number of the device"}]')
    on conflict (kind) do update set label = excluded.label, rows_fn = excluded.rows_fn, decide_fn = excluded.decide_fn, ask = excluded.ask;
end $do$;
-- with the Requests list, a new device is not approved with one press any more. EMON HASAN still opens a stopped or blocked one.
do $$ declare f text := replace(pg_get_functiondef('public.device_decide(uuid,text)'::regprocedure), chr(13), ''); a text := '  if p_action not in (''approve'', ''block'', ''remove'') then raise exception ''Unknown action.''; end if;'; begin
  if to_regclass('private.request_kinds') is null or position('waits_for' in f) > 0 then return; end if;
  if position(a in f) = 0 then raise exception 'device_decide() is not the one of SQL 270. Send this line to Claude.'; end if;
  execute replace(f, a, a || E'\n  if p_action = ''approve'' and d.status = ''pending'' and d.waits_for is not null then raise exception ''This device is opened from the trusted device of the person, or with a printed request in Requests.''; end if;');
end $$;

-- the waiting devices in the notifications of EMON HASAN: only those that wait for him
do $$ declare f text; begin
  if to_regprocedure('public.notification_requests()') is null then return; end if;
  f := replace(pg_get_functiondef('public.notification_requests()'::regprocedure), chr(13), '');
  if position('waits_for' in f) = 0 then execute replace(f, 'and d.status = ''pending''', 'and d.status = ''pending'' and d.waits_for is distinct from ''person'''); end if;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as s, p.pronamespace = 'public'::regnamespace as pub from pg_proc p where (p.pronamespace = 'private'::regnamespace and p.proname in ('device_life', 'my_device', 'trusted_device', 'need_trusted',
      'code_hash', 'device_trx', 'device_code_new', 'device_request_decide')) or (p.pronamespace = 'public'::regnamespace and p.proname in ('device_check', 'device_ask', 'device_use', 'device_asks', 'device_answer', 'device_code', 'device_request', 'my_devices')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.s);
    if f.pub then execute format('grant execute on function %s to authenticated', f.s); end if;
  end loop;
end $$;
notify pgrst, 'reload schema';

select '322 OK: ' || count(*) filter (where trusted) || ' trusted devices, ' || count(*) filter (where status = 'approved' and not trusted) || ' other devices work until their month ends · Requests list: ' ||
  case when to_regclass('private.request_kinds') is null then 'NOT YET, run SQL 315, then this file again' else 'OK' end as result from public.user_devices;
