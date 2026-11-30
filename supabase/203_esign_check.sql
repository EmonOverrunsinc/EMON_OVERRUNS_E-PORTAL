-- 3.99.491: E-SIGNATURE CHECK BY TRX ID (for the small "DIGITALLY SIGNED · VERIFIED" mark on the papers)
-- public.esign_check(trx): the last E-Signature of the record with that TRX ID (whatever its table): VALID (signed and not
-- changed since), CHANGED (changed after it was signed) or INVALID; who signed, the E-Signature number and when.
-- Staff only (like esign_verify). Needs 193. Safe to run again.

create or replace function public.esign_check(p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.esign_log; k private.esign_keys; cur jsonb; h text; good boolean;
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
  h := encode(sha256(convert_to(coalesce(cur, '{}'::jsonb)::text, 'UTF8')), 'hex');
  good := k.id is not null and l.signature = encode(extensions.hmac(l.table_name || '|' || l.record_id || '|' || l.action || '|' || l.row_hash, k.secret, 'sha256'), 'hex');
  return jsonb_build_object('signed', true, 'state', case when not good then 'INVALID' when h = l.row_hash then 'VALID' else 'CHANGED' end,
    'by', l.signer_name, 'serial', l.serial, 'at', l.at);
end $$;
revoke execute on function public.esign_check(text) from public, anon;
grant execute on function public.esign_check(text) to authenticated;

notify pgrst, 'reload schema';

select '203 OK - the papers show DIGITALLY SIGNED · VERIFIED' as result;
