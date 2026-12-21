-- 250: DIGITAL SIGNATURE STAYS VERIFIED AFTER A DATABASE UPDATE. A signed record showed "DIGITAL SIGNATURE · CHANGED
-- AFTER SIGNING" although nobody changed it. The signature (193) is a fingerprint of the WHOLE record, every column.
-- So when an update adds a new column to a table (249 added the employees' middle name), every record signed before
-- it looked "changed": the new, empty column is part of the record now. And 249 put the middle name into saved
-- names (for example "Received from").
-- Now the check also accepts a record when the ONLY differences are:
--   1. columns that did not exist when it was signed (the newest columns of the table), and
--   2. a saved 2-part name that 249 wrote as the full name (FIRST MIDDLE LAST) of the same person.
-- Anything else changed after signing still shows CHANGED AFTER SIGNING. Nothing in the records is changed.
-- Needs 193 (and 203 for the papers' check). Safe to run again. Run it before or after 249.

create or replace function private.esign_same(p_table text, p_cur jsonb, p_hash text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  cols text[]; c jsonb; base jsonb; col text; r record; nv text; pass int;
begin
  if p_cur is null or p_hash is null then return false; end if;
  if encode(sha256(convert_to(p_cur::text, 'UTF8')), 'hex') = p_hash then return true; end if;
  -- the table's columns, the newest first (a column added later always comes last)
  select array_agg(a.attname::text order by a.attnum desc) into cols
    from pg_attribute a
   where a.attrelid = to_regclass('public.' || quote_ident(p_table)) and a.attnum > 0 and not a.attisdropped;
  for pass in 1..2 loop
    if pass = 1 then
      base := p_cur;
    else
      -- the saved names as they were before 249 (FIRST LAST, without the middle name)
      base := p_cur;
      begin -- (a server without the employees' middle name yet: this step is skipped)
      for r in select key, value #>> '{}' as val from jsonb_each(p_cur) where jsonb_typeof(value) = 'string' and length(value #>> '{}') between 5 and 200 loop
        nv := null;
        select left(r.val, length(btrim(x.first_name))) || substr(r.val, length(btrim(x.first_name)) + length(btrim(x.middle_name)) + 2) into nv
          from (select first_name, middle_name, last_name from public.customers where nullif(btrim(middle_name), '') is not null
                union all
                select first_name, middle_name, last_name from public.employees where nullif(btrim(middle_name), '') is not null) x
         where upper(r.val) = upper(trim(concat_ws(' ', nullif(btrim(x.first_name), ''), nullif(btrim(x.middle_name), ''), nullif(btrim(x.last_name), ''))))
         limit 1;
        if nv is not null then base := jsonb_set(base, array[r.key], to_jsonb(nv)); end if;
      end loop;
      exception when others then base := p_cur;
      end;
      if base = p_cur then exit; end if;
      if encode(sha256(convert_to(base::text, 'UTF8')), 'hex') = p_hash then return true; end if;
    end if;
    -- leave out the newest columns one by one: a match means every other column is exactly as signed
    c := base;
    foreach col in array coalesce(cols, '{}'::text[]) loop
      if not (c ? col) then continue; end if;
      c := c - col;
      if encode(sha256(convert_to(c::text, 'UTF8')), 'hex') = p_hash then return true; end if;
    end loop;
  end loop;
  return false;
exception when others then
  return false;
end $$;
revoke execute on function private.esign_same(text, jsonb, text) from public, anon, authenticated;

-- the record page (193)
create or replace function public.esign_verify(p_table text, p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.esign_log; k private.esign_keys; cur jsonb; good boolean;
begin
  if not public.is_staff() then raise exception 'Not allowed.'; end if;
  select * into l from public.esign_log where table_name = p_table and record_id = p_id order by at desc, id desc limit 1;
  if l.id is null then return jsonb_build_object('signed', false); end if;
  select * into k from private.esign_keys where serial = l.serial;
  execute format('select to_jsonb(t) from public.%I t where t.id::text = $1', p_table) into cur using p_id;
  good := k.id is not null and l.signature = encode(extensions.hmac(l.table_name || '|' || l.record_id || '|' || l.action || '|' || l.row_hash, k.secret, 'sha256'), 'hex');
  return jsonb_build_object('signed', true, 'state', case when not good then 'INVALID' when private.esign_same(p_table, coalesce(cur, '{}'::jsonb), l.row_hash) then 'VALID' else 'CHANGED' end,
    'by', l.signer_name, 'serial', l.serial, 'at', l.at, 'action', l.action,
    'count', (select count(*) from public.esign_log where table_name = p_table and record_id = p_id));
end $$;
grant execute on function public.esign_verify(text, text) to authenticated;

-- the papers' line (203)
do $$ begin
  if to_regprocedure('public.esign_check(text)') is not null then
    execute $f$
create or replace function public.esign_check(p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $b$
declare l public.esign_log; k private.esign_keys; cur jsonb; good boolean;
begin
  if not public.is_staff() then return jsonb_build_object('signed', false); end if;
  if coalesce(p_id, '') = '' then return jsonb_build_object('signed', false); end if;
  select * into l from public.esign_log where record_id = p_id order by at desc, id desc limit 1;
  if l.id is null then return jsonb_build_object('signed', false); end if;
  select * into k from private.esign_keys where serial = l.serial;
  begin
    execute format('select to_jsonb(t) from public.%I t where t.id::text = $1', l.table_name) into cur using p_id;
  exception when others then cur := null;
  end;
  good := k.id is not null and l.signature = encode(extensions.hmac(l.table_name || '|' || l.record_id || '|' || l.action || '|' || l.row_hash, k.secret, 'sha256'), 'hex');
  return jsonb_build_object('signed', true, 'state', case when not good then 'INVALID' when private.esign_same(l.table_name, coalesce(cur, '{}'::jsonb), l.row_hash) then 'VALID' else 'CHANGED' end,
    'by', l.signer_name, 'serial', l.serial, 'at', l.at);
end $b$;
$f$;
    execute 'revoke execute on function public.esign_check(text) from public, anon';
    execute 'grant execute on function public.esign_check(text) to authenticated';
  end if;
end $$;

notify pgrst, 'reload schema';

select 'UPDATE 250 READY - signed records stay VERIFIED after a database update' as result;
