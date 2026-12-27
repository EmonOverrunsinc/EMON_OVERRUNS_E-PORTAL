-- 344 (3.99.848): ONE EMPLOYEE APPLICATION. Asked by EMON HASAN on 2026-12-27.
-- * One application for everything: a new employee, a renewal and a reissue. The same 5 steps for all of them:
--   1 APPLY & PAY · 2 VERIFY & CAPTURE · 3 PROOF · 4 PRINT CARD · 5 RELEASE & ACTIVATE
-- * The step and the status are worked out here, from the bill, the files and the card, so every page shows the same.
-- * The bill is made in step 1 and must be paid before step 2 is finished (before, a card could be released unpaid).
-- * Every employee, card, renewal and reissue saved before gets its application. No saved record is changed.
-- Run it BEFORE the new portal version. Needs 212, 218, 237, 315 and 337. Safe to run again.

do $$ begin
  if to_regprocedure('private.card_fee_items(text,integer)') is null then raise exception 'Run 337_card_types_fees.sql first, then this file again.'; end if;
end $$;

create table if not exists public.employee_applications (
  id uuid primary key default gen_random_uuid(),
  application_no text not null unique,
  kind text not null default 'new' check (kind in ('new', 'renewal', 'reissue')),
  employee_id uuid not null references public.employees(id) on delete cascade,
  request_id uuid unique references public.card_reissue_requests(id) on delete cascade, -- the renewal or reissue the employee asked for
  card_type text, valid_months int,
  bill_id uuid references public.collection_vouchers(id) on delete set null,
  verified_at timestamptz, verified_by_name text,
  proof_at timestamptz, proof_by_name text,
  card_id uuid unique references public.employee_cards(id) on delete cascade,
  old_card boolean not null default false,  -- the card was made before the 5 steps: it is not stopped by them
  cancelled_at timestamptz, cancelled_by_name text, cancel_note text check (char_length(cancel_note) <= 300),
  created_at timestamptz not null default now(), created_by_name text,
  check ((card_type is null) = (valid_months is null) and (card_type is null or (card_type in ('nfc', 'pvc', 'laminated') and valid_months in (3, 6, 12, 24))))
);
create index if not exists employee_applications_employee on public.employee_applications (employee_id, created_at desc);
create index if not exists employee_applications_bill on public.employee_applications (bill_id);
alter table public.employee_applications enable row level security;
-- read only: every change goes through the functions below
revoke all on public.employee_applications from public, anon, authenticated;
grant select on public.employee_applications to authenticated;
drop policy if exists "applications: director" on public.employee_applications;
create policy "applications: director" on public.employee_applications for select to authenticated using ((select public.is_admin()));
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.employee_applications;
    create policy "approved device only" on public.employee_applications as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
  if to_regprocedure('private.ledger_keep()') is not null then
    drop trigger if exists zz_ledger_keep on public.employee_applications;
    create trigger zz_ledger_keep after delete on public.employee_applications for each row execute function private.ledger_keep();
  end if;
end $$;

