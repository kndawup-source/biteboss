-- Read-only: check registration and privileges. This does not prove legacy token correctness.
SELECT p.oid::regprocedure AS function_name,p.prosecdef AS security_definer,
  has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
  has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('biteboss_benefit_store_allowed_v850',
  'biteboss_store_redeem_offer_pass_v850','biteboss_store_benefit_performance_v850') ORDER BY p.proname;
SELECT c.relname AS table_name,c.relrowsecurity AS rls_enabled,
  has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS anon_direct_access,
  has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') AS authenticated_direct_access
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('biteboss_benefit_days_v850',
  'biteboss_benefit_token_guard_v850','biteboss_benefit_attempts_v850') ORDER BY c.relname;
