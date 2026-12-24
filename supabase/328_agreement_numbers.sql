-- 3.99.789: RUNNING NUMBERS FOR THE SIGNED AGREEMENTS (Portal Terms of Use, Employee Agreement, the customers' terms)
--  * the system gives each agreement its number when it is signed: the year and five digits, 202600001, 202600002 ...
--    A new year starts at 00001 again. A number is never typed by hand, never used twice and never changed.
--  * the agreements already signed get theirs now, in the order they were signed. Their records are NOT touched: the
--    number is kept beside them, so every signature and text fingerprint stays as it is.
--  * papers already printed can still be checked by their QR code or their old LT- number.
-- Needs 073, 210 and 230. Safe to run again.
begin;

do $$ begin
  if to_regclass('public.legal_acceptances') is null or to_regprocedure('public.legal_verify(text)') is null or to_regprocedure('public.is_main_director()') is null
     or to_regprocedure('private.guard(text, int)') is null then
    raise exception 'Run 073_legal_terms.sql, 210_legal_verify.sql and 230_private_emon_hasan_only.sql first'; end if;
end $$;

create table if not exists private.legal_numbers (
  acceptance_id uuid primary key,
  year int not null,
  n int not null check (n > 0),
  no text generated always as (year::text || lpad(n::text, greatest(5, length(n::text)), '0')) stored unique,
  given_at timestamptz not null default now(),
  unique (year, n)
);
revoke all on private.legal_numbers from public, anon, authenticated;

create or replace function private.legal_number_keep() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The number of an agreement cannot be changed or deleted';
end $$;
drop trigger if exists legal_number_keep on private.legal_numbers;
create trigger legal_number_keep before update or delete on private.legal_numbers for each row execute function private.legal_number_keep();

-- the next number of the year the agreement was signed in (Manila time); two people signing together wait for each other
create or replace function private.legal_number_give(p_id uuid, p_at timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare y int := extract(year from p_at at time zone 'Asia/Manila');
begin
  perform pg_advisory_xact_lock(hashtext('legal_numbers'));
  insert into private.legal_numbers (acceptance_id, year, n)
  select p_id, y, coalesce(max(l.n), 0) + 1 from private.legal_numbers l where l.year = y
  on conflict (acceptance_id) do nothing;
end $$;
revoke execute on function private.legal_number_give(uuid, timestamptz) from public, anon, authenticated;

create or replace function private.legal_number_new() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.legal_number_give(new.id, new.accepted_at);
  return null;
end $$;
revoke execute on function private.legal_number_new() from public, anon, authenticated;
drop trigger if exists legal_number_new on public.legal_acceptances;
create trigger legal_number_new after insert on public.legal_acceptances for each row execute function private.legal_number_new();

-- the agreements already signed, oldest first
do $$ declare a record; begin
  for a in select x.id, x.accepted_at from public.legal_acceptances x
      where not exists (select 1 from private.legal_numbers l where l.acceptance_id = x.id) order by x.accepted_at, x.id loop
    perform private.legal_number_give(a.id, a.accepted_at);
  end loop;
end $$;

-- the numbers of the agreements this login may open (the same rule as the agreements themselves, SQL 073 and 230)
create or replace function public.legal_no(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(l.acceptance_id, l.no), '{}') from private.legal_numbers l
    join public.legal_acceptances a on a.id = l.acceptance_id
  where l.acceptance_id = any (p_ids[1:200])
    and (a.user_id = auth.uid() or (coalesce(public.is_admin(), false)
      and (coalesce(public.is_main_director(), false) or coalesce(a.role, '') not in ('admin', 'coadmin', 'staff'))));
$$;
revoke execute on function public.legal_no(uuid[]) from public, anon;
grant execute on function public.legal_no(uuid[]) to authenticated;

-- Verify by the QR code (or the old LT- number, which nobody can guess): as before, now with the running number
create or replace function public.legal_verify(p_ref text) returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone = 'Asia/Manila' as $$
begin
  perform private.guard('legal_verify', 30);
  return coalesce((
    select jsonb_build_object('found', true, 'ref_no', a.ref_no, 'no', l.no, 'terms_version', a.terms_version, 'accepted_at', a.accepted_at,
      'hash', left(a.terms_hash, 16),
      'name', (select string_agg(case when x.i = 1 then x.w else left(x.w, 1) || '.' end, ' ' order by x.i)
               from unnest(regexp_split_to_array(upper(trim(coalesce(a.full_name, ''))), '\s+')) with ordinality as x(w, i) where x.w <> ''))
    from public.legal_acceptances a left join private.legal_numbers l on l.acceptance_id = a.id
    where a.ref_no = upper(trim(coalesce(p_ref, ''))) and char_length(trim(coalesce(p_ref, ''))) between 8 and 40
    limit 1), jsonb_build_object('found', false));
end $$;
revoke all on function public.legal_verify(text) from public;
grant execute on function public.legal_verify(text) to anon, authenticated;

-- Verify by the running number: numbers in a row can be counted through, so only the staff see the agreement; everyone else
-- is told to scan the QR code of the paper
create or replace function public.legal_find(p_no text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v text; staff boolean := coalesce(public.is_active() and (public.is_staff() or public.is_admin()), false);
begin
  perform private.guard('legal_find', 30);
  if not staff then return jsonb_build_object('found', false, 'scan', true); end if;
  select a.ref_no into v from private.legal_numbers l join public.legal_acceptances a on a.id = l.acceptance_id where l.no = trim(left(p_no, 20));
  return case when v is null then jsonb_build_object('found', false) else public.legal_verify(v) end;
end $$;
revoke execute on function public.legal_find(text) from public;
grant execute on function public.legal_find(text) to anon, authenticated;

commit;
notify pgrst, 'reload schema';
select '328 OK - ' || count(*) || ' signed agreements have their number' || coalesce(', the last one is ' || (select l.no from private.legal_numbers l order by l.year desc, l.n desc limit 1), '') as result
from private.legal_numbers;
