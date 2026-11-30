-- 3.99.458: EVERY ID CARD IS ACTIVATED AGAIN, WITH THE CARD IN HAND
-- 1. All cards in use become NOT ACTIVE now. A card whose signed collection (release) record is on file goes to
--    COLLECTED (ready to activate); any other card goes back to RECEIVED OFFICE: print the collection record, have it
--    signed, upload it, then activate.
-- 2. ACTIVATE needs the card itself: the Director scans the QR code on the BACK of the printed card and the portal
--    checks it is exactly this card (its number and its secret code). Another card, a copy of an old card or a photo of
--    a different card is refused.
-- Needs 170, 171, 186. Safe to run again (step 1 only touches cards that are active).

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
    values (who, 'Your Employee ID is active', 'Your Employee ID ' || c.card_no || ' is now active. You can use it to sign in.', 'profile');
  end if;
  return c;
end $$;
revoke execute on function public.activate_employee_card(uuid, text, text) from public, anon;
grant execute on function public.activate_employee_card(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';

select '190 OK - cards waiting to be activated: ' || (select count(*) from public.employee_cards where status = 'active' and activated_at is null) as result;
