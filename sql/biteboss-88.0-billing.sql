-- Manual monthly billing and receipt ledger. No payment processing or plan changes.
BEGIN;
CREATE TABLE IF NOT EXISTS public.biteboss_billing_months_v880 (
 store_id uuid NOT NULL, billing_month date NOT NULL CHECK (extract(day from billing_month)=1),
 billed_krw bigint NOT NULL CHECK (billed_krw BETWEEN 0 AND 1000000000),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision>0), updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NOT NULL,
 PRIMARY KEY(store_id,billing_month)
);
-- Intentionally no store FK: accounting records survive store deletion.
CREATE TABLE IF NOT EXISTS public.biteboss_billing_receipts_v880 (
 store_id uuid NOT NULL, billing_month date NOT NULL, reference text NOT NULL CHECK(length(reference) BETWEEN 1 AND 80),
 amount_krw bigint NOT NULL CHECK(amount_krw BETWEEN 1 AND 1000000000), received_on date NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(), recorded_by uuid NOT NULL,
 PRIMARY KEY(store_id,billing_month,reference),
 FOREIGN KEY(store_id,billing_month) REFERENCES public.biteboss_billing_months_v880(store_id,billing_month) ON DELETE RESTRICT
);
ALTER TABLE public.biteboss_billing_months_v880 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.biteboss_billing_receipts_v880 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.biteboss_billing_months_v880,public.biteboss_billing_receipts_v880 FROM PUBLIC,anon,authenticated;
CREATE INDEX IF NOT EXISTS biteboss_billing_month_v880_idx ON public.biteboss_billing_months_v880(billing_month,store_id);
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
CREATE OR REPLACE FUNCTION public.biteboss_admin_billing_save_v880(p_store_id uuid,p_month date,p_amount bigint,p_revision bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.biteboss_contract_admin_v860() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 IF p_store_id IS NULL OR p_month IS NULL OR extract(day from p_month)<>1 OR p_month NOT BETWEEN date '2000-01-01' AND date '2100-12-01' OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 1000000000 OR p_revision IS NULL OR p_revision<0 THEN RETURN jsonb_build_object('ok',false,'error','INVALID_INPUT'); END IF;
 PERFORM 1 FROM public.biteboss_stores WHERE id=p_store_id AND partnership_status='partnered' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','PARTNER_REQUIRED'); END IF;
 IF p_revision=0 THEN
 INSERT INTO public.biteboss_billing_months_v880(store_id,billing_month,billed_krw,updated_by) VALUES(p_store_id,p_month,p_amount,auth.uid()) ON CONFLICT DO NOTHING;
 ELSE
 UPDATE public.biteboss_billing_months_v880 SET billed_krw=p_amount,revision=revision+1,updated_at=clock_timestamp(),updated_by=auth.uid() WHERE store_id=p_store_id AND billing_month=p_month AND revision=p_revision;
 END IF;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','REVISION_CONFLICT'); END IF;
 RETURN jsonb_build_object('ok',true);
END $$;
CREATE OR REPLACE FUNCTION public.biteboss_admin_billing_receipt_v880(p_store_id uuid,p_month date,p_reference text,p_amount bigint,p_received_on date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE oldrow public.biteboss_billing_receipts_v880%ROWTYPE; ref text:=trim(coalesce(p_reference,''));
BEGIN
 IF NOT public.biteboss_contract_admin_v860() THEN RETURN jsonb_build_object('ok',false,'error','NOT_AUTHORIZED'); END IF;
 IF p_store_id IS NULL OR p_month IS NULL OR extract(day from p_month)<>1 OR p_month NOT BETWEEN date '2000-01-01' AND date '2100-12-01' OR length(ref) NOT BETWEEN 1 AND 80 OR p_amount IS NULL OR p_amount NOT BETWEEN 1 AND 1000000000 OR p_received_on IS NULL OR p_received_on NOT BETWEEN date '2000-01-01' AND (now() AT TIME ZONE 'Asia/Seoul')::date THEN RETURN jsonb_build_object('ok',false,'error','INVALID_INPUT'); END IF;
 PERFORM 1 FROM public.biteboss_stores WHERE id=p_store_id AND partnership_status='partnered' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','PARTNER_REQUIRED'); END IF;
 PERFORM 1 FROM public.biteboss_billing_months_v880 WHERE store_id=p_store_id AND billing_month=p_month FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'error','BILL_REQUIRED'); END IF;
 INSERT INTO public.biteboss_billing_receipts_v880(store_id,billing_month,reference,amount_krw,received_on,recorded_by) VALUES(p_store_id,p_month,ref,p_amount,p_received_on,auth.uid()) ON CONFLICT DO NOTHING;
 IF FOUND THEN RETURN jsonb_build_object('ok',true); END IF;
 SELECT * INTO oldrow FROM public.biteboss_billing_receipts_v880 WHERE store_id=p_store_id AND billing_month=p_month AND reference=ref;
 IF oldrow.amount_krw=p_amount AND oldrow.received_on=p_received_on THEN RETURN jsonb_build_object('ok',true,'duplicate',true); END IF;
 RETURN jsonb_build_object('ok',false,'error','REFERENCE_CONFLICT');
END $$;
REVOKE ALL ON FUNCTION public.biteboss_admin_billing_get_v880(uuid,date),public.biteboss_admin_billing_save_v880(uuid,date,bigint,bigint),public.biteboss_admin_billing_receipt_v880(uuid,date,text,bigint,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.biteboss_admin_billing_get_v880(uuid,date),public.biteboss_admin_billing_save_v880(uuid,date,bigint,bigint),public.biteboss_admin_billing_receipt_v880(uuid,date,text,bigint,date) TO authenticated;
COMMIT;
