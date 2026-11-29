-- 3.99.414: DOCUMENT CODES ON ALL PAPERS (after 174 and 175). The same 3-letter code + 4-digit year for the other papers:
--   ORD-2026-0001 customer order · BUY-2026-0001 purchase order · PVC-2026-0001 payment voucher (billing)
--   PSL-2026-0001 payslip · QCT-2026-0001 QC test · SOA-2026-0001 statement of account · PRJ-2026-0001 project
-- As in 174: kept in the register, the saved records and their old numbers are not changed; the papers and screens show the
-- new code. The records made before get their codes now, in date order. Safe to run again.

alter table public.document_codes drop constraint if exists document_codes_kind_check;
-- purchase orders are BUY (an earlier run made them PUR): renamed first
update public.document_codes set kind = 'BUY', code = 'BUY' || substr(code, 4) where kind = 'PUR';
alter table public.document_codes add constraint document_codes_kind_check
  check (kind in ('INV', 'ACK', 'COV', 'CLN', 'RPT', 'CSH', 'ORD', 'BUY', 'PVC', 'PSL', 'QCT', 'SOA', 'PRJ'));

-- the papers: table, code, number column, date column
create or replace function private.doc_code_kinds() returns table (t text, kind text, no_col text, date_col text)
language sql immutable as $$
  values ('customer_orders', 'ORD', 'order_no', 'order_date'), ('purchase_orders', 'BUY', 'po_no', 'po_date'),
         ('pay_vouchers', 'PVC', 'voucher_no', 'pay_date'), ('payslips', 'PSL', 'payslip_no', 'pay_date'),
         ('qc_tests', 'QCT', 'qc_no', 'created_at'), ('statements', 'SOA', 'statement_no', 'period_end'),
         ('projects', 'PRJ', 'project_no', 'created_at');
$$;

-- a new record of these papers gets its code at once (its number may be given by another trigger first: read it after insert)
create or replace function public.doc_code_new2() returns trigger
language plpgsql security definer set search_path = '' as $$
declare j jsonb := to_jsonb(new); k record; d date;
begin
  select * into k from private.doc_code_kinds() x where x.t = tg_table_name;
  if k.kind is null or coalesce(j->>k.no_col, '') = '' then return null; end if;
  d := case when k.date_col = 'created_at' then ((j->>'created_at')::timestamptz at time zone 'Asia/Manila')::date else (j->>k.date_col)::date end;
  perform private.doc_code(k.kind, new.id, j->>k.no_col, d);
  -- a number changed later: the register follows it (the code stays)
  update public.document_codes set old_no = j->>k.no_col where kind = k.kind and record_id = new.id and old_no is distinct from j->>k.no_col;
  return null;
end $$;
revoke execute on function public.doc_code_new2() from public, anon, authenticated;

do $$
declare k record; has_no boolean; has_date boolean; r record;
begin
  for k in select * from private.doc_code_kinds() loop
    if to_regclass('public.' || k.t) is null then continue; end if;
    select exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = k.t and c.column_name = k.no_col) into has_no;
    select exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = k.t and c.column_name = k.date_col) into has_date;
    if not has_no then continue; end if;
    -- a new record: insert, or its number filled in later (an order gets its number when approved)
    execute format('drop trigger if exists doc_code_new2 on public.%I', k.t);
    execute format('create trigger doc_code_new2 after insert or update of %I on public.%I for each row execute function public.doc_code_new2()', k.no_col, k.t);
    -- the records made before, in date order
    for r in execute format('select id, %I::text as n, %s as d from public.%I where coalesce(%I::text, '''') <> '''' order by 3, id',
                            k.no_col,
                            case when k.date_col = 'created_at' and has_date then '(created_at at time zone ''Asia/Manila'')::date' when has_date then format('%I::date', k.date_col) else 'current_date' end,
                            k.t, k.no_col) loop
      perform private.doc_code(k.kind, r.id, r.n, r.d);
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';

select '176 OK - document codes on all papers: ' || string_agg(kind || ' ' || n, ' · ' order by kind) as result
  from (select kind, count(*) as n from public.document_codes group by kind) x;
