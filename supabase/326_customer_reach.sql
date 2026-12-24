-- 3.99.781: REACH CUSTOMERS, for the people with the Customers menu
--  * reach_list(): who to contact today: a customer with a problem, one who bought 3 to 14 days ago (ask if all is fine), one who
--    stopped buying (45 days to 1 year), and one with an account who never bought. A customer stands in one group only.
--  * reach_save(): what the customer answered. The customer then leaves the list for some time:
--    no answer 3 days, not interested 180 days, every other answer 30 days; a problem stays until it is solved
-- Nothing is sent to a customer from here: the employee sends the message on Facebook. No record is changed. Safe to run again.
begin;

create table if not exists private.customer_reach (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers(id) on delete cascade,
  kind text not null check (kind in ('problem', 'bought', 'stopped', 'never')),
  answer text not null check (answer in ('no_answer', 'happy', 'will_buy', 'not_interested', 'problem', 'solved')),
  note text check (length(note) <= 300),
  by_id uuid default auth.uid(),
  at timestamptz not null default now());
create index if not exists customer_reach_customer_idx on private.customer_reach (customer_id, id desc);
revoke all on table private.customer_reach from public, anon, authenticated;

create or replace function private.reach_groups()
returns table (id uuid, kind text, last date, answer text, note text, at timestamptz, by_name text)
language sql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
  select x.id, x.kind, x.last, x.answer, x.note, x.at, x.by_name from (
    select c.id, i.last, r.answer, r.note, r.at, r.by_name,
      case when r.answer = 'problem' then 'problem'
        -- asked already after this invoice, whatever the answer: not again (no answer: once more after 3 days)
        when i.last between current_date - 14 and current_date - 3 and (r.at is null or r.at::date < i.last or (r.answer = 'no_answer' and r.at::date <= current_date - 3)) then 'bought'
        when r.at::date > current_date - case r.answer when 'no_answer' then 3 when 'not_interested' then 180 else 30 end then null
        when i.last between current_date - 365 and current_date - 45 then 'stopped'
        when i.last is null and c.created_at::date between current_date - 365 and current_date - 7 then 'never' end kind
    from public.customers c
    left join lateral (select max(v.invoice_date) last from public.customer_invoices v where v.customer_id = c.id) i on true
    left join lateral (select k.answer, k.note, k.at, (select p.full_name from public.profiles p where p.id = k.by_id) by_name
      from private.customer_reach k where k.customer_id = c.id order by k.id desc limit 1) r on true
    where c.status = 'active' and not exists (select 1 from public.outlets o where o.customer_id = c.id)) x -- not a store's own account
  where x.kind is not null
$$;
revoke execute on function private.reach_groups() from public, anon, authenticated;

create or replace function public.reach_list() returns jsonb
language plpgsql stable security definer set search_path = '' set "TimeZone" = 'Asia/Manila' as $$
declare m0 date := date_trunc('month', current_date)::date;
begin
  if not coalesce(public.can_write('customers'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object('day', current_date,
    'list', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'kind', g.kind, 'last', g.last, 'days', current_date - g.last,
        'answer', g.answer, 'note', g.note, 'at', g.at, 'by', upper(g.by_name),
        'first', c.first_name, 'name', upper(concat_ws(' ', c.first_name, nullif(c.middle_name, ''), c.last_name)), 'account', c.account_no,
        'phone', c.phone, 'fb', c.facebook_link, 'fb_name', c.facebook_name,
        'late', exists (select 1 from public.invoice_balances b where b.customer_id = g.id and b.balance > 0.004 and b.due_date < current_date))
        order by array_position(array['problem', 'bought', 'stopped', 'never'], g.kind), g.last desc nulls last, c.created_at desc), '[]')
      from private.reach_groups() g join public.customers c on c.id = g.id),
    -- this month: how many were contacted, and how many of them have an invoice after it
    'reached', (select count(distinct k.customer_id) from private.customer_reach k where k.at >= m0),
    'bought', (select count(distinct k.customer_id) from private.customer_reach k where k.at >= m0 and k.kind in ('stopped', 'never')
        and exists (select 1 from public.customer_invoices v where v.customer_id = k.customer_id and v.invoice_date >= k.at::date)),
    -- the customers asked in the last 90 days, by their last answer
    'happy', (select count(*) filter (where a.answer in ('happy', 'solved')) from (select distinct on (k.customer_id) k.answer from private.customer_reach k
        where k.at > now() - interval '90 days' and k.answer in ('happy', 'solved', 'problem') order by k.customer_id, k.id desc) a),
    'asked', (select count(distinct k.customer_id) from private.customer_reach k where k.at > now() - interval '90 days' and k.answer in ('happy', 'solved', 'problem')));
end $$;

create or replace function public.reach_save(p_customer uuid, p_answer text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare k text; t text := nullif(btrim(p_note), '');
begin
  if not coalesce(public.can_write('customers'), false) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform 1 from public.customers c where c.id = p_customer for key share;
  perform pg_advisory_xact_lock(hashtextextended('reach:' || p_customer, 0)); -- two people at the same time: one answer
  select g.kind into k from private.reach_groups() g where g.id = p_customer;
  if k is null then raise exception 'This customer is already contacted. Open the list again.' using errcode = '22023'; end if;
  if not coalesce(p_answer = any (case k when 'problem' then array['no_answer', 'solved', 'problem'] when 'bought' then array['no_answer', 'happy', 'problem']
      else array['no_answer', 'will_buy', 'not_interested', 'problem'] end), false) then raise exception 'Please choose the answer.' using errcode = '22023'; end if;
  if p_answer = 'problem' and t is null then raise exception 'Please write what the problem is.' using errcode = '22023'; end if;
  if length(t) > 300 then raise exception 'The note is too long.' using errcode = '22023'; end if;
  -- a problem with no answer is still a problem: it keeps its note
  if k = 'problem' and p_answer = 'no_answer' then
    select 'problem', coalesce(t, r.note) into p_answer, t from private.customer_reach r where r.customer_id = p_customer order by r.id desc limit 1;
  end if;
  insert into private.customer_reach (customer_id, kind, answer, note) values (p_customer, k, p_answer, t);
end $$;

revoke execute on function public.reach_list(), public.reach_save(uuid, text, text) from public, anon;
grant execute on function public.reach_list(), public.reach_save(uuid, text, text) to authenticated;
commit;
notify pgrst, 'reload schema';
select '326 OK - ' || (select count(*) from private.reach_groups()) || ' customers to contact' as result;
