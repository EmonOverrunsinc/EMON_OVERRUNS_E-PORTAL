-- 3.99.861: CANCEL FIRST, THEN REAPPLY; FREEZE IS TEMPORARY; A BLOCK IS A RECORD WITH A REASON AND PROOF.
--   ACTIVE CARD  no new application and no reissue: the card is cancelled first, then Reapply.
--   FREEZE       temporary: card, sign in and applications stop; Unfreeze brings everything back.
--   BLOCK        a record (BL no) with the reason, what was done and the proof. The Director's approval applies it at once:
--                the card is cancelled for good, no sign in, no application. After Unblock the employee must reapply.
-- The record stays, also after the Unblock. Needs 172, 318, 340, 344 and 346. Safe to run again.

create table if not exists public.block_records (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  src text not null check (src in ('employee', 'customer')),
  src_id uuid not null,
  person text not null,
  reason text not null,
  details text not null,
  status text not null default 'waiting' check (status in ('waiting', 'applied', 'rejected', 'lifted')),
  card_no text,
  filed_by uuid,
  filed_by_name text,
  created_at timestamptz not null default now(),
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  lifted_by_name text,
  lifted_at timestamptz,
  lift_note text
);
create unique index if not exists block_records_open on public.block_records (src, src_id) where status in ('waiting', 'applied');
create index if not exists block_records_person on public.block_records (src, src_id, created_at desc);
alter table public.block_records enable row level security;
revoke all on public.block_records from public, anon, authenticated; -- only through the functions here
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.block_records;
    create policy "approved device only" on public.block_records as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
  if to_regprocedure('private.ledger_keep()') is not null then
    drop trigger if exists zz_ledger_keep on public.block_records;
    create trigger zz_ledger_keep after delete on public.block_records for each row execute function private.ledger_keep();
  end if;
  if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if;
end $$;

