-- 345 (3.99.849): NFC MATCH OK, the employee's own SIGNATURE ID on the card, the record of every NFC use, and the statuses RELEASED and ACTIVE. Asked by EMON HASAN on 2026-12-27.
-- * After the chip of an ID card is written it is read again. The server compares it with the card: NFC MATCH OK, with the
--   date (locked), or NFC REVOKED when the chip holds something else, is empty, or the card is no longer in use.
-- * A released card has the status RELEASED (before: READY TO ACTIVATE). After its scan it is ACTIVE.
-- * SIGNATURE ID on the back of the card: the employee's own number (before: the number of who approved the card). It is
--   given with the card and becomes the employee's Digital Signature number at the activation.
-- * Every use of a chip is written in the Login History: the card held on a phone at the sign in, the sign in itself, and
--   each check of a chip, with the time, the IP address, the place and the device. Nobody can change or delete it.
-- * Each card belongs to ONE chip: the factory number of the chip is saved when the chip is written. The same data copied in
--   another card or in a phone has another number: the sign in refuses it, it is recorded, and EMON HASAN gets an alert.
-- No saved record is changed. Run it BEFORE the new portal version. Needs 320 and 344. Safe to run again.

do $$ begin
  if to_regprocedure('private.application_rows(uuid,uuid)') is null then raise exception 'Run 344_employee_application.sql first, then this file again.'; end if;
  if to_regprocedure('private.login_note(uuid,text,boolean,text,text,uuid,text)') is null then raise exception 'Run 320_login_watch.sql first, then this file again.'; end if;
end $$;

create table if not exists private.employee_card_chips (
  card_id uuid primary key references public.employee_cards(id) on delete cascade,
  key_hash text not null,            -- the card code the chip held at its last good check
  chip_id text,                      -- the factory number of the one chip of this card
  matched_at timestamptz, matched_by_name text,
  revoked_at timestamptz
);
create unique index if not exists employee_card_chips_one on private.employee_card_chips (chip_id);
alter table private.employee_card_chips enable row level security;
revoke all on private.employee_card_chips from public, anon, authenticated;

create or replace function private.card_key_hash(p_card uuid) returns text
language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(upper(k.secret), 'UTF8')), 'hex') from private.employee_card_keys k where k.card_id = p_card $$;
revoke execute on function private.card_key_hash(uuid) from public;

