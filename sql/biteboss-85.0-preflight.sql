-- Read only. Review the existing issue/redeem contracts before applying 85.0.
SELECT p.oid::regprocedure AS function_name,
       pg_get_function_result(p.oid) AS return_type,
       p.prosecdef AS security_definer,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN (
  'biteboss_create_offer_pass', 'biteboss_store_redeem_offer_pass',
  'biteboss_store_session')
ORDER BY p.proname,p.oid;
