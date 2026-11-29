-- P0: server-only push queue consumer. Confirm the deployed worker uses service_role.
-- No rows are changed. Run separately so other preflight blockers cannot delay this fix.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.biteboss_claim_push_batch_v627(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_claim_push_batch_v627(integer) TO service_role;
DO $$
BEGIN
  IF has_function_privilege('anon','public.biteboss_claim_push_batch_v627(integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.biteboss_claim_push_batch_v627(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'PUSH_BATCH_STILL_PUBLIC: inspect inherited grants';
  END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
