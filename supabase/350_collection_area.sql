-- =====================================================================
-- 350: THE COLLECTION AREA (3.99.860). Safe to run again. It changes no saved record.
-- 1. FOLLOW UP: every customer with an overdue invoice is in the list by itself. After each contact the employee writes what
--    the customer answered and what was done. The account comes back by itself on the next day to follow up, until it is paid:
--    no answer 2 days · promised to pay: the day after that date · asks for more time 3 days · says it is paid 1 day ·
--    refuses or has a problem 3 days · a part payment 3 days.
-- 2. HOLD (under collection): 3 written follow-ups after the last payment and the next day has come: the account goes on HOLD
--    by itself at 8:05 AM. EMON HASAN can also do it. No new invoice and no new purchase order; payments are always taken.
--    Only follow-ups written after this update count, so no account goes on HOLD on the first day.
-- 3. RETURN: when nothing is overdue any more, a request is printed and signed. EMON HASAN approves it in Requests (TRX ID,
--    customer's name, password). The account is open again, UNDER MONITORING, until he ends it.
-- 4. UNDER MONITORING: the balance, the open purchase orders and the new amount together may not pass the credit limit (no
--    limit written = 0). Above it, only with a signed request that EMON HASAN approved: one time, up to its amount, 14 days.
--    The invoice of a delivered purchase order is always made (the goods are gone, so it must be written).
-- 5. NOTICES: each written answer and each payment after a follow-up goes to EMON HASAN; 8:05 AM the list of the day goes to the
--    employees who work on it. Nothing is sent to a customer by itself.
-- Who works on it: EMON HASAN, and employees with "Customers" and "13 See Balances & History".
-- Run it before the version 3.99.860 is merged. The last line says "350 OK".
-- =====================================================================
begin;
do $$ begin
  if to_regclass('private.request_kinds') is null or to_regprocedure('public.main_director_id()') is null or to_regclass('public.payment_notices') is null then
    raise exception 'SQL 242, 301 or 315 is not on this server. Send this message to Claude.'; end if;
end $$;

-- ---------- 1. what is kept ----------
create table if not exists private.collection_accounts ( -- only accounts on HOLD or under monitoring
  customer_id uuid primary key references public.customers(id) on delete cascade,
  state text not null check (state in ('hold', 'monitoring')),
  since timestamptz not null default now(),
  note text, by_name text,
  told_paid boolean not null default false); -- the notice "paid, can be returned" went out

create table if not exists private.collection_log (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers(id) on delete cascade,
  at timestamptz not null default now(),
  by_id uuid default auth.uid(), by_name text,
  kind text not null check (kind in ('answer', 'hold', 'monitoring', 'end', 'request', 'rejected', 'approved')),
  answer text check (answer in ('no_answer', 'promised', 'more_time', 'says_paid', 'refused')),
  said text check (length(said) <= 500),  -- what the customer answered
  done text check (length(done) <= 500),  -- what the employee did
  promise_date date, promise_amount numeric(14,2),
  overdue numeric(14,2), next_on date);
create index if not exists collection_log_customer on private.collection_log (customer_id, id desc);
create index if not exists collection_log_answers on private.collection_log (id desc) where kind = 'answer';

create table if not exists private.account_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text not null unique,
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind text not null check (kind in ('return', 'limit')),
  amount numeric(14,2) check (kind = 'return' or amount > 0),
  balance numeric(14,2) not null, credit_limit numeric(14,2),
  reason text not null check (length(reason) between 3 and 300),
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'rejected')),
  requested_by uuid not null, requested_by_name text, created_at timestamptz not null default now(),
  decided_by_name text, decided_at timestamptz, decision_note text,
  used_for uuid, used_at timestamptz); -- the invoice or purchase order that used the approval
create unique index if not exists account_requests_one on private.account_requests (customer_id) where status = 'waiting';
create index if not exists account_requests_customer on private.account_requests (customer_id, created_at desc);

