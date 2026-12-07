-- 3.99.566: THE STICKER'S DATE OF ISSUE: the sticker no lookup gives the date the sticker was first made too.
-- * The ID card's sticker shows it in its gold strip: ISSUED DEC 05 2026 (left) and the digital signature no (right).
-- * Nothing else changes; the sticker no and its date stay locked (216).
-- Needs 216. Safe to run again.

create or replace function public.seal_serial(p_kind text, p_ref text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v text := public.seal_issue(p_kind, p_ref); s public.security_seals;
begin
  select * into s from public.security_seals where code = v;
  return jsonb_build_object('code', s.code, 'serial', s.serial, 'issued_at', s.issued_at);
end $$;
revoke all on function public.seal_serial(text, text) from public, anon;
grant execute on function public.seal_serial(text, text) to authenticated;

notify pgrst, 'reload schema';

select case when pg_get_functiondef('public.seal_serial(text, text)'::regprocedure) like '%issued_at%'
  then '219 OK - the ID card sticker shows its date of issue'
  else 'NOT READY - send this message to Claude' end as result;
