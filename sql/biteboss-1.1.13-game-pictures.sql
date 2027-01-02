-- BiteBoss 1.1.13: 점령 대기 게임의 이미지를 게임마다 따로 저장한다. 여러 번 실행해도 됩니다.
begin;
create or replace function public.biteboss_store_game_save_v1113(p_store_id uuid, p_game text, p_art jsonb) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v_all jsonb; v_old jsonb; v_art jsonb; v_row jsonb; v_type text;
begin
  if auth.uid() is null or public.biteboss_is_store_owner(p_store_id, auth.uid()) is not true or public.biteboss_benefit_store_allowed_v850(p_store_id) is not true then
    return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  if public.biteboss_store_plan_active_v102(p_store_id) is distinct from 'pro' then return jsonb_build_object('ok', false, 'error', 'PRO_REQUIRED'); end if;
  v_art := coalesce(p_art, '{}'::jsonb);
  if coalesce(p_game, '') not in ('', 'mole', 'stack', 'catch', 'timing', 'runner', 'off') or jsonb_typeof(v_art) <> 'object' or length(v_art::text) > 12000 then
    return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT'); end if;
  if exists (select 1 from jsonb_each(v_art) g where g.key not in ('mole', 'stack', 'catch', 'timing', 'runner') or jsonb_typeof(g.value) <> 'object') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT'); end if;
  if exists (select 1 from jsonb_each(v_art) g, jsonb_each(g.value) s
             where s.key not in ('character', 'bonus', 'bomb', 'bun', 'layer1', 'layer2', 'layer3', 'layer4', 'plate', 'obstacle', 'back') or jsonb_typeof(s.value) <> 'string') then
    return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT'); end if;
  -- 어드민의 설정 저장과 같은 잠금을 써서 서로 덮어쓰지 않는다
  perform pg_advisory_xact_lock(hashtextextended('biteboss:config-v102:wait_game_stores', 0));
  v_all := (select to_jsonb(c.value) from public.biteboss_app_config c where c.key = 'wait_game_stores');
  if jsonb_typeof(v_all) = 'string' and left(v_all #>> '{}', 1) = '{' then v_all := (v_all #>> '{}')::jsonb; end if;
  if v_all is null or jsonb_typeof(v_all) <> 'object' then v_all := '{}'::jsonb; end if;
  v_old := coalesce(v_all -> p_store_id::text, '{}'::jsonb);
  -- 이 매장 폴더에 올린 이미지나 지금 쓰고 있는 이미지만 받는다
  if exists (select 1 from jsonb_each(v_art) g, jsonb_each_text(g.value) s
             where s.value !~ ('^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/biteboss-store-images/' || p_store_id::text || '/[A-Za-z0-9-]+\.png$')
               and not exists (select 1 from jsonb_path_query(v_old, 'strict $.**') w where jsonb_typeof(w) = 'string' and w #>> '{}' = s.value)) then
    return jsonb_build_object('ok', false, 'error', 'INVALID_IMAGE'); end if;
  v_art := coalesce((select jsonb_object_agg(g.key, g.value) from jsonb_each(v_art) g where g.value <> '{}'::jsonb), '{}'::jsonb);
  v_row := jsonb_strip_nulls(jsonb_build_object('game', nullif(p_game, ''), 'art', nullif(v_art, '{}'::jsonb)));
  if v_row = '{}'::jsonb then v_all := v_all - p_store_id::text;
  else v_all := v_all || jsonb_build_object(p_store_id::text, v_row || jsonb_build_object('name', (select left(s.name, 60) from public.biteboss_stores s where s.id = p_store_id))); end if;
  v_type := (select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = 'public.biteboss_app_config'::regclass and a.attname = 'value' and not a.attisdropped);
  execute format('insert into public.biteboss_app_config (key, value) values (%L, %L::%s) on conflict (key) do update set value = excluded.value', 'wait_game_stores', v_all::text, v_type);
  return jsonb_build_object('ok', true);
end $fn$;
revoke all on function public.biteboss_store_game_save_v1113(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.biteboss_store_game_save_v1113(uuid, text, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
select count(*) as "기능 (1)" from pg_proc where pronamespace = 'public'::regnamespace and proname = 'biteboss_store_game_save_v1113';
