-- 355 (3.99.871): WRITE THE NFC OF AN ID CARD AGAIN: same ID card, the OLD NFC is useless. Asked by EMON HASAN on 2026-12-31.
-- * Every writing puts its OWN new code in the chip. Before, the chip held the code of the printed QR, so an old chip could
--   not be told from the card. The EOID, the printed card and its QR code do not change.
-- * When the new NFC is written and read back, the old one stops in the same moment: sign in, authorization, Check Card and
--   My Profile refuse it ("OLD NFC"), also a copy of it, also on an iPhone, and the use is recorded. If the writing does not
--   finish, the old one stays.
-- * It may be the same chip, or a new blank card for the same EOID: then the number of the old chip stops too, so the USB
--   reader does not take it. A chip of another ID card stays LOCKED, now or in the past (346): no other card is written over it.
-- * A blank chip for a card that is printed already: the QR code on that card is scanned first, so it is the right card.
-- * nfc_cards: every employee with the status of the NFC, for the list on the ID Cards page.
-- * The codes of the chips are not kept, only their marks (sha256). No saved record is changed.
-- Run it BEFORE the new portal version. Needs 349. Safe to run again.

do $$ begin
  if to_regprocedure('private.chip_state(uuid)') is null or to_regprocedure('public.card_authorize(text,text,text)') is null then raise exception 'Run 346_nfc_lock_authorize.sql and 349_verify_my_nfc_card.sql first, then this file again.'; end if;
end $$;

-- own_code: the chip holds its own code (key_hash is its mark); else the code of the printed QR, as before 355
alter table private.employee_card_chips add column if not exists own_code boolean not null default false;

-- a chip that is being written: the old one still counts until this one is read back
create table if not exists private.employee_card_chips_new (
  card_id uuid primary key references public.employee_cards(id) on delete cascade,
  key_hash text not null, chip_id text not null, made_at timestamptz not null default now()
);
-- every NFC that was replaced: useless for good, and its chip stays with its card
create table if not exists private.employee_card_chips_old (
  id bigint generated always as identity primary key,
  card_id uuid not null references public.employee_cards(id) on delete cascade,
  key_hash text not null, chip_id text, written_at timestamptz, ended_at timestamptz not null default now(), ended_by_name text
);
create index if not exists employee_card_chips_old_card on private.employee_card_chips_old (card_id);
create index if not exists employee_card_chips_old_chip on private.employee_card_chips_old (chip_id);
alter table private.employee_card_chips_new enable row level security;
alter table private.employee_card_chips_old enable row level security;
revoke all on private.employee_card_chips_new, private.employee_card_chips_old from public, anon, authenticated;

create or replace function private.nfc_hash(p_key text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(upper(p_key), 'UTF8')), 'hex') $$;
revoke execute on function private.nfc_hash(text) from public;

-- WHAT IS THIS NFC, asked by everything that reads a chip. state: '' = not our card, unknown = wrong code (card is empty),
-- ok, copy = the right code in another chip, old = replaced by a new writing, unfinished = written, but not read back yet
create or replace function private.nfc_read(p_code text, p_chip text, out card uuid, out state text)
language plpgsql stable security definer set search_path = '' as $$
declare m text[]; c uuid; k text; qr boolean; h private.employee_card_chips;
begin
  state := '';
  m := regexp_match(upper(btrim(coalesce(p_code, ''))), '^EMONID\|(EOID-[0-9]{4}-[0-9]{4,})\|([0-9A-F]{40})$');
  if m is null then return; end if;
  state := 'unknown';
  select x.id into c from public.employee_cards x where x.card_no = m[1];
  if c is null then return; end if;
  k := private.nfc_hash(m[2]); qr := coalesce(k = private.card_key_hash(c), false);
  select * into h from private.employee_card_chips x where x.card_id = c;
  if (case when coalesce(h.own_code, false) then h.key_hash = k else qr end) then
    state := case when h.chip_id is not null and coalesce(p_chip, '') <> '' and h.chip_id <> private.chip_id(p_chip) then 'copy' else 'ok' end;
  elsif qr or exists (select 1 from private.employee_card_chips_old o where o.card_id = c and o.key_hash = k) then state := 'old';
  elsif exists (select 1 from private.employee_card_chips_new n where n.card_id = c and n.key_hash = k) then state := 'unfinished';
  else return; end if;
  card := c;
