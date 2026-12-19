-- 246: PHONE ALERTS IN THE APP. The alert sender takes the app phones and the browsers SEPARATELY (up to 10 each), so a
-- list of old browsers can never push the app out, and it always sends to the app when the Firebase key is saved.
-- Then it shows the setup (no secrets) and sends one test alert to the Director. Safe to run again.

create or replace function public.notifications_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare eps jsonb; toks jsonb; k jsonb; sa jsonb; body jsonb := '{}'::jsonb;
begin
  begin
    select private_jwk into k from public.push_config where id = 1;
    select service_account into sa from public.fcm_config where id = 1;
    select jsonb_agg(endpoint) into eps from (select endpoint from public.push_subscriptions
      where user_id = new.user_id and endpoint like 'https://%' order by last_seen desc limit 10) w;
    select jsonb_agg(substr(endpoint, 5)) into toks from (select endpoint from public.push_subscriptions
      where user_id = new.user_id and endpoint like 'fcm:%' order by last_seen desc limit 10) a;
    if k is not null and eps is not null then body := body || jsonb_build_object('jwk', k, 'endpoints', eps); end if;
    if sa is not null and toks is not null then
      body := body || jsonb_build_object('fcm', jsonb_build_object('sa', sa, 'tokens', toks, 'link', coalesce(new.link, ''),
        'title', left(coalesce(new.title, ''), 120), 'body', left(coalesce(new.body, ''), 300)));
    end if;
    if body = '{}'::jsonb then return null; end if;
    perform net.http_post(url := 'https://www.emonoverruns.online/api/push', body := body,
      headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null;
  end;
  return null;
end $$;
revoke execute on function public.notifications_push() from public, anon, authenticated;
drop trigger if exists notifications_push on public.notifications;
create trigger notifications_push after insert or update of title, body, created_at on public.notifications
  for each row when (new.is_read = false) execute function public.notifications_push();

-- a test alert to the Director
select public.notify_user(p.id, 'TEST ALERT · EMON OVERRUNS E-PORTAL',
  'Phone alerts are working. ' || to_char(now() at time zone 'Asia/Manila', 'Mon DD YYYY · HH12:MI AM'), '')
  from public.profiles p where p.role = 'admin' and p.status = 'active';

select '246 OK - alert sender fixed, test sent' as result
union all select 'Firebase key saved: ' || coalesce((select (service_account is not null)::text from public.fcm_config where id = 1), 'no row')
union all select 'Director app phones: ' || count(*) from public.push_subscriptions s join public.profiles p on p.id = s.user_id
  where p.role = 'admin' and s.endpoint like 'fcm:%'
union all select 'Director browsers: ' || count(*) from public.push_subscriptions s join public.profiles p on p.id = s.user_id
  where p.role = 'admin' and s.endpoint like 'https://%'
union all select 'App phones of other logins: ' || count(*) from public.push_subscriptions s join public.profiles p on p.id = s.user_id
  where p.role <> 'admin' and s.endpoint like 'fcm:%';
