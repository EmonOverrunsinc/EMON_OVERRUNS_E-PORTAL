-- =====================================================================
-- 315: ONE REQUESTS LIST, AND THE PRINTED PAPER MUST MATCH BEFORE APPROVE. Safe to run again.
-- 1. A request with a printed form gets a short secret TRX ID. Only the person who made the request can print it; the list
--    never shows it.
-- 2. EMON HASAN types the TRX ID of the paper and one more detail (e.g. the applicant's name). The server compares them.
--    5 wrong tries stop the check for 15 minutes. Every try is kept.
-- 3. Approve works only after a match (10 minutes) and with the login password or fingerprint. Reject needs no match.
-- 4. ID card renewal / reissue uses it now. Other requests join with one row in private.request_kinds (see part 2).
-- Run it before the version 3.99.745 is merged. The last line says "315 OK".
-- =====================================================================
do $$ begin
  if to_regprocedure('public.reissue_decide(uuid,text,text)') is null or to_regprocedure('private.vault_check(uuid,text)') is null or to_regprocedure('public.notification_requests()') is null then
    raise exception 'SQL 156, 212 or 226 is not on this server. Send this message to Claude.'; end if;
  if to_regtype('private.request_row') is null then
    create type private.request_row as (
      request_id uuid, revision timestamptz,  -- the record, and the time of this request (a new request on the same record = a new time)
      request_no text, person text, what text,
      status text,                            -- waiting, approved, rejected or done
      decided_at timestamptz, decided_by text, link text,
      owners uuid[],                          -- the logins that may print the paper with its TRX ID
      matches jsonb,                          -- {"name": ["ANA CRUZ", "ANA MEA CRUZ"]}: the right answers, never sent to a screen
      details jsonb);                         -- [["Phone", "0917..."], ...]: shown only after a match
  end if;
end $$;

-- ---------- 1. the TRX ID of a paper ----------
create table if not exists private.trx_codes (
  code text primary key, kind text not null, record_id uuid not null, revision timestamptz not null,
  created_at timestamptz not null default now(), unique (kind, record_id, revision));
alter table private.trx_codes enable row level security;
revoke all on private.trx_codes from public, anon, authenticated;

-- 10 letters and numbers, without 0, O, 1 and I (they look the same on paper)
create or replace function private.trx_code(p_kind text, p_id uuid, p_revision timestamptz) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare c text; b bytea;
begin
  loop
    select t.code into c from private.trx_codes t where t.kind = p_kind and t.record_id = p_id and t.revision = p_revision;
    exit when c is not null;
    b := extensions.gen_random_bytes(10);
    select string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', 1 + (get_byte(b, i) & 31), 1), '' order by i) into c from generate_series(0, 9) i;
    insert into private.trx_codes (code, kind, record_id, revision) values (c, p_kind, p_id, p_revision) on conflict do nothing;
  end loop;
  return substr(c, 1, 5) || '-' || substr(c, 6);
end $$;

-- ---------- 2. the kinds of requests that need the paper ----------
-- rows_fn: a function without arguments that returns setof private.request_row
-- decide_fn: a function (uuid, 'approve' or 'reject', note text). The table itself is guarded with private.request_gate (part 4).
-- ask: what is typed beside the TRX ID: [{"key": "name", "label": "Applicant's full name"}]
create table if not exists private.request_kinds (
  kind text primary key, label text not null, rows_fn text not null, decide_fn text not null, ask jsonb not null default '[]');
alter table private.request_kinds enable row level security;
revoke all on private.request_kinds from public, anon, authenticated;

create table if not exists private.request_checks (
  id bigint generated always as identity primary key,
  kind text not null, record_id uuid not null, revision timestamptz, by_id uuid not null, at timestamptz not null default now(),
  ok boolean not null, authorized_at timestamptz, used_at timestamptz);
create index if not exists request_checks_by on private.request_checks (by_id, at desc);
alter table private.request_checks enable row level security;
revoke all on private.request_checks from public, anon, authenticated;

create or replace function private.request_rows(p_kind text) returns setof private.request_row
language plpgsql stable security definer set search_path = '' as $$
declare f text;
begin
  select k.rows_fn into f from private.request_kinds k where k.kind = p_kind;
  if f is null then raise exception 'Unknown request.'; end if;
  return query execute 'select * from ' || f || '()';
end $$;

-- capital letters, without spaces, dots and lines: "Ana  Cruz" = "ANA CRUZ", "7km4q-x9trb" = "7KM4QX9TRB"
create or replace function private.request_plain(p text) returns text language sql immutable set search_path = '' as $$
  select regexp_replace(upper(coalesce(p, '')), '[[:space:].,''/_-]+', '', 'g') $$;

-- ---------- 3. what the screens call ----------
-- the paper: its TRX ID, only for the person who made the request
create or replace function public.request_paper(p_kind text, p_id uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare r private.request_row;
begin
  if not coalesce(public.is_active(), false) then raise exception 'Sign in first.'; end if;
  select * into r from private.request_rows(p_kind) x where x.request_id = p_id;
  if r.request_id is null or not coalesce(auth.uid() = any (r.owners), false) then return null; end if;
  return private.trx_code(p_kind, p_id, r.revision);
end $$;

-- every request in one list, the waiting ones first. No TRX ID and no private detail is in it.
create or replace function public.request_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare k record; o jsonb := '[]'; x jsonb;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.'; end if;
  for k in select * from private.request_kinds order by kind loop
    select coalesce(jsonb_agg(jsonb_build_object('kind', k.kind, 'label', k.label, 'paper', true, 'ask', k.ask, 'id', r.request_id, 'at', r.revision, 'no', r.request_no,
        'person', r.person, 'what', r.what, 'status', r.status, 'decided_at', r.decided_at, 'decided_by', r.decided_by, 'link', r.link,
        'printed', exists (select 1 from private.trx_codes t where t.kind = k.kind and t.record_id = r.request_id and t.revision = r.revision))), '[]')
      into x from (select * from private.request_rows(k.kind) q order by (q.status = 'waiting') desc, q.revision desc limit 300) r;
    o := o || x;
  end loop;
  -- the requests without a paper: approved as before (from the list or on their own page)
  select o || coalesce(jsonb_agg(jsonb_build_object('kind', n.kind, 'paper', false, 'id', n.request_id, 'at', n.revision, 'person', n.title, 'what', n.body, 'status', 'waiting', 'link', n.link)), '[]')
    into o from public.notification_requests() n where n.kind <> 'transfer' and not exists (select 1 from private.request_kinds q where q.kind = n.kind);
  select o || coalesce(jsonb_agg(jsonb_build_object('kind', p.k, 'paper', false, 'id', p.id, 'at', p.at, 'no', p.no, 'person', p.who, 'what', p.what, 'status', 'waiting', 'link', p.link)), '[]') into o
    from (select 'print' k, r.id, r.created_at at, null::text no, r.requested_by_name who, 'Print ' || r.label what, 'printreqs' link from public.print_requests r where r.status = 'pending'
      union all select 'correction', c.id, c.created_at, c.request_no, c.requested_by_name, 'Correction of ' || coalesce(c.target_label, 'a record'), 'changes' from public.change_requests c where c.status = 'pending'
      union all select 'job', j.id, j.created_at, j.application_no, j.full_name, 'Job application' || coalesce(' · ' || j.position_title, ''), 'jobapp/' || j.id from public.job_applications j where j.status = 'submitted') p;
  return o;
end $$;

-- the match. It tells only "does not match", never which part is wrong.
create or replace function public.request_verify(p_kind text, p_id uuid, p_trx text, p_data jsonb default '{}') returns jsonb
language plpgsql volatile security definer set search_path = '' set timezone to 'Asia/Manila' as $$
declare k private.request_kinds; r private.request_row; good boolean; bad int; again timestamptz; a jsonb;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('request_verify ' || auth.uid(), 0)); -- two tries at once are counted one by one
  select count(*), min(at) + interval '15 minutes' into bad, again from (select c.at from private.request_checks c
    where c.by_id = auth.uid() and not c.ok and c.at > now() - interval '15 minutes' order by c.at desc limit 5) t;
  if bad >= 5 then return jsonb_build_object('ok', false, 'locked', true, 'why', '5 wrong tries. Try again after ' || to_char(again, 'HH12:MI AM') || '.'); end if;
  select * into k from private.request_kinds where kind = p_kind;
  select * into r from private.request_rows(p_kind) x where x.request_id = p_id;
  if r.request_id is null or r.status is distinct from 'waiting' then return jsonb_build_object('ok', false, 'gone', true, 'why', 'This request is no longer waiting.'); end if;
  if not exists (select 1 from private.trx_codes t where t.kind = p_kind and t.record_id = p_id and t.revision = r.revision) then
    return jsonb_build_object('ok', false, 'why', 'The paper is not printed yet. The applicant prints it from the request.'); end if;
  good := exists (select 1 from private.trx_codes t where t.kind = p_kind and t.record_id = p_id and t.revision = r.revision and t.code = private.request_plain(p_trx));
  for a in select value from jsonb_array_elements(k.ask) loop
    good := good and private.request_plain(p_data ->> (a ->> 'key')) <> '' and exists (select 1 from jsonb_array_elements_text(
      case when jsonb_typeof(r.matches -> (a ->> 'key')) = 'array' then r.matches -> (a ->> 'key') else '[]' end) m where private.request_plain(m) = private.request_plain(p_data ->> (a ->> 'key')));
  end loop;
  insert into private.request_checks (kind, record_id, revision, by_id, ok) values (p_kind, p_id, r.revision, auth.uid(), good);
  if not good then return jsonb_build_object('ok', false, 'left', 4 - bad, 'why', 'The paper does not match this request.' || case when bad = 4 then ' 5 wrong tries: wait 15 minutes.' else ' Tries left: ' || (4 - bad) || '.' end); end if;
  return jsonb_build_object('ok', true, 'details', r.details);
end $$;

-- Approve (after a match, with the password; an empty password = the fingerprint of the last 2 minutes) or Reject
create or replace function public.request_decide(p_kind text, p_id uuid, p_action text, p_note text default null, p_pin text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare k private.request_kinds; r private.request_row; c bigint; v jsonb;
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Only the Director.'; end if;
  if p_action is null or p_action not in ('approve', 'reject') then raise exception 'Approve or reject.'; end if;
  select * into k from private.request_kinds where kind = p_kind;
  if k.kind is null then raise exception 'Unknown request.'; end if;
  select * into r from private.request_rows(p_kind) x where x.request_id = p_id;
  if r.request_id is null or r.status is distinct from 'waiting' then return jsonb_build_object('ok', false, 'gone', true, 'why', 'This request is no longer waiting.'); end if;
  if p_action = 'approve' then
    select x.id into c from private.request_checks x where x.kind = p_kind and x.record_id = p_id and x.revision = r.revision and x.by_id = auth.uid() and x.ok
      and x.used_at is null and x.at > now() - interval '10 minutes' order by x.id desc limit 1 for update;
    if c is null then return jsonb_build_object('ok', false, 'verify', true, 'why', 'Verify the printed paper first.'); end if;
    v := private.vault_check(auth.uid(), p_pin);
    if not coalesce((v ->> 'ok')::boolean, false) then return jsonb_build_object('ok', false, 'why', v ->> 'why'); end if;
    update private.request_checks set authorized_at = now() where id = c;
  end if;
  execute 'select ' || k.decide_fn || '($1, $2, $3)' using p_id, p_action, p_note;
  update private.request_checks set used_at = now() where id = c;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- 4. the lock on the record itself: no other button or address can approve it ----------
create or replace function private.request_gate(p_kind text, p_id uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if; -- the SQL Editor
  if not exists (select 1 from private.request_checks c where c.kind = p_kind and c.record_id = p_id and c.by_id = auth.uid() and c.ok and c.used_at is null and c.authorized_at = now()) then
    raise exception 'VERIFY FIRST: open Requests and match the printed paper.'; end if;
end $$;

-- ---------- 5. ID card renewal and reissue ----------
create or replace function private.req_card() returns setof private.request_row
language sql stable security definer set search_path = '' as $$
  select q.id, q.filed_at, q.ref_no, upper(concat_ws(' ', e.first_name, nullif(trim(e.middle_name), ''), e.last_name)),
    'ID card ' || coalesce(q.kind, 'reissue') || case when q.kind = 'renewal' then '' else ' · ' || q.reason end,
    case q.status when 'pending' then 'waiting' else q.status end, q.decided_at, q.decided_by_name, 'employee/' || q.employee_id,
    array_remove(array[q.filed_by, e.profile_id], null),
    jsonb_build_object('name', jsonb_build_array(concat_ws(' ', e.first_name, e.last_name), concat_ws(' ', e.first_name, nullif(trim(e.middle_name), ''), e.last_name))),
    jsonb_build_array(jsonb_build_array('Employee No', e.employee_no), jsonb_build_array('Position', upper(e.position)), jsonb_build_array('Phone', e.phone), jsonb_build_array('Card Now', c.card_no),
      jsonb_build_array('Reason', q.reason), jsonb_build_array('Note', nullif(q.details, '')), jsonb_build_array('Filed By', q.filed_by_name),
      jsonb_build_array('Details Changed', (select count(*) from jsonb_object_keys(case when jsonb_typeof(q.changes) = 'object' then q.changes else '{}' end))))
  from public.card_reissue_requests q join public.employees e on e.id = q.employee_id left join public.employee_cards c on c.id = q.card_id;
$$;
insert into private.request_kinds (kind, label, rows_fn, decide_fn, ask)
values ('card', 'ID Card', 'private.req_card', 'public.reissue_decide', '[{"key": "name", "label": "Applicant''s full name"}]')
on conflict (kind) do update set label = excluded.label, rows_fn = excluded.rows_fn, decide_fn = excluded.decide_fn, ask = excluded.ask;

create or replace function private.card_gate() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.request_gate('card', new.id); return new; end $$;
drop trigger if exists card_gate on public.card_reissue_requests;
create trigger card_gate before update of status on public.card_reissue_requests for each row
  when (old.status = 'pending' and new.status in ('approved', 'done')) execute function private.card_gate();

-- the Director's notification opens the Requests list
do $$ declare f text; begin
  f := pg_get_functiondef('public.card_apply(text,text,text,text,text,jsonb)'::regprocedure);
  if position('''employee/'' || e)' in f) > 0 then execute replace(f, '''employee/'' || e)', '''requests'')'); end if;
end $$;

revoke execute on function private.trx_code(text, uuid, timestamptz), private.request_rows(text), private.request_plain(text), private.request_gate(text, uuid), private.req_card(), private.card_gate() from public, anon, authenticated;
revoke execute on function public.request_paper(text, uuid), public.request_list(), public.request_verify(text, uuid, text, jsonb), public.request_decide(text, uuid, text, text, text) from public, anon;
grant execute on function public.request_paper(text, uuid), public.request_list(), public.request_verify(text, uuid, text, jsonb), public.request_decide(text, uuid, text, text, text) to authenticated;

notify pgrst, 'reload schema';
select '315 OK - requests list ready (' || (select count(*) from private.req_card() where status = 'waiting') || ' card applications waiting)' as result;
