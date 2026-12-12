-- 3.99.617: FINGERPRINT FOR AUTHORIZATION
-- The Director can authorize (Settings private details, ID card print / download) with the fingerprint reader instead of
-- typing the login password. The portal runs a passkey check of the SAME login (Windows Hello fingerprint); the new
-- session's token then carries a passkey sign-in time (amr). For 2 minutes after that touch, an EMPTY password is taken
-- for the Director's own login only (never for another person's card or login). A typed password works as before.
-- Needs 221. Safe to run again.

create or replace function private.vault_check(p_profile uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v private.vault_pins; h text; fp boolean;
begin
  -- the fingerprint (passkey) touched in the last 2 minutes on this same login
  if coalesce(p_pin, '') = '' then
    select exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(auth.jwt() -> 'amr') = 'array' then auth.jwt() -> 'amr' else '[]'::jsonb end) x
      where (x ->> 'method' ~* '(passkey|webauthn|fido)'
             or not (x ->> 'method' = any (array['password', 'otp', 'oauth', 'totp', 'phone', 'sms', 'recovery', 'invite', 'sso/saml',
                                                 'magiclink', 'email/signup', 'email_change', 'token_refresh', 'anonymous', 'web3'])))
        and coalesce((x ->> 'timestamp')::numeric, 0) >= extract(epoch from now()) - 120
    ) into fp;
    if p_profile = auth.uid() and fp then return jsonb_build_object('ok', true, 'how', 'fingerprint'); end if;
    return jsonb_build_object('ok', false, 'why', 'Fingerprint not confirmed. Touch the reader again, or type your password.');
  end if;
  -- the login password (5 wrong tries = locked 15 minutes), as in 221
  select u.encrypted_password into h from auth.users u where u.id = p_profile;
  if coalesce(h, '') = '' then
    return jsonb_build_object('ok', false, 'why', 'This login has no password. Set one with Change Password.');
  end if;
  insert into private.vault_pins (profile_id, pin_hash) values (p_profile, '-') on conflict (profile_id) do nothing;
  select * into v from private.vault_pins where profile_id = p_profile for update;
  if v.locked_until > now() then
    return jsonb_build_object('ok', false, 'why', 'Locked after 5 wrong tries. Try again after ' || to_char(v.locked_until at time zone 'Asia/Manila', 'HH12:MI AM') || '.');
  end if;
  if extensions.crypt(p_pin, h) = h then
    update private.vault_pins set tries = 0, locked_until = null where profile_id = p_profile;
    return jsonb_build_object('ok', true);
  end if;
  update private.vault_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '15 minutes' end
  where profile_id = p_profile returning * into v;
  return jsonb_build_object('ok', false, 'why', case when v.locked_until > now() then 'Locked after 5 wrong tries. Try again after 15 minutes.'
    else 'Wrong password. ' || greatest(0, 5 - v.tries) || ' tries left.' end);
end $$;
revoke execute on function private.vault_check(uuid, text) from public;

notify pgrst, 'reload schema';

select '226 OK - fingerprint (passkey) authorization for the Director' as result;