alter table private.collection_accounts enable row level security;
alter table private.collection_log enable row level security;
alter table private.account_requests enable row level security;
revoke all on private.collection_accounts, private.collection_log, private.account_requests from public, anon, authenticated;

-- ---------- 2. who works on it, and small helpers ----------
create or replace function private.collects() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.is_active() and public.can_write('customers') and public.sees_money(), false) $$;
create or replace function private.collection_ok() returns void
language plpgsql stable security definer set search_path = '' as $$
begin if not private.collects() then raise exception 'Not allowed' using errcode = '42501'; end if; end $$;
create or replace function private.customer_name(p_customer uuid) returns text
language sql stable security definer set search_path = '' as $$
  select upper(concat_ws(' ', c.first_name, nullif(btrim(c.middle_name), ''), c.last_name)) from public.customers c where c.id = p_customer $$;
create or replace function private.pesos(p numeric) returns text
language sql immutable set search_path = '' as $$ select 'PHP ' || to_char(coalesce(p, 0), 'FM999,999,999,990.00') $$;
create or replace function private.collection_answer(p text) returns text
language sql immutable set search_path = '' as $$
  select case p when 'no_answer' then 'NO ANSWER' when 'promised' then 'PROMISED TO PAY' when 'more_time' then 'ASKS FOR MORE TIME' when 'says_paid' then 'SAYS IT IS PAID' when 'refused' then 'REFUSES OR HAS A PROBLEM' end $$;

