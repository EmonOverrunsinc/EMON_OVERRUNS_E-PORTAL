-- 233: EMPLOYEES' MIDDLE NAME. An employee can have a middle name (FIRST MIDDLE LAST) on the employee, the EOID
-- application, the Edit Employee form and every paper. The ID card stays FIRST + LAST.
alter table public.employees add column if not exists middle_name text;
do $$ begin
  if to_regclass('public.job_applications') is not null then
    alter table public.job_applications add column if not exists middle_name text;
  end if;
end $$;

-- Edit Employee: the middle name can be saved
create or replace function public.director_edit_employee(p_id uuid, p_changes jsonb) returns public.employees
language plpgsql security definer set search_path = '' as $$
declare
  allowed constant text[] := array['first_name','middle_name','last_name','position','email','phone','address','permanent_address','date_hired','monthly_salary','duty_hours',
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

-- the EOID card application may change the middle name too (the Director approves it)
create or replace function private.card_app_clean(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  txt constant text[] := array['middle_name','phone','address','permanent_address','birth_place','gender','religion','blood_group','father_name','mother_name','spouse_name',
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

-- the EOID card application finds the employee by the name with or without the middle name
create or replace function private.reissue_find(p_eoid text, p_name text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare e uuid; q text := upper(regexp_replace(coalesce(p_eoid, ''), '[^A-Za-z0-9]', '', 'g')); n text := trim(upper(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')));
begin
  if length(q) < 6 or length(n) < 3 then return null; end if;
  select em.id into e from public.employees em
   where (upper(regexp_replace(coalesce(em.employee_no, ''), '[^A-Za-z0-9]', '', 'g')) = q
          or exists (select 1 from public.employee_cards c where c.employee_id = em.id and upper(regexp_replace(c.card_no, '[^A-Za-z0-9]', '', 'g')) = q))
     and n in (upper(trim(em.first_name || ' ' || em.last_name)),
               upper(concat_ws(' ', trim(em.first_name), nullif(trim(em.middle_name), ''), trim(em.last_name))))
   limit 1;
  if e is null then return null; end if;
  if not public.is_admin() and not exists (select 1 from public.employees x where x.id = e and x.profile_id = auth.uid()) then return null; end if;
  return e;
end $$;
revoke execute on function private.reissue_find(text, text) from public;

create or replace function public.reissue_lookup(p_eoid text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid; r jsonb;
begin
  e := private.reissue_find(p_eoid, p_name);
  if e is null then return jsonb_build_object('found', false); end if;
  select jsonb_build_object('found', true, 'employee_id', em.id, 'name', upper(concat_ws(' ', trim(em.first_name), nullif(trim(em.middle_name), ''), trim(em.last_name))), 'employee_no', em.employee_no,
           'position', em.position, 'card_no', c.card_no, 'card_status', c.status, 'valid_until', c.valid_until,
           'days_left', c.valid_until - current_date, 'renewal_open', coalesce((private.card_now(em.id) ->> 'renewal_open')::boolean, false),
           'pending', exists (select 1 from public.card_reissue_requests q where q.employee_id = em.id and q.status in ('pending', 'approved')),
           'details', jsonb_build_object('middle_name', em.middle_name, 'email', em.email, 'phone', em.phone, 'address', em.address, 'permanent_address', em.permanent_address, 'address_parts', em.address_parts,
             'date_of_birth', em.date_of_birth, 'birth_place', em.birth_place, 'gender', em.gender, 'religion', em.religion, 'blood_group', em.blood_group,
             'father_name', em.father_name, 'mother_name', em.mother_name, 'spouse_name', em.spouse_name, 'id_type', em.id_type, 'id_number', em.id_number,
             'emergency_name', em.emergency_name, 'emergency_relation', em.emergency_relation, 'emergency_phone', em.emergency_phone, 'emergency_address', em.emergency_address))
    into r
    from public.employees em left join lateral (select * from public.employee_cards x where x.employee_id = em.id order by x.issued_at desc limit 1) c on true
   where em.id = e;
  return r;
end $$;
grant execute on function public.reissue_lookup(text, text) to authenticated;

notify pgrst, 'reload schema';

select 'UPDATE 233 READY - employees can have a middle name' as result;
