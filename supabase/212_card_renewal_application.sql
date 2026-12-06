-- 3.99.524: EOID CARD RENEWAL AND REISSUE APPLICATION (WITH THE EMPLOYEE'S DETAILS)
-- * RENEWAL: opens by itself 1 month (30 days) before the card's VALID UNTIL date (and after it). The card keeps working
--   until the new card replaces it.
-- * REISSUE: a lost, stolen, damaged or wrong card. The card goes ON HOLD at once (as before, update 196).
-- * The application opens the employee's details as filled at the start (phone, addresses in boxes, date of birth,
--   ID type and no, parents, emergency contact...). The employee may change them; the changes wait in the application.
-- * The Director approves every application: APPROVE saves the changed details on the employee and opens Generate New ID
--   (a reissue also revokes the old card); REJECT keeps the details as they were (a reissue card works again).
-- * New details on the employee: ID TYPE (the Philippine ID list or another ID) and the address boxes
--   (street, barangay, city, province, ZIP, country).
-- * THE APPLICATION NO of every EOID card: YYYY EMP MM and 3 digits, e.g. 2026EMP12001 (the year, EMP, the month, the
--   count of that month). A renewal / reissue application gets it when filed, and the new card keeps it; a first card
--   gets its own; the cards made before get one now, in the order they were issued.
-- Needs 037, 092, 094, 196. Safe to run again.

alter table public.card_reissue_requests add column if not exists kind text not null default 'reissue';
do $$ begin
  alter table public.card_reissue_requests drop constraint if exists card_reissue_requests_kind_check;
  alter table public.card_reissue_requests add constraint card_reissue_requests_kind_check check (kind in ('reissue', 'renewal'));
end $$;
alter table public.card_reissue_requests add column if not exists changes jsonb;
alter table public.card_reissue_requests add column if not exists applied_at timestamptz;
alter table public.employees add column if not exists id_type text check (char_length(id_type) <= 80);
alter table public.employees add column if not exists address_parts jsonb;
alter table public.employee_cards add column if not exists application_no text;
create unique index if not exists employee_cards_app_no on public.employee_cards (application_no) where application_no is not null;

-- the next application no of a month: 2026EMP12001, 2026EMP12002 ...
create or replace function private.eoid_app_no(d date) returns text
language sql volatile security definer set search_path = '' as $$
  select to_char(d, 'YYYY') || 'EMP' || to_char(d, 'MM') || lpad(public.next_counter('EMP' || to_char(d, 'YYYYMM'))::text, 3, '0');
$$;
revoke execute on function private.eoid_app_no(date) from public;

-- a new card: an employee who had a card needs an APPROVED renewal / reissue application (or an expired card); the card
-- takes the application's no (or a new no of its month)
create or replace function private.reissue_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare q public.card_reissue_requests;
begin
  if exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id) then
    select * into q from public.card_reissue_requests where employee_id = new.employee_id and status = 'approved' and new_card_id is null order by decided_at desc limit 1;
    if q.id is null and not exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id and x.valid_until < current_date) then
      raise exception 'A new card needs an APPROVED reissue application first.';
    end if;
    if q.id is not null then update public.card_reissue_requests set status = 'done', new_card_id = new.id where id = q.id; end if;
  end if;
  if new.application_no is null then new.application_no := coalesce(q.ref_no, private.eoid_app_no((coalesce(new.issued_at, now()) at time zone 'Asia/Manila')::date)); end if;
  return new;
end $$;
drop trigger if exists reissue_gate on public.employee_cards;
create trigger reissue_gate before insert on public.employee_cards for each row execute function private.reissue_gate();

-- the cards made before: an application no each, in the order they were issued (a card made from an application keeps its no)
do $$ declare c record; q text;
begin
  perform set_config('eo.allow_change', 'on', true);
  for c in select id, issued_at from public.employee_cards where application_no is null order by issued_at, card_no loop
    select ref_no into q from public.card_reissue_requests where new_card_id = c.id limit 1;
    update public.employee_cards set application_no = coalesce(q, private.eoid_app_no((c.issued_at at time zone 'Asia/Manila')::date)) where id = c.id;
  end loop;
  perform set_config('eo.allow_change', '', true);
end $$;

