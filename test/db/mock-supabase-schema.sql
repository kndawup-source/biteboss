-- =====================================================================
-- MOCK schema for local migration tests ONLY.
-- This is NOT the production BiteBoss schema (which is not in the repo).
-- It recreates the minimum Supabase surface (roles, auth.uid/auth.role,
-- RLS) and the BiteBoss columns the client code reads/writes, so the 82.89
-- migration can be executed and its behaviour checked on PostgreSQL 16.
-- =====================================================================
create extension if not exists pgcrypto;

do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create or replace function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claim.role', true), '')
$$;
grant usage on schema auth, public to anon, authenticated, service_role;
grant execute on all functions in schema auth to anon, authenticated, service_role;

create table public.biteboss_stores (
  id uuid primary key default gen_random_uuid(),
  name text, brand_name text default '', category text, city text, district text, address text,
  latitude double precision, longitude double precision, hours text default '', phone text default '',
  notice text default '', photo_url text, status text default 'active',
  partnership_status text default 'unclaimed', partnership_label text default '',
  provider text, provider_place_id text, source_url text, auto_imported boolean default false,
  website_url text, instagram_url text, youtube_url text, tiktok_url text, naver_blog_url text,
  owner_user uuid, editor_user uuid,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create table public.biteboss_store_photos (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.biteboss_stores(id),
  image_url text, storage_path text, caption text default '', is_cover boolean default false,
  sort_order integer default 0, created_at timestamptz default now()
);
create table public.biteboss_menu_items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.biteboss_stores(id),
  name text, price integer, description text, is_signature boolean default false,
  is_active boolean default true, sort_order integer default 0, created_at timestamptz default now()
);
create table public.biteboss_place_import_cells (
  cell_key text primary key, provider text, latitude double precision, longitude double precision,
  radius_m integer, imported_count integer, last_synced_at timestamptz
);

-- Mock admin session: the fixed admin uid below is a super admin.
create or replace function public.biteboss_admin_session() returns jsonb language sql stable as $$
  select jsonb_build_object('authenticated', auth.uid() = '00000000-0000-0000-0000-00000000a0a0'::uuid)
$$;
grant execute on function public.biteboss_admin_session() to anon, authenticated;

create or replace function public.biteboss_store_seo_settings(p_store_id uuid) returns jsonb language sql stable as $$
  select case when s.name like 'Custom%' then jsonb_build_object('slug','custom-' || left(s.id::text,4))
              else jsonb_build_object('slug','store-' || left(replace(s.id::text,'-',''),8)) end
    from public.biteboss_stores s where s.id = p_store_id
$$;
grant execute on function public.biteboss_store_seo_settings(uuid) to anon, authenticated;

-- Mock RLS: owner_user manages the store; editor_user may manage photos only.
alter table public.biteboss_stores enable row level security;
alter table public.biteboss_store_photos enable row level security;
alter table public.biteboss_menu_items enable row level security;
create policy stores_read on public.biteboss_stores for select using (true);
create policy stores_update on public.biteboss_stores for update
  using (owner_user = auth.uid() or (public.biteboss_admin_session()->>'authenticated')::boolean)
  with check (owner_user = auth.uid() or (public.biteboss_admin_session()->>'authenticated')::boolean);
create policy photos_all on public.biteboss_store_photos for all
  using (exists (select 1 from public.biteboss_stores s where s.id = store_id and auth.uid() in (s.owner_user, s.editor_user)))
  with check (exists (select 1 from public.biteboss_stores s where s.id = store_id and auth.uid() in (s.owner_user, s.editor_user)));
create policy menu_all on public.biteboss_menu_items for all
  using (exists (select 1 from public.biteboss_stores s where s.id = store_id and s.owner_user = auth.uid()))
  with check (exists (select 1 from public.biteboss_stores s where s.id = store_id and s.owner_user = auth.uid()));
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
