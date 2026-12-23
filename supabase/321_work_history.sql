-- =====================================================================
-- 321: SECRET WORK HISTORY. Run it after 320. Safe to run again.
-- 1. For each login: how many hours the ERP System was in use, the pages opened, and every record saved, changed or
--    deleted (which record and which boxes of the form; not the text itself, so no private data is kept twice).
-- 2. It is locked and hidden: no table of it can be read by any login. Only EMON HASAN opens it, after the login password or
--    Face ID / fingerprint of the last 10 minutes, and each opening is written in the Login Record.
-- 3. Nobody can change or delete what was written.
-- 4. Messages between people are not read and not kept here.
-- The last line says "321 OK".
-- =====================================================================
do $$ begin
  if to_regclass('public.login_log') is null then raise exception 'Run SQL 320 first, then this file again.'; end if;
end $$;

create table if not exists private.work_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid not null,
  session_id uuid,
  tbl text not null,
  action text not null,    -- saved, changed, deleted
  n int not null default 1,
  record_id text,
  label text,              -- the number or name of the record
  fields text              -- what was changed (the names of the boxes only)
);
create index if not exists work_log_at on private.work_log (at desc);
create index if not exists work_log_user on private.work_log (user_id, at desc);
-- the time in use, one line for each login and day
create table if not exists private.work_time (
  session_id uuid not null, day date not null, user_id uuid not null,
  started_at timestamptz not null default now(), last_at timestamptz not null default now(), seconds int not null default 0, pages jsonb not null default '{}',
  primary key (session_id, day)
);
create index if not exists work_time_day on private.work_time (day);
-- the check (password, Face ID or fingerprint) that opens it, for one login and 10 minutes
create table if not exists private.work_keys (session_id uuid primary key, user_id uuid not null, until timestamptz not null, told boolean not null default false);
alter table private.work_log enable row level security; alter table private.work_time enable row level security; alter table private.work_keys enable row level security;
revoke all on private.work_log, private.work_time, private.work_keys from public, anon, authenticated;

drop trigger if exists work_log_keep on private.work_log;
create trigger work_log_keep before update or delete on private.work_log for each row execute function private.login_log_keep();
drop trigger if exists work_log_keep_all on private.work_log;
create trigger work_log_keep_all before truncate on private.work_log for each statement execute function private.login_log_keep();

create or replace function private.my_session() returns uuid language plpgsql stable set search_path = '' as $$
begin return nullif(auth.jwt() ->> 'session_id', '')::uuid; exception when others then return null; end $$;

-- ---------- 1. every record saved, changed or deleted (one short line; a big list saved at once is one line too) ----------
create or replace function private.work_name(r jsonb) returns text language sql immutable set search_path = '' as $$
  select left(coalesce(nullif(r ->> 'invoice_no', ''), nullif(r ->> 'receipt_no', ''), nullif(r ->> 'voucher_no', ''), nullif(r ->> 'csh_no', ''), nullif(r ->> 'cv_no', ''), nullif(r ->> 'payslip_no', ''), nullif(r ->> 'payment_no', ''),
    nullif(r ->> 'memo_no', ''), nullif(r ->> 'po_no', ''), nullif(r ->> 'bill_no', ''), nullif(r ->> 'order_no', ''), nullif(r ->> 'statement_no', ''), nullif(r ->> 'doc_no', ''), nullif(r ->> 'qc_no', ''), nullif(r ->> 'resolution_no', ''),
    nullif(r ->> 'project_no', ''), nullif(r ->> 'supplier_no', ''), nullif(r ->> 'employee_no', ''), nullif(r ->> 'account_no', ''), nullif(r ->> 'application_no', ''), nullif(r ->> 'request_no', ''), nullif(r ->> 'ins_no', ''),
    nullif(r ->> 'ref_no', ''), nullif(r ->> 'batch_no', ''), nullif(r ->> 'serial_no', ''), nullif(r ->> 'code', ''), nullif(r ->> 'full_name', ''), nullif(r ->> 'title', ''), nullif(r ->> 'name', ''), nullif(r ->> 'file_name', ''),
    nullif(r ->> 'sale_date', ''), nullif(r ->> 'day', '')), 80);
$$;
create or replace function private.work_noted() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); s uuid; total int;
begin
  if uid is null then return null; end if; -- the system itself, not a person
  s := private.my_session();
  if tg_op = 'UPDATE' then
    select count(*) into total from new_rows;
    if total = 0 then return null; end if;
    if total > 20 then
      insert into private.work_log (user_id, session_id, tbl, action, n) values (uid, s, tg_table_name, 'changed', total); return null;
    end if;
    insert into private.work_log (user_id, session_id, tbl, action, record_id, label, fields)
    select uid, s, tg_table_name, 'changed', b.j ->> 'id', private.work_name(b.j), left(d.f, 300)
      from (select to_jsonb(x) as j from new_rows x) b join (select to_jsonb(y) as j from old_rows y) a on a.j ->> 'id' = b.j ->> 'id'
      cross join lateral (select string_agg(k.key, ', ' order by k.key) as f from jsonb_each(b.j) k
        where k.value is distinct from a.j -> k.key and k.key !~ '^(updated_at|updated_by|last_seen.*|search.*|version)$') d
     where d.f is not null;
  elsif tg_op = 'INSERT' then
    select count(*) into total from new_rows;
    if total > 20 then insert into private.work_log (user_id, session_id, tbl, action, n) values (uid, s, tg_table_name, 'saved', total);
    else insert into private.work_log (user_id, session_id, tbl, action, record_id, label)
      select uid, s, tg_table_name, 'saved', b.j ->> 'id', private.work_name(b.j) from (select to_jsonb(x) as j from new_rows x) b; end if;
  else
    select count(*) into total from old_rows;
    if total > 20 then insert into private.work_log (user_id, session_id, tbl, action, n) values (uid, s, tg_table_name, 'deleted', total);
    else insert into private.work_log (user_id, session_id, tbl, action, record_id, label)
      select uid, s, tg_table_name, 'deleted', b.j ->> 'id', private.work_name(b.j) from (select to_jsonb(x) as j from old_rows x) b; end if;
  end if;
  return null;
