-- =====================================================================
-- 318: THE BLACKLIST IS CHECKED FIRST. Safe to run again. It changes no saved record.
-- 1. The blacklist: closed customers, terminated or frozen employees, and employees with a blacklisted ID card.
-- 2. A new customer or employee who matches it is stopped by the server. Every try is saved and linked to the
--    blacklisted person.
-- 3. A strong match (the ID number, the Facebook link, or two details) is BLOCKED. One detail only (a name, a phone) is
--    not sure: WAIT FOR REVIEW. Both open only after the Director approves, with the password or fingerprint.
-- 4. An approval is for that person only, once, for 30 days.
-- 5. A job application is always received; the Director sees the match, the applicant does not.
-- Needs 044, 172 and 315. Run it before the version 3.99.759 is merged. The last line says "318 OK".
-- =====================================================================
do $$ begin
  if to_regprocedure('public.customer_matches(text,text,text,text,text,uuid,text)') is null then raise exception 'Run 044_duplicate_check.sql first, then this file again.'; end if;
  if to_regprocedure('private.request_plain(text)') is null then raise exception 'Run 315_requests.sql first, then this file again.'; end if;
end $$;
alter table public.employees add column if not exists frozen_at timestamptz;

-- ---------- 1. the tries ----------
create table if not exists private.blacklist_tries (
  id uuid primary key default gen_random_uuid(),
  no text not null unique,
  kind text not null check (kind in ('customer', 'employee', 'job')),
  person_key text not null, name text not null,
  data jsonb not null default '{}',           -- what was compared
  form jsonb not null default '{}',           -- the typed form, to open it again after the approval
  sure boolean not null default false,        -- true: BLOCKED, false: WAIT FOR REVIEW
  status text not null default 'waiting' check (status in ('waiting', 'allowed', 'refused', 'used')),
  tries integer not null default 1,
  record_id uuid,                             -- the job application
  made_by uuid, made_by_name text, created_at timestamptz not null default now(), last_at timestamptz not null default now(),
  decided_by uuid, decided_by_name text, decided_at timestamptz, note text check (char_length(note) <= 300),
  made_id uuid);                              -- the customer or employee made after the approval
create index if not exists blacklist_tries_person on private.blacklist_tries (person_key);
create index if not exists blacklist_tries_made on private.blacklist_tries (made_id);
create index if not exists blacklist_tries_record on private.blacklist_tries (record_id);
alter table private.blacklist_tries enable row level security;
revoke all on private.blacklist_tries from public, anon, authenticated;

create table if not exists private.blacklist_links (
  try_id uuid not null references private.blacklist_tries(id) on delete cascade,
  src text not null check (src in ('customer', 'employee')), src_id uuid not null,
  matched_on text not null, sure boolean not null default false,
  primary key (try_id, src, src_id));
create index if not exists blacklist_links_person on private.blacklist_links (src_id);
alter table private.blacklist_links enable row level security;
revoke all on private.blacklist_links from public, anon, authenticated;

-- ---------- 2. who is on the blacklist, and who matches ----------
create or replace function private.blacklist_people() returns table (src text, src_id uuid, no text, name text, state text,
  names text[], phone text, email text, id_no text, born date, fb text[], fb_link text)
language sql stable security definer set search_path = '' as $$
  select 'customer', c.id, c.account_no, upper(concat_ws(' ', c.first_name, c.last_name)), 'CLOSED ACCOUNT',
    array_remove(array[public.name_key(c.first_name || c.last_name), public.name_key(c.last_name || c.first_name), public.name_key(concat(c.first_name, c.middle_name, c.last_name))], null),
    public.phone_key(c.phone), lower(nullif(btrim(c.email), '')), null, null::date,
    array_remove(array[public.name_key(c.facebook_name), public.name_key(c.extra_facebook_name)], null), public.facebook_key(c.facebook_link)
  from public.customers c where c.status = 'closed'
  union all
  select 'employee', e.id, e.employee_no, upper(concat_ws(' ', e.first_name, e.last_name)),
    case when e.status = 'terminated' then 'TERMINATED' when e.frozen_at is not null then 'FROZEN' else 'BLACKLISTED CARD' end,
    array_remove(array[public.name_key(e.first_name || e.last_name), public.name_key(e.last_name || e.first_name), public.name_key(concat(e.first_name, e.middle_name, e.last_name))], null),
    public.phone_key(e.phone), lower(nullif(btrim(e.email), '')), nullif(private.request_plain(e.id_number), ''), e.date_of_birth, '{}', null
  from public.employees e
  where e.status = 'terminated' or e.frozen_at is not null or exists (select 1 from public.employee_cards k where k.employee_id = e.id and k.status = 'blacklisted')
