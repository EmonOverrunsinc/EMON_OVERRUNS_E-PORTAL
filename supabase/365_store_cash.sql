-- 3.99.915: THE CASH ACCOUNT OF EVERY STORE, like a bank account. Safe to run again. It changes no saved record.
--  * IN: the cash of the daily sales (GCash is not cash in the store). OUT: the daily operation cost, every cash out and every collection
--  * the balance is the CASH ON HAND in the store: what EMON HASAN still has to collect or deposit. It is worked out from the
--    saved records each time (no copy), so a corrected sales report is right here too
--  * it starts on a day that the Director chooses, with the cash that was in the store before the sales of that day
--  * COLLECT: the server checks in one step (balance, records, twice, rejected report, account on hold). All fine = SUCCESSFUL: a Cash
--    Out is saved (and a Bank Deposit when it went to the bank), so the store page and the statements have it too. Else it is ON HOLD
--  * a successful collection, and a cash out of a day with VERIFIED sales, is never changed or deleted: a mistake is corrected by
--    a new transaction that points to it
-- Only the Director. Needs 113, 128, 135, 148, 290, 314 and 319.
begin;

do $$ begin
  if to_regclass('public.sales_checks') is null or to_regprocedure('private.ledger_keep()') is null or to_regclass('public.outlet_closures') is null then
    raise exception 'Run 128, 314_sales_check.sql and 319_ledger_kept.sql first'; end if;
end $$;

-- ---------- 1. the tables ----------
create table if not exists public.store_cash_accounts (
  outlet_id uuid primary key references public.outlets(id) on delete restrict,
  start_day date not null,
  start_amount numeric(14,2) not null check (start_amount >= 0),
  started_by uuid default auth.uid(), started_by_name text, started_at timestamptz not null default now(),
  held boolean not null default false, held_why text check (char_length(held_why) <= 300), held_at timestamptz,
  history jsonb not null default '[]'                -- every start and every hold, oldest first
);
create table if not exists public.store_cash_moves (
  id uuid primary key,                               -- made by the page: pressed twice = saved once
  no text not null unique,
  outlet_id uuid not null references public.outlets(id) on delete restrict,
  kind text not null check (kind in ('collect', 'fix')),
  day date not null,
  amount numeric(14,2) not null check (amount <> 0 and (kind = 'fix' or amount > 0)),  -- out of the store; a correction can be minus (back in)
  way text not null check (way in ('cash', 'bank')),
  person text not null check (char_length(person) between 1 and 120),
  ref text check (char_length(ref) <= 80),
  note text check (char_length(note) <= 300),
  status text not null check (status in ('done', 'hold', 'cancelled')),
  checks jsonb not null default '[]',
  released boolean not null default false,
  fix_of uuid,                                       -- the cash out that is corrected (outlet_expenses)
  expense_id uuid, deposit_id uuid,                  -- what was saved in the store's book
  before_amount numeric(14,2), after_amount numeric(14,2),
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  done_at timestamptz, cancelled_at timestamptz, cancel_note text check (char_length(cancel_note) <= 300)
);
create index if not exists store_cash_moves_outlet on public.store_cash_moves (outlet_id, created_at desc);
create unique index if not exists store_cash_moves_expense on public.store_cash_moves (expense_id) where expense_id is not null;
create index if not exists store_cash_moves_fix on public.store_cash_moves (fix_of) where fix_of is not null;

do $$ declare t text; begin
  foreach t in array array['store_cash_accounts', 'store_cash_moves'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t); -- every change goes through the functions below
    execute format('drop policy if exists "store cash: read" on public.%I', t);
    execute format('create policy "store cash: read" on public.%I for select to authenticated using ((select public.is_admin()))', t);
    if to_regprocedure('public.known_device()') is not null then
      execute format('drop policy if exists "approved device only" on public.%I', t);
      execute format('create policy "approved device only" on public.%I as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()))', t);
    end if;
    execute format('drop trigger if exists zz_ledger_keep on public.%I', t);
  end loop;
end $$;
create trigger zz_ledger_keep after delete on public.store_cash_moves for each row execute function private.ledger_keep();
do $$ begin if to_regprocedure('private.work_watch()') is not null then perform private.work_watch(); end if; end $$;

-- ---------- 2. the store's book: a correction can be minus, and a verified cash out is locked ----------
do $$ declare c text; begin
  for c in select conname from pg_constraint where conrelid = 'public.outlet_expenses'::regclass and contype = 'c' and pg_get_constraintdef(oid) ~ '\(amount' loop
    execute format('alter table public.outlet_expenses drop constraint %I', c);
  end loop;
  alter table public.outlet_expenses add constraint outlet_expenses_amount_check check (amount > 0 or (amount < 0 and kind in ('cashout', 'deposit')));
