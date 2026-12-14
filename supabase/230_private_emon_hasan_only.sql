-- 230: An employee's private data is for EMON HASAN (the main Director) only.
-- Other directors and employees cannot read employees' GPS points or employees' signed agreements.
-- (Restrictive policies: they are added on top of the existing ones, nothing else changes.)

-- 1) GPS points: only EMON HASAN reads them
drop policy if exists "locations: emon hasan only" on public.employee_locations;
create policy "locations: emon hasan only" on public.employee_locations as restrictive
  for select to authenticated using (public.is_main_director());

-- 2) Signed agreements: a staff login's agreement only EMON HASAN (and the person, for the sign-in check);
--    customers' agreements stay as before
drop policy if exists "agreements: staff ones emon hasan only" on public.legal_acceptances;
create policy "agreements: staff ones emon hasan only" on public.legal_acceptances as restrictive
  for select to authenticated using (
    user_id = auth.uid()
    or public.is_main_director()
    or coalesce(role, '') not in ('admin', 'coadmin', 'staff'));

notify pgrst, 'reload schema';

select 'UPDATE 230 READY - employees'' GPS and agreements: EMON HASAN only' as result;
