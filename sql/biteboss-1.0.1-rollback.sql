-- =====================================================================
-- BiteBoss 1.0.1 rollback
-- =====================================================================
-- Revert the web to 1.0.0 first. Restores the 1.0.0 function bodies,
-- triggers and privileges. Data written by 1.0.1 is PRESERVED:
--   * receipt adjustments, daily/monthly store-detail aggregates, the
--     retention run log and conversion rules stay as tables
--   * the is_anonymous column and the new guard columns stay (nullable)
-- After rollback, 1.0.0 billing totals ignore voids/corrections again and
-- raw store-detail rows already removed by the retention job stay removed
-- (only their aggregates remain).
-- =====================================================================
begin;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'biteboss-store-detail-retention-v101' $q$;
  end if;
end $$;

-- Ad guard triggers back to 82.91 / 82.90
drop trigger if exists biteboss_ad_events_guard_v101 on public.biteboss_ad_events;
drop trigger if exists biteboss_ad_events_guard_v8291 on public.biteboss_ad_events;
create trigger biteboss_ad_events_guard_v8291 before insert on public.biteboss_ad_events
  for each row execute function public.biteboss_ad_events_guard_v8291();
drop trigger if exists biteboss_ad_attr_guard_v101 on public.biteboss_ad_attribution_events;
drop trigger if exists biteboss_ad_attr_guard_v8291 on public.biteboss_ad_attribution_events;
create trigger biteboss_ad_attr_guard_v8291 before insert on public.biteboss_ad_attribution_events
  for each row execute function public.biteboss_ad_attr_guard_v8291();
drop trigger if exists biteboss_ad_creative_events_guard_v101 on public.biteboss_ad_creative_events;
drop trigger if exists biteboss_ad_creative_events_guard_v8289 on public.biteboss_ad_creative_events;
create trigger biteboss_ad_creative_events_guard_v8289 before insert on public.biteboss_ad_creative_events
  for each row execute function public.biteboss_ad_creative_events_guard_v8289();

-- Triggers added by 1.0.1 on existing tables
drop trigger if exists biteboss_billing_receipts_append_only_v101 on public.biteboss_billing_receipts_v880;
drop trigger if exists biteboss_billing_receipts_no_truncate_v101 on public.biteboss_billing_receipts_v880;
drop trigger if exists biteboss_store_detail_removed_v101 on public.biteboss_store_detail_days_v840;

-- 1.0.0 function bodies
-- restored verbatim from sql/biteboss-84.0-store-performance.sql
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

-- restored verbatim from sql/biteboss-84.0-store-performance.sql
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

-- restored verbatim from sql/biteboss-84.1-store-performance.sql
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

-- restored verbatim from sql/biteboss-85.0-benefit-redemption.sql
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

-- restored verbatim from sql/biteboss-88.0-billing.sql
CREATE OR REPLACE FUNCTION public.biteboss_admin_billing_get_v880(p_store_id uuid,p_month date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE b jsonb; r jsonb; total bigint; overall jsonb;
BEGIN
 IF NOT public.biteboss_contract_admin_v860() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 IF p_store_id IS NULL OR p_month IS NULL OR extract(day from p_month)<>1 OR p_month NOT BETWEEN date '2000-01-01' AND date '2100-12-01' THEN RETURN jsonb_build_object('ok',false,'error','INVALID_MONTH'); END IF;
 -- One statement snapshot keeps the list, subtotal and monthly totals consistent.
 WITH monthly AS (
   SELECT m.store_id,m.billed_krw,coalesce(sum(r.amount_krw),0) AS received
   FROM public.biteboss_billing_months_v880 m LEFT JOIN public.biteboss_billing_receipts_v880 r USING(store_id,billing_month)
   WHERE m.billing_month=p_month GROUP BY m.store_id,m.billed_krw
 ), recent AS (
   SELECT reference,amount_krw,received_on,recorded_at FROM public.biteboss_billing_receipts_v880
   WHERE store_id=p_store_id AND billing_month=p_month ORDER BY received_on DESC,recorded_at DESC,reference LIMIT 50
 )
 SELECT (SELECT to_jsonb(m)-'updated_by' FROM public.biteboss_billing_months_v880 m WHERE store_id=p_store_id AND billing_month=p_month),
        coalesce((SELECT received FROM monthly WHERE store_id=p_store_id),0),
        (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.received_on DESC,x.recorded_at DESC,x.reference),'[]'::jsonb) FROM recent x),
        (SELECT jsonb_build_object('billed',coalesce(sum(billed_krw),0),'received',coalesce(sum(received),0),'outstanding',coalesce(sum(greatest(billed_krw-received,0)),0),'overpaid',coalesce(sum(greatest(received-billed_krw,0)),0),'stores',count(*)) FROM monthly)
 INTO b,total,r,overall;
 RETURN jsonb_build_object('ok',true,'bill',b,'received',total,'receipts',r,'overall',overall);
