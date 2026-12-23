-- =====================================================================
-- 290: STRONGER LOGIN PROTECTION. Safe to run again. No record is changed (only rules and functions).
--      Each part runs on its own; the last line names a part that could not be done and why.
-- A login is opened only with the password AND an approved device. This update makes that rule the same everywhere:
-- 1. Every list and record: the device rule stands on every table, for reading, adding and changing.
-- 2. The menu rules (who can open and who can change a menu) ask for the approved device too.
-- 3. Files: a file is given only to a sign-in that was made on an approved device.
-- 4. A profile photo is a picture of at most 5 MB in the person's own folder; the public folders take pictures only.
-- 5. A new ID card password has at least 8 characters.
-- 6. The document codes are answered to active logins only.
-- =====================================================================

select set_config('eo.not_done', '', false);

-- ---------- 1. files: the sign-in is tied to its device ----------
do $part$
begin
  if to_regclass('public.user_devices') is null then raise exception 'update 085 (devices) is not on this server'; end if;
  create table if not exists private.device_sessions (
    session_id uuid primary key, user_id uuid not null, device_id text not null, at timestamptz not null default now());
  alter table private.device_sessions enable row level security;
  revoke all on private.device_sessions from public, anon, authenticated;
  execute $q$
create or replace function private.note_device_session() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  if new.user_id is distinct from auth.uid() then return null; end if; -- the Director changing somebody's device
  begin s := nullif(auth.jwt() ->> 'session_id', '')::uuid; exception when others then s := null; end;
  if s is null then return null; end if;
  insert into private.device_sessions (session_id, user_id, device_id) values (s, new.user_id, new.device_id)
    on conflict (session_id) do update set user_id = excluded.user_id, device_id = excluded.device_id, at = now();
  if random() < 0.01 then delete from private.device_sessions where at < now() - interval '60 days'; end if;
  return null;
end $$;
  $q$;
  revoke execute on function private.note_device_session() from public, anon, authenticated;
  drop trigger if exists note_device_session on public.user_devices;
  -- the portal reports its device at every start and every 5 minutes (device_check writes last_seen)
  create trigger note_device_session after insert or update of last_seen on public.user_devices
    for each row execute function private.note_device_session();

  -- a file request that does not carry the device: the sign-in must have been made on an approved device. A sign-in from
  -- before this update has 3 days to open the portal once (it is tied to its device then).
  execute format($q$
create or replace function public.device_ok() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare h text; j json; info text; dev text;
begin
  if not coalesce((select s.device_approval from public.company_settings s where s.id = 1), true) then return true; end if;
  h := current_setting('request.headers', true);
  if h is null or h in ('', 'null', '{}') then return true; end if; -- inside the server (no web request)
  begin j := h::json; exception when others then return false; end;
  info := coalesce(j ->> 'x-client-info', '');
  dev := substring(info from 'eo-device/([A-Za-z0-9-]{16,64})');
  if dev is null and coalesce(current_setting('storage.operation', true), '') <> '' then
    select x.device_id into dev from private.device_sessions x
     where x.session_id = nullif(auth.jwt() ->> 'session_id', '')::uuid and x.user_id = auth.uid();
    if dev is null then return now() < %L::timestamptz and not private.signed_in_since(%L::timestamptz); end if;
  end if;
  if dev is null then return false; end if;
  return exists (select 1 from public.user_devices d where d.user_id = auth.uid() and d.device_id = dev and d.status = 'approved');
end $$;
  $q$, coalesce(substring(pg_get_functiondef('public.device_ok()'::regprocedure) from 'now\(\) < ''([^'']+)'''), (now() + interval '3 days')::text),
       coalesce(substring(pg_get_functiondef('public.device_ok()'::regprocedure) from 'signed_in_since\(''([^'']+)'''), now()::text));
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | files: ', sqlerrm), false);
end $part$;

