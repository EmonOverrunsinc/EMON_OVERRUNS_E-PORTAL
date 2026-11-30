-- 3.99.471: ID CARD REISSUE APPLICATION
-- 1. APPLY: the employee (My Profile) or the Director (ID card page) fills the form: the EOID and the full name are checked
--    first (both must match), then the reason. Submitting puts the card ON HOLD at once (it stops working).
-- 2. REVIEW: the Director approves or rejects. APPROVED = the old card is REVOKED for good and Generate New ID opens
--    (once). REJECTED = the card works again.
-- 3. A new card for an employee who had a card before needs an APPROVED reissue application (or an expired card).
-- The employee sees the status at every stage. Needs 170, 189. Safe to run again.

create table if not exists public.card_reissue_requests (
  id uuid primary key default gen_random_uuid(),
  ref_no text unique,
  employee_id uuid not null references public.employees(id) on delete cascade,
  card_id uuid references public.employee_cards(id),
  reason text not null,
  details text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'done')),
  filed_by uuid, filed_by_name text, filed_at timestamptz not null default now(),
  decided_by_name text, decided_at timestamptz, decision_note text,
  new_card_id uuid
);
create index if not exists card_reissue_emp on public.card_reissue_requests (employee_id, filed_at desc);
alter table public.card_reissue_requests enable row level security;
drop policy if exists "reissue: own or director" on public.card_reissue_requests;
create policy "reissue: own or director" on public.card_reissue_requests for select to authenticated
  using (public.is_admin() or exists (select 1 from public.employees e where e.id = employee_id and e.profile_id = auth.uid()));
revoke insert, update, delete on public.card_reissue_requests from authenticated, anon;

