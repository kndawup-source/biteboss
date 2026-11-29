-- Calendar-month report. Apply after 84.0 and 85.0. Read-only business data.
BEGIN;
CREATE OR REPLACE FUNCTION public.biteboss_store_month_report_v900(p_store_id uuid,p_month date)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  v_today date := (clock_timestamp() AT TIME ZONE 'Asia/Seoul')::date;
  v_end date; v_prev date; v_guard jsonb; v_benefit_guard jsonb; v_result jsonb;
BEGIN
  IF p_month IS NULL OR p_month <> date_trunc('month',p_month::timestamp)::date
    OR p_month > v_today OR p_month < (date_trunc('month',v_today::timestamp)-interval '23 months')::date THEN
    RETURN jsonb_build_object('ok',false,'error','INVALID_MONTH');
  END IF;
  v_guard := public.biteboss_store_performance_v840(p_store_id,30);
  IF v_guard->>'ok' IS DISTINCT FROM 'true' THEN
    RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED');
  END IF;
  -- Reuse current PRO and store-session checks; no benefit data returned if denied.
  v_benefit_guard := public.biteboss_store_benefit_performance_v850(p_store_id,30);
  v_end := least((p_month+interval '1 month')::date-1,v_today);
  v_prev := (p_month-interval '1 month')::date;
  WITH first_day AS (
    SELECT min(observed_day) AS day FROM public.biteboss_store_detail_days_v840 WHERE store_id=p_store_id
  ), observed AS MATERIALIZED (
    SELECT user_id, observed_day FROM public.biteboss_store_detail_days_v840
    WHERE store_id=p_store_id AND observed_day BETWEEN v_prev AND v_end
  ), accounts AS (
    SELECT user_id,count(*) FILTER(WHERE observed_day>=p_month) AS n,
      count(*) FILTER(WHERE observed_day<p_month) AS prev_n FROM observed GROUP BY user_id
  ), totals AS (
    SELECT coalesce(sum(n),0) AS account_days,count(*) FILTER(WHERE n>0) AS unique_accounts,
      count(*) FILTER(WHERE n>=2) AS repeat_accounts,coalesce(sum(prev_n),0) AS prev_days,
      count(*) FILTER(WHERE prev_n>0) AS prev_unique,count(*) FILTER(WHERE prev_n>=2) AS prev_repeat FROM accounts
  ), daily AS (
    SELECT observed_day,count(*) AS n FROM observed WHERE observed_day>=p_month GROUP BY observed_day
  ), series AS (
    SELECT jsonb_agg(jsonb_build_object('day',p_month+i,'account_days',
      CASE WHEN f.day IS NULL OR p_month+i<f.day THEN NULL ELSE coalesce(d.n,0) END) ORDER BY i) AS items
    FROM generate_series(0,v_end-p_month) AS s(i) CROSS JOIN first_day f LEFT JOIN daily d ON d.observed_day=p_month+i
  ), benefits AS (
    SELECT min(redeemed_day) AS first_day, coalesce(sum(confirmed_redemptions) FILTER(WHERE redeemed_day BETWEEN p_month AND v_end),0) AS n
    FROM public.biteboss_benefit_days_v850 WHERE store_id=p_store_id AND v_benefit_guard->>'ok'='true'
  )
  SELECT jsonb_build_object('ok',true,'start_date',p_month,'end_date',v_end,'today',v_today,
    'first_recorded_day',f.day,'complete_calendar_month',v_end<v_today,
    'comparison_available',coalesce(f.day<=v_prev AND v_end<v_today,false),
    'account_days',CASE WHEN f.day<=v_end THEN t.account_days END,
    'unique_accounts',CASE WHEN f.day<=v_end THEN t.unique_accounts END,
    'repeat_accounts',CASE WHEN f.day<=v_end THEN t.repeat_accounts END,
    'previous_account_days',CASE WHEN f.day<=v_prev AND v_end<v_today THEN t.prev_days END,
    'previous_unique_accounts',CASE WHEN f.day<=v_prev AND v_end<v_today THEN t.prev_unique END,
    'previous_repeat_accounts',CASE WHEN f.day<=v_prev AND v_end<v_today THEN t.prev_repeat END,
    'benefits_allowed',coalesce(v_benefit_guard->>'ok'='true',false),
    'benefit_first_day',b.first_day,'recorded_redemptions',CASE WHEN b.first_day<=v_end THEN b.n END,
    'daily',s.items)
  INTO v_result FROM first_day f CROSS JOIN totals t CROSS JOIN series s CROSS JOIN benefits b;
  RETURN v_result;
END; $$;
REVOKE ALL ON FUNCTION public.biteboss_store_month_report_v900(uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_store_month_report_v900(uuid,date) TO authenticated;
COMMIT;
-- Rollback after reverting web: DROP FUNCTION IF EXISTS public.biteboss_store_month_report_v900(uuid,date);
