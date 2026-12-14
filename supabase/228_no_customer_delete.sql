-- 228: Customer accounts can never be deleted. Close or suspend the account instead.
create or replace function public.no_customer_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Customer accounts cannot be deleted. Close or suspend the account instead.';
end $$;

drop trigger if exists customers_no_delete on public.customers;
create trigger customers_no_delete before delete on public.customers
  for each row execute function public.no_customer_delete();

revoke delete on public.customers from anon, authenticated;
