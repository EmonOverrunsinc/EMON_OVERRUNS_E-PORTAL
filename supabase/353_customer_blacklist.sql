-- 3.99.863: BLACKLIST CUSTOMERS, AND EVERY NEW ACCOUNT IS VERIFIED FIRST.
--   CLOSE        an account is closed only by a block record (SQL 352): reason, what they did and the proof. The Director's
--                approval closes it at once. Only the Director's Unblock makes it active again. The record stays for good.
--   BEFORE       the accounts closed before this file get their record too, with the number and date they already show.
--   NEW ACCOUNT  checked against all records before it can be submitted (kept with a number, VR). The same person cannot
--                have a second account: the same Facebook link, or the same name with the same phone number.
--   KEPT         people, companies, papers and history are never deleted; an uploaded file only in its first 24 hours,
--                and the proof of a decided block never.
-- Needs 044, 235, 318 and 352. Safe to run again.
do $$ begin
  if to_regprocedure('public.block_decide(uuid,text,text,text)') is null then raise exception 'Run 352_block_records.sql first, then this file again.'; end if;
end $$;

-- ---------- 1. close a customer, and make the account active again ----------
create or replace function private.block_person_customer(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c public.customers; shop text;
begin
  if not coalesce(public.has_module('customers'), false) then raise exception 'Only the office can do this.' using errcode = '42501'; end if;
  select * into c from public.customers where id = p_id for update;
  if c.id is null then raise exception 'Customer not found.'; end if;
  if c.status not in ('active', 'suspended') then raise exception 'This account is %. Only an active or suspended account can be closed.', upper(c.status); end if;
  select o.code into shop from public.outlets o where o.customer_id = c.id and o.status <> 'closed' limit 1;
  if shop is not null then raise exception 'This is the account of the store %. Close the store first.', shop; end if;
  return jsonb_build_object('person', upper(public.person_name(c.first_name, c.middle_name, c.last_name)), 'card_no', c.account_no);
end $$;

create or replace function private.block_apply_customer(p_block public.block_records) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.customers;
begin
  select * into c from public.customers where id = p_block.src_id for update;
  if c.id is null then raise exception 'Customer not found.'; end if;
  if c.status not in ('active', 'suspended') then raise exception 'This account is %. Only an active or suspended account can be closed.', upper(c.status); end if;
  perform set_config('eo.allow_change', 'on', true);
  update public.customers set status = 'closed', status_note = p_block.no || ': ' || p_block.reason where id = c.id;
  insert into public.customer_events (customer_id, action, note, actor, actor_name) values (c.id, 'closed by ' || p_block.no, p_block.reason, auth.uid(), private.my_name());
  perform set_config('eo.allow_change', '', true);
end $$;

create or replace function private.block_lift_customer(p_block public.block_records) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('eo.allow_change', 'on', true);
  update public.customers set status = 'active', status_note = null where id = p_block.src_id and status = 'closed';
  insert into public.customer_events (customer_id, action, note, actor, actor_name) values (p_block.src_id, 'active again, ' || p_block.no || ' lifted', (select b.lift_note from public.block_records b where b.id = p_block.id), auth.uid(), private.my_name());
  perform set_config('eo.allow_change', '', true);
end $$;

-- closed only with an applied record, and back only after it is lifted, whatever page or paper asks it
-- (a store account that was never used is closed by SQL 235: it is no blacklisted person)
create or replace function private.closed_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n text := (select b.no from public.block_records b where b.src = 'customer' and b.src_id = old.id and b.status = 'applied');
begin
  if new.status = 'closed' and n is null and coalesce(new.status_note, '') not like 'Not used:%' then
    raise exception 'An account is closed with a blacklist record: the reason, what they did and the proof.'; end if;
  if old.status = 'closed' and n is not null then raise exception 'This account is on the blacklist (%). Only the Director makes it active again.', n; end if;
  return new;
end $$;
drop trigger if exists ab_closed_lock on public.customers;
create trigger ab_closed_lock before update of status on public.customers for each row
  when (old.status is distinct from new.status and (new.status = 'closed' or old.status = 'closed')) execute function private.closed_lock();

-- ---------- 2. the accounts closed before: the record from what is already written ----------
do $$
declare c public.customers; o public.order_letters; v_no text; v_try text; n int; shut timestamptz;
begin
  for c in select * from public.customers x where x.status = 'closed' and coalesce(x.status_note, '') not like 'Not used:%'
      and not exists (select 1 from public.block_records b where b.src = 'customer' and b.src_id = x.id and b.status in ('waiting', 'applied')) order by x.created_at loop
    select * into o from public.order_letters l where l.customer_id = c.id and l.subject_type = 'closure' and l.status = 'applied' order by l.applied_at desc nulls last, l.created_at desc limit 1;
    shut := coalesce(o.applied_at, o.approved_at, (select max(e.created_at) from public.customer_events e where e.customer_id = c.id and e.action ilike '%clos%')); -- not written anywhere: no date
    v_no := 'BL-' || coalesce(nullif(regexp_replace(coalesce(o.order_no, c.account_no, c.application_no, ''), '^[A-Za-z]{1,4}-', ''), ''), left(c.id::text, 8));
    v_try := v_no; n := 1;
    while exists (select 1 from public.block_records b where b.no = v_try) loop n := n + 1; v_try := v_no || '-' || n; end loop;
    insert into public.block_records (no, src, src_id, person, reason, details, status, card_no, filed_by, filed_by_name, created_at, decided_by_name, decided_at)
    values (v_try, 'customer', c.id, left(upper(public.person_name(c.first_name, c.middle_name, c.last_name)), 160),
      left(upper(coalesce(nullif(btrim(o.closure_reason), ''), nullif(btrim(regexp_replace(o.subject, '^[^:]*:\s*', '')), ''), 'CLOSED ACCOUNT')), 80),
      left(coalesce(nullif(btrim(o.details), ''), nullif(btrim(o.subject), ''), nullif(btrim(c.status_note), ''), 'Closed before the blacklist records.'), 2000),
      'applied', c.account_no, o.created_by, o.created_by_name, coalesce(o.created_at, shut, now()), o.approved_by_name, shut);
    o := null;
  end loop;
end $$;

-- ---------- 3. who sees the records and their proof: employees' by the employees menu, customers' by the customers menu ----------
do $$ declare f text; g text; begin
  f := replace(pg_get_functiondef('public.can_see_kind(text)'::regprocedure), chr(13), '');
  if position('when ''block'' then public.has_module(''employees'') or public.has_module(''customers'')' in f) = 0 then
    g := replace(f, 'when ''block'' then public.has_module(''employees'')', 'when ''block'' then public.has_module(''employees'') or public.has_module(''customers'')');
    if g = f then raise exception 'can_see_kind is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;
create or replace function public.can_see_block(p_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_admin(), false) or exists (select 1 from public.block_records b where b.id::text = p_id
    and coalesce(public.is_staff() and public.has_module(case b.src when 'employee' then 'employees' else 'customers' end), false));
$$;
drop policy if exists "att: block by person" on public.attachments;
create policy "att: block by person" on public.attachments as restrictive for select to authenticated
  using (owner_type <> 'block' or public.can_see_block(owner_id::text));
drop policy if exists "storage records: block by person" on storage.objects;
create policy "storage records: block by person" on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'records' or (storage.foldername(name))[1] is distinct from 'block' or public.can_see_block((storage.foldername(name))[2]));

