-- Hashes of business tables before 1.0.2 (checked by migration-checks-1.0.2.sql).
create table public.__snapshot_102 as
select 'receipts' as t, md5(string_agg(to_jsonb(r)::text, '|' order by r.store_id, r.billing_month, r.reference)) as h from public.biteboss_billing_receipts_v880 r
union all select 'adjustments', md5(string_agg(to_jsonb(a)::text, '|' order by a.store_id, a.billing_month, a.reference, a.sequence)) from public.biteboss_billing_receipt_adjustments_v101 a
union all select 'months', md5(string_agg(to_jsonb(m)::text, '|' order by m.store_id, m.billing_month)) from public.biteboss_billing_months_v880 m
union all select 'contracts', md5(string_agg(to_jsonb(c)::text, '|' order by c.store_id)) from public.biteboss_partner_contracts_v860 c
union all select 'benefit_days', md5(string_agg(to_jsonb(b)::text, '|' order by b.store_id, b.redeemed_day)) from public.biteboss_benefit_days_v850 b
union all select 'attribution', md5(string_agg(to_jsonb(a)::text, '|' order by a.id)) from public.biteboss_ad_attribution_events a
union all select 'creative', md5(string_agg(to_jsonb(c)::text, '|' order by c.id)) from public.biteboss_ad_creative_events c
union all select 'detail_daily', md5(string_agg(to_jsonb(d)::text, '|' order by d.store_id, d.observed_day)) from public.biteboss_store_detail_daily_v101 d;
