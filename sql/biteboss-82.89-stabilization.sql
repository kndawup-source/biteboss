-- =====================================================================
-- BiteBoss 82.89 stabilization migration
-- =====================================================================
-- Data-preserving: this file only ADDS tables, columns, indexes,
-- functions and triggers. It never drops, rewrites or deletes existing
-- store, claim, ranking, crew, photo or menu rows.
--
-- Apply BEFORE (or together with) the 82.89 web deploy:
--   * api/nearby-stores.js fails closed (no Kakao calls) until sections A/B exist.
--   * store-admin.js falls back to the previous client-side sequence until
--     section D exists.
--   * api/sitemap.js falls back to the legacy path until section F exists.
--
-- Sections
--   A. Auto-import cell lock (atomic, per sync cell)
--   B. API rate limits (per user / per hashed IP / service-wide)
--   C. Unique Kakao identity on biteboss_stores (only if no duplicates)
--   D. Store-admin transactional RPCs (photo add/delete, menu add)
--   E. Column guard on biteboss_stores for direct client updates
--   F. Sitemap single-query RPC
--   G. Ad creative event abuse guard
--
-- Rollback (only the objects added here):
--   drop trigger if exists biteboss_stores_guard_v8289 on public.biteboss_stores;
--   drop trigger if exists biteboss_ad_creative_events_guard_v8289 on public.biteboss_ad_creative_events;
--   drop function if exists public.biteboss_stores_guard_v8289();
--   drop function if exists public.biteboss_ad_creative_events_guard_v8289();
--   (tables biteboss_place_import_locks / biteboss_api_rate_limits only hold
--    transient guard data and can be dropped safely.)
-- =====================================================================