-- all of them (the Director), or those of one person (the office with that menu)
create or replace function public.block_list(p_person uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare boss boolean := coalesce(public.is_admin(), false); emp boolean; cus boolean;
begin
  emp := boss or coalesce(public.is_staff() and public.has_module('employees'), false);
  cus := boss or coalesce(public.is_staff() and public.has_module('customers'), false);
  if not (boss or (p_person is not null and (emp or cus))) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(b) - 'filed_by' || jsonb_build_object('files', (select count(*) from public.attachments f where f.owner_type = 'block' and f.owner_id = b.id)) order by b.created_at desc), '[]')
    from (select * from public.block_records x where (p_person is null or x.src_id = p_person) and ((x.src = 'employee' and emp) or (x.src = 'customer' and cus)) order by (x.status = 'waiting') desc, x.created_at desc limit 300) b);
end $$;

-- the Blacklist Customers area: every closed account with its record, balance and tries to come back; the main Director only (Analysis)
create or replace function public.blacklist_customers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'account', c.account_no, 'name', b.person, 'no', b.no, 'reason', b.reason, 'status', b.status,
      'at', case b.status when 'waiting' then b.created_at when 'lifted' then b.lifted_at else b.decided_at end, 'balance', coalesce(v.balance_due, 0),
      'tries', (select count(*) from private.blacklist_links l where l.src = 'customer' and l.src_id = c.id)) order by b.decided_at desc nulls last, b.created_at desc), '[]')
    from public.block_records b join public.customers c on c.id = b.src_id left join public.customer_balances v on v.customer_id = c.id
    where b.src = 'customer' and b.status <> 'rejected');
end $$;

