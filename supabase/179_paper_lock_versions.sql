-- 3.99.426: PAPERS LOCKED AFTER PRINT, AND VERSIONS
--  * every Print / Download of a record's paper is written in a print log (kept forever, like the other logs)
--  * a Collection Voucher that was printed can no longer be changed by staff: only the Director (EMON HASAN) can change it
--    (before: the person who made it could change it for 24 hours, even after printing)
--  * every change of a Collection Voucher is kept as a new VERSION in the change log: what changed, the old values, who, when
--  * doc_version(): the version of a record (1 = never changed) and when it was last revised; the paper prints
--    "VERSION 2 · REVISED <date>" next to its TRX ID
-- Safe to run again.

-- 1) the print log
create table if not exists public.document_prints (
  id bigint generated always as identity primary key,
  doc_id uuid not null,
  title text,
  how text not null default 'print' check (how in ('print', 'download')),
  printed_by uuid references public.profiles(id) on delete set null default auth.uid(),
  printed_by_name text,
  printed_at timestamptz not null default now()
);
create index if not exists document_prints_doc_idx on public.document_prints(doc_id);
alter table public.document_prints enable row level security;
revoke all on table public.document_prints from anon, authenticated;
drop policy if exists "dp: director reads" on public.document_prints;
create policy "dp: director reads" on public.document_prints for select to authenticated using ((select public.is_admin()));
grant select on table public.document_prints to authenticated;
drop trigger if exists keep_log_row on public.document_prints;
create trigger keep_log_row before update or delete on public.document_prints for each row execute function public.keep_log_row();
drop trigger if exists keep_log_truncate on public.document_prints;
create trigger keep_log_truncate before truncate on public.document_prints for each statement execute function public.keep_log_row();

-- the portal writes a line when Print or Download is pressed on a record's paper
create or replace function public.doc_printed(p_id uuid, p_title text, p_how text default 'print')
returns void language sql security definer set search_path = '' as $$
  insert into public.document_prints (doc_id, title, how, printed_by, printed_by_name)
  select p_id, left(coalesce(p_title, ''), 160), case when p_how = 'download' then 'download' else 'print' end, auth.uid(),
         (select full_name from public.profiles where id = auth.uid())
   where p_id is not null and auth.uid() is not null and public.is_staff();
$$;
revoke execute on function public.doc_printed(uuid, text, text) from public, anon;
grant execute on function public.doc_printed(uuid, text, text) to authenticated;

-- 2) the version of a record: 1 + the number of changes kept in the change log; printed: has its paper been printed
create or replace function public.doc_version(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not public.is_staff() then null else jsonb_build_object(
    'version', 1 + (select count(*) from public.record_changes r where r.target_id = p_id
                     and r.action in ('correction', 'correction approved', 'edited', 'order changed')),
    'revised_at', (select max(r.created_at) from public.record_changes r where r.target_id = p_id
                     and r.action in ('correction', 'correction approved', 'edited', 'order changed')),
    'printed', exists (select 1 from public.document_prints d where d.doc_id = p_id)) end;
$$;
revoke execute on function public.doc_version(uuid) from public, anon;
grant execute on function public.doc_version(uuid) to authenticated;

-- 3) New / Edit Collection Voucher: a printed voucher is locked for staff; every change is kept as a version
create or replace function public.save_collection(p_id uuid, p_data jsonb)
returns public.collection_vouchers language plpgsql security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare v public.collection_vouchers; old public.collection_vouchers; me text := (select full_name from public.profiles where id = auth.uid()); amt numeric; mth text;
  who boolean := p_data ? 'customer_id' or p_data ? 'employee_id';
  cust uuid := nullif(p_data ->> 'customer_id', '')::uuid; emp uuid := nullif(p_data ->> 'employee_id', '')::uuid; pno text;
  o jsonb; n jsonb; ch jsonb := '{}'; pv jsonb := '{}'; k text;
