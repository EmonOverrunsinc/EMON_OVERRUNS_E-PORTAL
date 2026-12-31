-- =====================================================================
-- 358 (3.99.877): THE POWERS OF THE DIRECTOR AND THE STAFF, BALANCED. EMON HASAN chose "Do both" on 2026-12-31.
-- 1. SALARY: a payslip made by staff waits for the Director. It cannot be paid before he approves it. A rejected payslip is
--    taken away (a copy is kept). A payslip the Director makes, or pays himself, needs nothing more.
--    Staff payslips that are not fully paid now also wait for him once.
-- 2. MONEY: the Director gets a message when staff save a customer payment, a bill payment or a store expense.
-- 3. MORE REQUESTS FOR STAFF: he can tick six more kinds in Login & Access: store sales checks, and in the new area
--    "Orders and Office": purchase orders, deliveries, coverage payments, new uploads and website messages.
--    Nobody decides an own request. Nobody ticked, or nobody ticked at work today: it goes to the Director, as before.
-- Nobody gets a new power by this file: the Director ticks who may approve. Needs 316, 351 and 357. Safe to run again.
-- Run it BEFORE the version 3.99.877 is merged. The last line says "358 OK".
-- =====================================================================
begin;
do $$ begin
  if to_regprocedure('public.request_answer(text,uuid,boolean,text)') is null and to_regprocedure('public.request_answer(text,uuid,boolean,text,text)') is null then raise exception 'Run 316_request_access.sql first, then this file again.'; end if;
  if to_regprocedure('private.order_needs_person()') is null then raise exception 'Run 351_order_needs_person.sql first, then this file again.'; end if;
end $$;

-- ---------- 1. a payslip made by staff waits for the Director ----------
create table if not exists public.salary_checks (
  payslip_id uuid primary key, payslip_no text, employee_id uuid, employee_name text, net_pay numeric(14,2),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected')),
  requested_by uuid, requested_by_name text, created_at timestamptz not null default now(),
  decided_by uuid, decided_by_name text, decided_at timestamptz, decision_note text check (char_length(decision_note) <= 300)
);
create index if not exists salary_checks_waiting on public.salary_checks (created_at) where status = 'waiting';
alter table public.salary_checks enable row level security;
revoke all on public.salary_checks from public, anon, authenticated;
grant select on public.salary_checks to authenticated;
drop policy if exists "salary checks: read" on public.salary_checks; -- who may see the payslip sees if it waits
create policy "salary checks: read" on public.salary_checks for select to authenticated using (exists (select 1 from public.payslips s where s.id = payslip_id));
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.salary_checks;
    create policy "approved device only" on public.salary_checks as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
  if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if;
end $$;

-- a payslip is made only by its form (issue_payslip), not by writing in the table
do $$ declare p record; begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'payslips' and cmd = 'INSERT' and permissive = 'PERMISSIVE' loop
    execute format('drop policy %I on public.payslips', p.policyname); end loop;
end $$;
create policy "payslips: only the Director writes here" on public.payslips for insert to authenticated with check ((select public.is_admin()));

create or replace function private.salary_what(p_slip uuid) returns text
language sql stable security definer set search_path = '' as $$
  select upper(public.person_name(e.first_name, e.middle_name, e.last_name)) || ' · ' || case s.pay_type when 'salary' then 'Salary' when 'advance' then 'Advance' when 'bonus' then 'Bonus' else 'Other pay' end
      || ' · ' || to_char(s.period_month, 'FMMONTH YYYY') || ' · PHP ' || to_char(s.net_pay, 'FM999,999,990.00')
    from public.payslips s join public.employees e on e.id = s.employee_id where s.id = p_slip
$$;
create or replace function private.salary_waits() returns trigger
language plpgsql security definer set search_path = '' as $$
declare me text := (select p.full_name from public.profiles p where p.id = auth.uid());
begin
  if auth.uid() is null or public.is_admin() then return null; end if;
  insert into public.salary_checks (payslip_id, payslip_no, employee_id, employee_name, net_pay, requested_by, requested_by_name)
    select new.id, new.payslip_no, new.employee_id, public.person_name(e.first_name, e.middle_name, e.last_name), new.net_pay, auth.uid(), me from public.employees e where e.id = new.employee_id
    on conflict (payslip_id) do nothing;
  perform public.notify_admins('Salary ' || new.payslip_no || ' to approve', private.salary_what(new.id) || ' · by ' || coalesce(me, 'an employee'), 'requests');
  return null;