-- Edit Employee: the same details as before, plus the ID type and the address boxes
create or replace function public.director_edit_employee(p_id uuid, p_changes jsonb) returns public.employees
language plpgsql security definer set search_path = '' as $$
declare
  allowed constant text[] := array['first_name','last_name','position','email','phone','address','permanent_address','date_hired','monthly_salary','duty_hours',
    'father_name','mother_name','spouse_name','date_of_birth','birth_place','id_number','gender','religion','blood_group',
    'emergency_name','emergency_relation','emergency_phone','emergency_address','education','experience','work_location','sss_no','sss_amount',
    'id_type','address_parts'];
  e public.employees; k text; sets text;
begin
  if not public.is_admin() then raise exception 'Only the Director edits an employee'; end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then raise exception 'Nothing to save'; end if;
  select * into e from public.employees where id = p_id for update;
  if e.id is null then raise exception 'Employee not found'; end if;
  for k in select jsonb_object_keys(p_changes) loop
    if not (k = any(allowed)) then raise exception 'The detail "%" cannot be edited here', k; end if;
  end loop;
  if p_changes ? 'email' and e.profile_id is not null and lower(coalesce(p_changes->>'email', '')) <> lower(e.email) then
    raise exception 'The email is the login of the linked account and cannot be changed';
  end if;
  if coalesce(trim(p_changes->>'first_name'), 'x') = '' or coalesce(trim(p_changes->>'last_name'), 'x') = '' then raise exception 'Enter the first and last name'; end if;
  select string_agg(format('%I = r.%I', x, x), ', ') into sets from jsonb_object_keys(p_changes) x;
  perform public.allow_record_change();
  execute format('update public.employees t set %s from jsonb_populate_record(null::public.employees, $1) r where t.id = $2', sets) using p_changes, p_id;
  select * into e from public.employees where id = p_id;
  return e;
end;
$$;
revoke execute on function public.director_edit_employee(uuid, jsonb) from public, anon;
grant execute on function public.director_edit_employee(uuid, jsonb) to authenticated;