-- ---------- the proof: files of the record, seen by those who open the employees ----------
do $$ declare d text; g text; f text; begin
  select pg_get_constraintdef(c.oid) into d from pg_constraint c where c.conrelid = 'public.attachments'::regclass and c.conname = 'attachments_owner_type_check';
  if d is null then raise exception 'The rule of the uploaded files is different on this server: send this message to Claude'; end if;
  if position('''block''' in d) = 0 then
    g := replace(d, '''outlet_expense''::text', '''outlet_expense''::text, ''block''::text');
    if g = d then raise exception 'The rule of the uploaded files is different on this server: send this message to Claude'; end if;
    execute 'alter table public.attachments drop constraint attachments_owner_type_check';
    execute 'alter table public.attachments add constraint attachments_owner_type_check ' || g;
  end if;
  f := replace(pg_get_functiondef('public.can_see_kind(text)'::regprocedure), chr(13), '');
  if position('when ''block''' in f) = 0 then
    g := replace(f, 'when ''outlet_expense'' then public.has_module(''outlets'')', 'when ''outlet_expense'' then public.has_module(''outlets'')
    when ''block'' then public.has_module(''employees'')');
    if g = f then raise exception 'can_see_kind is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;

-- ---------- 1. file a block: waits for the Director ----------
-- each kind of person has its own three functions: private.block_person_<src> (may be blocked: name and card), block_apply_<src>, block_lift_<src>
create or replace function private.block_person_employee(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.employees;
begin
  if not coalesce(public.has_module('employees'), false) then raise exception 'Only the office can do this.' using errcode = '42501'; end if;
  select * into e from public.employees where id = p_id for update;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.profile_id = auth.uid() then raise exception 'You cannot block yourself.'; end if;
  if e.status = 'terminated' then raise exception 'This employee is terminated and already on the blacklist.'; end if;
  return jsonb_build_object('person', upper(public.person_name(e.first_name, e.middle_name, e.last_name)),
    'card_no', (select c.card_no from public.employee_cards c where c.employee_id = p_id and c.status = 'active' order by c.issued_at desc limit 1));
end $$;

create or replace function public.block_file(p_src text, p_id uuid, p_reason text, p_details text) returns uuid
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare who jsonb; b public.block_records; ym text := to_char(current_date, 'YYYYMM'); adm uuid;
begin
  if not coalesce(public.is_staff(), false) then raise exception 'Only the office can do this.' using errcode = '42501'; end if;
  if p_src is null or p_src not in ('employee', 'customer') or to_regprocedure('private.block_person_' || p_src || '(uuid)') is null then raise exception 'Only employees for now.'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Choose the reason.'; end if;
  if length(btrim(coalesce(p_details, ''))) < 10 then raise exception 'Write what happened.'; end if;
  execute format('select private.block_person_%s($1)', p_src) into who using p_id;
  select * into b from public.block_records where src = p_src and src_id = p_id and status in ('waiting', 'applied');
  if b.id is not null then raise exception '% is already open for this person.', b.no; end if;
  insert into public.block_records (no, src, src_id, person, reason, details, card_no, filed_by, filed_by_name)
  values ('BL-' || ym || '-' || lpad(public.next_counter('BL' || ym)::text, 3, '0'), p_src, p_id, left(who ->> 'person', 160),
    left(upper(btrim(p_reason)), 80), left(btrim(p_details), 2000), who ->> 'card_no', auth.uid(), private.my_name())
  returning * into b;
  if not coalesce(public.is_admin(), false) then
    for adm in select p.id from public.profiles p where p.role = 'admin' and p.status = 'active' loop
      perform public.notify_user(adm, 'Block request ' || b.no, b.person || ' · ' || b.reason, 'requests');
    end loop;
  end if;
  return b.id;
end $$;

-- ---------- 2. applied to an employee, and lifted again ----------
create or replace function private.block_apply_employee(p_block public.block_records) returns void
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare e public.employees; a record; me text := private.my_name(); mark text := 'BLOCKED · ' || p_block.no;
begin
  select * into e from public.employees where id = p_block.src_id for update;
  if e.id is null then raise exception 'Employee not found.'; end if;
  if e.profile_id = auth.uid() then raise exception 'You cannot block yourself.'; end if;
  if e.status = 'terminated' then raise exception 'This employee is terminated and already on the blacklist.'; end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.card_reissue_requests set status = 'rejected', decided_by_name = me, decided_at = now(), decision_note = mark where employee_id = e.id and status in ('pending', 'approved');
  for a in select x.id, x.bill_id from public.employee_applications x join private.application_rows(e.id) r on r.id = x.id where x.cancelled_at is null and (x.card_id is null or not r.finished) loop
    update public.employee_applications set cancelled_at = now(), cancelled_by_name = me, cancel_note = mark where id = a.id;
    update public.collection_vouchers set pay_by = current_date - 1 where id = a.bill_id and status = 'unpaid';
  end loop;
  update public.employee_cards set status = 'blacklisted', ended_at = now(), ended_by_name = me, ended_note = mark where employee_id = e.id and status in ('active', 'blocked');
  -- the sign in stops as with a freeze (a frozen employee keeps the status from before the freeze)
  update public.employees set frozen_prev_status = case when e.frozen_at is null then e.status else e.frozen_prev_status end,
    frozen_at = now(), frozen_by_name = me, frozen_note = mark, status = 'inactive' where id = e.id;
  update public.profiles set status = 'disabled' where id = e.profile_id;
  delete from auth.sessions where user_id = e.profile_id;
  perform set_config('eo.allow_change', '', true);
end $$;

create or replace function private.block_lift_employee(p_block public.block_records) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('eo.allow_change', 'on', true);
  -- the old card never comes back: CANCELLED, so the employee reapplies
  update public.employee_cards set status = 'cancelled' where employee_id = p_block.src_id and status = 'blacklisted' and ended_note = 'BLOCKED · ' || p_block.no;
  perform set_config('eo.allow_change', '', true);
  if exists (select 1 from public.employees where id = p_block.src_id and frozen_at is not null) then perform public.unfreeze_employee(p_block.src_id); end if;
end $$;

-- ---------- 3. the Director decides: approve (applied at once), reject, unblock ----------
create or replace function public.block_decide(p_id uuid, p_action text, p_note text default null, p_pin text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b public.block_records; v jsonb; why text := nullif(left(btrim(coalesce(p_note, '')), 300), ''); me text := private.my_name();
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  if p_action is null or p_action not in ('approve', 'reject', 'unblock') then raise exception 'Approve, reject or unblock.'; end if;
  select * into b from public.block_records where id = p_id for update;
  if b.id is null or b.status <> (case when p_action = 'unblock' then 'applied' else 'waiting' end) then
    return jsonb_build_object('ok', false, 'gone', true, 'why', 'This record is already decided.'); end if;
  if p_action = 'approve' and not exists (select 1 from public.attachments f where f.owner_type = 'block' and f.owner_id = b.id) then
    return jsonb_build_object('ok', false, 'why', 'Add the proof first.'); end if;
  if p_action = 'unblock' and why is null then return jsonb_build_object('ok', false, 'why', 'Write why it is unblocked.'); end if;
  if p_action <> 'reject' then
    v := private.approve_check(auth.uid(), p_pin);
    if not coalesce((v ->> 'ok')::boolean, false) then return jsonb_build_object('ok', false, 'why', v ->> 'why'); end if;
  end if;
  if p_action = 'unblock' then
    update public.block_records set status = 'lifted', lifted_at = now(), lifted_by_name = me, lift_note = why where id = b.id;
    execute format('select private.block_lift_%s($1)', b.src) using b;
  else
    update public.block_records set status = case p_action when 'approve' then 'applied' else 'rejected' end, decided_at = now(), decided_by_name = me, decision_note = why where id = b.id;
    if p_action = 'approve' then execute format('select private.block_apply_%s($1)', b.src) using b; end if;
    if b.filed_by is distinct from auth.uid() then
      perform public.notify_user(b.filed_by, 'Block request ' || b.no || case p_action when 'approve' then ' APPROVED' else ' NOT APPROVED' end, concat_ws(' · ', b.person, why), b.src || '/' || b.src_id);
    end if;
  end if;
  update public.notifications n set is_read = true where n.title = 'Block request ' || b.no and n.user_id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;

-- the records: all of them (the Director), or those of one employee (the office)
create or replace function public.block_list(p_person uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (coalesce(public.is_admin(), false) or (p_person is not null and coalesce(public.is_staff(), false) and coalesce(public.has_module('employees'), false))) then
    raise exception 'Only the Director.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(b) - 'filed_by' || jsonb_build_object('files', (select count(*) from public.attachments f where f.owner_type = 'block' and f.owner_id = b.id)) order by b.created_at desc), '[]')
    from (select * from public.block_records x where (p_person is null or x.src_id = p_person) and (coalesce(public.is_admin(), false) or x.src = 'employee') order by (x.status = 'waiting') desc, x.created_at desc limit 300) b);
end $$;

-- ---------- 4. Unfreeze: easy, but never a way around a block; a terminated employee stays terminated ----------
create or replace function public.unfreeze_employee(p_employee uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.employees; n text;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director can unfreeze an employee.'; end if;
  select * into e from public.employees where id = p_employee for update;
  if e.id is null or e.frozen_at is null then raise exception 'This employee is not frozen.'; end if;
  select b.no into n from public.block_records b where b.src = 'employee' and b.src_id = p_employee and b.status = 'applied';
  if n is not null then raise exception 'This employee is blocked (%). Unblock first.', n; end if;
  perform public.allow_record_change();
  update public.employees set frozen_at = null, frozen_by_name = null, frozen_note = null,
    status = case when e.status = 'terminated' then e.status else coalesce(nullif(frozen_prev_status, 'inactive'), 'active') end, frozen_prev_status = null where id = p_employee;
  if e.status <> 'terminated' then update public.profiles set status = 'active' where id = e.profile_id; end if;
end $$;

-- ---------- 5. frozen or blocked: nothing goes on ----------
create or replace function private.frozen_stop() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who uuid := case when tg_table_name = 'employees' then (to_jsonb(new) ->> 'id')::uuid else (to_jsonb(new) ->> 'employee_id')::uuid end; n text; no text;
begin
  if (tg_table_name = 'employees' and (to_jsonb(new) ->> 'frozen_at') is not null) or (tg_table_name <> 'employees' and exists (select 1 from public.employees e where e.id = who and e.frozen_at is not null)) then
    select b.no into n from public.block_records b where b.src = 'employee' and b.src_id = who and b.status = 'applied';
    if n is not null then raise exception 'This employee is blocked (%). Unblock first.', n; end if;
    raise exception 'This employee is frozen. Unfreeze first.';
  end if;
  if tg_table_name = 'card_reissue_requests' and coalesce(to_jsonb(new) ->> 'kind', 'reissue') = 'reissue' then
    select c.card_no into no from public.employee_cards c where c.employee_id = who and c.status = 'active' and c.valid_until >= (now() at time zone 'Asia/Manila')::date limit 1;
    if no is not null then raise exception 'Card % is still in use. Cancel it first, then reapply.', no; end if;
  end if;
  return new;
end $$;
drop trigger if exists ab_frozen_stop on public.employees;
create trigger ab_frozen_stop before update of status on public.employees for each row when (old.status is distinct from new.status and new.status in ('active', 'waiting')) execute function private.frozen_stop();
drop trigger if exists ab_frozen_stop on public.employee_applications;
create trigger ab_frozen_stop before insert on public.employee_applications for each row execute function private.frozen_stop();
drop trigger if exists ab_frozen_stop_step on public.employee_applications;
create trigger ab_frozen_stop_step before update of bill_id, verified_at, proof_at on public.employee_applications for each row
  when ((new.bill_id is not null and new.bill_id is distinct from old.bill_id) or (new.verified_at is not null and old.verified_at is null) or (new.proof_at is not null and old.proof_at is null)) execute function private.frozen_stop();
drop trigger if exists ab_frozen_stop on public.card_reissue_requests;
create trigger ab_frozen_stop before insert on public.card_reissue_requests for each row execute function private.frozen_stop();
drop trigger if exists ab_frozen_stop on public.employee_cards;
create trigger ab_frozen_stop before insert on public.employee_cards for each row execute function private.frozen_stop();
drop trigger if exists ab_frozen_stop_step on public.employee_cards;
create trigger ab_frozen_stop_step before update of stage on public.employee_cards for each row when (new.stage is distinct from old.stage) execute function private.frozen_stop();

-- ---------- 6. the words of the other places ----------
do $$ declare d text; g text; begin
  d := pg_get_functiondef('public.application_start(uuid,text,int)'::regprocedure);
  if position('Cancel it first, then reapply.' in d) = 0 then
    g := replace(d, 'Renew it, reissue it or cancel it first.', 'Cancel it first, then reapply.');
    if g = d then raise exception 'application_start is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
  -- the card of a blocked employee says BLACKLISTED, not FROZEN
  d := pg_get_functiondef('public.card_state(text)'::regprocedure);
  if position('e.frozen_at is not null and c.status <> ''blacklisted''' in d) = 0 then
    g := replace(d, 'if e.frozen_at is not null then return', 'if e.frozen_at is not null and c.status <> ''blacklisted'' then return');
    if g = d then raise exception 'card_state is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
  d := pg_get_functiondef('public.check_employee_card(text)'::regprocedure);
  if position('e.frozen_at is not null and c.status <> ''blacklisted''' in d) = 0 then
    g := replace(d, 'when e.frozen_at is not null then ''FROZEN''', 'when e.frozen_at is not null and c.status <> ''blacklisted'' then ''FROZEN''');
    if g = d then raise exception 'check_employee_card is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;

create or replace function public.my_access_lock() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('frozen', e.frozen_at is not null, 'at', e.frozen_at, 'note', case when b.no is null then e.frozen_note end, 'blocked', b.no)
  from public.employees e left join public.block_records b on b.src = 'employee' and b.src_id = e.id and b.status = 'applied' where e.profile_id = auth.uid() limit 1;
$$;

revoke execute on function private.block_person_employee(uuid), private.block_apply_employee(public.block_records), private.block_lift_employee(public.block_records), private.frozen_stop() from public, anon, authenticated;
revoke execute on function public.block_file(text, uuid, text, text), public.block_decide(uuid, text, text, text), public.block_list(uuid), public.unfreeze_employee(uuid), public.my_access_lock() from public, anon;
grant execute on function public.block_file(text, uuid, text, text), public.block_decide(uuid, text, text, text), public.block_list(uuid), public.unfreeze_employee(uuid), public.my_access_lock() to authenticated;
notify pgrst, 'reload schema';

select case when to_regprocedure('public.block_decide(uuid,text,text,text)') is not null
    and (select count(*) from pg_trigger where tgname like 'ab_frozen_stop%') = 6
    and position('''block''' in (select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.attachments'::regclass and conname = 'attachments_owner_type_check')) > 0
    and position('Cancel it first, then reapply.' in pg_get_functiondef('public.application_start(uuid,text,int)'::regprocedure)) > 0
  then '351 OK - cancel then reapply, freeze, and block with proof' else 'NOT READY - send this message to Claude' end as result;
