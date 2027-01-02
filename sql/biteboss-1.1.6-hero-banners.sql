-- BiteBoss 1.1.6: 도전 화면 위쪽의 넘기는 배너. 여러 번 실행해도 됩니다.
begin;
create table if not exists public.biteboss_hero_banners(
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'ad' check (kind in ('goal','ad','own')),
  enabled boolean not null default true,
  sort integer not null default 0,
  headline text not null default '', subline text not null default '',
  image_url text not null default '', storage_path text not null default '',
  link_type text not null default 'none' check (link_type in ('none','area','store','news','url')),
  link jsonb not null default '{}',
  starts_at timestamptz, ends_at timestamptz,
  created_at timestamptz not null default now()
);
-- '다음 목표' 카드도 한 줄로 두어 순서를 바꾸거나 끌 수 있다
create unique index if not exists biteboss_hero_banners_goal_idx on public.biteboss_hero_banners(kind) where kind = 'goal';
insert into public.biteboss_hero_banners(kind) values ('goal') on conflict do nothing;
create table if not exists public.biteboss_hero_banner_days(
  banner_id uuid not null references public.biteboss_hero_banners(id) on delete cascade,
  day date not null, views integer not null default 0, clicks integer not null default 0, primary key (banner_id, day)
);
-- 한 사람을 하루 한 번만 세기 위한 임시 기록. 알아볼 수 없는 값만 두고 다음 날 지운다.
create table if not exists public.biteboss_hero_banner_seen(
  day date not null, banner_id uuid not null references public.biteboss_hero_banners(id) on delete cascade,
  who bytea not null, clicked boolean not null default false, primary key (day, banner_id, who)
);
alter table public.biteboss_hero_banners enable row level security;
alter table public.biteboss_hero_banner_days enable row level security;
alter table public.biteboss_hero_banner_seen enable row level security;
revoke all on public.biteboss_hero_banners, public.biteboss_hero_banner_days, public.biteboss_hero_banner_seen from public, anon, authenticated;

create or replace function public.biteboss_hero_banners_v116() returns jsonb
language sql stable security definer set search_path = pg_catalog, public as $fn$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'kind', b.kind, 'headline', b.headline, 'subline', b.subline, 'image_url', b.image_url,
      'link_type', b.link_type, 'link', b.link) order by b.sort, b.created_at, b.id), '[]'::jsonb)
    from public.biteboss_hero_banners b
   where b.enabled and coalesce(b.starts_at, '-infinity') <= now() and coalesce(b.ends_at, 'infinity') > now()
     and (b.link_type <> 'store' or exists (select 1 from public.biteboss_stores s where s.id::text = b.link->>'store_id' and s.status = 'active'));
$fn$;

-- 배너에 걸린 매장 모음
create or replace function public.biteboss_hero_banner_stores_v116(p_banner_id uuid)
returns table(id uuid, name text, category text, city text, district text, address text, latitude double precision, longitude double precision,
  hours text, photo_url text, partnership_status text, current_boss_nickname text, current_boss_avatar_url text, protected_until timestamptz, has_benefit boolean)
language sql stable security definer set search_path = pg_catalog, public as $fn$
  select s.id, s.name::text, s.category::text, s.city::text, s.district::text, s.address::text, s.latitude::double precision, s.longitude::double precision,
         s.hours::text, s.photo_url::text, s.partnership_status::text,
         case when c.boss_user_id is not null then coalesce(p.nickname, m.username, '보스') end, coalesce(p.avatar_url, ''), c.protected_until, s.id = any(g.ids)
    from public.biteboss_hero_banners b
    cross join lateral (select public.biteboss_benefit_stores_v1077() as ids) g
    join public.biteboss_stores s on s.status = 'active' and s.city = b.link->>'city'
     and (coalesce(b.link->>'district', '') = '' or s.district = b.link->>'district')
     and (coalesce(b.link->>'category', '') = '' or s.category::text = b.link->>'category')
     and (coalesce(b.link->>'only', '') <> 'partner' or s.partnership_status = 'partnered')
     and (coalesce(b.link->>'only', '') <> 'benefit' or s.id = any(g.ids))
    left join public.biteboss_store_control c on c.store_id = s.id
    left join public.biteboss_profiles p on p.user_id = c.boss_user_id
    left join public.biteboss_member_accounts m on m.owner_user_id = c.boss_user_id
   where b.id = p_banner_id and b.link_type = 'area' and b.enabled
     and coalesce(b.starts_at, '-infinity') <= now() and coalesce(b.ends_at, 'infinity') > now()
   order by (s.partnership_status = 'partnered') desc, (c.boss_user_id is not null) desc, s.name limit 300;
$fn$;

create or replace function public.biteboss_hero_banner_hit_v116(p_banner_id uuid, p_click boolean default false) returns boolean
language plpgsql volatile security definer set search_path = pg_catalog, public as $fn$
declare v_day date := (now() at time zone 'Asia/Seoul')::date; v_who bytea; v_new integer; v_click integer := 0;
begin
  if auth.uid() is null or not exists (select 1 from public.biteboss_hero_banners where id = p_banner_id and kind <> 'goal' and enabled) then return false; end if;
  delete from public.biteboss_hero_banner_seen where day < v_day;
  insert into public.biteboss_store_pass_salt(day) values (v_day) on conflict do nothing;
  v_who := sha256(convert_to((select salt from public.biteboss_store_pass_salt where day = v_day) || 'hero' || auth.uid()::text, 'UTF8'));
  insert into public.biteboss_hero_banner_seen(day, banner_id, who) values (v_day, p_banner_id, v_who) on conflict do nothing;
  get diagnostics v_new = row_count;
  if p_click then
    update public.biteboss_hero_banner_seen set clicked = true where day = v_day and banner_id = p_banner_id and who = v_who and not clicked;
    get diagnostics v_click = row_count;
  end if;
  if v_new + v_click > 0 then
    insert into public.biteboss_hero_banner_days as d (banner_id, day, views, clicks) values (p_banner_id, v_day, v_new, v_click)
      on conflict (banner_id, day) do update set views = d.views + excluded.views, clicks = d.clicks + excluded.clicks;
  end if;
  return true;
end $fn$;

revoke all on function public.biteboss_hero_banners_v116(), public.biteboss_hero_banner_stores_v116(uuid), public.biteboss_hero_banner_hit_v116(uuid, boolean) from public, anon, authenticated;
grant execute on function public.biteboss_hero_banners_v116(), public.biteboss_hero_banner_stores_v116(uuid) to anon, authenticated;
grant execute on function public.biteboss_hero_banner_hit_v116(uuid, boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
select '1/2' as "순서", jsonb_array_length(public.biteboss_hero_banners_v116()) as "배너 (처음엔 1)";
