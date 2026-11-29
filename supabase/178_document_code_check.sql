-- 3.99.416: DOCUMENT CODE WITH ITS OWN CHECK: CLN-4827-26001
--   CLN    the paper (INV ACK COV CLN RPT CSH ORD BUY PVC PSL QCT SOA PRJ)
--   4827   the paper's own secret check: 4 random numbers, different for every paper (a copied number with the wrong check
--          is not found by Verify)
--   26001  the year (26) and the number of that year (001, 002 … 999, 1000 …)
-- The codes made before (CLN-2026-0001) change to the new form now; the old form is kept so it still finds the paper.
-- Search finds a paper by its code written in any way: CLN-4827-26001, cln482726001, or the number alone 26001.
-- Needs 174 (and 175, 176, 177 if run). Safe to run again.

alter table public.document_codes add column if not exists prev_code text;

-- purchase orders are BUY (were PUR)
alter table public.document_codes drop constraint if exists document_codes_kind_check;
update public.document_codes set kind = 'BUY', code = 'BUY' || substr(code, 4), prev_code = case when prev_code like 'PUR%' then 'BUY' || substr(prev_code, 4) else prev_code end where kind = 'PUR';
alter table public.document_codes add constraint document_codes_kind_check
  check (kind in ('INV', 'ACK', 'COV', 'CLN', 'RPT', 'CSH', 'ORD', 'BUY', 'PVC', 'PSL', 'QCT', 'SOA', 'PRJ'));
do $$ begin
  if to_regprocedure('private.doc_code_kinds()') is not null then
    execute replace(pg_get_functiondef('private.doc_code_kinds()'::regprocedure), $x$'PUR'$x$, $x$'BUY'$x$);
  end if;
end $$;
create index if not exists document_codes_prev on public.document_codes (prev_code);

-- a code: the paper, its own 4-number check, the year (2 numbers) and its number of the year
create or replace function private.doc_check() returns text language sql volatile as $$ select lpad((floor(random() * 10000))::int::text, 4, '0') $$;
create or replace function private.doc_code(p_kind text, p_id uuid, p_old text, p_date date) returns text
language plpgsql security definer set search_path = '' as $$
declare c text; d date := coalesce(p_date, (now() at time zone 'Asia/Manila')::date);
begin
  select code into c from public.document_codes where kind = p_kind and record_id = p_id;
  if c is not null then return c; end if;
  c := p_kind || '-' || private.doc_check() || '-' || to_char(d, 'YY') || lpad(public.next_counter('DC-' || p_kind || '-' || to_char(d, 'YYYY'))::text, 3, '0');
  insert into public.document_codes (kind, record_id, old_no, code, doc_date) values (p_kind, p_id, nullif(trim(coalesce(p_old, '')), ''), c, d)
  on conflict (kind, record_id) do nothing;
  return c;
end $$;
revoke execute on function private.doc_code(text, uuid, text, date) from public;

-- the codes made before: CLN-2026-0001 → CLN-4827-26001 (the old form kept in prev_code)
do $$
declare r record; nc text;
begin
  for r in select * from public.document_codes where prev_code is null and code ~ '^[A-Z]{3}-20\d{2}-\d{4,}$' loop
    nc := r.kind || '-' || private.doc_check() || '-' || substr(split_part(r.code, '-', 2), 3, 2) || lpad((split_part(r.code, '-', 3))::int::text, 3, '0');
    update public.document_codes set prev_code = r.code, code = nc where kind = r.kind and record_id = r.record_id;
  end loop;
  -- the cash vouchers carry their code as their number too
  if to_regclass('public.cash_vouchers') is not null then
    update public.cash_vouchers v set csh_no = d.code from public.document_codes d where d.kind = 'CSH' and d.record_id = v.id and v.csh_no is distinct from d.code;
  end if;
end $$;

-- the office vouchers: the cash voucher number is its document code
do $$
begin
  if to_regprocedure('public.create_office_pair(jsonb)') is null then return; end if;
  execute replace(replace(pg_get_functiondef('public.create_office_pair(jsonb)'::regprocedure),
    $x$  csno := 'CSH-' || y || '-' || lpad(public.next_counter('DC-CSH-' || y)::text, 4, '0');
  insert into public.cash_vouchers (csh_no,$x$,
    $x$  cs := gen_random_uuid(); csno := private.doc_code('CSH', cs, null, d);
  insert into public.cash_vouchers (id, csh_no,$x$),
    $x$  values (csno, d, who_out,$x$, $x$  values (cs, csno, d, who_out,$x$);
end $$;

-- a code written in any way (dashes or not, small letters) → the one paper
create or replace function private.doc_norm(p text) returns text language sql immutable as $$ select regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g') $$;

-- Verify a Record: a code (new or old form, any way written) gives the record's number to check
create or replace function public.doc_code_old(p_code text) returns text
language sql stable security definer set search_path = '' as $$
  select d.old_no from public.document_codes d
   where private.doc_norm(d.code) = private.doc_norm(p_code) or private.doc_norm(d.prev_code) = private.doc_norm(p_code) limit 1;
$$;
revoke execute on function public.doc_code_old(text) from public;
grant execute on function public.doc_code_old(text) to anon, authenticated;

-- SEARCH: a code in any form, or the number alone (26001 · 2026-0001 · 1)
create or replace function public.doc_code_search(p_q text)
returns table (kind text, code text, old_no text, record_id uuid, doc_date date)
language plpgsql stable security definer set search_path = '' as $$
declare n text := private.doc_norm(p_q); d text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g'); pat text;
begin
  if not (public.is_admin() or public.is_staff()) then return; end if;
  if n ~ '^[A-Z]{3}\d{8,}$' then          -- a full code: CLN482726001 (new) or CLN20260001 (old)
    return query select c.kind, c.code, c.old_no, c.record_id, c.doc_date from public.document_codes c
      where private.doc_norm(c.code) = n or private.doc_norm(c.prev_code) = n limit 5;
    return;
  end if;
  if n ~ '[A-Z]' then return; end if;     -- words: not a document number
  if trim(p_q) ~ '^\d{4}-\d{1,6}$' then  -- 2026-0001 → 26001
    pat := '%-' || substr(split_part(trim(p_q), '-', 1), 3, 2) || lpad((split_part(trim(p_q), '-', 2))::int::text, 3, '0');
  elsif length(d) >= 5 then pat := '%-' || d;            -- 26001
  elsif length(d) between 1 and 4 then pat := '%-__' || lpad(d, 3, '0');  -- 1 / 001 (any year)
  else return; end if;
  return query select c.kind, c.code, c.old_no, c.record_id, c.doc_date from public.document_codes c
    where c.code like pat order by c.doc_date desc, c.code limit 40;
end $$;
revoke execute on function public.doc_code_search(text) from public, anon;
grant execute on function public.doc_code_search(text) to authenticated;

notify pgrst, 'reload schema';

select '178 OK - document codes like ' || coalesce((select code from public.document_codes order by doc_date desc limit 1), 'CLN-4827-26001') as result;
