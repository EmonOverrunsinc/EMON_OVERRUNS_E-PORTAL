-- 3.99.552: THE APPLICATION NO OF AN EOID CARD: EOE, THE YEAR AND 4 DIGITS, e.g. EOE-2026-0001
-- * Every new EOID card, renewal and reissue application gets its application no as EOE-2026-0001, EOE-2026-0002 ...
--   (the count starts again each year). It was 2026EMP12001 before.
-- * The application nos already given stay as they are (the cards already made keep all their data).
-- Needs 212. Safe to run again.

create or replace function private.eoid_app_no(d date) returns text
language sql volatile security definer set search_path = '' as $$
  select 'EOE-' || to_char(d, 'YYYY') || '-' || lpad(public.next_counter('EOE' || to_char(d, 'YYYY'))::text, 4, '0');
$$;
revoke execute on function private.eoid_app_no(date) from public;

select case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'eoid_app_no' and pg_get_functiondef(p.oid) like '%EOE-%')
  then '215 OK - the next EOID card application no is EOE-' || to_char(current_date, 'YYYY') || '-'
    || lpad((coalesce((select d.last_no from public.doc_counters d where d.prefix = 'EOE' || to_char(current_date, 'YYYY')), 0) + 1)::text, 4, '0')
  else 'NOT READY - send this message to Claude' end as result;