-- ---------- 4. a new account: verified against all records first ----------
create table if not exists private.customer_checks (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  person_key text not null,
  made_by uuid not null,
  made_by_name text,
  created_at timestamptz not null default now(),
  customer_id uuid                              -- the application submitted with it
);
create index if not exists customer_checks_open on private.customer_checks (made_by, person_key, created_at desc) where customer_id is null;
alter table private.customer_checks enable row level security;
revoke all on private.customer_checks from public, anon, authenticated;

-- the typed person, the same however it is written: another name, phone, email or Facebook needs a new check
create or replace function private.customer_key(d jsonb) returns text language sql stable security definer set search_path = '' as $$
  select md5(concat_ws('|', coalesce(public.name_key(d ->> 'first_name'), '-'), coalesce(public.name_key(d ->> 'middle_name'), '-'), coalesce(public.name_key(d ->> 'last_name'), '-'),
    coalesce(public.phone_key(d ->> 'phone'), '-'), coalesce(lower(nullif(btrim(d ->> 'email'), '')), '-'),
    coalesce(public.name_key(d ->> 'facebook_name'), '-'), coalesce(public.name_key(d ->> 'extra_facebook_name'), '-'), coalesce(public.facebook_key(d ->> 'facebook_link'), '-')))
$$;

-- the same person as an open account: the same Facebook link, or the same name (or Facebook name) with the same phone.
-- Only a name or only a phone stays SIMILAR: two people can share it, and the Director sees it before the approval.
do $$ declare f text; g text; begin
  f := replace(pg_get_functiondef('public.customer_matches(text,text,text,text,text,uuid,text)'::regprocedure), chr(13), '');
  if position('x.by_phone and o.status <> ''rejected''' in f) = 0 then
    g := replace(f, '((x.by_name or x.by_fb) and o.status = ''closed'')', '((x.by_name or x.by_fb) and (o.status = ''closed'' or (x.by_phone and o.status <> ''rejected'')))');
    if g = f then raise exception 'customer_matches is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;
create or replace function private.customer_double(d jsonb, p_except uuid default null) returns table (account_no text, status text, matched_on text)
language sql stable security definer set search_path = '' as $$
  select coalesce(m.account_no, c.application_no), m.status, m.matched_on
  from public.customer_matches(d ->> 'first_name', d ->> 'last_name', d ->> 'facebook_name', d ->> 'extra_facebook_name', d ->> 'facebook_link', p_except, d ->> 'phone') m
  join public.customers c on c.id = m.id where m.blocked and m.status <> 'closed' limit 1 -- a closed one: the blacklist decides
$$;

-- the check of the form (SQL 318): the blacklist, then the open accounts; a clean customer gets the number of the check
create or replace function public.blacklist_check(p_kind text, p_data jsonb, p_form jsonb default null) returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare d jsonb; t private.blacklist_tries; x record; k text; v private.customer_checks; ym text := to_char(now(), 'YYYYMM');
begin
  if not coalesce(public.is_active() and case p_kind when 'customer' then public.is_admin() or public.can_write('customers') when 'employee' then public.is_admin() else false end, false) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 300)), '{}') into d from jsonb_each(case when jsonb_typeof(p_data) = 'object' then p_data else '{}' end)
   where key in ('first_name', 'middle_name', 'last_name', 'phone', 'email', 'id_number', 'date_of_birth', 'facebook_name', 'extra_facebook_name', 'facebook_link') and jsonb_typeof(value) = 'string';
  if jsonb_typeof(p_form) is distinct from 'object' or length(p_form::text) > 20000 then p_form := null; end if;
  if exists (select 1 from private.blacklist_match(d)) and private.blacklist_pass(p_kind, d) is null then
    t := private.blacklist_save(p_kind, d, p_form, null);
    return jsonb_build_object('ok', false, 'status', t.status, 'sure', t.sure, 'no', t.no, 'name', t.name,
      'same', (select string_agg(distinct w, ', ') from private.blacklist_links l cross join lateral unnest(string_to_array(l.matched_on, ', ')) w where l.try_id = t.id));
  end if;
  if p_kind <> 'customer' then return jsonb_build_object('ok', true); end if;
  select * into x from private.customer_double(d);
  if found then return jsonb_build_object('ok', false, 'double', true, 'sure', true, 'status', x.status, 'no', x.account_no, 'name', private.blacklist_name(d), 'same', x.matched_on); end if;
  k := private.customer_key(d);
  select * into v from private.customer_checks c where c.made_by = auth.uid() and c.person_key = k and c.customer_id is null and c.created_at > now() - interval '1 day' order by c.created_at desc limit 1;
  if v.id is null then
    insert into private.customer_checks (no, person_key, made_by, made_by_name) values ('VR-' || ym || '-' || lpad(public.next_counter('VR' || ym)::text, 3, '0'), k, auth.uid(), private.my_name()) returning * into v;
  end if;
  return jsonb_build_object('ok', true, 'check', v.no, 'records', (select count(*) from public.customers));