end $$;
-- a cash out written on the store page stays open until the sales report of its day is VERIFIED
create or replace function private.store_cash_locked(p_outlet uuid, p_day date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.store_cash_accounts a where a.outlet_id = p_outlet and a.start_day <= p_day)
     and exists (select 1 from public.sales_checks c join public.outlet_sales s on s.id = c.sale_id where s.outlet_id = p_outlet and s.sale_date = p_day and c.status = 'verified')
$$;
create or replace function private.store_cash_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'DELETE' and new.amount < 0 and (tg_op = 'INSERT' or new.amount is distinct from old.amount) and coalesce(current_setting('eo.cash_fix', true), '') <> 'on' then
    raise exception 'Enter the amount.' using errcode = '22023'; end if;
  if tg_op = 'INSERT' then return new; end if;
  if tg_op = 'UPDATE' and (new.outlet_id, new.exp_date, new.kind, new.amount, new.payee) is not distinct from (old.outlet_id, old.exp_date, old.kind, old.amount, old.payee) then return new; end if;
  if exists (select 1 from public.store_cash_moves m where old.id in (m.expense_id, m.deposit_id))
     or (old.kind = 'cashout' and private.store_cash_locked(old.outlet_id, old.exp_date)) then
    raise exception 'This cash out is locked. Correct it in the Cash Account.' using errcode = '22023'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists store_cash_lock on public.outlet_expenses;
create trigger store_cash_lock before insert or update or delete on public.outlet_expenses for each row execute function private.store_cash_lock();

-- ---------- 3. the lines and the balance ----------
create or replace function private.store_cash_lines(p_outlet uuid, p_from date, p_to date)
returns table (id uuid, day date, ord int, at timestamptz, kind text, amount numeric)
language sql stable security definer set search_path = '' as $$
  select s.id, s.sale_date, 1, s.created_at, 'sale', s.cash from public.outlet_sales s where s.outlet_id = p_outlet and s.sale_date between p_from and p_to and s.cash <> 0
  union all
  select e.id, e.exp_date, case e.kind when 'daily' then 2 else 3 end, e.created_at, e.kind, -e.amount from public.outlet_expenses e
   where e.outlet_id = p_outlet and e.exp_date between p_from and p_to and e.kind in ('daily', 'cashout')
$$;
create or replace function private.store_cash_now(p_outlet uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(a.start_amount, 0) + coalesce((select sum(l.amount) from private.store_cash_lines(p_outlet, coalesce(a.start_day, '-infinity'), (now() at time zone 'Asia/Manila')::date) l), 0)
    from (select 1) one left join public.store_cash_accounts a on a.outlet_id = p_outlet
$$;
-- the days with no sales report, up to yesterday (not an approved non-working day)
create or replace function private.store_cash_missing(p_outlet uuid, p_from date) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(g.d::date order by g.d), '{}') from public.outlets o,
    generate_series(greatest(p_from, (now() at time zone 'Asia/Manila')::date - 400)::timestamp, ((now() at time zone 'Asia/Manila')::date - 1)::timestamp, interval '1 day') g(d)
   where o.id = p_outlet and o.status = 'active'
     and not exists (select 1 from public.outlet_sales s where s.outlet_id = o.id and s.sale_date = g.d::date)
     and not exists (select 1 from public.outlet_closures c where c.outlet_id = o.id and c.day = g.d::date and c.status = 'approved')
$$;
revoke execute on function private.store_cash_locked(uuid, date), private.store_cash_lock(), private.store_cash_lines(uuid, date, date), private.store_cash_now(uuid), private.store_cash_missing(uuid, date) from public, anon, authenticated;

-- every store: the cash on hand, the days not reported, the last time cash was taken out
create or replace function public.store_cash_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name, 'status', o.status, 'start_day', a.start_day, 'held', coalesce(a.held, false),
      'balance', private.store_cash_now(o.id), 'missing', case when a.outlet_id is not null then cardinality(private.store_cash_missing(o.id, a.start_day)) end,
      'last_day', l.exp_date, 'last_amount', l.amount, 'last_sale', (select max(s.sale_date) from public.outlet_sales s where s.outlet_id = o.id),
      'on_hold', (select count(*) from public.store_cash_moves m where m.outlet_id = o.id and m.status = 'hold')) order by o.code), '[]')
    from public.outlets o left join public.store_cash_accounts a on a.outlet_id = o.id
    left join lateral (select e.exp_date, e.amount from public.outlet_expenses e where e.outlet_id = o.id and e.kind = 'cashout' and e.amount > 0 order by e.exp_date desc, e.created_at desc limit 1) l on true);
