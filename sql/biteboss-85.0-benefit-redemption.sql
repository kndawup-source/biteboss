-- BiteBoss 0.85.0: extend existing offer-pass redemption, not a second coupon system.
-- Apply AFTER reviewing 85.0-preflight.sql. The existing issue RPC must return an
-- 8-hex-digit token (token/pass_token/code) and expires_at. The existing redeem
-- RPC must validate and consume a pass on success, in the same transaction.
-- No changes to existing offer, pass or player tables/functions. Old clients
-- can still use the legacy RPC; only the new path is counted/protected here.
BEGIN;
DO $$
DECLARE
  v_issue regprocedure := to_regprocedure('public.biteboss_create_offer_pass(uuid)');
  v_redeem regprocedure := to_regprocedure('public.biteboss_store_redeem_offer_pass(uuid,text)');
BEGIN
  IF v_issue IS NULL OR v_redeem IS NULL
     OR to_regprocedure('public.biteboss_store_session()') IS NULL
     OR to_regclass('public.biteboss_stores') IS NULL
     OR to_regclass('public.biteboss_app_config') IS NULL THEN
    RAISE EXCEPTION '85.0 requires existing offer-pass, store-session and config contracts; inspect preflight';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=v_issue AND NOT p.proretset
      AND p.prorettype IN ('json'::regtype,'jsonb'::regtype)
      AND p.proargnames[1]='p_offer_id')
     OR NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=v_redeem AND NOT p.proretset
      AND p.prosecdef AND p.prorettype IN ('json'::regtype,'jsonb'::regtype)
      AND p.proargnames[1]='p_store_id' AND p.proargnames[2]='p_token') THEN
    RAISE EXCEPTION '85.0 legacy offer-pass signature/security does not match; do not bypass this check';
  END IF;
END $$;

