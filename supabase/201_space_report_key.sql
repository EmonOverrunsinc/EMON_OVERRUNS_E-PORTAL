-- 3.99.487: the server space report can be read with the report key (the same key as the daily report), so Claude
-- reads it directly (no copying from the phone). Reads only, deletes nothing. Needs 181 and 200. Safe to run again.

create or replace function public.space_report(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform private.guard('space_report', 10);
  if not (public.is_admin() or (p_key is not null and exists (select 1 from public.report_keys k where k.name = 'daily' and k.key = p_key and k.key <> '__REPORT_KEY__'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return private.space_report();
end $$;
revoke execute on function public.space_report(text) from public;
grant execute on function public.space_report(text) to anon, authenticated;

notify pgrst, 'reload schema';

select '201 OK - space report can be read with the report key' as result;
