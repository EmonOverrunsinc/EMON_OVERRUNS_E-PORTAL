-- 3.99.679: PHONE ALERTS IN THE ANDROID APP (3.1). The app has its own browser, which cannot get web alerts, so its
-- alerts go through Firebase Cloud Messaging. The app saves its alert address as "fcm:<token>" in push_subscriptions;
-- a new notification sends it, with the Firebase service account kept here (only the database reads it), to
-- www.emonoverruns.online/api/push. The alert shows the notification's title and text, and opens its page. Safe to run again.

create table if not exists public.fcm_config (
  id integer primary key default 1 check (id = 1),
  service_account jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.fcm_config enable row level security; -- no policy: nobody reads it from the app

-- a device that allowed alerts: a browser push address (https://…) or the Android app's Firebase address (fcm:…)
create or replace function public.push_subscribe(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() then raise exception 'Not signed in.'; end if;
  if not (p_endpoint ~ '^https://' or (p_endpoint ~ '^fcm:[A-Za-z0-9_:-]+$' and length(p_endpoint) between 24 and 404)) or length(p_endpoint) > 1000 then
    raise exception 'Not a push address.';
  end if;
  insert into public.push_subscriptions (endpoint, user_id) values (p_endpoint, auth.uid())
  on conflict (endpoint) do update set user_id = auth.uid(), last_seen = now();
end $$;
revoke execute on function public.push_subscribe(text) from public, anon;
grant execute on function public.push_subscribe(text) to authenticated;

-- a new notification: alert the person's browsers and Android apps (never stops the notification itself)
create or replace function public.notifications_push() returns trigger
language plpgsql security definer set search_path = '' as $$
declare eps jsonb; toks jsonb; k jsonb; sa jsonb; body jsonb;
begin
  begin
    select private_jwk into k from public.push_config where id = 1;
    select service_account into sa from public.fcm_config where id = 1;
    select jsonb_agg(endpoint) filter (where endpoint like 'https://%'),
           jsonb_agg(substr(endpoint, 5)) filter (where endpoint like 'fcm:%')
      into eps, toks
      from (select endpoint from public.push_subscriptions where user_id = new.user_id order by last_seen desc limit 10) s;
    body := '{}'::jsonb;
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

notify pgrst, 'reload schema';

select '239 OK - phone alerts in the Android app' as result;
