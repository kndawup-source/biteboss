-- Read-only permission verification; real store sessions must be tested separately.
SELECT p.oid::regprocedure AS function_name,p.prosecdef AS security_definer,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('biteboss_store_performance_v840','biteboss_store_performance_v841');
