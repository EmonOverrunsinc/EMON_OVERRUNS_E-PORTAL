-- =====================================================================
-- 341: THE AUTOMATIC NOTICES COME FROM THE SOFTWARE (EMON HASAN). Safe to run again.
-- 1. The letter "YOU ARE ASSIGNED AT ..." (an office, a shop, or a shop for one day) was written as a chat message from
--    the Director's own account. From now on it stands in the EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE row of Messages,
--    in the notice "You are assigned to ..." that was already sent with it.
-- 2. "Price not agreed" of a purchase order was sent two times: as a notice, and as a chat message from the Director with
--    the same words. Only the notice stays.
-- Messages already sent stay as they are. Only these two functions change (no table, no record). Needs update 270.
-- =====================================================================
do $do$
declare def text; was text;
  chat constant text := 'insert into public.messages (sender_id, recipient_id, body) values (auth.uid(), e.profile_id, b);';
begin
  was := replace(pg_get_functiondef('private.staff_letter(uuid, text, uuid, date, text)'::regprocedure), chr(13), '');
  if position('public.messages' in was) > 0 then
    def := replace(was, chat, $new$update public.notifications n
     set body = b, sender_id = null, sender_name = 'EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE', sender_role = 'system'
   where n.user_id = e.profile_id and n.created_at = now() and n.title like 'You are assigned to %' and n.body like '%See Messages.';
  if not found then
    perform set_config('eo.system_note', 'on', true);
    perform public.notify_user(e.profile_id, 'You are assigned to ' || place, b, 'dashboard');
    perform set_config('eo.system_note', '', true);
  end if;$new$);
    if position('public.messages' in def) > 0 then raise exception '341: the letter function is not the one of update 270. Nothing was changed.'; end if;
    execute def;
  end if;

  was := replace(pg_get_functiondef('public.decide_purchase_order(uuid, text, text, jsonb)'::regprocedure), chr(13), '');
  if position('public.messages' in was) > 0 then
    def := regexp_replace(was, '\n\s*if po\.created_by is not null and po\.created_by <> auth\.uid\(\) then\s*insert into public\.messages[^;]*;\s*end if;', '');
    if position('public.messages' in def) > 0 then raise exception '341: the purchase order function is not the one expected. Nothing was changed.'; end if;
    execute def;
  end if;
end $do$;

notify pgrst, 'reload schema';

select '341 OK - the automatic notices come from EMON OVERRUNS BUSINESS MANAGEMENT SOFTWARE' as result;