-- Only aggregate confirmed redemptions; no customer identity or payment data.
CREATE TABLE IF NOT EXISTS public.biteboss_benefit_days_v850 (
  store_id uuid NOT NULL REFERENCES public.biteboss_stores(id) ON DELETE CASCADE,
  redeemed_day date NOT NULL,
  confirmed_redemptions bigint NOT NULL DEFAULT 0 CHECK (confirmed_redemptions>=0),
  PRIMARY KEY (store_id,redeemed_day)
);
-- Short-window dedupe of redeemed tokens, not an issuance or validity ledger.
-- No raw token is persisted here; legacy redemption remains authoritative.
CREATE TABLE IF NOT EXISTS public.biteboss_benefit_token_guard_v850 (
  store_id uuid NOT NULL REFERENCES public.biteboss_stores(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL CHECK (octet_length(token_hash)=32),
  used_at timestamptz NOT NULL,
  PRIMARY KEY (store_id,token_hash)
);
CREATE INDEX IF NOT EXISTS biteboss_benefit_token_guard_time_v850_idx
  ON public.biteboss_benefit_token_guard_v850(store_id,used_at);
CREATE TABLE IF NOT EXISTS public.biteboss_benefit_attempts_v850 (
  store_id uuid NOT NULL REFERENCES public.biteboss_stores(id) ON DELETE CASCADE,
  bucket_start bigint NOT NULL,
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 120),
  PRIMARY KEY(store_id,bucket_start)
);
ALTER TABLE public.biteboss_benefit_days_v850 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biteboss_benefit_token_guard_v850 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biteboss_benefit_attempts_v850 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.biteboss_benefit_days_v850,
  public.biteboss_benefit_token_guard_v850,public.biteboss_benefit_attempts_v850
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.biteboss_benefit_store_allowed_v850(p_store_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, public
AS $$
DECLARE v_session jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL THEN RETURN false; END IF;
  v_session := to_jsonb(public.biteboss_store_session());
  IF v_session->>'authenticated' IS DISTINCT FROM 'true'
     OR v_session->>'store_id' IS DISTINCT FROM p_store_id::text THEN
    RETURN false;
  END IF;
  RETURN EXISTS(SELECT 1 FROM public.biteboss_stores s WHERE s.id=p_store_id
    AND s.status='active' AND s.partnership_status='partnered');
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_benefit_store_allowed_v850(uuid) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.biteboss_store_redeem_offer_pass_v850(p_store_id uuid,p_token text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_token text;
  v_now timestamptz;
  v_bucket bigint;
  v_hash bytea;
  v_attempts integer;
  v_result jsonb;
BEGIN
  IF NOT public.biteboss_benefit_store_allowed_v850(p_store_id) THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  IF p_token IS NULL OR octet_length(p_token)>64 THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_TOKEN');
  END IF;
  v_token := upper(btrim(p_token));
  IF v_token !~ '^[A-F0-9]{8}$' THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_TOKEN');
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN jsonb_build_object('ok',false,'error','RETRY_REQUIRED');
  END IF;
  -- One in-flight redemption per store, including check, legacy consume and count.
  PERFORM pg_advisory_xact_lock(hashtextextended('biteboss:offer-redeem-v850:'||p_store_id::text,0));
  -- Recheck session and store status after waiting for the lock.
  IF NOT public.biteboss_benefit_store_allowed_v850(p_store_id) THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  v_now := clock_timestamp();
  v_bucket := floor(extract(epoch FROM v_now)/600)::bigint;
  v_hash := sha256(convert_to(p_store_id::text||':'||v_token,'UTF8'));

  -- Fixed ten-minute bucket; limit failed as well as successful attempts.
  DELETE FROM public.biteboss_benefit_attempts_v850
    WHERE store_id=p_store_id AND bucket_start<v_bucket;
  INSERT INTO public.biteboss_benefit_attempts_v850 AS a(store_id,bucket_start,attempts)
    VALUES(p_store_id,v_bucket,1)
    ON CONFLICT(store_id,bucket_start) DO UPDATE SET attempts=a.attempts+1
    WHERE a.attempts<120 RETURNING attempts INTO v_attempts;
  IF v_attempts IS NULL THEN
    RETURN jsonb_build_object('ok',false,'error','RATE_LIMITED');
  END IF;
  DELETE FROM public.biteboss_benefit_token_guard_v850
    WHERE store_id=p_store_id AND used_at<=v_now-interval '24 hours';
  IF EXISTS(SELECT 1 FROM public.biteboss_benefit_token_guard_v850
      WHERE store_id=p_store_id AND token_hash=v_hash) THEN
    RETURN jsonb_build_object('ok',false,'error','ALREADY_REDEEMED');
  END IF;

  -- Existing RPC enforces offer eligibility, expiry and original single use.
  -- Do not fabricate success from the browser or from a visual boss pass.
  v_result := to_jsonb(public.biteboss_store_redeem_offer_pass(p_store_id,v_token));
  IF v_result IS NULL OR jsonb_typeof(v_result) <> 'object' THEN
    RAISE EXCEPTION 'Unexpected legacy offer redemption response';
  END IF;
  IF v_result->>'ok' IS DISTINCT FROM 'true' THEN
    RETURN jsonb_build_object('ok',false,'error',CASE
      WHEN v_result->>'error' IN ('PASS_NOT_FOUND','PASS_EXPIRED','ALREADY_REDEEMED',
        'OFFER_NOT_ACTIVE','ROLE_CHANGED','INVALID_TOKEN','NOT_AUTHORIZED','RATE_LIMITED')
      THEN v_result->>'error' ELSE 'REDEEM_FAILED' END);
  END IF;
  IF coalesce(v_result->>'deduped','false')='true'
     OR coalesce(v_result->>'already_redeemed','false')='true' THEN
    RETURN jsonb_build_object('ok',false,'error','ALREADY_REDEEMED');
  END IF;
  -- If either write fails, the legacy consume is rolled back as well.
  v_now := clock_timestamp();
  INSERT INTO public.biteboss_benefit_token_guard_v850(store_id,token_hash,used_at)
    VALUES(p_store_id,v_hash,v_now);
  INSERT INTO public.biteboss_benefit_days_v850 AS d(store_id,redeemed_day,confirmed_redemptions)
    VALUES(p_store_id,(v_now AT TIME ZONE 'Asia/Seoul')::date,1)
    ON CONFLICT(store_id,redeemed_day) DO UPDATE SET confirmed_redemptions=d.confirmed_redemptions+1;
  RETURN jsonb_build_object('ok',true,'recorded',true,'recorded_at',v_now,
    'offer_title',v_result->>'offer_title','player_name',v_result->>'player_name',
    'player_role',v_result->>'player_role');
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_store_redeem_offer_pass_v850(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_store_redeem_offer_pass_v850(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.biteboss_store_benefit_performance_v850(p_store_id uuid,p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public SET timezone='UTC'
AS $$
DECLARE
  v_plans jsonb;
  v_plan jsonb;
  v_expiry timestamptz;
  v_day date := (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
  v_count bigint;
BEGIN
  IF NOT public.biteboss_benefit_store_allowed_v850(p_store_id) THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  IF p_days IS NULL OR p_days NOT IN (7,30,90) THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_PERIOD');
  END IF;
  -- Preserve the existing PRO-only benefit metric at the server, not just UI.
  SELECT to_jsonb(c.value) INTO v_plans FROM public.biteboss_app_config c WHERE c.key='store_plans' LIMIT 1;
  IF v_plans IS NULL OR jsonb_typeof(v_plans)<>'array' THEN
    RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  END IF;
  SELECT item INTO v_plan FROM jsonb_array_elements(v_plans) WITH ORDINALITY AS a(item,ord)
    WHERE item->>'store_id'=p_store_id::text ORDER BY ord LIMIT 1;
  IF v_plan->>'plan' IS DISTINCT FROM 'pro' THEN
    RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
  END IF;
  IF nullif(v_plan->>'expires_at','') IS NOT NULL THEN
    BEGIN
      v_expiry := (v_plan->>'expires_at')::timestamptz;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
      RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
    END;
    IF v_expiry<=clock_timestamp() THEN
      RETURN jsonb_build_object('ok',false,'error','PRO_REQUIRED');
    END IF;
  END IF;
  SELECT coalesce(sum(confirmed_redemptions),0)::bigint INTO v_count
    FROM public.biteboss_benefit_days_v850
    WHERE store_id=p_store_id AND redeemed_day BETWEEN v_day-(p_days-1) AND v_day;
  RETURN jsonb_build_object('ok',true,'days',p_days,'start_date',v_day-(p_days-1),
    'end_date',v_day,'recorded_redemptions',v_count,'recording_scope','v850_only');
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_store_benefit_performance_v850(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_store_benefit_performance_v850(uuid,integer) TO authenticated;
COMMIT;
-- Optional privileged periodic cleanup for inactive stores (not auto-installed):
-- DELETE FROM public.biteboss_benefit_token_guard_v850 WHERE used_at<=now()-interval '24 hours';
-- DELETE FROM public.biteboss_benefit_attempts_v850 WHERE bucket_start<floor(extract(epoch FROM now())/600)::bigint;
-- Rollback: revert the web first; REVOKE EXECUTE on the two new public RPCs
-- from authenticated, or DROP those RPCs. Preserve the aggregate table/history.
