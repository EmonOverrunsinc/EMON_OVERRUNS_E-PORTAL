-- 3.99.737: BUSINESS ANALYSIS AND THE MORNING FOLLOW-UP (EMON HASAN only)
--  * follow_ups(): what needs an action today: overdue customers, customers over the credit limit, stores without
--    yesterday's sales report, store rent due, purchase orders past their due date, collection vouchers about to expire
--  * business_numbers(): the numbers of the Analysis page, worked out on the server in one call: money in and out for 12
--    months, the unpaid invoices by age, the stores, the best customers, the customers who stopped buying, the box stock
--  * every morning at 8:00 AM (Manila) the follow-ups come as one notification (none when nothing waits)
-- It only reads the records: no record is changed. No message is sent to a customer. Safe to run again.

create schema if not exists private;

-- the customer accounts that belong to a store: their payments are the company's own money moving, not income
create or replace function private.follow_up_list()
returns table (kind text, title text, detail text, amount numeric, days int, link text)
language sql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
  with own as (select o.customer_id from public.outlets o where o.customer_id is not null),
  late as (
    select b.customer_id, sum(b.balance) amount, max(current_date - b.due_date) days, count(*) n
      from public.invoice_balances b
     where b.balance > 0.004 and b.due_date < current_date and b.customer_id not in (select customer_id from own)
     group by b.customer_id)
  select 'overdue', upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)),
         l.n || ' invoice' || case when l.n = 1 then '' else 's' end || ' overdue · ' ||
           coalesce('last reminder ' || upper(to_char((select max(n.created_at) from public.payment_notices n where n.customer_id = c.id), 'Mon-DD-YYYY')), 'no reminder sent yet'),
         l.amount, l.days, 'customer/' || c.id
    from late l join public.customers c on c.id = l.customer_id
  union all
  select 'limit', upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)),
         'Owes PHP ' || to_char(b.balance_due, 'FM999,999,999,990.00') || ' · limit PHP ' || to_char(c.credit_limit, 'FM999,999,999,990.00'),
         b.balance_due - c.credit_limit, null, 'customer/' || c.id
    from public.customers c join public.customer_balances b on b.customer_id = c.id
   where c.status = 'active' and c.credit_limit > 0 and b.balance_due > c.credit_limit + 0.004 and c.id not in (select customer_id from own)
  union all
  select 'report', o.code, 'No sales report for ' || upper(to_char(current_date - 1, 'Mon-DD-YYYY')), null, 1, 'outlet/' || o.id
    from public.outlets o
   where coalesce(o.status, 'active') = 'active'
     and not exists (select 1 from public.outlet_sales s where s.outlet_id = o.id and s.sale_date = current_date - 1)
     and exists (select 1 from public.outlet_sales s where s.outlet_id = o.id and s.sale_date between current_date - 30 and current_date - 2)
     and not exists (select 1 from public.outlet_closures x where x.outlet_id = o.id and x.day = current_date - 1 and x.status = 'approved')
  union all
  -- the rent of this month, and next month's when it is due in 3 days or less
  select 'rent', o.code, 'Rent due ' || upper(to_char(d.due, 'Mon-DD-YYYY')), o.monthly_rent - d.paid, greatest(current_date - d.due, 0), 'outlet/' || o.id
    from public.outlets o
    cross join lateral (select date_trunc('month', current_date)::date + make_interval(months => k) m from generate_series(0, 1) k) mm
    cross join lateral (select (mm.m::date + least(coalesce(o.rent_day, 1), extract(day from mm.m + interval '1 month - 1 day')::int) - 1) due,
        coalesce((select sum(e.amount) from public.outlet_expenses e where e.outlet_id = o.id and e.kind = 'rent' and e.exp_date >= mm.m::date and e.exp_date < (mm.m + interval '1 month')::date), 0) paid) d
   where coalesce(o.status, 'active') = 'active' and o.monthly_rent > 0 and d.paid < o.monthly_rent - 0.005 and d.due <= current_date + 3
     and exists (select 1 from public.outlet_sales s where s.outlet_id = o.id and s.sale_date > current_date - 45)
  union all
  select 'order', po.order_no, 'Not delivered · due ' || upper(to_char(po.due_date, 'Mon-DD-YYYY')) || ' · ' || upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)),
         po.total_amount, current_date - po.due_date, 'custorder/' || po.id
    from public.customer_orders po left join public.customers c on c.id = po.customer_id
   where po.status = 'approved' and po.delivered_at is null and po.delivery_request_at is null and po.due_date < current_date
  union all
  select 'voucher', v.cv_no, 'Not paid yet · expires ' || upper(to_char(v.pay_by, 'Mon-DD-YYYY')) || ' · ' || upper(v.received_from), v.amount, null, 'collection/' || v.id
    from public.collection_vouchers v
   where v.status = 'unpaid' and v.pay_by between current_date and current_date + 2
