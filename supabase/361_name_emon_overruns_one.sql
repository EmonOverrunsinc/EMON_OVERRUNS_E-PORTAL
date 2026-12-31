-- =====================================================================
-- EMON OVERRUNS - Update 361 (3.99.893): THE SOFTWARE IS NAMED "EMON OVERRUNS ONE"
-- The server writes the name of the software itself in new notifications, in "made by" of what it makes, and in a few messages.
-- From now on it writes EMON OVERRUNS ONE there. The COMPANY stays EMON OVERRUNS: its ID cards, its office, its staff, its shop
-- accounts and the signature of its emails keep that name. Only these words inside the functions change: who may use them stays the same.
-- SAVED RECORDS ARE NOT TOUCHED: a signed record must stay exactly as it was signed, so old ones keep the name of their day.
-- It is safe to run again (it then says 0). Run 354 before it.
-- =====================================================================
do $$
declare f record; was text; def text; n int := 0;
begin
  for f in
    select p.oid, p.proname from pg_catalog.pg_proc p
    where p.pronamespace in (select s.oid from pg_catalog.pg_namespace s where s.nspname in ('public', 'private'))
      and p.proname in ('sales_check_tick', 'staff_letter', 'accept_legal_terms', 'device_decide', 'employee_transfer_log', 'fit_invoice_links',
        'notifications_sender', 'restore_previous_card', 'save_collection', 'shop_account_make')
      and p.prokind in ('f', 'p') and p.prosrc ~ 'EMON OVERRUNS'
  loop
    was := pg_catalog.pg_get_functiondef(f.oid);
    -- "Open EMON OVERRUNS", "can now use EMON OVERRUNS", "is signed out of EMON OVERRUNS"
    def := regexp_replace(was, '(Open|Close|Reload|use|signed out of) EMON OVERRUNS\M(?! ONE)', '\1 EMON OVERRUNS ONE', 'g');
    -- the name as the sender or the maker of what the system makes
    if f.proname <> 'sales_check_tick' then
      def := regexp_replace(def, '''EMON OVERRUNS(''| \(the invoice now needs less)', '''EMON OVERRUNS ONE\1', 'g');
    end if;
    if def <> was then execute def; n := n + 1; end if;
  end loop;
  perform set_config('eo.renamed', n::text, false);
end $$;

notify pgrst, 'reload schema';
select 'UPDATE 361 READY - THE SOFTWARE IS EMON OVERRUNS ONE: ' || current_setting('eo.renamed', true) || ' function(s) changed' as result;
