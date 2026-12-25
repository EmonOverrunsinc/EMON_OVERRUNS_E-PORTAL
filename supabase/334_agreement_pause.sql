-- 3.99.799: THE USER AGREEMENT IS NOT ASKED FOR NOW (EMON HASAN, December 25 2026)
--  * nobody has to agree before the ERP System opens. The text and every agreement already saved stay as they are.
-- Needs 329. Safe to run again. Version 3.99.799 and this file may go live in any order.
-- To ask for the agreement again:
--   update public.company_settings set legal_paused = false where id = 1;
begin;
set local lock_timeout = '10s';

do $$ begin
  if to_regprocedure('private.one_agreement(text)') is null then raise exception 'Run 329_user_agreement.sql first, then this file again.'; end if;
end $$;

alter table public.company_settings add column if not exists legal_paused boolean not null default false;

-- the rule of 329, and: while the agreement is paused every login passes
create or replace function public.legal_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  with v as (select coalesce((select s.legal_version from public.company_settings s where s.id = 1), '') as ver)
  select coalesce((select s.legal_paused from public.company_settings s where s.id = 1), false)
    or (select ver from v) = ''
    or case when private.one_agreement((select ver from v))
      then exists (select 1 from public.legal_acceptances a where a.user_id = auth.uid() and a.terms_version = 'USER ' || (select ver from v))
      else exists (select 1 from public.legal_acceptances a where a.user_id = auth.uid() and a.terms_version = 'PORTAL ' || (select ver from v))
        and (coalesce((select p.role from public.profiles p where p.id = auth.uid()), '') not in ('staff', 'coadmin')
             or exists (select 1 from public.legal_acceptances a where a.user_id = auth.uid() and a.terms_version = 'EMPLOYEE ' || (select ver from v)))
      end;
$$;
revoke execute on function public.legal_ok() from public, anon;
grant execute on function public.legal_ok() to authenticated;

update public.company_settings set legal_paused = true where id = 1;

commit;
notify pgrst, 'reload schema';
select '334 OK - the USER AGREEMENT is not asked now; ' || (select count(*) from public.legal_acceptances) || ' saved agreements stay as they are' as result;
