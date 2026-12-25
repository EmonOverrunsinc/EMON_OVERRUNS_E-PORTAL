-- (portal version 3.99.812)
-- =====================================================================
-- 332: NO SEALS ANY MORE, THE TRX ID IS THE CHECK (asked by EMON HASAN). Safe to run again. No record is changed or deleted.
-- 1. Verification (emonoverruns.online/verify), open to anyone: the EOID (or the TRX ID, or the sticker of a card printed
--    before) shows the employee: photo, full name, position, assigned address (the store or office, never the home
--    address) and start of work. Only while the card is valid: a card that is expired, replaced, blocked or not active,
--    or of a person who no longer works here, shows only that it is not valid, no name and no photo.
-- 2. Never shown: home address, mobile, email, salary, ID numbers, emergency contact.
-- 3. A visitor opens at most 10 ID cards a minute (30 for the other checks, as before).
-- 4. The photo opens only by its exact address, which the check gives; a list of photos cannot be asked for.
-- 5. The TRX ID of a box and of an ID card is found too. Stickers printed before still open their record.
-- =====================================================================
begin;

-- is this card good today? (the same rule for the details and for the photo)
create or replace function private.card_valid(c public.employee_cards, e public.employees) returns text
language sql stable set search_path = '' as $$
  select case when c.id is null or e.id is null then 'NOT VALID'
    when c.status = 'replaced' then 'REPLACED'
    when c.status = 'blocked' then 'BLOCKED'
    when c.status <> 'active' or coalesce(e.status, '') not in ('active', 'waiting') then 'NOT VALID'
    when c.activated_at is null then 'NOT ACTIVATED'
    when c.valid_until < (now() at time zone 'Asia/Manila')::date then 'EXPIRED'
    else 'VALID' end;
$$;
revoke execute on function private.card_valid(public.employee_cards, public.employees) from public, anon, authenticated;

