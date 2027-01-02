-- BiteBoss 1.1.9: PRO 매장의 사장님이 점령 대기 게임과 이미지를 직접 정한다. 여러 번 실행해도 됩니다.
begin;
update storage.buckets set allowed_mime_types = array_append(allowed_mime_types, 'image/png')
 where id = 'biteboss-store-images' and allowed_mime_types is not null and not ('image/png' = any(allowed_mime_types)) and not ('image/*' = any(allowed_mime_types));

create or replace function public.biteboss_store_game_save_v119(p_store_id uuid, p_game text, p_character text, p_bonus text, p_bomb text) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v_all jsonb; v_old jsonb; v_row jsonb; v_type text; v_url text;
begin
  if auth.uid() is null or public.biteboss_is_store_owner(p_store_id, auth.uid()) is not true or public.biteboss_benefit_store_allowed_v850(p_store_id) is not true then
    return jsonb_build_object('ok', false, 'error', 'NOT_AUTHORIZED'); end if;
  if public.biteboss_store_plan_active_v102(p_store_id) is distinct from 'pro' then return jsonb_build_object('ok', false, 'error', 'PRO_REQUIRED'); end if;
  if coalesce(p_game, '') not in ('', 'mole', 'stack', 'catch', 'timing', 'runner', 'off') then return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT'); end if;
  -- 어드민의 설정 저장과 같은 잠금을 써서 서로 덮어쓰지 않는다
  perform pg_advisory_xact_lock(hashtextextended('biteboss:config-v102:wait_game_stores', 0));
  v_all := (select to_jsonb(c.value) from public.biteboss_app_config c where c.key = 'wait_game_stores');
  if jsonb_typeof(v_all) = 'string' and left(v_all #>> '{}', 1) = '{' then v_all := (v_all #>> '{}')::jsonb; end if;
  if v_all is null or jsonb_typeof(v_all) <> 'object' then v_all := '{}'::jsonb; end if;
  v_old := coalesce(v_all -> p_store_id::text, '{}'::jsonb);
  -- 이 매장 폴더에 올린 이미지나 지금 쓰고 있는 이미지만 받는다
  foreach v_url in array array[coalesce(p_character, ''), coalesce(p_bonus, ''), coalesce(p_bomb, '')] loop
    if v_url <> '' and v_url not in (coalesce(v_old->>'character', ''), coalesce(v_old->>'bonus', ''), coalesce(v_old->>'bomb', ''))
       and v_url !~ ('^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/biteboss-store-images/' || p_store_id::text || '/[A-Za-z0-9-]+\.png$') then
      return jsonb_build_object('ok', false, 'error', 'INVALID_IMAGE'); end if;
  end loop;
  v_row := jsonb_strip_nulls(jsonb_build_object('game', nullif(p_game, ''), 'character', nullif(p_character, ''), 'bonus', nullif(p_bonus, ''), 'bomb', nullif(p_bomb, '')));
  if v_row = '{}'::jsonb then v_all := v_all - p_store_id::text;
  else v_all := v_all || jsonb_build_object(p_store_id::text, v_row || jsonb_build_object('name', (select left(s.name, 60) from public.biteboss_stores s where s.id = p_store_id))); end if;
  v_type := (select format_type(a.atttypid, a.atttypmod) from pg_attribute a where a.attrelid = 'public.biteboss_app_config'::regclass and a.attname = 'value' and not a.attisdropped);
  execute format('insert into public.biteboss_app_config (key, value) values (%L, %L::%s) on conflict (key) do update set value = excluded.value', 'wait_game_stores', v_all::text, v_type);
  return jsonb_build_object('ok', true);
end $fn$;
revoke all on function public.biteboss_store_game_save_v119(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.biteboss_store_game_save_v119(uuid, text, text, text, text) to authenticated;
notify pgrst, 'reload schema';
commit;
select count(*) as "기능 (1)", coalesce((select array_to_string(allowed_mime_types, ', ') from storage.buckets where id = 'biteboss-store-images'), '모든 형식') as "매장 이미지 형식"
  from pg_proc where pronamespace = 'public'::regnamespace and proname = 'biteboss_store_game_save_v119';
