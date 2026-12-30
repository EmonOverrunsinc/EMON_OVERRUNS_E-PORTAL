-- =====================================================================
-- EMON OVERRUNS - Update 356 (3.99.874): THE CHECK OF EVERY FUNCTION
-- 1. An answered customer application or credit memo no longer stays unread in Notifications.
-- 2. A file is added to a record only by a person who may open that kind of record.
-- 3. The opening balance of a customer is worked out only inside the statement.
-- 4. Three functions count the day in Manila.
-- No saved record is changed (only the notifications of requests that are answered already). It is safe to run again.
-- =====================================================================

-- ---------- 1. answered requests ----------
create or replace function private.request_note_done() returns trigger language plpgsql security definer set search_path = '' as $$
declare l text := tg_argv[0] || '/' || new.id; t text := tg_argv[1];
begin
  update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now())
   where n.link = l and n.title like t and (not n.is_read or n.done_at is null);
  return null;
end $$;
revoke all on function private.request_note_done() from public;

drop trigger if exists zz_note_done on public.customers;
create trigger zz_note_done after update of status on public.customers for each row
  when (old.status in ('pending', 'verified') and new.status not in ('pending', 'verified'))
  execute function private.request_note_done('customer', 'New customer application %');
drop trigger if exists zz_note_done on public.credit_memos;
create trigger zz_note_done after update of status on public.credit_memos for each row
  when (old.status = 'pending' and new.status <> 'pending')
  execute function private.request_note_done('creditmemo', 'Credit memo % needs review');

-- the ones that were answered before this update
update public.notifications n set is_read = true, done_at = coalesce(n.done_at, now())
 where (not n.is_read or n.done_at is null)
   and ((n.title like 'New customer application %' and exists (select 1 from public.customers c where n.link = 'customer/' || c.id and c.status not in ('pending', 'verified')))
     or (n.title like 'Credit memo % needs review' and exists (select 1 from public.credit_memos m where n.link = 'creditmemo/' || m.id and m.status <> 'pending')));

-- ---------- 2. files follow the menu, also when they are added ----------
create or replace function public.can_add_kind(p_kind text, p_owner text) returns boolean
 language sql stable security definer set search_path = '' as $$
  select public.is_admin() or (public.can_see_kind(p_kind) and (coalesce(p_kind, '') not in ('employee', 'payslip') or public.has_module('employees')
    or (p_kind = 'employee' and exists (select 1 from public.employees e where e.id::text = p_owner and e.profile_id = auth.uid()))));
$$;
revoke all on function public.can_add_kind(text, text) from public, anon;
grant execute on function public.can_add_kind(text, text) to authenticated;

drop policy if exists "att: add by menu" on public.attachments;
create policy "att: add by menu" on public.attachments as restrictive for insert to authenticated
  with check (public.can_add_kind(owner_type, owner_id::text));
drop policy if exists "storage records: add by menu" on storage.objects;
create policy "storage records: add by menu" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'records' or public.can_add_kind((storage.foldername(name))[1], (storage.foldername(name))[2]));

-- ---------- 3. the opening balance ----------
revoke all on function public.balance_before(uuid, date) from public, anon, authenticated;

-- ---------- 4. the day in Manila ----------
alter function private.stores_no_report(date) set timezone to 'Asia/Manila';
alter function private.reissue_gate() set timezone to 'Asia/Manila';
alter function public.reissue_lookup(text, text) set timezone to 'Asia/Manila';

notify pgrst, 'reload schema';
select 'UPDATE 356 READY - EVERY FUNCTION CHECKED' as result;
