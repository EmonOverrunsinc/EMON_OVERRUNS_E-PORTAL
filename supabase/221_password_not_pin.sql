-- 3.99.578: ONE LOGIN PASSWORD (NO PIN)
-- The Director's 6-digit PIN is gone. Settings (private details) and the Director Authorization (print / download an
-- ID card) now ask for the LOGIN PASSWORD. The password is checked on the server against the login (auth.users);
-- it is never stored again. 5 wrong tries = locked 15 minutes (the try counter stays in private.vault_pins).
-- director_authorize and card_print_code are not changed: they call private.vault_check, which now checks the password.
-- Needs 204 and 208. Safe to run again.

-- the password check of one Director (counts wrong tries)
create or replace function private.vault_check(p_profile uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v private.vault_pins; h text;
begin
  select u.encrypted_password into h from auth.users u where u.id = p_profile;
  if coalesce(h, '') = '' then
    return jsonb_build_object('ok', false, 'why', 'This login has no password. Set one with Change Password.');
  end if;
  insert into private.vault_pins (profile_id, pin_hash) values (p_profile, '-') on conflict (profile_id) do nothing;
  select * into v from private.vault_pins where profile_id = p_profile for update;
  if v.locked_until > now() then
    return jsonb_build_object('ok', false, 'why', 'Locked after 5 wrong tries. Try again after ' || to_char(v.locked_until at time zone 'Asia/Manila', 'HH12:MI AM') || '.');
  end if;
  if extensions.crypt(coalesce(p_pin, ''), h) = h then
    update private.vault_pins set tries = 0, locked_until = null where profile_id = p_profile;
    return jsonb_build_object('ok', true);
  end if;
  update private.vault_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '15 minutes' end
  where profile_id = p_profile returning * into v;
  return jsonb_build_object('ok', false, 'why', case when v.locked_until > now() then 'Locked after 5 wrong tries. Try again after 15 minutes.'
    else 'Wrong password. ' || greatest(0, 5 - v.tries) || ' tries left.' end);
end $$;
revoke execute on function private.vault_check(uuid, text) from public;

-- Settings: always "password" now (no PIN to create)
create or replace function public.vault_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v private.vault_pins;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into v from private.vault_pins where profile_id = auth.uid();
  return jsonb_build_object('set', true, 'password', true, 'locked_until', case when v.locked_until > now() then v.locked_until end);
end $$;

-- open Settings private details with the login password
create or replace function public.vault_open(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  return private.vault_check(auth.uid(), p_pin);
end $$;

-- the old PIN maker is not used any more
create or replace function public.vault_set(p_pin text, p_old text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'No PIN any more. Use your login password.';
end $$;

revoke execute on function public.vault_state() from public, anon;
revoke execute on function public.vault_open(text) from public, anon;
revoke execute on function public.vault_set(text, text) from public, anon;
grant execute on function public.vault_state() to authenticated;
grant execute on function public.vault_open(text) to authenticated;
grant execute on function public.vault_set(text, text) to authenticated;

-- the old PIN hashes are cleared (only the try counter is kept)
update private.vault_pins set pin_hash = '-', tries = 0, locked_until = null where pin_hash <> '-';

notify pgrst, 'reload schema';

select '221 OK - one login password (no PIN)' as result;
