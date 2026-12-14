-- 232: Customers do not sign in to the portal. The customer sign in (Public ID + Private PIN), the customer's own
-- history and the customer agreement are closed on the server. Old customer agreements stay on record.
do $$
declare f text;
begin
  foreach f in array array[
    'public.customer_portal(text, text, text)',
    'public.customer_history(text, text)',
    'public.customer_accept_terms(text, text, text, text, text)',
    'public.customer_accept_terms(text, text, text, text, text, jsonb, jsonb, text)',
    'public.customer_reject_terms(text, text, text, text)']
  loop
    if to_regprocedure(f) is not null then
      execute format('revoke execute on function %s from public, anon, authenticated', f);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

select 'UPDATE 232 READY - customers cannot sign in to the portal' as result;
