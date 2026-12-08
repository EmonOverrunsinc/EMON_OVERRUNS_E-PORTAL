-- 3.99.583: OFFICE HOURS
-- The Manila Office and the Dhaka Office each have their working hours, set by the Director on the office page. The hours
-- are kept in the office's own time (Manila: Philippine time, Dhaka: Bangladesh time); the portal shows them in the time
-- of the phone or computer that opens it (in Manila: Manila time, in Dhaka: Dhaka time). Employee Location uses them to
-- check the office staff only in working hours. Safe to run again.

create table if not exists public.office_hours (
  office text primary key check (office in ('MANILA', 'DHAKA')),
  opens text not null check (opens ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  closes text not null check (closes ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  set_by_name text,
  updated_at timestamptz not null default now()
);
alter table public.office_hours enable row level security;
drop policy if exists "office hours: read" on public.office_hours;
create policy "office hours: read" on public.office_hours for select to authenticated using (true);
revoke insert, update, delete on public.office_hours from anon, authenticated;

insert into public.office_hours (office, opens, closes) values ('MANILA', '08:00', '18:00'), ('DHAKA', '09:00', '18:00')
on conflict (office) do nothing;

create or replace function public.office_hours_set(p_office text, p_opens text, p_closes text) returns public.office_hours
language plpgsql security definer set search_path = '' as $$
declare r public.office_hours; me text;
begin
  if not public.is_admin() then raise exception 'Only the Director sets the office hours.'; end if;
  if upper(coalesce(p_office, '')) not in ('MANILA', 'DHAKA') then raise exception 'Unknown office.'; end if;
  if coalesce(p_opens, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(p_closes, '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Choose the opening and closing time.';
  end if;
  if p_opens = p_closes then raise exception 'Opening and closing cannot be the same time.'; end if;
  select full_name into me from public.profiles where id = auth.uid();
  insert into public.office_hours (office, opens, closes, set_by_name, updated_at) values (upper(p_office), p_opens, p_closes, me, now())
  on conflict (office) do update set opens = excluded.opens, closes = excluded.closes, set_by_name = excluded.set_by_name, updated_at = now()
  returning * into r;
  return r;
end $$;
revoke execute on function public.office_hours_set(text, text, text) from public, anon;
grant execute on function public.office_hours_set(text, text, text) to authenticated;

notify pgrst, 'reload schema';

select '222 OK - office hours (Manila and Dhaka)' as result;
