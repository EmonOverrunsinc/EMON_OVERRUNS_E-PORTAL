-- 3.99.466: E-SIGNATURE (digital signature for every employee)
-- * When an ID card is ACTIVATED, the employee gets an E-SIGNATURE: a secret signing key kept only on the server (never sent
--   to any phone or computer), a public serial no (ES-2026-XXXX-XXXX) and a valid date (the card's valid date).
-- * Every record the employee ADDS or EDITS is signed with it: the record's fingerprint (SHA-256 of the saved data) is signed
--   with the key (HMAC-SHA256) and kept in the E-Signature log with who, when, the serial no and the signature.
-- * VERIFY: the portal signs the record again and compares: VALID (the record is exactly as signed) or CHANGED.
-- * NO ACTIVE E-SIGNATURE = VIEW ONLY: an employee (Co-Admin or User) without an active E-Signature cannot add or edit.
--   The Director is never blocked. A card blocked, cancelled, replaced, frozen or expired ends the E-Signature.
-- Needs pgcrypto (Supabase has it), 170, 190. Safe to run again.

create table if not exists private.esign_keys (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  card_id uuid,
  serial text not null unique,
  secret text not null,
  issued_at timestamptz not null default now(),
  valid_until date not null,
  status text not null default 'active' check (status in ('active', 'ended')),
  ended_at timestamptz
);
create index if not exists esign_keys_emp on private.esign_keys (employee_id) where status = 'active';
revoke all on private.esign_keys from public, anon, authenticated;

create table if not exists public.esign_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  table_name text not null,
  record_id text not null,
  action text not null,
  employee_id uuid,
  signer_name text,
  serial text,
  row_hash text not null,
  signature text not null
);
create index if not exists esign_log_rec on public.esign_log (table_name, record_id, at desc);
alter table public.esign_log enable row level security;
drop policy if exists "esign log: staff read" on public.esign_log;
create policy "esign log: staff read" on public.esign_log for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.esign_log from authenticated, anon;

-- issue (or renew) the E-Signature of an employee
create or replace function private.esign_issue(p_employee uuid, p_card uuid, p_until date) returns text
language plpgsql security definer set search_path = '' as $$
declare sn text;
begin
  update private.esign_keys set status = 'ended', ended_at = now() where employee_id = p_employee and status = 'active';
  loop
    sn := 'ES-' || to_char(current_date, 'YYYY') || '-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 4)) || '-' || upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 4));
    exit when not exists (select 1 from private.esign_keys where serial = sn);
  end loop;
  insert into private.esign_keys (employee_id, card_id, serial, secret, valid_until)
  values (p_employee, p_card, sn, encode(extensions.gen_random_bytes(32), 'hex'), coalesce(p_until, current_date + 180));
  return sn;
end $$;
revoke execute on function private.esign_issue(uuid, uuid, date) from public;

-- the card decides the E-Signature: activated → issued; not active any more → ended
create or replace function private.esign_follow_card() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'active' and new.activated_at is not null and (tg_op = 'INSERT' or old.activated_at is null or old.status <> 'active') then
    perform private.esign_issue(new.employee_id, new.id, new.valid_until);
  elsif tg_op = 'UPDATE' and (new.status <> 'active' or new.activated_at is null) and old.status = 'active' and old.activated_at is not null then
    update private.esign_keys set status = 'ended', ended_at = now() where card_id = new.id and status = 'active';
  end if;
  return new;
end $$;
drop trigger if exists esign_follow_card on public.employee_cards;
create trigger esign_follow_card after insert or update of status, activated_at on public.employee_cards for each row execute function private.esign_follow_card();

-- the signed-in person's active key (the Director gets one by himself when needed)
create or replace function private.esign_key_of_me() returns private.esign_keys
language plpgsql security definer set search_path = '' as $$
declare k private.esign_keys; e uuid; adm boolean;
begin
  select id into e from public.employees where profile_id = auth.uid() order by created_at limit 1;
  if e is null then return null; end if;
  select * into k from private.esign_keys x
   where x.employee_id = e and x.status = 'active' and x.valid_until >= current_date
     and (x.card_id is null or exists (select 1 from public.employee_cards c join public.employees m on m.id = c.employee_id
                                        where c.id = x.card_id and c.status = 'active' and c.activated_at is not null and m.frozen_at is null))
   order by x.issued_at desc limit 1;
  if k.id is null then
    select p.role = 'admin' into adm from public.profiles p where p.id = auth.uid();
    if coalesce(adm, false) then perform private.esign_issue(e, null, current_date + 3650); select * into k from private.esign_keys where employee_id = e and status = 'active' order by issued_at desc limit 1; end if;
  end if;
  return k;
end $$;
revoke execute on function private.esign_key_of_me() from public;

