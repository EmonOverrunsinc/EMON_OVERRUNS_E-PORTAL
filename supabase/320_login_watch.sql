-- =====================================================================
-- 320: EVERY LOGIN IS WATCHED: A SUSPICIOUS ONE IS BLOCKED AT ONCE. Safe to run again.
-- 1. LOGIN RECORD: every sign in, wrong password, new device, new internet address (IP), new country and block is saved
--    with its time, device, IP and place, and is linked to the person. Nobody can change or delete it, EMON HASAN too.
-- 2. BLOCKED AT ONCE: 3 wrong passwords in 15 minutes, or a login from a country the
--    person never used. The same rules for everybody, EMON HASAN too.
-- 3. A normal change of phone network, IP or city is only written down. It blocks nobody.
-- 4. EMON HASAN opens a block in Settings > Login & Access. A blocked person confirms with a code sent to the email or with
--    the phone's own Face ID / fingerprint; after 3 failed tries only Face ID / fingerprint. A NEW device of an employee still needs
--    EMON HASAN.
-- 5. Until the new screens (3.99.742) are live, everything is only written down; the blocking starts by itself with them.
-- The last line says "320 OK" and also whether SQL 290 is complete.
--
-- IF NOTHING ELSE WORKS (EMON HASAN only): sign in on your device, run this one line, then press Check Again:
--   select private.open_my_newest_device();
-- =====================================================================
do $$ begin
  if to_regprocedure('public.device_check(text,text)') is null or to_regprocedure('public.main_director_id()') is null then
    raise exception 'SQL 085 or 230 is not on this server. Send this message to Claude.'; end if;
end $$;

-- ---------- 1. the record ----------
create table if not exists public.login_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,            -- no link that deletes: the record stays when a login is deleted
  person text,
  event text not null,
  suspicious boolean not null default false,
  note text,
  device_id text,
  device_name text,
  ip text,
  country text,
  place text,
  session_id uuid
);
create index if not exists login_log_user on public.login_log (user_id, at desc);
create index if not exists login_log_at on public.login_log (at desc);
create index if not exists login_log_device on public.login_log (device_id, at desc);
create index if not exists login_log_ip on public.login_log (ip, at desc);
create unique index if not exists login_log_once on public.login_log (session_id, event, coalesce(ip, '')) where session_id is not null;
alter table public.login_log enable row level security;
revoke all on public.login_log from public, anon, authenticated;
grant select on public.login_log to authenticated;
drop policy if exists "login record: own or director" on public.login_log;
create policy "login record: own or director" on public.login_log for select to authenticated
  using ((select public.is_main_director()) or (user_id = (select auth.uid()) and (select public.is_active())));

create or replace function private.login_log_keep() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'The login record cannot be changed or deleted.'; end $$;
drop trigger if exists login_log_keep on public.login_log;
create trigger login_log_keep before update or delete on public.login_log for each row execute function private.login_log_keep();
drop trigger if exists login_log_keep_all on public.login_log;
create trigger login_log_keep_all before truncate on public.login_log for each statement execute function private.login_log_keep();

create table if not exists private.login_places (user_id uuid not null, country text not null, at timestamptz not null default now(), primary key (user_id, country));
create table if not exists private.login_mails (user_id uuid primary key, email text not null);
create table if not exists private.login_blocks (id bigint generated always as identity primary key, device_id text, ip text, user_id uuid, device_name text, place text,
  why text not null, at timestamptz not null default now(), until timestamptz not null, opened_at timestamptz, opened_by uuid);
create index if not exists login_blocks_now on private.login_blocks (until);
-- the passkeys (Face ID / fingerprint) that count for the confirm step: those of today and those added on an approved device
create table if not exists private.login_passkeys (credential text primary key, user_id uuid not null, at timestamptz not null default now());
-- each face / fingerprint check: only the system writes and reads it. It holds who, when, which device and the result; the
-- face itself never leaves the person's phone.
create table if not exists private.face_checks (id bigint generated always as identity primary key, at timestamptz not null default now(), user_id uuid not null,
  device_id text, ip text, country text, passed boolean not null, why text);
