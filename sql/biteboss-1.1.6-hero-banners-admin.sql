-- BiteBoss 1.1.6 배너 2/2: 어드민 기능. 여러 번 실행해도 됩니다.
begin;
create or replace function public.biteboss_admin_hero_banners_v116() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog, public as $fn$
begin
  perform public.biteboss_admin_require_capability_v8217('admin.full');
  return jsonb_build_object('ok', true,
    'banners', (select coalesce(jsonb_agg(to_jsonb(b) || jsonb_build_object('views', coalesce(d.views, 0), 'clicks', coalesce(d.clicks, 0),
        'store_name', case when b.link_type = 'store' then (select s.name from public.biteboss_stores s where s.id::text = b.link->>'store_id') end)
        order by b.sort, b.created_at, b.id), '[]'::jsonb)
      from public.biteboss_hero_banners b left join lateral (select sum(views) as views, sum(clicks) as clicks from public.biteboss_hero_banner_days where banner_id = b.id) d on true),
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('city', a.city, 'district', a.district, 'stores', a.n) order by a.city, a.n desc, a.district), '[]'::jsonb)
      from (select s.city, coalesce(s.district, '') as district, count(*) as n from public.biteboss_stores s where s.status = 'active' and coalesce(s.city, '') <> '' group by 1, 2) a));
end $fn$;

create or replace function public.biteboss_admin_hero_banner_save_v116(p_id uuid, p_banner jsonb) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v_kind text := coalesce(p_banner->>'kind', 'ad'); v_type text := coalesce(p_banner->>'link_type', 'none'); v_link jsonb := coalesce(p_banner->'link', '{}'::jsonb);
  v_image text := btrim(coalesce(p_banner->>'image_url', '')); v_head text := btrim(coalesce(p_banner->>'headline', '')); v_sub text := btrim(coalesce(p_banner->>'subline', ''));
  v_from timestamptz := nullif(p_banner->>'starts_at', '')::timestamptz; v_to timestamptz := nullif(p_banner->>'ends_at', '')::timestamptz;
begin
  perform public.biteboss_admin_require_capability_v8217('admin.full');
  if p_id is null or v_kind not in ('ad','own') or exists (select 1 from public.biteboss_hero_banners where id = p_id and kind = 'goal') then return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT'); end if;
  if v_image = '' and v_head = '' then return jsonb_build_object('ok', false, 'error', 'EMPTY_BANNER'); end if;
  if char_length(v_head) > 40 or char_length(v_sub) > 60 or char_length(v_image) > 1000 or (v_image <> '' and v_image !~ '^https://') then return jsonb_build_object('ok', false, 'error', 'INVALID_INPUT'); end if;
  if v_to <= v_from then return jsonb_build_object('ok', false, 'error', 'INVALID_PERIOD'); end if;
  v_link := case v_type
    when 'area' then jsonb_build_object('city', btrim(coalesce(v_link->>'city', '')), 'district', btrim(coalesce(v_link->>'district', '')), 'category', coalesce(v_link->>'category', ''),
      'only', case when v_link->>'only' in ('partner','benefit') then v_link->>'only' else '' end)
    when 'store' then jsonb_build_object('store_id', coalesce(v_link->>'store_id', ''))
    when 'news' then jsonb_build_object('post_id', coalesce(v_link->>'post_id', ''))
    when 'url' then jsonb_build_object('url', btrim(coalesce(v_link->>'url', '')))
    when 'none' then '{}'::jsonb end;
  if v_link is null or (v_type = 'area' and v_link->>'city' = '') or (v_type = 'news' and v_link->>'post_id' = '')
     or (v_type = 'store' and not exists (select 1 from public.biteboss_stores where id::text = v_link->>'store_id'))
     or (v_type = 'url' and v_link->>'url' !~ '^https?://[^[:space:]]+$') then return jsonb_build_object('ok', false, 'error', 'INVALID_LINK'); end if;
  insert into public.biteboss_hero_banners as b (id, kind, enabled, sort, headline, subline, image_url, storage_path, link_type, link, starts_at, ends_at)
    values (p_id, v_kind, coalesce((p_banner->>'enabled')::boolean, true), (select coalesce(max(sort), 0) + 1 from public.biteboss_hero_banners),
            v_head, v_sub, v_image, coalesce(p_banner->>'storage_path', ''), v_type, v_link, v_from, v_to)
    on conflict (id) do update set kind = excluded.kind, enabled = excluded.enabled, headline = excluded.headline, subline = excluded.subline, image_url = excluded.image_url,
      storage_path = excluded.storage_path, link_type = excluded.link_type, link = excluded.link, starts_at = excluded.starts_at, ends_at = excluded.ends_at;
  return jsonb_build_object('ok', true);
end $fn$;

-- 순서는 목록 전체를 한 번에 저장한다. p_enabled가 있으면 그 배너 하나를 켜거나 끈다.
create or replace function public.biteboss_admin_hero_banner_order_v116(p_ids uuid[], p_id uuid default null, p_enabled boolean default null) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
begin
  perform public.biteboss_admin_require_capability_v8217('admin.full');
  update public.biteboss_hero_banners b set sort = o.n from unnest(p_ids) with ordinality as o(id, n) where b.id = o.id;
  update public.biteboss_hero_banners set enabled = p_enabled where id = p_id and p_enabled is not null;
  return jsonb_build_object('ok', true);
end $fn$;

create or replace function public.biteboss_admin_hero_banner_delete_v116(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
begin
  perform public.biteboss_admin_require_capability_v8217('admin.full');
  delete from public.biteboss_hero_banners where id = p_id and kind <> 'goal';
  return jsonb_build_object('ok', found);
end $fn$;

revoke all on function public.biteboss_admin_hero_banners_v116(), public.biteboss_admin_hero_banner_save_v116(uuid, jsonb), public.biteboss_admin_hero_banner_order_v116(uuid[], uuid, boolean), public.biteboss_admin_hero_banner_delete_v116(uuid) from public, anon, authenticated;
grant execute on function public.biteboss_admin_hero_banners_v116(), public.biteboss_admin_hero_banner_save_v116(uuid, jsonb), public.biteboss_admin_hero_banner_order_v116(uuid[], uuid, boolean), public.biteboss_admin_hero_banner_delete_v116(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
select '2/2' as "순서", count(*) as "배너 기능 (7)" from pg_proc where pronamespace = 'public'::regnamespace and proname ~ '^biteboss_(admin_)?hero_banner.*_v116$';
