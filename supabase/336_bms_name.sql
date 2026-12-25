-- =====================================================================
-- EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE - Update 3.99.810: THE NEW NAME (it was "ERP SYSTEM", before it "E-PORTAL")
-- The server writes the name itself in new notifications, emails, in "made by" of what it makes, and in a few messages. From now on
-- it writes EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE, and BMS where the name stands alone. Only the words inside the functions
-- change: who may use them stays the same.
-- SAVED RECORDS ARE NOT TOUCHED: a signed record must stay exactly as it was signed, so old ones keep the name of their day.
-- Run once in the Supabase SQL Editor. It is safe to run again. Update 291 is not needed before it (this one does its work too).
-- =====================================================================
do $$
declare f record; was text; def text; n int := 0;
begin
  for f in
    select p.oid, p.proname from pg_catalog.pg_proc p
    where p.pronamespace in (select s.oid from pg_catalog.pg_namespace s where s.nspname in ('public', 'private'))
      and p.prokind in ('f', 'p') and p.prosrc ~ 'E-P(ORTAL|ortal)|\mERP\M'
      and not exists (select 1 from pg_catalog.pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    was := pg_catalog.pg_get_functiondef(f.oid);
    -- the first name; not inside an address or a file name
    def := regexp_replace(was, '(?<![-_/A-Za-z])E-PORTAL(?![-_A-Za-z])', 'ERP SYSTEM', 'g');
    def := regexp_replace(def, '(?<![-_/A-Za-z])E-Portal(?![-_A-Za-z])', 'ERP System', 'g');
    -- the first version of update 291 wrote only "ERP", in these functions
    if f.proname in ('fit_invoice_links', 'device_decide', 'notifications_sender', 'employee_transfer_log', 'restore_previous_card', 'shop_account_make', 'save_collection') then
      def := regexp_replace(def, '\mERP\M(?! S(YSTEM|ystem))', 'ERP SYSTEM', 'g');
    end if;
    -- the name of today
    def := regexp_replace(def, 'EMON OVERRUNS ERP S(YSTEM|ystem)\M', 'EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE', 'g');
    def := regexp_replace(def, '\m([Aa])n ERP S(YSTEM|ystem)\M', '\1 BMS', 'g');
    def := regexp_replace(def, '\mERP S(YSTEM|ystem)\M', 'BMS', 'g');
    if def <> was then execute def; n := n + 1; end if;
  end loop;
  perform set_config('eo.renamed', n::text, false);
end $$;

notify pgrst, 'reload schema';
select 'UPDATE 336 READY - BUSINESS MANAGEMENT SOFTWARE (BMS): ' || current_setting('eo.renamed', true) || ' function(s) changed' as result;