-- the uploaded ID of the applicant has its own kind of file
do $$ declare d text; begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conrelid = 'public.attachments'::regclass and conname = 'attachments_kind_check';
  if d is not null and position('''valid_id''' in d) = 0 then
    alter table public.attachments drop constraint attachments_kind_check;
    execute 'alter table public.attachments add constraint attachments_kind_check ' || replace(d, '''requirement''::text', '''requirement''::text, ''valid_id''::text');
  end if;
end $$;

-- ---------- 1. the step (1 to 5) and the status of every application ----------
-- tone: wait = the office does something now, go = on its way, ok = finished, bad = stopped. finished: nothing left to do
create or replace function private.application_rows(p_employee uuid default null, p_id uuid default null)
returns table (id uuid, employee_id uuid, step int, status text, tone text, finished boolean)
language sql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
  select a.id, a.employee_id, s.step, s.status, s.tone, s.tone in ('ok', 'bad')
    from public.employee_applications a
    join public.employees e on e.id = a.employee_id
    left join public.profiles p on p.id = e.profile_id
    left join public.card_reissue_requests q on q.id = a.request_id
    left join public.collection_vouchers v on v.id = a.bill_id
    left join public.employee_cards c on c.id = a.card_id
    cross join lateral (select
      coalesce(e.photo_path, '') <> '' as photo,
      coalesce(p.signature_status = 'approved', false) or coalesce(e.signature_path, '') <> '' as sign,
      exists (select 1 from public.attachments f where f.owner_type = 'employee' and f.owner_id = e.id and f.kind = 'valid_id') as ident) h
    cross join lateral (select * from (values
      (c.id is not null and c.stage = 'active' and c.status = 'active' and c.valid_until < current_date, 5, 'EXPIRED', 'bad'),
      (c.id is not null and c.stage = 'active' and c.status = 'active', 5, 'ACTIVE', 'ok'),
      (c.id is not null and c.status = 'blocked', 5, 'ON HOLD', 'bad'),
      (c.id is not null and c.status = 'replaced', 5, 'REPLACED', 'ok'),
      (c.id is not null and c.status <> 'active', case c.stage when 'generated' then 3 when 'waiting_print' then 4 when 'arrived' then 4 else 5 end,
        case c.status when 'blacklisted' then 'BLACKLISTED' when 'revoked' then 'CARD ENDED' else 'CANCELLED' end, 'bad'),
      (q.status = 'rejected', 1, 'REJECTED', 'bad'),
      (a.cancelled_at is not null, case when a.verified_at is not null then 3 when v.status = 'paid' then 2 else 1 end, 'CANCELLED', 'bad'),
      (e.status = 'terminated', 1, 'CLOSED', 'bad'),
      (c.stage = 'collected', 5, 'READY TO ACTIVATE', 'wait'),
      (c.id is not null and coalesce(c.stage, 'received') = 'received', 5, 'READY TO RELEASE', 'wait'),
      (c.stage in ('waiting_print', 'arrived'), 4, 'PRINTING', 'go'),
      (c.stage = 'generated' and a.proof_at is null, 3, 'PROOF TO APPROVE', 'wait'),
      (c.stage = 'generated', 4, 'READY TO PRINT', 'wait'),
      (q.status = 'pending', 1, 'FOR REVIEW', 'wait'),
      (a.verified_at is not null, 3, 'READY FOR PROOF', 'wait'),
      (v.id is null, 1, 'CHOOSE THE CARD', 'wait'),
      (v.status <> 'paid' and v.pay_by < current_date, 1, 'BILL EXPIRED', 'wait'),
      (v.status <> 'paid', 1, 'WAITING FOR PAYMENT', 'go'),
      (not h.photo, 2, 'PHOTO NEEDED', 'wait'),
      (not h.sign, 2, 'SIGNATURE NEEDED', 'wait'),
      (not h.ident, 2, 'ID NEEDED', 'wait'),
      (true, 2, 'READY TO VERIFY', 'wait')) x(yes, step, status, tone) where x.yes limit 1) s
   where (p_employee is null or a.employee_id = p_employee) and (p_id is null or a.id = p_id);
$$;
revoke execute on function private.application_rows(uuid, uuid) from public;

-- the application an employee has open now
create or replace function private.application_open(p_employee uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select a.id from private.application_rows(p_employee) r join public.employee_applications a on a.id = r.id where not r.finished order by a.created_at desc limit 1;
$$;
revoke execute on function private.application_open(uuid) from public;

create or replace function private.my_name() returns text
language sql stable security definer set search_path = '' as $$ select left(p.full_name, 120) from public.profiles p where p.id = auth.uid() $$;
revoke execute on function private.my_name() from public;

-- the list of the office (p_id: only that one, p_employee: only of that employee)
create or replace function public.application_list(p_id uuid default null, p_employee uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'no', a.application_no, 'kind', a.kind, 'employee_id', e.id, 'employee_no', e.employee_no,
      'name', upper(concat_ws(' ', nullif(btrim(e.first_name), ''), nullif(btrim(e.middle_name), ''), nullif(btrim(e.last_name), ''))),
      'position', e.position, 'office', e.work_location, 'photo_path', e.photo_path, 'step', r.step, 'status', r.status, 'tone', r.tone, 'finished', r.finished,
      'card_type', coalesce(a.card_type, c.card_type), 'valid_months', coalesce(a.valid_months, c.valid_months), 'card_id', c.id, 'card_no', c.card_no, 'valid_until', c.valid_until,
      'request_id', a.request_id, 'reason', case when a.kind = 'reissue' then q.reason end,
      'bill', case when v.id is not null then jsonb_build_object('id', v.id, 'no', v.cv_no, 'amount', v.amount, 'status', v.status, 'pay_by', v.pay_by, 'paid_on', case when v.status = 'paid' then v.cv_date end) end,
      'created_at', a.created_at, 'created_by', a.created_by_name, 'verified_at', a.verified_at, 'verified_by', a.verified_by_name, 'proof_at', a.proof_at, 'proof_by', a.proof_by_name,
      'printing_at', c.printing_at, 'received_at', c.received_at, 'collected_at', c.collected_at, 'activated_at', c.activated_at, 'activated_by', c.activated_by_name,
      'cancelled_at', a.cancelled_at, 'cancelled_by', a.cancelled_by_name, 'cancel_note', coalesce(a.cancel_note, case when q.status = 'rejected' then q.decision_note end), 'old_card', a.old_card)
      order by r.finished, a.created_at desc), '[]'::jsonb)
    from private.application_rows(p_employee, p_id) r
    join public.employee_applications a on a.id = r.id
    join public.employees e on e.id = a.employee_id
    left join public.employee_cards c on c.id = a.card_id
    left join public.card_reissue_requests q on q.id = a.request_id
    left join public.collection_vouchers v on v.id = a.bill_id);
