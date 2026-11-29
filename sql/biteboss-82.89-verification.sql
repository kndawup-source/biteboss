-- =====================================================================
-- BiteBoss 82.89 read-only verification queries
-- =====================================================================
-- Run in the Supabase SQL editor AFTER the migration. Nothing here writes.
-- These cover items that cannot be verified from the repository because the
-- production schema (biteboss_schema.sql and earlier migrations) is not in it.
-- Expected results are written above each query.
-- =====================================================================

-- V1. 82.89 objects exist. Expect 8 rows with exists = true.
select name, to_regprocedure(name) is not null as exists
  from (values
    ('public.biteboss_import_cell_acquire_v8289(text,integer,integer)'),
    ('public.biteboss_import_cell_release_v8289(text,uuid,boolean)'),
    ('public.biteboss_api_rate_check_v8289(jsonb)'),
    ('public.biteboss_store_delete_photo_v8289(text)'),
    ('public.biteboss_store_add_photo_v8289(text,text,text)'),
    ('public.biteboss_store_add_menu_item_v8289(text,text,numeric,text,boolean)'),
    ('public.biteboss_sitemap_stores_v8289(integer,integer)'),
    ('public.biteboss_stores_guard_v8289()')
  ) v(name);

-- V2. Admin RPC whitelist.
--   Every biteboss_admin_* function except the DIRECT_ADMIN_RPCS used by
--   admin.js must NOT be executable by anon/authenticated directly; they must
--   only be reachable through biteboss_admin_call_v8218.
--   Expect: anon_exec = false for all rows; authenticated_exec = true only for
--   the direct RPCs (login/logout/session/... listed in admin.js).
select p.oid::regprocedure as fn,
       p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'biteboss_admin_%'
 order by 1;

-- V3. The proxy must check admin.full and an allow-list before dispatching.
--   Expect: has_capability_check = true and has_allowlist = true.
select p.oid::regprocedure as fn,
       position('admin.full' in p.prosrc) > 0 as has_capability_check,
       (p.prosrc ~* '(any|in)\s*\(' or p.prosrc ~* 'allow') as has_allowlist,
       p.prosrc ~* 'execute\s+format' as uses_dynamic_sql
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname = 'biteboss_admin_call_v8218';

-- V4. Admin RPCs called by admin.js that do not exist (expect 0 rows).
select v.name as missing_admin_rpc
  from (values
    ('biteboss_admin_access_analytics_v8224'),
    ('biteboss_admin_ad_analytics_v8217'),
    ('biteboss_admin_ad_creative_analytics_v8217'),
    ('biteboss_admin_ad_performance_detail_v8243'),
    ('biteboss_admin_ad_storage_paths'),
    ('biteboss_admin_add_photo'),
    ('biteboss_admin_add_store_video'),
    ('biteboss_admin_analytics_v7582'),
    ('biteboss_admin_bosses'),
    ('biteboss_admin_config_upsert_v8217'),
    ('biteboss_admin_create_store'),
    ('biteboss_admin_dashboard'),
    ('biteboss_admin_delete_campaign_v8239'),
    ('biteboss_admin_delete_menu'),
    ('biteboss_admin_delete_offer'),
    ('biteboss_admin_delete_photo'),
    ('biteboss_admin_delete_store'),
    ('biteboss_admin_delete_store_video'),
    ('biteboss_admin_delete_user'),
    ('biteboss_admin_game_organizations'),
    ('biteboss_admin_game_overview'),
    ('biteboss_admin_game_store_controls'),
    ('biteboss_admin_list_campaigns_v8239'),
    ('biteboss_admin_list_users'),
    ('biteboss_admin_login'),
    ('biteboss_admin_logout'),
    ('biteboss_admin_news_delete_v8260'),
    ('biteboss_admin_news_list_v8260'),
    ('biteboss_admin_news_randomize_slug_v8270'),
    ('biteboss_admin_news_set_slug_v8270'),
    ('biteboss_admin_news_upsert_v8275'),
    ('biteboss_admin_partner_requests'),
    ('biteboss_admin_partner_store'),
    ('biteboss_admin_release_store_boss'),
    ('biteboss_admin_reset'),
    ('biteboss_admin_review_partner_request'),
    ('biteboss_admin_review_store_request'),
    ('biteboss_admin_session'),
    ('biteboss_admin_set_store_seo_slug'),
    ('biteboss_admin_set_user_status'),
    ('biteboss_admin_storage_paths'),
    ('biteboss_admin_store_comments_overview_v7596'),
    ('biteboss_admin_store_detail'),
    ('biteboss_admin_store_requests'),
    ('biteboss_admin_store_video'),
    ('biteboss_admin_update_store'),
    ('biteboss_admin_upsert_menu'),
    ('biteboss_admin_upsert_offer_v2')
  ) v(name)
 where not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
                    where n.nspname='public' and p.proname = v.name);

