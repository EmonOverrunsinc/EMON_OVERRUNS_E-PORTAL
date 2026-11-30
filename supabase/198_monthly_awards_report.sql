-- 3.99.485: THE MONTHLY AWARDS REPORT (to the Director, by email on the 1st of every month)
--  * monthly_awards(month): who won last month (or the month given):
--      - SHOP OF THE MONTH: the monthly shop ranks #1 #2 #3 (the month's sales)
--      - CUSTOMER OF THE MONTH: the monthly customer ranks #1 #2 #3 (the month's net purchases)
--      - SHOP MEDALS: each shop's daily GOLD / SILVER / BRONZE medals won in that month
--      - CUSTOMER MEDALS: each customer's weekly GOLD / SILVER / BRONZE medals (weeks that start in that month)
--  * the medals of the month are saved first (award_medals), so the report is complete on the 1st
--  * read by the Director, or with the report key of the daily report (the monthly email reads it with that key)
-- Needs 126, 136, 169 and 181. Safe to run again.

create or replace function public.monthly_awards(p_month date default null, p_key text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare
  m0 date := date_trunc('month', coalesce(p_month, (current_date - interval '1 month')::date))::date;
  m1 date := (m0 + interval '1 month')::date;
  r jsonb;
begin
  if not public.is_admin() then perform private.guard('monthly_awards', 20); end if;
  if not (public.is_admin() or (p_key is not null and exists (select 1 from public.report_keys k where k.name = 'daily' and k.key = p_key and k.key <> '__REPORT_KEY__'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  begin perform public.award_medals(); exception when others then null; end; -- the month's medals saved first

  r := jsonb_build_object(
    'month', m0,
    'shop_month', (select coalesce(jsonb_agg(jsonb_build_object('rank', m.rank, 'code', o.code, 'name', o.name, 'amount', m.amount) order by m.rank), '[]')
                     from public.sales_medals m join public.outlets o on o.id = m.owner_id
                    where m.kind = 'outlet_month' and m.period = m0),
    'customer_month', (select coalesce(jsonb_agg(jsonb_build_object('rank', m.rank, 'account_no', c.account_no,
                         'name', upper(trim(concat_ws(' ', c.first_name, c.middle_name, c.last_name))), 'business', c.business_name, 'amount', m.amount) order by m.rank), '[]')
                         from public.sales_medals m join public.customers c on c.id = m.owner_id
                        where m.kind = 'customer_month' and m.period = m0),
    'shop_medals', (select coalesce(jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'gold', x.g, 'silver', x.s, 'bronze', x.b, 'total', x.g + x.s + x.b)
                       order by x.g desc, x.s desc, x.b desc, x.code), '[]')
                      from (select o.code, o.name, count(*) filter (where m.rank = 1)::int g, count(*) filter (where m.rank = 2)::int s, count(*) filter (where m.rank = 3)::int b
                              from public.sales_medals m join public.outlets o on o.id = m.owner_id
                             where m.kind = 'outlet' and m.period >= m0 and m.period < m1 group by o.code, o.name) x),
    'customer_medals', (select coalesce(jsonb_agg(jsonb_build_object('account_no', x.account_no, 'name', x.name, 'gold', x.g, 'silver', x.s, 'bronze', x.b, 'total', x.g + x.s + x.b)
                           order by x.g desc, x.s desc, x.b desc, x.account_no), '[]')
                          from (select c.account_no, upper(trim(concat_ws(' ', c.first_name, c.middle_name, c.last_name))) as name,
                                       count(*) filter (where m.rank = 1)::int g, count(*) filter (where m.rank = 2)::int s, count(*) filter (where m.rank = 3)::int b
                                  from public.sales_medals m join public.customers c on c.id = m.owner_id
                                 where m.kind = 'customer' and m.period >= m0 and m.period < m1 group by c.account_no, c.first_name, c.middle_name, c.last_name) x));
  return r;
end $$;
revoke execute on function public.monthly_awards(date, text) from public;
grant execute on function public.monthly_awards(date, text) to anon, authenticated;

notify pgrst, 'reload schema';

select '198 OK - monthly awards report' as result;
