-- 3.99.499: STORE SALES WITHOUT THE E-SIGNATURE
-- A store's own employees (with the Stores access) may ADD the daily sales and the expenses of their store even before
-- their ID card is activated (no E-Signature yet). Everything else still needs an active E-Signature (SQL 193).
-- Editing a saved sale or expense stays with the Director only (SQL 146). Needs 110 and 193. Safe to run again.

create or replace function public.can_write_store() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active'
    and (p.role in ('admin', 'coadmin') or (p.role = 'staff' and (p.modules is null or 'outlets' = any(p.modules)))));
$$;
revoke execute on function public.can_write_store() from public, anon;
grant execute on function public.can_write_store() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['outlet_sales', 'outlet_expenses'] loop
    execute format('drop policy if exists "outlets: add" on public.%I', t);
    execute format('create policy "outlets: add" on public.%I for insert to authenticated with check ((select public.is_admin()) or ((select public.can_write_store()) and public.outlet_mine(outlet_id)))', t);
  end loop;
end $$;

notify pgrst, 'reload schema';

select '205 OK - store employees can add daily sales without the E-Signature' as result;
