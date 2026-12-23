-- 3.99.739: ANALYSIS IS FOR EMON HASAN ONLY (the main Director's own login)
--  * follow_ups() and business_numbers() refuse every other login, also another login with the Admin level
--  * the 8:00 AM follow-up goes to EMON HASAN only (before: to every Admin)
-- The checks are changed in place. No record is changed. Safe to run again.

do $do$
declare f text; def text;
begin
  foreach f in array array['public.follow_ups()', 'public.business_numbers()'] loop
    if to_regprocedure(f) is null then raise exception 'Run 300_business_analysis.sql first'; end if;
    def := pg_get_functiondef(f::regprocedure);
    if position('public.is_main_director()' in def) = 0 then execute replace(def, 'public.is_admin()', 'public.is_main_director()'); end if;
  end loop;
  def := pg_get_functiondef('private.follow_up_notice()'::regprocedure);
  if position('public.main_director_id()' in def) = 0 then execute replace(def, 'public.notify_admins(', 'public.notify_user(public.main_director_id(), '); end if;
  -- nothing is left to a guess: each one must hold the new check
  if exists (select 1 from unnest(array['public.follow_ups()', 'public.business_numbers()']) x where position('public.is_main_director()' in pg_get_functiondef(x::regprocedure)) = 0)
    or position('public.main_director_id()' in pg_get_functiondef('private.follow_up_notice()'::regprocedure)) = 0 then
    raise exception 'The Analysis checks could not be changed';
  end if;
end $do$;

notify pgrst, 'reload schema';
select '301 OK - Analysis is only for ' || coalesce((select upper(p.full_name) from public.profiles p where p.id = public.main_director_id()), '(no Director login yet)')
  || ' (logins with the Admin level: ' || (select count(*) from public.profiles p where p.role = 'admin' and p.status = 'active') || ')' as result;