end $$;
drop trigger if exists zz_salary_waits on public.payslips;
create trigger zz_salary_waits after insert on public.payslips for each row execute function private.salary_waits();

-- the lists of the pages: a payslip that waits
do $$ declare d text := pg_get_viewdef('public.payslip_balances'::regclass); g text; begin
  if position('salary_checks' in d) > 0 then return; end if;
  g := regexp_replace(d, 'p\.last_paid\s+FROM', 'p.last_paid, exists (select 1 from public.salary_checks k where k.payslip_id = s.id and k.status = ''waiting'') as waiting FROM');
  if g = d then raise exception 'payslip_balances is different on this server. Nothing was changed. Send this message to Claude.'; end if;
  execute 'create or replace view public.payslip_balances with (security_invoker = true) as ' || g;
end $$;

-- the staff payslips that are not fully paid now
insert into public.salary_checks (payslip_id, payslip_no, employee_id, employee_name, net_pay, requested_by, requested_by_name, created_at)
  select b.id, b.payslip_no, b.employee_id, public.person_name(e.first_name, e.middle_name, e.last_name), b.net_pay, s.created_by, s.created_by_name, s.created_at
    from public.payslip_balances b join public.payslips s on s.id = b.id join public.employees e on e.id = b.employee_id
   where b.status <> 'paid' and s.created_by is not null and not exists (select 1 from public.profiles p where p.id = s.created_by and p.role = 'admin')
  on conflict (payslip_id) do nothing;

create or replace function private.salary_decide(p_slip uuid, p_ok boolean, p_note text) returns text
language plpgsql security definer set search_path = '' as $$
declare c public.salary_checks; s public.payslips; me text := (select p.full_name from public.profiles p where p.id = auth.uid()); note text := nullif(left(btrim(coalesce(p_note, '')), 300), ''); who uuid;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director approves a salary.' using errcode = '42501'; end if;
  select * into c from public.salary_checks where payslip_id = p_slip for update;
  if c.payslip_id is null or c.status <> 'waiting' then return 'resolved'; end if;
  select * into s from public.payslips where id = p_slip for update;
  if not p_ok and s.id is not null then
    if exists (select 1 from public.salary_payments x where x.payslip_id = p_slip) then raise exception 'A part of this payslip is paid already. Approve it, or delete the payment first.'; end if;
    perform set_config('eo.allow_change', 'on', true);
    delete from public.payslips where id = p_slip; -- ledger_keep keeps a copy
    perform set_config('eo.allow_change', '', true);
  end if;
  update public.salary_checks set status = case when p_ok then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_by_name = me, decided_at = now(), decision_note = note where payslip_id = p_slip;
  update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now()) where n.title = 'Salary ' || c.payslip_no || ' to approve';
  if c.requested_by is distinct from auth.uid() then
    perform public.notify_user(c.requested_by, 'Salary ' || c.payslip_no || case when p_ok then ' APPROVED' else ' NOT APPROVED' end,
      upper(coalesce(c.employee_name, '')) || ' · PHP ' || to_char(c.net_pay, 'FM999,999,990.00') || case when p_ok then ' · It can be paid now.' else '' end || coalesce(' · ' || note, ''), case when p_ok then 'payslip/' || p_slip else 'payroll' end);
  end if;
  if p_ok then -- now the employee is told, not before
    select e.profile_id into who from public.employees e where e.id = s.employee_id;
    if who is not null then perform public.notify_user(who, 'Payslip ' || s.payslip_no || ' issued', 'Net salary PHP ' || to_char(s.net_pay, 'FM999,999,990.00') || ' for ' || to_char(s.period_month, 'FMMONTH YYYY') || ' (unpaid until it is paid)', 'payslip/' || s.id); end if;
  end if;
  return 'ok';