end $$;
revoke execute on function public.application_list(uuid, uuid) from public, anon;
grant execute on function public.application_list(uuid, uuid) to authenticated;

-- the employee's own application, for My Profile: only the step and the status
create or replace function public.my_application() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('no', a.application_no, 'kind', a.kind, 'step', r.step, 'status', r.status, 'tone', r.tone, 'finished', r.finished)
    from public.employees e cross join lateral private.application_rows(e.id) r join public.employee_applications a on a.id = r.id
   where e.profile_id = auth.uid() and public.is_active() order by a.created_at desc limit 1;
$$;
revoke execute on function public.my_application() from public, anon;
grant execute on function public.my_application() to authenticated;

-- ---------- 2. every new employee, renewal, reissue and card has its application by itself ----------
create or replace function private.application_of_employee() returns trigger
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
begin
  if new.status <> 'terminated' then
    insert into public.employee_applications (application_no, kind, employee_id, created_by_name) values (private.eoid_app_no(current_date), 'new', new.id, private.my_name());
  end if;
  return null;
end $$;
revoke execute on function private.application_of_employee() from public;
drop trigger if exists zy_application on public.employees;
create trigger zy_application after insert on public.employees for each row execute function private.application_of_employee();

create or replace function private.application_of_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o uuid := private.application_open(new.employee_id);
begin
  if exists (select 1 from public.employee_applications a where a.id = o and a.card_id is null) then raise exception 'An application is already open.'; end if;
  insert into public.employee_applications (application_no, kind, employee_id, request_id, created_at, created_by_name)
  values (new.ref_no, coalesce(new.kind, 'reissue'), new.employee_id, new.id, coalesce(new.filed_at, now()), new.filed_by_name);
  return null;
end $$;
revoke execute on function private.application_of_request() from public;
drop trigger if exists zy_application on public.card_reissue_requests;
create trigger zy_application after insert on public.card_reissue_requests for each row execute function private.application_of_request();

