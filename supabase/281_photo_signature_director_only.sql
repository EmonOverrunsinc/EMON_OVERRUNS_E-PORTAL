-- 3.99.733: ONLY THE DIRECTOR CHANGES A PHOTO OR A SIGNATURE
--  * An employee's photo and signature are changed in one place: the employee profile. The server refuses anyone else,
--    also from an old copy of the portal.
--  * The photo of the employee profile goes to the person's login too (Messages and the top bar).
--  * The first sign in with the ID card still copies the signature the Director added (SQL 207).
-- No record is changed. Works before and after SQL 290. Safe to run again.

-- 1. the rule on the records themselves, whichever function or screen makes the change
create or replace function public.photo_signature_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.is_admin() then return new; end if; -- the Director, or the server itself
  if tg_table_name = 'profiles' then
    if new.avatar_path is not distinct from old.avatar_path and (new.signature_path is not distinct from old.signature_path
       or exists (select 1 from public.employees e where e.signature_path = new.signature_path and (e.profile_id is null or e.profile_id = new.id))) then
      return new; -- the signature the Director already put on the employee record
    end if;
  end if;
  raise exception 'Only EMON HASAN changes a photo or a signature.';
end $$;
revoke execute on function public.photo_signature_guard() from public, anon, authenticated;

drop trigger if exists profiles_photo_signature on public.profiles;
create trigger profiles_photo_signature before update on public.profiles for each row
  when (new.avatar_path is distinct from old.avatar_path or new.signature_path is distinct from old.signature_path)
  execute function public.photo_signature_guard();
drop trigger if exists employees_photo_signature on public.employees;
create trigger employees_photo_signature before update on public.employees for each row
  when (new.photo_path is distinct from old.photo_path or new.signature_path is distinct from old.signature_path)
  execute function public.photo_signature_guard();

-- 2. the files: only the Director uploads a login photo or a signature
drop policy if exists "storage avatars: own upload" on storage.objects;
drop policy if exists "storage avatars: director upload" on storage.objects;
create policy "storage avatars: director upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (select public.is_admin()));
drop policy if exists "storage records: own signature" on storage.objects;
create policy "storage records: own signature" on storage.objects for insert to authenticated
  with check (bucket_id = 'records' and (storage.foldername(name))[1] = 'signature' and (select public.is_admin()));

-- 3. the photo of the employee profile, also in the person's login
create or replace function public.set_employee_avatar(p_employee uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  if not public.is_admin() then raise exception 'Only EMON HASAN changes a photo or a signature.'; end if;
  select profile_id into pid from public.employees where id = p_employee;
  if pid is null then raise exception 'This employee has no login.'; end if;
  if coalesce(p_path, '') !~ ('^' || pid::text || '/[A-Za-z0-9_.-]{1,120}$') then raise exception 'Invalid photo'; end if;
  update public.profiles set avatar_path = p_path where id = pid;
end $$;
revoke execute on function public.set_employee_avatar(uuid, text) from public, anon;
grant execute on function public.set_employee_avatar(uuid, text) to authenticated;

notify pgrst, 'reload schema';
select 'UPDATE 281 READY' as result;
