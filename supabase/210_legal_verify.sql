-- 3.99.523: VERIFY A SIGNED AGREEMENT (the QR on a person's printed agreement)
-- Anyone who scans the QR (or types the LT- acceptance no on the Verify page) sees that the acceptance is on the
-- server: the agreement, its version, the date and time, the start of the text fingerprint and the name shortened
-- (first name, then initials). Nothing else. The record itself stays private (only the person and the Director).
-- Needs 073. Safe to run again.

create or replace function public.legal_verify(p_ref text) returns jsonb
language sql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
  select coalesce((
    select jsonb_build_object('found', true, 'ref_no', a.ref_no, 'terms_version', a.terms_version, 'accepted_at', a.accepted_at,
      'hash', left(a.terms_hash, 16),
      'name', (select string_agg(case when x.i = 1 then x.w else left(x.w, 1) || '.' end, ' ' order by x.i)
               from unnest(regexp_split_to_array(upper(trim(coalesce(a.full_name, ''))), '\s+')) with ordinality as x(w, i) where x.w <> ''))
    from public.legal_acceptances a
    where a.ref_no = upper(trim(coalesce(p_ref, ''))) and char_length(trim(coalesce(p_ref, ''))) between 8 and 40
    limit 1), jsonb_build_object('found', false));
$$;
revoke all on function public.legal_verify(text) from public;
grant execute on function public.legal_verify(text) to anon, authenticated;
