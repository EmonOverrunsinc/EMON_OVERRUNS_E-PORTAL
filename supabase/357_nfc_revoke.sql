-- 357 (3.99.875): REVOKE THE NFC OF AN ID CARD, and the date it was written. Asked by EMON HASAN on 2026-12-31.
-- * When the NFC is written the portal shows the written date, the status and Revoke; Write NFC is hidden.
-- * card_nfc_revoke: that NFC is useless at once: sign in, authorization, Check Card, My Profile and the USB reader. The ID
--   card, its EOID and its QR code stay. After it the NFC can be written again (355), on the same chip or on a new blank card.
-- * An NFC with the status REVOKED does not open the sign in any more (before: only the approvals refused it).
-- * written_at: the day of the writing. A later check of the card does not change it. For an NFC written before, the day comes
--   from the Login History.
-- No other saved record is changed. Run it BEFORE the new portal version. Needs 355. Safe to run again.

do $$ begin
  if to_regprocedure('private.nfc_change(uuid)') is null then raise exception 'Run 355_nfc_rewrite.sql first, then this file again.'; end if;
end $$;

alter table private.employee_card_chips add column if not exists written_at timestamptz;
update private.employee_card_chips h set written_at = coalesce(
    (select max(l.at) from public.login_log l where l.event = 'nfc_written' and (l.note = c.card_no or l.note like c.card_no || ' · %')),
    (select min(l.at) from public.login_log l where l.event = 'nfc_match' and l.note = c.card_no), h.matched_at)
  from public.employee_cards c where c.id = h.card_id and h.written_at is null;

