-- 3.99.505: SIGN IN WITH EOID · ID CARD WITHOUT A LOGIN FIRST
--  * Sign In takes the EOID (EO-20260601, or the card number EOID-2026-0007) and the password; no username any more.
--  * The ID card no longer needs a portal login first: the Director adds the employee's signature on the ID Card tab
--    (approved at once), the card is generated and goes through all its steps; then the employee scans the card, makes a
--    password, and the login is made right there (as before, SQL 039). The signature goes into the new login.
-- Needs 170 and 189. Safe to run again.

-- 1. the employee's own signature, before any login (set by the Director, approved at once)
alter table public.employees add column if not exists signature_path text;

create or replace function public.set_employee_signature(p_employee uuid, p_path text) returns void
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare e public.employees; me text := (select full_name from public.profiles where id = auth.uid());
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into e from public.employees where id = p_employee for update;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if p_path is not null then
    if p_path not like 'signature/' || e.id::text || '/%' then raise exception 'Upload the signature to the employee''s own folder.'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'records' and o.name = p_path) then raise exception 'The signature file was not found. Upload it again.'; end if;
  end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.employees set signature_path = p_path where id = e.id;
  perform set_config('eo.allow_change', '', true);
  -- an employee who already has a login: the login's signature too
  if e.profile_id is not null and p_path is not null then
    update public.profiles set signature_path = p_path, signature_at = now(), signature_status = 'approved', signature_approved_by = auth.uid(),
      signature_approved_by_name = me, signature_approved_at = now(), signature_note = null
     where id = e.profile_id;
  end if;
end $$;
revoke execute on function public.set_employee_signature(uuid, text) from public, anon;
grant execute on function public.set_employee_signature(uuid, text) to authenticated;

-- 2. Generate New ID: the signature of the login OR the one the Director added
do $$
declare def text;
begin
  def := pg_get_functiondef('public.issue_employee_card(uuid,integer)'::regprocedure);
  if position('e.signature_path' in def) = 0 then
    if position($x$if sig is distinct from 'approved' then$x$ in def) = 0 then raise exception 'issue_employee_card is not the expected one (run 189 first).'; end if;
    execute replace(def, $x$if sig is distinct from 'approved' then$x$,
      $x$if sig is distinct from 'approved' and nullif(trim(coalesce(e.signature_path, '')), '') is null then$x$);
  end if;
end $$;

-- 3. the first ID card scan makes the login: it gets the signature the Director added
do $$
declare def text;
begin
  def := pg_get_functiondef('public.card_set_password(text,text)'::regprocedure);
  if position('e.signature_path' in def) = 0 then
    if position($x$return jsonb_build_object('email', em);$x$ in def) = 0 then raise exception 'card_set_password is not the expected one (run 039 first).'; end if;
    execute replace(def, $x$return jsonb_build_object('email', em);$x$,
      $x$if nullif(trim(coalesce(e.signature_path, '')), '') is not null then
    update public.profiles set signature_path = e.signature_path, signature_at = now(), signature_status = 'approved', signature_approved_at = now()
     where id = uid and signature_path is null;
  end if;
  return jsonb_build_object('email', em);$x$);
  end if;
end $$;

-- 4. Sign In with the EOID: EO-20260601 (the employee no) or EOID-2026-0007 (the ID card no) → the login's email
create or replace function public.login_email(p_login text) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v text := upper(trim(coalesce(p_login, '')));
begin
  perform private.guard('login_email', 15);
  if position('@' in v) > 0 then return lower(v); end if;
  return (select lower(p.email) from public.employees e join public.profiles p on p.id = e.profile_id
           where upper(e.employee_no) = v
              or e.id = (select c.employee_id from public.employee_cards c where upper(c.card_no) = v and c.status = 'active' limit 1)
           limit 1);
end $$;
revoke execute on function public.login_email(text) from public;
grant execute on function public.login_email(text) to anon, authenticated;

notify pgrst, 'reload schema';

select '207 OK - Sign In with EOID; the ID card does not need a login first' as result;
