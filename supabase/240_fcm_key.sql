-- 3.99.679: SAVE THE FIREBASE KEY (once). In Firebase: Project settings › Service accounts › Generate new private key.
-- Open the downloaded .json file, copy ALL of it, and paste it between the two $key$ marks below (replace PASTE HERE).
-- Run it in Supabase › SQL Editor. Never send this key to anyone, and never put it in a chat.

insert into public.fcm_config (id, service_account, updated_at)
values (1, $key$PASTE HERE$key$::jsonb, now())
on conflict (id) do update set service_account = excluded.service_account, updated_at = now();

select '240 OK - Firebase key saved for ' || (service_account ->> 'project_id') as result from public.fcm_config where id = 1;