end $$;

-- one account: the lines of a month with the balance before it
create or replace function public.store_cash_of(p_outlet uuid, p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.store_cash_accounts; today date := (now() at time zone 'Asia/Manila')::date; f date; t date; first_day date;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into a from public.store_cash_accounts x where x.outlet_id = p_outlet;
  f := date_trunc('month', coalesce(p_month, today))::date; t := least((f + interval '1 month')::date - 1, today);
  select least((select min(s.sale_date) from public.outlet_sales s where s.outlet_id = p_outlet), (select min(e.exp_date) from public.outlet_expenses e where e.outlet_id = p_outlet and e.kind in ('daily', 'cashout'))) into first_day;
  if a.outlet_id is not null then f := greatest(f, a.start_day); end if;
  return jsonb_build_object(
    'store', (select jsonb_build_object('id', o.id, 'code', o.code, 'name', o.name, 'address', o.address, 'status', o.status, 'branch_id', o.branch_id) from public.outlets o where o.id = p_outlet),
    'start', case when a.outlet_id is not null then jsonb_build_object('day', a.start_day, 'amount', a.start_amount, 'by', a.started_by_name, 'at', a.started_at) end,
    'held', coalesce(a.held, false), 'held_why', a.held_why, 'first_day', first_day, 'balance', private.store_cash_now(p_outlet),
    'opening', coalesce(a.start_amount, 0) + coalesce((select sum(l.amount) from private.store_cash_lines(p_outlet, coalesce(a.start_day, '-infinity'), f - 1) l), 0),
    'from', f, 'to', t,
    'missing', case when a.outlet_id is not null then to_jsonb(private.store_cash_missing(p_outlet, a.start_day)) else '[]' end,
    'holds', (select coalesce(jsonb_agg(to_jsonb(m) order by m.created_at), '[]') from public.store_cash_moves m where m.outlet_id = p_outlet and m.status = 'hold'),
    'lines', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', l.id, 'day', l.day, 'kind', l.kind, 'amount', l.amount, 'who', coalesce(e.payee, s.created_by_name, e.created_by_name), 'by', coalesce(e.created_by_name, s.created_by_name), 'note', coalesce(e.note, s.note), 'at', l.at,
          'check', c.status, 'locked', case when l.kind = 'cashout' then m.id is not null or private.store_cash_locked(p_outlet, l.day) end, 'changed', case when exists (select 1 from public.record_changes r where r.target_table in ('outlet_sales', 'outlet_expenses') and r.target_id::text = l.id::text and r.action = 'edited') then true end,
          'move', case when m.id is not null then jsonb_build_object('id', m.id, 'no', m.no, 'kind', m.kind, 'way', m.way, 'ref', m.ref, 'before', m.before_amount, 'after', m.after_amount, 'fix_of', m.fix_of, 'released', m.released, 'done_at', m.done_at) end,
          'fixed', (select sum(x.amount) from public.store_cash_moves x where x.fix_of = l.id and x.status = 'done')))
        order by l.day, l.ord, l.at, l.id), '[]')
      from private.store_cash_lines(p_outlet, f, t) l
      left join public.outlet_sales s on s.id = l.id and l.kind = 'sale' left join public.sales_checks c on c.sale_id = s.id
      left join public.outlet_expenses e on e.id = l.id and l.kind <> 'sale' left join public.store_cash_moves m on m.expense_id = e.id));
end $$;

