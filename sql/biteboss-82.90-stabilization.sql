-- BiteBoss 82.90: apply AFTER 82.89 stabilization.
-- No existing rows rewritten; same RPC names and SECURITY INVOKER/RLS.
-- Locks cover calls through these RPCs, not unrelated direct writes.
-- On rollback restore these definitions from 82.89 (sections D and G).
begin;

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
  select p.store_id into v_store_id from public.biteboss_store_photos p
   where p.id::text = trim(coalesce(p_photo_id,''));
  if not found then
    return jsonb_build_object('ok',false,'error','NOT_FOUND_OR_FORBIDDEN');
  end if;
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'STORE_MUTATION_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:store-media:' || v_store_id::text, 0));

  delete from public.biteboss_store_photos p
   where p.id::text = trim(coalesce(p_photo_id,'')) and p.store_id = v_store_id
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
     order by p.sort_order nulls last, p.created_at desc, p.id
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

  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'STORE_MUTATION_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:store-media:' || v_store_id::text, 0));
  -- Re-read after lock: the first request may have created a cover.
  select s.photo_url into v_cover from public.biteboss_stores s where s.id = v_store_id;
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

  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'STORE_MUTATION_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:store-menu:' || v_store_id::text, 0));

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

  -- Serialize the complete check/insert transaction for this user.
  -- A higher isolation level would retain an old snapshot after waiting.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'AD_EVENT_REQUIRES_READ_COMMITTED' using errcode = '40001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('biteboss:ad-user:' || v_uid::text, 0));
  new.user_id := v_uid;
  new.created_at := clock_timestamp();

  if (
    select count(*) from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.created_at > clock_timestamp() - interval '10 minutes'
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
       and e.created_at > clock_timestamp() - interval '1 day'
  ) >= v_cap then
    return null;
  end if;

  if new.event_type = 'click' and not exists (
    select 1 from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.campaign_id = new.campaign_id
       and e.creative_id = new.creative_id
       and e.event_type = 'impression'
       and e.created_at > clock_timestamp() - interval '1 day'
  ) then
    return null;
  end if;

  if new.event_type in ('visit','capture') and not exists (
    select 1 from public.biteboss_ad_creative_events e
     where e.user_id = v_uid
       and e.campaign_id = new.campaign_id
       and e.event_type in ('impression','click')
       and e.created_at > clock_timestamp() - interval '7 days'
  ) then
    return null;
  end if;

  return new;
end;
$$;

-- CREATE OR REPLACE preserves the existing trigger and function privileges.
commit;
