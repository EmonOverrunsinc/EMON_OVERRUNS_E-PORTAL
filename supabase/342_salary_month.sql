-- 3.99.846: A SALARY COUNTS IN THE MONTH OF ITS PAYSLIP: a December payslip paid in January is a cost of December
--  * Analysis and Budget counted a salary on the day it was paid; the Office Ledger shows it in the month of the payslip, so both now agree
--  * paid in the month of the payslip: the pay date stays; paid later: the last day of that month; paid before it: the first day
-- No saved record is changed: only how the salaries are counted. Safe to run again.
begin;
do $$ declare f text; g text; r record; begin
  f := replace(pg_get_functiondef('public.business_numbers()'::regprocedure), chr(13), '');
  if position('salary_day' in f) > 0 then return; end if;
  for r in select * from (values
    ('select x.pay_date, ''salaries'', x.amount from public.salary_payments x where x.pay_date >= first and coalesce(x.method, '''') <> ''ID CARD FEE''',
      'select y.salary_day, ''salaries'', x.amount from public.salary_payments x left join public.payslips s on s.id = x.payslip_id
      cross join lateral (select case when s.period_month is null then x.pay_date else greatest(s.period_month, least(x.pay_date, (s.period_month + interval ''1 month - 1 day'')::date)) end salary_day) y
      where y.salary_day >= first and x.pay_date <= today and coalesce(x.method, '''') <> ''ID CARD FEE'''),
    ('select x.pay_date, ''salaries'', x.net_pay from public.payslips x where x.pay_date >= first and x.issued_at is null',
      'select y.salary_day, ''salaries'', x.net_pay from public.payslips x
      cross join lateral (select greatest(x.period_month, least(x.pay_date, (x.period_month + interval ''1 month - 1 day'')::date)) salary_day) y
      where y.salary_day >= first and x.pay_date <= today and x.issued_at is null')) v(old, new) loop
    g := replace(f, r.old, r.new);
    if g = f then raise exception 'business_numbers is different on this server: send this message to Claude'; end if;
    f := g;
  end loop;
  execute f;
end $$;
commit;
select '342 OK - a salary counts in the month of its payslip' as result;
