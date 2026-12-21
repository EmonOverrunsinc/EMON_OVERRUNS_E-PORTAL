-- 3.99.724: VOICE MESSAGES IN THE MESSENGER. A voice message is a sound file in the chat (like a photo: records/chat/...),
-- so the messages table and the storage need nothing new. This only makes the alert for it say
-- "🎤 Voice message (0:12)" instead of "📎 Voice message (0:12).webm". Voice messages work without it.
-- Changes one function only (no table, no saved record is touched). Safe to run again.

create or replace function public.messages_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text; nid bigint; n integer; txt text;
begin
  select coalesce(nullif(btrim(p.full_name), ''), 'Someone') into who from public.profiles p where p.id = new.sender_id;
  txt := case
    when coalesce(btrim(new.body), '') <> '' then left(btrim(new.body), 140)
    when coalesce(new.file_mime, '') like 'audio/%' then '🎤 ' || coalesce(nullif(regexp_replace(coalesce(new.file_name, ''), '\.[A-Za-z0-9]{2,5}$', ''), ''), 'Voice message')
    else '📎 ' || coalesce(new.file_name, 'File') end;
  select id into nid from public.notifications
   where user_id = new.recipient_id and link = 'chat/' || new.sender_id and not is_read
   order by created_at desc limit 1;
  if nid is null then
    insert into public.notifications (user_id, title, body, link, sender_id, sender_name)
    values (new.recipient_id, 'New message from ' || upper(who), txt, 'chat/' || new.sender_id, new.sender_id, who);
  else
    select count(*) into n from public.messages
     where sender_id = new.sender_id and recipient_id = new.recipient_id and read_at is null;
    update public.notifications set title = n || ' new messages from ' || upper(who), body = txt, created_at = now() where id = nid;
  end if;
  return new;
end $$;
revoke execute on function public.messages_notify() from public, anon, authenticated;
drop trigger if exists messages_notify on public.messages;
create trigger messages_notify after insert on public.messages for each row
  when (new.recipient_id is distinct from new.sender_id) execute function public.messages_notify();

notify pgrst, 'reload schema';

select '251 OK - voice messages show as "Voice message" in alerts' as result;
