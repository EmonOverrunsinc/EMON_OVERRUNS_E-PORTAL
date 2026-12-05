-- 3.99.507: ONE PIN FOR THE DIRECTOR
-- The Director's 6-digit Settings PIN (SQL 204) is now also the Director Authorization PIN (printing / downloading an ID card):
--  * the Director signed in: only the PIN (no card scan)
--  * someone else's login: the Director's ID card (scanned) and the same Director's 6-digit PIN
-- The old 4-number authorization PIN of the Director is no longer used. 5 wrong tries = locked 15 minutes (the same count
-- as Settings). Employees keep their own 4-number PIN. Needs 171 and 204. Safe to run again.

-- the PIN check of one Director (counts wrong tries, the lock is shared with Settings)
create or replace function private.vault_check(p_profile uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v private.vault_pins;
begin
  select * into v from private.vault_pins where profile_id = p_profile for update;
  if v.profile_id is null then return jsonb_build_object('ok', false, 'why', 'No PIN yet. Open Settings once to create your 6-digit PIN.'); end if;
  if v.locked_until > now() then return jsonb_build_object('ok', false, 'why', 'Locked after 5 wrong tries. Try again after ' || to_char(v.locked_until at time zone 'Asia/Manila', 'HH12:MI AM') || '.'); end if;
  if extensions.crypt(coalesce(p_pin, ''), v.pin_hash) = v.pin_hash then
    update private.vault_pins set tries = 0, locked_until = null where profile_id = p_profile;
    return jsonb_build_object('ok', true);
  end if;
  update private.vault_pins set tries = tries + 1, locked_until = case when tries + 1 >= 5 then now() + interval '15 minutes' end where profile_id = p_profile
  returning * into v;
  return jsonb_build_object('ok', false, 'why', case when v.locked_until > now() then 'Locked after 5 wrong tries. Try again after 15 minutes.' else 'Wrong PIN. ' || greatest(0, 5 - v.tries) || ' tries left.' end);
end $$;
revoke execute on function private.vault_check(uuid, text) from public;

create or replace function public.director_authorize(p_code text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare m text[]; c public.employee_cards; sec text; e public.employees; pr public.profiles; r jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  -- the Director signed in: the PIN alone
  if public.is_admin() and coalesce(trim(p_code), '') = '' then
    select * into pr from public.profiles where id = auth.uid();
    r := private.vault_check(pr.id, p_pin);
    return case when (r->>'ok')::boolean then jsonb_build_object('ok', true, 'name', upper(pr.full_name), 'card_no', null) else r end;
  end if;
  m := regexp_match(upper(trim(coalesce(p_code, ''))), '^EMONID\|(EOID-[0-9]{4}-[0-9]{4,})\|([0-9A-F]{40})$');
  if m is null then return jsonb_build_object('ok', false, 'why', 'This is not an EMON OVERRUNS ID card.'); end if;
  select * into c from public.employee_cards where card_no = m[1];
  select k.secret into sec from private.employee_card_keys k where k.card_id = c.id;
  if c.id is null or sec is distinct from m[2] then return jsonb_build_object('ok', false, 'why', 'This ID card is not valid.'); end if;
  if c.status <> 'active' or c.valid_until < current_date then return jsonb_build_object('ok', false, 'why', 'This ID card is no longer valid.'); end if;
  select * into e from public.employees where id = c.employee_id;
  select * into pr from public.profiles where id = e.profile_id;
  if pr.id is null or pr.role <> 'admin' or pr.status <> 'active' then return jsonb_build_object('ok', false, 'why', 'Only a Director''s ID card can authorize.'); end if;
  r := private.vault_check(pr.id, p_pin);
  return case when (r->>'ok')::boolean then jsonb_build_object('ok', true, 'name', upper(pr.full_name), 'card_no', c.card_no) else r end;
end $$;
revoke execute on function public.director_authorize(text, text) from public, anon;
grant execute on function public.director_authorize(text, text) to authenticated;

notify pgrst, 'reload schema';

select '208 OK - one PIN: the Settings PIN is also the Director Authorization PIN' as result;