-- may the signed-in person add / edit? (the Director always)
create or replace function public.esign_ok() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r text; ok boolean;
begin
  select role into r from public.profiles where id = auth.uid();
  if r = 'admin' then return true; end if;
  select exists (select 1 from public.employees e join private.esign_keys x on x.employee_id = e.id
                  join public.employee_cards c on c.id = x.card_id
                 where e.profile_id = auth.uid() and e.frozen_at is null and x.status = 'active' and x.valid_until >= current_date
                   and c.status = 'active' and c.activated_at is not null) into ok;
  return coalesce(ok, false);
end $$;
grant execute on function public.esign_ok() to authenticated;

-- my E-Signature for My Profile
create or replace function public.my_esign() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare k private.esign_keys; n bigint;
begin
  k := private.esign_key_of_me();
  if k.id is null then return jsonb_build_object('active', false); end if;
  select count(*) into n from public.esign_log where serial = k.serial;
  return jsonb_build_object('active', public.esign_ok(), 'serial', k.serial, 'issued_at', k.issued_at, 'valid_until', k.valid_until, 'signed', n);
end $$;
grant execute on function public.my_esign() to authenticated;

-- adding / editing needs an active E-Signature (Co-Admin and User); the Director is never blocked
create or replace function public.can_write(m text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active'
    and (p.role = 'admin' or ((p.role = 'coadmin' or (p.role = 'staff' and (p.modules is null or (case when m = 'employees' then 'eooffice' else m end) = any(p.modules))))
         and public.esign_ok())));
$$;

-- SIGN every added / edited record
create or replace function private.esign_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k private.esign_keys; h text; nm text; rid text;
begin
  begin
    if auth.uid() is null then return new; end if;
    k := private.esign_key_of_me();
    if k.id is null then return new; end if;
    rid := coalesce(to_jsonb(new)->>'id', '');
    h := encode(sha256(convert_to(to_jsonb(new)::text, 'UTF8')), 'hex');
    select full_name into nm from public.profiles where id = auth.uid();
    insert into public.esign_log (table_name, record_id, action, employee_id, signer_name, serial, row_hash, signature)
    values (tg_table_name, rid, lower(tg_op), k.employee_id, left(coalesce(nm, ''), 120), k.serial, h,
            encode(extensions.hmac(tg_table_name || '|' || rid || '|' || lower(tg_op) || '|' || h, k.secret, 'sha256'), 'hex'));
  exception when others then null; -- signing never stops the save
  end;
  return new;
end $$;
revoke execute on function private.esign_stamp() from public;

do $$
declare t text;
begin
  foreach t in array array['customers', 'customer_invoices', 'payments_received', 'credit_memos', 'customer_orders', 'purchase_orders',
    'collection_vouchers', 'cash_vouchers', 'pay_vouchers', 'outlet_sales', 'outlet_expenses', 'payslips', 'salary_payments', 'employees',
    'employee_cards', 'stock_bills', 'stock_bill_payments', 'projects', 'project_payments', 'insurance_orders', 'qc_tests'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists esign_stamp on public.%I', t);
      execute format('create trigger esign_stamp after insert or update on public.%I for each row execute function private.esign_stamp()', t);
    end if;
  end loop;
end $$;

-- VERIFY a record: its last signature against the record as it is now
create or replace function public.esign_verify(p_table text, p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.esign_log; k private.esign_keys; cur jsonb; h text; good boolean;
begin
  if not public.is_staff() then raise exception 'Not allowed.'; end if;
  select * into l from public.esign_log where table_name = p_table and record_id = p_id order by at desc, id desc limit 1;
  if l.id is null then return jsonb_build_object('signed', false); end if;
  select * into k from private.esign_keys where serial = l.serial;
  execute format('select to_jsonb(t) from public.%I t where t.id::text = $1', p_table) into cur using p_id;
  h := encode(sha256(convert_to(coalesce(cur, '{}'::jsonb)::text, 'UTF8')), 'hex');
  good := k.id is not null and l.signature = encode(extensions.hmac(l.table_name || '|' || l.record_id || '|' || l.action || '|' || l.row_hash, k.secret, 'sha256'), 'hex');
  return jsonb_build_object('signed', true, 'state', case when not good then 'INVALID' when h = l.row_hash then 'VALID' else 'CHANGED' end,
    'by', l.signer_name, 'serial', l.serial, 'at', l.at, 'action', l.action,
    'count', (select count(*) from public.esign_log where table_name = p_table and record_id = p_id));
end $$;
grant execute on function public.esign_verify(text, text) to authenticated;

-- the cards that are active now get their E-Signature
do $$
declare c record;
begin
  for c in select id, employee_id, valid_until from public.employee_cards where status = 'active' and activated_at is not null loop
    if not exists (select 1 from private.esign_keys where card_id = c.id and status = 'active') then perform private.esign_issue(c.employee_id, c.id, c.valid_until); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';

select '193 OK - E-Signature: active keys ' || (select count(*) from private.esign_keys where status = 'active') as result;