alter table private.login_passkeys enable row level security; alter table private.face_checks enable row level security;
revoke all on private.login_passkeys, private.face_checks from public, anon, authenticated;
drop trigger if exists face_checks_keep on private.face_checks;
create trigger face_checks_keep before update or delete on private.face_checks for each row execute function private.login_log_keep();
drop trigger if exists face_checks_keep_all on private.face_checks;
create trigger face_checks_keep_all before truncate on private.face_checks for each statement execute function private.login_log_keep();
do $$ begin
  if not exists (select 1 from public.login_log) then
    execute 'insert into private.login_passkeys (credential, user_id) select c.id::text, c.user_id from auth.webauthn_credentials c on conflict do nothing'; end if;
exception when others then null; end $$; -- no passkeys on this server: the email code is used
alter table private.login_places enable row level security; alter table private.login_mails enable row level security; alter table private.login_blocks enable row level security;
revoke all on private.login_places, private.login_mails, private.login_blocks from public, anon, authenticated;
-- the email a code may be sent to: the one of today (somebody who only has the password cannot put another one)
insert into private.login_mails (user_id, email) select u.id, lower(u.email) from auth.users u where u.email is not null on conflict do nothing;

alter table public.user_devices add column if not exists country text;
alter table public.user_devices add column if not exists held text; -- why an approved device was stopped (it can be confirmed by the person)
alter table public.user_devices add column if not exists held_at timestamptz;

-- ---------- 2. where a request comes from ----------
-- the device, the IP (from the network, a visitor cannot choose it), the country and the place (from the website)
create or replace function private.login_from(out dev text, out ip text, out country text, out place text)
language plpgsql stable security definer set search_path = '' as $$
declare j json; info text; raw text;
begin
  begin j := nullif(current_setting('request.headers', true), '')::json; exception when others then return; end;
  info := coalesce(j ->> 'x-client-info', '');
  dev := substring(info from 'eo-device/([A-Za-z0-9-]{16,64})');
  ip := left(nullif(trim(coalesce(j ->> 'cf-connecting-ip', split_part(coalesce(j ->> 'x-forwarded-for', ''), ',', 1), j ->> 'x-real-ip', '')), ''), 60);
  raw := substring(info from 'eo-place/([A-Z][A-Z0-9][A-Za-z0-9.-]{0,90})');
  country := upper(coalesce(nullif(j ->> 'cf-ipcountry', ''), left(raw, 2)));
  if country !~ '^[A-Z][A-Z0-9]$' or country = 'XX' then country := null; end if;
  place := nullif(trim(upper(replace(replace(substr(raw, 4), '.', ' '), '-', ' '))), '');
end $$;

