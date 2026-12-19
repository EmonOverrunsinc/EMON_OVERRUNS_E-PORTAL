-- 3.99.680: PHONE ALERTS SET UP FROM THE PORTAL. The Director picks the two Firebase files in Settings › Phone Alerts:
-- google-services.json (public app details: the app reads them through www.emonoverruns.online/app-push.json) and the
-- service account key (secret: only the database reads it, to send the alerts). Nothing to paste. Safe to run again.

alter table public.fcm_config add column if not exists app_config jsonb;
alter table public.fcm_config alter column service_account drop not null;

-- the Director saves one or both files (a null keeps what is saved)
create or replace function public.fcm_setup(p_app jsonb, p_key jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the Director sets up the phone alerts.'; end if;
  if p_app is not null and (coalesce(p_app ->> 'apiKey', '') = '' or coalesce(p_app ->> 'appId', '') = ''
      or coalesce(p_app ->> 'projectId', '') = '' or coalesce(p_app ->> 'senderId', '') = '') then
    raise exception 'This is not the google-services.json of the app.';
  end if;
  if p_key is not null and (p_key ->> 'type' is distinct from 'service_account' or coalesce(p_key ->> 'private_key', '') = ''
      or coalesce(p_key ->> 'client_email', '') = '' or coalesce(p_key ->> 'project_id', '') = '') then
    raise exception 'This is not a Firebase service account key.';
  end if;
  insert into public.fcm_config (id, service_account, app_config, updated_at)
  values (1, p_key, case when p_app is null then null else jsonb_build_object('apiKey', p_app ->> 'apiKey', 'appId', p_app ->> 'appId',
    'projectId', p_app ->> 'projectId', 'senderId', p_app ->> 'senderId') end, now())
  on conflict (id) do update set
    service_account = coalesce(excluded.service_account, public.fcm_config.service_account),
    app_config = coalesce(excluded.app_config, public.fcm_config.app_config),
    updated_at = now();
  return public.fcm_status();
end $$;

-- what is set up (no secret): for the Settings page
create or replace function public.fcm_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'app', coalesce((select app_config ->> 'projectId' from public.fcm_config where id = 1), ''),
    'key', coalesce((select service_account ->> 'project_id' from public.fcm_config where id = 1), ''),
    'devices', (select count(*) from public.push_subscriptions where endpoint like 'fcm:%'))
  where public.is_admin();
$$;

-- the public app details, for the Android app (through www.emonoverruns.online/app-push.json)
create or replace function public.app_push_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select app_config from public.fcm_config where id = 1;
$$;

revoke execute on function public.fcm_setup(jsonb, jsonb) from public, anon;
grant execute on function public.fcm_setup(jsonb, jsonb) to authenticated;
revoke execute on function public.fcm_status() from public, anon;
grant execute on function public.fcm_status() to authenticated;
revoke execute on function public.app_push_config() from public;
grant execute on function public.app_push_config() to anon, authenticated;

notify pgrst, 'reload schema';

select '241 OK - phone alerts set up from Settings' as result;
