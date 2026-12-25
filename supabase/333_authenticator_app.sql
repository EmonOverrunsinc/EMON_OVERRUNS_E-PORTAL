-- =====================================================================
-- 333: AUTHENTICATOR APP (3.99.802). Paste all of it in Supabase > SQL Editor > New query and press Run.
-- Safe to run again. Run it after 331. The pages used today keep working after it.
-- EMON HASAN's rules (2026-12-25): each person links an authenticator app (Google Authenticator, Microsoft Authenticator ...)
-- from My Profile. Its 6-digit code is NOT asked at every login: only when a login is stopped (new country, hidden network)
-- or comes from a new device. It is also the person's own way back in.
-- 1. Linking, new recovery codes and removing need a device that is open AND the login password or fingerprint: somebody who
--    only has the password cannot link an app of their own.
-- 2. A code works one time. 5 wrong codes from any device = locked 1 hour, and the person and EMON HASAN are told.
--    3 failed tries on a stopped device = only Face ID, as before (SQL 320).
-- 3. 8 recovery codes, each one time, kept only as a hash. EMON HASAN can remove the app of a person who lost the phone.
-- =====================================================================
begin;
do $$ begin
  if to_regprocedure('private.only_face(uuid,text)') is null or to_regprocedure('private.my_device()') is null then raise exception 'Run SQL 320 and 322 first.'; end if;
end $$;

create table if not exists private.login_otp (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  secret bytea,                -- the app that is linked (null: none)
  linked_at timestamptz,
  new_secret bytea,            -- being linked now: counts only after its first right code
  new_until timestamptz,
  last_step bigint not null default 0, -- a code works one time
  tries int not null default 0,
  locked_until timestamptz
);
create table if not exists private.login_otp_codes (
  user_id uuid not null references public.profiles(id) on delete cascade,
  hash text not null,
  used_at timestamptz,
  primary key (user_id, hash)
);
revoke all on private.login_otp, private.login_otp_codes from public, anon, authenticated;

-- ---------- 1. the 6-digit code (RFC 6238: SHA-1, 30 seconds, 6 digits: what every authenticator app uses) ----------
create or replace function private.otp_code(p_secret bytea, p_step bigint) returns text
language plpgsql immutable strict set search_path = '' as $$
declare h bytea := extensions.hmac(int8send(p_step), p_secret, 'sha1'); o int := get_byte(h, 19) & 15;
begin
  return lpad(((((get_byte(h, o) & 127)::bigint << 24) | (get_byte(h, o + 1) << 16) | (get_byte(h, o + 2) << 8) | get_byte(h, o + 3)) % 1000000)::text, 6, '0');
end $$;
-- the step of a right code (now, or 30 seconds before or after: a phone clock is never exact), else null
create or replace function private.otp_step(p_secret bytea, p_code text, p_after bigint) returns bigint
language sql stable set search_path = '' as $$
  select s from generate_series(floor(extract(epoch from now()) / 30)::bigint - 1, floor(extract(epoch from now()) / 30)::bigint + 1) s
   where s > p_after and private.otp_code(p_secret, s) = p_code order by s limit 1;
$$;
create or replace function private.base32(p bytea) returns text
language sql immutable strict set search_path = '' as $$
  select string_agg(substr('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', substr(b.bits, i, 5)::bit(5)::int + 1, 1), '' order by i)
    from (select string_agg(get_byte(p, n)::bit(8)::text, '' order by n) bits from generate_series(0, length(p) - 1) n) b, generate_series(1, length(p) * 8, 5) i;