create or replace function private.login_note(p_user uuid, p_event text, p_bad boolean, p_note text, p_name text, p_session uuid default null, p_typed text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare f record;
begin
  select * into f from private.login_from();
  insert into public.login_log (user_id, person, event, suspicious, note, device_id, device_name, ip, country, place, session_id)
  values (p_user, coalesce((select upper(coalesce(nullif(p.full_name, ''), p.email)) from public.profiles p where p.id = p_user), p_typed),
    p_event, p_bad, p_note, f.dev, p_name, f.ip, f.country, f.place, p_session)
  on conflict do nothing;
end $$;

create or replace function private.login_alarm(p_title text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  -- a robot cannot fill the notifications: at most 6 in an hour (the record itself has everything)
  if (select count(*) from public.notifications n where n.user_id = public.main_director_id() and n.title like 'LOGIN BLOCKED%' and n.created_at > now() - interval '1 hour') < 6 then
    perform public.notify_user(public.main_director_id(), p_title, p_body, 'logins');
  end if;
end $$;

-- the block that stops this request for this login, or null. A device approved for the login is stopped only by its own
-- mistakes, never by somebody else on the same internet.
create or replace function private.login_block(p_user uuid) returns private.login_blocks
language plpgsql stable security definer set search_path = '' as $$
declare f record; b private.login_blocks; mine boolean;
begin
  select * into f from private.login_from();
  mine := exists (select 1 from public.user_devices d where d.user_id = p_user and d.device_id = f.dev and (d.status = 'approved' or d.held is not null));
  select * into b from private.login_blocks x where x.opened_at is null and x.until > now()
    and (x.device_id = f.dev or (not mine and x.device_id is null and x.ip = f.ip)) order by x.until desc limit 1;
  return b;
end $$;

-- ---------- 3. each time the portal shows its device (every sign in, and every 5 minutes) ----------
create or replace function private.login_seen() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f record; s uuid; was text; st text; boss boolean; mail text; b private.login_blocks; n int; stop text; other_ip boolean;
begin
  if new.user_id is distinct from auth.uid() then return new; end if;
  st := new.status; was := case when tg_op = 'UPDATE' then old.status end;
  select * into f from private.login_from();
  boss := new.user_id = public.main_director_id();
  new.country := coalesce(f.country, new.country);
  begin s := nullif(auth.jwt() ->> 'session_id', '')::uuid; exception when others then s := null; end;

  other_ip := f.ip is not null and exists (select 1 from public.login_log l where l.user_id = new.user_id and l.ip is not null)
    and not exists (select 1 from public.login_log l where l.user_id = new.user_id and l.ip = f.ip);

  if new.status = 'approved' then
    if f.country = 'T1' then stop := 'HIDDEN NETWORK (TOR)';
    elsif f.country is not null and not exists (select 1 from private.login_places p where p.user_id = new.user_id and p.country = f.country) then
      select count(*) into n from private.login_places p where p.user_id = new.user_id;
      -- the first country is learned: from a device already approved, or in the Philippines
      if n = 0 and (tg_op = 'UPDATE' or f.country = 'PH') then
        insert into private.login_places (user_id, country) values (new.user_id, f.country) on conflict do nothing;
      else stop := 'NEW COUNTRY ' || f.country; end if;
    end if;
    -- stopping starts by itself once the new screens are live (only they send the city), so nobody is stopped without
    -- the page to confirm on
    if stop is not null and f.place is null and not exists (select 1 from public.login_log l where l.place is not null) then stop := null; end if;
    if stop is not null then
      new.status := 'pending'; new.held := stop; new.held_at := now(); new.how := 'STOPPED: ' || stop; new.decided_at := null; new.decided_by := null; new.decided_by_name := null;
      perform private.login_note(new.user_id, 'blocked', true, stop, new.name, null);
      perform private.login_alarm('LOGIN BLOCKED: ' || stop, coalesce((select upper(p.full_name) from public.profiles p where p.id = new.user_id), 'A LOGIN') || ' · ' || coalesce(nullif(new.name, ''), 'DEVICE')
        || coalesce(' · ' || f.place, '') || coalesce(' · IP ' || f.ip, '') || '. Open it in Login & Access only if you know it is this person.');
    else
      select lower(u.email) into mail from auth.users u where u.id = new.user_id;
      if mail is not null then insert into private.login_mails values (new.user_id, mail) on conflict do nothing; end if; -- a new login
    end if;
  elsif new.status = 'pending' and new.held is null then
    b := private.login_block(new.user_id);
    if b.id is not null then new.how := 'STOPPED: ' || b.why; if not boss then new.status := 'blocked'; end if; end if;
  end if;

  if s is not null then
    perform private.login_note(new.user_id, 'signed_in', new.status <> 'approved', case when new.status = 'approved' then null when new.held is not null then 'WAITING: ' || new.held
      when new.status = 'blocked' then 'RIGHT PASSWORD, BLOCKED DEVICE' when new.status = 'removed' then 'OLD DEVICE' else 'RIGHT PASSWORD, NEW DEVICE: WAITING FOR APPROVAL' end, new.name, s)
      where not exists (select 1 from public.login_log l where l.session_id = s and l.event = 'signed_in');
    if other_ip then perform private.login_note(new.user_id, 'new_ip', false, null, new.name, s); end if;
  end if;
  return new;
exception when others then -- the watching never stops the work: the device rule itself (approved or not) still stands
  raise warning 'login_seen: %', sqlerrm;
  if stop is null then new.status := st; end if;
  return new;
end $$;
drop trigger if exists login_seen on public.user_devices;
create trigger login_seen before insert or update of last_seen on public.user_devices for each row execute function private.login_seen();

-- a device that is approved (by EMON HASAN or by the confirm step): its country is known from now on, its block is opened
create or replace function private.login_opened() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.country is not null and new.country <> 'T1' then insert into private.login_places (user_id, country) values (new.user_id, new.country) on conflict do nothing; end if;
  update private.login_blocks set opened_at = now(), opened_by = auth.uid() where device_id = new.device_id and opened_at is null and until > now();
  update public.user_devices set held = null, held_at = null where id = new.id and held is not null;
  perform private.login_note(new.user_id, 'opened', false, new.how, new.name);
  return null;
end $$;
drop trigger if exists login_opened on public.user_devices;
create trigger login_opened after update of status on public.user_devices for each row when (new.status = 'approved' and old.status is distinct from 'approved') execute function private.login_opened();
create or replace function private.login_closed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.login_note(new.user_id, 'closed', false, new.how, new.name); return null;
end $$;
drop trigger if exists login_closed on public.user_devices;
create trigger login_closed after update of status on public.user_devices for each row when (new.status in ('blocked', 'removed') and old.status = 'approved') execute function private.login_closed();

-- ---------- 4. the sign in page: is this device stopped, and a wrong password ----------
create or replace function private.login_who(p_login text) returns uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where lower(p.username) = lower(trim(p_login)) or lower(p.email) = lower(trim(p_login)) limit 1;
$$;
create or replace function public.login_state(p_login text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare b private.login_blocks;
begin
  perform private.guard('login_state', 40);
  b := private.login_block(private.login_who(p_login));
  return case when b.id is null then jsonb_build_object('blocked', false)
    else jsonb_build_object('blocked', true, 'minutes', greatest(1, ceil(extract(epoch from b.until - now()) / 60))::int) end;
end $$;

create or replace function public.login_failed(p_login text, p_name text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare f record; uid uuid; nm text := left(upper(trim(coalesce(p_name, ''))), 120); typed text; mine boolean; bad int := 0; bad_ip int := 0; logins int := 0; why text; t interval; b private.login_blocks; before_ int;
begin
  perform private.guard('login_failed', 20);
  select * into f from private.login_from();
  uid := private.login_who(p_login);
  -- what was typed is not kept in full when it is no login: it may be somebody's password
  typed := case when uid is null then upper(left(trim(coalesce(p_login, '')), 3)) || '***' end;
  b := private.login_block(uid);
  if b.id is not null then return jsonb_build_object('blocked', true, 'minutes', greatest(1, ceil(extract(epoch from b.until - now()) / 60))::int); end if;
  perform private.login_note(uid, 'wrong_password', true, case when uid is null then 'NO SUCH LOGIN' end, nm, null, typed);
  mine := exists (select 1 from public.user_devices d where d.device_id = f.dev and d.status = 'approved');
  if f.dev is not null then
    select count(*), count(distinct coalesce(l.user_id::text, l.person)) into bad, logins from public.login_log l
     where l.event = 'wrong_password' and l.device_id = f.dev and l.at > greatest(now() - interval '15 minutes',
       coalesce((select max(x.at) from private.login_blocks x where x.device_id = f.dev), '-infinity'),
       coalesce((select max(x.opened_at) from private.login_blocks x where x.device_id = f.dev), '-infinity'),
       coalesce((select max(g.at) from public.login_log g where g.device_id = f.dev and g.event = 'signed_in' and not g.suspicious), '-infinity'));
  end if;
  if f.ip is not null and not mine then
    select count(*) into bad_ip from public.login_log l where l.event = 'wrong_password' and l.ip = f.ip and l.at > greatest(now() - interval '15 minutes',
      coalesce((select max(x.at) from private.login_blocks x where x.ip = f.ip and x.device_id is null), '-infinity'))
      and not exists (select 1 from public.user_devices d where d.device_id = l.device_id and d.status = 'approved');
  end if;
  if bad >= 3 and logins >= 3 then why := 'ONE DEVICE TRIED 3 LOGINS'; elsif bad >= 3 then why := '3 WRONG PASSWORDS'; end if;
  if why is not null then
    select count(*) into before_ from private.login_blocks x where x.device_id = f.dev and x.at > now() - interval '24 hours';
    t := case when before_ >= 2 then interval '24 hours' when mine then interval '15 minutes' else interval '1 hour' end;
    insert into private.login_blocks (device_id, ip, user_id, device_name, place, why, until) values (f.dev, f.ip, uid, nm, concat_ws(' ', f.place, f.country), why, now() + t);
  elsif bad_ip >= 10 or (f.dev is null and bad_ip >= 5) then
    why := 'MANY WRONG PASSWORDS FROM ONE INTERNET ADDRESS'; t := interval '1 hour';
    insert into private.login_blocks (device_id, ip, user_id, device_name, place, why, until) values (null, f.ip, uid, nm, concat_ws(' ', f.place, f.country), why, now() + t);
  end if;
  if why is null then return jsonb_build_object('blocked', false, 'left', greatest(1, 3 - bad)); end if;
  perform private.login_note(uid, 'blocked', true, why, nm, null, typed);
  perform private.login_alarm('LOGIN BLOCKED: ' || why, coalesce((select 'Login of ' || upper(p.full_name) from public.profiles p where p.id = uid), 'Unknown login') || ' · ' || coalesce(nullif(nm, ''), 'DEVICE')
    || coalesce(' · ' || nullif(concat_ws(' ', f.place, f.country), ''), '') || coalesce(' · IP ' || f.ip, '') || '. See Login & Access.');
  return jsonb_build_object('blocked', true, 'minutes', ceil(extract(epoch from t) / 60)::int);
end $$;
revoke execute on function public.login_state(text), public.login_failed(text, text) from public, authenticated;
grant execute on function public.login_state(text), public.login_failed(text, text) to anon;

-- ---------- 5. the confirm step: the password is not enough ----------
-- How this sign in was made, from the server's own signed sign-in: a code from the email, or Face ID / fingerprint, in the
-- last 15 minutes. Somebody who only has the password can add an email or a passkey of their own: those do not count.
create or replace function private.proof_of_person(p_since timestamptz, out how text, out face boolean)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := auth.uid(); m text; strange int; have int;
begin
  face := false;
  select x ->> 'method' into m from jsonb_array_elements(case jsonb_typeof(auth.jwt() -> 'amr') when 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) x
   where jsonb_typeof(x) = 'object' and coalesce(x ->> 'timestamp', '') ~ '^[0-9]{9,11}$' and to_timestamp((x ->> 'timestamp')::bigint) > greatest(now() - interval '15 minutes', p_since - interval '2 seconds')
     and x ->> 'method' ~* '^(otp|recovery|magiclink|.*(passkey|webauthn|fido).*)$'
   order by (x ->> 'timestamp')::bigint desc limit 1;
  if m ~* '(passkey|webauthn|fido)' then
    face := true;
    execute 'select count(*), count(*) filter (where not exists (select 1 from private.login_passkeys k where k.credential = c.id::text and k.user_id = c.user_id)) from auth.webauthn_credentials c where c.user_id = $1' into have, strange using uid;
    if have > 0 and strange = 0 then how := 'FACE ID OR FINGERPRINT'; end if;
  elsif m is not null and exists (select 1 from auth.users u join private.login_mails k on k.user_id = u.id and k.email = lower(u.email) where u.id = uid) then
    how := 'EMAIL CODE';
  end if;
exception when others then how := null; -- not sure = not confirmed
end $$;

create or replace function private.only_face(p_user uuid, p_device text) returns boolean
language sql stable security definer set search_path = '' as $$
  select count(*) >= 3 from public.login_log l where l.user_id = p_user and l.device_id = p_device and l.event = 'not_confirmed' and l.at > now() - interval '1 hour';
$$;
create or replace function public.device_confirm() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare f record; d public.user_devices; x record; nm text;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select * into f from private.login_from();
  select * into d from public.user_devices u where u.user_id = auth.uid() and u.device_id = f.dev for update;
  if d.id is null then raise exception 'This device is not found. Sign in again.'; end if;
  if d.status = 'approved' then return jsonb_build_object('status', 'approved'); end if;
  select upper(p.full_name) into nm from public.profiles p where p.id = auth.uid() and p.status = 'active';
  if not found then raise exception 'This login is not active.'; end if;
  if d.status <> 'pending' or (d.held is null and auth.uid() is distinct from public.main_director_id()) then raise exception 'EMON HASAN must approve this device.'; end if;
  select * into x from private.proof_of_person(coalesce(d.held_at, d.first_seen));
  -- EMON HASAN's steps: the password, then the confirm step, and after 3 tries that failed only the face (or him)
  if private.only_face(auth.uid(), f.dev) and x.how is distinct from 'FACE ID OR FINGERPRINT' then
    if x.face then insert into private.face_checks (user_id, device_id, ip, country, passed, why) values (auth.uid(), f.dev, f.ip, f.country, false, d.held); end if;
    return jsonb_build_object('status', 'pending', 'face', true, 'error', '3 tries failed. Now only your Face ID or fingerprint opens it, or EMON HASAN.'); end if;
  if x.face then insert into private.face_checks (user_id, device_id, ip, country, passed, why) values (auth.uid(), f.dev, f.ip, f.country, x.how is not null, d.held); end if;
  if x.how is null then
    perform private.login_note(auth.uid(), 'not_confirmed', true, 'THE CONFIRM STEP DID NOT PASS', d.name);
    return jsonb_build_object('status', 'pending', 'face', private.only_face(auth.uid(), f.dev), 'error', 'Not confirmed. Use your Face ID, your fingerprint or the code from your email.');
  end if;
  update public.user_devices set status = 'approved', how = 'CONFIRMED BY THE PERSON', decided_at = now(), decided_by = auth.uid(), decided_by_name = nm where id = d.id;
  perform public.notify_user(public.main_director_id(), 'LOGIN CONFIRMED', coalesce(nm, 'A login') || ' · ' || coalesce(nullif(d.name, ''), 'DEVICE') || '. If this was not you or not this person, block it in Login & Access.', 'logins');
  return jsonb_build_object('status', 'approved');
end $$;
-- Face ID / fingerprint added on an approved device: from now on it counts for the confirm step
create or replace function public.passkey_known() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() or not exists (select 1 from public.user_devices d where d.user_id = auth.uid() and d.status = 'approved' and d.device_id = (select f.dev from private.login_from() f)) then return; end if;
  execute 'insert into private.login_passkeys (credential, user_id) select c.id::text, c.user_id from auth.webauthn_credentials c where c.user_id = $1 and c.created_at > now() - interval ''2 minutes'' on conflict do nothing' using auth.uid();
exception when others then null; end $$;
-- may this person confirm here (what the waiting page shows)
create or replace function public.device_hold() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('why', d.held, 'self', d.status = 'pending' and (d.held is not null or d.user_id = public.main_director_id()), 'how', d.how,
    'face', private.only_face(d.user_id, d.device_id), 'passkey', exists (select 1 from private.login_passkeys k where k.user_id = d.user_id))
    from public.user_devices d where d.user_id = auth.uid() and d.device_id = (select f.dev from private.login_from() f)), '{}'::jsonb);
$$;
revoke execute on function public.device_confirm(), public.device_hold(), public.passkey_known() from public, anon;
grant execute on function public.device_confirm(), public.device_hold(), public.passkey_known() to authenticated;

create or replace function private.open_my_newest_device(p_pick int default null) returns text
language plpgsql security definer set search_path = '' as $$
declare d public.user_devices; n int; list text;
begin
  -- two devices ask at the same time: one of them can be a stranger's, so the right one is chosen by its number
  select count(*), string_agg(x.nr || ' = ' || coalesce(nullif(x.name, ''), 'DEVICE') || coalesce(' · IP ' || x.ip_address, '') || coalesce(' · ' || x.country, '') || ' · ' || to_char(x.last_seen at time zone 'Asia/Manila', 'HH12:MI AM'), ' / ' order by x.nr)
    into n, list from (select u.*, row_number() over (order by u.first_seen) as nr from public.user_devices u where u.user_id = public.main_director_id() and u.status in ('pending', 'blocked') and u.last_seen > now() - interval '1 day') x;
  if n > 1 and p_pick is null then return 'MORE THAN ONE DEVICE WAITS, SEND THIS LINE TO CLAUDE: ' || list; end if;
  select u.* into d from public.user_devices u where u.user_id = public.main_director_id() and (n = 0 or (u.status in ('pending', 'blocked') and u.last_seen > now() - interval '1 day'))
    order by case when n = 0 then u.last_seen end desc, u.first_seen offset greatest(coalesce(p_pick, 1), 1) - 1 limit 1;
  if d.id is null then return 'NO DEVICE FOUND: sign in on your device first'; end if;
  update public.user_devices set status = 'approved', how = 'OPENED IN THE SQL EDITOR', decided_at = now() where id = d.id;
  update private.login_blocks set opened_at = now() where opened_at is null and (device_id = d.device_id or ip = d.ip_address);
  insert into public.login_log (user_id, person, event, note, device_id, device_name, ip, country) -- every use is written down
    values (d.user_id, (select upper(p.full_name) from public.profiles p where p.id = d.user_id), 'opened', 'OPENED BY HAND IN THE SQL EDITOR', d.device_id, d.name, d.ip_address, d.country);
  return 'OPENED: ' || coalesce(nullif(d.name, ''), 'DEVICE');
end $$;

-- the old sign in with an ID card and a 4-digit PIN is not used by the portal any more: closed
do $$ begin
  if to_regprocedure('public.card_login(text,text)') is not null then
    revoke execute on function public.card_login(text, text) from public, anon, authenticated;
    if exists (select 1 from pg_roles where rolname = 'service_role') then revoke execute on function public.card_login(text, text) from service_role; end if;
  end if;
end $$;

-- ---------- 6. EMON HASAN: the blocks of now, and a sign in made outside the portal ----------
create or replace function public.login_watch() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare outside jsonb := '[]';
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  begin
    select coalesce(jsonb_agg(x), '[]') into outside from (select s.created_at as at, s.user_id, upper(coalesce(p.full_name, p.email)) as person, host(s.ip) as ip from auth.sessions s join public.profiles p on p.id = s.user_id and p.status = 'active'
      where s.created_at between (select min(l.at) from public.login_log l) and now() - interval '10 minutes'
        and not exists (select 1 from public.login_log l where l.session_id = s.id) order by s.created_at desc limit 20) x;
  exception when others then outside := '[]'; end;
  return jsonb_build_object('outside', outside, 'blocks', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'at', b.at, 'until', b.until, 'why', b.why, 'device', b.device_name, 'ip', b.ip, 'place', b.place,
    'person', (select upper(p.full_name) from public.profiles p where p.id = b.user_id)) order by b.at desc), '[]') from private.login_blocks b where b.opened_at is null and b.until > now()));