$$;

create or replace function private.blacklist_match(d jsonb) returns table (src text, src_id uuid, no text, name text, state text, matched_on text, sure boolean)
language sql stable security definer set search_path = '' as $$
  with me as (select
      array_remove(array[public.name_key(concat(d ->> 'first_name', d ->> 'last_name')), public.name_key(concat(d ->> 'last_name', d ->> 'first_name')),
        public.name_key(concat(d ->> 'first_name', d ->> 'middle_name', d ->> 'last_name')), public.name_key(d ->> 'full_name')], null) as names,
      public.phone_key(d ->> 'phone') as phone, lower(nullif(btrim(d ->> 'email'), '')) as email,
      nullif(private.request_plain(d ->> 'id_number'), '') as id_no,
      case when d ->> 'date_of_birth' ~ '^\d{4}-\d{2}-\d{2}' then left(d ->> 'date_of_birth', 10) end as born,
      array_remove(array[public.name_key(d ->> 'facebook_name'), public.name_key(d ->> 'extra_facebook_name')], null) as fb, public.facebook_key(d ->> 'facebook_link') as fb_link)
  select b.src, b.src_id, b.no, b.name, b.state,
    concat_ws(', ', case when x.i then 'ID number' end, case when x.l then 'Facebook link' end, case when x.n then 'name' end, case when x.p then 'phone' end,
      case when x.e then 'email' end, case when x.f then 'Facebook name' end, case when x.n and x.b then 'date of birth' end),
    x.i or x.l or (x.n::int + x.p::int + x.e::int + x.f::int + (x.n and x.b)::int) >= 2
  from private.blacklist_people() b cross join me
  cross join lateral (select coalesce(b.names && me.names, false) n, coalesce(b.phone = me.phone, false) p, coalesce(b.email = me.email, false) e,
    coalesce(length(me.id_no) >= 5 and b.id_no = me.id_no, false) i, coalesce(b.fb && me.fb, false) f, coalesce(b.fb_link = me.fb_link, false) l, coalesce(b.born::text = me.born, false) b) x
  where x.n or x.p or x.e or x.i or x.f or x.l
$$;

-- one person: the name and the phone
create or replace function private.blacklist_key(d jsonb) returns text language sql stable security definer set search_path = '' as $$
  select coalesce(public.name_key(coalesce(nullif(btrim(d ->> 'full_name'), ''), concat(d ->> 'first_name', d ->> 'last_name'))), '') || '|' || coalesce(public.phone_key(d ->> 'phone'), '')
$$;
create or replace function private.blacklist_name(d jsonb) returns text language sql immutable set search_path = '' as $$
  select left(upper(coalesce(nullif(btrim(d ->> 'full_name'), ''), nullif(btrim(concat_ws(' ', d ->> 'first_name', d ->> 'last_name')), ''), 'NO NAME')), 160)
$$;
-- an approval that covers every match of this person now
create or replace function private.blacklist_pass(p_kind text, d jsonb, p_record uuid default null) returns uuid
language sql stable security definer set search_path = '' as $$
  select t.id from private.blacklist_tries t
   where t.status = 'allowed' and t.decided_at > now() - interval '30 days'
     and ((t.kind = p_kind and t.person_key = private.blacklist_key(d)) or (p_record is not null and t.kind = 'job' and t.record_id = p_record))
     and not exists (select 1 from private.blacklist_match(d) m where not exists (select 1 from private.blacklist_links l where l.try_id = t.id and l.src = m.src and l.src_id = m.src_id))
   order by t.decided_at desc limit 1
$$;

