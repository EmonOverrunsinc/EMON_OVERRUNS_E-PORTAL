-- =====================================================================
-- 260: SECURITY REVIEW. Safe to run again, and safe on a server that never had some
--      older update: each part runs on its own, and the last line names a part that could not be done and why. No record is changed (only rules and functions).
-- 1. Chat photos, voice messages and files: only the two people of the chat (and the Director) can open them. Before,
--    any signed-in login could list and open the files of everybody's chats.
-- 2. The delivery paper page (no sign-in): a visitor can open only a photo whose exact address the paper gave. The list
--    of all delivery photos can no longer be asked for.
-- 3. The public Verification page: only a few tries a minute for visitors on EVERY check (the limit on record numbers was
--    lost in update 129, and seals, vouchers and certificates never had one).
-- 4. A visitor no longer sees the customer's name on a coverage certificate nor the amount of a collection voucher from the
--    number alone. The new AMOUNT CHECK answers only MATCH or NO MATCH for the amount written on the paper.
-- 5. A staff login that checks a number sees the full details only for the menus it has (no salary, payment voucher
--    account or project cost by typing a number). The Director sees everything as before.
-- 6. Order letters of customers: only the logins that may see customers or their money.
-- =====================================================================

select set_config('eo.not_done', '', false);

-- ---------- 1. chat files ----------
do $part$
begin
  create index if not exists messages_file_path_idx on public.messages (file_path) where file_path is not null;
  execute $q$
create or replace function public.chat_file_ok(p_name text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.messages m
    where m.file_path = p_name and auth.uid() in (m.sender_id, m.recipient_id));
$$;
  $q$;
  revoke execute on function public.chat_file_ok(text) from public, anon;
  grant execute on function public.chat_file_ok(text) to authenticated;
  drop policy if exists "storage records: chat files" on storage.objects;
  create policy "storage records: chat files" on storage.objects as restrictive for select to authenticated
    using (bucket_id <> 'records' or coalesce((storage.foldername(name))[1], '') <> 'chat'
      or owner = (select auth.uid()) or owner_id = (select auth.uid())::text -- just uploaded, the message is saved next
      or (select public.is_admin()) or public.chat_file_ok(name));
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | chat files: ', sqlerrm), false);
end $part$;

-- ---------- 2. delivery photos: no list for visitors ----------
do $part$
begin
  if to_regprocedure('public.co_paper_folder(text)') is not null then
    drop policy if exists "storage records: paper delivery read" on storage.objects;
    create policy "storage records: paper delivery read" on storage.objects for select to anon
      using (bucket_id = 'records' and coalesce(current_setting('storage.operation', true), '') !~* 'list' and public.co_paper_folder(name));
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | delivery photos: ', sqlerrm), false);
end $part$;

-- ---------- 3. a few tries a minute ----------
-- the counter of update 066, only when this server does not have it
do $part$
begin
  if to_regprocedure('private.guard(text,integer)') is null then
    execute $q$
create schema if not exists private;
create table if not exists private.rate_hits (
  what text not null,
  ip text not null,
  at timestamptz not null default now()
);
create index if not exists rate_hits_idx on private.rate_hits (what, ip, at);
revoke all on private.rate_hits from public, anon, authenticated;
create or replace function private.guard(p_what text, p_max int) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare h json; v_ip text; n int;
begin
  if auth.uid() is not null then return; end if;
  begin h := nullif(current_setting('request.headers', true), '')::json; exception when others then h := null; end;
  v_ip := nullif(trim(coalesce(h ->> 'cf-connecting-ip', split_part(coalesce(h ->> 'x-forwarded-for', ''), ',', 1), h ->> 'x-real-ip', '')), '');
  if v_ip is null then return; end if;
  select count(*) into n from private.rate_hits where what = p_what and ip = v_ip and at > now() - interval '1 minute';
  if n >= p_max then raise exception 'Too many tries. Please wait a minute and try again.'; end if;
  insert into private.rate_hits (what, ip) values (p_what, v_ip);
  if random() < 0.02 then delete from private.rate_hits where at < now() - interval '10 minutes'; end if;
end;
$$;
revoke execute on function private.guard(text, int) from public, anon, authenticated;
    $q$;
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | counter of tries: ', sqlerrm), false);
end $part$;

