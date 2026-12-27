-- 346 (3.99.850): ONE CHIP, ONE ID CARD, FOR GOOD, and AUTHORIZED WITH A SCAN. Asked by EMON HASAN on 2026-12-27.
-- * The chip that was written and matched for an ID card stays the chip of that card for good: it cannot be written for
--   another card or another employee, also after the card has ended.
-- * The ID card takes no other chip. Lost or damaged: a new application, which gives a new card with its own chip.
-- * Only a card that was undone before it was printed (Undo New ID) gives its chip free: nobody had that card.
-- * The phone asks before it writes, so the card of another employee is not written over.
-- * Authorization (Approve, print an ID card): the Director's own NFC card held on the phone is enough, no password. Only
--   the one chip of an active card counts; a copy is refused and gives an alert. One scan is one authorization, in the same
--   sign in, within 2 minutes, and it is written in the Login History. The sign in, Settings, the passcode and the
--   Authenticator App still ask for the password.
-- No saved record is changed. Run it BEFORE the new portal version. Needs 345. Safe to run again.

do $$ begin
  if to_regprocedure('public.card_chip_check(uuid,text,text,boolean)') is null then raise exception 'Run 345_nfc_match.sql first, then this file again.'; end if;
end $$;

create or replace function private.card_undone(p_card uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employee_cards c where c.id = p_card and c.status <> 'active' and c.ended_note = 'MADE BY MISTAKE · UNDONE') $$;
revoke execute on function private.card_undone(uuid) from public;

-- the lock itself: whatever asks for it, a saved chip number does not change
create or replace function private.chip_locked() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.chip_id is not null and new.chip_id is distinct from old.chip_id and not private.card_undone(old.card_id) then
    raise exception 'The chip of an ID card is locked for good.';
  end if;
  return new;
end $$;
revoke execute on function private.chip_locked() from public;
drop trigger if exists chip_locked on private.employee_card_chips;
create trigger chip_locked before update on private.employee_card_chips for each row execute function private.chip_locked();