-- ---------- 3. a try is saved, linked and sent to the Director ----------
create or replace function private.blacklist_save(p_kind text, d jsonb, p_form jsonb, p_record uuid) returns private.blacklist_tries
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare t private.blacklist_tries; k text := private.blacklist_key(d); s boolean; fresh boolean; me text := (select full_name from public.profiles where id = auth.uid());
begin
  perform pg_advisory_xact_lock(hashtextextended('blacklist ' || p_kind || k, 0));
  select bool_or(m.sure) into s from private.blacklist_match(d) m;
  if s is null then return null; end if;
  select * into t from private.blacklist_tries x where x.kind = p_kind and x.person_key = k and x.record_id is not distinct from p_record and x.status in ('waiting', 'refused') order by x.created_at desc limit 1;
  -- refused before, and now another blacklisted person matches too: a new review
  if t.status = 'refused' and exists (select 1 from private.blacklist_match(d) m where not exists (select 1 from private.blacklist_links l where l.try_id = t.id and l.src = m.src and l.src_id = m.src_id)) then t := null; end if;
  fresh := t.id is null;
  if fresh then
    if auth.uid() is not null and p_kind <> 'job' and (select count(*) from private.blacklist_tries x where x.made_by = auth.uid() and x.created_at > now() - interval '1 day') >= 40 then
      raise exception 'Too many tries today. Ask EMON HASAN.'; end if;
    insert into private.blacklist_tries (no, kind, person_key, name, data, form, sure, record_id, made_by, made_by_name)
    values ('BR-' || to_char(now(), 'YYYYMM') || '-' || lpad(public.next_counter('BR' || to_char(now(), 'YYYYMM'))::text, 3, '0'), p_kind, k, private.blacklist_name(d), d, coalesce(p_form, '{}'), s, p_record, auth.uid(), me)
    returning * into t;
  else
    update private.blacklist_tries set tries = tries + 1, last_at = now(), data = d, form = coalesce(p_form, form), sure = s where id = t.id returning * into t;
  end if;
  insert into private.blacklist_links (try_id, src, src_id, matched_on, sure) select t.id, m.src, m.src_id, m.matched_on, m.sure from private.blacklist_match(d) m
  on conflict (try_id, src, src_id) do update set matched_on = excluded.matched_on, sure = excluded.sure;
  if fresh then
    perform public.notify_admins('Blacklist check ' || t.no || ': ' || t.name,
      case when s then 'BLOCKED' else 'WAIT FOR REVIEW' end || ' · new ' || case p_kind when 'job' then 'job application' else p_kind end || coalesce(' · by ' || me, ''), 'requests');
  end if;
  return t;
end $$;

-- the form asks before it saves
create or replace function public.blacklist_check(p_kind text, p_data jsonb, p_form jsonb default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare d jsonb; t private.blacklist_tries;
begin
  if not coalesce(public.is_active() and case p_kind when 'customer' then public.is_admin() or public.can_write('customers') when 'employee' then public.is_admin() else false end, false) then
    raise exception 'Not allowed' using errcode = '42501'; end if;
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 300)), '{}') into d from jsonb_each(case when jsonb_typeof(p_data) = 'object' then p_data else '{}' end)
   where key in ('first_name', 'middle_name', 'last_name', 'phone', 'email', 'id_number', 'date_of_birth', 'facebook_name', 'extra_facebook_name', 'facebook_link') and jsonb_typeof(value) = 'string';
  if jsonb_typeof(p_form) is distinct from 'object' or length(p_form::text) > 20000 then p_form := null; end if;
  if not exists (select 1 from private.blacklist_match(d)) or private.blacklist_pass(p_kind, d) is not null then return jsonb_build_object('ok', true); end if;
  t := private.blacklist_save(p_kind, d, p_form, null);
  return jsonb_build_object('ok', false, 'status', t.status, 'sure', t.sure, 'no', t.no, 'name', t.name,
    'same', (select string_agg(distinct w, ', ') from private.blacklist_links l cross join lateral unnest(string_to_array(l.matched_on, ', ')) w where l.try_id = t.id));
end $$;

-- ---------- 4. the server's lock: no form and no address can go around it ----------
create or replace function private.blacklist_guard() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare d jsonb := to_jsonb(new); k text := case tg_table_name when 'customers' then 'customer' else 'employee' end; p uuid; job uuid;
begin
  if auth.uid() is null then return new; end if; -- the SQL Editor
  if k = 'employee' then job := (d ->> 'job_application_id')::uuid; end if;
  if not exists (select 1 from private.blacklist_match(d)) then return new; end if;
  p := private.blacklist_pass(k, d, job);
  if p is null then raise exception 'BLACKLIST: this person matches a blocked record. WAIT FOR REVIEW: the Director approves it first in Requests.'; end if;
  update private.blacklist_tries set status = 'used', made_id = new.id where id = p;
  return new;
