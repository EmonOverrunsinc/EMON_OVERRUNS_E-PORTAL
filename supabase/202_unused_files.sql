-- 3.99.488: CLEAN UNUSED FILES (Settings · Director)
-- public.unused_files(): the files that were REPLACED by a newer upload and that no record uses any more:
--   * old signature pictures (records/signature/…)
--   * old employee photos (records/employee/…/Photo_…)
--   * old profile pictures (avatars)
-- Only files older than 1 day (a picture being saved right now is never listed). The ID card originals, chat files,
-- documents, forms and the logo are never listed. The portal deletes the listed files after the Director confirms.
-- Needs 200. Safe to run again.

create or replace function public.unused_files() returns table (bucket text, name text, size bigint)
language plpgsql security definer set search_path = '' as $$
declare t record; allrefs text;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  create temp table if not exists _urefs (txt text) on commit drop;
  truncate _urefs;
  for t in
    select c.table_schema s, c.table_name tb, c.column_name col, c.data_type dt
      from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name and x.table_type = 'BASE TABLE'
     where c.table_schema in ('public', 'private')
       and (c.column_name ~* '(path|photo|file|scan|image|url|signature|logo|avatar|proof|pdf|attach)' or c.data_type = 'jsonb')
       and c.data_type in ('text', 'character varying', 'ARRAY', 'jsonb')
  loop
    begin
      execute format('insert into _urefs select %s::text from %I.%I where %I is not null', quote_ident(t.col), t.s, t.tb, t.col);
    exception when others then null;
    end;
  end loop;
  select coalesce(string_agg(txt, E'\n'), '') into allrefs from _urefs;
  return query
    select o.bucket_id::text, o.name::text, coalesce((o.metadata->>'size')::bigint, 0)
      from storage.objects o
     where o.created_at < now() - interval '1 day'
       and ((o.bucket_id = 'records' and (o.name like 'signature/%' or o.name ~ '^employee/[^/]+/Photo_')) or o.bucket_id = 'avatars')
       and position(o.name in allrefs) = 0
     order by o.created_at;
end $$;
revoke execute on function public.unused_files() from public, anon;
grant execute on function public.unused_files() to authenticated;

notify pgrst, 'reload schema';

select '202 OK - Settings › Clean Unused Files' as result;
