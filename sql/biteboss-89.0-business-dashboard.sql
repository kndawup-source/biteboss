-- Read-only business dashboard; no changes to existing ledgers or store plans.
BEGIN;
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
REVOKE ALL ON FUNCTION public.biteboss_admin_business_dashboard_v890(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_admin_business_dashboard_v890(date) TO authenticated;
COMMIT;
