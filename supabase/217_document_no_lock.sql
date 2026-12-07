-- 3.99.554: EVERY DOCUMENT NO IS LOCKED, like the sticker no (216).
-- * The system makes the no of every paper when it is saved: its code (INV, ACK, COV, CLN, RPT, CSH, ORD, BUY, PVC, PSL,
--   QCT, SOA, PRJ) and its record no (invoice, receipt, coverage, collection voucher, credit memo, cash voucher, purchase
--   order, lot purchase, payment voucher, payslip, QC test, statement, project, e-bill, order letter, EOID card and its
--   application no).
-- * No one can change a saved no or clear it: not the staff, not the Director, not the portal, not an approval step.
--   A no that is still empty is filled once by the system (a paper that gets its no when it is approved).
-- * The code register cannot be edited or deleted, so a no is never given again, even when its paper is deleted.
-- * The formats stay the same (INV-4827-26001, EOID-2026-0001, EOE-2026-0001 ...).
-- Needs 174, 176, 178. Safe to run again.

-- a paper's own no: locked once it is given
create or replace function private.doc_no_lock() returns trigger
language plpgsql set search_path = '' as $$
declare c text := tg_argv[0]; o text := to_jsonb(old) ->> c; n text := to_jsonb(new) ->> c;
begin
  if coalesce(o, '') <> '' and n is distinct from o then
    raise exception 'The document no % is locked. The system made it and no one can change it.', o;
  end if;
  return new;
end $$;
revoke execute on function private.doc_no_lock() from public;

-- the papers and their no (only those this database has); "zz_" runs last, after every other trigger of the row
do $$
declare k record; n int := 0;
begin
  for k in select * from (values
      ('customer_invoices', 'invoice_no'), ('payments_received', 'receipt_no'), ('order_insurance', 'ins_no'),
      ('collection_vouchers', 'cv_no'), ('credit_memos', 'memo_no'), ('cash_vouchers', 'csh_no'),
      ('customer_orders', 'order_no'), ('purchase_orders', 'po_no'), ('pay_vouchers', 'voucher_no'),
      ('payslips', 'payslip_no'), ('qc_tests', 'qc_no'), ('statements', 'statement_no'), ('projects', 'project_no'),
      ('stock_bills', 'bill_no'), ('order_letters', 'order_no'),
      ('employee_cards', 'card_no'), ('employee_cards', 'application_no')) v (t, col)
  loop
    if not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = k.t and c.column_name = k.col) then continue; end if;
    execute format('drop trigger if exists %I on public.%I', 'zz_no_lock_' || k.col, k.t);
    execute format('create trigger %I before update on public.%I for each row execute function private.doc_no_lock(%L)', 'zz_no_lock_' || k.col, k.t, k.col);
    n := n + 1;
  end loop;
  raise notice '% document nos locked', n;
end $$;

-- the code register: a code is never changed or deleted (its record no may be filled once, when it was empty)
create or replace function private.doc_code_lock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'TRUNCATE' then raise exception 'The document codes are locked. They cannot be deleted.'; end if;
  if tg_op = 'DELETE' then raise exception 'The document code % is locked. It cannot be deleted.', old.code; end if;
  if new.kind is distinct from old.kind or new.record_id is distinct from old.record_id or new.code is distinct from old.code
     or new.prev_code is distinct from old.prev_code or new.doc_date is distinct from old.doc_date or new.created_at is distinct from old.created_at
     or (coalesce(old.old_no, '') <> '' and new.old_no is distinct from old.old_no) then
    raise exception 'The document code % is locked. The system made it and no one can change it.', old.code;
  end if;
  return new;
end $$;
revoke execute on function private.doc_code_lock() from public;
drop trigger if exists zz_code_lock on public.document_codes;
create trigger zz_code_lock before update or delete on public.document_codes for each row execute function private.doc_code_lock();
drop trigger if exists zz_code_lock_truncate on public.document_codes;
create trigger zz_code_lock_truncate before truncate on public.document_codes for each statement execute function private.doc_code_lock();

notify pgrst, 'reload schema';

select case when exists (select 1 from pg_trigger where tgname = 'zz_code_lock')
    and exists (select 1 from pg_trigger where tgname = 'zz_no_lock_invoice_no')
  then '217 OK - every document no is locked: ' || (select count(*) from pg_trigger where tgname like 'zz_no_lock_%')::text
    || ' kinds of papers, ' || (select count(*) from public.document_codes)::text || ' document codes'
  else 'NOT READY - send this message to Claude' end as result;