$$;
revoke execute on function private.follow_up_list() from public;

create or replace function public.follow_ups() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(to_jsonb(f) order by array_position(array['overdue', 'limit', 'report', 'rent', 'order', 'voucher'], f.kind), f.days desc nulls last, f.amount desc nulls last, f.title), '[]')
            from private.follow_up_list() f);
end $$;
revoke execute on function public.follow_ups() from public, anon;
grant execute on function public.follow_ups() to authenticated;

create or replace function public.business_numbers() returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare
  today date := current_date; m0 date := date_trunc('month', current_date)::date; first date := (date_trunc('month', current_date) - interval '11 months')::date;
  prev date := (date_trunc('month', current_date) - interval '1 month')::date; prev_to date; arrivals boolean; r jsonb;
begin
  if not coalesce(public.is_main_director(), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  prev_to := least(prev + (today - m0), m0 - 1); -- the same days of last month
  select coalesce((select (s.value ->> 'has_arrival')::boolean from public.ai_settings s where s.key = 'box_sheet_read'), false) into arrivals;

  with own as (select o.customer_id, o.created_at::date since from public.outlets o where o.customer_id is not null),
  -- every peso in and out, one line each: (day, group, amount)
  flow as (
    select s.sale_date d, 'stores' g, s.total::numeric a from public.outlet_sales s where s.sale_date >= first
    union all select p.paid_date, 'customers', p.amount from public.payments_received p
      where p.paid_date >= first and not exists (select 1 from own where own.customer_id = p.customer_id and p.paid_date >= own.since)
    union all select v.cv_date, 'collections', v.amount from public.collection_vouchers v
      where v.cv_date >= first and coalesce(v.status, 'paid') = 'paid' and v.method <> 'account' -- "account": put on the balance, no money yet
    union all select e.exp_date, 'store_costs', e.amount from public.outlet_expenses e where e.exp_date >= first and e.kind not in ('cashout', 'deposit') -- moved, not spent
    union all select x.pay_date, 'salaries', x.amount from public.salary_payments x where x.pay_date >= first and coalesce(x.method, '') <> 'ID CARD FEE'
    union all select x.pay_date, 'salaries', x.net_pay from public.payslips x where x.pay_date >= first and x.issued_at is null -- older payslips: paid on the pay date
    union all select v.csh_date, 'office', v.amount from public.cash_vouchers v where v.csh_date >= first and coalesce(v.status, 'paid') <> 'cancelled'
    union all select v.pay_date, 'suppliers', v.amount_php from public.pay_vouchers v where v.pay_date >= first),
  months as (select (first + make_interval(months => k))::date m from generate_series(0, 11) k),
  by_month as (
    select mo.m, coalesce(jsonb_object_agg(f.g, f.a) filter (where f.g is not null), '{}') v
      from months mo left join (select date_trunc('month', d)::date m, g, sum(a) a from flow where d <= today group by 1, 2) f on f.m = mo.m group by mo.m),
  open_inv as (
    select b.customer_id, b.balance, today - b.due_date late from public.invoice_balances b
     where b.balance > 0.004 and b.customer_id not in (select customer_id from own)),
  sold as (
    select i.customer_id, sum(i.total_amount) total, count(*) n from public.customer_invoices i
     where i.invoice_date >= first and i.invoice_date <= today and i.customer_id not in (select customer_id from own) group by 1),
  boxes as (
    select b.product, b.qty, coalesce(b.arrival_date, b.added_at::date) since from public.box_stock b
     where coalesce(b.price, 0) <= 0 and b.sold_date is null and coalesce(b.sheet_invoice, '') = '' and (b.arrival_date is not null or not arrivals)
       and not exists (select 1 from public.box_sales s where s.serial_no = b.serial_no)
       and not exists (select 1 from public.customer_order_boxes ob join public.customer_orders co on co.id = ob.order_id where ob.serial_no = b.serial_no and co.status <> 'cancelled'))
  select jsonb_build_object(
    'day', today,
    'months', (select jsonb_agg(jsonb_build_object('m', to_char(m, 'YYYY-MM')) || v order by m) from by_month),
    'last_same_days', (select coalesce(jsonb_object_agg(g, a), '{}') from (select g, sum(a) a from flow where d between prev and prev_to group by g) x),
    'aging', (select jsonb_build_object(
        'soon', coalesce(sum(balance) filter (where late <= 0 or late is null), 0), 'd30', coalesce(sum(balance) filter (where late between 1 and 30), 0),
        'd60', coalesce(sum(balance) filter (where late between 31 and 60), 0), 'd90', coalesce(sum(balance) filter (where late between 61 and 90), 0),
        'over', coalesce(sum(balance) filter (where late > 90), 0), 'invoices', count(*), 'customers', count(distinct customer_id)) from open_inv),
    'stores', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'code', o.code, 'now', s.now, 'before', s.before, 'costs', c.costs, 'avg', s.avg) order by s.now desc, o.code), '[]')
       from public.outlets o
       cross join lateral (select coalesce(sum(x.total) filter (where x.sale_date between m0 and today), 0) now, coalesce(sum(x.total) filter (where x.sale_date between prev and prev_to), 0) before,
            round(coalesce(avg(x.total) filter (where x.sale_date between today - 28 and today - 1), 0), 2) avg from public.outlet_sales x where x.outlet_id = o.id) s
       cross join lateral (select coalesce(sum(e.amount), 0) costs from public.outlet_expenses e where e.outlet_id = o.id and e.exp_date between m0 and today and e.kind not in ('cashout', 'deposit')) c
      where coalesce(o.status, 'active') = 'active' and (s.now > 0 or s.before > 0)),
    -- an average day of the week, all the stores together, the last 12 weeks
    'weekdays', (select coalesce(jsonb_agg(jsonb_build_object('d', w, 'avg', a) order by w), '[]') from (
        select extract(isodow from sale_date)::int w, round(avg(t), 2) a from (select sale_date, sum(total) t from public.outlet_sales where sale_date between today - 84 and today - 1 group by 1) x group by 1) y),
    'customers_total', (select coalesce(sum(total), 0) from sold),
    'top_customers', (select coalesce(jsonb_agg(to_jsonb(t) order by t.total desc, t.name), '[]') from (
        select c.id, upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)) as name, s.total, s.n,
               coalesce((select sum(o.balance) from open_inv o where o.customer_id = c.id), 0) as unpaid
          from sold s join public.customers c on c.id = s.customer_id order by s.total desc, c.id limit 10) t),
    'quiet', (select coalesce(jsonb_agg(to_jsonb(q) order by q.total desc, q.name), '[]') from (
        select c.id, upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)) as name, max(i.invoice_date) as last, today - max(i.invoice_date) as days, sum(i.total_amount) as total
          from public.customer_invoices i join public.customers c on c.id = i.customer_id
         where c.status = 'active' and c.id not in (select customer_id from own) group by c.id
        having count(*) >= 3 and max(i.invoice_date) between today - 365 and today - 45 order by sum(i.total_amount) desc, c.id limit 10) q),
    'stock', (select jsonb_build_object('boxes', count(*), 'pcs', coalesce(sum(qty), 0), 'old', count(*) filter (where since < today - 60),
        'products', (select coalesce(jsonb_agg(to_jsonb(p) order by p.boxes desc, p.product), '[]') from (
            select coalesce(nullif(upper(trim(product)), ''), 'NO NAME') product, count(*) boxes, coalesce(sum(qty), 0) pcs from boxes group by 1 order by 2 desc, 1 limit 8) p)) from boxes)
  ) into r;
  return r;