end $$;
revoke execute on function private.nfc_read(text, text) from public;

-- the lock of 346: a saved chip number changes only when it goes to the old ones in the same moment
create or replace function private.chip_locked() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.chip_id is not null and new.chip_id is distinct from old.chip_id and not private.card_undone(old.card_id)
    and not exists (select 1 from private.employee_card_chips_old o where o.card_id = old.card_id and o.chip_id = old.chip_id and o.ended_at = now()) then
    raise exception 'The chip of an ID card is locked for good.';
  end if;
  return new;
end $$;
revoke execute on function private.chip_locked() from public;

-- the other ID card this chip belongs to, now or before; null = none
create or replace function private.chip_other(p_card uuid, p_chip text) returns text
language sql stable security definer set search_path = '' as $$
  select c.card_no from (select h.card_id from private.employee_card_chips h where h.chip_id = private.chip_id(p_chip)
      union select o.card_id from private.employee_card_chips_old o where o.chip_id = private.chip_id(p_chip)) x
    join public.employee_cards c on c.id = x.card_id where x.card_id <> p_card and private.chip_id(p_chip) <> '' and not private.card_undone(x.card_id) limit 1 $$;
revoke execute on function private.chip_other(uuid, text) from public;

-- as in 346, for a portal page that is still open from before
create or replace function private.chip_refused(p_card uuid, p_chip text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare chip text := private.chip_id(p_chip); h private.employee_card_chips; other text;
begin
  if coalesce(p_chip, '') = '' then return 'This phone did not read the number of the chip. Update the app, then try again.'; end if;
  if chip = '' then return 'This kind of chip can be copied. Use an NTAG213, NTAG215 or NTAG216 card.'; end if;
  other := private.chip_other(p_card, p_chip);
  if other is not null then return 'LOCKED. This chip belongs to card ' || other || '. Use a new card.'; end if;
  select * into h from private.employee_card_chips x where x.card_id = p_card;
  if h.own_code then return 'Open the portal again, then write the NFC.'; end if;
  if h.chip_id is not null and h.chip_id <> chip then
    return 'LOCKED. Card ' || (select c.card_no from public.employee_cards c where c.id = p_card) || ' has its own chip already. Lost or damaged: make a new application.';
  end if;
  return '';
end $$;
revoke execute on function private.chip_refused(uuid, text) from public;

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
    'by', h.matched_by_name, 'verified_at', h.verified_at, 'own', h.own_code);
end $$;
revoke execute on function private.chip_state(uuid) from public;

