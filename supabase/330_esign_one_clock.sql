-- 330: DIGITAL SIGNATURE, ONE CLOCK FOR SIGNING AND CHECKING. An invoice made by COMPLETE DELIVERY (or changed by editing its
-- order) showed "DIGITAL SIGNATURE · CHANGED AFTER SIGNING" from the first minute although nobody changed it.
-- The signature (193) is a fingerprint of the whole record as text. The functions that make an invoice work in Manila time, the
-- check works in world time (UTC), so the time the record was made was written "2026-12-07T10:00:00+08:00" in the one and
-- "2026-12-07T02:00:00+00:00" in the other: the same moment, but another text and so another fingerprint.
-- Now: 1. every new signature is made in one clock (UTC).
--      2. the check reads the record in both clocks, so the records signed before show VERIFIED again.
-- Any other difference still shows CHANGED AFTER SIGNING. No record and no signature is changed.
-- Needs 250. Safe to run again.
do $$ begin
  if to_regprocedure('private.esign_same(text,jsonb,text)') is null then raise exception 'Run SQL 250 first, then this file again.'; end if;
end $$;

-- the record as it is now, its times written in the clock p_zone (the function's own setting is put back when it ends)
create or replace function private.esign_row(p_table text, p_id text, p_zone text) returns jsonb
language plpgsql security definer set search_path = '' set timezone to 'UTC' as $$
declare cur jsonb;
begin
  perform set_config('TimeZone', p_zone, true);
  execute format('select to_jsonb(t) from public.%I t where t.id::text = $1', p_table) into cur using p_id;
  return cur;
exception when others then
  return null;
end $$;
revoke execute on function private.esign_row(text, text, text) from public, anon, authenticated;

-- is the record exactly as signed? (in either clock)
create or replace function private.esign_fits(p_table text, p_id text, p_hash text) returns boolean
language sql security definer set search_path = '' as $$
  select private.esign_same(p_table, private.esign_row(p_table, p_id, 'UTC'), p_hash)
      or private.esign_same(p_table, private.esign_row(p_table, p_id, 'Asia/Manila'), p_hash);
$$;
revoke execute on function private.esign_fits(text, text, text) from public, anon, authenticated;

-- sign every added / edited record (193), always in UTC
create or replace function private.esign_stamp() returns trigger
language plpgsql security definer set search_path = '' set timezone to 'UTC' as $$
declare k private.esign_keys; h text; nm text; rid text;
begin
  begin
    if auth.uid() is null then return new; end if;
    k := private.esign_key_of_me();
    if k.id is null then return new; end if;
    rid := coalesce(to_jsonb(new)->>'id', '');
    h := encode(sha256(convert_to(to_jsonb(new)::text, 'UTF8')), 'hex');
    select full_name into nm from public.profiles where id = auth.uid();
    insert into public.esign_log (table_name, record_id, action, employee_id, signer_name, serial, row_hash, signature)
    values (tg_table_name, rid, lower(tg_op), k.employee_id, left(coalesce(nm, ''), 120), k.serial, h,
            encode(extensions.hmac(tg_table_name || '|' || rid || '|' || lower(tg_op) || '|' || h, k.secret, 'sha256'), 'hex'));
  exception when others then null; -- signing never stops the save
  end;
  return new;
end $$;
revoke execute on function private.esign_stamp() from public;

-- the record page (193)
create or replace function public.esign_verify(p_table text, p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.esign_log; k private.esign_keys; good boolean;
begin
  if not public.is_staff() then raise exception 'Not allowed.'; end if;
  select * into l from public.esign_log where table_name = p_table and record_id = p_id order by at desc, id desc limit 1;
  if l.id is null then return jsonb_build_object('signed', false); end if;
  select * into k from private.esign_keys where serial = l.serial;
  good := k.id is not null and l.signature = encode(extensions.hmac(l.table_name || '|' || l.record_id || '|' || l.action || '|' || l.row_hash, k.secret, 'sha256'), 'hex');
  return jsonb_build_object('signed', true, 'state', case when not good then 'INVALID' when private.esign_fits(p_table, p_id, l.row_hash) then 'VALID' else 'CHANGED' end,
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
declare l public.esign_log; k private.esign_keys; good boolean;
begin
  if not public.is_staff() then return jsonb_build_object('signed', false); end if;
  if coalesce(p_id, '') = '' then return jsonb_build_object('signed', false); end if;
  select * into l from public.esign_log where record_id = p_id order by at desc, id desc limit 1;
  if l.id is null then return jsonb_build_object('signed', false); end if;
  select * into k from private.esign_keys where serial = l.serial;
  good := k.id is not null and l.signature = encode(extensions.hmac(l.table_name || '|' || l.record_id || '|' || l.action || '|' || l.row_hash, k.secret, 'sha256'), 'hex');
  return jsonb_build_object('signed', true, 'state', case when not good then 'INVALID' when private.esign_fits(l.table_name, p_id, l.row_hash) then 'VALID' else 'CHANGED' end,
    'by', l.signer_name, 'serial', l.serial, 'at', l.at);
end $b$;
$f$;
    execute 'revoke execute on function public.esign_check(text) from public, anon';
    execute 'grant execute on function public.esign_check(text) to authenticated';
  end if;
end $$;

notify pgrst, 'reload schema';

select '330 OK - signed records are checked in one clock' as result;
