-- 349 (3.99.858): VERIFY MY NFC CARD, on every employee's own profile. Asked by EMON HASAN on 2026-12-27.
-- * After the chip of an ID card is written, My Profile of that employee shows the NFC Card with its status. The employee
--   holds the card on the phone: the server compares the code and the factory number of the chip with the own card in use.
-- * VERIFIED keeps the date. A copy is refused, recorded, and EMON HASAN gets an alert. A wrong card changes nothing on the
--   card: only the Director's own check can make a card REVOKED. It opens nothing and approves nothing.
-- * The Director sees the date of the employee's own scan with the chip of the card.
-- No saved record is changed. Run it BEFORE the new portal version. Needs 346. Safe to run again.

do $$ begin
  if to_regprocedure('public.card_chip_free(uuid,text)') is null then raise exception 'Run 346_nfc_lock_authorize.sql first, then this file again.'; end if;
end $$;

alter table private.employee_card_chips add column if not exists verified_at timestamptz; -- the employee's own last good scan

create or replace function private.chip_state(p_card uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h private.employee_card_chips; good boolean;
begin
  select * into h from private.employee_card_chips where card_id = p_card;
  if h.card_id is null then return jsonb_build_object('state', ''); end if;
  good := h.revoked_at is null and h.key_hash is not distinct from private.card_key_hash(p_card)
    and exists (select 1 from public.employee_cards c where c.id = p_card and c.status = 'active');
  return jsonb_build_object('state', case when good then 'ok' else 'revoked' end, 'at', case when good then h.matched_at else h.revoked_at end, 'by', h.matched_by_name, 'verified_at', h.verified_at);
end $$;
revoke execute on function private.chip_state(uuid) from public;

create or replace function public.card_chip_state(p_card uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  return private.chip_state(p_card);
end $$;
revoke execute on function public.card_chip_state(uuid) from public, anon;
grant execute on function public.card_chip_state(uuid) to authenticated;

-- the own card in use; null = no card, or its chip is not written yet
create or replace function public.my_card_chip() returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.chip_state(c.id) || jsonb_build_object('card_no', c.card_no, 'valid_until', c.valid_until)
    from public.employees e join public.employee_cards c on c.employee_id = e.id and c.status = 'active' join private.employee_card_chips h on h.card_id = c.id
    where e.profile_id = auth.uid() and coalesce(public.is_active(), false) and coalesce(public.known_device(), false)
    order by c.issued_at desc limit 1 $$;
revoke execute on function public.my_card_chip() from public, anon;
grant execute on function public.my_card_chip() to authenticated;

-- {ok} or {ok: false, why}
create or replace function public.my_card_verify(p_code text, p_chip text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; k text; code text := upper(btrim(coalesce(p_code, ''))); dev text := left(upper(coalesce(p_name, '')), 120); why text;
begin
  if auth.uid() is null or not coalesce(public.is_active(), false) or not coalesce(public.known_device(), false) then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform private.guard('my_card_verify', 20);
  select x.id, x.card_no, x.valid_until, h.chip_id into c
    from public.employees e join public.employee_cards x on x.employee_id = e.id and x.status = 'active' join private.employee_card_chips h on h.card_id = x.id
    where e.profile_id = auth.uid() order by x.issued_at desc limit 1;
  if c.id is null then return jsonb_build_object('ok', false, 'why', 'Your ID card has no NFC chip yet.'); end if;
  select upper(x.secret) into k from private.employee_card_keys x where x.card_id = c.id;
  if k is null or code <> 'EMONID|' || upper(c.card_no) || '|' || k then
    perform private.login_note(auth.uid(), 'nfc_unknown', true, 'VERIFY · NOT THE OWN CARD', dev);
    return jsonb_build_object('ok', false, 'why', 'This is not your ID card.');
  end if;
  if coalesce(p_chip, '') = '' then return jsonb_build_object('ok', false, 'why', 'This phone did not read the number of the chip. Update the app, then try again.'); end if;
  if c.chip_id is not null and c.chip_id <> private.chip_id(p_chip) then
    perform private.login_note(auth.uid(), 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · VERIFY · ' || dev || '. The code of this card is in another card or phone. Make a new card for this person.');
    return jsonb_build_object('ok', false, 'why', 'COPIED CARD. This is not the chip of your ID card.');
  end if;
  why := case
    when c.valid_until < (now() at time zone 'Asia/Manila')::date then 'Your ID card is no longer valid.'
    when c.chip_id is null or private.chip_state(c.id) ->> 'state' <> 'ok' then 'NFC REVOKED. Ask the Director to check your ID card.' end;
  if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
  update private.employee_card_chips set verified_at = now() where card_id = c.id;
  perform private.login_note(auth.uid(), 'nfc_match', false, c.card_no || ' · OWN PROFILE', dev);
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.my_card_verify(text, text, text) from public, anon;
grant execute on function public.my_card_verify(text, text, text) to authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.my_card_verify(text,text,text)') is not null and to_regprocedure('public.my_card_chip()') is not null
    and position('private.chip_state(' in pg_get_functiondef('public.card_chip_state(uuid)'::regprocedure)) > 0
  then '349 OK - Verify NFC Card on every employee profile' else 'NOT READY - send this message to Claude' end as result;