end $$;
drop trigger if exists aa_blacklist on public.customers; -- "aa": before the other checks
create trigger aa_blacklist before insert on public.customers for each row execute function private.blacklist_guard();
drop trigger if exists aa_blacklist on public.employees;
create trigger aa_blacklist before insert on public.employees for each row execute function private.blacklist_guard();
-- a terminated employee who comes back with a new job application (the old record is used again)
drop trigger if exists aa_blacklist_back on public.employees;
create trigger aa_blacklist_back before update of status on public.employees for each row
  when (old.status = 'terminated' and new.status <> 'terminated' and new.job_application_id is distinct from old.job_application_id) execute function private.blacklist_guard();

-- a job application is received as always; only the Director sees the match
create or replace function private.blacklist_job() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
begin
  begin perform private.blacklist_save('job', to_jsonb(new) - 'experience' - 'education', null, new.id);
  exception when others then raise warning 'blacklist check of a job application: %', sqlerrm; end;
  return null;
end $$;
drop trigger if exists zz_blacklist on public.job_applications;
create trigger zz_blacklist after insert on public.job_applications for each row execute function private.blacklist_job();

-- the applications that already wait
do $$ declare j public.job_applications; begin
  for j in select * from public.job_applications a where a.status = 'submitted' and not exists (select 1 from private.blacklist_tries t where t.record_id = a.id) loop
    perform private.blacklist_save('job', to_jsonb(j) - 'experience' - 'education', null, j.id);
  end loop;
end $$;

-- the older check of customers: a closed account no longer stops a customer whom the Director approved here
create or replace function public.customer_block_reason(p_first text, p_last text, p_fb_name text, p_fb_extra text, p_fb_link text, p_except uuid default null)
returns text language sql stable security definer set search_path = '' as $$
  select 'This person cannot open an account: ' || case
      when m.matched_on like '%Facebook link%' then 'the same Facebook link is on account ' || coalesce(m.account_no, '') || ' (' || upper(m.status) || ')'
      else 'account ' || coalesce(m.account_no, '') || ' with the same ' || m.matched_on || ' was CLOSED' end || '.'
  from public.customer_matches(p_first, p_last, p_fb_name, p_fb_extra, p_fb_link, p_except) m
  where m.blocked and not (m.status = 'closed' and p_except is not null and exists (select 1 from private.blacklist_tries t join private.blacklist_links l on l.try_id = t.id where t.made_id = p_except and l.src_id = m.id))
  limit 1;
$$;
revoke execute on function public.customer_block_reason(text, text, text, text, text, uuid) from public, anon, authenticated;

-- ---------- 5. the Director ----------
-- the tries, for the Requests list; p_person: only the tries of this blacklisted person (on the profile)
create or replace function public.blacklist_list(p_person uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('kind', 'blacklist', 'label', 'Blacklist check', 'paper', false, 'answer', true, 'again', t.status = 'refused', 'id', t.id, 'at', t.last_at, 'no', t.no, 'person', t.name, 'sure', t.sure,
      'what', 'New ' || case t.kind when 'job' then 'job application' else t.kind end,
      'details', (select coalesce(jsonb_agg(jsonb_build_array(b.state, concat_ws(' · ', b.no, b.name, 'same ' || l.matched_on)) order by l.sure desc, b.no), '[]') from private.blacklist_links l join (
            select 'customer' src, c.id, c.account_no no, upper(concat_ws(' ', c.first_name, c.last_name)) name, case c.status when 'closed' then 'CLOSED ACCOUNT' else upper(c.status) end state from public.customers c
            union all select 'employee', e.id, e.employee_no, upper(concat_ws(' ', e.first_name, e.last_name)), case when e.status = 'terminated' then 'TERMINATED' when e.frozen_at is not null then 'FROZEN' else 'BLACKLISTED CARD' end from public.employees e
          ) b on b.src = l.src and b.id = l.src_id where l.try_id = t.id)
        || jsonb_build_array(jsonb_build_array('Phone', t.data ->> 'phone'), jsonb_build_array('Tried by', case when t.kind = 'job' then 'THE APPLICANT' else t.made_by_name end), jsonb_build_array('Tries', case when t.tries > 1 then t.tries::text end), jsonb_build_array('Note', t.note)),
      'status', case t.status when 'waiting' then 'waiting' when 'refused' then 'rejected' else 'approved' end, 'decided_at', t.decided_at, 'decided_by', t.decided_by_name,
      'link', case when t.made_id is not null then case t.kind when 'customer' then 'customer/' else 'employee/' end || t.made_id when t.record_id is not null then 'jobapp/' || t.record_id end)), '[]')
    from (select * from private.blacklist_tries x where p_person is null or exists (select 1 from private.blacklist_links l where l.try_id = x.id and l.src_id = p_person) order by (x.status = 'waiting') desc, x.last_at desc limit 300) t);
