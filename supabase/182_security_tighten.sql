-- 3.99.432: SECURITY CHECK (small fixes found in the full check)
-- The check found every table protected (row-level security on all), every view following the table rules, every
-- privileged function with a fixed search path, the customer portal closed, and the public functions limited per minute.
-- Fixed here:
--  1) balance_before(): a customer's balance on a date is now read only by staff (and by the portal's own scheduled jobs)
--  2) two views (payslip balances, devices) can no longer be asked for by someone who is not signed in (they showed
--     nothing anyway, because the table rules apply; this closes the door too)
-- Safe to run again.

do $do$
declare def text; body text; done text := '';
begin
  if to_regprocedure('public.balance_before(uuid,date)') is not null then
    def := pg_get_functiondef('public.balance_before(uuid,date)'::regprocedure);
    if position('182: staff only' in def) = 0 then
      body := substring(def from '\$function\$(.*)\$function\$');
      body := regexp_replace(btrim(body, E' \n\t'), ';\s*$', '');
      execute format($f$create or replace function public.balance_before(p_customer uuid, p_date date) returns numeric
        language sql stable security definer set search_path = '' as $b$
        -- 182: staff only (or the portal's own jobs, which run without a signed-in user)
        select case when public.is_staff() or auth.uid() is null then (%s) end
        $b$$f$, body);
      done := done || ' balance_before';
    end if;
  end if;
  if to_regclass('public.payslip_balances') is not null then execute 'revoke select on public.payslip_balances from anon'; done := done || ' payslip_balances'; end if;
  if to_regclass('public.user_devices_list') is not null then execute 'revoke select on public.user_devices_list from anon'; done := done || ' user_devices_list'; end if;
  raise notice '182:%', coalesce(nullif(done, ''), ' (already done)');
end $do$;

notify pgrst, 'reload schema';
select '182 OK - security check fixes applied' as result;
