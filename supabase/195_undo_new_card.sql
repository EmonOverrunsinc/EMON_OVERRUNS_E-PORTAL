-- 3.99.470: UNDO A NEW ID CARD MADE BY MISTAKE
-- * restore_previous_card(employee): the new card that was only GENERATED (not printed yet) is CANCELLED, and the card it
--   replaced comes back ACTIVE (the same card no, the same QR secret, ACTIVE now).
-- * Run now for the Director (EMON HASAN): his card made by mistake is undone and his own card is ACTIVE again.
-- Needs 170, 190. Safe to run again.

create or replace function public.restore_previous_card(p_employee uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n public.employee_cards; o public.employee_cards; me text;
begin
  if not public.is_admin() and auth.uid() is not null then raise exception 'Only the Director.'; end if;
  select * into n from public.employee_cards where employee_id = p_employee and status = 'active' order by issued_at desc limit 1;
  if n.id is null then raise exception 'No new card to undo.'; end if;
  if coalesce(n.stage, '') <> 'generated' or n.print_count > 0 then raise exception 'Card % is already printed or in use; it cannot be undone.', n.card_no; end if;
  select * into o from public.employee_cards where employee_id = p_employee and status = 'replaced' and id <> n.id order by ended_at desc nulls last limit 1;
  if o.id is null then raise exception 'There is no earlier card to bring back.'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  perform set_config('eo.allow_change', 'on', true);
  update public.employee_cards set status = 'cancelled', ended_at = now(), ended_note = 'MADE BY MISTAKE · UNDONE',
    steps = coalesce(steps, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('step', 'undone', 'at', now(), 'by', coalesce(me, 'E-PORTAL')))
   where id = n.id;
  update public.employee_cards set status = 'active', ended_at = null, ended_note = null, stage = 'active',
    activated_at = coalesce(activated_at, now()), activated_by = coalesce(activated_by, auth.uid()), activated_by_name = coalesce(activated_by_name, me, 'E-PORTAL'),
    steps = coalesce(steps, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('step', 'active', 'at', now(), 'by', coalesce(me, 'E-PORTAL'), 'note', 'BROUGHT BACK'))
   where id = o.id;
  perform set_config('eo.allow_change', '', true);
  return jsonb_build_object('ok', true, 'card_no', o.card_no, 'undone', n.card_no);
end $$;
revoke execute on function public.restore_previous_card(uuid) from public, anon;
grant execute on function public.restore_previous_card(uuid) to authenticated;

-- the Director's card made by mistake: undo it now, and his card is ACTIVE
do $$
declare e uuid; c public.employee_cards;
begin
  for e in select em.id from public.employees em join public.profiles p on p.id = em.profile_id where p.role = 'admin' loop
    select * into c from public.employee_cards where employee_id = e and status = 'active' order by issued_at desc limit 1;
    if c.id is not null and coalesce(c.stage, '') = 'generated' and coalesce(c.print_count, 0) = 0
       and exists (select 1 from public.employee_cards x where x.employee_id = e and x.status = 'replaced') then
      perform public.restore_previous_card(e);
    end if;
    -- his own card (if still in use) is ACTIVE
    perform set_config('eo.allow_change', 'on', true);
    update public.employee_cards set stage = 'active', activated_at = coalesce(activated_at, now()), activated_by_name = coalesce(activated_by_name, 'E-PORTAL')
     where employee_id = e and status = 'active' and (activated_at is null or stage is distinct from 'active') and coalesce(stage, '') <> 'generated';
    perform set_config('eo.allow_change', '', true);
  end loop;
end $$;

notify pgrst, 'reload schema';

select '195 OK - Director card: ' || coalesce((select string_agg(c.card_no || ' ' || upper(c.status) || case when c.activated_at is not null then ' · ACTIVATED' else '' end, ', ')
  from public.employee_cards c join public.employees em on em.id = c.employee_id join public.profiles p on p.id = em.profile_id
  where p.role = 'admin' and c.status = 'active'), 'none') as result;
