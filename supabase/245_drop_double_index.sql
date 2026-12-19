-- 245: the shop sales had the same index twice (outlet_sales_by_date = the unique rule's own index on shop + day).
-- The copy is removed: every saved sale was updating both. Safe to run again.
drop index if exists public.outlet_sales_by_date;

select '245 OK - double index removed' as result;