-- a new card takes the number of its application. A card before it: a verified application, an approved request, an expired
-- card or a cancelled card opens the way (as in 237)
create or replace function private.reissue_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare q public.card_reissue_requests; prev public.employee_cards; a public.employee_applications;
begin
  select * into a from public.employee_applications where id = private.application_open(new.employee_id) and card_id is null;
  if exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id) then
    select * into q from public.card_reissue_requests where employee_id = new.employee_id and status = 'approved' and new_card_id is null order by decided_at desc limit 1;
    select * into prev from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id and coalesce(x.ended_note, '') <> 'MADE BY MISTAKE · UNDONE'
     order by x.issued_at desc limit 1;
    if prev.id is not null and q.id is null and prev.status <> 'cancelled' and a.verified_at is null
       and not exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id and x.valid_until < current_date) then
      raise exception 'A new card needs an APPROVED reissue application, or cancel the card first.';
    end if;
    if q.id is not null then update public.card_reissue_requests set status = 'done', new_card_id = new.id where id = q.id; end if;
  end if;
  if new.application_no is null then new.application_no := coalesce(a.application_no, q.ref_no, private.eoid_app_no((coalesce(new.issued_at, now()) at time zone 'Asia/Manila')::date)); end if;
  return new;
end $$;

create or replace function private.application_of_card() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.employee_applications set card_id = new.id where application_no = new.application_no and employee_id = new.employee_id and card_id is null;
  if not found then
    insert into public.employee_applications (application_no, kind, employee_id, card_id, old_card, verified_at, created_at, created_by_name)
    values (new.application_no, case when exists (select 1 from public.employee_cards x where x.employee_id = new.employee_id and x.id <> new.id) then 'reissue' else 'new' end,
      new.employee_id, new.id, true, now(), coalesce(new.issued_at, now()), new.issued_by_name)
    on conflict (application_no) do nothing;
  end if;
  return null;
end $$;
revoke execute on function private.application_of_card() from public;
drop trigger if exists zy_application on public.employee_cards;
create trigger zy_application after insert on public.employee_cards for each row execute function private.application_of_card();

-- ---------- 3. the steps ----------
-- STEP 1: the card type and how long it is valid make the bill (30 days). Again on an unpaid bill: the new choice, or 30 more days
create or replace function public.application_start(p_employee uuid, p_type text, p_months int) returns uuid
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare e public.employees; a public.employee_applications; v public.collection_vouchers; c public.employee_cards; q text; lines jsonb; cv uuid; me text := private.my_name(); ym text := to_char(current_date, 'YYYYMM');
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  if p_type is null or p_type not in ('nfc', 'pvc', 'laminated') or p_months is null or p_months not in (3, 6, 12, 24) then raise exception 'Choose the card type and how long the card is valid.'; end if;
  select * into e from public.employees where id = p_employee for update;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.status = 'terminated' then raise exception 'A terminated employee cannot get an ID card.'; end if;
  select * into a from public.employee_applications where id = private.application_open(p_employee);
  if a.card_id is not null then raise exception 'Application % already has its card.', a.application_no; end if;
  if a.id is null then
    select * into c from public.employee_cards where employee_id = p_employee and status = 'active' and coalesce(valid_until, current_date) >= current_date limit 1;
    if c.id is not null then raise exception 'Card % is still in use. Renew it, reissue it or cancel it first.', c.card_no; end if;
    select * into c from public.employee_cards where employee_id = p_employee and coalesce(ended_note, '') <> 'MADE BY MISTAKE · UNDONE' order by issued_at desc limit 1;
    insert into public.employee_applications (application_no, kind, employee_id, created_by_name)
    values (private.eoid_app_no(current_date), case when c.id is null then 'new' when c.status = 'active' then 'renewal' else 'reissue' end, p_employee, me) returning * into a;
  end if;
  if a.request_id is not null then
    select status into q from public.card_reissue_requests where id = a.request_id;
    if q = 'pending' then raise exception 'Review application % in Requests first.', a.application_no; end if;
  end if;
  select * into v from public.collection_vouchers where id = a.bill_id;
  if v.status = 'paid' then raise exception 'Bill % is already paid.', v.cv_no; end if;
  if v.id is not null and a.card_type = p_type and a.valid_months = p_months then -- the same choice: only its days
    update public.collection_vouchers set pay_by = current_date + 30 where id = v.id and pay_by < current_date;
    return a.id;
  end if;
  lines := private.card_fee_items(p_type, p_months);
  insert into public.collection_vouchers (cv_no, cv_date, issued_on, pay_by, received_from, amount, method, note, items, status, employee_id, payer_no, created_by, created_by_name)
  values ('CV-' || ym || '-' || lpad(public.next_counter('CV' || ym)::text, 3, '0'), current_date, current_date, current_date + 30,
          left(upper(public.person_name(e.first_name, e.middle_name, e.last_name)), 120), (select sum((x ->> 'amount')::numeric) from jsonb_array_elements(lines) x), 'cash',
          left('EMPLOYEE ID CARD FEE · ' || a.application_no || ' · ' || coalesce(e.employee_no, ''), 300), lines, 'unpaid', e.id, e.employee_no, auth.uid(), coalesce(me, ''))
  returning id into cv;
  if v.id is not null then update public.collection_vouchers set pay_by = current_date - 1 where id = v.id; end if; -- the bill of the first choice ends
  update public.employee_applications set card_type = p_type, valid_months = p_months, bill_id = cv where id = a.id;
  return a.id;
