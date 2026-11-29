-- v0.84.1: daily recorded store-detail activity. Apply after 84.0.
BEGIN;
DO $$ BEGIN
  IF to_regprocedure('public.biteboss_store_performance_v840(uuid,integer)') IS NULL
     OR to_regclass('public.biteboss_store_detail_days_v840') IS NULL THEN
    RAISE EXCEPTION 'Apply 84.0 store performance first';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.biteboss_store_performance_v841(p_store_id uuid,p_days integer DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public
AS $$
DECLARE
  v_guard jsonb;
  v_end date;
  v_start date;
  v_result jsonb;
BEGIN
  -- Reuse the already deployed store-session authorization, including plan eligibility.
  v_guard := public.biteboss_store_performance_v840(p_store_id,p_days);
  IF v_guard IS NULL OR v_guard->>'ok' IS DISTINCT FROM 'true' THEN
    RETURN coalesce(v_guard,jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'));
  END IF;
  v_start := (v_guard->>'start_date')::date;
  v_end := (v_guard->>'end_date')::date;
  -- One statement / snapshot for daily and period totals. No user IDs are returned.
  WITH first_record AS (
    SELECT min(observed_day) AS day FROM public.biteboss_store_detail_days_v840
    WHERE store_id=p_store_id AND observed_day<=v_end
  ), observed AS MATERIALIZED (
    SELECT user_id,observed_day FROM public.biteboss_store_detail_days_v840
    WHERE store_id=p_store_id AND observed_day BETWEEN v_start-p_days AND v_end
  ), per_day AS (
    SELECT observed_day,count(*) AS n FROM observed WHERE observed_day>=v_start GROUP BY observed_day
  ), accounts AS (
    SELECT user_id,count(*) FILTER (WHERE observed_day>=v_start) AS current_n,
      count(*) FILTER (WHERE observed_day<v_start) AS previous_n FROM observed GROUP BY user_id
  ), totals AS (
    SELECT coalesce(sum(current_n),0) AS account_days,
      count(*) FILTER (WHERE current_n>0) AS unique_accounts,
      count(*) FILTER (WHERE current_n>=2) AS repeat_accounts,
      coalesce(sum(previous_n),0) AS previous_account_days,
      count(*) FILTER (WHERE previous_n>0) AS previous_unique_accounts,
      count(*) FILTER (WHERE previous_n>=2) AS previous_repeat_accounts FROM accounts
  ), series AS (
    SELECT jsonb_agg(jsonb_build_object('day',v_start+i,'account_days',
      CASE WHEN f.day IS NULL OR v_start+i<f.day THEN NULL ELSE coalesce(d.n,0) END)
      ORDER BY i) AS daily
    FROM generate_series(0,p_days-1) AS s(i) CROSS JOIN first_record f
    LEFT JOIN per_day d ON d.observed_day=v_start+i
  )
  SELECT jsonb_build_object('ok',true,'days',p_days,'start_date',v_start,'end_date',v_end,
    'first_recorded_day',f.day,'comparison_available',coalesce(f.day<=v_start-p_days,false),
    'account_days',CASE WHEN f.day IS NOT NULL THEN t.account_days END,
    'unique_accounts',CASE WHEN f.day IS NOT NULL THEN t.unique_accounts END,
    'repeat_accounts',CASE WHEN f.day IS NOT NULL THEN t.repeat_accounts END,
    'previous_account_days',CASE WHEN f.day<=v_start-p_days THEN t.previous_account_days END,
    'previous_unique_accounts',CASE WHEN f.day<=v_start-p_days THEN t.previous_unique_accounts END,
    'previous_repeat_accounts',CASE WHEN f.day<=v_start-p_days THEN t.previous_repeat_accounts END,
    'daily',s.daily)
  INTO v_result FROM totals t CROSS JOIN first_record f CROSS JOIN series s;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.biteboss_store_performance_v841(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_store_performance_v841(uuid,integer) TO authenticated;
COMMIT;
-- Rollback after reverting web to 84.0: DROP FUNCTION IF EXISTS public.biteboss_store_performance_v841(uuid,integer);