-- the EOID (employee no or card no) and the name must both match; an employee may look up only himself
create or replace function private.reissue_find(p_eoid text, p_name text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare e uuid; q text := upper(regexp_replace(coalesce(p_eoid, ''), '[^A-Za-z0-9]', '', 'g')); n text := upper(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if length(q) < 6 or length(trim(n)) < 3 then return null; end if;
  select em.id into e from public.employees em
   where (upper(regexp_replace(coalesce(em.employee_no, ''), '[^A-Za-z0-9]', '', 'g')) = q
          or exists (select 1 from public.employee_cards c where c.employee_id = em.id and upper(regexp_replace(c.card_no, '[^A-Za-z0-9]', '', 'g')) = q))
     and upper(trim(em.first_name || ' ' || em.last_name)) = trim(n)
   limit 1;
  if e is null then return null; end if;
  if not public.is_admin() and not exists (select 1 from public.employees x where x.id = e and x.profile_id = auth.uid()) then return null; end if;
  return e;
end $$;
revoke execute on function private.reissue_find(text, text) from public;

-- VERIFY (the form's search): the employee's card data when the EOID and the name match
create or replace function public.reissue_lookup(p_eoid text, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid; r jsonb;
begin
  e := private.reissue_find(p_eoid, p_name);
  if e is null then return jsonb_build_object('found', false); end if;
  select jsonb_build_object('found', true, 'employee_id', em.id, 'name', upper(trim(em.first_name || ' ' || em.last_name)), 'employee_no', em.employee_no,
           'position', em.position, 'card_no', c.card_no, 'card_status', c.status, 'valid_until', c.valid_until,
           'pending', exists (select 1 from public.card_reissue_requests q where q.employee_id = em.id and q.status in ('pending', 'approved')))
    into r
    from public.employees em left join lateral (select * from public.employee_cards x where x.employee_id = em.id order by x.issued_at desc limit 1) c on true
   where em.id = e;
  return r;
end $$;
grant execute on function public.reissue_lookup(text, text) to authenticated;

-- SUBMIT: the application; the active card goes ON HOLD at once
create or replace function public.reissue_apply(p_eoid text, p_name text, p_reason text, p_details text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e uuid; c public.employee_cards; me text; ref text; rid uuid; adm uuid;
begin
  e := private.reissue_find(p_eoid, p_name);
  if e is null then raise exception 'The EOID and the name do not match.'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Choose the reason.'; end if;
  if exists (select 1 from public.card_reissue_requests where employee_id = e and status in ('pending', 'approved')) then raise exception 'An application is already open.'; end if;
  select * into c from public.employee_cards where employee_id = e and status = 'active' order by issued_at desc limit 1;
  select full_name into me from public.profiles where id = auth.uid();
  ref := 'RI-' || to_char(current_date, 'YYYY') || '-' || lpad(public.next_counter('RI' || to_char(current_date, 'YYYY'))::text, 4, '0');
  insert into public.card_reissue_requests (ref_no, employee_id, card_id, reason, details, filed_by, filed_by_name)
  values (ref, e, c.id, left(upper(trim(p_reason)), 60), left(trim(coalesce(p_details, '')), 500), auth.uid(), left(coalesce(me, ''), 120))
  returning id into rid;
  if c.id is not null then
    perform set_config('eo.allow_change', 'on', true);
    update public.employee_cards set status = 'blocked', ended_at = now(), ended_note = 'ON HOLD · REISSUE APPLICATION ' || ref,
      steps = coalesce(steps, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('step', 'on_hold', 'at', now(), 'by', coalesce(me, ''), 'note', ref))
     where id = c.id;
    perform set_config('eo.allow_change', '', true);
  end if;
  for adm in select p.id from public.profiles p where p.role = 'admin' and p.status = 'active' loop
    insert into public.notifications (user_id, title, body, link)
    select adm, 'ID card reissue application ' || ref, upper(trim(em.first_name || ' ' || em.last_name)) || ' · ' || upper(trim(p_reason)) || ' · waiting for your review', 'employee/' || em.id
      from public.employees em where em.id = e;
  end loop;
  return jsonb_build_object('ok', true, 'ref_no', ref, 'card_no', c.card_no);
end $$;
grant execute on function public.reissue_apply(text, text, text, text) to authenticated;

-- REVIEW (the Director): approve = the old card REVOKED and a new card may be generated; reject = the card works again
create or replace function public.reissue_decide(p_id uuid, p_action text, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.card_reissue_requests; me text; who uuid;
begin
  if not public.is_admin() then raise exception 'Only the Director.'; end if;
  select * into r from public.card_reissue_requests where id = p_id for update;
  if r.id is null or r.status <> 'pending' then raise exception 'This application is not waiting for review.'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  perform set_config('eo.allow_change', 'on', true);
  if p_action = 'approve' then
    update public.card_reissue_requests set status = 'approved', decided_by_name = me, decided_at = now(), decision_note = left(p_note, 300) where id = r.id;
    if r.card_id is not null then
      update public.employee_cards set status = 'revoked', ended_at = now(), ended_note = 'REVOKED · REISSUE ' || r.ref_no where id = r.card_id;
    end if;
  elsif p_action = 'reject' then
    update public.card_reissue_requests set status = 'rejected', decided_by_name = me, decided_at = now(), decision_note = left(p_note, 300) where id = r.id;
    if r.card_id is not null then
      update public.employee_cards set status = 'active', ended_at = null, ended_note = null where id = r.card_id and status = 'blocked';
    end if;
  else raise exception 'Approve or reject.'; end if;
  perform set_config('eo.allow_change', '', true);
  select profile_id into who from public.employees where id = r.employee_id;
  if who is not null then
    insert into public.notifications (user_id, title, body, link)
    values (who, 'ID card reissue ' || r.ref_no || ' ' || case when p_action = 'approve' then 'APPROVED' else 'NOT APPROVED' end,
            case when p_action = 'approve' then 'Your old card is revoked. A new ID card will be made.' else 'Your card works again.' end, 'profile');
  end if;
  return jsonb_build_object('ok', true, 'status', case when p_action = 'approve' then 'approved' else 'rejected' end);
end $$;
revoke execute on function public.reissue_decide(uuid, text, text) from public, anon;
grant execute on function public.reissue_decide(uuid, text, text) to authenticated;

-- GENERATE NEW ID: an employee who had a card needs an APPROVED reissue application (or an expired card); it is used once
create or replace function private.reissue_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare q uuid;
begin
  if exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id) then
    select id into q from public.card_reissue_requests where employee_id = new.employee_id and status = 'approved' and new_card_id is null order by decided_at desc limit 1;
    if q is null and not exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id and x.valid_until < current_date) then
      raise exception 'A new card needs an APPROVED reissue application first.';
    end if;
    if q is not null then update public.card_reissue_requests set status = 'done', new_card_id = new.id where id = q; end if;
  end if;
  return new;
end $$;
drop trigger if exists reissue_gate on public.employee_cards;
create trigger reissue_gate before insert on public.employee_cards for each row execute function private.reissue_gate();

notify pgrst, 'reload schema';

select '196 OK - ID card reissue application' as result;
