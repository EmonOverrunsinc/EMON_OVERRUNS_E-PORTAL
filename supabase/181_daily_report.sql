-- 3.99.432: THE DAILY REPORT (to the Director)
--  * daily_report(day): the day's shop sales and expenses (each shop and the total), collection vouchers received, customer
--    payments received, cash vouchers paid out, and what is waiting for the Director
--  * it can be read by the Director, or with the report key (the evening email reads it with that key; no one else)
--  * every evening at 9:05 PM (Manila) the day's report also comes as a notification in the portal
-- The report key is written below by the Copy page (it is not kept in the code). Safe to run again: the key is kept.

create table if not exists public.report_keys (
  name text primary key,
  key text not null,
  created_at timestamptz not null default now()
);
alter table public.report_keys enable row level security;
revoke all on table public.report_keys from anon, authenticated;
insert into public.report_keys (name, key) values ('daily', '__REPORT_KEY__') on conflict (name) do nothing;

create or replace function public.daily_report(p_day date default null, p_key text default null)
returns jsonb language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare d date := coalesce(p_day, current_date); shops jsonb; r jsonb;
begin
  if not public.is_admin() then perform private.guard('daily_report', 20); end if; -- a few tries a minute
  if not (public.is_admin() or (p_key is not null and exists (select 1 from public.report_keys k where k.name = 'daily' and k.key = p_key and k.key <> '__REPORT_KEY__'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code', o.code, 'name', o.name, 'sales', coalesce(s.total, 0), 'expenses', coalesce(e.daily, 0),
           'cash_out', coalesce(e.cashout, 0), 'net', coalesce(s.total, 0) - coalesce(e.daily, 0), 'recorded', s.total is not null) order by o.code), '[]')
    into shops
    from public.outlets o
    left join (select outlet_id, sum(total) total from public.outlet_sales where sale_date = d group by 1) s on s.outlet_id = o.id
    left join (select outlet_id, sum(amount) filter (where kind = 'daily') daily, sum(amount) filter (where kind = 'cashout') cashout
                 from public.outlet_expenses where exp_date = d group by 1) e on e.outlet_id = o.id
   where coalesce(o.status, 'active') = 'active';
  r := jsonb_build_object(
    'day', d,
    'shops', shops,
    'shop_sales', (select coalesce(sum((x ->> 'sales')::numeric), 0) from jsonb_array_elements(shops) x),
    'shop_expenses', (select coalesce(sum((x ->> 'expenses')::numeric), 0) from jsonb_array_elements(shops) x),
    'shop_net', (select coalesce(sum((x ->> 'net')::numeric), 0) from jsonb_array_elements(shops) x),
    'shops_not_recorded', (select count(*) from jsonb_array_elements(shops) x where not (x ->> 'recorded')::boolean),
    'collections', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from public.collection_vouchers
                     where cv_date = d and coalesce(status, 'paid') = 'paid'),
    'customer_payments', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from public.payments_received where paid_date = d),
    'cash_paid_out', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(amount), 0)) from public.cash_vouchers
                       where csh_date = d and coalesce(status, '') <> 'cancelled'),
    'waiting', jsonb_build_object(
      'customer_applications', (select count(*) from public.customers where status = 'pending'),
      'corrections', (select count(*) from public.change_requests where status = 'pending'),
      'credit_memos', (select count(*) from public.credit_memos where status = 'pending'),
      'customer_orders', (select count(*) from public.customer_orders where status = 'pending'),
      'purchase_orders', (select count(*) from public.purchase_orders where status in ('pending', 'negotiation'))));
  return r;
end $$;
revoke execute on function public.daily_report(date, text) from public;
grant execute on function public.daily_report(date, text) to anon, authenticated;

-- the evening notification in the portal (9:05 PM Manila = 13:05 UTC)
create or replace function public.daily_report_notice() returns void
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare r jsonb; w jsonb;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  select public.daily_report(current_date, (select key from public.report_keys where name = 'daily')) into r;
  w := r -> 'waiting';
  perform public.notify_admins('Daily report · ' || to_char(current_date, 'FMMonth DD YYYY'),
    'Shop sales PHP ' || to_char((r ->> 'shop_sales')::numeric, 'FM999,999,990.00') || ' · expenses PHP ' || to_char((r ->> 'shop_expenses')::numeric, 'FM999,999,990.00')
    || ' · collections PHP ' || to_char((r -> 'collections' ->> 'amount')::numeric, 'FM999,999,990.00')
    || ' · payments PHP ' || to_char((r -> 'customer_payments' ->> 'amount')::numeric, 'FM999,999,990.00')
    || case when (r ->> 'shops_not_recorded')::int > 0 then ' · ' || (r ->> 'shops_not_recorded') || ' shop(s) not recorded' else '' end
    || ' · waiting for you: ' || ((w ->> 'customer_applications')::int + (w ->> 'corrections')::int + (w ->> 'credit_memos')::int + (w ->> 'customer_orders')::int + (w ->> 'purchase_orders')::int),
    'outlets');
end $$;
revoke execute on function public.daily_report_notice() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'emon-daily-report';
    perform cron.schedule('emon-daily-report', '5 13 * * *', 'select public.daily_report_notice()');
  end if;
end $$;

notify pgrst, 'reload schema';
select '181 OK - daily report ready' || case when exists (select 1 from pg_extension where extname = 'pg_cron') then ' (evening notification at 9:05 PM)' else '' end as result;