-- V5. biteboss_stores write surface for app roles.
--   Expect: only intended UPDATE policies; review USING / WITH CHECK.
select policyname, cmd, roles, qual, with_check
  from pg_policies where schemaname='public' and tablename='biteboss_stores'
 order by cmd, policyname;
select grantee, privilege_type
  from information_schema.role_table_grants
 where table_schema='public' and table_name='biteboss_stores' and grantee in ('anon','authenticated')
 order by 1,2;
--   Column-level UPDATE grants (empty = table-level grant; then the 82.89
--   trigger biteboss_stores_guard_v8289 is the column guard).
select grantee, column_name, privilege_type
  from information_schema.column_privileges
 where table_schema='public' and table_name='biteboss_stores' and grantee in ('anon','authenticated') and privilege_type='UPDATE'
 order by 1,2;
select tgname, tgenabled from pg_trigger where tgrelid='public.biteboss_stores'::regclass and not tgisinternal;

-- V6. Store PIN login attempt limiting.
--   store-admin.js handles a LOCKED response ("15분 후 다시 시도").
--   Expect: mentions_lock = true and an attempts/lock table is referenced.
select p.oid::regprocedure as fn,
       p.prosrc ~* '(locked|attempt|failed_count|lock_until|locked_until)' as mentions_lock,
       p.prosrc ~* 'crypt\(|digest\(|hash' as hashes_pin
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('biteboss_store_login','biteboss_store_activate');

-- V7. Duplicate / concurrent claim defence in biteboss_claim_store.
--   Expect: row_lock = true (FOR UPDATE or advisory lock) and the cooldown /
--   protection checks are present in the function body.
select p.oid::regprocedure as fn,
       p.prosrc ~* '(for\s+update|pg_advisory_xact_lock)' as row_lock,
       p.prosrc ~* 'cooldown' as checks_cooldown,
       p.prosrc ~* 'protect' as checks_protection,
       p.prosrc ~* '(accuracy)' as checks_accuracy
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('biteboss_claim_store','biteboss_capture_cooldown_status_v7514','biteboss_player_battle_record_v8280');

-- V8. Data integrity (expect 0 rows each).
-- F1 duplicate Kakao identities
select provider, provider_place_id, count(*) from public.biteboss_stores
 where provider_place_id is not null group by 1,2 having count(*) > 1;
-- F2 more than one signature menu per store
select store_id, count(*) from public.biteboss_menu_items where is_signature group by 1 having count(*) > 1;
-- F3 store cover pointing at a photo row that no longer exists
select s.id, s.photo_url from public.biteboss_stores s
 where coalesce(s.photo_url,'') <> ''
   and exists (select 1 from public.biteboss_store_photos p where p.store_id = s.id)
   and not exists (select 1 from public.biteboss_store_photos p where p.store_id = s.id and p.image_url = s.photo_url);
-- F4 non-http(s) store links
select id, website_url, instagram_url, youtube_url, tiktok_url, naver_blog_url from public.biteboss_stores
 where coalesce(website_url,'') || coalesce(instagram_url,'') || coalesce(youtube_url,'') || coalesce(tiktok_url,'') || coalesce(naver_blog_url,'') <> ''
   and (website_url !~* '^https?://' or instagram_url !~* '^https?://' or youtube_url !~* '^https?://' or tiktok_url !~* '^https?://' or naver_blog_url !~* '^https?://');

-- V9. Legacy ad tracking (biteboss_track_ad_event_v8179) is NOT covered by the
--   82.89 guard. Review its body and target table for an equivalent guard.
select p.oid::regprocedure as fn, p.prosecdef, has_function_privilege('anon', p.oid, 'execute') as anon_exec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname like 'biteboss_track_ad%';
