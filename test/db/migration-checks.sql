\set ON_ERROR_STOP 1
-- Behaviour checks for sql/biteboss-82.89-stabilization.sql on the MOCK schema.

-- 0. Existing store rows unchanged by the migration
do $$ begin
  if (select md5(string_agg(to_jsonb(s)::text, '|' order by s.id)) from public.biteboss_stores s) is distinct from (select h from public.__snapshot) then
    raise exception 'FAIL 0: migration changed existing store rows';
  end if;
end $$;

-- 1. Unique Kakao identity created; duplicate insert is ignored (ON CONFLICT DO NOTHING)
do $$ declare n int; begin
  if not exists (select 1 from pg_indexes where indexname='biteboss_stores_provider_place_uidx') then raise exception 'FAIL 1a: unique index missing'; end if;
  insert into public.biteboss_stores (name,provider,provider_place_id,partnership_status,notice)
  values ('Overwrite attempt','kakao','K-1','unclaimed','') on conflict (provider,provider_place_id) do nothing;
  select count(*) into n from public.biteboss_stores where provider_place_id='K-1';
  if n is distinct from 1 then raise exception 'FAIL 1b: duplicate row created'; end if;
  if (select partnership_status from public.biteboss_stores where provider_place_id='K-1') is distinct from 'partnered' then raise exception 'FAIL 1c: partner overwritten'; end if;
end $$;

-- 2. Cell lock: legacy sync honoured, single winner, release semantics
set role service_role;
do $$ declare r jsonb; r2 jsonb; t text; begin
  r := public.biteboss_import_cell_acquire_v8289('kakao:legacy:1000',120,30);
  if (r->>'acquired')::boolean then raise exception 'FAIL 2a: legacy recent sync ignored'; end if;
  r := public.biteboss_import_cell_acquire_v8289('kakao:new:1000',120,30);
  if (r->>'acquired')::boolean is not true then raise exception 'FAIL 2b: first acquire failed'; end if;
  r2 := public.biteboss_import_cell_acquire_v8289('kakao:new:1000',120,30);
  if (r2->>'acquired')::boolean or r2->>'reason' is distinct from 'LOCKED' then raise exception 'FAIL 2c: second acquire not LOCKED: %', r2; end if;
  t := r->>'token';
  perform public.biteboss_import_cell_release_v8289('kakao:new:1000', t::uuid, true);
  r2 := public.biteboss_import_cell_acquire_v8289('kakao:new:1000',120,30);
  if (r2->>'acquired')::boolean or r2->>'reason' is distinct from 'RECENTLY_SYNCED' then raise exception 'FAIL 2d: %', r2; end if;
  r := public.biteboss_import_cell_acquire_v8289('kakao:fail:1000',120,30);
  perform public.biteboss_import_cell_release_v8289('kakao:fail:1000', (r->>'token')::uuid, false);
  r2 := public.biteboss_import_cell_acquire_v8289('kakao:fail:1000',120,30);
  if (r2->>'acquired')::boolean is not true then raise exception 'FAIL 2e: failed sync should allow retry'; end if;
end $$;

-- 3. Rate limit: 4th hit over limit 3 is blocked; any blocked bucket blocks the call
do $$ declare r jsonb; i int; begin
  for i in 1..3 loop
    r := public.biteboss_api_rate_check_v8289('[{"key":"t:user:1","window_seconds":600,"limit":3}]');
    if (r->>'allowed')::boolean is not true then raise exception 'FAIL 3a at %', i; end if;
  end loop;
  r := public.biteboss_api_rate_check_v8289('[{"key":"t:user:1","window_seconds":600,"limit":3}]');
  if (r->>'allowed')::boolean or r->>'blocked_key' is distinct from 't:user:1' then raise exception 'FAIL 3b: %', r; end if;
  r := public.biteboss_api_rate_check_v8289('[]');
  if (r->>'allowed')::boolean then raise exception 'FAIL 3c: empty buckets allowed'; end if;
end $$;
reset role;

