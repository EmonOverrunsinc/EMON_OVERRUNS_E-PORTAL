-- 3.99.440: A NEW ACCESS LEVEL: CO-ADMIN (between ADMIN and USER)
--  * ADMIN (the Director): everything, as before
--  * CO-ADMIN: opens and works in EVERY menu and sees the money, like the Director, but cannot approve, delete or change
--    anyone's access or devices (those checks stay "Director only", unchanged)
--  * USER: the chosen menus only, as before (Employee, or View only)
-- The checks are changed in place (only the role lists), so any later change made to them stays. Safe to run again.

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'coadmin', 'staff', 'viewer'));
alter table public.employees drop constraint if exists employees_role_check;
alter table public.employees add constraint employees_role_check check (role in ('admin', 'coadmin', 'staff', 'viewer'));

do $do$
declare f text; def text; done text := ''; pairs text[][] := array[
  -- staff checks: a co-admin is staff
  ['public.is_staff()', $$p.role in ('admin','staff')$$, $$p.role in ('admin','coadmin','staff')$$],
  -- every menu
  ['public.has_module(text)', $$(p.role = 'admin' or $$, $$(p.role in ('admin','coadmin') or $$],
  -- may write in every menu
  ['public.can_write(text)', $$(p.role = 'admin' or (p.role = 'staff'$$, $$(p.role in ('admin','coadmin') or (p.role = 'staff'$$],
  -- a co-admin also accepts the employee terms
  ['public.legal_ok()', $$, '') <> 'staff'$$, $$, '') not in ('staff','coadmin')$$],
  -- the Director may give the new level
  ['public.set_employee_access(uuid,text,text[],text)', $$p_role not in ('admin','staff','viewer')$$, $$p_role not in ('admin','coadmin','staff','viewer')$$],
  ['public.review_job_application(uuid,text,text,text[],text)', $$p_role not in ('admin','staff','viewer')$$, $$p_role not in ('admin','coadmin','staff','viewer')$$],
  -- the name shown in Messages and the community
  ['public.chat_contacts()', $$when 'staff' then 'Employee'$$, $$when 'coadmin' then 'Co-Admin' when 'staff' then 'Employee'$$],
  ['public.community_posts_before_insert()', $$when 'staff' then 'Employee'$$, $$when 'coadmin' then 'Co-Admin' when 'staff' then 'Employee'$$]];
  i int;
begin
  for i in 1 .. array_length(pairs, 1) loop
    f := pairs[i][1];
    if to_regprocedure(f) is null then continue; end if;
    def := pg_get_functiondef(f::regprocedure);
    if position(pairs[i][3] in def) > 0 then continue; end if; -- already done
    if position(pairs[i][2] in def) = 0 then raise notice '184: % not changed (its check is different)', f; continue; end if;
    execute replace(def, pairs[i][2], pairs[i][3]);
    done := done || ' ' || split_part(f, '(', 1);
  end loop;
  raise notice '184: changed:%', coalesce(nullif(done, ''), ' (already done)');
end $do$;

notify pgrst, 'reload schema';
select '184 OK - CO-ADMIN level ready' as result;