end $$;

-- ---------- 2. a message to the Director for the money the staff save ----------
create or replace function private.money_saved() returns trigger
language plpgsql security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare j jsonb := to_jsonb(new); me text; t text; b text; l text; n bigint;
begin
  if auth.uid() is null or public.is_admin() then return null; end if;
  me := coalesce((select p.full_name from public.profiles p where p.id = auth.uid()), 'an employee');
  case tg_table_name
    when 'payments_received' then
      t := 'Customer payment ' || coalesce(j ->> 'receipt_no', '') || ' saved'; l := 'payment/' || new.id;
      b := concat_ws(' · ', (select upper(public.person_name(c.first_name, c.middle_name, c.last_name)) from public.customers c where c.id = (j ->> 'customer_id')::uuid), private.php((j ->> 'amount')::numeric), upper(j ->> 'method'), 'by ' || me);
    when 'pay_vouchers' then
      t := 'Bill payment ' || coalesce(j ->> 'voucher_no', '') || ' saved'; l := 'voucher/' || new.id;
      b := concat_ws(' · ', (select c.name from public.pay_companies c where c.id = (j ->> 'company_id')::uuid), private.php((j ->> 'amount_php')::numeric), 'by ' || me);
    when 'supplier_payments' then
      t := 'Bill payment ' || coalesce(j ->> 'payment_no', '') || ' saved'; l := 'billing';
      b := concat_ws(' · ', (select s.account_name from public.suppliers s where s.id = (j ->> 'supplier_id')::uuid), private.php((j ->> 'amount')::numeric), 'by ' || me);
    when 'outlet_expenses' then
      t := coalesce((select o.code from public.outlets o where o.id = (j ->> 'outlet_id')::uuid), 'Store') || ' · Expense saved'; l := 'outlet/' || (j ->> 'outlet_id');
      b := concat_ws(' · ', case j ->> 'kind' when 'cashout' then 'Cash out' when 'deposit' then 'Bank deposit' when 'daily' then 'Daily cost' else initcap(j ->> 'kind') end,
        private.php((j ->> 'amount')::numeric), nullif(j ->> 'payee', ''), 'by ' || me);
      -- the lines of one report come together: one message, not five
      update public.notifications x set body = left(x.body || E'\n' || b, 600)
        where x.title = t and x.link = l and not x.is_read and x.created_at > now() - interval '10 minutes' and x.user_id in (select p.id from public.profiles p where p.role = 'admin' and p.status = 'active');
      get diagnostics n = row_count;
      if n > 0 then return null; end if;
  end case;
  perform public.notify_admins(t, b, l);
  return null;
exception when others then raise warning 'money_saved: %', sqlerrm; return null; -- a message never stops the work
end $$;
do $$ declare t text; begin
  foreach t in array array['payments_received', 'pay_vouchers', 'supplier_payments', 'outlet_expenses'] loop
    execute format('drop trigger if exists zz_money_saved on public.%I', t);
    execute format('create trigger zz_money_saved after insert on public.%I for each row execute function private.money_saved()', t);
  end loop;
end $$;

-- ---------- 3. six more kinds of requests that staff can approve ----------
create or replace function private.request_areas() returns table (area text, area_label text, kind text, label text, n integer)
language sql immutable set search_path = '' as $$
  values ('stores', 'Stores', 'sale_edit', 'Store sales edits', 1), ('stores', 'Stores', 'closure', 'Non-working days of a store', 2), ('stores', 'Stores', 'sale_check', 'Store sales checks', 3),
         ('sales', 'Sales and Payments', 'edit', 'Changes of collection vouchers', 4), ('sales', 'Sales and Payments', 'print', 'Print and download of invoices and payments', 5),
         ('orders', 'Orders and Office', 'customer', 'Customer purchase orders', 6), ('orders', 'Orders and Office', 'delivery', 'Deliveries', 7), ('orders', 'Orders and Office', 'insurance', 'Coverage payments', 8),
         ('orders', 'Orders and Office', 'upload', 'New uploads of customers and invoices', 9), ('orders', 'Orders and Office', 'contact', 'Website messages', 10)
