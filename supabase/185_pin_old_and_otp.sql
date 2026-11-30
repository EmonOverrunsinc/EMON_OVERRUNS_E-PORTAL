-- 3.99.450: ID CARD PIN RULES
-- * The first PIN comes from a ONE-TIME PIN (the temporary PIN printed on the ID card release paper, or a new one-time PIN
--   the Director makes): type it once, then choose your own PIN (change_temp_pin, SQL 173).
-- * Changing a PIN needs the OLD PIN (5 wrong tries lock it for 15 minutes).
-- * Only the Director may set a first PIN directly (nobody can give the Director a one-time PIN).
-- * The Director sees each employee's PIN state on the ID card page and can make a new one-time PIN (forgotten PIN).
-- Needs 032, 171 and 173. Safe to run again.

-- the first PIN without a one-time PIN: the Director only, and only when there is no PIN yet
create or replace function public.set_card_pin(p_pin text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare e uuid;
begin
  select id into e from public.employees where profile_id = auth.uid() and status = 'active';
  if e is null then raise exception 'Only an active employee has an ID card PIN'; end if;
  if exists (select 1 from private.employee_pins where employee_id = e) then
    raise exception 'You have a PIN already. Use Change PIN and type your old PIN first';
  end if;
  if not public.is_admin() then raise exception 'Ask the Director for a one-time PIN, then choose your own PIN'; end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then raise exception 'The PIN is 4 numbers'; end if;
  if p_pin ~ '^([0-9])\1{3}$' or p_pin in ('0123', '1234', '2345', '3456', '4567', '5678', '6789', '9876', '8765', '7654', '6543', '5432', '4321', '3210') then
    raise exception 'This PIN is too easy to guess. Choose another one';
  end if;
  insert into private.employee_pins (employee_id, pin_hash, set_at) values (e, private.pin_hash(e, p_pin), now());
  return true;
end $$;
revoke execute on function public.set_card_pin(text) from public, anon;
grant execute on function public.set_card_pin(text) to authenticated;

-- change the PIN: the old PIN must match
create or replace function public.change_card_pin(p_old text, p_new text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid; pn record;
begin
  select id into e from public.employees where profile_id = auth.uid() and status = 'active';
  if e is null then raise exception 'Only an active employee has an ID card PIN.'; end if;
  select * into pn from private.employee_pins where employee_id = e for update;
  if pn.employee_id is null then return jsonb_build_object('ok', false, 'why', 'You have no PIN yet.'); end if;
  if pn.must_change then return jsonb_build_object('ok', false, 'why', 'Type your one-time PIN first (Enter One-Time PIN).'); end if;
  if pn.locked_until is not null and pn.locked_until > now() then return jsonb_build_object('ok', false, 'why', 'Too many wrong PINs. Try again after 15 minutes.'); end if;
  if pn.pin_hash is distinct from private.pin_hash(e, p_old) then
    update private.employee_pins set failed = failed + 1, locked_until = case when failed + 1 >= 5 then now() + interval '15 minutes' end where employee_id = e;
    return jsonb_build_object('ok', false, 'why', 'The old PIN is not right.');
  end if;
  if coalesce(p_new, '') !~ '^[0-9]{4}$' then return jsonb_build_object('ok', false, 'why', 'The new PIN is 4 numbers.'); end if;
  if p_new = p_old then return jsonb_build_object('ok', false, 'why', 'Choose a new PIN, not the old one.'); end if;
  if p_new ~ '^([0-9])\1{3}$' or p_new in ('0123', '1234', '2345', '3456', '4567', '5678', '6789', '9876', '8765', '7654', '6543', '5432', '4321', '3210') then
    return jsonb_build_object('ok', false, 'why', 'This PIN is too easy to guess. Choose another one.');
  end if;
  update private.employee_pins set pin_hash = private.pin_hash(e, p_new), set_at = now(), failed = 0, locked_until = null where employee_id = e;
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.change_card_pin(text, text) from public, anon;
grant execute on function public.change_card_pin(text, text) to authenticated;

-- the Director: an employee's PIN state (for the ID card steps)
create or replace function public.employee_pin_state(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare pn record;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into pn from private.employee_pins where employee_id = p_employee;
  return jsonb_build_object('set', pn.employee_id is not null and not coalesce(pn.must_change, false),
    'one_time', coalesce(pn.must_change, false), 'set_at', pn.set_at, 'locked', pn.locked_until is not null and pn.locked_until > now());
end $$;
revoke execute on function public.employee_pin_state(uuid) from public, anon;
grant execute on function public.employee_pin_state(uuid) to authenticated;

notify pgrst, 'reload schema';

select '185 OK - PIN: first from a one-time PIN, change needs the old PIN' as result;
