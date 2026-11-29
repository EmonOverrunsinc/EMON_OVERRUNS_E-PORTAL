-- 3.99.415: SEARCH BY THE NUMBER ALONE. Typing 2026-0001, 20260001 or 0001 in the top search lists every paper whose code
-- has that number (INV-2026-0001, CLN-2026-0001, ORD-2026-0001 …); a full code (INV-2026-0001) finds that one paper.
-- Staff only. Needs 174 and 176. Safe to run again.

create or replace function public.doc_code_search(p_q text)
returns table (kind text, code text, old_no text, record_id uuid, doc_date date)
language plpgsql stable security definer set search_path = '' as $$
declare q text := upper(trim(coalesce(p_q, ''))); d text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g'); pat text;
begin
  if not (public.is_admin() or public.is_staff()) then return; end if;
  if q ~ '^[A-Z]{3}-\d{4}-\d{4,}$' then pat := q;                                   -- a full code
  elsif q ~ '^\d{4}-\d{1,6}$' then pat := '%-' || split_part(q, '-', 1) || '-' || lpad(split_part(q, '-', 2), 4, '0'); -- 2026-0001 / 2026-1
  elsif d ~ '^\d{8,10}$' and q !~ '[A-Z]' then pat := '%-' || left(d, 4) || '-' || substr(d, 5);  -- 20260001
  elsif d ~ '^\d{1,6}$' and q !~ '[A-Z]' then pat := '%-' || lpad(d, 4, '0');        -- 0001 / 1 (any year)
  else return; end if;
  return query
    select c.kind, c.code, c.old_no, c.record_id, c.doc_date from public.document_codes c
     where c.code like pat order by c.doc_date desc, c.code limit 40;
end $$;
revoke execute on function public.doc_code_search(text) from public, anon;
grant execute on function public.doc_code_search(text) to authenticated;

notify pgrst, 'reload schema';

select '177 OK - search by the document number alone' as result;
