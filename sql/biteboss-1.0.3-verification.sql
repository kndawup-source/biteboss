-- Read only. Catalog checks are not a substitute for behavior tests.
SELECT p.oid::regprocedure AS function_name,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') AS service_execute,
       CASE p.proname
         WHEN 'biteboss_claim_store_core' THEN strpos(p.prosrc,'BB103_LOCATION_GUARD')>0
         WHEN 'biteboss_player_login' THEN strpos(p.prosrc,'BB103_ADMIN_PIN_GUARD')>0
           AND strpos(p.prosrc,'v_member.pin_hash is null')>0
         WHEN 'biteboss_store_login' THEN strpos(p.prosrc,'v_account.pin_hash is null')>0
         WHEN 'biteboss_delete_my_account_v625' THEN strpos(p.prosrc,'v_pin_hash is null')>0
       END AS body_patch_present
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('biteboss_claim_push_batch_v627','biteboss_claim_store_core',
  'biteboss_claim_store_v8129_base','biteboss_touch_store_visit','biteboss_award_xp','biteboss_record_battle_result_v8129',
  'biteboss_claim_store','biteboss_presence_ping_v8280','biteboss_takeover_session_ping_v8280',
  'biteboss_player_login','biteboss_store_login','biteboss_delete_my_account_v625')
ORDER BY p.proname,p.oid;
