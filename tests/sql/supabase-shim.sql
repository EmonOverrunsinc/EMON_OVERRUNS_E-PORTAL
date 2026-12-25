-- A small copy of what Supabase itself gives a new project (roles, auth, storage, net, cron), so that all SQL files of
-- supabase/ can be run in an empty PostgreSQL for the tests. Only the parts the portal uses; nothing is ever sent.
do $$ declare r text; begin
  foreach r in array array['anon nologin','authenticated nologin','service_role nologin bypassrls','authenticator noinherit','supabase_admin nologin'] loop
    begin execute 'create role ' || r; exception when duplicate_object or unique_violation then null; end;
  end loop;
end $$;
create schema auth; create schema storage; create schema extensions; create schema net; create schema cron;
create extension pgcrypto with schema extensions;
grant usage on schema auth,storage,extensions,public to anon,authenticated,service_role;
create table auth.users(id uuid primary key default gen_random_uuid(), instance_id uuid, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz, confirmed_at timestamptz, last_sign_in_at timestamptz, raw_app_meta_data jsonb default '{}', raw_user_meta_data jsonb default '{}', created_at timestamptz default now(), updated_at timestamptz default now(), banned_until timestamptz, phone text, confirmation_token text, recovery_token text, email_change_token_new text, email_change text, deleted_at timestamptz, is_sso_user boolean default false);
create table auth.identities(id uuid default gen_random_uuid(), user_id uuid references auth.users on delete cascade, provider text, provider_id text, identity_data jsonb, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz, email text);
create table auth.sessions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users on delete cascade, created_at timestamptz, updated_at timestamptz, not_after timestamptz, user_agent text, ip inet, aal text);
create table auth.mfa_amr_claims(id uuid primary key, session_id uuid references auth.sessions on delete cascade, created_at timestamptz, updated_at timestamptz, authentication_method text);
create table auth.refresh_tokens(id bigserial, instance_id uuid, token text, user_id text, session_id uuid references auth.sessions on delete cascade, revoked boolean, created_at timestamptz, updated_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub','')::uuid $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt()->>'role' $$;
create table storage.buckets(id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[], owner uuid, created_at timestamptz default now(), updated_at timestamptz default now());
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text, created_at timestamptz default now(), updated_at timestamptz default now(), last_accessed_at timestamptz, metadata jsonb, path_tokens text[]);
alter table storage.objects enable row level security; grant all on storage.objects,storage.buckets to anon,authenticated,service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1] $$;
create function storage.filename(name text) returns text language sql immutable as $$ select (string_to_array(name,'/'))[array_length(string_to_array(name,'/'),1)] $$;
create function storage.operation() returns text language sql stable as $$ select current_setting('storage.operation',true) $$;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ select 1::bigint $$;
create table net._http_response(id bigint, status_code int, content text, created timestamptz, timed_out bool, error_msg text, content_type text, headers jsonb);
create table cron.job(jobid bigserial, jobname text, schedule text, command text, active bool default true);
create function cron.schedule(a text,b text,c text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values(a,b,c) returning jobid $$;
create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname=a; select true $$;
create function cron.unschedule(a bigint) returns boolean language sql as $$ delete from cron.job where jobid=a; select true $$;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