end $$;

-- the server's lock: no application without its check, and no second account, also when two are sent at the same moment
create or replace function private.customer_verified() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare d jsonb := to_jsonb(new); v private.customer_checks; x record;
begin
  if auth.uid() is null or coalesce(current_setting('eo.shop_account', true), '') = 'on' then return null; end if; -- the SQL Editor; the account of a store
  perform pg_advisory_xact_lock(hashtextextended('new customer', 0));
  select * into x from private.customer_double(d, new.id);
  if found then raise exception 'DUPLICATE: this person already has the account % (same %).', x.account_no, x.matched_on; end if;
  update private.customer_checks c set customer_id = new.id where c.id = (select y.id from private.customer_checks y
    where y.made_by = auth.uid() and y.person_key = private.customer_key(d) and y.customer_id is null and y.created_at > now() - interval '1 day' order by y.created_at desc limit 1) returning * into v;
  if v.id is null then raise exception 'VERIFY FIRST: check this person against all records, then submit.'; end if;
  insert into public.customer_events (customer_id, action, note, actor, actor_name) values (new.id, 'verified against all records', v.no, auth.uid(), v.made_by_name);
  return null;
end $$;
drop trigger if exists zz_verified on public.customers;
create trigger zz_verified after insert on public.customers for each row execute function private.customer_verified();

-- the unused store accounts are no blacklisted people
do $$ declare f text; g text; begin
  f := replace(pg_get_functiondef('private.blacklist_people()'::regprocedure), chr(13), '');
  if position('Not used:' in f) = 0 then
    g := replace(f, 'from public.customers c where c.status = ''closed''', 'from public.customers c where c.status = ''closed'' and coalesce(c.status_note, '''') not like ''Not used:%''');
    if g = f then raise exception 'blacklist_people is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;

-- ---------- 5. records are kept ----------
-- Delete is left only for an entry with an amount typed wrong (its copy stays in the ledger, SQL 319)
create or replace function public.deletable_table(p_table text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_table in ('customer_invoices', 'payments_received', 'credit_memos', 'payslips', 'project_payments', 'pay_vouchers', 'stock_bills', 'stock_bill_entries'), false);
$$;
do $$ declare f text; g text; begin
  f := replace(pg_get_functiondef('public.remove_attachment(uuid)'::regprocedure), chr(13), '');
  if position('kept for good' in f) = 0 then
    g := regexp_replace(f, 'if not \(public\.is_admin\(\) or \(public\.is_active\(\) and a\.uploaded_by = auth\.uid\(\) and a\.created_at > now\(\) - interval ''24 hours''\)\) then\s*raise exception ''[^;]*'';\s*end if;',
      'if not coalesce(public.is_active() and (public.is_admin() or a.uploaded_by = auth.uid()), false) then raise exception ''You can remove only your own upload.''; end if;
  if a.created_at <= now() - interval ''24 hours'' then raise exception ''This file is kept for good. Add the right file beside it.''; end if;
  if a.owner_type = ''block'' and exists (select 1 from public.block_records b where b.id = a.owner_id and b.status <> ''waiting'') then raise exception ''This proof is kept for good.''; end if;');
    if g = f then raise exception 'remove_attachment is different on this server: send this message to Claude'; end if;
    execute g;
  end if;
end $$;

revoke execute on function private.block_person_customer(uuid), private.block_apply_customer(public.block_records), private.block_lift_customer(public.block_records), private.closed_lock(),
  private.customer_key(jsonb), private.customer_double(jsonb, uuid), private.customer_verified() from public, anon, authenticated;
revoke execute on function public.can_see_block(text), public.block_list(uuid), public.blacklist_customers(), public.blacklist_check(text, jsonb, jsonb) from public, anon;
grant execute on function public.can_see_block(text), public.block_list(uuid), public.blacklist_customers(), public.blacklist_check(text, jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';

select case when (select count(*) from pg_trigger where tgname in ('ab_closed_lock', 'zz_verified')) = 2 and to_regprocedure('private.block_apply_customer(public.block_records)') is not null
  then '353 OK - blacklist customers: ' || (select count(*) from public.block_records where src = 'customer' and status = 'applied') || ' closed accounts, new accounts are verified first'
  else 'NOT READY - send this message to Claude' end as result;