-- every account with something overdue, on HOLD or under monitoring (never a store's own account)
create or replace function private.collection_rows()
returns table (id uuid, state text, since timestamptz, overdue numeric, days int, invoices int, tries int, answer text, said text, done text, promise_date date, promise_amount numeric,
  answered_at timestamptz, answered_by text, sent_at timestamptz, paid_at timestamptz, next_on date)
language sql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
  with late as (
    select b.customer_id, sum(b.balance) amount, max(current_date - b.due_date)::int days, count(*)::int n
      from public.invoice_balances b where b.balance > 0.004 and b.due_date < current_date group by 1)
  select c.id, a.state, a.since, coalesce(l.amount, 0), coalesce(l.days, 0), coalesce(l.n, 0),
      (select count(*)::int from private.collection_log k where k.customer_id = c.id and k.kind = 'answer' and k.at > coalesce(p.at, '-infinity')),
      g.answer, g.said, g.done, g.promise_date, g.promise_amount, g.at, g.by_name, n.at, p.at,
      case when l.amount is null then null when g.at is null then current_date
        when p.at > g.at then p.at::date + 3 -- a part payment after the last answer
        else g.next_on end
    from public.customers c
    left join late l on l.customer_id = c.id
    left join private.collection_accounts a on a.customer_id = c.id
    left join lateral (select max(x.created_at) at from public.payments_received x where x.customer_id = c.id) p on true
    left join lateral (select k.* from private.collection_log k where k.customer_id = c.id and k.kind = 'answer' order by k.id desc limit 1) g on true
    left join lateral (select max(x.created_at) at from public.payment_notices x where x.customer_id = c.id) n on true
   where (l.amount is not null or a.state is not null) and not exists (select 1 from public.outlets o where o.customer_id = c.id)
$$;

create or replace function private.collection_write(p_customer uuid, p_kind text, p_said text default null, p_done text default null) returns void
language sql volatile security definer set search_path = '' as $$
  insert into private.collection_log (customer_id, kind, said, done, by_name)
  values (p_customer, p_kind, left(p_said, 500), left(p_done, 500), coalesce((select upper(p.full_name) from public.profiles p where p.id = auth.uid()), 'THE SYSTEM')) $$;

-- the logins that work on the Collection Area, without the Director
create or replace function private.collection_people() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where p.status = 'active' and (p.role = 'coadmin' or (p.role = 'staff' and p.modules @> array['customers', 'money']))
     and not exists (select 1 from public.employees e where e.profile_id = p.id and e.status <> 'active') $$;

-- ---------- 3. HOLD ----------
create or replace function private.collection_to_hold(p_customer uuid, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare nm text := private.customer_name(p_customer); u uuid; orders text;
begin
  insert into private.collection_accounts (customer_id, state, note, by_name)
  values (p_customer, 'hold', left(p_note, 300), coalesce((select upper(p.full_name) from public.profiles p where p.id = auth.uid()), 'THE SYSTEM'))
  on conflict (customer_id) do update set state = 'hold', since = now(), note = excluded.note, by_name = excluded.by_name, told_paid = false;
  perform private.collection_write(p_customer, 'hold', null, p_note);
  update private.account_requests set status = 'rejected', decided_at = now(), decided_by_name = 'THE SYSTEM', decision_note = 'The account is on HOLD.' where customer_id = p_customer and status = 'waiting';
  -- goods that did not leave yet
  select string_agg(o.order_no, ', ' order by o.order_no) into orders from public.customer_orders o where o.customer_id = p_customer and o.status in ('pending', 'approved') and o.delivered_at is null;
  for u in select public.main_director_id() union select * from private.collection_people() loop
    if u is distinct from auth.uid() then
      perform public.notify_user(u, 'ON HOLD · ' || nm, p_note || coalesce(' · Purchase orders not delivered yet: ' || orders, ''), 'collectarea/' || p_customer); end if;
  end loop;
end $$;

-- every morning: who goes on HOLD, who is paid, and the list of the day
create or replace function private.collection_morning() returns void
language plpgsql volatile security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare r record; u uuid; n int; total numeric; body text;
begin
  for r in select x.* from private.collection_rows() x join public.customers c on c.id = x.id
      where c.status = 'active' and x.overdue > 0 and x.state is distinct from 'hold' and x.tries >= 3 and x.next_on <= current_date loop
    perform private.collection_to_hold(r.id, r.tries || ' follow-ups without a payment · overdue ' || private.pesos(r.overdue) || ' · ' || r.days || ' days late');
  end loop;
  for r in select x.id from private.collection_rows() x join private.collection_accounts a on a.customer_id = x.id where a.state = 'hold' and not a.told_paid and x.overdue = 0 loop
    update private.collection_accounts set told_paid = true where customer_id = r.id;
    for u in select public.main_director_id() union select * from private.collection_people() loop
      perform public.notify_user(u, 'PAID · ' || private.customer_name(r.id), 'Nothing is overdue any more. The account stays on HOLD until its return is requested and approved.', 'collectarea/' || r.id);
    end loop;
  end loop;
  select count(*), sum(x.overdue), count(*) || ' to follow up · ' || private.pesos(sum(x.overdue)) || ' overdue'
      || case when count(*) filter (where x.state = 'hold') > 0 then ' · ' || count(*) filter (where x.state = 'hold') || ' on HOLD' else '' end
    into n, total, body from private.collection_rows() x where x.next_on <= current_date;
  if n = 0 then return; end if;
  for u in select * from private.collection_people() loop -- the Director has the same number in his 8:00 AM notice
    perform public.notify_user(u, 'Collection today · ' || n, body, 'collectarea');
  end loop;
end $$;

-- ---------- 4. what the screens call ----------
create or replace function public.collection_list() returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
begin
  perform private.collection_ok();
  return jsonb_build_object('day', current_date, 'boss', coalesce(public.is_main_director(), false),
    'rows', (select coalesce(jsonb_agg(to_jsonb(x) || jsonb_build_object('name', private.customer_name(x.id), 'account', c.account_no, 'status', c.status,
        'request', (select q.kind from private.account_requests q where q.customer_id = x.id and q.status = 'waiting')) order by x.next_on, x.days desc, x.overdue desc), '[]')
      from private.collection_rows() x join public.customers c on c.id = x.id),
    -- the report: every answer of the last 60 days, and what was paid after it (until the next answer)
    'reports', (select coalesce(jsonb_agg(to_jsonb(r) order by r.at desc), '[]') from (
      select k.customer_id id, private.customer_name(k.customer_id) as name, k.at, k.by_name, k.answer, k.said, k.done, k.promise_date, k.promise_amount, k.next_on,
          (select sum(p.amount) from public.payments_received p where p.customer_id = k.customer_id and p.created_at > k.at
             and p.created_at <= coalesce((select min(z.at) from private.collection_log z where z.customer_id = k.customer_id and z.kind = 'answer' and z.id > k.id), 'infinity')) paid
        from private.collection_log k where k.kind = 'answer' and k.at > now() - interval '60 days' order by k.id desc limit 300) r));
end $$;

create or replace function public.collection_account(p_customer uuid) returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare c public.customers;
begin
  perform private.collection_ok();
  select * into c from public.customers where id = p_customer;
  if c.id is null then return null; end if;
  return jsonb_build_object('day', current_date, 'boss', coalesce(public.is_main_director(), false),
    'row', (select to_jsonb(x) from private.collection_rows() x where x.id = p_customer),
    'balance', (select b.balance_due from public.customer_balances b where b.customer_id = p_customer),
    'orders', private.open_orders(p_customer, null),
    'log', (select coalesce(jsonb_agg(to_jsonb(k) - 'by_id' order by k.id desc), '[]') from (select * from private.collection_log l where l.customer_id = p_customer order by l.id desc limit 200) k),
    'requests', (select coalesce(jsonb_agg(to_jsonb(q) - 'requested_by' || jsonb_build_object('mine', q.requested_by = auth.uid(), 'open_until', case when q.kind = 'limit' and q.status = 'approved' then (q.decided_at + interval '14 days')::date end)
        order by q.created_at desc), '[]') from private.account_requests q where q.customer_id = p_customer));
end $$;

-- the open purchase orders of a customer (not invoiced yet)
create or replace function private.open_orders(p_customer uuid, p_but uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(o.total_amount), 0) from public.customer_orders o where o.customer_id = p_customer and o.status in ('pending', 'approved') and o.id is distinct from p_but $$;

-- HOLD and UNDER MONITORING beside a customer's name, for everyone in the office (no amount)
create or replace function public.account_marks() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_staff(), false) then return '{}'; end if;
  return (select coalesce(jsonb_object_agg(a.customer_id, a.state), '{}') from private.collection_accounts a);
end $$;

-- the answer of the customer, and what was done
create or replace function public.collection_save(p_customer uuid, p_data jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare x record; a text := p_data ->> 'answer'; s text := nullif(btrim(p_data ->> 'said'), ''); d text := nullif(btrim(p_data ->> 'done'), '');
  pd date := nullif(p_data ->> 'promise_date', '')::date; pa numeric := round(nullif(p_data ->> 'promise_amount', '')::numeric, 2); nx date; me text := (select upper(full_name) from public.profiles where id = auth.uid());
begin
  perform private.collection_ok();
  perform pg_advisory_xact_lock(hashtextextended('collection:' || p_customer, 0));
  select * into x from private.collection_rows() r where r.id = p_customer;
  if x.id is null or x.overdue <= 0 then raise exception 'Nothing is overdue on this account now.' using errcode = '22023'; end if;
  if private.collection_answer(a) is null then raise exception 'Choose what the customer answered.' using errcode = '22023'; end if;
  if d is null then raise exception 'Write what you did.' using errcode = '22023'; end if;
  if s is null and a <> 'no_answer' then raise exception 'Write what the customer said.' using errcode = '22023'; end if;
  if length(s) > 500 or length(d) > 500 then raise exception 'The note is too long.' using errcode = '22023'; end if;
  if a = 'promised' and (pd is null or pd < current_date or pd > current_date + 31) then raise exception 'Choose the promised date: today up to 31 days from now.' using errcode = '22023'; end if;
  if a = 'promised' and pa is not null and pa <= 0 then raise exception 'Check the promised amount.' using errcode = '22023'; end if;
  if a <> 'promised' then pd := null; pa := null; end if;
  nx := case a when 'promised' then pd + 1 when 'no_answer' then current_date + 2 when 'says_paid' then current_date + 1 else current_date + 3 end;
  insert into private.collection_log (customer_id, kind, answer, said, done, promise_date, promise_amount, overdue, next_on, by_name) values (p_customer, 'answer', a, s, d, pd, pa, x.overdue, nx, me);
  if auth.uid() is distinct from public.main_director_id() then
    perform public.notify_user(public.main_director_id(), private.collection_answer(a) || ' · ' || private.customer_name(p_customer),
      'Overdue ' || private.pesos(x.overdue) || coalesce(' · Customer: ' || s, '') || case when pd is not null then ' · Pays ' || coalesce(private.pesos(pa) || ' ', '') || 'on ' || upper(to_char(pd, 'Mon-DD-YYYY')) else '' end
        || ' · Done: ' || d || ' · Next follow-up ' || upper(to_char(nx, 'Mon-DD-YYYY')) || ' · by ' || coalesce(me, ''), 'collectarea/' || p_customer);
  end if;
  return jsonb_build_object('next_on', nx);
end $$;

-- EMON HASAN: on HOLD now, or the monitoring ends (a normal account again)
create or replace function public.collection_set(p_customer uuid, p_state text, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare now_is text; t text := nullif(btrim(p_note), '');
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Only EMON HASAN.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('collection:' || p_customer, 0));
  select a.state into now_is from private.collection_accounts a where a.customer_id = p_customer;
  if t is null then raise exception 'Write the reason.' using errcode = '22023'; end if;
  if p_state = 'hold' then
    if now_is = 'hold' then return; end if;
    if not exists (select 1 from private.collection_rows() r where r.id = p_customer) then raise exception 'This account is not in the Collection Area.' using errcode = '22023'; end if;
    perform private.collection_to_hold(p_customer, t);
  elsif p_state = 'end' then
    if now_is is distinct from 'monitoring' then raise exception 'This account is not under monitoring.' using errcode = '22023'; end if;
    delete from private.collection_accounts where customer_id = p_customer;
    update private.account_requests set status = 'rejected', decided_at = now(), decided_by_name = 'THE SYSTEM', decision_note = 'The monitoring ended.' where customer_id = p_customer and status = 'waiting';
    perform private.collection_write(p_customer, 'end', null, t);
  else raise exception 'Unknown action.' using errcode = '22023'; end if;
end $$;

-- ---------- 5. the signed requests ----------
create or replace function public.account_request(p_customer uuid, p_kind text, p_amount numeric, p_reason text) returns jsonb
language plpgsql volatile security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare x record; bal numeric; lim numeric; r private.account_requests; me text := (select upper(full_name) from public.profiles where id = auth.uid()); t text := btrim(coalesce(p_reason, ''));
begin
  perform private.collection_ok();
  perform pg_advisory_xact_lock(hashtextextended('collection:' || p_customer, 0));
  select * into x from private.collection_rows() q where q.id = p_customer;
  if p_kind = 'return' then
    if x.state is distinct from 'hold' then raise exception 'This account is not on HOLD.' using errcode = '22023'; end if;
    if x.overdue > 0 then raise exception 'The overdue balance % must be paid first.', private.pesos(x.overdue) using errcode = '22023'; end if;
  elsif p_kind = 'limit' then
    if x.state is distinct from 'monitoring' then raise exception 'This account is not under monitoring.' using errcode = '22023'; end if;
    if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount of the invoice or purchase order.' using errcode = '22023'; end if;
  else raise exception 'Unknown request.' using errcode = '22023'; end if;
  if length(t) < 3 then raise exception 'Write the reason.' using errcode = '22023'; end if;
  if exists (select 1 from private.account_requests q where q.customer_id = p_customer and q.status = 'waiting') then raise exception 'A request of this account is already waiting.' using errcode = '22023'; end if;
  select b.balance_due into bal from public.customer_balances b where b.customer_id = p_customer;
  select c.credit_limit into lim from public.customers c where c.id = p_customer;
  insert into private.account_requests (request_no, customer_id, kind, amount, balance, credit_limit, reason, requested_by, requested_by_name)
  values ('AR-' || to_char(now(), 'YYYYMM') || '-' || lpad(public.next_counter('AR' || to_char(now(), 'YYYYMM'))::text, 3, '0'), p_customer, p_kind, case when p_kind = 'limit' then round(p_amount, 2) end, coalesce(bal, 0), lim, left(t, 300), auth.uid(), me)
  returning * into r;
  perform private.collection_write(p_customer, 'request', null, r.request_no || case when p_kind = 'return' then ' · Return of the account' else ' · Over the limit · ' || private.pesos(r.amount) end || ' · ' || r.reason);
  if auth.uid() is distinct from public.main_director_id() then
    perform public.notify_user(public.main_director_id(), case when p_kind = 'return' then 'Return from HOLD · ' else 'Over the limit · ' end || private.customer_name(p_customer),
      r.request_no || coalesce(' · ' || private.pesos(r.amount), '') || ' · ' || r.reason || ' · by ' || coalesce(me, '') || ' · the signed paper comes to you', 'requests'); end if;
  return jsonb_build_object('id', r.id, 'no', r.request_no);
end $$;

create or replace function private.req_account(p_kind text) returns setof private.request_row
language sql stable security definer set search_path = '' as $$
  select q.id, q.created_at, q.request_no, private.customer_name(q.customer_id),
    case when q.kind = 'return' then 'Return from HOLD' else 'Over the credit limit · ' || private.pesos(q.amount) end,
    q.status, q.decided_at, q.decided_by_name, 'collectarea/' || q.customer_id, array[q.requested_by],
    jsonb_build_object('name', jsonb_build_array(private.customer_name(q.customer_id), concat_ws(' ', c.first_name, c.last_name))),
    jsonb_build_array(jsonb_build_array('Account No', c.account_no), jsonb_build_array('Amount', case when q.kind = 'limit' then private.pesos(q.amount) end),
      jsonb_build_array('Balance Now', private.pesos((select b.balance_due from public.customer_balances b where b.customer_id = c.id))),
      jsonb_build_array('Credit Limit', coalesce(private.pesos(c.credit_limit), 'NOT SET')), jsonb_build_array('Reason', q.reason), jsonb_build_array('Asked By', q.requested_by_name))
  from private.account_requests q join public.customers c on c.id = q.customer_id where q.kind = p_kind $$;
create or replace function private.req_return() returns setof private.request_row language sql stable security definer set search_path = '' as $$ select * from private.req_account('return') $$;
create or replace function private.req_limit() returns setof private.request_row language sql stable security definer set search_path = '' as $$ select * from private.req_account('limit') $$;

create or replace function private.req_account_decide(p_id uuid, p_action text, p_note text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare r private.account_requests; ok boolean := p_action = 'approve'; me text := (select upper(full_name) from public.profiles where id = auth.uid()); od numeric;
begin
  select * into r from private.account_requests where id = p_id;
  perform pg_advisory_xact_lock(hashtextextended('collection:' || r.customer_id, 0));
  select * into r from private.account_requests where id = p_id for update;
  if r.id is null or r.status <> 'waiting' then raise exception 'This request is no longer waiting.'; end if;
  if ok and r.kind = 'return' then
    select x.overdue into od from private.collection_rows() x where x.id = r.customer_id;
    if od > 0 then raise exception 'An invoice became overdue again: %. It must be paid first.', private.pesos(od); end if;
    update private.collection_accounts set state = 'monitoring', since = now(), note = r.request_no, by_name = me, told_paid = false where customer_id = r.customer_id and state = 'hold';
    if not found then raise exception 'This account is not on HOLD any more.'; end if;
  elsif ok and not exists (select 1 from private.collection_accounts a where a.customer_id = r.customer_id and a.state = 'monitoring') then raise exception 'This account is not under monitoring any more.'; end if;
  update private.account_requests set status = case when ok then 'approved' else 'rejected' end, decided_by_name = me, decided_at = now(), decision_note = nullif(left(btrim(p_note), 300), '') where id = p_id;
  perform private.collection_write(r.customer_id, case when not ok then 'rejected' when r.kind = 'return' then 'monitoring' else 'approved' end, null, r.request_no || coalesce(' · ' || private.pesos(r.amount), '') || coalesce(' · ' || nullif(btrim(p_note), ''), ''));
  if r.requested_by is distinct from auth.uid() then
    perform public.notify_user(r.requested_by, case when ok then 'APPROVED · ' else 'NOT APPROVED · ' end || private.customer_name(r.customer_id),
      r.request_no || case when not ok then coalesce(' · ' || nullif(btrim(p_note), ''), '') when r.kind = 'return' then ' · The account is open again, UNDER MONITORING' else ' · One invoice or purchase order up to ' || private.pesos(r.amount) || ', within 14 days' end, 'collectarea/' || r.customer_id); end if;
end $$;

insert into private.request_kinds (kind, label, rows_fn, decide_fn, ask) values
  ('acct_return', 'Return from HOLD', 'private.req_return', 'private.req_account_decide', '[{"key": "name", "label": "Customer''s full name"}]'),
  ('acct_limit', 'Over the Credit Limit', 'private.req_limit', 'private.req_account_decide', '[{"key": "name", "label": "Customer''s full name"}]')
on conflict (kind) do update set label = excluded.label, rows_fn = excluded.rows_fn, decide_fn = excluded.decide_fn, ask = excluded.ask;

-- how many wait for him (the dashboard)
create or replace function public.account_requests_waiting() returns integer
language sql stable security definer set search_path = '' as $$
  select case when coalesce(public.is_admin(), false) then (select count(*)::int from private.account_requests where status = 'waiting') else 0 end $$;

-- ---------- 6. the lock: a new invoice or purchase order ----------
create or replace function private.account_gate(p_customer uuid, p_amount numeric, p_record uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare st text; bal numeric; lim numeric; total numeric; pass uuid;
begin
  select a.state into st from private.collection_accounts a where a.customer_id = p_customer for update;
  if st is null then return; end if;
  if st = 'hold' then raise exception 'ON HOLD: this account is under collection. Nothing new can be recorded until it is paid and EMON HASAN approves its return.' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 then return; end if;
  select coalesce(b.balance_due, 0) into bal from public.customer_balances b where b.customer_id = p_customer;
  select coalesce(c.credit_limit, 0) into lim from public.customers c where c.id = p_customer;
  total := coalesce(bal, 0) + private.open_orders(p_customer, p_record) + p_amount;
  if total <= lim + 0.004 then return; end if;
  -- the approved request: used already by this same record, or a free one
  select q.id into pass from private.account_requests q where q.customer_id = p_customer and q.kind = 'limit' and q.status = 'approved' and q.amount >= p_amount - 0.004
      and (q.used_for = p_record or (q.used_for is null and q.decided_at > now() - interval '14 days')) order by (q.used_for is not null) desc, q.amount limit 1 for update;
  if pass is null then
    raise exception 'OVER THE CREDIT LIMIT: this account is under monitoring. With this amount it would owe more than its limit. Open the Collection Area and make an Over the Limit request for EMON HASAN.' using errcode = '22023'; end if;
  update private.account_requests set used_for = p_record, used_at = coalesce(used_at, now()) where id = pass;
end $$;

create or replace function private.invoice_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ctx text;
begin
  get diagnostics ctx = pg_context;
  -- the goods of a purchase order that was accepted before are delivered: the invoice is always written
  if ctx ~ 'function (public\.)?(complete_customer_order|ins_bill_account)\(' then return new; end if;
  perform private.account_gate(new.customer_id, new.total_amount, new.id);
  return new;
end $$;
drop trigger if exists aa_collection on public.customer_invoices;
create trigger aa_collection before insert on public.customer_invoices for each row execute function private.invoice_gate();

create or replace function private.order_gate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('pending', 'approved') then
    if tg_op = 'INSERT' then perform private.account_gate(new.customer_id, new.total_amount, new.id);
    elsif new.customer_id is distinct from old.customer_id or coalesce(new.total_amount, 0) > coalesce(old.total_amount, 0) or (old.status = 'pending' and new.status = 'approved') then
      perform private.account_gate(new.customer_id, new.total_amount, new.id); end if;
  elsif tg_op = 'UPDATE' and new.status = 'cancelled' and old.status <> 'cancelled' then -- the approval is free again
    update private.account_requests set used_for = null, used_at = null where used_for = new.id; end if;
  return new;
end $$;
drop trigger if exists aa_collection on public.customer_orders;
create trigger aa_collection before insert or update of status, total_amount, customer_id on public.customer_orders for each row execute function private.order_gate();

-- a payment after a follow-up: EMON HASAN and the employee who wrote the last answer are told. It never stops a payment.
create or replace function private.collection_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k record; st text; u uuid;
begin
  begin
    select a.state into st from private.collection_accounts a where a.customer_id = new.customer_id;
    select l.by_id into k from private.collection_log l where l.customer_id = new.customer_id and l.kind = 'answer'
      and l.at > coalesce((select max(p.created_at) from public.payments_received p where p.customer_id = new.customer_id and p.id <> new.id), '-infinity') order by l.id desc limit 1;
    if not found and st is distinct from 'hold' then return null; end if;
    for u in select public.main_director_id() union select k.by_id loop
      if u is distinct from auth.uid() then
        perform public.notify_user(u, 'PAYMENT AFTER FOLLOW-UP · ' || private.customer_name(new.customer_id), private.pesos(new.amount) || ' · ' || coalesce(new.receipt_no, '') || case when st = 'hold' then ' · The account is still on HOLD' else '' end, 'collectarea/' || new.customer_id); end if;
    end loop;
  exception when others then null; end;
  return null;
end $$;
drop trigger if exists collection_paid on public.payments_received;
create trigger collection_paid after insert on public.payments_received for each row execute function private.collection_paid();

-- ---------- 7. who may call what ----------
revoke execute on function private.collects(), private.collection_ok(), private.customer_name(uuid), private.pesos(numeric), private.collection_answer(text), private.collection_rows(), private.collection_write(uuid, text, text, text),
  private.collection_people(), private.collection_to_hold(uuid, text), private.collection_morning(), private.open_orders(uuid, uuid), private.req_account(text), private.req_return(), private.req_limit(),
  private.req_account_decide(uuid, text, text), private.account_gate(uuid, numeric, uuid), private.invoice_gate(), private.order_gate(), private.collection_paid() from public, anon, authenticated;
revoke execute on function public.collection_list(), public.collection_account(uuid), public.account_marks(), public.collection_save(uuid, jsonb), public.collection_set(uuid, text, text),
  public.account_request(uuid, text, numeric, text), public.account_requests_waiting() from public, anon;
grant execute on function public.collection_list(), public.collection_account(uuid), public.account_marks(), public.collection_save(uuid, jsonb), public.collection_set(uuid, text, text),
  public.account_request(uuid, text, numeric, text), public.account_requests_waiting() to authenticated;

-- 8:05 AM Manila = 00:05 UTC
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'emon-collection-morning';
    perform cron.schedule('emon-collection-morning', '5 0 * * *', 'select private.collection_morning()');
  end if;
end $$;
commit;

notify pgrst, 'reload schema';
select '350 OK - Collection Area ready: ' || (select count(*) from private.collection_rows()) || ' accounts to follow up, '
  || (select count(*) from private.collection_accounts where state = 'hold') || ' on HOLD'
  || case when exists (select 1 from pg_extension where extname = 'pg_cron') then ' (every morning at 8:05 AM)' else ' (no pg_cron: nothing happens by itself in the morning)' end as result;
