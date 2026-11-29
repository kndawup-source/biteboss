-- MOCK production state before 1.0.1 (after 82.91 and 84.0 - 90.0).
-- Inserted directly, as the 1.0.0 functions would have left it.
insert into public.biteboss_app_config (key, value)
values ('store_plans', '[{"store_id":"55555555-5555-5555-5555-555555555555","plan":"pro"}]')
on conflict (key) do update set value = excluded.value;

-- Store-detail raw rows (no is_anonymous column yet).
insert into public.biteboss_store_detail_days_v840 (store_id, user_id, observed_day)
select '55555555-5555-5555-5555-555555555555'::uuid, u::uuid, d
  from (values
    ('00000000-0000-0000-0000-0000000000d1', (now() at time zone 'Asia/Seoul')::date - 1),
    ('00000000-0000-0000-0000-0000000000d1', (now() at time zone 'Asia/Seoul')::date - 2),
    ('00000000-0000-0000-0000-0000000000d2', (now() at time zone 'Asia/Seoul')::date - 1),
    ('00000000-0000-0000-0000-0000000000f1', (now() at time zone 'Asia/Seoul')::date - 1),
    ('00000000-0000-0000-0000-0000000000f1', (now() at time zone 'Asia/Seoul')::date - 2),
    -- older than the 180-day retention period
    ('00000000-0000-0000-0000-0000000000d3', (now() at time zone 'Asia/Seoul')::date - 200),
    ('00000000-0000-0000-0000-0000000000d1', (now() at time zone 'Asia/Seoul')::date - 200),
    ('00000000-0000-0000-0000-0000000000d1', (now() at time zone 'Asia/Seoul')::date - 201)
  ) v(u, d);

-- Offer passes (legacy store).
insert into public.mock_offer_passes (token, store_id) values
  ('AAAA0001','55555555-5555-5555-5555-555555555555'),
  ('AAAA0002','55555555-5555-5555-5555-555555555555'),
  ('AAAA0003','55555555-5555-5555-5555-555555555555'),
  ('AAAA0004','55555555-5555-5555-5555-555555555555'),
  ('AAAA0005','55555555-5555-5555-5555-555555555555'),
  ('BBBB0001','66666666-6666-6666-6666-666666666666');
insert into public.biteboss_benefit_days_v850 (store_id, redeemed_day, confirmed_redemptions)
values ('55555555-5555-5555-5555-555555555555', (now() at time zone 'Asia/Seoul')::date - 3, 4);

-- Billing (store 5, current month): billed 100,000 / receipt 60,000.
insert into public.biteboss_billing_months_v880 (store_id, billing_month, billed_krw, updated_by)
values ('55555555-5555-5555-5555-555555555555', date_trunc('month', now() at time zone 'Asia/Seoul')::date, 100000, '00000000-0000-0000-0000-00000000a0a0');
insert into public.biteboss_billing_receipts_v880 (store_id, billing_month, reference, amount_krw, received_on, recorded_by)
values ('55555555-5555-5555-5555-555555555555', date_trunc('month', now() at time zone 'Asia/Seoul')::date, 'TX-1', 60000, (now() at time zone 'Asia/Seoul')::date, '00000000-0000-0000-0000-00000000a0a0'),
       ('55555555-5555-5555-5555-555555555555', date_trunc('month', now() at time zone 'Asia/Seoul')::date, 'TX-2', 10000, (now() at time zone 'Asia/Seoul')::date, '00000000-0000-0000-0000-00000000a0a0');
insert into public.biteboss_partner_contracts_v860 (store_id, product, starts_on, ends_on, monthly_krw, state, updated_by)
values ('55555555-5555-5555-5555-555555555555','pro', current_date - 10, current_date + 20, 100000, 'signed', '00000000-0000-0000-0000-00000000a0a0');

-- Existing ad history (must be preserved).
insert into public.biteboss_ad_events (campaign_id, event_type, session_key, store_id, user_id, created_at)
values ('legacy-c', 'impression', 'legacy-session-key', null, '00000000-0000-0000-0000-0000000000d1', now() - interval '20 days');
insert into public.biteboss_ad_attribution_events (campaign_id, event_type, session_key, store_id, actor_user_id, created_at)
values ('legacy-c', 'visit', 'free-form', '55555555-5555-5555-5555-555555555555', '00000000-0000-0000-0000-0000000000d1', now() - interval '20 days');

create table public.__snapshot_101 as
select 'receipts' as t, md5(string_agg(to_jsonb(r)::text, '|' order by r.reference)) as h from public.biteboss_billing_receipts_v880 r
union all select 'months', md5(string_agg(to_jsonb(m)::text, '|' order by m.store_id, m.billing_month)) from public.biteboss_billing_months_v880 m
union all select 'contracts', md5(string_agg(to_jsonb(c)::text, '|' order by c.store_id)) from public.biteboss_partner_contracts_v860 c
union all select 'benefit_days', md5(string_agg(to_jsonb(b)::text, '|' order by b.store_id, b.redeemed_day)) from public.biteboss_benefit_days_v850 b
union all select 'ad_events', md5(string_agg(to_jsonb(e)::text, '|' order by e.id)) from public.biteboss_ad_events e
union all select 'attribution', md5(string_agg(to_jsonb(a)::text, '|' order by a.id)) from public.biteboss_ad_attribution_events a
union all select 'detail_raw', md5(string_agg(d.store_id::text || d.user_id::text || d.observed_day::text, '|' order by d.store_id, d.user_id, d.observed_day)) from public.biteboss_store_detail_days_v840 d;