-- the details an application may change (anything else is dropped); text is trimmed and kept short
create or replace function private.card_app_clean(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  txt constant text[] := array['phone','address','permanent_address','birth_place','gender','religion','blood_group','father_name','mother_name','spouse_name',
    'id_type','id_number','emergency_name','emergency_relation','emergency_phone','emergency_address'];
  r jsonb := '{}'::jsonb; k text; d date; a jsonb := '{}'::jsonb; w text; part text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  foreach k in array txt loop
    if p ? k and jsonb_typeof(p -> k) in ('string', 'null') then
      r := r || jsonb_build_object(k, nullif(left(trim(coalesce(p ->> k, '')), case when k in ('address', 'permanent_address', 'emergency_address') then 400 else 120 end), ''));
    end if;
  end loop;
  if p ? 'date_of_birth' then
    begin d := nullif(p ->> 'date_of_birth', '')::date; exception when others then d := null; end;
    if d is null or d between date '1930-01-01' and (current_date - interval '15 years')::date then r := r || jsonb_build_object('date_of_birth', d); end if;
  end if;
  if jsonb_typeof(p -> 'address_parts') = 'object' then
    foreach w in array array['present', 'permanent'] loop
      if jsonb_typeof(p -> 'address_parts' -> w) = 'object' then
        a := a || jsonb_build_object(w, (select coalesce(jsonb_object_agg(x, left(trim(p -> 'address_parts' -> w ->> x), 120)), '{}'::jsonb)
          from unnest(array['street', 'barangay', 'city', 'province', 'zip', 'country']) x where coalesce(trim(p -> 'address_parts' -> w ->> x), '') <> ''));
      end if;
    end loop;
    r := r || jsonb_build_object('address_parts', a);
  end if;
  return nullif(r, '{}'::jsonb);
end $$;
revoke execute on function private.card_app_clean(jsonb) from public;

-- the employee's card now: the latest working card, its valid date and whether the renewal is open (30 days before)
create or replace function private.card_now(e uuid) returns jsonb
language sql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
  select jsonb_build_object('card_no', c.card_no, 'card_status', c.status, 'valid_until', c.valid_until,
           'days_left', c.valid_until - current_date, 'renewal_open', c.valid_until is not null and c.valid_until <= current_date + 30)
    from public.employee_cards c where c.employee_id = e and c.status in ('active', 'blocked') order by c.issued_at desc limit 1;
$$;
revoke execute on function private.card_now(uuid) from public;

-- VERIFY (the form's first part): the card, the renewal and the employee's details to show (and change) on the form
create or replace function public.reissue_lookup(p_eoid text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid; r jsonb;
begin
  e := private.reissue_find(p_eoid, p_name);
  if e is null then return jsonb_build_object('found', false); end if;
  select jsonb_build_object('found', true, 'employee_id', em.id, 'name', upper(trim(em.first_name || ' ' || em.last_name)), 'employee_no', em.employee_no,
           'position', em.position, 'card_no', c.card_no, 'card_status', c.status, 'valid_until', c.valid_until,
           'days_left', c.valid_until - current_date, 'renewal_open', coalesce((private.card_now(em.id) ->> 'renewal_open')::boolean, false),
           'pending', exists (select 1 from public.card_reissue_requests q where q.employee_id = em.id and q.status in ('pending', 'approved')),
           'details', jsonb_build_object('email', em.email, 'phone', em.phone, 'address', em.address, 'permanent_address', em.permanent_address, 'address_parts', em.address_parts,
             'date_of_birth', em.date_of_birth, 'birth_place', em.birth_place, 'gender', em.gender, 'religion', em.religion, 'blood_group', em.blood_group,
             'father_name', em.father_name, 'mother_name', em.mother_name, 'spouse_name', em.spouse_name, 'id_type', em.id_type, 'id_number', em.id_number,
             'emergency_name', em.emergency_name, 'emergency_relation', em.emergency_relation, 'emergency_phone', em.emergency_phone, 'emergency_address', em.emergency_address))
    into r
    from public.employees em left join lateral (select * from public.employee_cards x where x.employee_id = em.id order by x.issued_at desc limit 1) c on true
   where em.id = e;
  return r;
end $$;
grant execute on function public.reissue_lookup(text, text) to authenticated;

-- SUBMIT: a RENEWAL (only when it is open) or a REISSUE (the card goes ON HOLD); the changed details wait for the Director
create or replace function public.card_apply(p_eoid text, p_name text, p_kind text, p_reason text, p_details text, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare e uuid; c public.employee_cards; me text; ref text; rid uuid; adm uuid; k text := lower(coalesce(p_kind, '')); why text; ch jsonb; nm text;
begin
  e := private.reissue_find(p_eoid, p_name);
  if e is null then raise exception 'The EOID and the name do not match.'; end if;
  if k not in ('renewal', 'reissue') then raise exception 'Choose Renewal or Reissue.'; end if;
  if exists (select 1 from public.card_reissue_requests where employee_id = e and status in ('pending', 'approved')) then raise exception 'An application is already open.'; end if;
  if k = 'renewal' then
    if not coalesce((private.card_now(e) ->> 'renewal_open')::boolean, false) then
      raise exception 'The renewal opens 1 month before the card''s valid until date.';
    end if;
    why := 'RENEWAL';
  else
    why := upper(trim(coalesce(p_reason, '')));
    if why = '' then raise exception 'Choose the reason.'; end if;
  end if;
  ch := private.card_app_clean(p_changes);
  select * into c from public.employee_cards where employee_id = e and status = 'active' order by issued_at desc limit 1;
  select full_name into me from public.profiles where id = auth.uid();
  ref := private.eoid_app_no(current_date); -- e.g. 2026EMP12001
  insert into public.card_reissue_requests (ref_no, employee_id, card_id, kind, reason, details, changes, filed_by, filed_by_name)
  values (ref, e, c.id, k, left(why, 60), left(trim(coalesce(p_details, '')), 500), ch, auth.uid(), left(coalesce(me, ''), 120))
  returning id into rid;
  if k = 'reissue' and c.id is not null then
    perform set_config('eo.allow_change', 'on', true);
    update public.employee_cards set status = 'blocked', ended_at = now(), ended_note = 'ON HOLD · REISSUE APPLICATION ' || ref,
      steps = coalesce(steps, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('step', 'on_hold', 'at', now(), 'by', coalesce(me, ''), 'note', ref))
     where id = c.id;
    perform set_config('eo.allow_change', '', true);
  end if;
  select upper(trim(first_name || ' ' || last_name)) into nm from public.employees where id = e;
  for adm in select p.id from public.profiles p where p.role = 'admin' and p.status = 'active' loop
    insert into public.notifications (user_id, title, body, link)
    values (adm, 'ID card ' || k || ' application ' || ref, nm || ' · ' || why || case when ch is not null then ' · details changed' else '' end || ' · waiting for your review', 'employee/' || e);
  end loop;
  return jsonb_build_object('ok', true, 'ref_no', ref, 'kind', k, 'card_no', c.card_no, 'changed', coalesce((select count(*) from jsonb_object_keys(ch)), 0));
end $$;
revoke execute on function public.card_apply(text, text, text, text, text, jsonb) from public, anon;
grant execute on function public.card_apply(text, text, text, text, text, jsonb) to authenticated;
-- the reissue form of before (update 196) files through card_apply too (the same application no)
create or replace function public.reissue_apply(p_eoid text, p_name text, p_reason text, p_details text) returns jsonb
language sql security definer set search_path = '' as $$ select public.card_apply(p_eoid, p_name, 'reissue', p_reason, p_details, null) $$;
revoke execute on function public.reissue_apply(text, text, text, text) from public, anon;
grant execute on function public.reissue_apply(text, text, text, text) to authenticated;

-- REVIEW (the Director): approve = the changed details are saved, Generate New ID opens (a reissue revokes the old card;
-- a renewal's card works until the new card replaces it); reject = nothing changes (a reissue card works again)
create or replace function public.reissue_decide(p_id uuid, p_action text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.card_reissue_requests; me text; who uuid; ch jsonb;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into r from public.card_reissue_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'This application is not waiting for review.'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  if p_action = 'approve' then
    ch := private.card_app_clean(r.changes);
    if ch is not null then perform public.director_edit_employee(r.employee_id, ch); end if;
    perform set_config('eo.allow_change', 'on', true);
    update public.card_reissue_requests set status = 'approved', decided_by_name = me, decided_at = now(), decision_note = left(p_note, 300),
      applied_at = case when ch is not null then now() end where id = r.id;
    if r.card_id is not null and coalesce(r.kind, 'reissue') = 'reissue' then
      update public.employee_cards set status = 'revoked', ended_at = now(), ended_note = 'REVOKED · REISSUE ' || r.ref_no where id = r.card_id;
    end if;
  elsif p_action = 'reject' then
    perform set_config('eo.allow_change', 'on', true);
    update public.card_reissue_requests set status = 'rejected', decided_by_name = me, decided_at = now(), decision_note = left(p_note, 300) where id = r.id;
    if r.card_id is not null and coalesce(r.kind, 'reissue') = 'reissue' then
      update public.employee_cards set status = 'active', ended_at = null, ended_note = null where id = r.card_id and status = 'blocked';
    end if;
  else raise exception 'Approve or reject.'; end if;
  perform set_config('eo.allow_change', '', true);
  select profile_id into who from public.employees where id = r.employee_id;
  if who is not null then
    insert into public.notifications (user_id, title, body, link)
    values (who, 'ID card ' || coalesce(r.kind, 'reissue') || ' ' || r.ref_no || ' ' || case when p_action = 'approve' then 'APPROVED' else 'NOT APPROVED' end,
            case when p_action = 'approve' then case when r.kind = 'renewal' then 'Your new ID card will be made. Your card works until the new card is ready.' else 'Your old card is revoked. A new ID card will be made.' end
                 else case when r.kind = 'renewal' then 'Your renewal was not approved.' else 'Your card works again.' end end, 'profile');
  end if;
  return jsonb_build_object('ok', true, 'status', case when p_action = 'approve' then 'approved' else 'rejected' end);
end $$;
revoke execute on function public.reissue_decide(uuid, text, text) from public, anon;
grant execute on function public.reissue_decide(uuid, text, text) to authenticated;

-- MY PROFILE: my card, its valid date and whether the renewal is open
create or replace function public.my_card_renewal() returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.card_now(e.id) || jsonb_build_object('employee_id', e.id, 'employee_no', e.employee_no, 'name', upper(trim(e.first_name || ' ' || e.last_name)),
           'pending', exists (select 1 from public.card_reissue_requests q where q.employee_id = e.id and q.status in ('pending', 'approved')))
    from public.employees e where e.profile_id = auth.uid() limit 1;
$$;
revoke execute on function public.my_card_renewal() from public, anon;
grant execute on function public.my_card_renewal() to authenticated;

notify pgrst, 'reload schema';

select case when to_regprocedure('public.card_apply(text, text, text, text, text, jsonb)') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'card_reissue_requests' and column_name = 'kind')
    and position('''id_type''' in pg_get_functiondef('public.director_edit_employee(uuid,jsonb)'::regprocedure)) > 0
    and not exists (select 1 from public.employee_cards where application_no is null)
  then '212 OK - EOID card renewal and reissue application with the employee''s details'
  else 'NOT READY - send this message to Claude' end as result;