end $$;
create or replace function public.login_unblock(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare b private.login_blocks;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN can open a block.'; end if;
  update private.login_blocks set opened_at = now(), opened_by = auth.uid() where id = p_id and opened_at is null returning * into b;
  if b.id is null then return; end if;
  update public.user_devices set status = 'pending' where device_id = b.device_id and status = 'blocked' and how like 'STOPPED:%';
  insert into public.login_log (user_id, person, event, note, device_id, device_name, ip, place)
    values (b.user_id, (select upper(p.full_name) from public.profiles p where p.id = b.user_id), 'opened', 'BLOCK OPENED BY EMON HASAN: ' || b.why, b.device_id, b.device_name, b.ip, b.place);
end $$;
revoke execute on function public.login_watch(), public.login_unblock(bigint) from public, anon;
grant execute on function public.login_watch(), public.login_unblock(bigint) to authenticated;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as s from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname in ('login_from', 'login_note', 'login_alarm', 'login_block', 'login_seen', 'login_opened',
      'login_closed', 'login_who', 'login_log_keep', 'proof_of_person', 'only_face', 'open_my_newest_device') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.s); end loop;
end $$;
insert into public.login_log (event, note) select 'started', 'LOGIN RECORD STARTED' where not exists (select 1 from public.login_log);