create or replace function private.card_public(p_card_no text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c public.employee_cards; e public.employees; o public.outlets; st text;
begin
  select * into c from public.employee_cards x where upper(x.card_no) = upper(p_card_no) limit 1;
  select * into e from public.employees x where x.id = c.employee_id;
  st := private.card_valid(c, e);
  if st <> 'VALID' then return jsonb_build_object('state', st); end if;
  select x.* into o from public.outlet_staff s join public.outlets x on x.id = s.outlet_id
    where s.employee_id = e.id order by s.assigned_at desc limit 1;
  return jsonb_strip_nulls(jsonb_build_object('state', st,
    'name', upper(public.person_name(e.first_name, e.middle_name, e.last_name)),
    'position', nullif(btrim(e.position), ''),
    'work_place', case when o.id is not null then o.name else nullif(left(btrim(e.work_location), 200), '') end,
    'work_address', nullif(btrim(o.address), ''),
    'start_work', e.date_hired,
    'photo', nullif(btrim(e.photo_path), '')));
end $$;
revoke execute on function private.card_public(text) from public, anon, authenticated;

-- what a paper without a record page of its own shows: an ID card, a box or a QC test; the other kinds: only their number
create or replace function private.paper_info(p_kind text, p_ref text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare b public.box_stock;
begin
  if p_kind = 'box' then
    select * into b from public.box_stock where upper(serial_no) = upper(p_ref) limit 1;
    return jsonb_build_object('found', true, 'kind', p_kind, 'ref', p_ref, 'product', b.product, 'brand', b.brand, 'batch', b.batch, 'pcs', b.qty);
  elsif p_kind = 'idcard' then
    perform private.guard('card_person', 10);
    return jsonb_build_object('found', true, 'kind', p_kind, 'ref', p_ref, 'person', private.card_public(p_ref));
  end if;
  return jsonb_build_object('found', true, 'kind', p_kind, 'ref', p_ref);
end $$;
revoke execute on function private.paper_info(text, text) from public, anon, authenticated;

-- the 16 digits of a sticker printed before
create or replace function public.seal_verify(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g'); s public.security_seals;
begin
  perform private.guard('seal_verify', 30);
  if c !~ '^[0-9]{16}$' then return jsonb_build_object('found', false, 'reason', 'format'); end if;
  if public.seal_check_digit(left(c, 15)) <> right(c, 1)::int then return jsonb_build_object('found', false, 'reason', 'check'); end if;
  select * into s from public.security_seals where code = c;
  if not found then return jsonb_build_object('found', false, 'reason', 'none'); end if;
  return private.paper_info(s.kind, s.ref) || jsonb_build_object('serial', s.serial, 'issued_at', s.issued_at); -- (the pages before 3.99.812 show these two)
end $$;
revoke all on function public.seal_verify(text) from public;
grant execute on function public.seal_verify(text) to anon, authenticated;

-- a typed number that has no record page: an EOID, a QC no, the sticker no of a sticker printed before, or (as before) a
-- box serial no whose sticker was printed; a newer box is found by its TRX ID, so nobody can count the stock
create or replace function public.paper_check(p_no text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v text := upper(btrim(coalesce(p_no, ''))); s public.security_seals;
begin
  perform private.guard('paper_check', 30);
  if char_length(v) not between 3 and 60 then return jsonb_build_object('found', false); end if;
  if exists (select 1 from public.employee_cards c where upper(c.card_no) = v) then return private.paper_info('idcard', v); end if;
  if exists (select 1 from public.qc_tests q where upper(q.qc_no) = v) then return private.paper_info('qc', v); end if;
  select * into s from public.security_seals x where x.serial = v or x.ref = v order by (x.serial = v) desc, x.issued_at desc limit 1;
  if not found then return jsonb_build_object('found', false); end if;
  return private.paper_info(s.kind, s.ref);
end $$;
revoke all on function public.paper_check(text) from public;
grant execute on function public.paper_check(text) to anon, authenticated;

-- the TRX ID of a box (a box has no ID of its own: it is made from its serial no, so it stays the same on every print)
create index if not exists box_stock_trx_idx on public.box_stock (md5('box|' || upper(serial_no)));
create or replace function public.box_trx(p_serial text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare s text;
begin
  if not coalesce(public.is_active() and (public.is_staff() or public.is_admin()), false) then raise exception 'Active account required'; end if;
  select b.serial_no into s from public.box_stock b where b.serial_no = p_serial;
  if s is null then return null; end if;
  return private.trx_code('doc', md5('box|' || upper(s))::uuid, '2026-12-25 00:00:00+00');
end $$;
revoke execute on function public.box_trx(text) from public, anon;
grant execute on function public.box_trx(text) to authenticated;

-- the TRX ID (SQL 317): an ID card, a box and a QC test open at once ('paper'); the other records by their number as before
create or replace function public.trx_find(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid; k text; n text; staff boolean := coalesce(public.is_active() and (public.is_staff() or public.is_admin()), false);
begin
  perform private.guard('trx_find', 30);
  select t.record_id into v from private.trx_codes t where t.kind = 'doc' and t.code = private.request_plain(left(p_code, 40));
  if v is null then return jsonb_build_object('found', false); end if;
  select x.k, x.n into k, n from (select 'idcard' as k, upper(c.card_no) as n from public.employee_cards c where c.id = v
    union all select 'box', upper(b.serial_no) from public.box_stock b where md5('box|' || upper(b.serial_no)) = replace(v::text, '-', '')
    union all select 'qc', upper(q.qc_no) from public.qc_tests q where q.id = v) x where x.n is not null limit 1;
  return jsonb_build_object('found', true, 'no', coalesce(n, public.verify_trx(v)), 'issued', (select d.issued_at from private.document_prints d where d.id = v),
    'id', case when staff then v end, 'paper', case when k is not null then private.paper_info(k, n) end);
end $$;
revoke execute on function public.trx_find(text) from public;
grant execute on function public.trx_find(text) to anon, authenticated;
-- when SQL 335 ran before this one, its lookup (new TRX ID form, stops a visitor after many wrong ones) stays in use
do $do$
declare f text; g text;
begin
  if to_regprocedure('private.trx_lookup(text)') is null then return; end if;
  f := pg_get_functiondef('public.trx_find(text)'::regprocedure);
  g := replace(f, $q$select t.record_id into v from private.trx_codes t where t.kind = 'doc' and t.code = private.request_plain(left(p_code, 40));$q$,
    'v := private.trx_lookup(p_code);');
  if g = f then raise exception 'trx_find: the lookup line was not found.'; end if;
  execute g;
end $do$;

-- the photo: only the one now on a valid ID card
create or replace function public.id_photo_open(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e join public.employee_cards c on c.employee_id = e.id
    where e.photo_path = p_name and private.card_valid(c, e) = 'VALID');
$$;
revoke execute on function public.id_photo_open(text) from public;
grant execute on function public.id_photo_open(text) to anon, authenticated;
drop policy if exists "storage records: id card photo" on storage.objects;
create policy "storage records: id card photo" on storage.objects for select to anon
  using (bucket_id = 'records' and name like 'employee/%' and coalesce(current_setting('storage.operation', true), '') !~* 'list' and public.id_photo_open(name));

commit;
notify pgrst, 'reload schema';
select '332 OK - no seals, the check shows the employee (' || (select count(*) from public.employee_cards c where c.status = 'active' and private.card_public(c.card_no) ->> 'state' = 'VALID')
  || ' valid ID cards)' as result;