-- ---------- 2. every table and every file ----------
do $part$
declare t record;
begin
  -- an active login needs its approved device; an applicant (not active yet) has the own application only, as before
  execute $q$
create or replace function public.known_device() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.device_ok() or not exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active');
$$;
  $q$;
  revoke execute on function public.known_device() from public, anon;
  grant execute on function public.known_device() to authenticated;
  -- not on what the portal reads before the device is approved: the own profile and employee name, the settings and the agreements
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and c.relrowsecurity
      and c.relname not in ('profiles', 'employees', 'company_settings', 'legal_acceptances', 'legal_rejections', 'job_positions', 'office_hours')
  loop
    execute format('drop policy if exists "approved device only" on public.%I', t.relname);
    execute format('create policy "approved device only" on public.%I as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()))', t.relname);
  end loop;
  drop policy if exists "approved device only" on storage.objects;
  create policy "approved device only" on storage.objects as restrictive for all to authenticated
    using ((select public.known_device())) with check ((select public.known_device()));
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | tables: ', sqlerrm), false);
end $part$;

-- ---------- 3. the menu rules ----------
do $part$
declare f text; def text; new_def text;
begin
  foreach f in array array['public.has_module(text)', 'public.can_write(text)', 'public.can_write_store()'] loop
    if to_regprocedure(f) is null then continue; end if;
    def := pg_get_functiondef(to_regprocedure(f));
    if position('device_ok' in def) > 0 then continue; end if;
    new_def := regexp_replace(def, 'p\.status = ''active''', 'p.status = ''active'' and (select public.device_ok())');
    if new_def = def then raise exception '% is another version', f; end if;
    execute new_def;
  end loop;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | menu rules: ', sqlerrm), false);
end $part$;

-- ---------- 4. profile photos and the public folders ----------
do $part$
begin
  update storage.buckets set file_size_limit = case id when 'avatars' then 5 else 10 end * 1048576,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif', 'image/heic', 'image/heif']
   where id in ('avatars', 'branding');
  execute $q$
create or replace function public.set_my_avatar(p_path text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not public.known_device() then raise exception 'Sign in first.'; end if;
  if p_path is not null and p_path !~ ('^' || auth.uid()::text || '/[A-Za-z0-9_.-]{1,120}$') then raise exception 'Upload the photo to your own folder.'; end if;
  update public.profiles set avatar_path = p_path where id = auth.uid();
end $$;
  $q$;
  revoke execute on function public.set_my_avatar(text) from public, anon;
  grant execute on function public.set_my_avatar(text) to authenticated;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | photos: ', sqlerrm), false);
end $part$;

-- ---------- 5. a new ID card password ----------
do $part$
declare def text;
begin
  if to_regprocedure('public.card_set_password(text,text)') is not null then
    def := pg_get_functiondef('public.card_set_password(text,text)'::regprocedure);
    if position('< 6 then' in def) > 0 then
      execute replace(replace(def, '< 6 then', '< 8 then'), 'at least 6 characters', 'at least 8 characters');
    end if;
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | card password: ', sqlerrm), false);
end $part$;

-- ---------- 6. document codes ----------
do $part$
declare def text;
begin
  if to_regprocedure('public.doc_codes_for(text[])') is not null then
    def := pg_get_functiondef('public.doc_codes_for(text[])'::regprocedure);
    if position('is_active' in def) = 0 then
      if position('auth.uid() is not null' in def) = 0 then raise exception 'doc_codes_for is another version'; end if;
      execute replace(def, 'auth.uid() is not null', '(select public.is_active())');
    end if;
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | document codes: ', sqlerrm), false);
end $part$;

notify pgrst, 'reload schema';

select case when coalesce(current_setting('eo.not_done', true), '') = ''
  then '290 OK - every record, menu and file asks for the password and an approved device'
  else '290 PARTLY DONE, send this line to Claude' || current_setting('eo.not_done', true) end as result;
