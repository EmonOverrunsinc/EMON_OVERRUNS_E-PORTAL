-- (portal version 3.99.801)
-- =====================================================================
-- 335: THE TRX ID IS THE LETTER E AND 8 RANDOM NUMBERS, LIKE E97359865 (asked by EMON HASAN). Safe to run again.
-- 1. Every new TRX ID is random and no two papers get the same one: the server keeps the list and draws again.
--    Never 20 after the E (box serial nos look like that: E20260667). There are 99 million of them.
-- 2. Papers printed before still open with their old TRX ID. Printed again, a record gets a new TRX ID; both are right.
-- 3. A visitor who types 10 wrong TRX IDs waits 10 minutes, so nobody can find a record by guessing.
-- Needs 260, 315 and 317. When 332 is run after this file, run this file one more time.
-- =====================================================================
begin;
set local lock_timeout = '10s';

do $$ begin
  if to_regprocedure('private.trx_code(text,uuid,timestamptz)') is null or to_regprocedure('public.trx_find(text)') is null
    or to_regclass('private.rate_hits') is null or to_regprocedure('public.legal_ip()') is null then
    raise exception 'SQL 076, 260, 315 or 317 is not on this server. Send this message to Claude.'; end if;
end $$;

create or replace function private.trx_code(p_kind text, p_id uuid, p_revision timestamptz) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare c text; b bytea; n bigint;
begin
  loop
    select t.code into c from private.trx_codes t where t.kind = p_kind and t.record_id = p_id and t.revision = p_revision;
    exit when c is not null;
    b := extensions.gen_random_bytes(7);
    n := 0;
    for i in 0..6 loop n := n * 256 + get_byte(b, i); end loop; -- 56 random bits: every number comes up as often as the others
    c := 'E' || lpad((n % 100000000)::text, 8, '0');
    if c !~ '^.20' then insert into private.trx_codes (code, kind, record_id, revision) values (c, p_kind, p_id, p_revision) on conflict do nothing; end if;
  end loop;
  return case when char_length(c) = 10 then substr(c, 1, 5) || '-' || substr(c, 6) else c end; -- 10: a TRX ID made before
end $$;
revoke execute on function private.trx_code(text, uuid, timestamptz) from public, anon, authenticated;

-- the record of a TRX ID. Wrong ones are counted for everyone but the staff
create or replace function private.trx_lookup(p_code text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid; who text;
begin
  if not coalesce(public.is_active() and (public.is_staff() or public.is_admin()), false) then who := coalesce(auth.uid()::text, nullif(public.legal_ip(), '')); end if;
  if who is not null then
    perform pg_advisory_xact_lock(hashtextextended('trx_miss ' || who, 0)); -- many tries at once are counted one by one
    if (select count(*) from private.rate_hits h where h.what = 'trx_miss' and h.ip = who and h.at > now() - interval '10 minutes') >= 10 then
      raise exception 'Too many wrong TRX IDs. Please wait 10 minutes and try again.'; end if;
  end if;
  select t.record_id into v from private.trx_codes t where t.kind = 'doc' and t.code = private.request_plain(left(p_code, 40));
  if v is null and who is not null then insert into private.rate_hits (what, ip) values ('trx_miss', who); end if;
  return v;
end $$;
revoke execute on function private.trx_lookup(text) from public, anon, authenticated;

do $$ declare f text; g regprocedure; begin
  f := replace(pg_get_functiondef('public.trx_find(text)'::regprocedure), chr(13), '');
  if position('private.trx_lookup(' in f) = 0 then
    f := regexp_replace(f, 'select t\.record_id into v from private\.trx_codes t where [^;]*;', 'v := private.trx_lookup(p_code);');
    if position('private.trx_lookup(' in f) = 0 then raise exception 'trx_find() is not the one of SQL 317 or 332. Send this line to Claude.'; end if;
    execute f;
  end if;
  -- the papers printed from now on: a new TRX ID beside the old one
  foreach g in array array_remove(array['public.doc_trx(uuid[])'::regprocedure, to_regprocedure('public.box_trx(text)')], null) loop
    f := replace(pg_get_functiondef(g), chr(13), '');
    if position('2026-12-25 00:00:00+00' in f) = 0 then
      if position('2026-01-01 00:00:00+00' in f) = 0 then raise exception '% is not the one of SQL 317 or 332. Send this line to Claude.', g; end if;
      execute replace(f, '2026-01-01 00:00:00+00', '2026-12-25 00:00:00+00');
    end if;
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';
select '335 OK - a new TRX ID is E and 8 numbers; ' || (select count(*) from private.trx_codes t where char_length(t.code) = 10) || ' older ones still work' as result;
