\set ON_ERROR_STOP 1
-- Catalog and isolation checks for sql/biteboss-82.90-stabilization.sql (MOCK schema).
-- Behavioural (serial) checks stay in migration-checks.sql; races are in concurrency-checks.sh.

-- 1. Same signatures, same SECURITY mode, per-store/per-user advisory locks present
do $$
declare r record;
begin
  for r in
    select * from (values
      ('public.biteboss_store_delete_photo_v8289(text)', false, 'biteboss:store-media:'),
      ('public.biteboss_store_add_photo_v8289(text,text,text)', false, 'biteboss:store-media:'),
      ('public.biteboss_store_add_menu_item_v8289(text,text,numeric,text,boolean)', false, 'biteboss:store-menu:'),
      ('public.biteboss_ad_creative_events_guard_v8289()', true, 'biteboss:ad-user:')
    ) v(sig, definer, lock_prefix)
  loop
    if to_regprocedure(r.sig) is null then raise exception 'FAIL 82.90-1a: % missing', r.sig; end if;
    if (select prosecdef from pg_proc where oid = to_regprocedure(r.sig)) is distinct from r.definer then
      raise exception 'FAIL 82.90-1b: % security mode changed', r.sig;
    end if;
    if position('pg_advisory_xact_lock' in (select prosrc from pg_proc where oid = to_regprocedure(r.sig))) = 0
       or position(r.lock_prefix in (select prosrc from pg_proc where oid = to_regprocedure(r.sig))) = 0 then
      raise exception 'FAIL 82.90-1c: % has no % advisory lock', r.sig, r.lock_prefix;
    end if;
  end loop;
end $$;

-- 2. Privileges unchanged by CREATE OR REPLACE
do $$ begin
  if not has_function_privilege('authenticated','public.biteboss_store_delete_photo_v8289(text)','execute')
     or not has_function_privilege('authenticated','public.biteboss_store_add_photo_v8289(text,text,text)','execute')
     or not has_function_privilege('authenticated','public.biteboss_store_add_menu_item_v8289(text,text,numeric,text,boolean)','execute') then
    raise exception 'FAIL 82.90-2a: authenticated lost execute';
  end if;
  if has_function_privilege('anon','public.biteboss_store_add_photo_v8289(text,text,text)','execute')
     or has_function_privilege('anon','public.biteboss_store_add_menu_item_v8289(text,text,numeric,text,boolean)','execute')
     or has_function_privilege('anon','public.biteboss_store_delete_photo_v8289(text)','execute') then
    raise exception 'FAIL 82.90-2b: anon gained execute';
  end if;
end $$;

-- 3. Guard trigger still attached and enabled
do $$ begin
  if not exists (
    select 1 from pg_trigger
     where tgrelid = 'public.biteboss_ad_creative_events'::regclass
       and tgname = 'biteboss_ad_creative_events_guard_v8289'
       and tgenabled = 'O'
       and tgfoid = 'public.biteboss_ad_creative_events_guard_v8289()'::regprocedure
  ) then raise exception 'FAIL 82.90-3: ad guard trigger detached'; end if;
  if not exists (select 1 from pg_trigger where tgrelid='public.biteboss_stores'::regclass and tgname='biteboss_stores_guard_v8289' and tgenabled='O') then
    raise exception 'FAIL 82.90-3b: store guard trigger missing';
  end if;
end $$;

-- 4. Non-READ COMMITTED callers are refused before any write (snapshot would be stale after the lock)
begin isolation level repeatable read;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a1';
do $$ begin
  begin
    perform public.biteboss_store_add_photo_v8289('11111111-1111-1111-1111-111111111111','https://img/rr.jpg','rr');
    raise exception 'FAIL 82.90-4a: repeatable read accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.biteboss_store_add_menu_item_v8289('11111111-1111-1111-1111-111111111111','RR',1,'',false);
    raise exception 'FAIL 82.90-4b: repeatable read accepted';
  exception when serialization_failure then null; end;
end $$;
commit;
begin isolation level repeatable read;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b9';
do $$ begin
  begin
    perform public.biteboss_track_ad_creative_event_v8211('cI','kI','impression','rr',null,'list');
    raise exception 'FAIL 82.90-4c: repeatable read accepted for ad events';
  exception when serialization_failure then null; end;
end $$;
commit;
do $$ begin
  if exists (select 1 from public.biteboss_store_photos where image_url = 'https://img/rr.jpg')
     or exists (select 1 from public.biteboss_menu_items where name = 'RR')
     or exists (select 1 from public.biteboss_ad_creative_events where session_key = 'rr') then
    raise exception 'FAIL 82.90-4d: refused call wrote data';
  end if;
end $$;

-- 5. Ad events now carry an exact insert time
begin;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000b9';
select public.biteboss_track_ad_creative_event_v8211('cT','kT','impression','t1',null,'list');
commit;
do $$ begin
  if (select created_at from public.biteboss_ad_creative_events where session_key='t1') is null then
    raise exception 'FAIL 82.90-5: created_at missing';
  end if;
end $$;

\echo 'ALL 82.90 MIGRATION CHECKS PASSED'
