-- =====================================================================
-- 338: PASSCODE AFTER THE ID CARD (3.99.811). Paste all of it in Supabase > SQL Editor > New query and press Run.
-- Safe to run again. Run it after 333. The pages used today keep working after it.
-- EMON HASAN's rule (2026-12-25): after the NFC scan of the ID card a 6-digit passcode is asked, not the password.
-- 1. Each person makes the passcode in My Profile, with the login password or the fingerprint.
-- 2. It works only with the person's own valid ID card AND on a device that is already open for this person. On a new device
--    the password is asked, and the rules for new and suspicious devices (SQL 320, 322, 333) stay as they are.
-- 3. Wrong passcodes count like wrong passwords: 3 stop the device. 10 wrong ones in a row remove the passcode.
-- The last line says "338 OK".
-- =====================================================================
begin;
do $$ begin
  if to_regprocedure('public.login_failed(text,text)') is null or to_regprocedure('private.otp_may(text)') is null then raise exception 'Run SQL 320, 322 and 333 first.'; end if;
end $$;

create table if not exists private.login_passcodes (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  hash text not null,
  set_at timestamptz not null default now(),
  tries int not null default 0
);
alter table private.login_passcodes enable row level security;
revoke all on private.login_passcodes from public, anon, authenticated;

-- ---------- 1. My Profile > Passcode ----------
-- the codes a stranger tries first: 111111, 123456, 654321, 121212, 123123 and the birthday
create or replace function private.passcode_weak(p_user uuid, p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_code ~ '^(\d)\1{5}$' or p_code ~ '^(\d\d)\1\1$' or p_code ~ '^(\d{3})\1$'
    or position(p_code in '01234567890123') > 0 or position(p_code in '98765432109876') > 0
    or exists (select 1 from public.employees e where e.profile_id = p_user
      and p_code in (to_char(e.date_of_birth, 'MMDDYY'), to_char(e.date_of_birth, 'DDMMYY'), to_char(e.date_of_birth, 'YYMMDD')));
$$;
create or replace function public.passcode_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_active() or not public.known_device() then raise exception 'Not allowed.'; end if;
  return coalesce((select jsonb_build_object('on', true, 'since', k.set_at) from private.login_passcodes k where k.user_id = auth.uid()), jsonb_build_object('on', false));
end $$;
create or replace function public.passcode_set(p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if coalesce(p_code, '') !~ '^[0-9]{6}$' then return jsonb_build_object('ok', false, 'why', 'The passcode has 6 numbers.'); end if;
  if private.passcode_weak(auth.uid(), p_code) then return jsonb_build_object('ok', false, 'weak', true, 'why', 'This passcode is too easy to guess. Choose another one.'); end if;
  v := private.otp_may(p_pin); -- an open device, and the login password or the fingerprint
  if not coalesce((v ->> 'ok')::boolean, false) then return v; end if;
  insert into private.login_passcodes (user_id, hash) values (auth.uid(), extensions.crypt(p_code, extensions.gen_salt('bf', 10)))
    on conflict (user_id) do update set hash = excluded.hash, set_at = now(), tries = 0;
  perform private.login_note(auth.uid(), 'passcode_on', false, null, (private.my_device()).name);
  perform public.notify_user(auth.uid(), 'PASSCODE SAVED', 'Not you? Remove it in My Profile and change your password.', 'profile');
  return jsonb_build_object('ok', true);
end $$;
create or replace function public.passcode_remove() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() or not public.known_device() then raise exception 'Open this device first.'; end if;
  delete from private.login_passcodes where user_id = auth.uid();
  if found then perform private.login_note(auth.uid(), 'passcode_off', false, null, (private.my_device()).name); end if;
end $$;

-- ---------- 2. the sign in page ----------
-- the person of a scanned card, only when the card may sign in now (card_state has all the rules of the card)
create or replace function private.passcode_who(p_card text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare s jsonb := public.card_state(p_card);
begin
  if s ->> 'state' is distinct from 'password' then return null; end if;
  return (select p.id from public.profiles p where lower(p.email) = lower(s ->> 'email') and p.status = 'active' limit 1);
end $$;
-- is this device open for this person
create or replace function private.passcode_here(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_devices d where d.user_id = p_user and d.device_id = (select f.dev from private.login_from() f)
    and d.status = 'approved' and d.held is null and (d.expires_at is null or d.expires_at > now()));
$$;
-- what the page asks after the scan: ready = the passcode; new_device or none = the password
create or replace function public.card_passcode_state(p_card text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid;
begin
  perform private.guard('card_passcode_state', 20);
  uid := private.passcode_who(p_card);
  if uid is null or not exists (select 1 from private.login_passcodes k where k.user_id = uid) then return 'none'; end if;
  return case when private.passcode_here(uid) then 'ready' else 'new_device' end;
end $$;
-- a new sign-in of this person, made like the server's own one after a right password; the page gets it with the one-time token
create or replace function private.passcode_session(p_user uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare s uuid := gen_random_uuid(); t text := substr(lower(private.base32(extensions.gen_random_bytes(10))), 1, 12); f record; ua text; net_ inet;
begin
  select * into f from private.login_from();
  begin ua := left(nullif(current_setting('request.headers', true), '')::json ->> 'user-agent', 300); exception when others then ua := null; end;
  begin net_ := f.ip::inet; exception when others then net_ := null; end;
  insert into auth.sessions (id, user_id, created_at, updated_at, aal, user_agent, ip) values (s, p_user, now(), now(), 'aal1', ua, net_);
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method) values (gen_random_uuid(), s, now(), now(), 'password');
  insert into auth.refresh_tokens (instance_id, user_id, token, revoked, created_at, updated_at, session_id)
    values ('00000000-0000-0000-0000-000000000000', p_user::text, t, false, now(), now(), s);
  update auth.users set last_sign_in_at = now() where id = p_user;
  return t;
end $$;
create or replace function public.card_passcode(p_card text, p_code text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid; k private.login_passcodes; b private.login_blocks; mail text;
begin
  perform private.guard('card_passcode', 10);
  uid := private.passcode_who(p_card);
  if uid is null or not private.passcode_here(uid) then return jsonb_build_object('ok', false, 'password', true); end if;
  b := private.login_block(uid);
  if b.id is not null then return jsonb_build_object('ok', false, 'blocked', true, 'minutes', greatest(1, ceil(extract(epoch from b.until - now()) / 60))::int); end if;
  select * into k from private.login_passcodes where user_id = uid for update;
  if not found then return jsonb_build_object('ok', false, 'password', true); end if;
  if coalesce(p_code, '') ~ '^[0-9]{6}$' and extensions.crypt(p_code, k.hash) = k.hash then
    update private.login_passcodes set tries = 0 where user_id = uid and tries > 0;
    return jsonb_build_object('ok', true, 'token', private.passcode_session(uid));
  end if;
  select lower(p.email) into mail from public.profiles p where p.id = uid;
  if k.tries >= 9 then
    delete from private.login_passcodes where user_id = uid;
    perform private.login_note(uid, 'passcode_off', true, '10 WRONG PASSCODES', left(upper(coalesce(p_name, '')), 120));
    perform public.notify_user(uid, 'PASSCODE REMOVED', '10 wrong passcodes were typed with your ID card. Not you? Tell EMON HASAN now. Make a new passcode in My Profile.', 'profile');
  else update private.login_passcodes set tries = tries + 1 where user_id = uid; end if;
  return jsonb_build_object('ok', false) || public.login_failed(mail, p_name);
end $$;

revoke execute on function private.passcode_weak(uuid, text), private.passcode_who(text), private.passcode_here(uuid), private.passcode_session(uuid) from public, anon, authenticated;
revoke execute on function public.passcode_state(), public.passcode_set(text, text), public.passcode_remove() from public, anon;
grant execute on function public.passcode_state(), public.passcode_set(text, text), public.passcode_remove() to authenticated;
revoke execute on function public.card_passcode_state(text), public.card_passcode(text, text, text) from public, authenticated;
grant execute on function public.card_passcode_state(text), public.card_passcode(text, text, text) to anon;

-- ---------- 3. a try: can this server make the sign-in? It is taken back at once; when it cannot, nothing of 338 is saved ----------
do $$
declare u uuid := (select x.id from auth.users x order by x.created_at limit 1);
begin
  if u is null then return; end if;
  begin
    perform private.passcode_session(u);
    raise exception 'EO_TRY_OK';
  exception when others then
    if sqlerrm <> 'EO_TRY_OK' then raise exception '338 PROBLEM, nothing was changed. Send this line to Claude: %', sqlerrm; end if;
  end;
end $$;
commit;
notify pgrst, 'reload schema';
select '338 OK - the passcode after the ID card is ready' as result;