-- '' = never checked, ok, revoked
create or replace function public.card_chip_state(p_card uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare h private.employee_card_chips; good boolean;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into h from private.employee_card_chips where card_id = p_card;
  if h.card_id is null then return jsonb_build_object('state', ''); end if;
  good := h.revoked_at is null and h.key_hash is not distinct from private.card_key_hash(p_card)
    and exists (select 1 from public.employee_cards c where c.id = p_card and c.status = 'active');
  return jsonb_build_object('state', case when good then 'ok' else 'revoked' end, 'at', case when good then h.matched_at else h.revoked_at end, 'by', h.matched_by_name);
end $$;
revoke execute on function public.card_chip_state(uuid) from public, anon;
grant execute on function public.card_chip_state(uuid) to authenticated;

-- the factory number of a chip: 7 bytes. A phone that plays a card has 4: '' = not usable
create or replace function private.chip_id(p_chip text) returns text
language sql immutable set search_path = '' as $$
  select case when x ~ '^[0-9A-F]{14}$' then x else '' end from (select upper(regexp_replace(coalesce(p_chip, ''), '[^0-9A-Fa-f]', '', 'g')) as x) q $$;
revoke execute on function private.chip_id(text) from public;

-- p_code: what the phone read in the chip ('' = empty, or not our card). p_chip: the factory number of the chip.
-- p_new: the chip was written just now: from now on this one is the chip of the card
create or replace function public.card_chip_check(p_card uuid, p_code text, p_chip text, p_new boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; k text; good boolean; chip text := private.chip_id(p_chip); had text;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into c from public.employee_cards where id = p_card;
  if c.id is null then raise exception 'ID card not found.'; end if;
  if c.status <> 'active' then raise exception 'Card % is not in use.', c.card_no; end if;
  select upper(x.secret) into k from private.employee_card_keys x where x.card_id = c.id;
  if k is null then raise exception 'Card % has no code.', c.card_no; end if;
  if coalesce(p_chip, '') = '' then raise exception 'This phone did not read the number of the chip. Update the app, then try again.'; end if;
  good := upper(btrim(coalesce(p_code, ''))) = 'EMONID|' || upper(c.card_no) || '|' || k;
  if good and chip = '' then raise exception 'This kind of chip can be copied. Use an NTAG213, NTAG215 or NTAG216 card.'; end if;
  select h.chip_id into had from private.employee_card_chips h where h.card_id = c.id;
  if good and not coalesce(p_new, false) and had is not null and had <> chip then good := false; end if; -- a copy
  if good then -- a chip that was used for another card is no longer the chip of that card
    update private.employee_card_chips set chip_id = null, revoked_at = coalesce(revoked_at, now()) where chip_id = chip and card_id <> c.id;
  end if;
  insert into private.employee_card_chips as h (card_id, key_hash, chip_id, matched_at, matched_by_name, revoked_at)
  values (c.id, private.card_key_hash(c.id), case when good then chip end, case when good then now() end, case when good then private.my_name() end, case when not good then now() end)
  on conflict (card_id) do update set key_hash = excluded.key_hash, chip_id = coalesce(excluded.chip_id, h.chip_id), matched_at = coalesce(excluded.matched_at, h.matched_at),
    matched_by_name = coalesce(excluded.matched_by_name, h.matched_by_name), revoked_at = excluded.revoked_at;
  perform private.login_note(auth.uid(), case when good then 'nfc_match' else 'nfc_revoked' end, not good, c.card_no, null);
  return public.card_chip_state(p_card);
end $$;
revoke execute on function public.card_chip_check(uuid, text, text, boolean) from public, anon;
grant execute on function public.card_chip_check(uuid, text, text, boolean) to authenticated;

do $$ declare d text := pg_get_functiondef('private.application_rows(uuid,uuid)'::regprocedure); begin
  if position('''READY TO ACTIVATE''' in d) > 0 then execute replace(d, '''READY TO ACTIVATE''', '''RELEASED'''); end if;
end $$;

-- ---------- every use of a chip at the sign in ----------
-- called by the sign in page when a chip was read, and again when that person is signed in. 'copy' = the code of a card in
-- another chip than its own: the page stops there. '' = nothing against it, or the phone cannot read the number (iPhone)
create or replace function public.card_nfc_used(p_code text, p_name text default null, p_chip text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare m text[]; c public.employee_cards; own uuid; nm text; dev text := left(upper(coalesce(p_name, '')), 120); had text; seen boolean := coalesce(p_chip, '') <> '';
begin
  perform private.guard('card_nfc_used', 20);
  m := regexp_match(upper(btrim(coalesce(p_code, ''))), '^EMONID\|(EOID-[0-9]{4}-[0-9]{4,})\|([0-9A-F]{40})$');
  if m is null then return ''; end if;
  select x.* into c from public.employee_cards x join private.employee_card_keys k on k.card_id = x.id where x.card_no = m[1] and upper(k.secret) = m[2];
  if c.id is null then perform private.login_note(null, 'nfc_unknown', true, m[1] || ' · WRONG CODE', dev); return ''; end if;
  select e.profile_id, upper(concat_ws(' ', nullif(btrim(e.first_name), ''), nullif(btrim(e.middle_name), ''), nullif(btrim(e.last_name), ''))) into own, nm from public.employees e where e.id = c.employee_id;
  if auth.uid() is not null then
    if auth.uid() = own then perform private.login_note(own, 'nfc_login', false, c.card_no, dev); end if;
    return '';
  end if;
  select h.chip_id into had from private.employee_card_chips h where h.card_id = c.id;
  if seen and had is not null and had <> private.chip_id(p_chip) then
    perform private.login_note(own, 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev, null, nm);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · ' || coalesce(nm, '') || ' · ' || dev || '. The code of this card is in another card or phone. Make a new card for this person.');
    return 'copy';
  end if;
  perform private.login_note(own, 'nfc_used', c.status <> 'active', c.card_no || case when c.status <> 'active' then ' · CARD NOT IN USE' when not seen then ' · CHIP NUMBER NOT READ' else '' end, dev, null, nm);
  return '';
end $$;
revoke execute on function public.card_nfc_used(text, text, text) from public;
grant execute on function public.card_nfc_used(text, text, text) to anon, authenticated;

-- ---------- the employee's own SIGNATURE ID ----------
create table if not exists private.card_sign_ids (
  card_id uuid primary key references public.employee_cards(id) on delete cascade,
  serial text not null unique
);
alter table private.card_sign_ids enable row level security;
revoke all on private.card_sign_ids from public, anon, authenticated;

create or replace function private.new_sign_id() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare sn text;
begin
  loop
    sn := 'EOES-' || to_char(current_date, 'YYYY') || '-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 4)) || '-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 4));
    exit when not exists (select 1 from private.esign_keys where serial = sn) and not exists (select 1 from private.card_sign_ids where serial = sn);
  end loop;
  return sn;
end $$;
revoke execute on function private.new_sign_id() from public;

-- the number printed on a card: the one its Digital Signature has already, else a new one kept for it
create or replace function public.card_sign_id(p_card uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare sn text;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  perform 1 from public.employee_cards c where c.id = p_card for update;
  if not found then raise exception 'ID card not found.'; end if;
  select serial into sn from private.card_sign_ids where card_id = p_card;
  if sn is null then
    select k.serial into sn from private.esign_keys k where k.card_id = p_card order by k.issued_at desc limit 1;
    insert into private.card_sign_ids (card_id, serial) values (p_card, coalesce(sn, private.new_sign_id())) returning serial into sn;
  end if;
  return sn;
end $$;
revoke execute on function public.card_sign_id(uuid) from public, anon;
grant execute on function public.card_sign_id(uuid) to authenticated;

-- the activation gives the Digital Signature the number printed on the card (199 gave a new one)
create or replace function private.esign_issue(p_employee uuid, p_card uuid, p_until date) returns text
language plpgsql security definer set search_path = '' as $$
declare sn text;
begin
  update private.esign_keys set status = 'ended', ended_at = now() where employee_id = p_employee and status = 'active';
  select serial into sn from private.card_sign_ids where card_id = p_card;
  if sn is not null then -- the same card is active again: the number on it stays
    update private.esign_keys set status = 'active', ended_at = null, valid_until = coalesce(p_until, valid_until) where serial = sn and card_id = p_card and employee_id = p_employee;
    if found then return sn; end if;
  end if;
  sn := coalesce(sn, private.new_sign_id());
  insert into private.esign_keys (employee_id, card_id, serial, secret, valid_until)
  values (p_employee, p_card, sn, encode(extensions.gen_random_bytes(32), 'hex'), coalesce(p_until, current_date + 180));
  return sn;
end $$;
revoke execute on function private.esign_issue(uuid, uuid, date) from public;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_chip_check(uuid,text,text,boolean)') is not null
    and to_regprocedure('public.card_sign_id(uuid)') is not null
    and position('''RELEASED''' in pg_get_functiondef('private.application_rows(uuid,uuid)'::regprocedure)) > 0
  then '345 OK - NFC match, no copies, NFC record, own signature ID, RELEASED and ACTIVE' else 'NOT READY - send this message to Claude' end as result;