-- ---------- 7. the tables made after SQL 290: closed to a device that is not approved, as all the others ----------
do $$ declare t record; begin
  if to_regprocedure('public.known_device()') is null then return; end if;
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
      and c.relname not in ('profiles', 'employees', 'company_settings', 'legal_acceptances', 'legal_rejections', 'job_positions', 'office_hours')
      and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and p.policyname = 'approved device only') loop
    execute format('create policy "approved device only" on public.%I as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()))', t.relname);
  end loop;
end $$;

notify pgrst, 'reload schema';

select '320 OK: every login is watched · SQL 290: ' || case when bad = '' then 'OK' else 'NOT COMPLETE (' || bad || '), run it and send this line to Claude' end as result
from (select concat_ws(', ',
  case when to_regclass('private.device_sessions') is null or position('private.device_sessions' in pg_get_functiondef('public.device_ok()'::regprocedure)) = 0 then 'files' end,
  case when to_regprocedure('public.known_device()') is null or (select count(*) from pg_policies where schemaname = 'public' and policyname = 'approved device only') < 20
    or not exists (select 1 from pg_policies where schemaname = 'storage' and policyname = 'approved device only') then 'tables' end,
  case when position('device_ok' in pg_get_functiondef('public.has_module(text)'::regprocedure)) = 0 then 'menu rules' end,
  case when position('known_device' in pg_get_functiondef('public.set_my_avatar(text)'::regprocedure)) = 0 then 'photos' end) as bad) x;