begin;

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- A. Auto-import cell lock
-- ---------------------------------------------------------------------
create table if not exists public.biteboss_place_import_locks (
  cell_key text primary key,
  lock_token uuid,
  locked_until timestamptz,
  last_synced_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.biteboss_place_import_locks enable row level security;
revoke all on table public.biteboss_place_import_locks from anon, authenticated;

create or replace function public.biteboss_import_cell_acquire_v8289(
  p_cell_key text,
  p_ttl_minutes integer default 120,
  p_lock_seconds integer default 30
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key text := left(trim(coalesce(p_cell_key,'')), 120);
  v_ttl interval := make_interval(mins => greatest(1, least(coalesce(p_ttl_minutes,120), 1440)));
  v_lock interval := make_interval(secs => greatest(5, least(coalesce(p_lock_seconds,30), 300)));
  v_token uuid := gen_random_uuid();
  v_got uuid;
  v_locked_until timestamptz;
begin
  if v_key = '' then
    return jsonb_build_object('acquired',false,'reason','INVALID_CELL');
  end if;

  -- Respect syncs recorded by the pre-82.89 importer as well.
  perform 1
    from public.biteboss_place_import_cells c
   where c.cell_key = v_key
     and c.last_synced_at >= now() - v_ttl;
  if found then
    return jsonb_build_object('acquired',false,'reason','RECENTLY_SYNCED');
  end if;

  -- Single atomic statement: only one concurrent caller can win the row.
  insert into public.biteboss_place_import_locks as l (cell_key, lock_token, locked_until, updated_at)
  values (v_key, v_token, now() + v_lock, now())
  on conflict (cell_key) do update
     set lock_token = excluded.lock_token,
         locked_until = excluded.locked_until,
         updated_at = now()
   where (l.locked_until is null or l.locked_until < now())
     and (l.last_synced_at is null or l.last_synced_at < now() - v_ttl)
  returning l.lock_token into v_got;

  if v_got = v_token then
    return jsonb_build_object('acquired',true,'token',v_token);
  end if;

  select l.locked_until into v_locked_until
    from public.biteboss_place_import_locks l
   where l.cell_key = v_key;

  if v_locked_until is not null and v_locked_until >= now() then
    return jsonb_build_object('acquired',false,'reason','LOCKED');
  end if;
  return jsonb_build_object('acquired',false,'reason','RECENTLY_SYNCED');
end;
$$;

create or replace function public.biteboss_import_cell_release_v8289(
  p_cell_key text,
  p_token uuid,
  p_synced boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.biteboss_place_import_locks
     set lock_token = null,
         locked_until = null,
         last_synced_at = case when coalesce(p_synced,false) then now() else last_synced_at end,
         updated_at = now()
   where cell_key = left(trim(coalesce(p_cell_key,'')), 120)
     and lock_token = p_token;
  return jsonb_build_object('released', found);
end;
$$;

revoke all on function public.biteboss_import_cell_acquire_v8289(text,integer,integer) from public, anon, authenticated;
revoke all on function public.biteboss_import_cell_release_v8289(text,uuid,boolean) from public, anon, authenticated;
grant execute on function public.biteboss_import_cell_acquire_v8289(text,integer,integer) to service_role;
grant execute on function public.biteboss_import_cell_release_v8289(text,uuid,boolean) to service_role;

-- ---------------------------------------------------------------------
-- B. API rate limits
--    Bucket keys never contain a raw IP (the API sends a salted hash).
-- ---------------------------------------------------------------------
create table if not exists public.biteboss_api_rate_limits (
  bucket_key text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket_key, window_start)
);
create index if not exists biteboss_api_rate_limits_window_idx
  on public.biteboss_api_rate_limits (window_start);

alter table public.biteboss_api_rate_limits enable row level security;
revoke all on table public.biteboss_api_rate_limits from anon, authenticated;

create or replace function public.biteboss_api_rate_check_v8289(p_buckets jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_key text;
  v_window integer;
  v_limit integer;
  v_start timestamptz;
  v_hits integer;
  v_blocked text := null;
begin
  if p_buckets is null or jsonb_typeof(p_buckets) <> 'array'
     or jsonb_array_length(p_buckets) = 0 or jsonb_array_length(p_buckets) > 10 then
    return jsonb_build_object('allowed',false,'blocked_key','INVALID_BUCKETS');
  end if;

  for v_item in select value from jsonb_array_elements(p_buckets) loop
    v_key := left(trim(coalesce(v_item->>'key','')), 200);
    v_window := greatest(1, least(coalesce((v_item->>'window_seconds')::integer, 60), 86400));
    v_limit := greatest(1, coalesce((v_item->>'limit')::integer, 1));
    if v_key = '' then
      v_blocked := coalesce(v_blocked, 'INVALID_BUCKETS');
      continue;
    end if;
    v_start := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);

    insert into public.biteboss_api_rate_limits as r (bucket_key, window_start, hits)
    values (v_key, v_start, 1)
    on conflict (bucket_key, window_start) do update
       set hits = r.hits + 1
    returning r.hits into v_hits;

    if v_hits > v_limit and v_blocked is null then
      v_blocked := v_key;
    end if;
  end loop;

  -- Opportunistic cleanup of expired windows.
  if random() < 0.02 then
    delete from public.biteboss_api_rate_limits where window_start < now() - interval '2 days';
  end if;

  return jsonb_build_object('allowed', v_blocked is null, 'blocked_key', v_blocked);
end;
$$;

revoke all on function public.biteboss_api_rate_check_v8289(jsonb) from public, anon, authenticated;
grant execute on function public.biteboss_api_rate_check_v8289(jsonb) to service_role;

-- ---------------------------------------------------------------------
-- C. Unique Kakao identity (prevents duplicate auto-import rows)
--    The existing importer already relies on on_conflict=provider,provider_place_id,
--    so an equivalent unique index normally exists. Created only when missing
--    AND when no duplicates exist; otherwise a WARNING is raised.
-- ---------------------------------------------------------------------
do $$
declare
  v_has_unique boolean;
begin
  select exists (
    select 1
      from pg_index i
      join pg_class t on t.oid = i.indrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = 'biteboss_stores'
       and i.indisunique
       and i.indpred is null
       and (
         select array_agg(a.attname::text order by a.attname::text)
           from unnest(i.indkey::smallint[]) k(attnum)
           join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
       ) = array['provider','provider_place_id']
  ) into v_has_unique;

  if v_has_unique then
    raise notice 'BiteBoss 82.89: unique (provider, provider_place_id) already present.';
  elsif exists (
    select 1 from public.biteboss_stores
     where provider_place_id is not null
     group by provider, provider_place_id
    having count(*) > 1
  ) then
    raise warning 'BiteBoss 82.89: duplicate (provider, provider_place_id) rows exist. Unique index NOT created. Run verification query F1 and merge manually.';
  else
    create unique index biteboss_stores_provider_place_uidx
      on public.biteboss_stores (provider, provider_place_id);
  end if;
end $$;

-- ---------------------------------------------------------------------
-- D. Store-admin transactional RPCs
--    SECURITY INVOKER: every statement runs under the caller's existing RLS
--    policies, so permissions are exactly those of the previous direct
--    table calls, but the steps now commit or roll back together.
-- ---------------------------------------------------------------------
create or replace function public.biteboss_store_delete_photo_v8289(p_photo_id text)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_store_id public.biteboss_stores.id%type;
  v_image_url text;
  v_storage_path text;
  v_is_cover boolean;
  v_store_photo text;
  v_next_id public.biteboss_store_photos.id%type;
  v_next_url text;
  v_rows integer;
begin
  delete from public.biteboss_store_photos p
   where p.id::text = trim(coalesce(p_photo_id,''))
  returning p.store_id, p.image_url, p.storage_path, coalesce(p.is_cover,false)
       into v_store_id, v_image_url, v_storage_path, v_is_cover;

  if not found then
    return jsonb_build_object('ok',false,'error','NOT_FOUND_OR_FORBIDDEN');
  end if;

  select s.photo_url into v_store_photo from public.biteboss_stores s where s.id = v_store_id;

  if v_is_cover or (v_store_photo is not null and v_store_photo = v_image_url) then
    select p.id, p.image_url into v_next_id, v_next_url
      from public.biteboss_store_photos p
     where p.store_id = v_store_id
     order by p.sort_order nulls last, p.created_at desc
     limit 1;

    if v_next_id is not null then
      update public.biteboss_store_photos
         set is_cover = (id = v_next_id)
       where store_id = v_store_id;
    end if;

    update public.biteboss_stores
       set photo_url = v_next_url,
           updated_at = now()
     where id = v_store_id;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      -- Rolls back the photo delete as well.
      raise exception 'STORE_COVER_SYNC_FORBIDDEN' using errcode = '42501';
    end if;
    v_store_photo := v_next_url;
  end if;

  return jsonb_build_object(
    'ok',true,
    'storage_path',coalesce(v_storage_path,''),
    'store_photo_url',v_store_photo
  );
end;
$$;

create or replace function public.biteboss_store_add_photo_v8289(
  p_store_id text,
  p_image_url text,
  p_storage_path text
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_store_id public.biteboss_stores.id%type;
  v_cover text;
  v_photo_id public.biteboss_store_photos.id%type;
  v_url text := trim(coalesce(p_image_url,''));
  v_rows integer;
begin
  if v_url !~* '^https://' or length(v_url) > 2000 or length(coalesce(p_storage_path,'')) > 500 then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;

  select s.id, s.photo_url into v_store_id, v_cover
    from public.biteboss_stores s
   where s.id::text = trim(coalesce(p_store_id,''));
  if not found then
    return jsonb_build_object('ok',false,'error','STORE_NOT_FOUND');
  end if;

  insert into public.biteboss_store_photos (store_id, image_url, storage_path, caption, is_cover, sort_order)
  values (v_store_id, v_url, nullif(trim(coalesce(p_storage_path,'')),''), '', false, 0)
  returning id into v_photo_id;

  if coalesce(v_cover,'') = '' then
    update public.biteboss_store_photos
       set is_cover = (id = v_photo_id)
     where store_id = v_store_id;

    update public.biteboss_stores
       set photo_url = v_url,
           updated_at = now()
     where id = v_store_id;
    get diagnostics v_rows = row_count;
    if v_rows = 0 then
      raise exception 'STORE_COVER_SYNC_FORBIDDEN' using errcode = '42501';
    end if;
    v_cover := v_url;
  end if;

  return jsonb_build_object('ok',true,'photo_id',v_photo_id,'store_photo_url',v_cover);
end;
$$;

create or replace function public.biteboss_store_add_menu_item_v8289(
  p_store_id text,
  p_name text,
  p_price numeric,
  p_description text,
  p_is_signature boolean
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_store_id public.biteboss_stores.id%type;
  v_menu_id public.biteboss_menu_items.id%type;
  v_name text := trim(coalesce(p_name,''));
begin
  if v_name = '' or length(v_name) > 120
     or (p_price is not null and p_price < 0)
     or length(coalesce(p_description,'')) > 1000 then
    return jsonb_build_object('ok',false,'error','INVALID_INPUT');
  end if;

  select s.id into v_store_id
    from public.biteboss_stores s
   where s.id::text = trim(coalesce(p_store_id,''));
  if not found then
    return jsonb_build_object('ok',false,'error','STORE_NOT_FOUND');
  end if;

  if coalesce(p_is_signature,false) then
    update public.biteboss_menu_items
       set is_signature = false
     where store_id = v_store_id
       and is_signature;
  end if;

  insert into public.biteboss_menu_items (store_id, name, price, description, is_signature, is_active)
  values (v_store_id, v_name, p_price, trim(coalesce(p_description,'')), coalesce(p_is_signature,false), true)
  returning id into v_menu_id;

  if coalesce(p_is_signature,false) and exists (
    select 1 from public.biteboss_menu_items m
     where m.store_id = v_store_id and m.is_signature and m.id <> v_menu_id
  ) then
    -- RLS hid the previous signature row from the reset; never leave two.
    raise exception 'SIGNATURE_RESET_FORBIDDEN' using errcode = '42501';
  end if;

  return jsonb_build_object('ok',true,'menu_id',v_menu_id);
end;
$$;

revoke all on function public.biteboss_store_delete_photo_v8289(text) from public, anon;
revoke all on function public.biteboss_store_add_photo_v8289(text,text,text) from public, anon;
revoke all on function public.biteboss_store_add_menu_item_v8289(text,text,numeric,text,boolean) from public, anon;
grant execute on function public.biteboss_store_delete_photo_v8289(text) to authenticated;
grant execute on function public.biteboss_store_add_photo_v8289(text,text,text) to authenticated;
grant execute on function public.biteboss_store_add_menu_item_v8289(text,text,numeric,text,boolean) to authenticated;

-- One signature menu per store (only when the current data already satisfies it).
do $$
begin
  if exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'biteboss_menu_items_one_signature_uidx') then
    return;
  end if;
  if exists (
    select 1 from public.biteboss_menu_items
     where is_signature
     group by store_id
    having count(*) > 1
  ) then
    raise warning 'BiteBoss 82.89: stores with more than one signature menu exist. Index NOT created. Run verification query F2.';
  else
    create unique index biteboss_menu_items_one_signature_uidx
      on public.biteboss_menu_items (store_id)
      where is_signature;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- E. Column guard for direct client updates of biteboss_stores
--    Applies only when the statement runs directly as the PostgREST
--    'authenticated' / 'anon' role (not inside SECURITY DEFINER RPCs and
--    not for service_role). Protected columns can then only be changed by a
--    super admin session. Store staff keep editing SNS links / cover photo.
-- ---------------------------------------------------------------------
create or replace function public.biteboss_stores_guard_v8289()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_admin boolean := false;
begin
  if current_user not in ('authenticated','anon') then
    return new;
  end if;

  if new.latitude is not distinct from old.latitude
     and new.longitude is not distinct from old.longitude
     and new.status is not distinct from old.status
     and new.partnership_status is not distinct from old.partnership_status
     and new.partnership_label is not distinct from old.partnership_label
     and new.provider is not distinct from old.provider
     and new.provider_place_id is not distinct from old.provider_place_id
     and new.auto_imported is not distinct from old.auto_imported then
    return new;
  end if;

  begin
    v_admin := coalesce((to_jsonb(public.biteboss_admin_session())->>'authenticated')::boolean, false);
  exception when others then
    v_admin := false;
  end;

  if v_admin then
    return new;
  end if;

  raise exception 'STORE_COLUMN_FORBIDDEN' using errcode = '42501';
end;
$$;

drop trigger if exists biteboss_stores_guard_v8289 on public.biteboss_stores;
create trigger biteboss_stores_guard_v8289
  before update on public.biteboss_stores
  for each row execute function public.biteboss_stores_guard_v8289();

-- ---------------------------------------------------------------------
-- F. Sitemap single-query RPC (replaces one HTTP request per store)
--    Created dynamically so it matches the parameter type of the existing
--    biteboss_store_seo_settings(p_store_id) function.
-- ---------------------------------------------------------------------
do $$
declare
  v_arg_type text;
begin
  select format_type(p.proargtypes[0], null)
    into v_arg_type
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'biteboss_store_seo_settings'
     and p.pronargs = 1
   limit 1;

  if v_arg_type is null then
    raise warning 'BiteBoss 82.89: biteboss_store_seo_settings(1 arg) not found; sitemap RPC not created (legacy sitemap path stays active).';
    return;
  end if;

  execute format($f$
    create or replace function public.biteboss_sitemap_stores_v8289(
      p_offset integer default 0,
      p_limit integer default 1000
    ) returns table(id text, slug text, updated_at timestamptz)
    language sql
    security invoker
    set search_path = public
    as $body$
      select s.id::text,
             coalesce(
               nullif(lower(to_jsonb(public.biteboss_store_seo_settings(s.id::%1$s))->>'slug'), ''),
               'store-' || left(replace(s.id::text,'-',''), 8)
             ),
             s.updated_at::timestamptz
        from public.biteboss_stores s
       where s.status = 'active'
         and s.partnership_status = 'partnered'
       order by s.id
      offset greatest(coalesce(p_offset,0), 0)
       limit least(greatest(coalesce(p_limit,1000), 1), 1000)
    $body$
  $f$, v_arg_type);

  execute 'revoke all on function public.biteboss_sitemap_stores_v8289(integer,integer) from public';
  execute 'grant execute on function public.biteboss_sitemap_stores_v8289(integer,integer) to anon, authenticated, service_role';
end $$;

-- ---------------------------------------------------------------------
-- G. Ad creative event abuse guard
--    Works for every version of the tracking RPC because it guards the
--    table itself. Rejected events are silently skipped (the RPC still
--    answers ok), so the client behaviour is unchanged.
--      * requires an authenticated user (Supabase anonymous auth counts)
--      * input length limits
--      * per-user velocity limit and per-day caps per creative/event
--      * click needs a prior impression; visit/capture need a prior
--        impression or click of the same campaign by the same user
-- ---------------------------------------------------------------------
alter table public.biteboss_ad_creative_events
  add column if not exists user_id uuid;

create index if not exists biteboss_ad_creative_events_user_idx
  on public.biteboss_ad_creative_events (user_id, created_at desc);
create index if not exists biteboss_ad_creative_events_user_campaign_idx
  on public.biteboss_ad_creative_events (user_id, campaign_id, event_type, created_at desc);

create or replace function public.biteboss_ad_creative_events_guard_v8289()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cap integer;
begin
  if v_uid is null then
    if coalesce(auth.role(),'') = 'service_role' then
      return new;
    end if;
    return null;
  end if;

  if length(coalesce(new.campaign_id,'')) > 80
     or length(coalesce(new.creative_id,'')) > 120
     or length(coalesce(new.session_key,'')) > 200
     or length(coalesce(new.store_id,'')) > 64
     or length(coalesce(new.placement,'')) > 40 then
    return null;
  end if;

  new.user_id := v_uid;

  if (
    select count(*) from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.created_at > now() - interval '10 minutes'
  ) >= 120 then
    return null;
  end if;

  v_cap := case new.event_type when 'impression' then 30 when 'click' then 10 else 5 end;
  if (
    select count(*) from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.campaign_id = new.campaign_id
       and e.creative_id = new.creative_id
       and e.event_type = new.event_type
       and e.created_at > now() - interval '1 day'
  ) >= v_cap then
    return null;
  end if;

  if new.event_type = 'click' and not exists (
    select 1 from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.campaign_id = new.campaign_id
       and e.creative_id = new.creative_id
       and e.event_type = 'impression'
       and e.created_at > now() - interval '1 day'
  ) then
    return null;
  end if;

  if new.event_type in ('visit','capture') and not exists (
    select 1 from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.campaign_id = new.campaign_id
       and e.event_type in ('impression','click')
       and e.created_at > now() - interval '7 days'
  ) then
    return null;
  end if;

  return new;
end;
$$;

drop trigger if exists biteboss_ad_creative_events_guard_v8289 on public.biteboss_ad_creative_events;
create trigger biteboss_ad_creative_events_guard_v8289
  before insert on public.biteboss_ad_creative_events
  for each row execute function public.biteboss_ad_creative_events_guard_v8289();

commit;