-- the cash a month starts with, for the store page and its papers (Cash Left): the Director, and the store's own employees who may see balances
create or replace function public.store_cash_open(p_outlet uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.store_cash_accounts; f date := date_trunc('month', p_month)::date;
begin
  if not coalesce(public.is_admin() or (public.has_module('outlets') and public.has_module('money') and public.outlet_mine(p_outlet)), false) then return null; end if;
  select * into a from public.store_cash_accounts x where x.outlet_id = p_outlet;
  if a.outlet_id is null or a.start_day >= (f + interval '1 month')::date then return null; end if;
  f := greatest(f, a.start_day);
  return jsonb_build_object('from', f, 'amount', a.start_amount + coalesce((select sum(l.amount) from private.store_cash_lines(p_outlet, a.start_day, f - 1) l), 0));
end $$;

-- ---------- 4. the start, and HOLD ----------
create or replace function public.store_cash_start(p_outlet uuid, p_day date, p_amount numeric) returns numeric
language plpgsql security definer set search_path = '' as $$
declare me text; today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.outlets o where o.id = p_outlet for update;
  if not found then raise exception 'Store not found.' using errcode = '22023'; end if;
  if p_day is null or p_day > today or p_day < date '2020-01-01' then raise exception 'Check the date.' using errcode = '22023'; end if;
  if p_amount is null or p_amount < 0 or p_amount > 99999999 then raise exception 'Check the amount.' using errcode = '22023'; end if;
  if exists (select 1 from public.store_cash_moves m where m.outlet_id = p_outlet and m.status <> 'cancelled') then
    raise exception 'The account is in use. Its start is not changed any more.' using errcode = '22023'; end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  insert into public.store_cash_accounts as x (outlet_id, start_day, start_amount, started_by_name, history)
    values (p_outlet, p_day, round(p_amount, 2), me, jsonb_build_array(jsonb_build_object('what', 'start', 'day', p_day, 'amount', round(p_amount, 2), 'by', me, 'at', now())))
    on conflict (outlet_id) do update set start_day = excluded.start_day, start_amount = excluded.start_amount, started_by = auth.uid(), started_by_name = me, started_at = now(), history = x.history || excluded.history;
  return private.store_cash_now(p_outlet);
end $$;
create or replace function public.store_cash_hold(p_outlet uuid, p_held boolean, p_why text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare me text; w text := nullif(left(btrim(coalesce(p_why, '')), 300), '');
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_held is null or (p_held and w is null) then raise exception 'Enter the reason.' using errcode = '22023'; end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  perform 1 from public.outlets o where o.id = p_outlet for update;
  update public.store_cash_accounts x set held = p_held, held_why = case when p_held then w end, held_at = case when p_held then now() end,
    history = x.history || jsonb_build_array(jsonb_build_object('what', case when p_held then 'hold' else 'open' end, 'why', w, 'by', me, 'at', now())) where x.outlet_id = p_outlet;
  if not found then raise exception 'Start the Cash Account first.' using errcode = '22023'; end if;
end $$;

-- ---------- 5. COLLECT: every check and the saving in one step ----------
create or replace function private.store_cash_checks(m public.store_cash_moves, p_now numeric) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.store_cash_accounts; r jsonb := '[]'; miss int; n text; d text;
begin
  select * into a from public.store_cash_accounts x where x.outlet_id = m.outlet_id;
  -- the money is really there
  r := r || jsonb_build_object('k', 'balance', 'ok', p_now >= m.amount, 'say', case when p_now < m.amount then 'Only ' || private.php(p_now) || ' is in the store.' end);
  -- the records: a day with no report is told, it does not stop the money that is there
  miss := cardinality(private.store_cash_missing(m.outlet_id, a.start_day));
  r := r || jsonb_build_object('k', 'records', 'ok', true, 'warn', miss > 0, 'say', case when miss > 0 then miss || case when miss = 1 then ' day has' else ' days have' end || ' no sales report yet.' end);
  -- clearance: the same cash taken twice, or a sales report that was REJECTED and not corrected yet
  select coalesce(x.no, 'Cash Out') into n from public.outlet_expenses e left join public.store_cash_moves x on x.expense_id = e.id
   where e.outlet_id = m.outlet_id and e.kind = 'cashout' and e.exp_date = m.day and e.amount = m.amount
     and not exists (select 1 from public.store_cash_moves f where f.fix_of = e.id and f.status = 'done') limit 1;
  if n is null then select x.no into n from public.store_cash_moves x where x.outlet_id = m.outlet_id and x.id <> m.id and x.kind = 'collect' and x.status in ('done', 'hold') and x.created_at > m.created_at - interval '2 minutes' and x.created_at <= m.created_at limit 1; end if;
  select string_agg(upper(to_char(s.sale_date, 'FMMonth DD')), ', ' order by s.sale_date) into d from public.sales_checks c join public.outlet_sales s on s.id = c.sale_id
   where s.outlet_id = m.outlet_id and s.sale_date >= a.start_day and c.status = 'rejected';
  r := r || jsonb_build_object('k', 'clear', 'ok', n is null and d is null, 'say', nullif(concat_ws(' ', 'The same cash may be taken twice: see ' || n || '.', 'Sales report REJECTED: ' || d || '.'), ''));
  -- the account
  r := r || jsonb_build_object('k', 'open', 'ok', not a.held, 'say', case when a.held then 'The account is on hold: ' || a.held_why end);
  return r;
end $$;
-- save a checked transaction in the store's book
create or replace function private.store_cash_done(p_id uuid, p_now numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.store_cash_moves; e uuid; d uuid; nt text;
begin
  select * into m from public.store_cash_moves x where x.id = p_id;
  nt := concat_ws(' · ', m.no, case when m.way = 'bank' then 'BANK DEPOSIT' end, m.ref, m.note);
  perform set_config('eo.cash_fix', 'on', true);
  insert into public.outlet_expenses (outlet_id, exp_date, kind, payee, amount, note, created_by, created_by_name) values (m.outlet_id, m.day, 'cashout', m.person, m.amount, left(nt, 500), auth.uid(), upper(m.created_by_name)) returning id into e;
  if m.way = 'bank' then
    insert into public.outlet_expenses (outlet_id, exp_date, kind, payee, amount, note, created_by, created_by_name) values (m.outlet_id, m.day, 'deposit', m.person, m.amount, left(nt, 500), auth.uid(), upper(m.created_by_name)) returning id into d; end if;
  perform set_config('eo.cash_fix', '', true);
  update public.store_cash_moves set status = 'done', expense_id = e, deposit_id = d, before_amount = p_now, after_amount = p_now - m.amount, done_at = now() where id = p_id;
end $$;
revoke execute on function private.store_cash_checks(public.store_cash_moves, numeric), private.store_cash_done(uuid, numeric) from public, anon, authenticated;

-- p_seen: the cash on hand that the person saw; when a sale or a cash out came in between, nothing is saved
create or replace function public.store_cash_collect(p_id uuid, p_outlet uuid, p_day date, p_amount numeric, p_way text, p_person text, p_ref text, p_note text, p_seen numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.store_cash_moves; now_ numeric; c jsonb; me text; y text; today date := (now() at time zone 'Asia/Manila')::date; st date;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.outlets o where o.id = p_outlet for update; -- one after the other, and no sale or cash out comes in between
  if not found then raise exception 'Store not found.' using errcode = '22023'; end if;
  select * into m from public.store_cash_moves x where x.id = p_id;
  if m.id is not null then return to_jsonb(m); end if;
  select a.start_day into st from public.store_cash_accounts a where a.outlet_id = p_outlet;
  if st is null then raise exception 'Start the Cash Account first.' using errcode = '22023'; end if;
  if p_day is null or p_day > today or p_day < st then raise exception 'Check the date.' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 or p_amount <> round(p_amount, 2) then raise exception 'Enter the amount.' using errcode = '22023'; end if;
  if p_way not in ('cash', 'bank') or p_way is null then raise exception 'Choose Collect or Bank Deposit.' using errcode = '22023'; end if;
  if btrim(coalesce(p_person, '')) = '' then raise exception 'Enter who gets the cash.' using errcode = '22023'; end if;
  now_ := private.store_cash_now(p_outlet);
  if p_seen is distinct from now_ then return jsonb_build_object('status', 'changed', 'balance', now_); end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  y := to_char(today, 'YYYY');
  insert into public.store_cash_moves (id, no, outlet_id, kind, day, amount, way, person, ref, note, status, created_by_name)
    values (p_id, 'COL-' || y || '-' || lpad(public.next_counter('COL-' || y)::text, 4, '0'), p_outlet, 'collect', p_day, p_amount, p_way, left(upper(btrim(p_person)), 120), nullif(left(btrim(coalesce(p_ref, '')), 80), ''), nullif(left(btrim(coalesce(p_note, '')), 300), ''), 'hold', me)
    returning * into m;
  c := private.store_cash_checks(m, now_);
  update public.store_cash_moves set checks = c where id = p_id;
  if not exists (select 1 from jsonb_array_elements(c) x where not (x ->> 'ok')::boolean) then perform private.store_cash_done(p_id, now_); end if;
  return (select to_jsonb(x) from public.store_cash_moves x where x.id = p_id);
end $$;

-- a transaction on hold: RELEASE (the Director looked at it; the balance and the account are still checked) or CANCEL
create or replace function public.store_cash_release(p_id uuid, p_ok boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m public.store_cash_moves; now_ numeric; c jsonb; o uuid;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select x.outlet_id into o from public.store_cash_moves x where x.id = p_id;
  perform 1 from public.outlets q where q.id = o for update;
  select * into m from public.store_cash_moves x where x.id = p_id for update;
  if m.id is null then raise exception 'Transaction not found.' using errcode = '22023'; end if;
  if m.status <> 'hold' then raise exception 'This transaction is not on hold any more.' using errcode = '22023'; end if;
  if not coalesce(p_ok, false) then
    update public.store_cash_moves set status = 'cancelled', cancelled_at = now(), cancel_note = nullif(left(btrim(coalesce(p_note, '')), 300), '') where id = p_id;
  else
    now_ := private.store_cash_now(o); c := private.store_cash_checks(m, now_);
    update public.store_cash_moves set checks = c where id = p_id;
    if not exists (select 1 from jsonb_array_elements(c) x where x ->> 'k' <> 'clear' and not (x ->> 'ok')::boolean) then
      update public.store_cash_moves set released = true where id = p_id; perform private.store_cash_done(p_id, now_); end if;
  end if;
  return (select to_jsonb(x) from public.store_cash_moves x where x.id = p_id);
end $$;

-- ---------- 6. CORRECT: the saved cash out stays; the difference is a new transaction that points to it ----------
create or replace function public.store_cash_fix(p_id uuid, p_expense uuid, p_right numeric, p_why text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.outlet_expenses; src public.store_cash_moves; m public.store_cash_moves; a public.store_cash_accounts; now_ numeric; cur numeric; diff numeric; me text; y text; o uuid; today date := (now() at time zone 'Asia/Manila')::date;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select x.outlet_id into o from public.outlet_expenses x where x.id = p_expense;
  perform 1 from public.outlets q where q.id = o for update;
  select * into m from public.store_cash_moves x where x.id = p_id;
  if m.id is not null then return to_jsonb(m); end if;
  select * into e from public.outlet_expenses x where x.id = p_expense;
  select * into src from public.store_cash_moves x where x.expense_id = p_expense;
  select * into a from public.store_cash_accounts x where x.outlet_id = o;
  if e.id is null or e.kind <> 'cashout' or src.kind = 'fix' then raise exception 'Only a cash out is corrected here.' using errcode = '22023'; end if;
  if a.outlet_id is null or e.exp_date < a.start_day then raise exception 'This cash out is from before the start of the account.' using errcode = '22023'; end if;
  if a.held then raise exception 'The account is on hold: %', a.held_why using errcode = '22023'; end if;
  if p_right is null or p_right < 0 or p_right <> round(p_right, 2) then raise exception 'Enter the right amount.' using errcode = '22023'; end if;
  if btrim(coalesce(p_why, '')) = '' then raise exception 'Enter the reason.' using errcode = '22023'; end if;
  cur := e.amount + coalesce((select sum(x.amount) from public.store_cash_moves x where x.fix_of = e.id and x.status = 'done'), 0);
  diff := p_right - cur;
  if diff = 0 then raise exception 'The amount is the same.' using errcode = '22023'; end if;
  now_ := private.store_cash_now(o);
  if diff > 0 and now_ < diff then raise exception 'Only % is in the store.', private.php(now_) using errcode = '22023'; end if;
  select p.full_name into me from public.profiles p where p.id = auth.uid();
  y := to_char(today, 'YYYY');
  insert into public.store_cash_moves (id, no, outlet_id, kind, day, amount, way, person, note, status, fix_of, created_by_name)
    values (p_id, 'COL-' || y || '-' || lpad(public.next_counter('COL-' || y)::text, 4, '0'), o, 'fix', today, diff, coalesce(src.way, 'cash'), coalesce(e.payee, '—'),
      left('CORRECTION OF ' || coalesce(src.no, 'CASH OUT ' || upper(to_char(e.exp_date, 'Mon-DD-YYYY'))) || ' · ' || btrim(p_why), 300), 'hold', e.id, me);
  perform private.store_cash_done(p_id, now_);
  return (select to_jsonb(x) from public.store_cash_moves x where x.id = p_id);
end $$;

do $$ declare f text; begin
  foreach f in array array['store_cash_list()', 'store_cash_of(uuid, date)', 'store_cash_open(uuid, date)', 'store_cash_start(uuid, date, numeric)', 'store_cash_hold(uuid, boolean, text)',
      'store_cash_collect(uuid, uuid, date, numeric, text, text, text, text, numeric)', 'store_cash_release(uuid, boolean, text)', 'store_cash_fix(uuid, uuid, numeric, text)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';
select '365 OK - cash accounts ready for ' || (select count(*) from public.outlets) || ' stores' as result;
