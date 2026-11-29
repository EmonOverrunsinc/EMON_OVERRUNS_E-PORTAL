-- 3.99.431: MORE PAPERS LOCKED AFTER PRINT, AND VERSIONS (after 179)
--  * Customer Order: once its paper is printed or downloaded, staff can no longer change it with Edit; only the Director can
--  * Customer Order and Purchase Order: every change made with Edit is kept as a new VERSION in the change log (what changed,
--    the old values, who, when); the paper prints "VERSION 2 · REVISED <date>"
--  * deliveries, boxes, plate numbers and approvals change an order as before: they are not edits and are not locked
-- The two Edit save functions are changed in place (only two lines are added to each), so any later change made to them stays.
-- Safe to run again.

-- 1) a new version is written when an Edit save changes the order (the save function marks the row it is editing)
create or replace function public.keep_edit_version() returns trigger
language plpgsql security definer set search_path = '' as $$
declare prev jsonb; o jsonb; n jsonb; ch jsonb := '{}'; pv jsonb := '{}'; k text;
begin
  if coalesce(current_setting('eo.edit_row', true), '') <> new.id::text then return new; end if;
  perform set_config('eo.edit_row', '', true);
  prev := nullif(current_setting('eo.edit_prev', true), '')::jsonb;
  if prev is null then return new; end if;
  o := prev; n := to_jsonb(new);
  for k in select key from jsonb_each(n) where key not in ('updated_at', 'status') loop
    if (o -> k) is distinct from (n -> k) then ch := ch || jsonb_build_object(k, n -> k); pv := pv || jsonb_build_object(k, o -> k); end if;
  end loop;
  if ch <> '{}' then
    insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
    values (tg_table_name, new.id, 'edited', ch, pv, coalesce(n ->> 'order_no', n ->> 'po_no', ''), auth.uid(),
            (select full_name from public.profiles where id = auth.uid()));
  end if;
  return new;
end $$;
revoke execute on function public.keep_edit_version() from public, anon, authenticated;
drop trigger if exists keep_edit_version on public.customer_orders;
create trigger keep_edit_version after update on public.customer_orders for each row execute function public.keep_edit_version();
drop trigger if exists keep_edit_version on public.purchase_orders;
create trigger keep_edit_version after update on public.purchase_orders for each row execute function public.keep_edit_version();

-- 2) the two Edit save functions: mark the row being edited; a printed Customer Order is locked for staff
do $$
declare def text; done text := '';
begin
  if to_regprocedure('public.save_customer_order(uuid,jsonb)') is not null then
    def := pg_get_functiondef('public.save_customer_order(uuid,jsonb)'::regprocedure);
    if position('eo.edit_row' in def) = 0 and position('raise exception ''Order not found''; end if;' in def) > 0 then
      def := replace(def, 'raise exception ''Order not found''; end if;',
        'raise exception ''Order not found''; end if;
    if not public.is_admin() and exists (select 1 from public.document_prints dp where dp.doc_id = p_id) then
      raise exception ''This order was printed: it is locked. Only EMON HASAN can change it now'';
    end if;
    perform set_config(''eo.edit_prev'', to_jsonb(o)::text, true); perform set_config(''eo.edit_row'', p_id::text, true);');
      execute def; done := done || ' customer orders';
    end if;
  end if;
  if to_regprocedure('public.save_purchase_order(uuid,jsonb)') is not null then
    def := pg_get_functiondef('public.save_purchase_order(uuid,jsonb)'::regprocedure);
    if position('eo.edit_row' in def) = 0 and position('raise exception ''Purchase order not found''; end if;' in def) > 0 then
      def := replace(def, 'raise exception ''Purchase order not found''; end if;',
        'raise exception ''Purchase order not found''; end if;
  perform set_config(''eo.edit_prev'', to_jsonb(po)::text, true); perform set_config(''eo.edit_row'', p_id::text, true);');
      execute def; done := done || ' purchase orders';
    end if;
  end if;
  raise notice '180: Edit save changed for:%', coalesce(nullif(done, ''), ' (already done)');
end $$;

notify pgrst, 'reload schema';
select '180 OK - customer orders locked after print; order and purchase order edits kept as versions' as result;
