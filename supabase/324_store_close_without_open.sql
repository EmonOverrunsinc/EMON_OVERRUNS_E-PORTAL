-- 324: the shop door (252) after the opening hour is past (3.99.757)
-- EMON HASAN: a shop opens in the morning. If the employee forgot OPEN NOW, pressing it at night means nothing, so after
-- 5 PM (Manila) only CLOSED NOW is offered. CLOSED NOW no longer needs OPEN NOW first: the day's opening stays empty and
-- the shop's regular opening time counts, as it does when nobody presses anything.
-- To change the hour: change private.door_open_until() below AND OPEN_UNTIL in public/modules17.js.
-- Safe to run more than once. Needs 252 (and keeps what 270 added).

create or replace function private.door_open_until() returns text
language sql stable set search_path = '' as $$ select '17:00'::text $$;
revoke execute on function private.door_open_until() from public;

do $$
declare d text; n text;
begin
  if to_regprocedure('public.outlet_door_press(uuid,text,double precision,double precision,double precision)') is null then
    raise exception 'Run 252_store_door_location.sql first.';
  end if;
  d := replace(pg_get_functiondef('public.outlet_door_press(uuid,text,double precision,double precision,double precision)'::regprocedure), chr(13), '');
  if d ~ 'door_open_until' then return; end if;
  -- OPEN NOW: refused after the hour
  n := replace(d,
    'if p_kind = ''open'' then' || chr(10) || '    if h.outlet_id is not null',
    'if p_kind = ''open'' then' || chr(10)
    || '    if hm >= private.door_open_until() then raise exception ''After % only CLOSED NOW can be pressed. The regular opening time counts for today.'', to_char(private.door_open_until()::time, ''FMHH12:MI AM''); end if;' || chr(10)
    || '    if h.outlet_id is not null');
  -- CLOSED NOW: no OPEN NOW needed; without it the day gets only the closing time
  n := replace(n,
    'if h.outlet_id is null or coalesce(h.note, '''') not like ''%OPENED NOW%'' then raise exception ''Press OPEN NOW first.''; end if;' || chr(10)
    || '    if h.note like ''%CLOSED NOW%'' then raise exception ''The closing time of today is already saved.''; end if;' || chr(10)
    || '    update public.outlet_day_hours set closes = hm, note = ''OPENED NOW · CLOSED NOW'', set_by_name = who, updated_at = now()' || chr(10)
    || '     where outlet_id = p_outlet and day = d returning * into h;',
    'if coalesce(h.note, '''') like ''%CLOSED NOW%'' then raise exception ''The closing time of today is already saved.''; end if;' || chr(10)
    || '    if coalesce(h.note, '''') like ''%OPENED NOW%'' then' || chr(10)
    || '      update public.outlet_day_hours set closes = hm, note = ''OPENED NOW · CLOSED NOW'', set_by_name = who, updated_at = now()' || chr(10)
    || '       where outlet_id = p_outlet and day = d returning * into h;' || chr(10)
    || '    else' || chr(10)
    || '      insert into public.outlet_day_hours (outlet_id, day, opens, closes, note, set_by_name, updated_at)' || chr(10)
    || '      values (p_outlet, d, null, hm, ''CLOSED NOW'', who, now())' || chr(10)
    || '      on conflict (outlet_id, day) do update set closes = excluded.closes, note = excluded.note, set_by_name = excluded.set_by_name, updated_at = now()' || chr(10)
    || '      returning * into h;' || chr(10)
    || '    end if;');
  if n !~ 'door_open_until' or n ~ 'Press OPEN NOW first' then
    raise exception 'The shop door function could not be updated. Send this message to support.';
  end if;
  execute n;
end $$;
