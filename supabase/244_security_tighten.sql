-- =====================================================================
-- 244: SECURITY TIGHTEN (from the check 243). Safe to run again.
-- 1. Visitors (not signed in) can no longer run any private function. A function made without a clear rule was open
--    to everyone (the default of the database): the signed-in people keep it, visitors lose it.
-- 2. The delivery paper page (no sign-in) may take off only a photo it put in within the last hour: old delivery
--    photos can no longer be deleted by anyone without a sign-in.
-- 3. Speed: every link between tables gets an index (faster lists and searches as the data grows).
-- =====================================================================
do $$
declare f record; n_fn int := 0; n_ix int := 0; ix text;
begin
  -- 1. private functions: closed to visitors
  for f in
    select p.oid::regprocedure as sig, has_function_privilege('authenticated', p.oid, 'execute') as auth_ok
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prosecdef
       and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
       and has_function_privilege('anon', p.oid, 'execute')
       and p.proname not in ('app_push_config', 'card_set_password', 'card_state', 'check_employee_card', 'co_paper_folder',
         'customer_accept_terms', 'customer_history', 'customer_portal', 'customer_reject_terms', 'cv_verify',
         'daily_report', 'delivery_add_box', 'delivery_car', 'delivery_complete', 'delivery_find_box',
         'delivery_order', 'delivery_photos', 'delivery_plate', 'delivery_remove_box', 'delivery_save',
         'doc_code_old', 'document_trx_date', 'legal_verify', 'login_email', 'monthly_awards',
         'seal_by_ref', 'seal_verify', 'space_report', 'submit_contact_message', 'username_available',
         'verify_dsr', 'verify_insurance', 'verify_record', 'verify_trx')
  loop
    if f.auth_ok then execute format('grant execute on function %s to authenticated', f.sig); end if;
    execute format('grant execute on function %s to service_role', f.sig);
    execute format('revoke execute on function %s from public, anon', f.sig);
    n_fn := n_fn + 1;
  end loop;

  -- 3. an index for every link between tables that has none
  for f in
    select c.conrelid::regclass as tbl, a.attname as col, cl.relname as tname
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_class cl on cl.oid = c.conrelid
     where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
       and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
  loop
    ix := left(f.tname || '_' || f.col, 56) || '_fk_ix';
    execute format('create index if not exists %I on %s (%I)', ix, f.tbl, f.col);
    n_ix := n_ix + 1;
  end loop;

  raise notice 'closed % function(s) to visitors, added % index(es)', n_fn, n_ix;
end $$;

-- 2. the delivery paper page: take off only a photo put in within the last hour
drop policy if exists "storage records: paper delivery delete" on storage.objects;
create policy "storage records: paper delivery delete" on storage.objects for delete to anon
  using (bucket_id = 'records' and public.co_paper_folder(name) and created_at > now() - interval '1 hour');

notify pgrst, 'reload schema';

select '244 OK - private functions closed to visitors, delivery photos protected, table links indexed' as result;