create or replace function private.chip_state(p_card uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h private.employee_card_chips; good boolean; more jsonb;
begin
  more := jsonb_build_object('unfinished', exists (select 1 from private.employee_card_chips_new n where n.card_id = p_card),
    'old', (select count(*) from private.employee_card_chips_old o where o.card_id = p_card));
  select * into h from private.employee_card_chips where card_id = p_card;
  if h.card_id is null then return more || jsonb_build_object('state', ''); end if;
  good := h.revoked_at is null and (h.own_code or h.key_hash is not distinct from private.card_key_hash(p_card))
    and exists (select 1 from public.employee_cards c where c.id = p_card and c.status = 'active');
  return more || jsonb_build_object('state', case when good then 'ok' else 'revoked' end, 'at', case when good then h.matched_at else h.revoked_at end,
    'written_at', coalesce(h.written_at, h.matched_at), 'by', h.matched_by_name, 'verified_at', h.verified_at, 'own', h.own_code);
end $$;
revoke execute on function private.chip_state(uuid) from public;

create or replace function private.nfc_change(p_card uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare n private.employee_card_chips_new; stopped boolean;
begin
  select * into n from private.employee_card_chips_new x where x.card_id = p_card;
  insert into private.employee_card_chips_old (card_id, key_hash, chip_id, written_at, ended_by_name)
    select h.card_id, h.key_hash, h.chip_id, coalesce(h.written_at, h.matched_at), private.my_name() from private.employee_card_chips h where h.card_id = p_card and h.key_hash <> 'revoked';
  stopped := found;
  update private.employee_card_chips set chip_id = null where chip_id = n.chip_id and card_id <> p_card; -- only an undone card (chip_other, chip_locked)
  insert into private.employee_card_chips as h (card_id, key_hash, chip_id, matched_at, matched_by_name, own_code, written_at)
    values (p_card, n.key_hash, n.chip_id, now(), private.my_name(), true, now())
    on conflict (card_id) do update set key_hash = excluded.key_hash, chip_id = excluded.chip_id, matched_at = excluded.matched_at, matched_by_name = excluded.matched_by_name,
      own_code = true, written_at = excluded.written_at, revoked_at = null, verified_at = null;
  delete from private.employee_card_chips_new where card_id = p_card;
  perform private.login_note(auth.uid(), 'nfc_written', false, (select c.card_no from public.employee_cards c where c.id = p_card) || case when stopped then ' · THE OLD NFC STOPPED' else '' end, null);
end $$;
revoke execute on function private.nfc_change(uuid) from public;

create or replace function private.nfc_use(p_code text, p_name text, p_chip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; c public.employee_cards; own uuid; nm text; dev text := left(upper(coalesce(p_name, '')), 120);
begin
  select * into r from private.nfc_read(p_code, p_chip);
  if r.state = '' then return jsonb_build_object('state', ''); end if;
  if r.state = 'unknown' then
    perform private.login_note(null, 'nfc_unknown', true, split_part(upper(btrim(p_code)), '|', 2) || ' · WRONG CODE', dev);
    return jsonb_build_object('state', 'unknown');
  end if;
  select * into c from public.employee_cards x where x.id = r.card;
  select e.profile_id, upper(concat_ws(' ', nullif(btrim(e.first_name), ''), nullif(btrim(e.middle_name), ''), nullif(btrim(e.last_name), ''))) into own, nm from public.employees e where e.id = c.employee_id;
  if auth.uid() is not null then
    if auth.uid() = own and r.state = 'ok' then perform private.login_note(own, 'nfc_login', false, c.card_no, dev); end if;
    return jsonb_build_object('state', '');
  end if;
  if r.state = 'ok' and exists (select 1 from private.employee_card_chips h where h.card_id = c.id and h.revoked_at is not null) then r.state := 'old'; end if; -- NFC REVOKED
  if r.state = 'copy' then
    perform private.login_note(own, 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev, null, nm);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · ' || coalesce(nm, '') || ' · ' || dev || '. The code of this card is in another card or phone. Write the NFC of this card again: the copy stops.');
  elsif r.state in ('old', 'unfinished') then
    perform private.login_note(own, 'nfc_old', true, c.card_no || case when r.state = 'old' then ' · REPLACED OR REVOKED' else ' · NOT FINISHED' end, dev, null, nm);
  else
    perform private.login_note(own, 'nfc_used', c.status <> 'active', c.card_no || case when c.status <> 'active' then ' · CARD NOT IN USE' when coalesce(p_chip, '') = '' then ' · CHIP NUMBER NOT READ' else '' end, dev, null, nm);
    return jsonb_build_object('state', 'ok', 'code', (select 'EMONID|' || upper(c.card_no) || '|' || upper(k.secret) from private.employee_card_keys k where k.card_id = c.id));
  end if;
  return jsonb_build_object('state', r.state);
end $$;
revoke execute on function private.nfc_use(text, text, text) from public;

create or replace function public.card_nfc_revoke(p_card uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; h private.employee_card_chips;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into c from public.employee_cards where id = p_card for update;
  if c.id is null then raise exception 'ID card not found.'; end if;
  select * into h from private.employee_card_chips x where x.card_id = c.id;
  if h.card_id is null then raise exception 'The NFC of card % is not written yet.', c.card_no; end if;
  if h.key_hash <> 'revoked' then
    insert into private.employee_card_chips_old (card_id, key_hash, chip_id, written_at, ended_by_name) values (c.id, h.key_hash, h.chip_id, coalesce(h.written_at, h.matched_at), private.my_name());
    -- own_code with no real mark: no code in any chip fits this card now, also not the code of its QR
    update private.employee_card_chips set key_hash = 'revoked', own_code = true, chip_id = null, revoked_at = now(), verified_at = null where card_id = c.id;
    delete from private.card_passes p using public.employees e where e.id = c.employee_id and p.profile_id = e.profile_id;
    perform private.login_note(auth.uid(), 'nfc_revoked', false, c.card_no || ' · BY THE DIRECTOR', null);
  end if;
  delete from private.employee_card_chips_new where card_id = c.id;
  return private.chip_state(c.id);
end $$;
revoke execute on function public.card_nfc_revoke(uuid) from public, anon;
grant execute on function public.card_nfc_revoke(uuid) to authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_nfc_revoke(uuid)') is not null
    and position('written_at' in pg_get_functiondef('private.chip_state(uuid)'::regprocedure)) > 0
    and position('NFC REVOKED' in pg_get_functiondef('private.nfc_use(text,text,text)'::regprocedure)) > 0
  then '357 OK - Revoke the NFC, and the date it was written' else 'NOT READY - send this message to Claude' end as result;
