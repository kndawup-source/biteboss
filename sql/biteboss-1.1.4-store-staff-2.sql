-- BiteBoss 1.1.4 매장 스태프 2/4: 만들기와 지우기. 1부터 차례로 실행합니다. 여러 번 실행해도 됩니다.
begin;
create or replace function public.biteboss_store_staff_list_v114(p_store_id uuid) returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $fn$
begin
  if auth.uid() is null or public.biteboss_is_store_owner(p_store_id, auth.uid()) is not true then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'limit', 5, 'items', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'username', s.username,
    'waiting', s.pin_change_required, 'last_seen_at', s.last_seen_at) order by s.created_at, s.id), '[]'::jsonb) from public.biteboss_store_staff s where s.store_id = p_store_id));
end $fn$;

create or replace function public.biteboss_store_staff_add_v114(p_store_id uuid, p_name text, p_username text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $fn$
declare v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); v_user text := lower(btrim(coalesce(p_username, ''))); v_pin text;
begin
  if auth.uid() is null or public.biteboss_is_store_owner(p_store_id, auth.uid()) is not true then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  if char_length(v_name) not between 1 and 20 then return jsonb_build_object('ok', false, 'error', 'INVALID_NAME'); end if;
  if v_user !~ '^[a-z0-9][a-z0-9._-]{2,31}$' then return jsonb_build_object('ok', false, 'error', 'INVALID_USERNAME'); end if;
  perform 1 from public.biteboss_stores where id = p_store_id and status = 'active' and partnership_status = 'partnered' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'STORE_NOT_PARTNERED'); end if;
  if (select count(*) from public.biteboss_store_staff where store_id = p_store_id) >= 5 then return jsonb_build_object('ok', false, 'error', 'STAFF_LIMIT'); end if;
  if exists (select 1 from public.biteboss_store_accounts where lower(username) = v_user) then return jsonb_build_object('ok', false, 'error', 'USERNAME_TAKEN'); end if;
  v_pin := public.biteboss_store_staff_new_pin_v114();
  begin
    insert into public.biteboss_store_staff(store_id, name, username, pin_hash) values (p_store_id, v_name, v_user, crypt(v_pin, gen_salt('bf', 10)));
  exception when unique_violation then return jsonb_build_object('ok', false, 'error', 'USERNAME_TAKEN');
  end;
  return jsonb_build_object('ok', true, 'name', v_name, 'username', v_user, 'pin', v_pin);
end $fn$;

create or replace function public.biteboss_store_staff_reset_v114(p_staff_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $fn$
declare v public.biteboss_store_staff; v_pin text;
begin
  select * into v from public.biteboss_store_staff where id = p_staff_id for update;
  if v.id is null or auth.uid() is null or public.biteboss_is_store_owner(v.store_id, auth.uid()) is not true then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  v_pin := public.biteboss_store_staff_new_pin_v114();
  update public.biteboss_store_staff set pin_hash = crypt(v_pin, gen_salt('bf', 10)), pin_change_required = true, failed_attempts = 0, locked_until = null where id = v.id;
  delete from public.biteboss_store_staff_sessions where staff_id = v.id;
  return jsonb_build_object('ok', true, 'name', v.name, 'username', v.username, 'pin', v_pin);
end $fn$;

create or replace function public.biteboss_store_staff_remove_v114(p_staff_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v public.biteboss_store_staff;
begin
  select * into v from public.biteboss_store_staff where id = p_staff_id for update;
  if v.id is null or auth.uid() is null or public.biteboss_is_store_owner(v.store_id, auth.uid()) is not true then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  delete from public.biteboss_store_staff where id = v.id;
  return jsonb_build_object('ok', true);
end $fn$;

do $sec$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^biteboss_store_.*_v114$' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not in ('biteboss_store_username_guard_v114', 'biteboss_store_staff_new_pin_v114', 'biteboss_store_staff_me_v114') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $sec$;
notify pgrst, 'reload schema';
commit;
select '2/4' as "순서", count(*) as "기능 (6)" from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^biteboss_store_.*_v114$';
