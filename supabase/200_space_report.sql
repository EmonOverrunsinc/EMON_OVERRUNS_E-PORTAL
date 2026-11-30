-- 3.99.487: SERVER SPACE REPORT (reads only, deletes nothing)
-- private.space_report() tells what takes space on the server:
--  * the database size and the 15 biggest tables
--  * the files of each storage folder (how many, how big)
--  * FILES NOT USED: files in storage that no record points to any more (left behind when a record or a picture was
--    removed or replaced) — how many and how big, per folder, with up to 10 examples
--  * the log-type tables that keep growing (notifications, locations, sign-in tries, …): rows in all and rows older
--    than 90 days
-- Safe to run again. Nothing is changed or deleted.

create or replace function private.space_report() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r jsonb; t record; logs jsonb := '{}'::jsonb; n bigint; old bigint; allrefs text;
begin
  -- every text that may hold a file path: columns named like path / photo / file / scan / image / url / signature (text,
  -- text[] or jsonb) in the public and private tables
  create temp table if not exists _refs (txt text) on commit drop;
  truncate _refs;
  for t in
    select c.table_schema s, c.table_name tb, c.column_name col, c.data_type dt
      from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
     where c.table_schema in ('public', 'private')
       and (c.column_name ~* '(path|photo|file|scan|image|url|signature|logo|avatar|proof|pdf|attach)' or c.data_type = 'jsonb')
       and c.data_type in ('text', 'character varying', 'ARRAY', 'jsonb')
  loop
    begin
      execute format('insert into _refs select %s from %I.%I where %I is not null', case when t.dt = 'text' or t.dt = 'character varying' then quote_ident(t.col) else quote_ident(t.col) || '::text' end, t.s, t.tb, t.col);
    exception when others then null;
    end;
  end loop;
  select coalesce(string_agg(txt, E'\n'), '') into allrefs from _refs; -- every path text as one block (no index: some texts are long)

  -- the log-type tables
  for t in select * from (values ('public', 'notifications', 'created_at'), ('public', 'employee_locations', 'created_at'), ('public', 'employee_locations', 'at'),
      ('private', 'rate_hits', 'at'), ('private', 'rate_hits', 'created_at'), ('public', 'customer_signin_tries', 'created_at'), ('public', 'customer_signin_tries', 'at'),
      ('public', 'verification_log', 'created_at'), ('public', 'verification_log', 'at'), ('public', 'record_changes', 'created_at'), ('public', 'record_changes', 'at'),
      ('public', 'messages', 'created_at'), ('public', 'esign_log', 'at'), ('public', 'ai_gate_log', 'created_at'), ('public', 'push_subscriptions', 'created_at'),
      ('public', 'legal_rejections', 'rejected_at'), ('private', 'document_prints', 'created_at'), ('public', 'document_prints', 'created_at')) v(s, tb, col)
  loop
    if to_regclass(t.s || '.' || t.tb) is null or logs ? t.tb then continue; end if;
    if not exists (select 1 from information_schema.columns where table_schema = t.s and table_name = t.tb and column_name = t.col) then continue; end if;
    execute format('select count(*), count(*) filter (where %I < now() - interval ''90 days'') from %I.%I', t.col, t.s, t.tb) into n, old;
    logs := logs || jsonb_build_object(t.tb, jsonb_build_object('rows', n, 'older_than_90_days', old, 'size', pg_size_pretty(pg_total_relation_size((t.s || '.' || t.tb)::regclass))));
  end loop;

  r := jsonb_build_object(
    'database_size', pg_size_pretty(pg_database_size(current_database())),
    'biggest_tables', (select jsonb_agg(jsonb_build_object('table', s || '.' || tb, 'size', pg_size_pretty(b), 'rows', rws) order by b desc)
                         from (select n.nspname s, c.relname tb, pg_total_relation_size(c.oid) b, c.reltuples::bigint rws
                                 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                where c.relkind = 'r' and n.nspname in ('public', 'private', 'storage', 'auth') order by 3 desc limit 15) z),
    'storage', (select jsonb_agg(jsonb_build_object('folder', bucket_id, 'files', cnt, 'size', pg_size_pretty(sz))) from (
                  select bucket_id, count(*) cnt, coalesce(sum((metadata->>'size')::bigint), 0) sz from storage.objects group by bucket_id order by 3 desc) z),
    'files_not_used', (select jsonb_agg(jsonb_build_object('folder', bucket_id, 'files', cnt, 'size', pg_size_pretty(sz), 'examples', ex)) from (
                  select o.bucket_id, count(*) cnt, coalesce(sum((o.metadata->>'size')::bigint), 0) sz, (array_agg(o.name order by o.created_at))[1:10] ex
                    from storage.objects o
                   where o.bucket_id not in ('branding')
                     and position(o.name in allrefs) = 0
                   group by o.bucket_id order by 3 desc) z),
    'logs', logs);
  return r;
end $$;
revoke execute on function private.space_report() from public, anon, authenticated;

select jsonb_pretty(private.space_report()) as result;