begin
  if not public.qc_can_write() then raise exception 'Not allowed'; end if;
  if coalesce(trim(p_data ->> 'received_from'), '') = '' then raise exception 'Write who the money was collected from'; end if;
  amt := coalesce(nullif(p_data ->> 'amount', '')::numeric, 0);
  if amt <= 0 then raise exception 'Write the amount collected'; end if;
  mth := case when p_data ->> 'method' in ('cash','bank','gcash','check','other') then p_data ->> 'method' else 'cash' end;
  if cust is not null and emp is not null then raise exception 'Choose a customer or an employee, not both'; end if;
  if cust is not null then
    select account_no into pno from public.customers where id = cust;
    if not found then raise exception 'Customer not found'; end if;
  elsif emp is not null then
    select employee_no into pno from public.employees where id = emp;
    if not found then raise exception 'Employee not found'; end if;
  end if;
  if p_id is null then
    insert into public.collection_vouchers (cv_no, cv_date, received_from, amount, method, reference_no, note, created_by_name, customer_id, employee_id, payer_no)
    values ('CV-' || to_char(coalesce(nullif(p_data ->> 'cv_date', '')::date, current_date), 'YYYYMM') || '-' || lpad(public.next_counter('CV' || to_char(coalesce(nullif(p_data ->> 'cv_date', '')::date, current_date), 'YYYYMM'))::text, 3, '0'),
      coalesce(nullif(p_data ->> 'cv_date', '')::date, current_date), left(trim(p_data ->> 'received_from'), 120), round(amt, 2), mth,
      nullif(left(trim(coalesce(p_data ->> 'reference_no', '')), 60), ''), nullif(left(trim(coalesce(p_data ->> 'note', '')), 300), ''), me, cust, emp, pno)
    returning * into v;
    return v;
  end if;
  select * into old from public.collection_vouchers where id = p_id for update;
  if not found then raise exception 'Collection voucher not found'; end if;
  if not public.is_admin() then
    if exists (select 1 from public.document_prints d where d.doc_id = p_id) then
      raise exception 'This voucher was printed: it is locked. Only EMON HASAN can change it now';
    end if;
    if not (old.created_by = auth.uid() and old.created_at > now() - interval '24 hours') then
      raise exception 'Only EMON HASAN can change this voucher now (the person who made it can change it for 24 hours, before it is printed)';
    end if;
  end if;
  update public.collection_vouchers set cv_date = coalesce(nullif(p_data ->> 'cv_date', '')::date, cv_date), received_from = left(trim(p_data ->> 'received_from'), 120),
    amount = round(amt, 2), method = case when status = 'unpaid' then method else mth end, reference_no = nullif(left(trim(coalesce(p_data ->> 'reference_no', '')), 60), ''),
    note = nullif(left(trim(coalesce(p_data ->> 'note', '')), 300), ''), updated_at = now(),
    customer_id = case when who then cust else customer_id end, employee_id = case when who then emp else employee_id end, payer_no = case when who then pno else payer_no end
  where id = p_id returning * into v;
  -- the new version: only what really changed, with the old values
  o := to_jsonb(old); n := to_jsonb(v);
  for k in select key from jsonb_each(n) where key not in ('updated_at') loop
    if (o -> k) is distinct from (n -> k) then ch := ch || jsonb_build_object(k, n -> k); pv := pv || jsonb_build_object(k, o -> k); end if;
  end loop;
  if ch <> '{}' then
    insert into public.record_changes (target_table, target_id, action, changes, previous, target_label, actor, actor_name)
    values ('collection_vouchers', p_id, 'edited', ch, pv, v.cv_no, auth.uid(), me);
  end if;
  return v;
end $$;
revoke execute on function public.save_collection(uuid, jsonb) from public, anon;
grant execute on function public.save_collection(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
select '179 OK - papers locked after print; every voucher change kept as a version' as result;