$$;
-- the menu a login needs to look at the record it approves (null: the request shows everything)
create or replace function private.request_menu(p_kind text) returns text
language sql immutable set search_path = '' as $$ select case when p_kind in ('customer', 'delivery', 'insurance') then 'eooffice' when p_kind = 'upload' then 'customers' end $$;
create or replace function private.has_request(p_user uuid, p_kind text, p_outlet uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.request_access a join public.profiles p on p.id = a.profile_id
    where a.profile_id = p_user and p.status = 'active' and p.role in ('staff', 'coadmin') and p_kind = any (a.kinds)
      and (p.role = 'coadmin' or private.request_menu(p_kind) is null or private.request_menu(p_kind) = any (p.modules))
      and (p_outlet is null
        or not exists (select 1 from public.outlet_staff s join public.employees e on e.id = s.employee_id where e.profile_id = p_user)
        or exists (select 1 from public.outlet_staff s join public.employees e on e.id = s.employee_id where e.profile_id = p_user and s.outlet_id = p_outlet)))
$$;

create or replace function private.php_some(n numeric) returns text language sql immutable set search_path = '' as $$ select case when coalesce(n, 0) <> 0 then private.php(n) end $$; -- no line for 0
create or replace function private.open_requests() returns table (kind text, id uuid, at timestamptz, no text, outlet_id uuid, by_id uuid, who text, what text, link text, details jsonb)
language sql stable security definer set search_path = '' set timezone to 'Asia/Manila' as $$
  select 'sale_edit', r.id, r.created_at, r.request_no, r.outlet_id, r.requested_by, r.requested_by_name,
      o.code || ' · Sales of ' || upper(to_char(r.sale_date, 'FMMonth DD YYYY')), 'outlet/' || r.outlet_id,
      jsonb_build_array(jsonb_build_array('Change', private.sale_edit_text(r.changes, r.previous)), jsonb_build_array('Reason', r.reason), jsonb_build_array('ID Card', case when r.scanned then 'VERIFIED' else 'NOT SCANNED' end))
    from public.sale_edits r join public.outlets o on o.id = r.outlet_id where r.status = 'waiting'
  union all select 'closure', c.id, c.created_at, null, c.outlet_id, c.requested_by, c.requested_by_name, o.code || ' · Non-working day ' || upper(to_char(c.day, 'FMMonth DD YYYY')), 'outlet/' || c.outlet_id,
      jsonb_build_array(jsonb_build_array('Reason', c.reason))
    from public.outlet_closures c join public.outlets o on o.id = c.outlet_id where c.status = 'pending'
  union all select 'edit', e.id, e.created_at, e.request_no, null, e.requested_by, e.requested_by_name, 'Change of ' || e.target_label, e.link, jsonb_build_array(jsonb_build_array('Change', e.body))
    from public.edit_requests e where e.status = 'pending'
  union all select 'print', p.id, p.created_at, null, null, p.requested_by, p.requested_by_name, 'Print ' || p.label, 'printreqs', '[]'::jsonb
    from public.print_requests p where p.status = 'pending'
  -- 358
  union all select 'salary', c.payslip_id, c.created_at, s.payslip_no, null, c.requested_by, c.requested_by_name, private.salary_what(s.id), 'payslip/' || s.id,
      jsonb_build_array(jsonb_build_array('Basic pay', private.php_some(s.basic_pay)), jsonb_build_array('Added', private.php_some((coalesce(s.allowances, 0) + coalesce(s.overtime_pay, 0) + coalesce(s.bonus, 0) + coalesce(s.advance_amount, 0)))),
        jsonb_build_array('Deducted', private.php_some((coalesce(s.advance_deduction, 0) + coalesce(s.other_deductions, 0)))), jsonb_build_array('Notes', s.notes),
        jsonb_build_array('Own salary', case when c.requested_by = (select e.profile_id from public.employees e where e.id = s.employee_id) then 'YES, made by the same person' end))
    from public.salary_checks c join public.payslips s on s.id = c.payslip_id where c.status = 'waiting'
  union all select 'sale_check', c.id, c.requested_at, null, s.outlet_id, s.created_by, s.created_by_name, o.code || ' · Sales of ' || upper(to_char(s.sale_date, 'FMMonth DD YYYY')) || ' · ' || private.php(s.total), 'salescheck',
      jsonb_build_array(jsonb_build_array('Cash', private.php(s.cash)), jsonb_build_array('GCash', private.php(s.gcash)), jsonb_build_array('Other', private.php_some(s.maya + s.bank + s.card + s.other)),
        jsonb_build_array('Expenses', private.php_some((select sum(x.amount) from public.outlet_expenses x where x.outlet_id = s.outlet_id and x.exp_date = s.sale_date and x.kind not in ('cashout', 'deposit')))),
        jsonb_build_array('Cash out', private.php_some((select sum(x.amount) from public.outlet_expenses x where x.outlet_id = s.outlet_id and x.exp_date = s.sale_date and x.kind in ('cashout', 'deposit')))),
        jsonb_build_array('Pcs', s.pcs_sold), jsonb_build_array('Note', s.note), jsonb_build_array('Changed', case when c.changed then 'YES' end))
    from public.sales_checks c join public.outlet_sales s on s.id = c.sale_id join public.outlets o on o.id = s.outlet_id where c.status = 'waiting'
  union all select 'customer', o.id, o.created_at, o.order_no, null, o.created_by, o.created_by_name, upper(public.person_name(c.first_name, c.middle_name, c.last_name)) || ' · ' || private.php(o.total_amount), 'custorder/' || o.id,
      jsonb_build_array(jsonb_build_array('Boxes', o.total_boxes), jsonb_build_array('Pcs', o.total_pcs), jsonb_build_array('Terms', o.payment_terms), jsonb_build_array('Note', o.note))
    from public.customer_orders o join public.customers c on c.id = o.customer_id where o.status = 'pending'
  union all select 'delivery', o.id, o.delivery_request_at, o.order_no, null,
      coalesce((select a.profile_id from public.order_assignees a where a.order_id = o.id and o.delivery_request_by like 'DELIVERED BY ' || a.full_name || '%' limit 1),
        (select p.id from public.profiles p where o.delivery_request_by = left('ORDER PAPER · ' || p.full_name, 120) limit 1)),
      o.delivery_request_by, upper(public.person_name(c.first_name, c.middle_name, c.last_name)) || ' · ' || private.php(o.total_amount), 'custorder/' || o.id,
      jsonb_build_array(jsonb_build_array('Boxes', (select count(b.serial_no) from public.customer_order_boxes b where b.order_id = o.id) || ' of ' || o.total_boxes), jsonb_build_array('Photos', cardinality(o.delivery_photos)), jsonb_build_array('After approve', 'The invoice is made'))
    from public.customer_orders o join public.customers c on c.id = o.customer_id where o.status = 'approved' and o.delivery_request_at is not null
  union all select 'insurance', i.id, coalesce(i.proof_at, i.created_at), i.ins_no, null, coalesce((select p.id from public.profiles p where p.full_name = i.proof_by_name limit 1), i.created_by), i.proof_by_name,
      coalesce(upper(i.customer_name) || ' · ', '') || private.php(i.amount), 'insurance/' || i.id,
      jsonb_build_array(jsonb_build_array('Order', i.order_no), jsonb_build_array('Paid by', upper(i.pay_method)), jsonb_build_array('Reference', i.pay_ref))
    from public.order_insurance i where i.status = 'review'
  union all select 'upload', a.id, a.created_at, null, null, a.uploaded_by, (select p.full_name from public.profiles p where p.id = a.uploaded_by),
      case a.owner_type when 'invoice' then 'Invoice ' || coalesce((select v.invoice_no from public.customer_invoices v where v.id = a.owner_id), '') else upper(coalesce((select public.person_name(c.first_name, c.middle_name, c.last_name) from public.customers c where c.id = a.owner_id), 'Customer')) end,
      a.owner_type || '/' || a.owner_id, jsonb_build_array(jsonb_build_array('File', a.file_name))
    from public.attachments a where a.pending and a.owner_type in ('customer', 'invoice')
  union all select 'contact', m.id, m.created_at, m.ref_no, null, null, m.name, 'Reply by ' || upper(m.reply_via) || ': ' || m.reply_to, 'contacts', jsonb_build_array(jsonb_build_array('Message', m.message))
    from public.contact_messages m where m.status = 'new'
