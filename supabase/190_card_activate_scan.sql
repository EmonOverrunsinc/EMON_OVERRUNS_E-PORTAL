-- 3.99.458: EVERY ID CARD IS ACTIVATED AGAIN, WITH THE CARD IN HAND
-- 1. All cards in use become NOT ACTIVE now. A card whose signed collection (release) record is on file goes to
--    COLLECTED (ready to activate); any other card goes back to RECEIVED OFFICE: print the collection record, have it
--    signed, upload it, then activate.
-- 2. ACTIVATE needs the card itself: the Director scans the QR code on the BACK of the printed card and the portal
--    checks it is exactly this card (its number and its secret code). Another card, a copy of an old card or a photo of
--    a different card is refused.
-- 3. Each employee chooses the language of their messages (ENGLISH or BANGLA) in the Access tab.
-- 4. Every employee in the Manila area (the shops and the Manila Office, not Dhaka) is told: your Employee ID card is
--    ready to collect at the Manila Office, in their language.
-- Needs 170, 171, 186. Safe to run again (step 1 only touches active cards; step 4 sends the notice once a day at most).

alter table public.employees add column if not exists msg_lang text not null default 'en';
do $$ begin
  alter table public.employees add constraint employees_msg_lang_chk check (msg_lang in ('en', 'bn'));
exception when duplicate_object then null; end $$;

create or replace function public.set_employee_msg_lang(p_employee uuid, p_lang text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  if p_lang not in ('en', 'bn') then raise exception 'Choose ENGLISH or BANGLA.'; end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.employees set msg_lang = p_lang where id = p_employee;
  perform set_config('eo.allow_change', '', true);
  return p_lang;
end $$;
revoke execute on function public.set_employee_msg_lang(uuid, text) from public, anon;
grant execute on function public.set_employee_msg_lang(uuid, text) to authenticated;

-- 1. all active cards: not active, back to the step before activation
do $$
begin
  perform set_config('eo.allow_change', 'on', true);
  update public.employee_cards c
     set activated_at = null, activated_by = null, activated_by_name = null,
         stage = case when c.collection_att_id is not null then 'collected' else 'received' end,
         steps = coalesce(c.steps, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('step', 'deactivated', 'at', now(), 'by', 'E-PORTAL',
                 'note', 'ACTIVATE AGAIN WITH THE CARD SCANNED'))
   where c.status = 'active' and (c.activated_at is not null or c.stage is null);
  perform set_config('eo.allow_change', '', true);
end $$;

-- 2. ACTIVATE: only a COLLECTED card (its signed record is on file), only with the scanned card
drop function if exists public.activate_employee_card(uuid, text);
create or replace function public.activate_employee_card(p_card uuid, p_fee text default null, p_code text default null) returns public.employee_cards
language plpgsql security definer set search_path = '' as $$
declare c public.employee_cards; me text; who uuid; sec text; m text[];
begin
  if not public.is_admin() then raise exception 'Only the Director can activate an ID card.'; end if;
  select * into c from public.employee_cards where id = p_card;
  if c.id is null then raise exception 'ID card not found.'; end if;
  if c.collection_att_id is null then raise exception 'Upload the signed collection record of card % first.', c.card_no; end if;
  m := regexp_match(upper(trim(coalesce(p_code, ''))), '^EMONID\|(EOID-[0-9]{4}-[0-9]{4,})\|([0-9A-F]{40})$');
  if m is null then raise exception 'Scan the QR code on the back of the printed card.'; end if;
  select upper(k.secret) into sec from private.employee_card_keys k where k.card_id = c.id;
  if m[1] <> upper(c.card_no) or sec is distinct from m[2] then
    raise exception 'This is not card %. Scan the card that belongs to this employee.', c.card_no;
  end if;
  c := private.card_step(p_card, array['collected'], 'active');
  perform private.card_fee(c.id, coalesce(p_fee, 'auto'));
  select full_name into me from public.profiles where id = auth.uid();
  update public.employee_cards set activated_at = now(), activated_by = auth.uid(), activated_by_name = me,
         steps = steps || jsonb_build_array(jsonb_build_object('step', 'card_scanned', 'at', now(), 'by', me, 'note', 'CARD MATCHED'))
   where id = c.id returning * into c;
  select e.profile_id into who from public.employees e where e.id = c.employee_id;
  if who is not null then
    insert into public.notifications (user_id, title, body, link)
    select who, case when e.msg_lang = 'bn' then 'আপনার এমপ্লয়ি আইডি কার্ড চালু হয়েছে' else 'Your Employee ID is active' end,
           case when e.msg_lang = 'bn' then 'আপনার এমপ্লয়ি আইডি ' || c.card_no || ' এখন চালু। এটি দিয়ে সাইন ইন করতে পারবেন।'
                else 'Your Employee ID ' || c.card_no || ' is now active. You can use it to sign in.' end, 'profile'
      from public.employees e where e.id = c.employee_id;
  end if;
  return c;
end $$;
revoke execute on function public.activate_employee_card(uuid, text, text) from public, anon;
grant execute on function public.activate_employee_card(uuid, text, text) to authenticated;

-- 4. the Manila area (shops and the Manila Office): YOUR EMPLOYEE ID CARD IS READY TO COLLECT AT THE MANILA OFFICE
insert into public.notifications (user_id, title, body, link)
select e.profile_id,
       case when e.msg_lang = 'bn' then 'আপনার এমপ্লয়ি আইডি কার্ড সংগ্রহের জন্য প্রস্তুত' else 'Your Employee ID card is ready to collect' end,
       case when e.msg_lang = 'bn'
            then 'আপনার এমপ্লয়ি আইডি কার্ড ' || coalesce(c.card_no, '') || ' ম্যানিলা অফিসে সংগ্রহের জন্য প্রস্তুত। অফিসে এসে কালেকশন রেকর্ডে সই করুন। এরপর ডিরেক্টর আপনার কার্ড স্ক্যান করে চালু করবেন। ততক্ষণ কার্ডটি বন্ধ থাকবে।'
            else 'Your Employee ID card ' || coalesce(c.card_no, '') || ' is ready to collect at the MANILA OFFICE. Come to the office and sign the collection record; the Director then scans your card to activate it. Until then the card is not active.' end,
       'profile'
  from public.employees e
  join public.profiles p on p.id = e.profile_id
  left join public.employee_cards c on c.employee_id = e.id and c.status = 'active'
 where e.status = 'active' and p.role <> 'admin' and coalesce(e.work_location, '') !~* 'DHAKA'
   and not exists (select 1 from public.notifications n where n.user_id = e.profile_id and n.title in ('Your Employee ID card is ready to collect', 'আপনার এমপ্লয়ি আইডি কার্ড সংগ্রহের জন্য প্রস্তুত')
                   and n.created_at > now() - interval '1 day');

notify pgrst, 'reload schema';

select '190 OK - cards waiting to be activated: ' || (select count(*) from public.employee_cards where status = 'active' and activated_at is null) as result;
