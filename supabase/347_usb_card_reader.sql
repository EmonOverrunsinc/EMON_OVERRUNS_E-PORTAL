-- 347 (3.99.851): a USB card reader on a computer. Asked by EMON HASAN on 2026-12-27.
-- Such a reader works like a keyboard: it types one number of 4 bytes. For our chips (7 bytes) these are the sign 88 and
-- only the FIRST 3 bytes of the factory number, so the number can fit more than one card and proves nothing. It only fills
-- in the EOID on the Sign In page, which is printed on the card anyway: the password is always asked after it.
-- The card must have its chip saved once (Write NFC Chip or its check, SQL 345).
-- No saved record is changed. Needs 345. Safe to run again.

do $$ begin
  if to_regclass('private.employee_card_chips') is null then raise exception 'Run 345_nfc_match.sql first, then this file again.'; end if;
end $$;

-- the first 3 bytes of the chip in what a reader typed: 2124547208 = 7E A2 04 88, read from the end 88 04 A2 7E = 04A27E.
-- Some readers type it the other way around, so both are given. Nothing = not a chip of ours
create or replace function private.reader_chip(p_number text) returns setof text
language sql immutable set search_path = '' as $$
  with n as (select case when btrim(p_number) ~ '^[0-9]{8,10}$' then btrim(p_number)::bigint end as v),
  h as (select upper(lpad(to_hex(v), 8, '0')) as x from n where v <= 4294967295)
  select substr(x, 5, 2) || substr(x, 3, 2) || substr(x, 1, 2) from h where right(x, 2) = '88'
  union select substr(x, 3, 6) from h where left(x, 2) = '88' $$;
revoke execute on function private.reader_chip(text) from public;

-- {state: ok, card_no} = one card in use fits; many = more than one fits; unknown = none
create or replace function public.card_by_reader(p_number text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare nos text[]; own uuid; nm text; dev text := left(upper(coalesce(p_name, '')), 120);
begin
  perform private.guard('card_by_reader', 20);
  select array_agg(c.card_no order by c.card_no) into nos
    from private.employee_card_chips h join public.employee_cards c on c.id = h.card_id
    where h.revoked_at is null and c.status = 'active' and left(h.chip_id, 6) in (select private.reader_chip(p_number));
  if nos is null then
    perform private.login_note(null, 'nfc_unknown', false, 'USB READER · CARD NOT KNOWN', dev);
    return jsonb_build_object('state', 'unknown');
  end if;
  if cardinality(nos) > 1 then
    perform private.login_note(null, 'nfc_used', false, 'USB READER · MORE THAN ONE CARD FITS', dev);
    return jsonb_build_object('state', 'many');
  end if;
  select e.profile_id, upper(concat_ws(' ', nullif(btrim(e.first_name), ''), nullif(btrim(e.middle_name), ''), nullif(btrim(e.last_name), ''))) into own, nm
    from public.employee_cards c join public.employees e on e.id = c.employee_id where c.card_no = nos[1];
  perform private.login_note(own, 'nfc_used', false, nos[1] || ' · USB READER', dev, null, nm);
  return jsonb_build_object('state', 'ok', 'card_no', nos[1]);
end $$;
revoke execute on function public.card_by_reader(text, text) from public;
grant execute on function public.card_by_reader(text, text) to anon, authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_by_reader(text,text)') is not null and (select string_agg(x, '') from private.reader_chip('2124547208') x) = '04A27E'
  then '347 OK - USB card reader on the Sign In page' else 'NOT READY - send this message to Claude' end as result;
