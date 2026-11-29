-- Read only. Redact hardcoded secrets before sharing. No user rows returned.
SELECT p.oid::regprocedure AS signature,p.prosecdef AS security_definer,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND (
  p.proname IN ('biteboss_presence_ping_v8280','biteboss_takeover_session_ping_v8280','biteboss_award_xp',
    'biteboss_record_battle_result_v8129','biteboss_admin_login','biteboss_player_authenticated','biteboss_player_user_id',
    'biteboss_admin_session','biteboss_can_manage_store','biteboss_is_admin','biteboss_is_super_admin',
    'biteboss_is_store_owner','biteboss_record_growth_event_v63','biteboss_track_ad_event_v8179','biteboss_track_ad_creative_event_v8211',
    'biteboss_ad_events_guard_v101','biteboss_ensure_profile','biteboss_rebind_orphan_member_identity')
  OR p.proname LIKE 'biteboss_%push%')
ORDER BY p.proname,p.oid;
