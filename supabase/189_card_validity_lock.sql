-- 3.99.457: ID CARD VALIDITY IS CHOSEN BEFORE THE CARD AND THEN LOCKED
-- * The Director chooses how long the card is valid (6 months by default, or 12) when approving the job application or
--   when generating the card. The card's VALID UNTIL is set from it on the day the card is made.
-- * After a card is issued its dates cannot be edited (Edit Expiration Date is closed). When it expires, a new card is
--   generated with the employee's current details and printed again.
-- Needs 170. Safe to run again.

alter table public.employees add column if not exists card_valid_months int;
do $$ begin
  alter table public.employees add constraint employees_card_valid_months_chk check (card_valid_months is null or card_valid_months between 1 and 24);
exception when duplicate_object then null; end $$;

-- the validity for an employee's next card (Director; at the job application approval or before generating)
create or replace function public.set_employee_card_validity(p_employee uuid, p_months int) returns int
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  if p_months is null or p_months not between 1 and 24 then raise exception 'Choose 1 to 24 months.'; end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.employees set card_valid_months = p_months where id = p_employee;
  perform set_config('eo.allow_change', '', true);
  return p_months;
end $$;
revoke execute on function public.set_employee_card_validity(uuid, int) from public, anon;
grant execute on function public.set_employee_card_validity(uuid, int) to authenticated;

-- GENERATE NEW ID: as before, and VALID UNTIL = today + the chosen months (6 if none chosen)
drop function if exists public.issue_employee_card(uuid);
create or replace function public.issue_employee_card(p_employee uuid, p_months int default null) returns public.employee_cards
language plpgsql security definer set search_path = '' as $$
declare e public.employees; sig text; c public.employee_cards; me text; mo int;
begin
  if not public.is_admin() then raise exception 'Only the Director can generate an ID card.'; end if;
  select * into e from public.employees where id = p_employee;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.status = 'terminated' then raise exception 'A terminated employee cannot get an ID card.'; end if;
  if coalesce(e.approval_status, 'approved') <> 'approved' then raise exception 'Approve the employee first.'; end if;
  if nullif(trim(coalesce(e.photo_path, '')), '') is null then raise exception 'Add the employee''s photo first.'; end if;
  select p.signature_status into sig from public.profiles p where p.id = e.profile_id;
  if sig is distinct from 'approved' then raise exception 'The employee needs an approved signature first.'; end if;
  if nullif(trim(coalesce(e.first_name, '')), '') is null or nullif(trim(coalesce(e.last_name, '')), '') is null
     or nullif(trim(coalesce(e.position, '')), '') is null then raise exception 'Complete the employee''s name and position first.'; end if;
  mo := coalesce(p_months, e.card_valid_months, 6);
  if mo not between 1 and 24 then raise exception 'Choose 1 to 24 months.'; end if;
  if p_months is not null then perform public.set_employee_card_validity(p_employee, p_months); end if;
  c := private.issue_card(p_employee, auth.uid());
  select full_name into me from public.profiles where id = auth.uid();
  perform set_config('eo.allow_change', 'on', true);
  update public.employee_cards set stage = 'generated', valid_until = (current_date + make_interval(months => mo))::date,
         steps = jsonb_build_array(jsonb_build_object('step', 'generated', 'at', now(), 'by', me, 'note', mo || ' MONTHS VALID'))
   where id = c.id returning * into c;
  perform set_config('eo.allow_change', '', true);
  return c;
end $$;
revoke execute on function public.issue_employee_card(uuid, int) from public, anon;
grant execute on function public.issue_employee_card(uuid, int) to authenticated;

-- the dates of an issued card are locked
create or replace function public.set_card_expiry(p_card uuid, p_date date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'The card''s valid date is locked after it is issued. When it expires, generate a new card.';
end $$;

notify pgrst, 'reload schema';

select '189 OK - ID card validity chosen before the card (6 months by default), then locked' as result;
