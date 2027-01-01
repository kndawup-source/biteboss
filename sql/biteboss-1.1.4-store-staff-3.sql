-- BiteBoss 1.1.4 매장 스태프 3/4: 로그인. 1부터 차례로 실행합니다. 여러 번 실행해도 됩니다.
begin;
-- 로그인 창은 하나다. 스태프 ID면 스태프로, 아니면 사장님 로그인으로 넘긴다.
create or replace function public.biteboss_store_enter_v114(p_username text, p_pin text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $fn$
declare u uuid := auth.uid(); v public.biteboss_store_staff; n integer;
begin
  if u is null then return jsonb_build_object('ok', false, 'error', 'AUTH_REQUIRED'); end if;
  select * into v from public.biteboss_store_staff where lower(username) = lower(btrim(coalesce(p_username, ''))) for update;
  if v.id is null then
    delete from public.biteboss_store_staff_sessions where auth_user_id = u;
    return public.biteboss_store_login(p_username, p_pin);
  end if;
  if public.biteboss_login_gate_v110() or v.locked_until > now() then return jsonb_build_object('ok', false, 'error', 'LOCKED'); end if;
  if p_pin is null or p_pin !~ '^[0-9]{6}$' or crypt(p_pin, v.pin_hash) is distinct from v.pin_hash then
    n := v.failed_attempts + 1;
    update public.biteboss_store_staff set failed_attempts = case when n >= 5 then 0 else n end, locked_until = case when n >= 5 then now() + interval '15 minutes' end where id = v.id;
    return jsonb_build_object('ok', false, 'error', case when n >= 5 then 'LOCKED' else 'INVALID_CREDENTIALS' end);
  end if;
  -- 사장님 권한이 붙어 있는 기기 기록을 스태프가 이어받지 않게 한다
  if exists (select 1 from public.biteboss_store_members where user_id = u) then return jsonb_build_object('ok', false, 'error', 'FRESH_SESSION'); end if;
  if not exists (select 1 from public.biteboss_stores where id = v.store_id and status = 'active' and partnership_status = 'partnered') then return jsonb_build_object('ok', false, 'error', 'STORE_NOT_PARTNERED'); end if;
  delete from public.biteboss_store_sessions where auth_user_id = u;
  delete from public.biteboss_store_staff_sessions where expires_at <= now();
  insert into public.biteboss_store_staff_sessions(auth_user_id, staff_id, expires_at) values (u, v.id, now() + interval '12 hours')
    on conflict (auth_user_id) do update set staff_id = excluded.staff_id, expires_at = excluded.expires_at;
  update public.biteboss_store_staff set failed_attempts = 0, locked_until = null, last_seen_at = now() where id = v.id;
  return jsonb_build_object('ok', true, 'role', 'staff');
end $fn$;

create or replace function public.biteboss_store_staff_me_v114() returns public.biteboss_store_staff
language sql stable security definer set search_path = pg_catalog, public as $fn$
  select f.* from public.biteboss_store_staff_sessions x join public.biteboss_store_staff f on f.id = x.staff_id
    join public.biteboss_stores s on s.id = f.store_id and s.status = 'active' and s.partnership_status = 'partnered'
   where x.auth_user_id = auth.uid() and x.expires_at > now();
$fn$;

create or replace function public.biteboss_store_staff_session_v114() returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v public.biteboss_store_staff := public.biteboss_store_staff_me_v114();
begin
  if v.id is null then return jsonb_build_object('authenticated', false); end if;
  update public.biteboss_store_staff set last_seen_at = now() where id = v.id;
  return jsonb_build_object('authenticated', true, 'role', 'staff', 'name', v.name, 'username', v.username, 'pin_required', v.pin_change_required,
    'store_id', v.store_id, 'store_name', (select name from public.biteboss_stores where id = v.store_id));
end $fn$;

create or replace function public.biteboss_store_staff_pin_v114(p_current_pin text, p_new_pin text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public, extensions as $fn$
declare v public.biteboss_store_staff := public.biteboss_store_staff_me_v114(); n integer;
begin
  if v.id is null then return jsonb_build_object('ok', false, 'error', 'LOGIN_REQUIRED'); end if;
  select * into v from public.biteboss_store_staff where id = v.id for update;
  if v.locked_until > now() then return jsonb_build_object('ok', false, 'error', 'LOCKED'); end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{6}$' then return jsonb_build_object('ok', false, 'error', 'INVALID_NEW_PIN'); end if;
  if p_new_pin ~ '^(.)\1{5}$' or p_new_pin in ('123456','654321','012345') then return jsonb_build_object('ok', false, 'error', 'WEAK_PIN'); end if;
  if not v.pin_change_required and (p_current_pin is null or crypt(p_current_pin, v.pin_hash) is distinct from v.pin_hash) then
    n := v.failed_attempts + 1;
    update public.biteboss_store_staff set failed_attempts = case when n >= 5 then 0 else n end, locked_until = case when n >= 5 then now() + interval '15 minutes' end where id = v.id;
    return jsonb_build_object('ok', false, 'error', case when n >= 5 then 'LOCKED' else 'INVALID_PIN' end);
  end if;
  if crypt(p_new_pin, v.pin_hash) = v.pin_hash then return jsonb_build_object('ok', false, 'error', 'SAME_PIN'); end if;
  update public.biteboss_store_staff set pin_hash = crypt(p_new_pin, gen_salt('bf', 10)), pin_change_required = false, failed_attempts = 0, locked_until = null where id = v.id;
  delete from public.biteboss_store_staff_sessions where staff_id = v.id and auth_user_id <> auth.uid();
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.biteboss_store_staff_logout_v114() returns boolean
language sql volatile security definer set search_path = pg_catalog, public as $fn$
  with gone as (delete from public.biteboss_store_staff_sessions where auth_user_id = auth.uid()) select true;
$fn$;

do $sec$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^biteboss_store_.*_v114$' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not in ('biteboss_store_username_guard_v114', 'biteboss_store_staff_new_pin_v114', 'biteboss_store_staff_me_v114') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $sec$;
notify pgrst, 'reload schema';
commit;
select '3/4' as "순서", count(*) as "기능 (11)" from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^biteboss_store_.*_v114$';
