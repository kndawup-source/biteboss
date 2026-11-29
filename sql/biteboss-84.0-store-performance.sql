-- BiteBoss 0.84.0: store detail account-day analytics.
-- Apply before the web patch. Existing game/advertising tables are untouched.
BEGIN;
DO $$ BEGIN
  IF to_regprocedure('public.biteboss_store_session()') IS NULL THEN
    RAISE EXCEPTION 'Required store session RPC missing';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS public.biteboss_store_detail_days_v840 (
  store_id uuid NOT NULL REFERENCES public.biteboss_stores(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  observed_day date NOT NULL,
  PRIMARY KEY (store_id, user_id, observed_day)
);
CREATE INDEX IF NOT EXISTS biteboss_store_detail_days_store_day_v840_idx
  ON public.biteboss_store_detail_days_v840 (store_id, observed_day);
CREATE INDEX IF NOT EXISTS biteboss_store_detail_days_user_day_v840_idx
  ON public.biteboss_store_detail_days_v840 (user_id, observed_day);
ALTER TABLE public.biteboss_store_detail_days_v840 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.biteboss_store_detail_days_v840 FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.biteboss_track_store_detail_v840(p_store_id uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_day date := (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
BEGIN
  IF v_uid IS NULL OR p_store_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'error','AUTH_REQUIRED');
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RETURN jsonb_build_object('ok',false,'error','RETRY_REQUIRED');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('biteboss:store-detail:' || v_uid::text,0));
  IF NOT EXISTS (SELECT 1 FROM public.biteboss_stores s WHERE s.id=p_store_id AND s.status='active' AND s.partnership_status='partnered') THEN
    RETURN jsonb_build_object('ok',false,'error','STORE_UNAVAILABLE');
  END IF;
  IF EXISTS (SELECT 1 FROM public.biteboss_store_detail_days_v840 WHERE store_id=p_store_id AND user_id=v_uid AND observed_day=v_day) THEN
    RETURN jsonb_build_object('ok',true,'deduped',true);
  END IF;
  IF (SELECT count(*) FROM public.biteboss_store_detail_days_v840 WHERE user_id=v_uid AND observed_day=v_day) >= 300 THEN
    RETURN jsonb_build_object('ok',false,'error','RATE_LIMITED');
  END IF;
  INSERT INTO public.biteboss_store_detail_days_v840(store_id,user_id,observed_day)
  VALUES(p_store_id,v_uid,v_day) ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok',true);
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_track_store_detail_v840(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_track_store_detail_v840(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.biteboss_store_performance_v840(p_store_id uuid,p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_session jsonb;
  v_day date := (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
  v_start date;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_store_id IS NULL THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  IF p_days IS NULL OR p_days NOT IN (7,30,90) THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_PERIOD');
  END IF;
  v_session := to_jsonb(public.biteboss_store_session());
  IF coalesce(v_session->>'authenticated','false') <> 'true'
     OR v_session->>'store_id' IS DISTINCT FROM p_store_id::text
     OR NOT EXISTS (SELECT 1 FROM public.biteboss_stores s WHERE s.id=p_store_id AND s.partnership_status='partnered') THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  v_start := v_day - (p_days-1);
  SELECT jsonb_build_object('ok',true,'days',p_days,'start_date',v_start,'end_date',v_day,
    'account_days',count(*) FILTER (WHERE observed_day>=v_start),
    'unique_accounts',count(DISTINCT user_id) FILTER (WHERE observed_day>=v_start),
    'previous_account_days',count(*) FILTER (WHERE observed_day<v_start),
    'previous_unique_accounts',count(DISTINCT user_id) FILTER (WHERE observed_day<v_start))
  INTO v_result
  FROM public.biteboss_store_detail_days_v840
  WHERE store_id=p_store_id AND observed_day BETWEEN v_start-p_days AND v_day;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_store_performance_v840(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_store_performance_v840(uuid,integer) TO authenticated;
COMMIT;
-- Retention: schedule this as a privileged daily job if required; 180 days cover both 90-day periods.
-- DELETE FROM public.biteboss_store_detail_days_v840 WHERE observed_day < (now() AT TIME ZONE 'Asia/Seoul')::date - 179;
