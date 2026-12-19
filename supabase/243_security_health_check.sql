-- =====================================================================
-- 243: EMON OVERRUNS E-PORTAL - SECURITY AND HEALTH CHECK (READ ONLY: it changes nothing)
-- Run it in Supabase > SQL Editor. Every line should say OK or INFO.
-- A line that says CHECK: send a screenshot to Claude.
-- =====================================================================
with pub_fn(name) as (values
  ('app_push_config'), ('card_set_password'), ('card_state'), ('check_employee_card'), ('co_paper_folder'),
  ('customer_accept_terms'), ('customer_history'), ('customer_portal'), ('customer_reject_terms'), ('cv_verify'),
  ('daily_report'), ('delivery_add_box'), ('delivery_car'), ('delivery_complete'), ('delivery_find_box'),
  ('delivery_order'), ('delivery_photos'), ('delivery_plate'), ('delivery_remove_box'), ('delivery_save'),
  ('doc_code_old'), ('document_trx_date'), ('legal_verify'), ('login_email'), ('monthly_awards'),
  ('seal_by_ref'), ('seal_verify'), ('space_report'), ('submit_contact_message'), ('username_available'),
  ('verify_dsr'), ('verify_insurance'), ('verify_record'), ('verify_trx')),
t as (
  -- 1. every table has row level security
  select 1 as n, case when count(*) = 0 then 'OK     1. every table is protected by row level security'
    else 'CHECK  1. tables WITHOUT row level security: ' || string_agg(relname, ', ' order by relname) end as result
  from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity
  union all
  -- 2. a visitor (not signed in) cannot change any table
  select 2, case when count(*) = 0 then 'OK     2. no visitor can add, change or delete data'
    else 'CHECK  2. tables a visitor can change: ' || string_agg(distinct tablename, ', ') end
  from pg_policies where schemaname = 'public' and ('anon' = any(roles) or 'public' = any(roles)) and cmd <> 'SELECT'
  union all
  -- 3. what a visitor can read (on purpose: the company logo and settings)
  select 3, 'INFO   3. tables a visitor can read: ' || coalesce(string_agg(distinct tablename, ', '), 'none')
  from pg_policies where schemaname = 'public' and ('anon' = any(roles) or 'public' = any(roles)) and cmd = 'SELECT'
  union all
  -- 4. every signed-in person (customers too) can read these tables in full
  select 4, case when count(*) filter (where tablename not in ('company_settings', 'job_positions', 'office_hours')) = 0
    then 'OK     4. no private table is open to every signed-in person'
    else 'CHECK  4. tables open to every signed-in person: ' || string_agg(distinct tablename, ', ')
      filter (where tablename not in ('company_settings', 'job_positions', 'office_hours')) end
  from pg_policies where schemaname = 'public' and cmd in ('SELECT', 'ALL')
    and ('authenticated' = any(roles) or 'public' = any(roles)) and btrim(coalesce(qual, '')) in ('true', '(true)')
  union all
  -- 5. views follow the rules of their tables
  select 5, case when count(*) = 0 then 'OK     5. every view follows the rules of its tables'
    else 'CHECK  5. views that skip the table rules: ' || string_agg(relname, ', ') end
  from pg_class where relnamespace = 'public'::regnamespace and relkind in ('v', 'm')
    and not coalesce('security_invoker=true' = any(reloptions) or 'security_invoker=on' = any(reloptions), false)
    and has_table_privilege('anon', oid, 'select')
  union all
  -- 6. special functions have a fixed search path (no hijack)
  select 6, case when count(*) = 0 then 'OK     6. every special function has a fixed search path'
    else 'CHECK  6. special functions without a fixed search path: ' || string_agg(proname, ', ') end
  from pg_proc p where pronamespace = 'public'::regnamespace and prosecdef
    and not exists (select 1 from unnest(coalesce(proconfig, '{}')) c where c like 'search_path=%')
  union all
  -- 7. a visitor can run only the public functions (sign-in, verify, delivery paper, reports with their key)
  select 7, case when count(*) = 0 then 'OK     7. visitors can run only the public functions (each needs its own code or key)'
    else 'CHECK  7. other functions a visitor can run: ' || string_agg(distinct proname, ', ') end
  from pg_proc p where pronamespace = 'public'::regnamespace and prosecdef
    and has_function_privilege('anon', p.oid, 'execute') and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
    and proname not in (select name from pub_fn)
  union all
  -- 8. trigger functions cannot be run by hand
  select 8, case when count(*) = 0 then 'OK     8. no one can run the automatic (trigger) functions by hand'
    else 'INFO   8. trigger functions open to signed-in people (they cannot do anything outside a trigger): ' || count(*) end
  from pg_proc p where pronamespace = 'public'::regnamespace and prosecdef and p.prorettype = 'trigger'::regtype
    and has_function_privilege('anon', p.oid, 'execute')
  union all
  -- 9. files are private
  select 9, case when count(*) filter (where public and id not in ('branding', 'avatars')) = 0
    then 'OK     9. files (documents, records, receipts) are private; only the logo and profile photos are public'
    else 'CHECK  9. public file buckets: ' || string_agg(id, ', ') filter (where public and id not in ('branding', 'avatars')) end
  from storage.buckets
  union all
  -- 10. a visitor cannot list or upload files
  select 10, case when count(*) = 0 then 'OK     10. visitors cannot upload, change or delete files (only the delivery paper adds its photos)'
    else 'CHECK  10. file rules open to visitors: ' || string_agg(policyname, ', ') end
  from pg_policies where schemaname = 'storage' and tablename = 'objects' and ('anon' = any(roles) or 'public' = any(roles)) and cmd <> 'SELECT'
    and not (policyname = 'storage records: paper delivery upload'
          or (policyname = 'storage records: paper delivery delete' and position('created_at' in coalesce(qual, '')) > 0))
  union all
  -- 11. robots: the public pages allow only a few tries a minute
  select 11, case when to_regprocedure('private.guard(text,integer)') is not null
    then 'OK     11. robots get only a few tries a minute on the public pages'
    else 'CHECK  11. the try limit for robots (private.guard) is missing' end
  union all
  -- 12. the secret keys of the phone alerts are hidden
  select 12, case when not exists (select 1 from pg_policies where schemaname = 'public' and tablename in ('push_config', 'fcm_config'))
      and (select bool_and(relrowsecurity) from pg_class where oid in (to_regclass('public.push_config'), to_regclass('public.fcm_config')))
    then 'OK     12. the phone alert keys can be read by no one (only the database uses them)'
    else 'CHECK  12. the phone alert keys may be readable' end
  union all
  select 13, 'INFO   13. phone alerts: '
    || case when exists (select 1 from public.fcm_config where id = 1 and service_account is not null) then 'Firebase key saved' else 'Firebase key NOT saved yet' end
    || ' · ' || (select count(*) from public.push_subscriptions where endpoint like 'fcm:%') || ' app device(s)'
    || ' · ' || (select count(*) from public.push_subscriptions where endpoint like 'https://%') || ' browser(s)'
  union all
  select 14, case when to_regclass('public.payment_notices') is not null then 'OK     14. database update 242 (payment notice record) is done'
    else 'CHECK  14. run the database update 242 (payment notice record)' end
  union all
  -- 15. full-access logins
  select 15, 'INFO   15. Full-access logins (Director / admin): ' || count(*) || ' (keep it to the people you trust)'
  from public.profiles where role = 'admin' and status = 'active'
  union all
  -- 16. speed: links between tables without an index (slow when the data grows)
  select 16, case when count(*) = 0 then 'OK     16. every link between tables has an index (fast)'
    else 'INFO   16. links without an index (Claude can add them): ' || count(*) || ' · ' || string_agg(x, ', ' order by x) filter (where rn <= 12) end
  from (select c.conrelid::regclass::text || '.' || a.attname as x, row_number() over (order by c.conrelid::regclass::text) rn
          from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         where c.contype = 'f' and c.connamespace = 'public'::regnamespace and array_length(c.conkey, 1) = 1
           and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])) f
  union all
  -- 17. speed: the same index twice (wasted work on every save)
  select 17, case when count(*) = 0 then 'OK     17. no index is made twice'
    else 'INFO   17. indexes made twice: ' || string_agg(i, ', ') end
  from (select string_agg(indexrelid::regclass::text, ' = ') i from pg_index
         where indrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)
         group by indrelid, indkey::text, coalesce(indexprs::text, ''), coalesce(indpred::text, '') having count(*) > 1) d
  union all
  -- 18. size
  select 18, 'INFO   18. database size: ' || pg_size_pretty(pg_database_size(current_database())) || ' · biggest tables: '
    || (select string_agg(r, ', ') from (select relname || ' ' || pg_size_pretty(pg_total_relation_size(oid)) r from pg_class
         where relnamespace = 'public'::regnamespace and relkind = 'r' order by pg_total_relation_size(oid) desc limit 5) b)
)
select result from t order by n;
