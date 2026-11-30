-- 3.99.471: BRING BACK CARD EOID-2026-0007 (the Director's card, replaced by mistake)
-- * EOID-2026-0007 becomes ACTIVE and ACTIVATED again (same card no, same QR code).
-- * Any other card of the same employee that is in use (the card made by mistake) is CANCELLED and kept on record.
-- * Its E-Signature follows (SQL 193). Safe to run again.

do $$
declare o public.employee_cards;
begin
  select * into o from public.employee_cards where upper(card_no) = 'EOID-2026-0007';
  if o.id is null then raise exception 'Card EOID-2026-0007 is not found.'; end if;
  perform set_config('eo.allow_change', 'on', true);
  -- the card made by mistake (and any other card of this employee in use or on its way)
  update public.employee_cards set status = 'cancelled', ended_at = now(), ended_note = 'MADE BY MISTAKE · EOID-2026-0007 BROUGHT BACK'
   where employee_id = o.employee_id and id <> o.id and status in ('active', 'blocked');
  -- any open reissue application of this employee is closed
  if to_regclass('public.card_reissue_requests') is not null then
    execute 'update public.card_reissue_requests set status = ''rejected'', decided_at = now(), decision_note = ''EOID-2026-0007 BROUGHT BACK'' where employee_id = $1 and status in (''pending'', ''approved'')' using o.employee_id;
  end if;
  -- EOID-2026-0007: ACTIVE and ACTIVATED
  update public.employee_cards set status = 'active', ended_at = null, ended_note = null, stage = 'active',
    activated_at = coalesce(activated_at, now()), activated_by_name = coalesce(activated_by_name, 'E-PORTAL'),
    steps = coalesce(steps, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('step', 'active', 'at', now(), 'by', 'E-PORTAL', 'note', 'BROUGHT BACK'))
   where id = o.id;
  perform set_config('eo.allow_change', '', true);
end $$;

select '197 OK - ' || card_no || ' · ' || upper(status) || case when activated_at is not null then ' · ACTIVATED' else '' end ||
       ' · valid until ' || to_char(valid_until, 'FMMONTH DD YYYY') as result
  from public.employee_cards where upper(card_no) = 'EOID-2026-0007';
