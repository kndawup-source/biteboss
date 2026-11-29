-- BiteBoss schema baseline (READ ONLY). Version 1.0.2.
--
-- Purpose: get the production definitions that are not in this repository
-- (core game, login, account deletion, ad analytics RPCs) so they can be
-- reviewed and kept under version control. Nothing here changes data.
--
-- It returns STRUCTURE only: no table rows, no user data, no tokens.
-- Function bodies can still contain literals (keys, URLs, e-mail addresses):
-- read every body before committing it and replace secrets with
-- placeholders.
--
-- Preferred full dump (structure only, from a trusted machine):
--   supabase db dump --linked --schema public -f supabase/schema-baseline.sql
--   (or: pg_dump --schema-only --no-owner --no-privileges --schema=public "$DATABASE_URL")
-- Never use --data-only or a dump without --schema-only for the repository.

-- B1. RPCs the clients call that this repository does not define, and
--     whether production has them (expect exists_in_db = true for all).
with client_rpcs(name) as (values
  ('biteboss_access_ping_v8224'),
  ('biteboss_active_banner'),
  ('biteboss_active_offers'),
  ('biteboss_active_player_ids_v7520'),
  ('biteboss_admin_call_v8218'),
  ('biteboss_capture_cooldown_status_v7514'),
  ('biteboss_claim_store'),
  ('biteboss_create_crew_qr_invite_v624'),
  ('biteboss_create_offer_pass'),
  ('biteboss_create_organization_v62'),
  ('biteboss_crew_leader_names_v8167'),
  ('biteboss_crew_qr_invite_status_v624'),
  ('biteboss_current_profile'),
  ('biteboss_delete_my_account_v625'),
  ('biteboss_ensure_profile'),
  ('biteboss_found_independent_organization_v62'),
  ('biteboss_game_activity'),
  ('biteboss_game_pulse_v71'),
  ('biteboss_game_rankings_v656'),
  ('biteboss_join_crew_by_qr_v624'),
  ('biteboss_kick_organization_member_v7513'),
  ('biteboss_leave_organization_v62'),
  ('biteboss_list_stores_v631'),
  ('biteboss_local_crew_rank_v660'),
  ('biteboss_mark_notifications_read_v627'),
  ('biteboss_member_register'),
  ('biteboss_member_request_store'),
  ('biteboss_my_history'),
  ('biteboss_my_notification_preferences_v627'),
  ('biteboss_my_notifications_v627'),
  ('biteboss_my_organization'),
  ('biteboss_my_organization_invites'),
  ('biteboss_my_store_roles'),
  ('biteboss_my_store_status'),
  ('biteboss_my_summary'),
  ('biteboss_nearby_stores_v631'),
  ('biteboss_news_comment_create_v8273'),
  ('biteboss_news_comment_delete_v8273'),
  ('biteboss_news_comment_report_v8273'),
  ('biteboss_news_comment_update_v8273'),
  ('biteboss_news_comments_v8273'),
  ('biteboss_nickname_available_v7543'),
  ('biteboss_notification_summary_v627'),
  ('biteboss_organization_cooldown_status'),
  ('biteboss_organization_detail'),
  ('biteboss_organization_invite_member_v62'),
  ('biteboss_organization_members'),
  ('biteboss_own_store_reclaim_state_v7546'),
  ('biteboss_partner_request_create'),
  ('biteboss_partner_request_status'),
  ('biteboss_period_rank_v8160'),
  ('biteboss_player_battle_record_v8280'),
  ('biteboss_player_comment_history_v7585'),
  ('biteboss_player_login'),
  ('biteboss_player_logout'),
  ('biteboss_player_profile'),
  ('biteboss_player_reclaim_activity_v8280'),
  ('biteboss_player_session'),
  ('biteboss_presence_ping_v8280'),
  ('biteboss_preview_crew_qr_invite_v624'),
  ('biteboss_reclaim_activity_v8280'),
  ('biteboss_reclaim_protection_states_v8277'),
  ('biteboss_record_growth_event_v63'),
  ('biteboss_register_push_device_v627'),
  ('biteboss_release_boss'),
  ('biteboss_rename_organization_v652'),
  ('biteboss_respond_organization_invite'),
  ('biteboss_revoke_crew_qr_invite_v624'),
  ('biteboss_rotate_qr'),
  ('biteboss_search_stores_v631'),
  ('biteboss_sitemap_stores_v8289'),
  ('biteboss_store_activate'),
  ('biteboss_store_add_menu_item_v8289'),
  ('biteboss_store_add_photo_v8289'),
  ('biteboss_store_add_video'),
  ('biteboss_store_admin_comments_v7582'),
  ('biteboss_store_comment_create_v7582'),
  ('biteboss_store_comment_delete_v7582'),
  ('biteboss_store_comment_moderate_v7582'),
  ('biteboss_store_comment_report_v7582'),
  ('biteboss_store_comment_update_v7582'),
  ('biteboss_store_comments_v7582'),
  ('biteboss_store_delete_offer'),
  ('biteboss_store_delete_photo_v8289'),
  ('biteboss_store_delete_video'),
  ('biteboss_store_detail'),
  ('biteboss_store_game_board_v631'),
  ('biteboss_store_history_v71'),
  ('biteboss_store_list_offers'),
  ('biteboss_store_login'),
  ('biteboss_store_logout'),
  ('biteboss_store_month_report_v900'),
  ('biteboss_store_offer_access'),
  ('biteboss_store_organization_status'),
  ('biteboss_store_public_growth_v63'),
  ('biteboss_store_redeem_offer_pass_v101'),
  ('biteboss_store_redeem_offer_pass_v850'),
  ('biteboss_store_resolve_slug'),
  ('biteboss_store_seo_settings'),
  ('biteboss_store_session'),
  ('biteboss_store_set_seo_slug'),
  ('biteboss_store_slugs_v101'),
  ('biteboss_store_snapshot'),
  ('biteboss_store_upsert_offer'),
  ('biteboss_store_video'),
  ('biteboss_takeover_session_ping_v8280'),
  ('biteboss_territory_map'),
  ('biteboss_track_ad_creative_event_v8211'),
  ('biteboss_track_ad_event_v8179'),
  ('biteboss_track_store_detail_v840'),
  ('biteboss_transfer_organization_leadership'),
  ('biteboss_unregister_push_device_v627'),
  ('biteboss_update_notification_preferences_v627'),
  ('biteboss_update_organization_avatar_v649'),
  ('biteboss_update_profile'),
  ('biteboss_update_store')
)
select c.name,
       exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = c.name) as exists_in_db
  from client_rpcs c
 order by exists_in_db, c.name;

