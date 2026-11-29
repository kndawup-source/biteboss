-- =====================================================================
-- MOCK prerequisites for the 82.91, 84.0 - 90.0 and 1.0.1 migrations.
-- NOT the production schema. These stand in for production objects that
-- are not in the repository (store session, admin session with role,
-- legacy offer-pass RPCs, legacy ad tables, game event log, auth.users).
-- Load after mock-supabase-schema.sql.
-- =====================================================================

create table if not exists auth.users (
  id uuid primary key,
  is_anonymous boolean not null default false
);
insert into auth.users (id, is_anonymous)
select ('00000000-0000-0000-0000-0000000000' || x)::uuid, false
  from unnest(array['a1','a2','a4','b1','b2','b9','c1','c2','e1','d1','d2','d3']) x
on conflict do nothing;
insert into auth.users (id, is_anonymous)
select ('00000000-0000-0000-0000-0000000000' || x)::uuid, true
  from unnest(array['f1','f2','f3']) x
on conflict do nothing;
insert into auth.users (id, is_anonymous) values ('00000000-0000-0000-0000-00000000a0a0', false) on conflict do nothing;

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
grant execute on function auth.jwt() to anon, authenticated, service_role;

create table if not exists public.biteboss_app_config (key text primary key, value jsonb);
grant select on public.biteboss_app_config to anon, authenticated;

-- Store session: the store the caller is logged in to (mock: a GUC).
create or replace function public.biteboss_store_session() returns jsonb language sql stable as $$
  select case when nullif(current_setting('mock.store_id', true), '') is null
              then jsonb_build_object('authenticated', false)
              else jsonb_build_object('authenticated', true, 'store_id', current_setting('mock.store_id', true)) end
$$;
-- Admin session with role (86.0 requires role super_admin).
create or replace function public.biteboss_admin_session() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'authenticated', auth.uid() in ('00000000-0000-0000-0000-00000000a0a0'::uuid, '00000000-0000-0000-0000-00000000a0a1'::uuid),
    'role', case when auth.uid() = '00000000-0000-0000-0000-00000000a0a0'::uuid then 'super_admin' else 'operator' end)
$$;
grant execute on function public.biteboss_store_session(), public.biteboss_admin_session() to anon, authenticated;

-- Legacy offer passes (85.0 contract: issue RPC + SECURITY DEFINER redeem RPC).
create table if not exists public.mock_offer_passes (
  token text primary key,
  store_id uuid not null,
  used boolean not null default false
);
create or replace function public.biteboss_create_offer_pass(p_offer_id uuid) returns jsonb
language sql as $$ select jsonb_build_object('ok', true, 'token', 'AAAA0000', 'expires_at', now() + interval '10 minutes') $$;
create or replace function public.biteboss_store_redeem_offer_pass(p_store_id uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.mock_offer_passes%rowtype;
begin
  if current_setting('mock.legacy_raise', true) = '1' then
    -- simulate a partial write followed by an error
    update public.mock_offer_passes set used = true where token = p_token;
    raise exception 'legacy failure';
  end if;
  select * into r from public.mock_offer_passes where token = p_token and store_id = p_store_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'PASS_NOT_FOUND'); end if;
  if r.used then return jsonb_build_object('ok', false, 'error', 'ALREADY_REDEEMED'); end if;
  update public.mock_offer_passes set used = true where token = p_token;
  return jsonb_build_object('ok', true, 'offer_title', 'Free coffee', 'player_name', 'Player One', 'player_role', 'boss');
end $$;
grant execute on function public.biteboss_store_redeem_offer_pass(uuid, text) to authenticated;

-- Legacy ad tables used by biteboss_track_ad_event_v8179 (82.91 guards them).
create table if not exists public.biteboss_ad_events (
  id bigint generated always as identity primary key,
  campaign_id text not null,
  event_type text not null,
  session_key text,
  store_id text,
  placement text,
  user_id uuid,
  created_at timestamptz not null default now()
);
create table if not exists public.biteboss_ad_attribution_events (
  id bigint generated always as identity primary key,
  campaign_id text not null,
  event_type text not null,
  session_key text,
  store_id uuid,
  placement text,
  actor_user_id uuid,
  created_at timestamptz not null default now()
);
create or replace function public.biteboss_player_user_id() returns uuid language sql stable as $$ select auth.uid() $$;
grant execute on function public.biteboss_player_user_id() to anon, authenticated;

-- Game event log (conversion verification source).
create table if not exists public.biteboss_event_logs (
  id bigint generated always as identity primary key,
  store_id uuid,
  user_id uuid,
  event_type text not null,
  payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Partner stores used by the business checks (owner of store 5 is d1).
insert into public.biteboss_stores (id, name, category, city, district, status, partnership_status, owner_user)
values
  ('55555555-5555-5555-5555-555555555555','Business Five','cafe','서울','마포구','active','partnered','00000000-0000-0000-0000-0000000000d1'),
  ('66666666-6666-6666-6666-666666666666','Business Six','restaurant','서울','마포구','active','partnered',null),
  ('77777777-7777-7777-7777-777777777777','Auto Seven','restaurant','서울','마포구','active','unclaimed',null)
on conflict (id) do nothing;