end $$;

-- Approve needs the password or the fingerprint. A refused person can still be approved later.
create or replace function public.blacklist_decide(p_id uuid, p_ok boolean, p_note text default null, p_pin text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare t private.blacklist_tries; v jsonb;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.' using errcode = '42501'; end if;
  if p_ok is null then raise exception 'Approve or reject.'; end if;
  select * into t from private.blacklist_tries where id = p_id for update;
  if t.id is null or not (t.status = 'waiting' or (p_ok and t.status = 'refused')) then return jsonb_build_object('ok', false, 'gone', true, 'why', 'This request is no longer waiting.'); end if;
  if p_ok then
    v := private.vault_check(auth.uid(), p_pin);
    if not coalesce((v ->> 'ok')::boolean, false) then return jsonb_build_object('ok', false, 'why', v ->> 'why'); end if;
  end if;
  update private.blacklist_tries set status = case when p_ok then 'allowed' else 'refused' end, decided_by = auth.uid(), decided_at = now(),
    decided_by_name = (select full_name from public.profiles where id = auth.uid()), note = nullif(left(btrim(coalesce(p_note, '')), 300), '') where id = p_id;
  update public.notifications n set is_read = true where n.title = 'Blacklist check ' || t.no || ': ' || t.name;
  if t.made_by is not null and t.kind <> 'job' and t.made_by <> auth.uid() then
    perform public.notify_user(t.made_by, 'Blacklist check ' || t.no || case when p_ok then ' APPROVED' else ' NOT APPROVED' end,
      t.name || case when p_ok then ' · open this and submit the form again.' else coalesce(' · ' || nullif(btrim(p_note), ''), '') end, case when p_ok then 'new' || t.kind || '/' || t.id else 'dashboard' end);
  end if;
  return jsonb_build_object('ok', true, 'open', case when p_ok and t.kind <> 'job' and t.made_by = auth.uid() then 'new' || t.kind || '/' || t.id when p_ok and t.kind = 'job' then 'jobapp/' || t.record_id end);
end $$;

-- the typed form again, after the approval, only for the person who typed it
create or replace function public.blacklist_form(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select t.form from private.blacklist_tries t where t.id = p_id and t.status = 'allowed' and t.made_by = auth.uid() and public.is_active()
$$;
create or replace function public.blacklist_waiting() returns integer
language sql stable security definer set search_path = '' as $$
  select case when coalesce(public.is_admin(), false) then (select count(*)::int from private.blacklist_tries where status = 'waiting') else 0 end
$$;

revoke execute on function private.blacklist_people(), private.blacklist_match(jsonb), private.blacklist_key(jsonb), private.blacklist_name(jsonb), private.blacklist_pass(text, jsonb, uuid),
  private.blacklist_save(text, jsonb, jsonb, uuid), private.blacklist_guard(), private.blacklist_job() from public, anon, authenticated;
revoke execute on function public.blacklist_check(text, jsonb, jsonb), public.blacklist_list(uuid), public.blacklist_decide(uuid, boolean, text, text), public.blacklist_form(uuid), public.blacklist_waiting() from public, anon;
grant execute on function public.blacklist_check(text, jsonb, jsonb), public.blacklist_list(uuid), public.blacklist_decide(uuid, boolean, text, text), public.blacklist_form(uuid), public.blacklist_waiting() to authenticated;
notify pgrst, 'reload schema';
select '318 OK - blacklist check, ' || (select count(*) from private.blacklist_people()) || ' people on the blacklist' as result;
