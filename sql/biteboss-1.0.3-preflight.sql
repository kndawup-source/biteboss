-- Read only. Does not call gameplay or queue functions. Share catalog results, not credentials.
WITH targets AS (
  SELECT p.oid,p.proname,p.proowner,p.prosecdef
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.prokind='f' AND p.proname IN (
    'biteboss_claim_push_batch_v627','biteboss_claim_store_core','biteboss_claim_store_v8129_base',
    'biteboss_touch_store_visit','biteboss_award_xp','biteboss_record_battle_result_v8129')
), callers AS (
  SELECT DISTINCT t.oid AS target_oid,p.oid AS caller_oid,p.prosecdef,p.proowner,n.nspname
  FROM targets t JOIN pg_proc p ON p.oid<>t.oid AND p.prokind='f'
  JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema')
    AND (strpos(lower(p.prosrc), lower(t.proname))>0 OR EXISTS (
      SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid
        AND d.refclassid='pg_proc'::regclass AND d.refobjid=t.oid))
)
SELECT '01_target' AS section, t.oid::regprocedure::text AS item,
       jsonb_build_object('owner',pg_get_userbyid(t.proowner),'security_definer',t.prosecdef,
         'anon',has_function_privilege('anon',t.oid,'EXECUTE'),'authenticated',has_function_privilege('authenticated',t.oid,'EXECUTE'),
         'service_role',has_function_privilege('service_role',t.oid,'EXECUTE')) AS detail
FROM targets t
UNION ALL
SELECT '02_caller', c.caller_oid::regprocedure::text,
  jsonb_build_object('target',c.target_oid::regprocedure::text,'owner',pg_get_userbyid(c.proowner),
    'security_definer',c.prosecdef,'anon',has_function_privilege('anon',c.caller_oid,'EXECUTE'),
    'authenticated',has_function_privilege('authenticated',c.caller_oid,'EXECUTE'))
FROM callers c
UNION ALL
SELECT '03_admin_columns', a.attname, jsonb_build_object('type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull)
FROM pg_attribute a WHERE a.attrelid=to_regclass('public.biteboss_admin_accounts') AND a.attnum>0 AND NOT a.attisdropped
  AND a.attname IN ('id','failed_attempts','locked_until','pin_hash','updated_at')
UNION ALL
SELECT '04_event_counts', event_type, jsonb_build_object('last_30_days',count(*))
FROM public.biteboss_event_logs WHERE created_at>=now()-interval '30 days' GROUP BY event_type
UNION ALL
SELECT '05_shared_auth_fk', c.conrelid::regclass::text, jsonb_build_object('constraint',c.conname,'on_delete',c.confdeltype)
FROM pg_constraint c WHERE c.contype='f' AND c.confrelid=to_regclass('auth.users')
UNION ALL
SELECT '06_profiles_columns',a.attname,jsonb_build_object('type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,
  'authenticated_insert',has_column_privilege('authenticated',a.attrelid,a.attname,'INSERT'),
  'authenticated_select',has_column_privilege('authenticated',a.attrelid,a.attname,'SELECT'))
FROM pg_attribute a WHERE a.attrelid=to_regclass('public.biteboss_profiles') AND a.attnum>0 AND NOT a.attisdropped
ORDER BY section,item;
