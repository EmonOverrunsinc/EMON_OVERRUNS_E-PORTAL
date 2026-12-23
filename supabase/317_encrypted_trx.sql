-- (portal version 3.99.758)
-- =====================================================================
-- 317: THE ENCRYPTED TRX ID ON EVERY PAPER. Safe to run again. Needs 157, 227 (137, 139) and 315.
-- 1. A paper shows a short random TRX ID (like 7KM4Q-X9TRB) in place of the long server ID. Nothing can be worked out
--    from it: only the server knows which record it belongs to. A record keeps the same TRX ID on every print.
-- 2. The Verify page and the search find the record by it. Papers printed before, with the long ID, still work.
-- 3. The secret TRX ID of a request (ID card, device: SQL 315) is another kind: it is never shown or found here.
-- Run it before the version with the encrypted TRX ID is merged. The last line says "317 OK".
-- =====================================================================
do $$ begin
  if to_regprocedure('private.trx_code(text,uuid,timestamptz)') is null or to_regprocedure('private.request_plain(text)') is null
    or to_regprocedure('public.verify_trx(uuid)') is null or to_regclass('private.document_prints') is null or to_regprocedure('private.guard(text,int)') is null then
    raise exception 'SQL 139, 157, 260 or 315 is not on this server. Send this message to Claude.'; end if;
end $$;

-- the TRX IDs of these records: {"<record id>": "7KM4Q-X9TRB", ...}. Without records: a new TRX ID for a paper that has no
-- record of its own (a list, a statement): {"new": "..."}; the print is recorded as before (SQL 157)
create or replace function public.doc_trx(p_ids uuid[] default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid; r jsonb := '{}'; fixed constant timestamptz := '2026-01-01 00:00:00+00';
begin
  if not coalesce(public.is_active(), false) then raise exception 'Active account required'; end if;
  if p_ids is null then
    insert into private.document_prints (issued_by) values (auth.uid()) returning id into v;
    return jsonb_build_object('new', private.trx_code('doc', v, fixed));
  end if;
  if cardinality(p_ids) > 200 then raise exception 'Too many records at once.'; end if;
  for v in select distinct x from unnest(p_ids) x where x is not null loop
    r := r || jsonb_build_object(v::text, private.trx_code('doc', v, fixed));
  end loop;
  return r;
end $$;

-- what a TRX ID belongs to: the record's number (checked after that like any number), or the time a list was printed.
-- Its server ID is given only to the staff (the search opens the record with it).
create or replace function public.trx_find(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid; staff boolean := coalesce(public.is_active() and (public.is_staff() or public.is_admin()), false);
begin
  perform private.guard('trx_find', 30);
  select t.record_id into v from private.trx_codes t where t.kind = 'doc' and t.code = private.request_plain(left(p_code, 40));
  if v is null then return jsonb_build_object('found', false); end if;
  return jsonb_build_object('found', true, 'no', public.verify_trx(v), 'issued', (select d.issued_at from private.document_prints d where d.id = v),
    'id', case when staff then v end);
end $$;

revoke execute on function public.doc_trx(uuid[]), public.trx_find(text) from public, anon;
grant execute on function public.doc_trx(uuid[]) to authenticated;
grant execute on function public.trx_find(text) to anon, authenticated;

-- the test email button is gone (3.99.750)
drop function if exists public.sales_check_test_mail();

notify pgrst, 'reload schema';

select '317 OK - encrypted TRX ID on every paper' as result;
