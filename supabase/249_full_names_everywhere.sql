-- 249: THE FULL NAME EVERYWHERE (FIRST MIDDLE LAST), asked by EMON HASAN: a customer's or employee's middle name was
-- left out by the database in some places (a payment notice showed "ALLIAH ESQUETA" while the return paper showed
-- "ALLIAH MEA ESQUETA"). Run it once in the Supabase SQL Editor BEFORE the portal 3.99.702 is deployed.
--
-- 1. public.person_name(first, middle, last): the one way a name is written (an empty middle name is left out).
-- 2. Every database function that writes a person's name (the verification page, payment notices, delivery and order
--    pages, the login name of an employee, order tracking, the documents' people, collection vouchers, insurance,
--    legal records, card renewal applications, notifications …) now uses it. The functions are changed where they are
--    (the text "first_name || ' ' || last_name" in each is replaced), so nothing else in them changes. A function that is
--    not as expected on the server is left as it is (listed at the end).
--    Not changed on purpose: the face of the ID card (FIRST + LAST, 233), the checks for the same person (duplicates,
--    blocked names), the account number letters and the public identification letters.
-- 3. The names already saved: the login names (profiles) of employees, and every saved copy of a customer's or an
--    employee's 2-part name in the records (for example "Prepared by", the delivery person, the customer on an order)
--    becomes the full name. Only an exact 2-part name of a person who has a middle name is changed.
-- Safe to run again.

create or replace function public.person_name(p_first text, p_middle text, p_last text) returns text
language sql immutable set search_path = '' as $$
  select trim(concat_ws(' ', nullif(btrim(p_first), ''), nullif(btrim(p_middle), ''), nullif(btrim(p_last), '')))
$$;
grant execute on function public.person_name(text, text, text) to anon, authenticated;

-- 0. (3.99.702 fix) the middle name columns, for a server where 233 (employees) or 089 (customers) was not run:
--    the first try of 249 stopped with "column e.middle_name does not exist". Safe to run again.
alter table public.customers add column if not exists middle_name text;
alter table public.employees add column if not exists middle_name text;
do $$ begin
  if to_regclass('public.job_applications') is not null then
    alter table public.job_applications add column if not exists middle_name text;
  end if;
end $$;
-- Edit Employee may save the middle name (233): added to its list where the list is (238 keeps the old one as
-- private.director_edit_employee_core). Only the list of allowed details changes.
do $run$
declare fn text; d text;
begin
  foreach fn in array array['private.director_edit_employee_core(uuid,jsonb)', 'public.director_edit_employee(uuid,jsonb)'] loop
    if to_regprocedure(fn) is null then continue; end if;
    d := pg_get_functiondef(to_regprocedure(fn));
    if position('''first_name'',''last_name''' in d) > 0 and position('''middle_name''' in d) = 0 then
      execute replace(d, '''first_name'',''last_name''', '''first_name'',''middle_name'',''last_name''');
      raise notice '249: % may now save the middle name', fn;
    end if;
  end loop;
end
$run$;

-- 2. the functions
do $run$
declare
  fn text; d text; before text; changed int := 0; skipped text[] := '{}';
  fns constant text[] := array[
    -- login names and accounts
    'public.employees_sync_profile()', 'public.handle_new_user()', 'public.card_set_password(text,text)',
    -- the verification page (the QR code of every paper) and the papers' people
    'public.verify_record_full(text)', 'public.document_people(text[],uuid[])', 'public.office_staff(text)', 'public.office_director_post(text)',
    -- payment notices, orders, deliveries, insurance, legal records
    'public.notice_find(text,uuid)', 'public.delivery_order(text,text)', 'public.my_deliveries()', 'public.customer_portal(text,text,text)',
    'public.request_insurance(uuid)', 'public.complete_customer_order(uuid)', 'public.save_customer_order(uuid,jsonb)',
    'public.customer_accept_terms(text,text,text,text,text,jsonb,jsonb,text)', 'public.customer_accept_terms(text,text,text,text,text)',
    'public.customer_reject_terms(text,text,text,text)', 'public.customer_history(text,text)',
    -- employees: delivery people, order tracking, collection vouchers, payslips, salary, card applications and fees
    'public.delivery_people()', 'public.order_assign(uuid,uuid[])', 'public.order_track(uuid,text,uuid,text)', 'public.cv_employees()',
    'public.issue_payslip(jsonb)', 'public.pay_salary(uuid,numeric,date,text,text,text,text)', 'public.terminate_employee(uuid,date,text)',
    'public.card_apply(text,text,text,text,text,jsonb)', 'public.my_card_renewal()', 'public.card_fee_settle(uuid,text)',
    -- notifications and the correction texts
    'public.customers_after_insert()', 'public.director_edit_customer(uuid,jsonb)', 'public.notification_decide(text,uuid,timestamp with time zone,text,text)',
    'public.award_medals()', 'private.cv_change_text(jsonb,jsonb)'];
  pn constant text := 'public.person_name(\1.first_name, \1.middle_name, \1.last_name)';
