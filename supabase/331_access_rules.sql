-- =====================================================================
-- 331: ACCESS RULES MADE STRICTER (3.99.794). Paste all of it in Supabase > SQL Editor > New query and press Run.
-- Safe to run again. Run it BEFORE the 3.99.794 pages go live; the pages used today keep working after it.
-- 1. A login opens only the menus that are written on it. A login with no list written gets its list now (it keeps
--    what it opens today, and its name is in the result).
-- 2. Sign in with the EOID: the server checks the login and the password together (login_check).
-- 3. Files: each kind of file is named with who may open it; a kind that is not named opens only for EMON HASAN.
-- 4. The balance of a customer is given only to the menus that work with customers.
-- 5. The log of the Verify page and the old, unused document tables: EMON HASAN only.
-- =====================================================================
begin;

-- ---------- 1. menus ----------
create temp table _filled on commit drop as
  select p.id, p.full_name, coalesce((select e.modules from public.employees e where e.profile_id = p.id and cardinality(e.modules) > 0 limit 1), array['customers','invoices','payments','creditmemos','purchase','projects','billing','inventory','eooffice','money','outlets','manufacturing']) as list
    from public.profiles p where p.modules is null and p.role in ('staff', 'viewer') and p.status <> 'pending';
update public.profiles p set modules = f.list from _filled f where f.id = p.id;
update public.profiles p set modules = '{}' where p.modules is null and p.role in ('staff', 'viewer');

CREATE OR REPLACE FUNCTION public.has_module(m text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active' and (select public.device_ok()) and public.workday_ok()
    and (p.role in ('admin','coadmin') or (m in ('billing', 'mbilling') and p.modules && array['billing', 'mbilling']) or (m = 'outlets' and public.covers_today()) or (case when m = 'employees' then 'eooffice' else m end) = any(p.modules)));
$function$;

CREATE OR REPLACE FUNCTION public.can_write(m text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active' and (select public.device_ok()) and public.workday_ok()
    and (p.role = 'admin' or ((p.role = 'coadmin' or (p.role = 'staff' and ((m in ('billing', 'mbilling') and p.modules && array['billing', 'mbilling']) or (m = 'outlets' and public.covers_today()) or (case when m = 'employees' then 'eooffice' else m end) = any(p.modules))))
         and public.esign_ok())));
$function$;

CREATE OR REPLACE FUNCTION public.can_write_store()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active' and (select public.device_ok()) and public.workday_ok()
    and (p.role in ('admin', 'coadmin') or (p.role = 'staff' and (public.covers_today() or 'outlets' = any(p.modules)))));
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  first_user boolean;
  emp public.employees;
  uname text;
  owner boolean;
begin
  select not exists (select 1 from public.profiles) into first_user;
  owner := first_user;
  -- only a login that is already confirmed when it is made (the ID card's first password) is linked by the email
  if new.email_confirmed_at is not null then
    select * into emp from public.employees e where lower(e.email) = lower(new.email) and e.status <> 'terminated' and e.profile_id is null limit 1;
  end if;
  uname := lower(trim(new.raw_user_meta_data->>'username'));
  if uname is null or uname !~ '^[a-z0-9._]{3,20}$' or exists (select 1 from public.profiles p where lower(p.username) = uname) then
    uname := null;
  end if;
  insert into public.profiles (id, email, full_name, role, status, modules, username)
  values (
    new.id, new.email,
    coalesce(case when emp.id is not null then public.person_name(emp.first_name, emp.middle_name, emp.last_name) end, nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1)),
    case when owner then 'admin' when emp.id is not null then emp.role else 'viewer' end,
    case when owner then 'active' when emp.id is not null then (case when emp.status = 'inactive' then 'disabled' else 'active' end) else 'pending' end,
    case when owner then null when emp.id is not null then emp.modules else '{}'::text[] end,
    uname
  );
  if emp.id is not null then
    update public.employees set profile_id = new.id, status = case when status = 'inactive' then 'inactive' else 'active' end where id = emp.id;
  end if;
  return new;
end;
$function$;

-- ---------- 2. sign in with the EOID ----------
create table if not exists private.switches (name text primary key, at timestamptz not null default now());

create or replace function private.login_who(p_login text) returns uuid
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.id from public.profiles p where lower(p.username) = lower(trim(p_login)) or lower(p.email) = lower(trim(p_login)) limit 1),
    (select e.profile_id from public.employees e where e.profile_id is not null and (upper(e.employee_no) = upper(trim(p_login))
       or e.id = (select c.employee_id from public.employee_cards c where upper(c.card_no) = upper(trim(p_login)) and c.status = 'active' limit 1)) limit 1));
