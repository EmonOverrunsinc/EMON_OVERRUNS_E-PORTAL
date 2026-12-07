-- 3.99.552: THE STICKER NO: every security sticker gets its own SYSTEM SERIAL NO, the year and 6 digits, e.g. 2026-000001
-- * The database makes it the first time the sticker is printed (the next number of that year). The same sticker keeps the
--   same number every time it is printed again.
-- * It is LOCKED: no one can change a sticker no, or delete a sticker (not the staff, not the Director, not the portal).
-- * The stickers made before get theirs now, in the order they were first printed.
-- * The stickers of invoices, receipts, boxes, QC tests, coverage certificates and ID cards: each keeps its seal no too.
-- * Verify a Record finds a sticker by its serial (2026-000001) and shows GENUINE SEAL with the sticker no.
-- Needs 104, 105, 111, 143. Safe to run again.

alter table public.security_seals add column if not exists serial text;
create unique index if not exists security_seals_serial on public.security_seals (serial) where serial is not null;
alter table public.security_seals drop constraint if exists security_seals_kind_check;
alter table public.security_seals add constraint security_seals_kind_check
  check (kind in ('box', 'coverage', 'qc', 'invoice', 'receipt', 'idcard'));

-- the serial is made by the database and locked
create or replace function private.sticker_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare y text;
begin
  if tg_op = 'DELETE' then raise exception 'A sticker cannot be deleted.'; end if;
  if tg_op = 'INSERT' then
    y := to_char(coalesce(new.issued_at, now()) at time zone 'Asia/Manila', 'YYYY');
    new.serial := y || '-' || lpad(public.next_counter('STK' || y)::text, 6, '0');
    return new;
  end if;
  if new.code is distinct from old.code or new.kind is distinct from old.kind or new.ref is distinct from old.ref
     or new.issued_at is distinct from old.issued_at or new.issued_by is distinct from old.issued_by
     or (old.serial is not null and new.serial is distinct from old.serial) or new.serial is null then
    raise exception 'A sticker no is locked: it cannot be changed.';
  end if;
  return new;
end $$;
revoke execute on function private.sticker_lock() from public;
drop trigger if exists sticker_lock on public.security_seals;
create trigger sticker_lock before insert or update or delete on public.security_seals for each row execute function private.sticker_lock();

-- the stickers made before: a serial each, in the order they were first printed (only those without one)
do $$ declare s record; y text;
begin
  for s in select code, issued_at from public.security_seals where serial is null order by issued_at, code loop
    y := to_char(s.issued_at at time zone 'Asia/Manila', 'YYYY');
    update public.security_seals set serial = y || '-' || lpad(public.next_counter('STK' || y)::text, 6, '0') where code = s.code;
  end loop;
end $$;
alter table public.security_seals alter column serial set not null;

-- the seal of a record (as before)
create or replace function public.seal_issue(p_kind text, p_ref text) returns text
language plpgsql security definer set search_path = '' as $$
declare r text := upper(trim(coalesce(p_ref, ''))); v text; body text;
begin
  if auth.uid() is null or not public.is_active() then raise exception 'Sign in first.'; end if;
  if p_kind = 'box' then
    if not public.is_staff() then raise exception 'Only EMON OVERRUNS staff print boxes.'; end if;
    if not exists (select 1 from public.box_stock b where upper(b.serial_no) = r) then raise exception 'No box %', r; end if;
  elsif p_kind = 'coverage' then
    if not exists (select 1 from public.order_insurance i where upper(i.ins_no) = r) then raise exception 'No certificate %', r; end if;
  elsif p_kind = 'qc' then
    if not public.is_staff() then raise exception 'Only EMON OVERRUNS staff print QC stickers.'; end if;
    if not exists (select 1 from public.qc_tests q where upper(q.qc_no) = r) then raise exception 'No QC test %', r; end if;
  elsif p_kind = 'invoice' then
    if not exists (select 1 from public.customer_invoices i where upper(i.invoice_no) = r) then raise exception 'No invoice %', r; end if;
  elsif p_kind = 'receipt' then
    if not exists (select 1 from public.payments_received p where upper(p.receipt_no) = r) then raise exception 'No receipt %', r; end if;
  elsif p_kind = 'idcard' then
    if not public.is_admin() then raise exception 'Only the Director prints ID cards.'; end if;
    if not exists (select 1 from public.employee_cards c where upper(c.card_no) = r) then raise exception 'No ID card %', r; end if;
  else
    raise exception 'Unknown kind';
  end if;
  select s.code into v from public.security_seals s where s.kind = p_kind and s.ref = r;
  if v is not null then return v; end if;
  for n in 1..20 loop
    body := lpad(((('x' || substr(md5(gen_random_uuid()::text), 1, 15))::bit(60)::bigint) % 1000000000000000)::text, 15, '0');
    v := body || public.seal_check_digit(body)::text;
    begin
      insert into public.security_seals (code, kind, ref) values (v, p_kind, r);
      return v;
    exception when unique_violation then
      select s.code into v from public.security_seals s where s.kind = p_kind and s.ref = r;
      if v is not null then return v; end if;
    end;
  end loop;
  raise exception 'Could not make a seal number, try again.';