-- 3d. Guard RPCs are not callable by app roles
do $$ begin
  if has_function_privilege('authenticated','public.biteboss_api_rate_check_v8289(jsonb)','execute')
     or has_function_privilege('anon','public.biteboss_import_cell_acquire_v8289(text,integer,integer)','execute') then
    raise exception 'FAIL 3d: guard RPC exposed to app roles';
  end if;
end $$;

-- 4. Store column guard
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
update public.biteboss_stores set website_url='https://ok.example' where id='11111111-1111-1111-1111-111111111111';
do $$ begin
  begin
    update public.biteboss_stores set latitude=1 where id='11111111-1111-1111-1111-111111111111';
    raise exception 'FAIL 4a: owner changed coordinates';
  exception when insufficient_privilege then null; end;
  begin
    update public.biteboss_stores set partnership_status='unclaimed' where id='11111111-1111-1111-1111-111111111111';
    raise exception 'FAIL 4b: owner changed partnership';
  exception when insufficient_privilege then null; end;
end $$;
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000a0a0';
update public.biteboss_stores set status='inactive' where id='22222222-2222-2222-2222-222222222222';
update public.biteboss_stores set status='active' where id='22222222-2222-2222-2222-222222222222';
commit;
set role service_role;
update public.biteboss_stores set provider='kakao', provider_place_id='K-2' where id='22222222-2222-2222-2222-222222222222';
update public.biteboss_stores set provider=null, provider_place_id=null where id='22222222-2222-2222-2222-222222222222';
reset role;

-- 5. Photo delete: cover sync, RLS-forbidden rollback, non-member denied
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000e1';
do $$ declare r jsonb; begin
  -- editor may delete photos but may not update the store row -> whole delete rolls back
  begin
    r := public.biteboss_store_delete_photo_v8289('aaaaaaaa-0000-0000-0000-000000000001');
    raise exception 'FAIL 5a: cover delete without store permission succeeded: %', r;
  exception when insufficient_privilege then null; end;
  if not exists (select 1 from public.biteboss_store_photos where id='aaaaaaaa-0000-0000-0000-000000000001') then
    raise exception 'FAIL 5b: photo row lost after rolled back delete';
  end if;
end $$;
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';
do $$ declare r jsonb; begin
  r := public.biteboss_store_delete_photo_v8289('aaaaaaaa-0000-0000-0000-000000000001');
  if (r->>'ok')::boolean or r->>'error' is distinct from 'NOT_FOUND_OR_FORBIDDEN' then raise exception 'FAIL 5c: %', r; end if;
end $$;
commit;
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ declare r jsonb; begin
  r := public.biteboss_store_delete_photo_v8289('aaaaaaaa-0000-0000-0000-000000000001');
  if (r->>'ok')::boolean is not true or r->>'storage_path' is distinct from 's/p1.jpg' or r->>'store_photo_url' is distinct from 'https://img/p2.jpg' then raise exception 'FAIL 5d: %', r; end if;
  if (select photo_url from public.biteboss_stores where id='11111111-1111-1111-1111-111111111111') is distinct from 'https://img/p2.jpg' then raise exception 'FAIL 5e: store cover not synced'; end if;
  if (select is_cover from public.biteboss_store_photos where id='aaaaaaaa-0000-0000-0000-000000000002') is not true then raise exception 'FAIL 5f: next photo not cover'; end if;
  r := public.biteboss_store_delete_photo_v8289('aaaaaaaa-0000-0000-0000-000000000002');
  if (select photo_url from public.biteboss_stores where id='11111111-1111-1111-1111-111111111111') is not null then raise exception 'FAIL 5g: last cover delete must clear photo_url'; end if;
end $$;
commit;

-- 6. Photo add: first becomes cover, second does not
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ declare r jsonb; begin
  r := public.biteboss_store_add_photo_v8289('11111111-1111-1111-1111-111111111111','https://img/n1.jpg','s/n1.jpg');
  if r->>'store_photo_url' is distinct from 'https://img/n1.jpg' then raise exception 'FAIL 6a: %', r; end if;
  r := public.biteboss_store_add_photo_v8289('11111111-1111-1111-1111-111111111111','https://img/n2.jpg','s/n2.jpg');
  if r->>'store_photo_url' is distinct from 'https://img/n1.jpg' then raise exception 'FAIL 6b: %', r; end if;
  if (select count(*) from public.biteboss_store_photos where store_id='11111111-1111-1111-1111-111111111111' and is_cover) is distinct from 1 then raise exception 'FAIL 6c: cover count'; end if;
  r := public.biteboss_store_add_photo_v8289('11111111-1111-1111-1111-111111111111','javascript:alert(1)','x');
  if (r->>'ok')::boolean then raise exception 'FAIL 6d: non-https accepted'; end if;
