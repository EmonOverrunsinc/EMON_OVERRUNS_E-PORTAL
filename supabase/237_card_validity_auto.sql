-- 3.99.658: EOID CARD — VALID DATE AUTOMATIC AND LOCKED, ONE CARD AT A TIME
-- * The employee's FIRST card: valid 3 MONTHS from the day the Director generates (approves) it.
-- * A card that is still IN USE cannot be replaced: the Director CANCELS it first, then generates the new card.
-- * The new card after a cancel (lost, damaged, details changed): it KEEPS THE SAME VALID UNTIL date as the cancelled card.
-- * The new card after the old one EXPIRED, or after an APPROVED RENEWAL: valid 1 YEAR from the day it is made.
-- * A card undone as "made by mistake" does not count. Cards made before keep their dates.
-- * The valid date stays locked after the card is made (SQL 189).
-- Needs 189, 207 and 212. Safe to run again.

create or replace function public.issue_employee_card(p_employee uuid, p_months int default null) returns public.employee_cards
language plpgsql security definer set search_path = '' as $$
declare e public.employees; sig text; c public.employee_cards; me text; prev public.employee_cards; q public.card_reissue_requests;
        till date; note text;
begin
  if not public.is_admin() then raise exception 'Only the Director can generate an ID card.'; end if;
  select * into e from public.employees where id = p_employee;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.status = 'terminated' then raise exception 'A terminated employee cannot get an ID card.'; end if;
  if coalesce(e.approval_status, 'approved') <> 'approved' then raise exception 'Approve the employee first.'; end if;
  if nullif(trim(coalesce(e.photo_path, '')), '') is null then raise exception 'Add the employee''s photo first.'; end if;
  select p.signature_status into sig from public.profiles p where p.id = e.profile_id;
  if sig is distinct from 'approved' and nullif(trim(coalesce(e.signature_path, '')), '') is null then raise exception 'The employee needs an approved signature first.'; end if;
  if nullif(trim(coalesce(e.first_name, '')), '') is null or nullif(trim(coalesce(e.last_name, '')), '') is null
     or nullif(trim(coalesce(e.position, '')), '') is null then raise exception 'Complete the employee''s name and position first.'; end if;
  -- one card at a time: a card in use is cancelled first
  select * into c from public.employee_cards where employee_id = p_employee and status = 'active' and coalesce(valid_until, current_date) >= current_date
   order by issued_at desc limit 1;
  if c.id is not null then raise exception 'Card % is still in use. Cancel it first, then generate the new card.', c.card_no; end if;
  -- the valid date (automatic, p_months is not used)
  select * into prev from public.employee_cards where employee_id = p_employee and coalesce(ended_note, '') <> 'MADE BY MISTAKE · UNDONE'
   order by issued_at desc limit 1;
  select * into q from public.card_reissue_requests where employee_id = p_employee and status = 'approved' and new_card_id is null
   order by decided_at desc limit 1;
  if prev.id is null then
    till := (current_date + interval '3 months')::date; note := 'FIRST CARD · 3 MONTHS VALID';
  elsif prev.valid_until >= current_date and coalesce(q.kind, '') <> 'renewal' then
    till := prev.valid_until; note := 'REISSUE · SAME VALID UNTIL AS ' || prev.card_no;
  else
    till := (current_date + interval '1 year')::date; note := case when q.kind = 'renewal' then 'RENEWAL' else 'REISSUE' end || ' · 1 YEAR VALID';
  end if;
  c := private.issue_card(p_employee, auth.uid());
  select full_name into me from public.profiles where id = auth.uid();
  perform set_config('eo.allow_change', 'on', true);
  update public.employee_cards set stage = 'generated', valid_until = till,
         steps = jsonb_build_array(jsonb_build_object('step', 'generated', 'at', now(), 'by', me, 'note', note))
   where id = c.id returning * into c;
  perform set_config('eo.allow_change', '', true);
  return c;
end $$;
revoke execute on function public.issue_employee_card(uuid, int) from public, anon;
grant execute on function public.issue_employee_card(uuid, int) to authenticated;

-- a new card for an employee who had one: an APPROVED renewal / reissue application, an EXPIRED card, or the Director
-- CANCELLED the card before it (the new card keeps its valid date); the card takes the application's no
create or replace function private.reissue_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare q public.card_reissue_requests; prev public.employee_cards;
begin
  if exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id) then
    select * into q from public.card_reissue_requests where employee_id = new.employee_id and status = 'approved' and new_card_id is null order by decided_at desc limit 1;
    select * into prev from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id and coalesce(x.ended_note, '') <> 'MADE BY MISTAKE · UNDONE'
     order by x.issued_at desc limit 1;
    if prev.id is not null and q.id is null and prev.status <> 'cancelled'
       and not exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id and x.valid_until < current_date) then
      raise exception 'A new card needs an APPROVED reissue application, or cancel the card first.';
    end if;
    if q.id is not null then update public.card_reissue_requests set status = 'done', new_card_id = new.id where id = q.id; end if;
  end if;
  if new.application_no is null then new.application_no := coalesce(q.ref_no, private.eoid_app_no((coalesce(new.issued_at, now()) at time zone 'Asia/Manila')::date)); end if;
  return new;
end $$;

notify pgrst, 'reload schema';

select 'UPDATE 237 READY - EOID: first card 3 months; cancel the card in use first; a new card keeps its valid date; expired / renewal 1 year' as result,
       (select count(*) from public.employee_cards where status = 'active') as active_cards_unchanged;