END $$;

-- restored verbatim from sql/biteboss-89.0-business-dashboard.sql
CREATE OR REPLACE FUNCTION public.biteboss_admin_business_dashboard_v890(p_month date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE v_today date := (now() AT TIME ZONE 'Asia/Seoul')::date; result jsonb;
BEGIN
 IF NOT public.biteboss_contract_admin_v860() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 IF p_month IS NULL OR extract(day FROM p_month)<>1 OR p_month NOT BETWEEN date '2000-01-01' AND date '2100-12-01' THEN RETURN jsonb_build_object('ok',false,'error','INVALID_MONTH'); END IF;
 WITH contracts AS (
 SELECT c.*,s.name FROM public.biteboss_partner_contracts_v860 c JOIN public.biteboss_stores s ON s.id=c.store_id
 ), months AS (
 SELECT m.store_id,m.billing_month,m.billed_krw,coalesce(sum(r.amount_krw),0) AS received
 FROM public.biteboss_billing_months_v880 m LEFT JOIN public.biteboss_billing_receipts_v880 r USING(store_id,billing_month)
 WHERE m.billing_month BETWEEN (p_month-interval '5 months')::date AND p_month
 GROUP BY m.store_id,m.billing_month,m.billed_krw
 ), selected AS (SELECT * FROM months WHERE billing_month=p_month),
 trend AS (SELECT d::date AS month, count(m.store_id) AS stores, coalesce(sum(m.billed_krw),0) AS billed,coalesce(sum(m.received),0) AS received FROM generate_series(p_month-interval '5 months',p_month::timestamp,interval '1 month') d LEFT JOIN months m ON m.billing_month=d::date GROUP BY d),
 expiry AS (SELECT store_id,name,product,ends_on FROM contracts WHERE state='signed' AND ends_on BETWEEN v_today AND v_today+30 ORDER BY ends_on,store_id LIMIT 30),
 unpaid AS (SELECT m.store_id,coalesce(s.name,'삭제된 매장') AS name,m.billed_krw,m.received,m.billed_krw-m.received AS outstanding FROM selected m LEFT JOIN public.biteboss_stores s ON s.id=m.store_id WHERE m.billed_krw>m.received ORDER BY outstanding DESC,m.store_id LIMIT 30),
 activity AS (SELECT s.id AS store_id,s.name,coalesce(d.account_days,0) AS account_days,coalesce(b.redemptions,0) AS redemptions FROM public.biteboss_stores s LEFT JOIN (SELECT store_id,count(*) AS account_days FROM public.biteboss_store_detail_days_v840 WHERE observed_day>=v_today-29 AND observed_day<=v_today GROUP BY store_id) d ON d.store_id=s.id LEFT JOIN (SELECT store_id,sum(confirmed_redemptions) AS redemptions FROM public.biteboss_benefit_days_v850 WHERE redeemed_day>=v_today-29 AND redeemed_day<=v_today GROUP BY store_id) b ON b.store_id=s.id WHERE s.partnership_status='partnered' ORDER BY account_days DESC,redemptions DESC,s.id LIMIT 30)
 SELECT jsonb_build_object('ok',true,'today',v_today,'month',p_month,
 'stores',(SELECT jsonb_build_object('total',count(*),'active',count(*) FILTER(WHERE status='active'),'partnered',count(*) FILTER(WHERE partnership_status='partnered')) FROM public.biteboss_stores),
 'contracts',(SELECT jsonb_build_object('draft',count(*) FILTER(WHERE state='draft'),'signed',count(*) FILTER(WHERE state='signed'),'ended',count(*) FILTER(WHERE state='ended'),'expired',count(*) FILTER(WHERE state='signed' AND ends_on<v_today),'current_partner',count(*) FILTER(WHERE state='signed' AND v_today BETWEEN starts_on AND ends_on AND product='partner'),'current_pro',count(*) FILTER(WHERE state='signed' AND v_today BETWEEN starts_on AND ends_on AND product='pro'),'due7',count(*) FILTER(WHERE state='signed' AND ends_on BETWEEN v_today AND v_today+7),'due30',count(*) FILTER(WHERE state='signed' AND ends_on BETWEEN v_today AND v_today+30),'monthly_contract_krw',coalesce(sum(monthly_krw) FILTER(WHERE state='signed' AND v_today BETWEEN starts_on AND ends_on),0),'unknown_fee',count(*) FILTER(WHERE state='signed' AND v_today BETWEEN starts_on AND ends_on AND monthly_krw IS NULL)) FROM contracts),
 'billing',(SELECT jsonb_build_object('stores',count(*),'billed',coalesce(sum(billed_krw),0),'received',coalesce(sum(received),0),'outstanding',coalesce(sum(greatest(billed_krw-received,0)),0),'overpaid',coalesce(sum(greatest(received-billed_krw,0)),0),'unpaid_count',count(*) FILTER(WHERE billed_krw>received)) FROM selected),
 'trend',(SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY month),'[]'::jsonb) FROM trend t),
 'expiry',(SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY ends_on,store_id),'[]'::jsonb) FROM expiry e),
 'unpaid',(SELECT coalesce(jsonb_agg(to_jsonb(u) ORDER BY outstanding DESC,store_id),'[]'::jsonb) FROM unpaid u),
 'activity',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY account_days DESC,redemptions DESC,store_id),'[]'::jsonb) FROM activity a)) INTO result;
 RETURN result;