-- why this chip cannot be the chip of this card; '' = it can
create or replace function private.chip_refused(p_card uuid, p_chip text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare chip text := private.chip_id(p_chip); mine text; other text;
begin
  if coalesce(p_chip, '') = '' then return 'This phone did not read the number of the chip. Update the app, then try again.'; end if;
  if chip = '' then return 'This kind of chip can be copied. Use an NTAG213, NTAG215 or NTAG216 card.'; end if;
  select c.card_no into other from private.employee_card_chips h join public.employee_cards c on c.id = h.card_id
    where h.chip_id = chip and h.card_id <> p_card and not private.card_undone(h.card_id);
  if other is not null then return 'LOCKED. This chip belongs to card ' || other || '. Use a new card.'; end if;
  select h.chip_id into mine from private.employee_card_chips h where h.card_id = p_card;
  if mine is not null and mine <> chip then
    return 'LOCKED. Card ' || (select c.card_no from public.employee_cards c where c.id = p_card) || ' has its own chip already. Lost or damaged: make a new application.';
  end if;
  return '';
end $$;
revoke execute on function private.chip_refused(uuid, text) from public;

-- the phone asks this before it writes
create or replace function public.card_chip_free(p_card uuid, p_chip text) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  if not exists (select 1 from public.employee_cards where id = p_card and status = 'active') then raise exception 'This ID card is not in use.'; end if;
  return private.chip_refused(p_card, p_chip);
end $$;
revoke execute on function public.card_chip_free(uuid, text) from public, anon;
grant execute on function public.card_chip_free(uuid, text) to authenticated;

-- as in 345; new: a chip is never taken over from another card, and the card never changes its chip
create or replace function public.card_chip_check(p_card uuid, p_code text, p_chip text, p_new boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; k text; good boolean; chip text := private.chip_id(p_chip); had text; why text;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into c from public.employee_cards where id = p_card for update;
  if c.id is null then raise exception 'ID card not found.'; end if;
  if c.status <> 'active' then raise exception 'Card % is not in use.', c.card_no; end if;
  select upper(x.secret) into k from private.employee_card_keys x where x.card_id = c.id;
  if k is null then raise exception 'Card % has no code.', c.card_no; end if;
  if coalesce(p_chip, '') = '' then raise exception 'This phone did not read the number of the chip. Update the app, then try again.'; end if;
  good := upper(btrim(coalesce(p_code, ''))) = 'EMONID|' || upper(c.card_no) || '|' || k;
  select h.chip_id into had from private.employee_card_chips h where h.card_id = c.id;
  if good then
    why := private.chip_refused(c.id, p_chip);
    if why <> '' and (p_new or had is null) then raise exception '%', why; end if;
    if why <> '' then good := false; end if; -- the right code in another chip: a copy
  end if;
  if good then update private.employee_card_chips set chip_id = null where chip_id = chip and card_id <> c.id; end if; -- only an undone card (chip_refused, chip_locked)
  insert into private.employee_card_chips as h (card_id, key_hash, chip_id, matched_at, matched_by_name, revoked_at)
  values (c.id, private.card_key_hash(c.id), case when good then chip end, case when good then now() end, case when good then private.my_name() end, case when not good then now() end)
  on conflict (card_id) do update set key_hash = excluded.key_hash, chip_id = coalesce(h.chip_id, excluded.chip_id), matched_at = coalesce(excluded.matched_at, h.matched_at),
    matched_by_name = coalesce(excluded.matched_by_name, h.matched_by_name), revoked_at = excluded.revoked_at;
  perform private.login_note(auth.uid(), case when good then 'nfc_match' else 'nfc_revoked' end, not good, c.card_no, null);
  return public.card_chip_state(p_card);
end $$;
revoke execute on function public.card_chip_check(uuid, text, text, boolean) from public, anon;
grant execute on function public.card_chip_check(uuid, text, text, boolean) to authenticated;

-- ---------- the scan of the Director's card is the authorization ----------
create table if not exists private.card_passes (
  session_id uuid primary key, user_id uuid not null, profile_id uuid not null, until timestamptz not null
);
alter table private.card_passes enable row level security;
revoke all on private.card_passes from public, anon, authenticated;

-- the same answer as director_authorize: ok, name, card_no, or why
create or replace function public.card_authorize(p_code text, p_chip text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m text[]; c public.employee_cards; h private.employee_card_chips; pr public.profiles; dev text := left(upper(coalesce(p_name, '')), 120); s uuid := private.my_session(); why text;
begin
  if auth.uid() is null or s is null or not coalesce(public.is_active(), false) or not coalesce(public.known_device(), false) then raise exception 'Sign in first.' using errcode = '42501'; end if;
  m := regexp_match(upper(btrim(coalesce(p_code, ''))), '^EMONID\|(EOID-[0-9]{4}-[0-9]{4,})\|([0-9A-F]{40})$');
  if m is not null then
    select x.* into c from public.employee_cards x join private.employee_card_keys k on k.card_id = x.id where x.card_no = m[1] and upper(k.secret) = m[2];
  end if;
  if c.id is null then
    perform private.login_note(auth.uid(), 'nfc_unknown', true, coalesce(m[1] || ' · WRONG CODE', 'NOT AN ID CARD'), dev);
    return jsonb_build_object('ok', false, 'why', 'This ID card is not valid.');
  end if;
  select p.* into pr from public.profiles p join public.employees e on e.profile_id = p.id where e.id = c.employee_id;
  select * into h from private.employee_card_chips where card_id = c.id;
  if h.chip_id is not null and coalesce(p_chip, '') <> '' and h.chip_id <> private.chip_id(p_chip) then
    perform private.login_note(auth.uid(), 'nfc_copy', true, c.card_no || ' · NOT ITS OWN CHIP', dev);
    perform private.login_alarm('LOGIN BLOCKED: COPIED NFC CARD', c.card_no || ' · AUTHORIZATION · ' || dev || '. The code of this card is in another card or phone. Make a new card for this person.');
    return jsonb_build_object('ok', false, 'why', 'COPIED CARD. It cannot authorize.');
  end if;
  why := case
    when c.status <> 'active' or c.valid_until < (now() at time zone 'Asia/Manila')::date then 'This ID card is no longer valid.'
    when coalesce(c.stage, 'active') <> 'active' then 'This ID card is not active yet.'
    when pr.id is null or pr.role <> 'admin' or pr.status <> 'active' then 'Only a Director''s ID card can authorize.'
    when public.is_admin() and pr.id <> auth.uid() then 'Scan your own ID card.'
    when coalesce(p_chip, '') = '' then 'This phone did not read the number of the chip. Update the app, then try again.'
    when h.chip_id is null or h.revoked_at is not null or h.key_hash is distinct from private.card_key_hash(c.id) then 'The chip of this card is not matched. Open the ID card page and check it first.' end;
  if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
  delete from private.card_passes where until < now();
  insert into private.card_passes values (s, auth.uid(), pr.id, now() + interval '2 minutes')
    on conflict (session_id) do update set user_id = excluded.user_id, profile_id = excluded.profile_id, until = excluded.until;
  perform private.login_note(auth.uid(), 'nfc_authorized', false, c.card_no, dev);
  return jsonb_build_object('ok', true, 'name', upper(pr.full_name), 'card_no', c.card_no);
end $$;
revoke execute on function public.card_authorize(text, text, text) from public, anon;
grant execute on function public.card_authorize(text, text, text) to authenticated;

-- the check of an approval: no password typed and the card was just scanned = authorized, one time. Else as before
create or replace function private.approve_check(p_profile uuid, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_pin, '') = '' then
    delete from private.card_passes where session_id = private.my_session() and user_id = auth.uid() and profile_id = p_profile and until > now();
    if found then return jsonb_build_object('ok', true, 'how', 'nfc'); end if;
  end if;
  return private.vault_check(p_profile, p_pin);
end $$;
revoke execute on function private.approve_check(uuid, text) from public;

-- only the approvals take the card: Settings, the passcode and the Authenticator App keep private.vault_check
do $$ declare f regprocedure; d text; begin
  foreach f in array array['public.director_authorize(text,text)', 'public.request_decide(text,uuid,text,text,text)', 'public.blacklist_decide(uuid,boolean,text,text)']::regprocedure[] loop
    d := pg_get_functiondef(f);
    if position('private.vault_check(' in d) > 0 then execute replace(d, 'private.vault_check(', 'private.approve_check('); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_chip_free(uuid,text)') is not null
    and exists (select 1 from pg_trigger where tgname = 'chip_locked' and tgrelid = 'private.employee_card_chips'::regclass)
    and position('private.approve_check(' in pg_get_functiondef('public.director_authorize(text,text)'::regprocedure)) > 0
    and position('private.approve_check(' in pg_get_functiondef('public.request_decide(text,uuid,text,text,text)'::regprocedure)) > 0
    and position('private.approve_check(' in pg_get_functiondef('public.blacklist_decide(uuid,boolean,text,text)'::regprocedure)) > 0
  then '346 OK - one chip, one ID card, and AUTHORIZED with a scan' else 'NOT READY - send this message to Claude' end as result;