-- ---------- the writing ----------
-- the phone asks this with the card held on it: p_code = what the chip holds now, p_qr = the QR code of the printed card.
-- {ok, code} = write this; {ok: false, qr: true} = scan the QR code first; {ok: false, why}
create or replace function public.card_nfc_new(p_card uuid, p_chip text, p_code text default '', p_qr text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; chip text := private.chip_id(p_chip); k text; other text; mine boolean; key text;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into c from public.employee_cards where id = p_card for update;
  if c.id is null or c.status <> 'active' then raise exception 'This ID card is not in use.'; end if;
  select upper(x.secret) into k from private.employee_card_keys x where x.card_id = c.id;
  if k is null then raise exception 'Card % has no code.', c.card_no; end if;
  if coalesce(p_chip, '') = '' then return jsonb_build_object('ok', false, 'why', 'This phone did not read the number of the chip. Update the app, then try again.'); end if;
  if chip = '' then return jsonb_build_object('ok', false, 'why', 'This kind of chip can be copied. Use an NTAG213, NTAG215 or NTAG216 card.'); end if;
  -- the chip of another card, also when only its content says so (written before the numbers were saved)
  other := coalesce(private.chip_other(c.id, p_chip), (select x.card_no from public.employee_cards x where x.id = (private.nfc_read(p_code, '')).card and x.id <> c.id and not private.card_undone(x.id)));
  if other is not null then return jsonb_build_object('ok', false, 'why', 'LOCKED. This chip belongs to card ' || other || '. Nothing was changed.'); end if;
  mine := (private.nfc_read(p_code, '')).card is not distinct from c.id
    or exists (select 1 from private.employee_card_chips h where h.card_id = c.id and h.chip_id = chip)
    or exists (select 1 from private.employee_card_chips_new n where n.card_id = c.id and n.chip_id = chip)
    or exists (select 1 from private.employee_card_chips_old o where o.card_id = c.id and o.chip_id = chip);
  if not mine and coalesce(c.stage, 'active') not in ('generated', 'waiting_print') then
    if coalesce(btrim(p_qr), '') = '' then return jsonb_build_object('ok', false, 'qr', true); end if;
    if upper(btrim(p_qr)) <> 'EMONID|' || upper(c.card_no) || '|' || k then return jsonb_build_object('ok', false, 'why', 'This is not the QR code of card ' || c.card_no || '. Nothing was changed.'); end if;
  end if;
  key := upper(encode(extensions.gen_random_bytes(20), 'hex'));
  insert into private.employee_card_chips_new as n (card_id, key_hash, chip_id, made_at) values (c.id, private.nfc_hash(key), chip, now())
    on conflict (card_id) do update set key_hash = excluded.key_hash, chip_id = excluded.chip_id, made_at = excluded.made_at;
  return jsonb_build_object('ok', true, 'code', 'EMONID|' || upper(c.card_no) || '|' || key);
end $$;
revoke execute on function public.card_nfc_new(uuid, text, text, text) from public, anon;
grant execute on function public.card_nfc_new(uuid, text, text, text) to authenticated;

-- the written chip was read back: it is the NFC of the card from now on, and the one before is old
create or replace function private.nfc_change(p_card uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare n private.employee_card_chips_new; stopped boolean;
begin
  select * into n from private.employee_card_chips_new x where x.card_id = p_card;
  insert into private.employee_card_chips_old (card_id, key_hash, chip_id, written_at, ended_by_name)
    select h.card_id, h.key_hash, h.chip_id, h.matched_at, private.my_name() from private.employee_card_chips h where h.card_id = p_card;
  stopped := found;
  update private.employee_card_chips set chip_id = null where chip_id = n.chip_id and card_id <> p_card; -- only an undone card (chip_other, chip_locked)
  insert into private.employee_card_chips as h (card_id, key_hash, chip_id, matched_at, matched_by_name, own_code)
    values (p_card, n.key_hash, n.chip_id, now(), private.my_name(), true)
    on conflict (card_id) do update set key_hash = excluded.key_hash, chip_id = excluded.chip_id, matched_at = excluded.matched_at, matched_by_name = excluded.matched_by_name,
      own_code = true, revoked_at = null, verified_at = null;
  delete from private.employee_card_chips_new where card_id = p_card;
  perform private.login_note(auth.uid(), 'nfc_written', false, (select c.card_no from public.employee_cards c where c.id = p_card) || case when stopped then ' · THE OLD NFC STOPPED' else '' end, null);
end $$;
revoke execute on function private.nfc_change(uuid) from public;

-- the check of the Director, and the end of a writing. read = what was held on the phone, when it is not the NFC of the card:
-- old, copy. Neither changes the card. p_new: only from a portal page that is still open from before
create or replace function public.card_chip_check(p_card uuid, p_code text, p_chip text, p_new boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; good boolean; chip text := private.chip_id(p_chip); h private.employee_card_chips; n private.employee_card_chips_new; r record; why text; what text := '';
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into c from public.employee_cards where id = p_card for update;
  if c.id is null then raise exception 'ID card not found.'; end if;
  if c.status <> 'active' then raise exception 'Card % is not in use.', c.card_no; end if;
  if private.card_key_hash(c.id) is null then raise exception 'Card % has no code.', c.card_no; end if;
  if coalesce(p_chip, '') = '' then raise exception 'This phone did not read the number of the chip. Update the app, then try again.'; end if;
  select * into h from private.employee_card_chips x where x.card_id = c.id;
  select * into n from private.employee_card_chips_new x where x.card_id = c.id;
  select * into r from private.nfc_read(p_code, p_chip);
  good := r.state in ('ok', 'copy') and r.card = c.id;
  if r.state = 'unfinished' and r.card = c.id then
    if chip <> n.chip_id then raise exception 'This is not the card that was written.'; end if;
    why := private.chip_other(c.id, p_chip);
    if why is not null then raise exception 'LOCKED. This chip belongs to card %.', why; end if;
    perform private.nfc_change(c.id);
    return private.chip_state(c.id);
  end if;
  if r.state = 'old' and r.card = c.id or chip is distinct from h.chip_id and exists (select 1 from private.employee_card_chips_old o where o.card_id = c.id and o.chip_id = chip) then
    perform private.login_note(auth.uid(), 'nfc_old', true, c.card_no, null);
    return private.chip_state(c.id) || jsonb_build_object('read', 'old');
  end if;
  if n.chip_id = chip and chip is distinct from h.chip_id and r.state <> 'ok' then raise exception 'The new NFC was not read. Hold the card on the phone again.'; end if; -- the old one stays
  if good and chip = '' then raise exception 'This kind of chip can be copied. Use an NTAG213, NTAG215 or NTAG216 card.'; end if;
  if h.own_code and h.chip_id <> chip then -- another chip: the card itself stays as it is
    if p_new then raise exception 'Open the portal again, then write the NFC.'; end if;
    what := case when good then 'copy' else 'other' end;
    perform private.login_note(auth.uid(), case when good then 'nfc_copy' else 'nfc_unknown' end, true, c.card_no || ' · NOT ITS OWN CHIP', null);
    return private.chip_state(c.id) || jsonb_build_object('read', what);
  end if;
  if good and not coalesce(h.own_code, false) then
    why := private.chip_refused(c.id, p_chip);
    if why <> '' and (p_new or h.chip_id is null) then raise exception '%', why; end if;
    if why <> '' then good := false; end if; -- the right code in another chip: a copy
  end if;
  if good and h.chip_id is null then update private.employee_card_chips set chip_id = null where chip_id = chip and card_id <> c.id; end if; -- only an undone card (chip_refused, chip_locked)
  insert into private.employee_card_chips as x (card_id, key_hash, chip_id, matched_at, matched_by_name, revoked_at)
  values (c.id, private.card_key_hash(c.id), case when good then chip end, case when good then now() end, case when good then private.my_name() end, case when not good then now() end)
  on conflict (card_id) do update set key_hash = case when x.own_code then x.key_hash else excluded.key_hash end, chip_id = coalesce(x.chip_id, excluded.chip_id), matched_at = coalesce(excluded.matched_at, x.matched_at),
    matched_by_name = coalesce(excluded.matched_by_name, x.matched_by_name), revoked_at = excluded.revoked_at;
  if good then delete from private.employee_card_chips_new x where x.card_id = c.id and x.chip_id = chip; end if; -- that writing never reached the chip
  perform private.login_note(auth.uid(), case when good then 'nfc_match' else 'nfc_revoked' end, not good, c.card_no, null);
  return private.chip_state(c.id);
end $$;
revoke execute on function public.card_chip_check(uuid, text, text, boolean) from public, anon;
grant execute on function public.card_chip_check(uuid, text, text, boolean) to authenticated;

-- ---------- every use of a chip at the sign in ----------
-- the sign in page gives what it read; a good NFC gives back the code of the card, with which the sign in goes on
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
  if r.state = 'copy' then
    perform private.login_note(own, 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev, null, nm);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · ' || coalesce(nm, '') || ' · ' || dev || '. The code of this card is in another card or phone. Write the NFC of this card again: the copy stops.');
  elsif r.state in ('old', 'unfinished') then
    perform private.login_note(own, 'nfc_old', true, c.card_no || case when r.state = 'old' then ' · REPLACED' else ' · NOT FINISHED' end, dev, null, nm);
  else
    perform private.login_note(own, 'nfc_used', c.status <> 'active', c.card_no || case when c.status <> 'active' then ' · CARD NOT IN USE' when coalesce(p_chip, '') = '' then ' · CHIP NUMBER NOT READ' else '' end, dev, null, nm);
    return jsonb_build_object('state', 'ok', 'code', (select 'EMONID|' || upper(c.card_no) || '|' || upper(k.secret) from private.employee_card_keys k where k.card_id = c.id));
  end if;
  return jsonb_build_object('state', r.state);
end $$;
revoke execute on function private.nfc_use(text, text, text) from public;

create or replace function public.card_nfc_open(p_code text, p_name text default null, p_chip text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.guard('card_nfc_used', 20);
  return private.nfc_use(p_code, p_name, p_chip);
end $$;
revoke execute on function public.card_nfc_open(text, text, text) from public;
grant execute on function public.card_nfc_open(text, text, text) to anon, authenticated;

-- a page that is still open from before stops at 'copy'
create or replace function public.card_nfc_used(p_code text, p_name text default null, p_chip text default null) returns text
language plpgsql security definer set search_path = '' as $$
begin
  perform private.guard('card_nfc_used', 20);
  return case when private.nfc_use(p_code, p_name, p_chip) ->> 'state' in ('copy', 'old', 'unfinished') then 'copy' else '' end;
end $$;
revoke execute on function public.card_nfc_used(text, text, text) from public;
grant execute on function public.card_nfc_used(text, text, text) to anon, authenticated;

-- ---------- the scan of the Director's card is the authorization (346) ----------
-- new: an old NFC cannot authorize; code = the code of the card, for the steps that ask for it (the print of an ID card)
create or replace function public.card_authorize(p_code text, p_chip text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; h private.employee_card_chips; pr public.profiles; dev text := left(upper(coalesce(p_name, '')), 120); s uuid := private.my_session(); why text; r record;
begin
  if auth.uid() is null or s is null or not coalesce(public.is_active(), false) or not coalesce(public.known_device(), false) then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into r from private.nfc_read(p_code, p_chip);
  select * into c from public.employee_cards x where x.id = r.card;
  if c.id is null then
    perform private.login_note(auth.uid(), 'nfc_unknown', true, case when r.state = 'unknown' then split_part(upper(btrim(p_code)), '|', 2) || ' · WRONG CODE' else 'NOT AN ID CARD' end, dev);
    return jsonb_build_object('ok', false, 'why', 'This ID card is not valid.');
  end if;
  if r.state in ('old', 'unfinished') then
    perform private.login_note(auth.uid(), 'nfc_old', true, c.card_no || ' · AUTHORIZATION', dev);
    return jsonb_build_object('ok', false, 'why', case when r.state = 'old' then 'OLD NFC. It does not work any more.' else 'The new NFC is not finished. Open the ID card page and press Check Card.' end);
  end if;
  if r.state = 'copy' then
    perform private.login_note(auth.uid(), 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · AUTHORIZATION · ' || dev || '. The code of this card is in another card or phone. Write the NFC of this card again: the copy stops.');
    return jsonb_build_object('ok', false, 'why', 'COPIED CARD. It cannot authorize.');
  end if;
  select p.* into pr from public.profiles p join public.employees e on e.profile_id = p.id where e.id = c.employee_id;
  select * into h from private.employee_card_chips where card_id = c.id;
  why := case
    when c.status <> 'active' or c.valid_until < (now() at time zone 'Asia/Manila')::date then 'This ID card is no longer valid.'
    when coalesce(c.stage, 'active') <> 'active' then 'This ID card is not active yet.'
    when pr.id is null or pr.role <> 'admin' or pr.status <> 'active' then 'Only a Director''s ID card can authorize.'
    when public.is_admin() and pr.id <> auth.uid() then 'Scan your own ID card.'
    when coalesce(p_chip, '') = '' then 'This phone did not read the number of the chip. Update the app, then try again.'
    when h.chip_id is null or private.chip_state(c.id) ->> 'state' <> 'ok' then 'The chip of this card is not matched. Open the ID card page and check it first.' end;
  if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
  delete from private.card_passes where until < now();
  insert into private.card_passes values (s, auth.uid(), pr.id, now() + interval '2 minutes')
    on conflict (session_id) do update set user_id = excluded.user_id, profile_id = excluded.profile_id, until = excluded.until;
  perform private.login_note(auth.uid(), 'nfc_authorized', false, c.card_no, dev);
  return jsonb_build_object('ok', true, 'name', upper(pr.full_name), 'card_no', c.card_no, 'code', (select 'EMONID|' || upper(c.card_no) || '|' || upper(k.secret) from private.employee_card_keys k where k.card_id = c.id));
end $$;
revoke execute on function public.card_authorize(text, text, text) from public, anon;
grant execute on function public.card_authorize(text, text, text) to authenticated;

-- ---------- My Profile (349) ----------
create or replace function public.my_card_verify(p_code text, p_chip text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; r record; dev text := left(upper(coalesce(p_name, '')), 120); why text;
begin
  if auth.uid() is null or not coalesce(public.is_active(), false) or not coalesce(public.known_device(), false) then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform private.guard('my_card_verify', 20);
  select x.id, x.card_no, x.valid_until, h.chip_id into c
    from public.employees e join public.employee_cards x on x.employee_id = e.id and x.status = 'active' join private.employee_card_chips h on h.card_id = x.id
    where e.profile_id = auth.uid() order by x.issued_at desc limit 1;
  if c.id is null then return jsonb_build_object('ok', false, 'why', 'Your ID card has no NFC chip yet.'); end if;
  select * into r from private.nfc_read(p_code, p_chip);
  if r.card is distinct from c.id then
    perform private.login_note(auth.uid(), 'nfc_unknown', true, 'VERIFY · NOT THE OWN CARD', dev);
    return jsonb_build_object('ok', false, 'why', 'This is not your ID card.');
  end if;
  if r.state in ('old', 'unfinished') then
    perform private.login_note(auth.uid(), 'nfc_old', true, c.card_no || ' · VERIFY', dev);
    return jsonb_build_object('ok', false, 'why', case when r.state = 'old' then 'OLD NFC. It does not work any more.' else 'The new NFC is not finished. Ask the Director to check your ID card.' end);
  end if;
  if coalesce(p_chip, '') = '' then return jsonb_build_object('ok', false, 'why', 'This phone did not read the number of the chip. Update the app, then try again.'); end if;
  if r.state = 'copy' then
    perform private.login_note(auth.uid(), 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · VERIFY · ' || dev || '. The code of this card is in another card or phone. Write the NFC of this card again: the copy stops.');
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

-- ---------- every employee with the NFC of the ID card in use ----------
create or replace function public.nfc_cards() returns table (employee_id uuid, full_name text, card_id uuid, card_no text, card_type text, chip jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  return query select e.id, upper(concat_ws(' ', nullif(btrim(e.first_name), ''), nullif(btrim(e.middle_name), ''), nullif(btrim(e.last_name), ''))), c.id, c.card_no, c.card_type,
      case when c.id is not null then private.chip_state(c.id) end
    from public.employees e left join lateral (select x.* from public.employee_cards x where x.employee_id = e.id and x.status = 'active' order by x.issued_at desc limit 1) c on true
    where e.status <> 'terminated' and coalesce(e.approval_status, 'approved') = 'approved' order by 2;
end $$;
revoke execute on function public.nfc_cards() from public, anon;
grant execute on function public.nfc_cards() to authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_nfc_new(uuid,text,text,text)') is not null and to_regprocedure('public.card_nfc_open(text,text,text)') is not null
    and to_regprocedure('public.nfc_cards()') is not null
    and position('private.nfc_read(' in pg_get_functiondef('public.card_authorize(text,text,text)'::regprocedure)) > 0
    and position('private.nfc_read(' in pg_get_functiondef('public.my_card_verify(text,text,text)'::regprocedure)) > 0
  then '355 OK - Write the NFC again: same ID card, the old NFC is useless' else 'NOT READY - send this message to Claude' end as result;