END $$;

-- restored verbatim from sql/biteboss-90.0-store-report.sql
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

-- Privileges as in 1.0.0
grant execute on function public.biteboss_store_redeem_offer_pass(uuid,text) to authenticated;
revoke all on function public.biteboss_store_redeem_offer_pass_v850(uuid,text) from public, anon, authenticated;
grant execute on function public.biteboss_store_redeem_offer_pass_v850(uuid,text) to authenticated;
revoke all on function public.biteboss_track_store_detail_v840(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_track_store_detail_v840(uuid) to authenticated;

-- Functions introduced by 1.0.1 (their tables are kept)
drop function if exists public.biteboss_store_redeem_offer_pass_v101(uuid,text,uuid);
drop function if exists public.biteboss_admin_billing_receipt_adjust_v101(uuid,date,text,text,bigint,text,integer);
drop function if exists public.biteboss_store_detail_retention_v101();
drop function if exists public.biteboss_store_detail_month_members_v101(uuid,date);
drop function if exists public.biteboss_store_detail_removed_v101();
drop function if exists public.biteboss_store_slugs_v101(uuid[]);
drop function if exists public.biteboss_ad_events_guard_v101();
drop function if exists public.biteboss_ad_attr_guard_v101();
drop function if exists public.biteboss_ad_creative_events_guard_v101();
drop function if exists public.biteboss_ad_prior_contact_v101(uuid,uuid,text,text);
drop function if exists public.biteboss_ad_conversion_verified_v101(uuid,text,text);
drop function if exists public.biteboss_ad_session_key_valid_v101(text,text);
-- biteboss_billing_append_only_v101 / biteboss_store_detail_retention_days_v101
-- are kept only if still referenced; both are unreferenced after rollback.
drop function if exists public.biteboss_billing_append_only_v101() cascade;
drop function if exists public.biteboss_store_detail_retention_days_v101();

commit;