end $$;
revoke execute on function public.application_start(uuid, text, int) from public, anon;
grant execute on function public.application_start(uuid, text, int) to authenticated;

-- STEP 2: the bill is paid, the photo, signature and ID are there: VERIFIED. A new employee is approved with it
create or replace function public.application_verify(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.employee_applications; e public.employees; r record;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into a from public.employee_applications where id = p_id for update;
  if a.id is null then raise exception 'Application not found.'; end if;
  select * into r from private.application_rows(null, p_id);
  if r.status <> 'READY TO VERIFY' then raise exception 'Application % is at: %.', a.application_no, r.status; end if;
  select * into e from public.employees where id = a.employee_id;
  if coalesce(btrim(e.first_name), '') = '' or coalesce(btrim(e.last_name), '') = '' or coalesce(btrim(e.position), '') = '' then raise exception 'Complete the employee''s name and position first.'; end if;
  if e.approval_status = 'pending' then perform public.approve_employee(e.id); end if;
  update public.employee_applications set verified_at = now(), verified_by_name = private.my_name() where id = a.id;
end $$;
revoke execute on function public.application_verify(uuid) from public, anon;
grant execute on function public.application_verify(uuid) to authenticated;

-- STEP 3: the card is made with the type, the months and the bill of the application; its picture is the PROOF
create or replace function public.application_generate(p_id uuid) returns uuid
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare a public.employee_applications; r record; c public.employee_cards; first boolean;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into a from public.employee_applications where id = p_id for update;
  if a.id is null then raise exception 'Application not found.'; end if;
  select * into r from private.application_rows(null, p_id);
  if r.status <> 'READY FOR PROOF' or a.card_type is null then raise exception 'Application % is at: %.', a.application_no, r.status; end if;
  if a.kind <> 'renewal' then -- a renewal: the old card works until this one replaces it
    select * into c from public.employee_cards where employee_id = a.employee_id and status = 'active' and coalesce(valid_until, current_date) >= current_date limit 1;
    if c.id is not null then raise exception 'Card % is still in use. Cancel it first.', c.card_no; end if;
  end if;
  first := not exists (select 1 from public.employee_cards where employee_id = a.employee_id and coalesce(ended_note, '') <> 'MADE BY MISTAKE · UNDONE');
  c := private.issue_card(a.employee_id, auth.uid());
  perform set_config('eo.allow_change', 'on', true);
  update public.employee_cards set stage = 'generated', valid_until = (current_date + make_interval(months => a.valid_months))::date, card_type = a.card_type, valid_months = a.valid_months,
         fee_method = 'cash', fee_cv_id = a.bill_id,
         steps = jsonb_build_array(jsonb_build_object('step', 'generated', 'at', now(), 'by', private.my_name(), 'note',
           case when first then 'FIRST CARD' when a.kind = 'renewal' then 'RENEWAL' else 'REISSUE' end || ' · '
           || case a.valid_months when 12 then '1 YEAR' when 24 then '2 YEARS' else a.valid_months || ' MONTHS' end || ' VALID'))
   where id = c.id;
  perform set_config('eo.allow_change', '', true);
  update public.employee_applications set card_id = c.id, proof_at = null, proof_by_name = null where id = a.id;
  return c.id;
end $$;
revoke execute on function public.application_generate(uuid) from public, anon;
grant execute on function public.application_generate(uuid) to authenticated;

create or replace function public.application_proof_ok(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  perform 1 from public.employee_applications where id = p_id for update;
  select * into r from private.application_rows(null, p_id);
  if r.status is distinct from 'PROOF TO APPROVE' then raise exception 'This application is at: %.', coalesce(r.status, 'not found'); end if;
  update public.employee_applications set proof_at = now(), proof_by_name = private.my_name() where id = p_id;
end $$;
revoke execute on function public.application_proof_ok(uuid) from public, anon;
grant execute on function public.application_proof_ok(uuid) to authenticated;

-- a detail printed on the card changes before the printing: the proof is approved again
create or replace function private.application_proof_again() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.employee_applications a set proof_at = null, proof_by_name = null from public.employee_cards c
   where a.employee_id = new.id and a.proof_at is not null and c.id = a.card_id and c.status = 'active' and c.stage = 'generated';
  return null;
end $$;
revoke execute on function private.application_proof_again() from public;
drop trigger if exists zy_proof_again on public.employees;
create trigger zy_proof_again after update on public.employees for each row
  when ((old.first_name, old.middle_name, old.last_name, old.position, old.photo_path, old.signature_path, old.blood_group)
     is distinct from (new.first_name, new.middle_name, new.last_name, new.position, new.photo_path, new.signature_path, new.blood_group))
  execute function private.application_proof_again();

-- STEP 4: no printing before the proof is approved
create or replace function private.application_print_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.employee_applications a where a.card_id = new.id and not a.old_card and a.proof_at is null) then raise exception 'Approve the proof first.'; end if;
  return new;
end $$;
revoke execute on function private.application_print_gate() from public;
drop trigger if exists application_print_gate on public.employee_cards;
create trigger application_print_gate before update of stage on public.employee_cards for each row
  when (old.stage = 'generated' and new.stage = 'waiting_print') execute function private.application_print_gate();

-- CANCEL: only before the printing. The unpaid bill ends; a paid bill stays paid
create or replace function public.application_cancel(p_id uuid, p_note text default null) returns void
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare a public.employee_applications; r record; c public.employee_cards; me text := private.my_name(); why text := left(nullif(btrim(coalesce(p_note, '')), ''), 300);
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  select * into a from public.employee_applications where id = p_id for update;
  if a.id is null then raise exception 'Application not found.'; end if;
  select * into r from private.application_rows(null, p_id);
  if r.finished then raise exception 'This application is already closed.'; end if;
  if r.status = 'FOR REVIEW' then raise exception 'Reject application % in Requests.', a.application_no; end if;
  select * into c from public.employee_cards where id = a.card_id;
  if c.id is not null and coalesce(c.stage, '') <> 'generated' then raise exception 'Card % is already sent to printing. Cancel the card instead.', c.card_no; end if;
  if c.id is not null then perform public.end_employee_card(c.id, 'cancelled', why); end if;
  update public.collection_vouchers set pay_by = current_date - 1 where id = a.bill_id and status = 'unpaid';
  update public.employee_applications set cancelled_at = now(), cancelled_by_name = me, cancel_note = why where id = a.id;
  if a.request_id is not null then
    perform set_config('eo.allow_change', 'on', true);
    update public.card_reissue_requests set status = 'rejected', decision_note = coalesce(why, 'CANCELLED') where id = a.request_id and status = 'approved';
    perform set_config('eo.allow_change', '', true);
  end if;
end $$;
revoke execute on function public.application_cancel(uuid, text) from public, anon;
grant execute on function public.application_cancel(uuid, text) to authenticated;

-- the bill of an application is locked like the bill of a card
do $$ declare f text; begin
  f := replace(pg_get_functiondef('public.card_fee_lock()'::regprocedure), chr(13), '');
  if position('employee_applications' in f) = 0 then
    if position('if exists (select 1 from public.employee_cards c where c.fee_cv_id = old.id) then' in f) = 0 then raise exception 'card_fee_lock is not the expected one: send this message to Claude.'; end if;
    -- the function runs as the person who saves: the check of the application needs its own right
    f := replace(f, 'if exists (select 1 from public.employee_cards c where c.fee_cv_id = old.id) then',
      'if exists (select 1 from public.employee_cards c where c.fee_cv_id = old.id) or exists (select 1 from public.employee_applications a where a.bill_id = old.id) then');
    f := replace(f, E' SET search_path TO ''''', E' SECURITY DEFINER\n SET search_path TO ''''');
    execute f;
  end if;
end $$;

-- ---------- 4. everything saved before gets its application (the saved records stay as they are) ----------
insert into public.employee_applications (application_no, kind, employee_id, request_id, card_id, card_type, valid_months, bill_id, old_card, verified_at, proof_at, created_at, created_by_name)
select c.application_no, coalesce(q.kind, case when row_number() over (partition by c.employee_id order by c.issued_at) = 1 then 'new' else 'reissue' end), c.employee_id, q.id, c.id,
       c.card_type, c.valid_months, c.fee_cv_id, true, c.issued_at, case when coalesce(c.stage, 'old') <> 'generated' then c.issued_at end, coalesce(q.filed_at, c.issued_at), coalesce(q.filed_by_name, c.issued_by_name)
  from public.employee_cards c
  left join lateral (select * from public.card_reissue_requests x where x.new_card_id = c.id order by x.filed_at desc limit 1) q on true
 where c.application_no is not null
on conflict do nothing;

insert into public.employee_applications (application_no, kind, employee_id, request_id, created_at, created_by_name)
select q.ref_no, q.kind, q.employee_id, q.id, q.filed_at, q.filed_by_name from public.card_reissue_requests q where q.status in ('pending', 'approved', 'rejected')
on conflict do nothing;

do $$ declare e record; begin
  for e in select x.id, x.created_at from public.employees x where x.status <> 'terminated' and not exists (select 1 from public.employee_applications a where a.employee_id = x.id) order by x.created_at loop
    insert into public.employee_applications (application_no, kind, employee_id, created_at)
    values (private.eoid_app_no((coalesce(e.created_at, now()) at time zone 'Asia/Manila')::date), 'new', e.id, coalesce(e.created_at, now()));
  end loop;
end $$;

do $$ begin if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if; end $$;
notify pgrst, 'reload schema';

select case when to_regprocedure('public.application_start(uuid,text,integer)') is not null
    and position('employee_applications' in pg_get_functiondef('public.card_fee_lock()'::regprocedure)) > 0
    and not exists (select 1 from public.employee_cards c where c.application_no is not null and not exists (select 1 from public.employee_applications a where a.card_id = c.id))
  then '344 OK - one employee application, 5 steps. Applications: ' || (select count(*) from public.employee_applications) || ', open now: ' || (select count(*) from private.application_rows() where not finished)
  else 'NOT READY - send this message to Claude' end as result;
