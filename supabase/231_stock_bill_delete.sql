-- 231: Stock bills are not cancelled any more: a wrong stock bill is DELETED by the Director.
drop policy if exists "stock bills: delete" on public.shop_stock_bills;
create policy "stock bills: delete" on public.shop_stock_bills for delete to authenticated using ((select public.is_admin()));
grant delete on public.shop_stock_bills to authenticated;

notify pgrst, 'reload schema';

select 'UPDATE 231 READY - the Director can delete a stock bill' as result;