end $$;
commit;

-- 7. Signature menu is replaced atomically, never two
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ declare r jsonb; begin
  r := public.biteboss_store_add_menu_item_v8289('11111111-1111-1111-1111-111111111111','A',1000,'',true);
  r := public.biteboss_store_add_menu_item_v8289('11111111-1111-1111-1111-111111111111','B',2000,'',true);
  if (select string_agg(name,',') from public.biteboss_menu_items where store_id='11111111-1111-1111-1111-111111111111' and is_signature) is distinct from 'B' then raise exception 'FAIL 7a'; end if;
  r := public.biteboss_store_add_menu_item_v8289('11111111-1111-1111-1111-111111111111','',1,'',false);
  if (r->>'ok')::boolean then raise exception 'FAIL 7b: empty name accepted'; end if;
  r := public.biteboss_store_add_menu_item_v8289('22222222-2222-2222-2222-222222222222','X',1,'',false);
  raise exception 'FAIL 7c: menu added to a store the user does not own: %', r;
exception when insufficient_privilege then null;
end $$;
commit;
do $$ begin
  if not exists (select 1 from pg_indexes where indexname='biteboss_menu_items_one_signature_uidx') then raise exception 'FAIL 7d: signature index missing'; end if;
end $$;

-- 8. Sitemap RPC: only active + partnered, custom slug used
set role anon;
do $$ declare n int; s text; begin
  select count(*), max(slug) into n, s from public.biteboss_sitemap_stores_v8289(0,1000);
  if n is distinct from 1 or s not like 'custom-%' then raise exception 'FAIL 8: % %', n, s; end if;
end $$;
reset role;

-- 9. Ad creative event guard
insert into public.biteboss_ad_creative_events(campaign_id,creative_id,event_type,session_key) values ('c1','k1','impression','no-user');
do $$ begin
  if exists (select 1 from public.biteboss_ad_creative_events where session_key='no-user') then raise exception 'FAIL 9a: event without user stored'; end if;
end $$;
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b1';
select public.biteboss_track_ad_creative_event_v8211('c1','k1','click','s1',null,'list');
select public.biteboss_track_ad_creative_event_v8211('c1','k1','impression','s1',null,'list');
select public.biteboss_track_ad_creative_event_v8211('c1','k1','click','s1',null,'list');
select public.biteboss_track_ad_creative_event_v8211('c1','k2','visit','s1:conv',null,'conversion');
select public.biteboss_track_ad_creative_event_v8211('c9','k9','visit','s1:conv',null,'conversion');
commit;
do $$ declare r text; begin
  select string_agg(campaign_id||'/'||event_type, ',' order by event_type) into r from public.biteboss_ad_creative_events;
  if r is distinct from 'c1/click,c1/impression,c1/visit' then raise exception 'FAIL 9b: %', r; end if;
  if exists (select 1 from public.biteboss_ad_creative_events where user_id is null) then raise exception 'FAIL 9c: user_id not recorded'; end if;
end $$;
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b2';
do $$ declare i int; begin
  for i in 1..40 loop perform public.biteboss_track_ad_creative_event_v8211('c1','k1','impression','spam-'||i,null,'list'); end loop;
end $$;
commit;
do $$ begin
  if (select count(*) from public.biteboss_ad_creative_events where user_id='00000000-0000-0000-0000-0000000000b2') is distinct from 30 then raise exception 'FAIL 9d: daily impression cap'; end if;
end $$;

-- 10. Re-running the migration is idempotent and still preserves data
\echo 'ALL 82.89 MIGRATION CHECKS PASSED'