end $$;
revoke execute on function public.business_numbers() from public, anon;
grant execute on function public.business_numbers() to authenticated;

-- the morning notification (it opens the Analysis page)
create or replace function private.follow_up_notice() returns void
language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare n int; body text;
begin
  select sum(x.n), string_agg(x.t, ' · ' order by x.o) into n, body from (
    select count(*) n, array_position(array['overdue', 'limit', 'report', 'rent', 'order', 'voucher'], f.kind) o,
      case f.kind
        when 'overdue' then count(*) || ' overdue customer' || case when count(*) = 1 then '' else 's' end || ' PHP ' || to_char(sum(f.amount), 'FM999,999,999,990.00')
        when 'limit' then count(*) || ' over the credit limit'
        when 'report' then 'no sales report: ' || string_agg(f.title, ', ' order by f.title)
        when 'rent' then 'rent due: ' || string_agg(f.title, ', ' order by f.title)
        when 'order' then count(*) || ' late order' || case when count(*) = 1 then '' else 's' end
        else count(*) || ' voucher' || case when count(*) = 1 then '' else 's' end || ' about to expire' end t
      from private.follow_up_list() f group by f.kind) x;
  if coalesce(n, 0) = 0 then return; end if;
  perform public.notify_user(public.main_director_id(), 'To follow up today · ' || n, body, 'analysis');
end $$;
revoke execute on function private.follow_up_notice() from public;

-- 8:00 AM Manila = 00:00 UTC
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'emon-morning-follow-up';
    perform cron.schedule('emon-morning-follow-up', '0 0 * * *', 'select private.follow_up_notice()');
  end if;
end $$;

notify pgrst, 'reload schema';
select '300 OK - business analysis ready' || case when exists (select 1 from pg_extension where extname = 'pg_cron') then ' (morning follow-up at 8:00 AM)' else ' (no pg_cron: no morning notification)' end as result;
