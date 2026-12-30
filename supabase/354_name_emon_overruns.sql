-- =====================================================================
-- EMON OVERRUNS - Update 354 (3.99.868): THE NAME IS ONLY "EMON OVERRUNS"
-- The server writes the name itself in new notifications, emails, in "made by" of what it makes, and in a few messages. From now on
-- it writes only EMON OVERRUNS, without a second name (before: BUSINESS MANAGEMENT SOFTWARE and BMS, ERP SYSTEM, E-PORTAL). Only the
-- words inside the functions change: who may use them stays the same.
-- SAVED RECORDS ARE NOT TOUCHED: a signed record must stay exactly as it was signed, so old ones keep the name of their day.
-- It is safe to run again, and it does the work of 291 and 336 too.
-- =====================================================================
do $$
declare f record; was text; def text; n int := 0;
begin
  for f in
    select p.oid, p.proname from pg_catalog.pg_proc p
    where p.pronamespace in (select s.oid from pg_catalog.pg_namespace s where s.nspname in ('public', 'private'))
      and p.prokind in ('f', 'p') and p.prosrc ~ 'E-P(ORTAL|ortal)|\mERP\M|\mBMS\M|BUSINESS MANAGEMENT SOFTWARE'
      and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    was := pg_catalog.pg_get_functiondef(f.oid);
    -- the older names first become BMS; not inside an address or a file name
    def := regexp_replace(was, '(?<![-_/A-Za-z])E-P(ORTAL|ortal)(?![-_A-Za-z])', 'BMS', 'g');
    def := regexp_replace(def, '\mERP S(YSTEM|ystem)\M', 'BMS', 'g');
    if f.proname in ('fit_invoice_links', 'device_decide', 'notifications_sender', 'employee_transfer_log', 'restore_previous_card', 'shop_account_make', 'save_collection') then
      def := regexp_replace(def, '\mERP\M', 'BMS', 'g'); -- the first version of update 291 wrote only "ERP" in these
    end if;
    -- the name of today
    def := regexp_replace(def, 'EMON OVERRUNS (BUSINESS MANAGEMENT SOFTWARE|BMS\M)', 'EMON OVERRUNS', 'g');
    def := regexp_replace(def, '\m[Tt]he BMS\M', 'EMON OVERRUNS', 'g');
    def := regexp_replace(def, '\mBMS\M', 'EMON OVERRUNS', 'g');
    if def <> was then execute def; n := n + 1; end if;
  end loop;
  perform set_config('eo.renamed', n::text, false);
end $$;

notify pgrst, 'reload schema';
select 'UPDATE 354 READY - THE NAME IS EMON OVERRUNS: ' || current_setting('eo.renamed', true) || ' function(s) changed' as result;