exception when others then raise warning 'work_noted: %', sqlerrm; return null; -- the history never stops the work
end $$;

-- on every table of the business; not on messages, on the other records of the system, or on keys and secrets.
-- After a new table is made: select private.work_watch();
create or replace function private.work_watch() returns int language plpgsql set search_path = '' as $$
declare t record; made int := 0;
begin
  for t in select c.oid, c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      and c.relname !~ '^(ai_|legal_|messages$|notifications$|user_devices$|employee_locations$|login_log$|doc_counters$|issued_numbers$|person_uids$|push_|fcm_config$|customer_signin_tries$|document_codes$|security_seals$|esign_log$|record_changes$|report_keys$|sales_medals$|box_records$|box_batches$|main_director$|payment_links$)'
      and c.relname !~ '(_events|_secrets|_keys|_log)$'
      and not exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'work_noted_i') loop
    execute format('create trigger work_noted_i after insert on public.%I referencing new table as new_rows for each statement execute function private.work_noted()', t.relname);
    execute format('create trigger work_noted_u after update on public.%I referencing old table as old_rows new table as new_rows for each statement execute function private.work_noted()', t.relname);
    execute format('create trigger work_noted_d after delete on public.%I referencing old table as old_rows for each statement execute function private.work_noted()', t.relname);
    made := made + 1;
  end loop;
  return made;
end $$;
select private.work_watch();

-- ---------- 2. the time in use: the portal says "in use" every 5 minutes while a person works on it ----------
create or replace function public.use_ping(p_pages text[] default '{}') returns void
language plpgsql security definer set search_path = '' as $$
declare s uuid := private.my_session(); d date := (now() at time zone 'Asia/Manila')::date; k text; pg jsonb;
begin
  if s is null or not coalesce(public.is_active(), false) then return; end if;
  insert into private.work_time (session_id, day, user_id) values (s, d, auth.uid()) on conflict do nothing;
  -- the time is measured here, never sent by the device: a pause of more than 7 minutes is not work
  update private.work_time w set last_at = now(),
    seconds = w.seconds + case when now() - w.last_at <= interval '7 minutes' then extract(epoch from now() - w.last_at)::int else 0 end
   where w.session_id = s and w.day = d and w.user_id = auth.uid() returning w.pages into pg;
  if pg is null then return; end if;
  foreach k in array coalesce(p_pages[1:40], '{}') loop
    if k ~ '^[a-z0-9]{1,30}$' and (pg ? k or (select count(*) from jsonb_object_keys(pg)) < 80) then pg := jsonb_set(pg, array[k], to_jsonb(coalesce((pg ->> k)::int, 0) + 1)); end if;
  end loop;
  update private.work_time w set pages = pg where w.session_id = s and w.day = d and w.pages is distinct from pg;
end $$;
revoke execute on function public.use_ping(text[]) from public, anon;
grant execute on function public.use_ping(text[]) to authenticated;

-- ---------- 3. only EMON HASAN opens it, after the check ----------
create or replace function public.vault_open(p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  r := private.vault_check(auth.uid(), p_pin);
  if (r ->> 'ok')::boolean and public.is_main_director() and private.my_session() is not null then
    insert into private.work_keys values (private.my_session(), auth.uid(), now() + interval '10 minutes', false)
      on conflict (session_id) do update set until = excluded.until, user_id = excluded.user_id, told = false;
  end if;
  return r;
end $$;
create or replace function public.work_day(p_day date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k private.work_keys; a timestamptz := p_day::timestamp at time zone 'Asia/Manila'; b timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Manila';
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into k from private.work_keys x where x.session_id = private.my_session() and x.user_id = auth.uid() and x.until > now();
  if k.session_id is null then return jsonb_build_object('locked', true); end if;
  if not k.told then
    perform private.login_note(auth.uid(), 'history_opened', false, null, null);
    update private.work_keys set told = true where session_id = k.session_id;
  end if;
  return jsonb_build_object('locked', false,
    'times', (select coalesce(jsonb_agg(jsonb_build_object('user', w.user_id, 'session', w.session_id, 'from', w.started_at, 'to', w.last_at, 'seconds', w.seconds, 'pages', w.pages,
      'name', (select upper(coalesce(nullif(p.full_name, ''), p.email)) from public.profiles p where p.id = w.user_id)) order by w.started_at desc), '[]') from private.work_time w where w.day = p_day),
    'acts', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (select l.id, l.at, l.user_id as "user", l.session_id as session, l.tbl, l.action, l.n, l.label, l.fields
      from private.work_log l where l.at >= a and l.at < b order by l.id desc limit 5000) x));
end $$;
revoke execute on function public.work_day(date), public.vault_open(text) from public, anon;
grant execute on function public.work_day(date), public.vault_open(text) to authenticated;
revoke execute on function private.work_noted(), private.work_watch(), private.work_name(jsonb), private.my_session() from public, anon, authenticated;

notify pgrst, 'reload schema';
select '321 OK: the work history is on for ' || count(*) || ' kinds of records' as result from pg_trigger where tgname = 'work_noted_i';