end $$;
revoke all on function public.seal_issue(text, text) from public, anon;
grant execute on function public.seal_issue(text, text) to authenticated;

-- the sticker no of a record (made the first time): { code, serial }
create or replace function public.seal_serial(p_kind text, p_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v text := public.seal_issue(p_kind, p_ref); s public.security_seals;
begin
  select * into s from public.security_seals where code = v;
  return jsonb_build_object('code', s.code, 'serial', s.serial);
end $$;
revoke all on function public.seal_serial(text, text) from public, anon;
grant execute on function public.seal_serial(text, text) to authenticated;

-- Verify a Record: a sticker no (2026-000001) or a record no finds its seal
create or replace function public.seal_by_ref(p_ref text) returns text
language sql stable security definer set search_path = '' as $$
  select s.code from public.security_seals s
  where (upper(s.ref) = upper(btrim(coalesce(p_ref, ''))) or s.serial = btrim(coalesce(p_ref, '')))
    and char_length(btrim(coalesce(p_ref, ''))) between 3 and 60
  order by (s.serial = btrim(coalesce(p_ref, ''))) desc, s.issued_at desc limit 1;
$$;
revoke execute on function public.seal_by_ref(text) from public;
grant execute on function public.seal_by_ref(text) to anon, authenticated;

-- GENUINE SEAL shows the sticker no too
create or replace function public.seal_verify(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g'); s public.security_seals; b public.box_stock;
begin
  if c !~ '^[0-9]{16}$' then return jsonb_build_object('found', false, 'reason', 'format'); end if;
  if public.seal_check_digit(left(c, 15)) <> right(c, 1)::int then return jsonb_build_object('found', false, 'reason', 'check'); end if;
  select * into s from public.security_seals where code = c;
  if not found then return jsonb_build_object('found', false, 'reason', 'none'); end if;
  if s.kind = 'box' then
    select * into b from public.box_stock where upper(serial_no) = s.ref limit 1;
    return jsonb_build_object('found', true, 'kind', s.kind, 'ref', s.ref, 'serial', s.serial, 'issued_at', s.issued_at,
      'product', b.product, 'brand', b.brand, 'batch', b.batch, 'pcs', b.qty);
  end if;
  return jsonb_build_object('found', true, 'kind', s.kind, 'ref', s.ref, 'serial', s.serial, 'issued_at', s.issued_at);
end $$;
revoke all on function public.seal_verify(text) from public;
grant execute on function public.seal_verify(text) to anon, authenticated;

notify pgrst, 'reload schema';

select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'security_seals' and column_name = 'serial')
    and exists (select 1 from pg_trigger where tgname = 'sticker_lock') and not exists (select 1 from public.security_seals where serial is null)
  then '216 OK - every sticker has its locked system serial no (' || (select count(*) from public.security_seals)::text || ' stickers, the next: '
    || to_char(current_date, 'YYYY') || '-' || lpad((coalesce((select d.last_no from public.doc_counters d where d.prefix = 'STK' || to_char(current_date, 'YYYY')), 0) + 1)::text, 6, '0') || ')'
  else 'NOT READY - send this message to Claude' end as result;
