-- 3.99.744: VERIFIED or REJECTED (step 3 of the central ledger). Safe to run again. It changes no saved sale.
--  * every night at 11:30 PM (Manila) EMON HASAN is asked to verify the day's sales of every store
--  * only VERIFIED sales go to the office's books (the Analysis page); the store's own book keeps every sale
--  * REJECTED: the store is told why and may correct that report once more; a changed report is asked again
--  * no answer after 1 hour: one more message in the ERP System and one email with the sales details
--  * the days before this update stay in the office's books as they are

create table if not exists private.sales_check_start (only_one boolean primary key default true check (only_one), starts date not null);
insert into private.sales_check_start (starts) values ((now() at time zone 'Asia/Manila')::date) on conflict do nothing;

create table if not exists public.sales_checks (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null unique references public.outlet_sales(id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'verified', 'rejected')),
  changed boolean not null default false,        -- the report was changed after an answer
  reason text check (char_length(reason) <= 300),
  requested_at timestamptz not null default now(),
  reminded_at timestamptz,
  decided_at timestamptz,
  decided_by uuid,
  -- what the office's books hold: the numbers at the moment of VERIFIED
  ok_outlet uuid, ok_day date, ok_total numeric(14,2), ok_at timestamptz
);
create index if not exists sales_checks_waiting on public.sales_checks (requested_at) where status = 'waiting';
alter table public.sales_checks enable row level security;
revoke all on public.sales_checks from anon, authenticated;
grant select on public.sales_checks to authenticated;
drop policy if exists "sales check: read" on public.sales_checks; -- who may see the sale sees its mark
create policy "sales check: read" on public.sales_checks for select to authenticated using (exists (select 1 from public.outlet_sales s where s.id = sale_id));
do $$ begin
  if to_regprocedure('public.known_device()') is not null then
    drop policy if exists "approved device only" on public.sales_checks;
    create policy "approved device only" on public.sales_checks as restrictive for all to authenticated using ((select public.known_device())) with check ((select public.known_device()));
  end if;
end $$;

