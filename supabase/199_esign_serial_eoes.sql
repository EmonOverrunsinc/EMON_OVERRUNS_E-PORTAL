-- 3.99.486: E-SIGNATURE NUMBER STARTS WITH EO, like the ID card (EOID): ES-2026-22BA-5857 → EOES-2026-22BA-5857
--  * new E-Signatures get EOES-YYYY-XXXX-XXXX
--  * the E-Signatures given before get the new first word (the same numbers after it); their log follows, so every record
--    signed before still shows E-SIGNED · VALID (the number is not part of the signature itself)
-- Needs 193. Safe to run again.

create or replace function private.esign_issue(p_employee uuid, p_card uuid, p_until date) returns text
language plpgsql security definer set search_path = '' as $$
declare sn text;
begin
  update private.esign_keys set status = 'ended', ended_at = now() where employee_id = p_employee and status = 'active';
  loop
    sn := 'EOES-' || to_char(current_date, 'YYYY') || '-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 4)) || '-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 4));
    exit when not exists (select 1 from private.esign_keys where serial = sn);
  end loop;
  insert into private.esign_keys (employee_id, card_id, serial, secret, valid_until)
  values (p_employee, p_card, sn, encode(extensions.gen_random_bytes(32), 'hex'), coalesce(p_until, current_date + 180));
  return sn;
end $$;
revoke execute on function private.esign_issue(uuid, uuid, date) from public;

-- the numbers given before: ES-… → EOES-… (keys and log together)
update public.esign_log set serial = 'EO' || serial where serial like 'ES-%';
update private.esign_keys set serial = 'EO' || serial where serial like 'ES-%';

select '199 OK - E-Signature numbers: ' || coalesce((select string_agg(serial, ', ' order by issued_at) from private.esign_keys where status = 'active'), 'none active') as result;
