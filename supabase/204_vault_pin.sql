-- 3.99.494: THE VAULT PIN (Settings · Director only)
-- Settings holds the sensitive tools (logins and access, devices, EVA records, document log, terms, backup, file clean-up).
-- It opens only with a 6-digit PIN: the first time the Director creates it; after that it is asked every time.
--  * the PIN is kept only as a bcrypt hash (never the digits)
--  * 5 wrong tries = locked for 15 minutes
--  * a change needs the old PIN
-- Needs pgcrypto (extensions schema). Safe to run again.

create table if not exists private.vault_pins (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  pin_hash text not null,
  set_at timestamptz not null default now(),
  tries int not null default 0,
  locked_until timestamptz
);
revoke all on private.vault_pins from public, anon, authenticated;

-- is a PIN set? (and is it locked now?)
create or replace function public.vault_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v private.vault_pins;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into v from private.vault_pins where profile_id = auth.uid();
  return jsonb_build_object('set', v.profile_id is not null, 'locked_until', case when v.locked_until > now() then v.locked_until end);
end $$;

-- create the PIN (first time), or change it (needs the old PIN)
create or replace function public.vault_set(p_pin text, p_old text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v private.vault_pins;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{6}$' then raise exception 'The PIN is 6 digits.'; end if;
  if p_pin ~ '^(.)\1{5}$' or p_pin in ('123456', '654321', '012345', '543210') then raise exception 'Choose a PIN that is not easy to guess.'; end if;
  select * into v from private.vault_pins where profile_id = auth.uid() for update;
  if v.profile_id is not null then
    if v.locked_until > now() then raise exception 'Locked. Try again after %.', to_char(v.locked_until at time zone 'Asia/Manila', 'HH12:MI AM'); end if;
    if p_old is null or extensions.crypt(p_old, v.pin_hash) <> v.pin_hash then
      update private.vault_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '15 minutes' end where profile_id = auth.uid();
      raise exception 'The old PIN is wrong.';
    end if;
  end if;
  insert into private.vault_pins (profile_id, pin_hash) values (auth.uid(), extensions.crypt(p_pin, extensions.gen_salt('bf', 10)))
  on conflict (profile_id) do update set pin_hash = excluded.pin_hash, set_at = now(), tries = 0, locked_until = null;
  return jsonb_build_object('ok', true);
end $$;

-- open the vault: the PIN is checked on the server
create or replace function public.vault_open(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v private.vault_pins;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into v from private.vault_pins where profile_id = auth.uid() for update;
  if v.profile_id is null then return jsonb_build_object('ok', false, 'reason', 'no_pin'); end if;
  if v.locked_until > now() then return jsonb_build_object('ok', false, 'reason', 'locked', 'until', v.locked_until); end if;
  if extensions.crypt(coalesce(p_pin, ''), v.pin_hash) = v.pin_hash then
    update private.vault_pins set tries = 0, locked_until = null where profile_id = auth.uid();
    return jsonb_build_object('ok', true);
  end if;
  update private.vault_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '15 minutes' end where profile_id = auth.uid()
  returning * into v;
  return jsonb_build_object('ok', false, 'reason', case when v.locked_until > now() then 'locked' else 'wrong' end, 'left', greatest(0, 5 - v.tries), 'until', v.locked_until);
end $$;

revoke execute on function public.vault_state() from public, anon;
revoke execute on function public.vault_set(text, text) from public, anon;
revoke execute on function public.vault_open(text) from public, anon;
grant execute on function public.vault_state() to authenticated;
grant execute on function public.vault_set(text, text) to authenticated;
grant execute on function public.vault_open(text) to authenticated;

notify pgrst, 'reload schema';

select '204 OK - Settings opens with a 6-digit PIN' as result;
