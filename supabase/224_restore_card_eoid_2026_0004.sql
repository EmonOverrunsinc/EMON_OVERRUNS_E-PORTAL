-- 3.99.608: CARD EOID-2026-0004 (HASAN BEPERI) BACK TO ACTIVE. It was blacklisted / cancelled by mistake.
-- The same card comes back exactly as it was (card no, QR, valid until, its step), and its Digital Signature key
-- comes back too (no new key). Only if the employee has no other active card. Safe to run again.
do $$
declare c public.employee_cards;
begin
  select * into c from public.employee_cards where card_no = 'EOID-2026-0004';
  if not found then raise exception 'Card EOID-2026-0004 is not found.'; end if;
  if c.status = 'active' then raise notice 'Card EOID-2026-0004 is already ACTIVE.'; return; end if;
  if c.status not in ('blacklisted', 'cancelled') then raise exception 'Card EOID-2026-0004 is %, not blacklisted or cancelled.', upper(c.status); end if;
  if exists (select 1 from public.employee_cards x where x.employee_id = c.employee_id and x.status = 'active') then
    raise exception 'This employee already has another ACTIVE card. Nothing changed.';
  end if;
  alter table public.employee_cards disable trigger esign_follow_card; -- keep the same Digital Signature key (no new one)
  update public.employee_cards set status = 'active', ended_at = null, ended_by_name = null, ended_note = null where id = c.id;
  alter table public.employee_cards enable trigger esign_follow_card;
  update private.esign_keys set status = 'active', ended_at = null
   where card_id = c.id and status = 'ended' and ended_at >= c.ended_at - interval '2 minutes';
end $$;

select card_no, upper(status) as status, upper(coalesce(stage, '')) as step, valid_until from public.employee_cards where card_no = 'EOID-2026-0004';