$$;

-- one answer for every kind. p_seen: the total the person saw (a store report that changed meanwhile is not verified by mistake)
drop function if exists public.request_answer(text, uuid, boolean, text);
create or replace function public.request_answer(p_kind text, p_id uuid, p_ok boolean, p_note text default null, p_seen text default null) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare r record; t text; note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
begin
  if p_ok is null then raise exception 'Approve or reject.'; end if;
  if p_kind <> 'salary' and not exists (select 1 from private.request_areas() a where a.kind = p_kind) then raise exception 'Unknown request.'; end if;
  if not coalesce(public.is_staff(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into r from private.open_requests() q where q.kind = p_kind and q.id = p_id;
  if r.id is null then return 'resolved'; end if;
  if not private.may_decide(p_kind, p_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  case p_kind
    when 'sale_edit' then return public.sale_edit_decide(p_id, p_ok, p_note);
    when 'closure' then perform public.outlet_closure_decide(p_id, p_ok); return 'ok';
    when 'edit' then return public.edit_request_decide(p_id, p_ok, p_note);
    when 'print' then perform public.decide_print(p_id, p_ok); return 'ok';
    when 'salary' then return private.salary_decide(p_id, p_ok, p_note);
    else null;
  end case;
  if p_kind = 'sale_check' and p_seen is distinct from r.what then raise exception 'The report was changed. Open this page again.'; end if;
  -- only inside this answer the functions of the Director accept this login, and only for this one record
  insert into private.deciding (kind, record_id, by_id) values (p_kind, p_id, auth.uid());
  case p_kind
    when 'sale_check' then
      if not p_ok and note is null then raise exception 'Write why it is rejected.'; end if;
      perform public.sales_check_decide((select jsonb_build_array(jsonb_build_object('id', c.id, 'total', s.total)) from public.sales_checks c join public.outlet_sales s on s.id = c.sale_id where c.id = p_id), p_ok, note);
    when 'customer' then perform public.decide_customer_order(p_id, case when p_ok then 'approve' else 'cancel' end, note); t := 'Customer order ' || r.no || ' to review';
    when 'delivery' then perform public.decide_delivery(p_id, case when p_ok then 'approve' else 'reject' end);
    when 'insurance' then
      if not p_ok and note is null then raise exception 'Write why the payment is not accepted.'; end if;
      perform public.decide_insurance(p_id, case when p_ok then 'approve' else 'reject' end, note); t := 'Coverage ' || r.no || ' payment to review';
    when 'upload' then
      perform public.decide_attachment(p_id, p_ok);
      if not exists (select 1 from public.attachments a where a.pending) then t := 'Paper copy update to approve'; end if;
    when 'contact' then
      if not p_ok then raise exception 'A website message is answered, not rejected.'; end if;
      perform public.contact_message_action(p_id, 'replied');
  end case;
  delete from private.deciding where by_id = auth.uid();
  if t is not null then update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now()) where n.title = t; end if;
  return 'ok';
end $$;
revoke execute on function public.request_answer(text, uuid, boolean, text, text) from public, anon;
grant execute on function public.request_answer(text, uuid, boolean, text, text) to authenticated;

-- ---------- 4. the functions that were for the Director only ----------
create or replace function private.patch_358(p_fn regprocedure, variadic p text[]) returns void
language plpgsql set search_path = '' as $$
declare f text := replace(pg_get_functiondef(p_fn), chr(13), ''); g text := f; i int;
begin
  p := array(select replace(x, chr(13), '') from unnest(p) with ordinality u(x, n) order by n);
  for i in 1 .. array_length(p, 1) by 2 loop
    if position(p[i + 1] in g) > 0 then continue; end if; -- done before
    if position(p[i] in g) = 0 then perform set_config('eo.bad_358', concat_ws(', ', nullif(current_setting('eo.bad_358', true), ''), p_fn::text || ' (' || (i + 1) / 2 || ')'), true); return; end if;
    g := replace(g, p[i], p[i + 1]);
  end loop;
  if g <> f then execute g; end if;
end $$;
do $$ begin
  perform set_config('eo.bad_358', '', true);
  perform private.patch_358('public.decide_customer_order(uuid,text,text)', 'if not public.is_admin() then raise exception ''Only the Director can approve', 'if not (public.is_admin() or private.deciding_now(''customer'', p_id)) then raise exception ''Only the Director can approve',
    'if not (public.is_admin() or (o.created_by', 'if not (public.is_admin() or private.deciding_now(''customer'', p_id) or (o.created_by',
    'where link = ''custorder/'' || o.id and title', 'where link in (''custorder/'' || o.id, ''requests'') and title');
  perform private.patch_358('public.decide_delivery(uuid,text)', 'if not public.is_admin() then', 'if not (public.is_admin() or private.deciding_now(''delivery'', p_id)) then');
  perform private.patch_358('private.order_needs_person()', 'director := coalesce(public.is_admin(), false);', 'director := coalesce(public.is_admin() or private.deciding_now(''delivery'', new.id), false);');
  perform private.patch_358('public.decide_insurance(uuid,text,text)', 'if not public.is_admin() then', 'if not (public.is_admin() or private.deciding_now(''insurance'', p_id)) then');
  perform private.patch_358('public.decide_attachment(uuid,boolean)', 'if not public.is_admin() then', 'if not (public.is_admin() or private.deciding_now(''upload'', p_id)) then');
  perform private.patch_358('public.contact_message_action(uuid,text)', 'if not public.is_admin() then', 'if not (public.is_admin() or (p_action = ''replied'' and private.deciding_now(''contact'', p_id))) then');
  perform private.patch_358('public.sales_check_decide(jsonb,boolean,text)', 'if not coalesce(public.is_main_director(), false) then',
    'if not coalesce(public.is_main_director() or (jsonb_array_length(p_rows) = 1 and private.deciding_now(''sale_check'', (p_rows -> 0 ->> ''id'')::uuid)), false) then');
  -- salary: the employee is told after the approval; nothing is paid before it (a payment by the Director himself is his approval)
  perform private.patch_358('public.issue_payslip(jsonb)', 'if e.profile_id is not null then', 'if e.profile_id is not null and not exists (select 1 from public.salary_checks k where k.payslip_id = s.id and k.status = ''waiting'') then');
  perform private.patch_358('public.pay_salary(uuid,numeric,date,text,text,text,text)', 'select coalesce(sum(amount), 0) into paid from public.salary_payments where payslip_id = s.id;',
    'if exists (select 1 from public.salary_checks k where k.payslip_id = s.id and k.status = ''waiting'') then
    if not public.is_admin() then raise exception ''Payslip % waits for the Director. It can be paid after the approval.'', s.payslip_no; end if;
    perform private.salary_decide(s.id, true, null);
  end if;
  select coalesce(sum(amount), 0) into paid from public.salary_payments where payslip_id = s.id;');
  -- the messages go to the employees with the tick
  perform private.patch_358('public.save_customer_order(uuid,jsonb)', 'perform public.notify_admins(''Customer order '' || o.order_no || '' to review'',', 'perform private.request_tell(''customer'', null, ''Customer order '' || o.order_no || '' to review'',');
  perform private.patch_358('public.delivery_complete(text,text)', 'perform public.notify_admins(''Customer order '' || o.order_no || '' delivery waits', 'perform private.request_tell(''delivery'', null, ''Customer order '' || o.order_no || '' delivery waits');
  perform private.patch_358('public.submit_contact_message(text,text,text,text)', 'perform public.notify_admins(', 'perform private.request_tell(''contact'', null, ');
  perform private.patch_358('public.submit_insurance_payment(uuid,text,text,text)', 'perform public.notify_user(p.id, ''Coverage '' || r.ins_no || '' payment to review'', ''Order '' || r.order_no || '' · PHP '' || to_char(r.amount, ''FM999,999,990.00''), ''insurance/'' || r.id)
  from public.profiles p where p.role = ''admin'' and p.status = ''active'';', 'perform private.request_tell(''insurance'', null, ''Coverage '' || r.ins_no || '' payment to review'', ''Order '' || r.order_no || '' · PHP '' || to_char(r.amount, ''FM999,999,990.00''), ''insurance/'' || r.id);');
  perform private.patch_358('public.attachments_pending_copy()', 'insert into public.notifications (user_id, title, body, link)
    select p.id, ''Paper copy update to approve'',', 'perform private.request_tell(''upload'', null, ''Paper copy update to approve'',',
    'new.owner_type || ''/'' || new.owner_id
    from public.profiles p where p.role = ''admin'' and p.status = ''active'';', 'new.owner_type || ''/'' || new.owner_id);');
  -- the bell of the Director: not what an employee with the tick decides
  perform private.patch_358('public.notification_requests()', 'where (select public.is_admin()) and o.status = ''pending''', 'where (select public.is_admin()) and o.status = ''pending'' and private.comes_to_me(''customer'', null, o.created_by)',
    'where (select public.is_admin()) and i.status = ''review''', 'where (select public.is_admin()) and i.status = ''review'' and private.comes_to_me(''insurance'', null, i.created_by)');
  -- the list
  perform private.patch_358('public.request_list()',
    'into o from private.open_requests() r join private.request_areas() a on a.kind = r.kind', 'into o from private.open_requests() r join (select x.kind, x.label from private.request_areas() x union all select ''salary'', ''Salary'') a on a.kind = r.kind',
    '''link'', case when boss then r.link end)', '''link'', case when boss or private.request_menu(r.kind) = ''eooffice'' then r.link end,
      ''file'', case when r.kind = ''upload'' then (select jsonb_build_object(''id'', f.id, ''storage_path'', f.storage_path, ''file_name'', f.file_name) from public.attachments f where f.id = r.id) end)',
    '  return o;
end', '  if boss then
    select o || coalesce(jsonb_agg(jsonb_build_object(''kind'', ''salary'', ''label'', ''Salary'', ''paper'', false, ''id'', c.payslip_id, ''at'', c.created_at, ''no'', c.payslip_no, ''person'', c.requested_by_name,
        ''what'', upper(c.employee_name) || '' · '' || private.php(c.net_pay), ''details'', jsonb_build_array(jsonb_build_array(''Note'', c.decision_note)), ''status'', c.status, ''decided_at'', c.decided_at, ''decided_by'', c.decided_by_name)), ''[]'')
      into o from (select * from public.salary_checks z where z.status <> ''waiting'' order by z.decided_at desc limit 100) c;
  end if;
  return o;
end');
  if current_setting('eo.bad_358', true) <> '' then raise exception 'Different on this server: %. Nothing was changed. Send this message to Claude.', current_setting('eo.bad_358', true); end if;
end $$;
drop function private.patch_358(regprocedure, text[]);

-- at 11:30 PM the employees with the tick are asked too (the Director still gets his message, and the email after 1 hour)
create or replace function private.sales_check_tell() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  for u in select distinct p from new_rows n join public.outlet_sales s on s.id = n.sale_id cross join lateral private.request_people('sale_check', s.outlet_id, s.created_by) p loop
    perform public.notify_user(u, 'Check store sales', 'Store sales reports wait for you.', 'requests');
  end loop;
  return null;
exception when others then raise warning 'sales_check_tell: %', sqlerrm; return null;
end $$;
drop trigger if exists sales_check_tell on public.sales_checks;
create trigger sales_check_tell after insert on public.sales_checks referencing new table as new_rows for each statement execute function private.sales_check_tell();

revoke execute on function private.salary_what(uuid), private.salary_waits(), private.salary_decide(uuid, boolean, text), private.money_saved(), private.request_menu(text), private.sales_check_tell(),
  private.has_request(uuid, text, uuid), private.request_areas(), private.open_requests(), private.php_some(numeric) from public, anon, authenticated;
commit;
notify pgrst, 'reload schema';
select '358 OK - ' || (select count(*) from public.salary_checks where status = 'waiting') || ' payslips wait for the Director' as result;
