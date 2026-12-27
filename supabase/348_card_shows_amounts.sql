-- 348 (3.99.853): in the Linux app the Director's ID card on the USB card reader opens Show Amounts, in place of the
-- fingerprint, which that computer does not have. Asked by EMON HASAN on 2026-12-27.
-- The reader gives only a part of the chip's number (see 347) and anyone who knows it can type it, so this answers one
-- question only: may the amounts be shown on this screen. It opens no Settings and approves nothing; those need the password.
-- Only for a Director who is signed in on an approved device, with the own card. 5 wrong cards in 10 minutes = a stop.
-- No saved record is changed. Needs 346 and 347. Safe to run again.

do $$ begin
  if to_regprocedure('private.reader_chip(text)') is null then raise exception 'Run 347_usb_card_reader.sql first, then this file again.'; end if;
end $$;

create or replace function public.card_show_amounts(p_number text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; me text := auth.uid()::text; dev text := left(upper(coalesce(p_name, '')), 120); why text;
begin
  if not coalesce(public.is_admin(), false) or not coalesce(public.is_active(), false) or not coalesce(public.known_device(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('card_show_amounts'), hashtext(me));
  if (select count(*) from private.rate_hits r where r.what = 'card_show_wrong' and r.ip = me and r.at > now() - interval '10 minutes') >= 5 then
    return jsonb_build_object('ok', false, 'why', 'Too many wrong cards. Type your password.');
  end if;
  select x.card_no, x.valid_until, x.stage, h.chip_id, h.revoked_at into c
    from public.employee_cards x join public.employees e on e.id = x.employee_id left join private.employee_card_chips h on h.card_id = x.id
    where e.profile_id = auth.uid() and x.status = 'active' order by x.issued_at desc limit 1;
  why := case
    when c.card_no is null then 'Your login has no ID card in use. Type your password.'
    when c.valid_until < (now() at time zone 'Asia/Manila')::date then 'Your ID card is no longer valid. Type your password.'
    when coalesce(c.stage, 'active') <> 'active' then 'Your ID card is not active yet. Type your password.'
    when c.chip_id is null or c.revoked_at is not null then 'The chip of your ID card is not saved yet. On your phone, open the ID card page and write or check the chip.' end;
  if why is not null then return jsonb_build_object('ok', false, 'why', why); end if;
  if left(c.chip_id, 6) in (select private.reader_chip(p_number)) then
    perform private.login_note(auth.uid(), 'nfc_used', false, c.card_no || ' · USB READER · SHOW AMOUNTS', dev);
    return jsonb_build_object('ok', true);
  end if;
  insert into private.rate_hits (what, ip) values ('card_show_wrong', me);
  perform private.login_note(auth.uid(), 'nfc_unknown', true, 'USB READER · SHOW AMOUNTS · NOT THE OWN CARD', dev);
  return jsonb_build_object('ok', false, 'why', 'This is not your ID card.');
end $$;
revoke execute on function public.card_show_amounts(text, text) from public, anon;
grant execute on function public.card_show_amounts(text, text) to authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_show_amounts(text,text)') is not null then '348 OK - ID card on the USB reader opens Show Amounts' else 'NOT READY - send this message to Claude' end as result;
