-- 3.99.565: THE APPLICATION NO OF AN EOID CARD: THE YEAR, EOE, THE MONTH AND 3 DIGITS, e.g. 2026EOE12002
-- * Every new EOID card, renewal and reissue application gets its no by itself: 2026EOE12001, 2026EOE12002 ...
--   (the count starts again each month; it has its own counter now, not shared with the employee no).
-- * The nos already given change too (the Director asked for it): 2026EMP12002 becomes 2026EOE12002 (same digits);
--   an EOE-2026-0001 takes the next no of its month, in the order they were filed. The card, its application,
--   the hold note and the card steps all show the new no.
-- * After this the no is locked again, as in 217: no one can change it.
-- Needs 212, 215, 217. Safe to run again.

create or replace function private.eoid_app_no(d date) returns text
language sql volatile security definer set search_path = '' as $$
  select to_char(d, 'YYYY') || 'EOE' || to_char(d, 'MM') || lpad(public.next_counter('EOE' || to_char(d, 'YYYYMM'))::text, 3, '0');
$$;
revoke execute on function private.eoid_app_no(date) from public;

do $$
declare r record; v_nw text; n int := 0;
begin
  create temp table eoe_map (old text primary key, at timestamptz, nw text) on commit drop;
  insert into eoe_map (old, at)
    select old, min(at) from (
      select ref_no as old, filed_at as at from public.card_reissue_requests where ref_no ~ '^(\d{4}EMP\d{5}|EOE-\d{4}-\d+)$'
      union all
      select application_no, issued_at from public.employee_cards where application_no ~ '^(\d{4}EMP\d{5}|EOE-\d{4}-\d+)$'
    ) x group by old;

  -- 2026EMP12002 -> 2026EOE12002, and the month's counter goes past the highest no
  update eoe_map set nw = substr(old, 1, 4) || 'EOE' || substr(old, 8) where old ~ '^\d{4}EMP\d{5}$';
  insert into public.doc_counters as c (prefix, last_no)
    select 'EOE' || substr(nw, 1, 4) || substr(nw, 8, 2), max(substr(nw, 10)::int) from eoe_map where nw is not null group by 1
    on conflict (prefix) do update set last_no = greatest(c.last_no, excluded.last_no);

  -- EOE-2026-0001 -> the next no of its month (in the order filed)
  for r in select old, at from eoe_map where nw is null order by at, old loop
    v_nw := private.eoid_app_no((coalesce(r.at, now()) at time zone 'Asia/Manila')::date);
    update eoe_map set nw = v_nw where old = r.old;
  end loop;

  -- the nos are locked (217): opened only for this change, then locked again
  perform set_config('eo.allow_change', 'on', true);
  alter table public.employee_cards disable trigger zz_no_lock_application_no;
  update public.employee_cards c set application_no = m.nw from eoe_map m where c.application_no = m.old;
  get diagnostics n = row_count;
  update public.employee_cards c set ended_note = replace(c.ended_note, m.old, m.nw) from eoe_map m where c.ended_note like '%' || m.old || '%';
  update public.employee_cards c set steps = replace(c.steps::text, m.old, m.nw)::jsonb from eoe_map m where c.steps::text like '%' || m.old || '%';
  update public.card_reissue_requests q set ref_no = m.nw from eoe_map m where q.ref_no = m.old;
  alter table public.employee_cards enable trigger zz_no_lock_application_no;
  perform set_config('eo.allow_change', '', true);
  raise notice '% card application nos changed', n;
end $$;

select case
  when exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
      where s.nspname = 'private' and p.proname = 'eoid_app_no' and pg_get_functiondef(p.oid) like '%''EOE'' || to_char(d, ''MM'')%')
    and not exists (select 1 from public.employee_cards where application_no ~ '^(\d{4}EMP\d{5}|EOE-\d{4}-\d+)$')
    and not exists (select 1 from public.card_reissue_requests where ref_no ~ '^(\d{4}EMP\d{5}|EOE-\d{4}-\d+)$')
    and exists (select 1 from pg_trigger t where t.tgname = 'zz_no_lock_application_no' and t.tgenabled = 'O')
  then '218 OK - application nos: ' || coalesce((select string_agg(application_no, ', ' order by application_no) from public.employee_cards where application_no is not null), 'none yet')
    || ' · the next one is ' || to_char(current_date, 'YYYY') || 'EOE' || to_char(current_date, 'MM')
    || lpad((coalesce((select d.last_no from public.doc_counters d where d.prefix = 'EOE' || to_char(current_date, 'YYYYMM')), 0) + 1)::text, 3, '0')
  else 'NOT READY - send this message to Claude' end as result;