begin
  foreach fn in array fns loop
    if to_regprocedure(fn) is null then raise notice '249: % is not on this server (skipped)', fn; continue; end if;
    d := pg_get_functiondef(fn::regprocedure); before := d;
    -- the verification page reads the middle name too
    if fn = 'public.verify_record_full(text)' then
      d := replace(d, 'cu.first_name, cu.last_name, cu.account_no as acct', 'cu.first_name, cu.middle_name, cu.last_name, cu.account_no as acct');
      d := replace(d, 'em.first_name as em_first, em.last_name as em_last', 'em.first_name as em_first, em.middle_name as em_mid, em.last_name as em_last');
      d := replace(d, 'e.first_name, e.last_name, e.employee_no, e.position', 'e.first_name, e.middle_name, e.last_name, e.employee_no, e.position');
      d := replace(d, 'r.em_first || '' '' || r.em_last', 'public.person_name(r.em_first, r.em_mid, r.em_last)');
    end if;
    if fn = 'public.customer_history(text,text)' then
      d := replace(d, '''first_name'', c.first_name, ''last_name'', c.last_name', '''first_name'', c.first_name, ''middle_name'', c.middle_name, ''last_name'', c.last_name');
    end if;
    -- the ways a name was written (with a table letter: c.first_name …)
    d := regexp_replace(d, 'b?trim\(coalesce\((\w+)\.first_name, ''''\) \|\| '' '' \|\| coalesce\(\1\.last_name, ''''\)\)', pn, 'g');
    d := regexp_replace(d, 'coalesce\((\w+)\.first_name, ''''\) \|\| '' '' \|\| coalesce\(\1\.last_name, ''''\)', pn, 'g');
    d := regexp_replace(d, 'trim\(concat_ws\('' '', ?(\w+)\.first_name, ?\1\.last_name\)\)', pn, 'g');
    d := regexp_replace(d, 'concat_ws\('' '', ?(\w+)\.first_name, ?\1\.last_name\)', pn, 'g');
    d := regexp_replace(d, 'trim\((\w+)\.first_name \|\| '' '' \|\| \1\.last_name\)', pn, 'g');
    d := regexp_replace(d, '(\w+)\.first_name \|\| '' '' \|\| \1\.last_name', pn, 'g');
    -- (without a table letter, in a query of one table)
    d := regexp_replace(d, 'b?trim\(coalesce\(first_name, ''''\) \|\| '' '' \|\| coalesce\(last_name, ''''\)\)', 'public.person_name(first_name, middle_name, last_name)', 'g');
    d := regexp_replace(d, 'trim\(first_name \|\| '' '' \|\| last_name\)', 'public.person_name(first_name, middle_name, last_name)', 'g');
    if d = before then
      if position('person_name(' in d) > 0 or position('''middle_name'', c.middle_name' in d) > 0 then continue; end if; -- already updated (249 run before)
      skipped := skipped || fn; raise notice '249: % is not as expected on this server: left as it is', fn; continue;
    end if;
    begin
      execute d;
      changed := changed + 1;
    exception when others then
      -- (3.99.702 fix) one function that cannot be changed no longer stops all the others: it stays as it was
      skipped := skipped || fn; raise notice '249: % left as it is (%)', fn, sqlerrm;
    end;
  end loop;
  raise notice '249: % functions now write the full name', changed;
  perform set_config('eo.r249_skipped', array_to_string(skipped, ', '), false);
  perform set_config('eo.r249_changed', changed::text, false);
end
$run$;

-- 3. the names already saved
do $run$
declare
  p record; col record; n int; total int := 0;
begin
  perform public.allow_record_change(); -- the saved records may be corrected here (this update only)
  begin perform set_config('session_replication_role', 'replica', true); -- no notifications or history entries for this correction
  exception when others then null; end;
  -- the login name of each employee (the Director's own login keeps its name)
  update public.profiles pr set full_name = public.person_name(e.first_name, e.middle_name, e.last_name)
    from public.employees e
   where e.profile_id = pr.id and nullif(btrim(e.middle_name), '') is not null and lower(pr.email) <> 'emonoverruns@gmail.com'
     and pr.full_name is distinct from public.person_name(e.first_name, e.middle_name, e.last_name);
  get diagnostics n = row_count; raise notice '249: % employee login names', n;
  -- every saved 2-part name of a person with a middle name, in the name columns of the records
  for p in
    select public.person_name(first_name, null, last_name) as two, public.person_name(first_name, middle_name, last_name) as full,
           length(btrim(first_name)) as fl, btrim(middle_name) as mid from public.customers where nullif(btrim(middle_name), '') is not null
    union
    select public.person_name(first_name, null, last_name), public.person_name(first_name, middle_name, last_name), length(btrim(first_name)), btrim(middle_name)
      from public.employees where nullif(btrim(middle_name), '') is not null
  loop
    if p.two is null or p.two = '' or p.two = p.full then continue; end if;
    -- a 2-part name shared by two people with different middle names is left as it is (it cannot be told which)
    if (select count(distinct x) from (
          select public.person_name(first_name, middle_name, last_name) x from public.customers where upper(public.person_name(first_name, null, last_name)) = upper(p.two)
          union all select public.person_name(first_name, middle_name, last_name) from public.employees where upper(public.person_name(first_name, null, last_name)) = upper(p.two)) s) > 1 then
      raise notice '249: % is the name of more than one person: left as it is', p.two; continue;
    end if;
    for col in
      select c.table_name, c.column_name from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
       where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type = 'text'
         and (c.column_name like '%\_name' or c.column_name in ('received_from', 'paid_to', 'customer', 'employee'))
         and c.column_name not in ('first_name', 'middle_name', 'last_name', 'facebook_name', 'extra_facebook_name', 'business_name', 'file_name', 'bank_name', 'branch_name', 'account_name', 'lot_name', 'brand_name', 'product_name', 'company_name', 'father_name', 'mother_name', 'spouse_name', 'emergency_name', 'device_name', 'store_name', 'outlet_name', 'item_name', 'table_name')
    loop
      -- the middle name goes in after the first name, written the way the saved name is (CAPITALS, small letters or Capitals)
      execute format('update public.%1$I set %2$I = left(%2$I, $3) || '' '' || case when %2$I = upper(%2$I) then upper($4) when %2$I = lower(%2$I) then lower($4) else initcap($4) end || substr(%2$I, $3 + 1)
                       where upper(%2$I) = upper($1)', col.table_name, col.column_name) using p.two, p.full, p.fl, p.mid;
      get diagnostics n = row_count; total := total + n;
    end loop;
  end loop;
  raise notice '249: % saved names now carry the middle name', total;
end
$run$;

notify pgrst, 'reload schema';

select 'UPDATE 249 READY - ' || coalesce(nullif(current_setting('eo.r249_changed', true), ''), '0') || ' functions now write the full name'
       || coalesce(nullif(' · left as they were: ' || coalesce(current_setting('eo.r249_skipped', true), ''), ' · left as they were: '), '') as result;