$$;

-- The EOID and the password together: only when both are right, the page gets what it needs to sign in. A wrong try is
-- counted here, by the server, with the same limits as every other wrong password. The password is not kept anywhere.
create or replace function public.login_check(p_login text, p_password text, p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v text := upper(trim(coalesce(p_login, ''))); uid uuid; em text; h text; b private.login_blocks; f record; ok boolean;
begin
  perform private.guard('login_check', 10);
  if v !~ '^EO(ID)?-[0-9-]{6,30}$' or length(coalesce(p_password, '')) not between 1 and 200 then return jsonb_build_object('ok', false); end if;
  uid := private.login_who(v);
  b := private.login_block(uid);
  if b.id is not null then return jsonb_build_object('ok', false, 'blocked', true, 'minutes', greatest(1, ceil(extract(epoch from b.until - now()) / 60))::int); end if;
  -- one login tried from many places: only the person's own approved devices go on
  select * into f from private.login_from();
  if uid is not null and not exists (select 1 from public.user_devices d where d.user_id = uid and d.device_id = f.dev and d.status = 'approved')
     and (select count(*) from public.login_log l where l.user_id = uid and l.event = 'wrong_password' and l.at > now() - interval '15 minutes'
            and not exists (select 1 from public.user_devices d where d.user_id = uid and d.device_id = l.device_id and d.status = 'approved')) >= 10 then
    return jsonb_build_object('ok', false, 'blocked', true, 'minutes', 15);
  end if;
  select lower(u.email), nullif(u.encrypted_password, '') into em, h from auth.users u where u.id = uid;
  -- the same work for an EOID that does not exist, so the time of the answer tells nothing
  ok := extensions.crypt(p_password, coalesce(h, '$2a$10$abcdefghijklmnopqrstuuCq3wF8Zk1T6nq5pJ2m7yQ0eXbVdHrSi')) = h;
  if coalesce(ok, false) then
    insert into private.switches (name) values ('login_check') on conflict (name) do nothing;
    return jsonb_build_object('ok', true, 'email', em);
  end if;
  return jsonb_build_object('ok', false) || public.login_failed(v, p_name);
end $$;
revoke execute on function public.login_check(text, text, text) from public, authenticated;
grant execute on function public.login_check(text, text, text) to anon;

-- the older way of the pages before 3.99.794: it ends by itself one day after the first sign-in with the new pages
create or replace function public.login_email(p_login text) returns text
language plpgsql security definer set search_path = '' as $$
declare v text := upper(trim(coalesce(p_login, '')));
begin
  perform private.guard('login_email', 15);
  if position('@' in v) > 0 then return lower(v); end if;
  if exists (select 1 from private.switches s where s.name = 'login_check' and s.at < now() - interval '1 day') then return null; end if;
  return (select lower(p.email) from public.profiles p where p.id = private.login_who(v) and v ~ '^EO');
end $$;

-- ---------- 3. files ----------
CREATE OR REPLACE FUNCTION public.can_see_kind(p_kind text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.is_admin() or case coalesce(p_kind, '')
    when 'customer' then public.has_module('customers') or public.has_module('invoices') or public.has_module('payments') or public.has_module('creditmemos') or public.has_module('eooffice')
    when 'statement' then public.has_module('customers') or public.has_module('invoices') or public.has_module('payments')
    when 'invoice' then public.has_module('invoices') or public.has_module('customers') or public.has_module('payments')
    when 'payment' then public.has_module('payments') or public.has_module('invoices') or public.has_module('customers')
    when 'credit_memo' then public.has_module('creditmemos') or public.has_module('customers') or public.has_module('invoices')
    when 'order_letter' then public.has_module('customers')
    when 'pay_company' then public.has_module('billing')
    when 'pay_account' then public.has_module('billing')
    when 'pay_voucher' then public.has_module('billing')
    when 'supplier' then public.has_module('billing')
    when 'supplier_payment' then public.has_module('billing')
    when 'project' then public.has_module('projects')
    when 'project_payment' then public.has_module('projects')
    when 'stock_bill' then public.has_module('inventory') or public.has_module('billing')
    when 'stock_bill_entry' then public.has_module('inventory') or public.has_module('billing')
    when 'outlet' then public.has_module('outlets')
    when 'outlet_sales' then public.has_module('outlets')
    when 'outlet_expense' then public.has_module('outlets')
    when 'insurance' then public.co_can_read()
    -- these have their own rule next to this one (who may see an employee's, a chat's or a signature's file)
    when 'employee' then true when 'job_application' then true when 'payslip' then true when 'resolution' then true
    when 'chat' then true when 'community' then true when 'signature' then true when 'kyc' then true
    when 'qc' then true when 'collection' then true when 'purchase' then true when 'corder' then true
    else false end;
$function$;

-- ---------- 4. the balance of a customer ----------
CREATE OR REPLACE FUNCTION public.account_due(p_customer uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'Asia/Manila'
AS $function$
  with paid as (
    select coalesce((select sum(p.amount) from public.payments_received p where p.customer_id = p_customer), 0)
         + coalesce((select sum(m.request_amount) from public.credit_memos m where m.customer_id = p_customer and m.status in ('approved','paid')
                       and m.off_balance), 0)
         + coalesce((select sum(o.amount) from public.order_letters o where o.customer_id = p_customer and o.status = 'applied' and o.subject_type = 'settlement' and o.adjust_type = 'reduce'), 0) as total
  ), inv as (
    select x.invoice_no, x.invoice_date, x.is_inv, sum(x.amount) over (order by x.invoice_date, x.at, x.invoice_no) as running
    from (select 'Opening Balance' as invoice_no, c.application_date as invoice_date, c.created_at as at, c.opening_balance as amount, false as is_inv
          from public.customers c where c.id = p_customer and c.opening_balance > 0
          union all
          select i.invoice_no, i.invoice_date, i.created_at as at, i.total_amount as amount, true from public.customer_invoices i where i.customer_id = p_customer
          union all
          select o.order_no, o.applied_at::date, o.applied_at, o.amount, false from public.order_letters o
          where o.customer_id = p_customer and o.status = 'applied' and (o.subject_type = 'charge' or (o.subject_type = 'settlement' and o.adjust_type = 'add'))) x
  ), other as (
    select inv.invoice_no, inv.invoice_date from inv, paid where inv.running > paid.total and not inv.is_inv order by inv.running limit 1
  ), unpaid as (
    select b.invoice_no, b.invoice_date from public.invoice_balances b
    where b.customer_id = p_customer and b.balance > 0.004 order by b.invoice_date, b.created_at limit 1
  ), oldest as (
    select x.invoice_no, x.invoice_date from (select * from other union all select * from unpaid) x order by x.invoice_date limit 1
  )
  select jsonb_build_object(
    'balance_due', coalesce((select b.balance_due from public.customer_balances b where b.customer_id = p_customer), 0),
    'days_overdue', coalesce((select greatest(0, current_date - o.invoice_date) from oldest o), 0),
    'oldest_invoice_no', (select o.invoice_no from oldest o),
    'oldest_invoice_date', (select o.invoice_date from oldest o))
  where public.is_active() and (public.is_admin() or public.has_module('customers') or public.has_module('invoices') or public.has_module('payments')
    or public.has_module('creditmemos') or public.has_module('eooffice'));
$function$;

-- ---------- 5. logs and the old document tables ----------
drop policy if exists "log: active read" on public.verification_log;
drop policy if exists "log: director read" on public.verification_log;
create policy "log: director read" on public.verification_log for select to authenticated using ((select public.is_admin()));
drop policy if exists "documents: active read" on public.documents;
drop policy if exists "documents: director read" on public.documents;
create policy "documents: director read" on public.documents for select to authenticated using ((select public.is_admin()));
drop policy if exists "files: active read" on public.document_files;
drop policy if exists "files: director read" on public.document_files;
create policy "files: director read" on public.document_files for select to authenticated using ((select public.is_admin()));
drop policy if exists "storage documents: active read" on storage.objects;
drop policy if exists "storage documents: director read" on storage.objects;
create policy "storage documents: director read" on storage.objects for select to authenticated using (bucket_id = 'documents' and (select public.is_admin()));

create temp table if not exists _say (t text);
delete from _say;
insert into _say select '331 OK - logins that had no menu list and got one now: ' || coalesce((select string_agg(upper(coalesce(full_name, '?')), ', ' order by full_name) from _filled), 'NONE');
commit;
notify pgrst, 'reload schema';
select t as result from _say;
