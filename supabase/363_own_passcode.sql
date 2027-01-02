-- 363: EVERYONE VERIFIES WITH THE OWN PASSCODE, first at Hold Account > New Notice (3.99.902)
--  * the own 6-digit passcode of My Profile (SQL 338); without one: the login password or the fingerprint, as before
--  * a wrong passcode is counted together with the ones typed after the ID card: 10 wrong in a row remove it
--  * a payment notice is made only through this check, so every notice is a follow-up that somebody confirmed
-- No saved record is changed. Safe to run again.
begin;

do $$ begin
  if to_regprocedure('public.passcode_state()') is null or to_regprocedure('private.otp_may(text)') is null then raise exception 'Run SQL 333 and 338 first.'; end if;
  if to_regprocedure('public.notice_issue(uuid,text,numeric,numeric,jsonb)') is null or to_regprocedure('private.collection_ok()') is null then raise exception 'Run SQL 247 and 350 first.'; end if;
end $$;

-- p_code: the passcode; null = the login password in p_pin (empty: the fingerprint touched just now)
create or replace function private.verify_me(p_code text, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare k private.login_passcodes;
begin
  if p_code is null then return private.otp_may(p_pin); end if;
  if not public.is_active() or not public.known_device() then raise exception 'Open this device first.'; end if;
  select * into k from private.login_passcodes where user_id = auth.uid() for update;
  if not found then return jsonb_build_object('ok', false, 'password', true, 'why', 'You have no passcode. Use your password.'); end if;
  if p_code ~ '^[0-9]{6}$' and extensions.crypt(p_code, k.hash) = k.hash then
    update private.login_passcodes set tries = 0 where user_id = auth.uid() and tries > 0;
    return jsonb_build_object('ok', true, 'how', 'passcode');
  end if;
  if k.tries >= 9 then
    delete from private.login_passcodes where user_id = auth.uid();
    perform private.login_note(auth.uid(), 'passcode_off', true, '10 WRONG PASSCODES', (private.my_device()).name);
    perform public.notify_user(auth.uid(), 'PASSCODE REMOVED', '10 wrong passcodes were typed in your login. Not you? Tell EMON HASAN now. Make a new passcode in My Profile.', 'profile');
    return jsonb_build_object('ok', false, 'password', true, 'why', '10 wrong passcodes. Your passcode is removed. Use your password.');
  end if;
  update private.login_passcodes set tries = tries + 1 where user_id = auth.uid();
  return jsonb_build_object('ok', false, 'why', 'Wrong passcode.');
end $$;

-- a new payment notice: first who you are, then the notice with its own ref no
create or replace function public.notice_new(p_customer uuid, p_total numeric, p_overdue numeric, p_invoices jsonb, p_code text default null, p_pin text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb;
begin
  perform private.collection_ok();
  v := private.verify_me(p_code, p_pin);
  if not coalesce((v ->> 'ok')::boolean, false) then return v; end if;
  return jsonb_build_object('ok', true, 'notice', public.notice_issue(p_customer, 'notice', p_total, p_overdue, p_invoices));
end $$;

revoke execute on function private.verify_me(text, text) from public, anon, authenticated;
revoke execute on function public.notice_new(uuid, numeric, numeric, jsonb, text, text) from public, anon;
grant execute on function public.notice_new(uuid, numeric, numeric, jsonb, text, text) to authenticated;
revoke execute on function public.notice_issue(uuid, text, numeric, numeric, jsonb) from public, anon, authenticated; -- only through notice_new
commit;
notify pgrst, 'reload schema';
select '363 OK - New Notice asks for the own passcode (' || (select count(*) from private.login_passcodes) || ' people have one, the others use their password)' as result;
