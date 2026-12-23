-- =====================================================================
-- EMON OVERRUNS ERP - Update 3.99.736: THE NEW NAME IS "ERP" (it was "E-PORTAL")
-- The server writes the name itself in new notifications, in "made by" of what it makes, and in a few messages. From now on it
-- writes ERP. Only the words inside the functions change: who may use them stays the same.
-- SAVED RECORDS ARE NOT TOUCHED: a signed record must stay exactly as it was signed, so old ones still say E-PORTAL.
-- Run once in the Supabase SQL Editor. It is safe to run again.
-- =====================================================================
do $$
declare f record; n int := 0;
  old_name constant text := '(?<![-_/A-Za-z])E-P(?:ORTAL|ortal)(?![-_A-Za-z])'; -- not inside an address or a file name
begin
  for f in
    select p.oid from pg_catalog.pg_proc p
    where p.pronamespace in (select s.oid from pg_catalog.pg_namespace s where s.nspname in ('public', 'private'))
      and p.prokind in ('f', 'p') and p.prosrc ~ old_name
      and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute regexp_replace(pg_catalog.pg_get_functiondef(f.oid), old_name, 'ERP', 'g');
    n := n + 1;
  end loop;
  perform set_config('eo.renamed', n::text, false);
end $$;

notify pgrst, 'reload schema';
select 'UPDATE 291 READY - ERP name: ' || current_setting('eo.renamed', true) || ' function(s) changed' as result;
