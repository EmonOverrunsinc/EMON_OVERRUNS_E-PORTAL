-- 3.99.454: PUBLIC IDENTIFICATION WITH LETTERS ONLY (no numbers), easy to read, the name stays hidden:
--   EMON HASAN → EM.N H...N · MARIA CRISTINA DELA CRUZ SANTOS → MA..A S....S · MD RIPON ISLAM → RI..N I...M
-- (first name: first 2 letters, a dot for each hidden letter, last letter; "MD" / "MOHAMMAD" is skipped; last name: its last
-- word, first letter, dots, last letter). Two customers never share one: the next one shows one more letter
-- (MAR.A S....S, then MAR.A SA...S …). Every customer gets the new one now; each change is written in the customer's
-- history. It stays locked like before. Needs 129 and 132. Safe to run again.

-- one word with k letters shown at the start: SANTOS, 1 → S....S
create or replace function public.ident_mask(p_word text, p_keep int) returns text
language sql immutable set search_path = '' as $$
  select case when p_word is null or p_word = '' then ''
              when length(p_word) <= p_keep + 1 then p_word
              else left(p_word, p_keep) || repeat('.', length(p_word) - p_keep - 1) || right(p_word, 1) end;
$$;
revoke execute on function public.ident_mask(text, int) from public, anon, authenticated;

-- the letters of a name at a reveal level (0 = 2 + 1 letters, then more)
create or replace function public.ident_letters(p_first text, p_last text, p_level int) returns text
language plpgsql immutable set search_path = '' as $$
declare w text[]; f text; l text; kf int; kl int;
begin
  w := regexp_split_to_array(trim(upper(regexp_replace(coalesce(p_first, ''), '[^A-Za-z ]', ' ', 'g'))), '\s+');
  f := coalesce(w[1], '');
  if coalesce(array_length(w, 1), 0) > 1 and f in ('MD', 'MOHAMMAD', 'MOHAMMED', 'MUHAMMAD', 'MOHAMMOD', 'MOHAMED', 'MOHAMMEED', 'MST', 'MOST') then f := w[2]; end if;
  l := coalesce((regexp_match(trim(upper(regexp_replace(coalesce(p_last, ''), '[^A-Za-z ]', ' ', 'g'))), '(\S+)$'))[1], '');
  kf := 2 + (p_level + 1) / 2; kl := 1 + p_level / 2; -- level 0: 2/1 · 1: 3/1 · 2: 3/2 · 3: 4/2 …
  return coalesce(nullif(trim(concat_ws(' ', nullif(public.ident_mask(f, kf), ''), nullif(public.ident_mask(l, kl), ''))), ''), 'EO');
end $$;
revoke execute on function public.ident_letters(text, text, int) from public, anon, authenticated;

-- a unique Public Identification for a customer (letters only)
create or replace function public.make_public_ident(p_first text, p_last text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v text; prev text := ''; tail text[] := array['', ' A', ' B', ' C', ' D', ' E', ' F', ' G', ' H', ' J', ' K', ' L', ' M', ' N', ' P', ' R', ' S', ' T'];
begin
  for lv in 0..20 loop
    v := public.ident_letters(p_first, p_last, lv);
    exit when v = prev; -- the whole name is shown already
    if not exists (select 1 from public.customers c where c.public_ident = v) then return v; end if;
    prev := v;
  end loop;
  foreach v in array tail loop -- the same full name: a letter at the end
    if v <> '' and not exists (select 1 from public.customers c where c.public_ident = prev || v) then return prev || v; end if;
  end loop;
  raise exception 'Could not make a Public Identification, try again.';
end $$;
revoke execute on function public.make_public_ident(text, text) from public, anon, authenticated;

-- every customer gets the letters-only Public Identification (oldest first keeps the shortest one)
do $$
declare r record; v text;
begin
  perform set_config('eo.allow_change', 'on', true);
  perform set_config('eo.ident_change', 'on', true);
  update public.customers set public_ident = 'TMP-' || id::text where public_ident !~ '^[A-Z. ]+$' or public_ident is null;
  for r in select id, first_name, last_name, public_ident from public.customers where public_ident like 'TMP-%' order by created_at loop
    v := public.make_public_ident(r.first_name, r.last_name);
    update public.customers set public_ident = v where id = r.id;
    insert into public.customer_events (customer_id, action, note, actor_name)
    values (r.id, 'PUBLIC IDENTIFICATION LETTERS ONLY', 'now ' || v, 'E-PORTAL');
  end loop;
  perform set_config('eo.ident_change', '', true);
  perform set_config('eo.allow_change', '', true);
end $$;

notify pgrst, 'reload schema';

select '187 OK - Public Identification letters only (example: ' || public.ident_letters('EMON', 'HASAN', 0) || ')' as result;
