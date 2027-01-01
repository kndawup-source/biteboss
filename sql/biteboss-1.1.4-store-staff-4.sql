-- BiteBoss 1.1.4 매장 스태프 4/4: 혜택 확인. 1부터 차례로 실행합니다. 여러 번 실행해도 됩니다.
begin;
-- 혜택 확인은 사장님과 똑같은 절차를 쓴다. 이 한 번의 처리 동안만 매장 권한을 빌리고, 끝나면 같은 처리 안에서 거둔다.
create or replace function public.biteboss_store_staff_redeem_v114(p_token text, p_request_id uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v public.biteboss_store_staff := public.biteboss_store_staff_me_v114(); v_account uuid; r jsonb;
begin
  if v.id is null then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  if v.pin_change_required then return jsonb_build_object('ok', false, 'error', 'PIN_REQUIRED'); end if;
  select id into v_account from public.biteboss_store_accounts where store_id = v.store_id and role = 'owner' and enabled order by created_at, id limit 1;
  if v_account is null then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  insert into public.biteboss_store_sessions(account_id, auth_user_id, expires_at) values (v_account, auth.uid(), now() + interval '1 minute')
    on conflict (auth_user_id) do update set account_id = excluded.account_id, expires_at = excluded.expires_at;
  r := public.biteboss_store_redeem_offer_pass_v101(v.store_id, p_token, p_request_id);
  delete from public.biteboss_store_sessions where auth_user_id = auth.uid();
  if r->>'ok' = 'true' and r->>'replayed' is distinct from 'true' then
    update public.biteboss_benefit_token_guard_v850 set handled_by = v.name
     where store_id = v.store_id and token_hash = sha256(convert_to(v.store_id::text || ':' || upper(btrim(p_token)), 'UTF8'));
  end if;
  return r;
end $fn$;

create or replace function public.biteboss_store_staff_recent_v114() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $fn$
declare v public.biteboss_store_staff := public.biteboss_store_staff_me_v114();
begin
  if v.id is null or v.pin_change_required then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'items', coalesce((select jsonb_agg(to_jsonb(g) order by g.used_at desc) from (
    select used_at, offer_title, player_role, handled_by from public.biteboss_benefit_token_guard_v850
     where store_id = v.store_id and used_at > clock_timestamp() - interval '7 days' order by used_at desc limit 20) g), '[]'::jsonb));
end $fn$;

-- 사장님의 최근 목록에도 처리한 사람을 보여 준다
create or replace function public.biteboss_store_recent_redemptions_v102(p_store_id uuid, p_limit integer default 20) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
begin
  if not public.biteboss_benefit_store_allowed_v850(p_store_id) then return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  return jsonb_build_object('ok', true, 'now', clock_timestamp(), 'items', coalesce((select jsonb_agg(to_jsonb(g) order by g.used_at desc) from (
    select used_at, offer_title, player_role, handled_by from public.biteboss_benefit_token_guard_v850
     where store_id = p_store_id and used_at > clock_timestamp() - interval '7 days' order by used_at desc limit least(greatest(coalesce(p_limit, 20), 1), 50)) g), '[]'::jsonb));
end $fn$;

do $sec$ declare f record; begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname ~ '^biteboss_store_.*_v114$' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not in ('biteboss_store_username_guard_v114', 'biteboss_store_staff_new_pin_v114', 'biteboss_store_staff_me_v114') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $sec$;
notify pgrst, 'reload schema';
commit;
select '4/4' as "순서", count(*) as "기능 (13)" from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^biteboss_store_.*_v114$';