-- B2. Tables, columns, defaults, nullability
select c.table_name, c.ordinal_position, c.column_name, c.data_type, c.is_nullable, c.column_default
  from information_schema.columns c
 where c.table_schema = 'public'
 order by c.table_name, c.ordinal_position;

-- B3. Constraints (PK, FK with delete rule, UNIQUE, CHECK)
select conrelid::regclass as table_name, conname, contype, confdeltype, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where connamespace = 'public'::regnamespace
 order by 1, 2;

-- B4. Indexes
select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2;

-- B5. RLS state and policies
select c.relname as table_name, c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') order by 1;
select tablename, policyname, permissive, roles, cmd, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2;

-- B6. Table privileges for client roles
select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) as privileges
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee in ('anon','authenticated','public')
 group by 1, 2 order by 1, 2;

-- B7. Functions: security, search_path, execute grants
select p.oid::regprocedure as function, p.prosecdef as security_definer, p.proconfig as settings,
       array(select a.grantee::regrole::text from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
              where a.privilege_type = 'EXECUTE') as execute_grants
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
 order by 1;

-- B8. Triggers
select tgrelid::regclass as table_name, tgname, pg_get_triggerdef(oid) as definition
  from pg_trigger where not tgisinternal and tgrelid::regclass::text not like 'cron.%'
 order by 1, 2;

-- B9. Full definitions of the functions this review could not see
--     (score/claim, GPS/QR, crews, account deletion, store login, ads analytics).
select p.oid::regprocedure as function, pg_get_functiondef(p.oid) as definition
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
   and p.proname ~ '(claim|capture|reclaim|score|visit|qr|crew|organization|delete_my_account|store_login|store_logout|store_session|player_login|member_register|ad_analytics|ad_performance|ad_creative_analytics|admin_delete_store|admin_config_upsert|public_growth)'
 order by 1;

-- B10. Store PIN login: is there an attempt limit? (expect at least one hit;
--      no hit means the login function has no server-side attempt limit)
select p.oid::regprocedure as function,
       pg_get_functiondef(p.oid) ~* '(attempt|fail|lock|rate|throttle)' as mentions_attempt_limit,
       pg_get_functiondef(p.oid) ~* 'raise\s+(notice|log|info)[^;]*pin' as may_log_pin
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('biteboss_store_login','biteboss_store_session','biteboss_store_activate');
select c.relname as possible_attempt_table
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
   and c.relname ~ '(login|attempt|lock)';
