-- 3.99.697: CONNECT THIS PHONE FAILED with "invalid regular expression: invalid repetition count(s)". The check of the
-- app's alert address (239) used {20,400}, and the database allows at most 255 in a {…} count. The length is now
-- checked on its own (fcm: + 20 to 400 characters). Safe to run again. Run in Supabase › SQL Editor.
create or replace function public.push_subscribe(p_endpoint text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active() then raise exception 'Not signed in.'; end if;
  if not (p_endpoint ~ '^https://'
          or (p_endpoint ~ '^fcm:[A-Za-z0-9_:-]+$' and length(p_endpoint) between 24 and 404))
     or length(p_endpoint) > 1000 then
    raise exception 'Not a push address.';
  end if;
  insert into public.push_subscriptions (endpoint, user_id) values (p_endpoint, auth.uid())
  on conflict (endpoint) do update set user_id = auth.uid(), last_seen = now();
end $$;
revoke execute on function public.push_subscribe(text) from public, anon;
grant execute on function public.push_subscribe(text) to authenticated;