-- the emails: the website takes one with its secret key, one time only
create table if not exists private.mails (
  key uuid primary key default gen_random_uuid(),
  to_email text not null, subject text not null, body text not null,
  created_at timestamptz not null default now(), taken_at timestamptz, result text
);
create or replace function private.send_mail(p_subject text, p_body text) returns void
language plpgsql security definer set search_path = '' as $$
declare k uuid; e text;
begin
  select u.email into e from auth.users u where u.id = public.main_director_id();
  if coalesce(e, '') = '' then return; end if;
  delete from private.mails where created_at < now() - interval '30 days';
  insert into private.mails (to_email, subject, body) values (e, left(p_subject, 200), p_body) returning key into k;
  begin
    perform net.http_post(url := 'https://www.emonoverruns.online/api/mail', body := jsonb_build_object('key', k), headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then update private.mails set result = 'not sent' where key = k;
  end;
end $$;
create or replace function public.take_mail(p_key uuid) returns jsonb
language sql security definer set search_path = '' as $$
  update private.mails set taken_at = now() where key = p_key and taken_at is null and created_at > now() - interval '1 hour'
  returning jsonb_build_object('to', to_email, 'subject', subject, 'text', body);
$$;
create or replace function public.mail_result(p_key uuid, p_result text) returns void
language sql security definer set search_path = '' as $$
  update private.mails set result = left(p_result, 80) where key = p_key and taken_at > now() - interval '1 hour' and result is null;
$$;
revoke execute on function private.send_mail(text, text), public.take_mail(uuid), public.mail_result(uuid, text) from public;
grant execute on function public.take_mail(uuid), public.mail_result(uuid, text) to anon, authenticated;

-- the details of the sales reports
create or replace function private.sales_check_rows(p_status text, p_since timestamptz default '-infinity') returns table (
  id uuid, sale_id uuid, outlet_id uuid, code text, name text, day date, total numeric, cash numeric, gcash numeric, other numeric, pcs integer, expenses numeric,
  cashout numeric, note text, by_name text, recorded_at timestamptz, status text, changed boolean, reason text, office numeric, requested_at timestamptz, decided_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id, s.id, o.id, o.code, o.name, s.sale_date, s.total, s.cash, s.gcash, s.maya + s.bank + s.card + s.other, s.pcs_sold,
         coalesce((select sum(e.amount) from public.outlet_expenses e where e.outlet_id = s.outlet_id and e.exp_date = s.sale_date and e.kind not in ('cashout', 'deposit')), 0),
         coalesce((select sum(e.amount) from public.outlet_expenses e where e.outlet_id = s.outlet_id and e.exp_date = s.sale_date and e.kind in ('cashout', 'deposit')), 0),
         s.note, s.created_by_name, s.created_at, c.status, c.changed, c.reason, c.ok_total, c.requested_at, c.decided_at
    from public.sales_checks c join public.outlet_sales s on s.id = c.sale_id join public.outlets o on o.id = s.outlet_id
   where case when p_status = 'waiting' then c.status = 'waiting' else c.status <> 'waiting' and c.decided_at >= p_since end
$$;
-- the stores with no report on a day (not the closed ones)
create or replace function private.stores_no_report(p_day date) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(o.code, ', ' order by o.code) from public.outlets o
   where coalesce(o.status, 'active') = 'active' and o.created_at::date <= p_day
     and not exists (select 1 from public.outlet_sales s where s.outlet_id = o.id and s.sale_date = p_day)
     and exists (select 1 from public.outlet_sales s where s.outlet_id = o.id and s.sale_date between p_day - 30 and p_day - 1)
     and not exists (select 1 from public.outlet_closures x where x.outlet_id = o.id and x.day = p_day and x.status = 'approved')
$$;
create or replace function private.php(n numeric) returns text language sql immutable set search_path = '' as $$ select 'PHP ' || to_char(coalesce(n, 0), 'FM999,999,999,990.00') $$;
revoke execute on function private.sales_check_rows(text, timestamptz), private.stores_no_report(date), private.php(numeric) from public;

-- every 30 minutes: 11:30 PM of a day passed = its sales are asked; not answered after 1 hour = one reminder and one email
create or replace function private.sales_check_tick(p_now timestamptz default now()) returns void
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare last_day date := (p_now - interval '23 hours 30 minutes')::date; n int; t numeric; txt text; miss text; ids uuid[];
begin
  perform set_config('request.jwt.claim.sub', '', true);
  with a as (insert into public.sales_checks (sale_id, requested_at)
      select s.id, p_now from public.outlet_sales s, private.sales_check_start b
       where s.sale_date between b.starts and last_day and not exists (select 1 from public.sales_checks c where c.sale_id = s.id)
      on conflict do nothing returning sale_id)
  select count(*), sum(s.total), string_agg(o.code || ' ' || private.php(s.total), ' · ' order by s.sale_date, o.code) into n, t, txt
    from a join public.outlet_sales s on s.id = a.sale_id join public.outlets o on o.id = s.outlet_id;
  if n > 0 then
    miss := private.stores_no_report(last_day);
    perform public.notify_user(public.main_director_id(), 'Verify store sales · ' || private.php(t), txt || coalesce(' · no report: ' || miss, ''), 'salescheck');
  end if;

  select array_agg(id) into ids from public.sales_checks where status = 'waiting' and reminded_at is null and requested_at <= p_now - interval '55 minutes';
  if ids is null then return; end if;
  update public.sales_checks set reminded_at = p_now where id = any(ids);
  select count(*), sum(r.total), string_agg(r.code || ' ' || private.php(r.total), ' · ' order by r.day, r.code),
         string_agg(r.code || ' · ' || upper(to_char(r.day, 'FMMonth DD YYYY')) || case when r.changed then ' · CHANGED' else '' end || E'\n  Sales ' || private.php(r.total) || ' (Cash ' || private.php(r.cash) || ', GCash ' || private.php(r.gcash)
           || case when r.other > 0 then ', Other ' || private.php(r.other) else '' end || E')\n  Expenses ' || private.php(r.expenses) || ' · Cash out ' || private.php(r.cashout)
           || coalesce(' · ' || r.pcs || ' pcs', '') || coalesce(E'\n  Recorded by ' || r.by_name, ''), E'\n\n' order by r.day, r.code)
    into n, t, txt, miss from private.sales_check_rows('waiting') r;
  perform public.notify_user(public.main_director_id(), 'Not verified yet · ' || private.php(t), txt, 'salescheck');
  perform private.send_mail('Verify store sales · ' || private.php(t),
    n || ' sales report' || case when n = 1 then ' waits' else 's wait' end || E' for you. They are not in the office books until you press VERIFIED.\n\n' || miss
    || E'\n\nOpen the ERP System to press VERIFIED or REJECTED (sign-in needed):\nhttps://www.emonoverruns.online/#salescheck\n\nEMON OVERRUNS ERP SYSTEM');
end $$;
revoke execute on function private.sales_check_tick(timestamptz) from public;

-- a report changed after an answer waits again (the Director is told by the notification of SQL 123); the office's books keep the last VERIFIED numbers until then
create or replace function private.sales_check_again() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.sales_checks set status = 'waiting', changed = true, requested_at = now(), reminded_at = null where sale_id = new.id and status <> 'waiting';
  return null;
end $$;
revoke execute on function private.sales_check_again() from public;
drop trigger if exists sales_check_again on public.outlet_sales;
create trigger sales_check_again after update on public.outlet_sales for each row
  when ((old.outlet_id, old.sale_date, old.cash, old.gcash, old.maya, old.bank, old.card, old.other, old.pcs_sold) is distinct from (new.outlet_id, new.sale_date, new.cash, new.gcash, new.maya, new.bank, new.card, new.other, new.pcs_sold))
  execute function private.sales_check_again();

-- a REJECTED report may be corrected by the store's own employees (else only the Director changes a report)
create or replace function public.can_fix_sale(p_sale uuid, p_outlet uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.can_write_store() and exists (select 1 from public.sales_checks c join public.outlet_sales s on s.id = c.sale_id
      where c.sale_id = p_sale and c.status = 'rejected' and s.outlet_id = p_outlet)
    and public.outlet_mine(p_outlet)
$$;
revoke execute on function public.can_fix_sale(uuid, uuid) from public, anon;
grant execute on function public.can_fix_sale(uuid, uuid) to authenticated;
drop policy if exists "outlets: change" on public.outlet_sales;
create policy "outlets: change" on public.outlet_sales for update to authenticated
  using ((select public.is_admin()) or public.can_fix_sale(id, outlet_id)) with check ((select public.is_admin()) or public.can_fix_sale(id, outlet_id));

-- the page of EMON HASAN
create or replace function public.sales_check_list() returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare last_day date := (now() - interval '23 hours 30 minutes')::date;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('starts', (select starts from private.sales_check_start), 'last_day', last_day,
    'missing', case when last_day >= (select starts from private.sales_check_start) then private.stores_no_report(last_day) end,
    'waiting', (select coalesce(jsonb_agg(to_jsonb(r) order by r.day desc, r.code), '[]') from private.sales_check_rows('waiting') r),
    'done', (select coalesce(jsonb_agg(to_jsonb(r) order by r.day desc, r.code), '[]') from private.sales_check_rows('done', now() - interval '31 days') r),
    'mail', (select jsonb_build_object('at', m.created_at, 'result', m.result) from private.mails m order by m.created_at desc limit 1));
end $$;

-- p_rows: [{id, total}] as seen on the screen; a report changed in between is not accepted
create or replace function public.sales_check_decide(p_rows jsonb, p_ok boolean, p_reason text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare x record; n int := 0; why text := nullif(left(btrim(coalesce(p_reason, '')), 300), '');
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_ok is null then raise exception 'Press VERIFIED or REJECTED.'; end if;
  if not p_ok and why is null then raise exception 'Write why it is rejected.'; end if;
  for x in select c.id, c.sale_id, s.outlet_id, s.sale_date, s.total, s.created_by, o.code, (j ->> 'total')::numeric seen
             from jsonb_array_elements(p_rows) j join public.sales_checks c on c.id = (j ->> 'id')::uuid
             join public.outlet_sales s on s.id = c.sale_id join public.outlets o on o.id = s.outlet_id
            where c.status = 'waiting' order by c.id for update of c, s loop
    if x.seen is distinct from x.total then raise exception 'The report of % was changed. Open this page again.', x.code; end if;
    update public.sales_checks set status = case when p_ok then 'verified' else 'rejected' end, reason = case when p_ok then null else why end,
        decided_at = now(), decided_by = auth.uid(),
        ok_outlet = case when p_ok then x.outlet_id else ok_outlet end, ok_day = case when p_ok then x.sale_date else ok_day end,
        ok_total = case when p_ok then x.total else ok_total end, ok_at = case when p_ok then now() else ok_at end
      where id = x.id;
    if not p_ok then
      perform public.notify_user(u.id, x.code || ' · Sales report REJECTED', upper(to_char(x.sale_date, 'FMMonth DD YYYY')) || ' · ' || private.php(x.total) || ' · ' || why || ' · Please correct it.', 'outlet/' || x.outlet_id)
        from (select e.profile_id id from public.outlet_staff t join public.employees e on e.id = t.employee_id where t.outlet_id = x.outlet_id
              union select x.created_by) u where u.id is not null and u.id <> auth.uid();
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
create or replace function public.sales_check_test_mail() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if exists (select 1 from private.mails where created_at > now() - interval '1 minute') then raise exception 'Wait a minute, then try again.'; end if;
  perform private.send_mail('Test email', E'The emails of the ERP System are working.\n\nEMON OVERRUNS ERP SYSTEM');
end $$;
revoke execute on function public.sales_check_list(), public.sales_check_decide(jsonb, boolean, text), public.sales_check_test_mail() from public, anon;
grant execute on function public.sales_check_list(), public.sales_check_decide(jsonb, boolean, text), public.sales_check_test_mail() to authenticated;

-- the store sales in the office's books: before this update every sale, from then on only the VERIFIED ones
create or replace view private.office_sales as
  select s.id, s.outlet_id, s.sale_date, s.total from public.outlet_sales s, private.sales_check_start b
   where s.sale_date < b.starts and not exists (select 1 from public.sales_checks c where c.sale_id = s.id)
  union all select c.sale_id, c.ok_outlet, c.ok_day, c.ok_total from public.sales_checks c where c.ok_at is not null;
revoke all on private.office_sales from public;
do $$ declare f text; begin
  if to_regprocedure('public.business_numbers()') is null then return; end if;
  f := pg_get_functiondef('public.business_numbers()'::regprocedure);
  if position('public.outlet_sales' in f) > 0 then execute replace(f, 'public.outlet_sales', 'private.office_sales'); end if;
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'emon-sales-check';
    perform cron.schedule('emon-sales-check', '0,30 * * * *', 'select private.sales_check_tick()');
  end if;
end $$;

notify pgrst, 'reload schema';
select '314 OK - sales check starts ' || (select starts from private.sales_check_start) || case when exists (select 1 from pg_extension where extname = 'pg_cron') then ', every night at 11:30 PM' else ' (no pg_cron: no nightly request)' end as result;
