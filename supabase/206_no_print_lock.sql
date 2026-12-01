-- 3.99.503: NO LOCK AFTER PRINT
-- A printed Collection Voucher or Customer Order can still be changed (before: after its paper was printed only the Director
-- could change it). Every change is still kept as a new VERSION (VERSION 2 · REVISED …) and every print stays in the print log.
-- A Collection Voucher can still be changed by the person who made it for 24 hours (and by the Director at any time).
-- The two save functions are changed in place: only the print check is taken out. Needs 179 and 180. Safe to run again.

do $$
declare def text; done text := '';
begin
  -- Collection Voucher
  if to_regprocedure('public.save_collection(uuid,jsonb)') is not null then
    def := pg_get_functiondef('public.save_collection(uuid,jsonb)'::regprocedure);
    if position('This voucher was printed: it is locked' in def) > 0 then
      def := regexp_replace(def, '\s*if exists \(select 1 from public\.document_prints d where d\.doc_id = p_id\) then\s*raise exception ''This voucher was printed: it is locked\. Only EMON HASAN can change it now'';\s*end if;', '', 'g');
      def := replace(def, '(the person who made it can change it for 24 hours, before it is printed)', '(the person who made it can change it for 24 hours)');
      execute def; done := done || ' collection voucher';
    end if;
  end if;
  -- Customer Order
  if to_regprocedure('public.save_customer_order(uuid,jsonb)') is not null then
    def := pg_get_functiondef('public.save_customer_order(uuid,jsonb)'::regprocedure);
    if position('This order was printed: it is locked' in def) > 0 then
      def := regexp_replace(def, '\s*if not public\.is_admin\(\) and exists \(select 1 from public\.document_prints dp where dp\.doc_id = p_id\) then\s*raise exception ''This order was printed: it is locked\. Only EMON HASAN can change it now'';\s*end if;', '', 'g');
      execute def; done := done || ' customer order';
    end if;
  end if;
  raise notice '206: print lock removed from:%', coalesce(nullif(done, ''), ' (already removed)');
end $$;

select '206 OK - no lock after print' || case when position('it is locked' in coalesce(pg_get_functiondef('public.save_collection(uuid,jsonb)'::regprocedure), '')) > 0
  or (to_regprocedure('public.save_customer_order(uuid,jsonb)') is not null and position('it is locked' in pg_get_functiondef('public.save_customer_order(uuid,jsonb)'::regprocedure)) > 0)
  then ' (CHECK: a lock is still there)' else '' end as result;
