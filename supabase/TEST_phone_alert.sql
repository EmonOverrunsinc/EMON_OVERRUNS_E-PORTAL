-- TEST: sends one test alert to the Director's phone (EMON HASAN). Safe to run again; adds one notification only.
select public.notify_user(p.id, 'TEST ALERT · EMON OVERRUNS E-PORTAL',
  'Phone alerts are working. ' || to_char(now() at time zone 'Asia/Manila', 'Mon DD YYYY · HH12:MI AM'), '')
  from public.profiles p where p.role = 'admin' and p.status = 'active';

select 'TEST SENT - check your phone in a few seconds' as result;