$$;
-- 8 new recovery codes; the old ones stop working
create or replace function private.otp_new_codes(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare list text[] := '{}'; c text;
begin
  delete from private.login_otp_codes where user_id = p_user;
  for i in 1..8 loop
    c := substr(private.base32(extensions.gen_random_bytes(10)), 1, 10);
    insert into private.login_otp_codes (user_id, hash) values (p_user, private.code_hash(p_user, c));
    list := list || (substr(c, 1, 5) || '-' || substr(c, 6));
  end loop;
  return to_jsonb(list);
end $$;
-- the check at a login: the code of the app, or a recovery code. Counts the wrong tries of the person on ALL devices
create or replace function private.otp_check(p_user uuid, p_code text, out ok boolean, out how text, out why text)
language plpgsql security definer set search_path = '' as $$
declare k private.login_otp; v text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')); s bigint; nm text;
begin
  ok := false;
  select * into k from private.login_otp where user_id = p_user and secret is not null for update;
  if not found then why := 'No authenticator app is linked to this login.'; return; end if;
  if k.locked_until > now() then why := 'Locked after 5 wrong codes. Try again after ' || to_char(k.locked_until at time zone 'Asia/Manila', 'HH12:MI AM') || '.'; return; end if;
  if v ~ '^[0-9]{6}$' then
    s := private.otp_step(k.secret, v, k.last_step);
    if s is not null then ok := true; how := 'AUTHENTICATOR APP'; end if;
  elsif length(v) = 10 then
    update private.login_otp_codes set used_at = now() where user_id = p_user and hash = private.code_hash(p_user, v) and used_at is null;
    if found then ok := true; how := 'RECOVERY CODE'; end if;
  end if;
  if ok then update private.login_otp set last_step = coalesce(s, last_step), tries = 0, locked_until = null where user_id = p_user; return; end if;
  update private.login_otp set tries = case when tries >= 4 then 0 else tries + 1 end, locked_until = case when tries >= 4 then now() + interval '1 hour' end where user_id = p_user;
  if k.tries >= 4 then
    why := 'Locked after 5 wrong codes. Try again after 1 hour.';
    select upper(coalesce(nullif(p.full_name, ''), p.email)) into nm from public.profiles p where p.id = p_user;
    perform public.notify_user(p_user, 'WRONG LOGIN CODES', 'Somebody with your password typed 5 wrong codes. Not you? Change your password now.', 'profile');
    if p_user is distinct from public.main_director_id() then
      perform public.notify_user(public.main_director_id(), 'WRONG LOGIN CODES', coalesce(nm, 'A login') || ': 5 wrong authenticator codes. Open Login & Access.', 'logins');
    end if;
  else why := 'Wrong code. ' || 4 - k.tries || ' tries left. Each code works one time.'; end if;
end $$;

-- ---------- 2. My Profile > Authenticator App ----------
-- is it linked; EMON HASAN sees it for every login (never the key or the codes)
create or replace function public.otp_state(p_user uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := coalesce(p_user, auth.uid());
begin
  if not public.is_active() or not public.known_device() or (u <> auth.uid() and not public.is_main_director()) then raise exception 'Not allowed.'; end if;
  return coalesce((select jsonb_build_object('on', true, 'since', k.linked_at, 'codes', (select count(*) from private.login_otp_codes c where c.user_id = u and c.used_at is null))
    from private.login_otp k where k.user_id = u and k.secret is not null), jsonb_build_object('on', false));
end $$;
create or replace function private.otp_may(p_pin text) returns jsonb -- an open device, and the login password (or the fingerprint now)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() or not public.known_device() then raise exception 'Open this device first.'; end if;
  return private.vault_check(auth.uid(), p_pin);
end $$;
create or replace function public.otp_start(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := private.otp_may(p_pin); s bytea; k text; who text;
begin
  if not coalesce((v ->> 'ok')::boolean, false) then return v; end if;
  s := extensions.gen_random_bytes(20); k := private.base32(s);
  insert into private.login_otp (user_id, new_secret, new_until) values (auth.uid(), s, now() + interval '15 minutes')
    on conflict (user_id) do update set new_secret = excluded.new_secret, new_until = excluded.new_until; -- the old app works until the new one is confirmed
  select coalesce(nullif(p.username, ''), split_part(p.email, '@', 1), 'login') into who from public.profiles p where p.id = auth.uid();
  return jsonb_build_object('ok', true, 'key', k, 'uri', 'otpauth://totp/EMON%20OVERRUNS:' || regexp_replace(who, '[^A-Za-z0-9._-]', '', 'g') || '?secret=' || k || '&issuer=EMON%20OVERRUNS');
end $$;
create or replace function public.otp_link(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k private.login_otp; s bigint; was boolean;
begin
  if not public.is_active() or not public.known_device() then raise exception 'Open this device first.'; end if;
  select * into k from private.login_otp where user_id = auth.uid() for update;
  if k.new_secret is null or k.new_until < now() then return jsonb_build_object('ok', false, 'old', true, 'why', 'This QR code is too old. Start again.'); end if;
  s := private.otp_step(k.new_secret, regexp_replace(coalesce(p_code, ''), '\D', '', 'g'), 0);
  if s is null then return jsonb_build_object('ok', false, 'why', 'Wrong code. Type the 6 numbers the app shows now. The phone clock must be automatic.'); end if;
  was := k.secret is not null;
  update private.login_otp set secret = new_secret, linked_at = now(), new_secret = null, new_until = null, last_step = s, tries = 0, locked_until = null where user_id = auth.uid();
  perform private.login_note(auth.uid(), 'otp_on', false, case when was then 'REPLACED THE OLD APP' end, (private.my_device()).name);
  perform public.notify_user(auth.uid(), 'AUTHENTICATOR APP LINKED', 'Not you? Remove it in My Profile and change your password.', 'profile');
  return jsonb_build_object('ok', true, 'codes', private.otp_new_codes(auth.uid()));
end $$;
create or replace function public.otp_codes(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb := private.otp_may(p_pin);
begin
  if not coalesce((v ->> 'ok')::boolean, false) then return v; end if;
  if not exists (select 1 from private.login_otp where user_id = auth.uid() and secret is not null) then raise exception 'Link the authenticator app first.'; end if;
  perform private.login_note(auth.uid(), 'otp_codes', false, null, (private.my_device()).name);
  return jsonb_build_object('ok', true, 'codes', private.otp_new_codes(auth.uid()));
end $$;
-- p_user: EMON HASAN removes the app of a person who lost the phone
create or replace function public.otp_remove(p_pin text, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := coalesce(p_user, auth.uid()); v jsonb;
begin
  if u <> auth.uid() and not public.is_main_director() then raise exception 'Only EMON HASAN can do this.'; end if;
  v := private.otp_may(p_pin);
  if not coalesce((v ->> 'ok')::boolean, false) then return v; end if;
  delete from private.login_otp_codes where user_id = u;
  delete from private.login_otp where user_id = u and secret is not null;
  if not found then return jsonb_build_object('ok', true); end if;
  perform private.login_note(u, 'otp_off', false, case when u <> auth.uid() then 'BY EMON HASAN' end, (private.my_device()).name);
  perform public.notify_user(u, 'AUTHENTICATOR APP REMOVED', case when u <> auth.uid() then 'EMON HASAN removed it. Link a new one in My Profile.' else 'Not you? Change your password now.' end, 'profile');
  return jsonb_build_object('ok', true);
end $$;

-- ---------- 3. the stopped login and the new device ----------
create or replace function public.device_otp(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.user_devices; x record; nm text;
begin
  d := private.my_device();
  if d.id is null then raise exception 'Sign in first.'; end if;
  if d.status = 'approved' then return jsonb_build_object('status', 'approved'); end if;
  if d.status <> 'pending' then raise exception 'EMON HASAN must approve this device.'; end if;
  if private.only_face(d.user_id, d.device_id) then
    return jsonb_build_object('status', 'pending', 'face', true, 'error', case when d.held is not null then '3 tries failed. Now only your Face ID or fingerprint opens it, or EMON HASAN.'
      else '3 tries failed. Use your trusted device, or wait 1 hour.' end);
  end if;
  select * into x from private.otp_check(d.user_id, p_code);
  if not x.ok then
    perform private.login_note(d.user_id, 'not_confirmed', true, 'WRONG AUTHENTICATOR CODE', d.name);
    return jsonb_build_object('status', 'pending', 'face', private.only_face(d.user_id, d.device_id), 'error', x.why);
  end if;
  select upper(p.full_name) into nm from public.profiles p where p.id = d.user_id;
  update public.user_devices set status = 'approved', how = 'CONFIRMED: ' || x.how, decided_at = now(), decided_by = d.user_id, decided_by_name = nm where id = d.id;
  perform public.notify_user(d.user_id, 'NEW DEVICE ADDED', coalesce(nullif(d.name, ''), 'A device') || ' was opened with your ' || lower(x.how) || '. Not you? Remove it in My Profile > My Devices and change your password.', 'profile');
  if d.user_id is distinct from public.main_director_id() then
    perform public.notify_user(public.main_director_id(), 'LOGIN CONFIRMED', coalesce(nm, 'A login') || ' · ' || coalesce(nullif(d.name, ''), 'DEVICE') || ' · ' || x.how || '. If this was not this person, block it in Login & Access.', 'logins');
  end if;
  return jsonb_build_object('status', 'approved');
end $$;
-- what the waiting page shows (SQL 320), and now if the person has an authenticator app
create or replace function public.device_hold() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select jsonb_build_object('why', d.held, 'self', d.status = 'pending' and (d.held is not null or d.user_id = public.main_director_id()), 'how', d.how,
    'face', private.only_face(d.user_id, d.device_id), 'passkey', exists (select 1 from private.login_passkeys k where k.user_id = d.user_id),
    'otp', d.status = 'pending' and exists (select 1 from private.login_otp o where o.user_id = d.user_id and o.secret is not null))
    from public.user_devices d where d.user_id = auth.uid() and d.device_id = (select f.dev from private.login_from() f)), '{}'::jsonb);
$$;

revoke execute on function private.otp_code(bytea, bigint), private.otp_step(bytea, text, bigint), private.base32(bytea), private.otp_new_codes(uuid), private.otp_check(uuid, text), private.otp_may(text) from public, anon, authenticated;
revoke execute on function public.otp_state(uuid), public.otp_start(text), public.otp_link(text), public.otp_codes(text), public.otp_remove(text, uuid), public.device_otp(text), public.device_hold() from public, anon;
grant execute on function public.otp_state(uuid), public.otp_start(text), public.otp_link(text), public.otp_codes(text), public.otp_remove(text, uuid), public.device_otp(text), public.device_hold() to authenticated;
commit;
notify pgrst, 'reload schema';
-- the test code of the standard (RFC 6238): 287082
select case when private.otp_code(convert_to('12345678901234567890', 'UTF8'), 1) = '287082' then '333 OK - the authenticator app is ready' else '333 PROBLEM - send this line to Claude' end as result;
