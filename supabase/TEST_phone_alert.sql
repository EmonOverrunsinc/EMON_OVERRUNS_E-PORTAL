-- TEST: checks the phone alert setup (no secrets shown), then sends one test alert to the Director (EMON HASAN).
select public.notify_user(p.id, 'TEST ALERT · EMON OVERRUNS E-PORTAL',
  'Phone alerts are working. ' || to_char(now() at time zone 'Asia/Manila', 'Mon DD YYYY · HH12:MI AM'), '')
  from public.profiles p where p.role = 'admin' and p.status = 'active';

select '1. alert sender knows the app: ' || (position('fcm' in pg_get_functiondef('public.notifications_push()'::regprocedure)) > 0) as result
union all select '2. Firebase key saved: ' || coalesce((select (service_account is not null)::text from public.fcm_config where id = 1), 'no row')
union all select '3. Director app phones: ' || count(*) from public.push_subscriptions s join public.profiles p on p.id = s.user_id
  where p.role = 'admin' and s.endpoint like 'fcm:%'
union all select '4. Director browsers: ' || count(*) from public.push_subscriptions s join public.profiles p on p.id = s.user_id
  where p.role = 'admin' and s.endpoint like 'https://%'
union all select '5. app phones of other logins: ' || count(*) from public.push_subscriptions s join public.profiles p on p.id = s.user_id
  where p.role <> 'admin' and s.endpoint like 'fcm:%'
union all select '6. TEST SENT - check your phone';