-- (a function that counts its tries must be VOLATILE: a STABLE one is run read only by the server)
do $part$
declare f record; def text;
begin
  for f in select p.oid, p.proname, x.n from pg_proc p
      join (values ('verify_record', 30), ('verify_dsr', 30), ('seal_verify', 30), ('card_state', 20), ('check_employee_card', 20),
                   ('verify_trx', 30)) x(name, n) on x.name = p.proname
     where p.pronamespace = 'public'::regnamespace and p.prolang = (select oid from pg_language where lanname = 'plpgsql') loop
    def := replace(pg_get_functiondef(f.oid), chr(13), '');
    if position('private.guard(' in def) = 0 then
      def := regexp_replace(def, E'\\nbegin\\s*\\n', E'\nbegin\n  perform private.guard(''' || f.proname || ''', ' || f.n || E');\n');
      if position('private.guard(' in def) = 0 then
        perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | tries of ', f.proname, ': another version'), false); continue;
      end if;
      execute def;
    end if;
    execute format('alter function %s volatile', f.oid::regprocedure);
  end loop;
  -- these count their tries already, but were marked read only
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.provolatile <> 'v'
      and position('private.guard(' in p.prosrc) > 0 loop
    execute format('alter function %s volatile', f.oid::regprocedure);
  end loop;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | tries a minute: ', sqlerrm), false);
end $part$;

do $part$
begin
  if to_regprocedure('public.seal_by_ref(text)') is not null then
    execute $q$
create or replace function public.seal_by_ref(p_ref text) returns text
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.guard('seal_by_ref', 30);
  return (select s.code from public.security_seals s
    where (upper(s.ref) = upper(btrim(coalesce(p_ref, ''))) or s.serial = btrim(coalesce(p_ref, '')))
      and char_length(btrim(coalesce(p_ref, ''))) between 3 and 60
    order by (s.serial = btrim(coalesce(p_ref, ''))) desc, s.issued_at desc limit 1);
end $$;
    $q$;
    perform public.seal_by_ref('TRY'); -- tried once: when it cannot run here, the old one stays
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | seal_by_ref: ', sqlerrm), false);
end $part$;

do $part$
begin
  if to_regprocedure('public.doc_code_old(text)') is not null then
    execute $q$
create or replace function public.doc_code_old(p_code text) returns text
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.guard('doc_code_old', 30);
  return (select d.old_no from public.document_codes d
    where private.doc_norm(d.code) = private.doc_norm(p_code) or private.doc_norm(d.prev_code) = private.doc_norm(p_code) limit 1);
end $$;
    $q$;
    perform public.doc_code_old('TRY'); -- tried once: when it cannot run here, the old one stays
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | doc_code_old: ', sqlerrm), false);
end $part$;

do $part$
begin
  if to_regprocedure('public.document_trx_date(uuid)') is not null then
    execute $q$
create or replace function public.document_trx_date(p_id uuid) returns timestamptz
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.guard('document_trx_date', 30);
  return (select issued_at from private.document_prints where id = p_id);
end $$;
    $q$;
    perform public.document_trx_date(gen_random_uuid()); -- tried once: when it cannot run here, the old one stays
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | document_trx_date: ', sqlerrm), false);
end $part$;

do $part$
begin
  if to_regprocedure('public.legal_verify(text)') is not null then
    execute $q$
create or replace function public.legal_verify(p_ref text) returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone = 'Asia/Manila' as $$
begin
  perform private.guard('legal_verify', 30);
  return coalesce((
    select jsonb_build_object('found', true, 'ref_no', a.ref_no, 'terms_version', a.terms_version, 'accepted_at', a.accepted_at,
      'hash', left(a.terms_hash, 16),
      'name', (select string_agg(case when x.i = 1 then x.w else left(x.w, 1) || '.' end, ' ' order by x.i)
               from unnest(regexp_split_to_array(upper(trim(coalesce(a.full_name, ''))), '\s+')) with ordinality as x(w, i) where x.w <> ''))
    from public.legal_acceptances a
    where a.ref_no = upper(trim(coalesce(p_ref, ''))) and char_length(trim(coalesce(p_ref, ''))) between 8 and 40
    limit 1), jsonb_build_object('found', false));
end $$;
    $q$;
    perform public.legal_verify('TRY'); -- tried once: when it cannot run here, the old one stays
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | legal_verify: ', sqlerrm), false);
end $part$;

-- ---------- 4. no name or amount from the number alone ----------
do $part$
begin
  if to_regprocedure('public.verify_insurance(text)') is not null then
    execute $q$
create or replace function public.verify_insurance(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone = 'Asia/Manila' as $$
declare staff boolean := coalesce(public.is_staff() and public.can_see_kind('customer'), false);
begin
  perform private.guard('verify_insurance', 30);
  return coalesce((select jsonb_build_object('found', true, 'ins_no', i.ins_no, 'order_no', i.order_no,
      'customer', case when staff then i.customer_name
        else (select string_agg(left(x.w, 1) || repeat('*', least(greatest(char_length(x.w) - 1, 1), 6)), ' ' order by x.i)
                from unnest(regexp_split_to_array(upper(trim(coalesce(i.customer_name, ''))), '\s+')) with ordinality as x(w, i) where x.w <> '') end,
      'boxes', i.boxes, 'issued_at', i.issued_at, 'valid_until', i.valid_until, 'delivered', o.delivered_at is not null,
      'state', case when i.valid_until is null then 'VALID UNTIL 15 DAYS AFTER DELIVERY' when i.valid_until >= current_date then 'VALID' else 'EXPIRED' end)
    from public.order_insurance i join public.customer_orders o on o.id = i.order_id
    where i.status = 'active' and (upper(i.ins_no) = upper(trim(p_code)) or upper(i.order_no) = upper(trim(p_code)))
    order by i.issued_at desc limit 1), jsonb_build_object('found', false));
end $$;
    $q$;
    perform public.verify_insurance('TRY'); -- tried once: when it cannot run here, the old one stays
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | verify_insurance: ', sqlerrm), false);
end $part$;

do $part$
begin
  if to_regprocedure('public.cv_verify(text)') is not null then
    execute $q$
create or replace function public.cv_verify(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone = 'Asia/Manila' as $$
declare staff boolean := coalesce(public.is_staff() and public.has_module('eooffice'), false);
begin
  perform private.guard('cv_verify', 30);
  return coalesce((select jsonb_strip_nulls(jsonb_build_object('found', true, 'cv_no', v.cv_no,
      'purpose', case when v.ins_id is not null or v.note ilike 'COVERAGE INS-%' or exists (select 1 from public.order_insurance i where i.cv_id = v.id) then 'COVERAGE' else 'COLLECTION' end,
      'amount', case when staff then v.amount end, 'limited', case when not staff then true end,
      'issued_on', coalesce(v.issued_on, v.cv_date), 'paid_on', case when v.status = 'paid' then v.cv_date end, 'pay_by', v.pay_by,
      'state', case when v.status = 'paid' then 'PAID' when v.pay_by < current_date then 'EXPIRED' else 'UNPAID' end))
    from public.collection_vouchers v
    where upper(v.cv_no) = upper(btrim(split_part(regexp_replace(btrim(coalesce(p_code, '')), '^EMONCV\|', '', 'i'), '|', 1)))),
    jsonb_build_object('found', false));
end $$;
    $q$;
    perform public.cv_verify('TRY'); -- tried once: when it cannot run here, the old one stays
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | cv_verify: ', sqlerrm), false);
end $part$;

-- THE AMOUNT CHECK: the amount written on a paper against the amount of the record. Only MATCH or NO MATCH is answered,
-- never the real amount; 10 tries a minute for a visitor. Payslips are left out (a salary is private, also from guessing).
do $part$
declare papers text; codes text := '';
begin
  execute $q$
create table if not exists private.amount_tries (no text not null, at timestamptz not null default now());
create index if not exists amount_tries_no_idx on private.amount_tries (no, at);
alter table private.amount_tries enable row level security;
revoke all on private.amount_tries from public, anon, authenticated;
  $q$;
  -- only the kinds of papers this server has
  select string_agg(format('select %s as v from public.%I where upper(%I) in (n, upper(old_no))', x.amount, x.tbl, x.no), ' union all ') into papers
    from (values ('customer_invoices', 'invoice_no', 'total_amount'), ('payments_received', 'receipt_no', 'amount'), ('credit_memos', 'memo_no', 'request_amount'),
      ('collection_vouchers', 'cv_no', 'amount'), ('statements', 'statement_no', 'closing_balance'), ('customer_orders', 'order_no', 'total_amount'),
      ('pay_vouchers', 'voucher_no', 'coalesce(amount_php, amount_bdt)')) x(tbl, no, amount)
   where (select count(*) from information_schema.columns c where c.table_schema = 'public' and c.table_name = x.tbl
     and c.column_name in (x.no, split_part(replace(x.amount, 'coalesce(', ''), ',', 1))) = 2;
  if to_regclass('public.document_codes') is not null and to_regprocedure('private.doc_norm(text)') is not null then
    codes := E'  select d.old_no into old_no from public.document_codes d where private.doc_norm(d.code) = private.doc_norm(n) limit 1;\n';
  end if;
  execute format($q$
create or replace function public.verify_amount(p_no text, p_amount numeric) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare n text := upper(btrim(coalesce(p_no, ''))); a numeric; old_no text;
begin
  perform private.guard('verify_amount', 10);
  if char_length(n) not between 5 and 60 or p_amount is null then return jsonb_build_object('found', false); end if;
  if auth.uid() is null then -- a paper's amount is not guessed by trying: 40 checks an hour for one paper, from everyone together
    delete from private.amount_tries where at < now() - interval '1 hour';
    if (select count(*) from private.amount_tries t where t.no = n) >= 40 then raise exception 'Too many tries for this paper. Please contact EMON OVERRUNS.'; end if;
    insert into private.amount_tries (no) values (n);
  end if;
%s  select x.v into a from (%s) x where x.v is not null limit 1;
  if a is null then return jsonb_build_object('found', false); end if;
  return jsonb_build_object('found', true, 'match', round(a, 2) = round(p_amount, 2));
end $$;
  $q$, codes, papers);
  perform public.verify_amount('TRY-0', 1);
  revoke execute on function public.verify_amount(text, numeric) from public;
  grant execute on function public.verify_amount(text, numeric) to anon, authenticated;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | amount check: ', sqlerrm), false);
end $part$;

-- ---------- 5. the full details of a number: only for the menus the login has ----------
do $part$
declare def text;
begin
  execute $q$
create or replace function public.verify_full_ok(p_type text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (public.is_active() and case p_type
    when 'Customer Account' then public.can_see_kind('customer')
    when 'Order Letter' then public.can_see_kind('customer')
    when 'Invoice' then public.sees_money()
    when 'Payment Receipt' then public.sees_money()
    when 'Credit Memo' then public.sees_money()
    when 'Statement of Account' then public.sees_money()
    when 'Payment Voucher' then public.can_see_kind('pay_voucher')
    when 'Payslip' then public.has_module('employees')
    when 'Job Application' then public.has_module('employees')
    when 'Project' then public.can_see_kind('project')
    when 'Project Payment' then public.can_see_kind('project')
    when 'Document' then public.is_staff()
    else true end);
$$;
  $q$;
  revoke execute on function public.verify_full_ok(text) from public, anon;
  grant execute on function public.verify_full_ok(text) to authenticated;
  def := replace(pg_get_functiondef('public.verify_record(text)'::regprocedure), chr(13), '');
  if position('verify_full_ok' in def) = 0 then
    if position('or public.is_active() then return r; end if;' in def) = 0 then raise exception 'verify_record is another version'; end if;
    execute replace(def, 'or public.is_active() then return r; end if;', 'or public.verify_full_ok(r ->> ''type'') then return r; end if;');
    perform public.verify_record('TRY');
  end if;
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | full details by menu: ', sqlerrm), false);
end $part$;

-- ---------- 6. order letters of customers ----------
do $part$
begin
  drop policy if exists "orders: customers by menu" on public.order_letters;
  create policy "orders: customers by menu" on public.order_letters as restrictive for select to authenticated
    using (employee_id is not null or company_id is not null or stock_bill_id is not null
      or created_by = (select auth.uid()) or (select public.can_see_kind('customer')));
exception when others then
  perform set_config('eo.not_done', concat(current_setting('eo.not_done', true), ' | order letters: ', sqlerrm), false);
end $part$;

notify pgrst, 'reload schema';

select case when coalesce(current_setting('eo.not_done', true), '') = ''
  then '260 OK - chat files private, delivery photos not listed, verification limited, amount check ready'
  else '260 PARTLY DONE, send this line to Claude' || current_setting('eo.not_done', true) end as result;
