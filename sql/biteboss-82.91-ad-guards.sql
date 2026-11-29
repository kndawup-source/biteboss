-- Archive of the SQL already applied to production; not a new 83.0 migration.
BEGIN;
CREATE INDEX IF NOT EXISTS biteboss_ad_events_user_time_v8291_idx
ON public.biteboss_ad_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS biteboss_ad_events_user_campaign_v8291_idx
ON public.biteboss_ad_events (user_id, campaign_id, event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS biteboss_ad_attr_actor_time_v8291_idx
ON public.biteboss_ad_attribution_events (actor_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS biteboss_ad_attr_actor_campaign_v8291_idx
ON public.biteboss_ad_attribution_events (actor_user_id, campaign_id, event_type, created_at DESC);

CREATE OR REPLACE FUNCTION public.biteboss_ad_events_guard_v8291()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_cap integer;
BEGIN
    IF v_uid IS NULL THEN
        IF coalesce(auth.role(), '') = 'service_role' THEN RETURN NEW; END IF;
        RETURN NULL;
    END IF;
    IF NEW.campaign_id IS NULL
       OR NEW.event_type IS NULL
       OR NEW.event_type NOT IN ('impression', 'click')
       OR length(trim(coalesce(NEW.session_key, ''))) < 8
       OR length(coalesce(NEW.session_key, '')) > 64
    THEN RETURN NULL; END IF;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'AD_EVENT_REQUIRES_READ_COMMITTED' USING errcode = '40001';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('biteboss:ad-legacy-user:' || v_uid::text, 0)
    );
    NEW.user_id := v_uid;
    NEW.created_at := clock_timestamp();
    IF (SELECT count(*) FROM public.biteboss_ad_events e
        WHERE e.user_id = v_uid
          AND e.created_at > clock_timestamp() - interval '10 minutes') >= 120
    THEN RETURN NULL; END IF;
    v_cap := CASE NEW.event_type WHEN 'impression' THEN 30 WHEN 'click' THEN 10 END;
    IF (SELECT count(*) FROM public.biteboss_ad_events e
        WHERE e.user_id = v_uid AND e.campaign_id = NEW.campaign_id
          AND e.event_type = NEW.event_type
          AND e.created_at > clock_timestamp() - interval '1 day') >= v_cap
    THEN RETURN NULL; END IF;
    RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS biteboss_ad_events_guard_v8291 ON public.biteboss_ad_events;
CREATE TRIGGER biteboss_ad_events_guard_v8291 BEFORE INSERT ON public.biteboss_ad_events
FOR EACH ROW EXECUTE FUNCTION public.biteboss_ad_events_guard_v8291();

CREATE OR REPLACE FUNCTION public.biteboss_ad_attr_guard_v8291()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_uid uuid := auth.uid();
    v_actor uuid;
    v_cap integer;
BEGIN
    IF v_uid IS NULL THEN
        IF coalesce(auth.role(), '') = 'service_role' THEN RETURN NEW; END IF;
        RETURN NULL;
    END IF;
    v_actor := public.biteboss_player_user_id();
    IF v_actor IS NULL THEN RETURN NULL; END IF;
    IF NEW.campaign_id IS NULL OR NEW.event_type IS NULL
       OR NEW.event_type NOT IN ('impression', 'click', 'visit', 'capture')
       OR length(coalesce(NEW.session_key, '')) > 200
       OR length(coalesce(NEW.placement, '')) > 40
    THEN RETURN NULL; END IF;
    IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'AD_EVENT_REQUIRES_READ_COMMITTED' USING errcode = '40001';
    END IF;
    IF NEW.event_type IN ('impression', 'click') AND NEW.session_key IS NOT NULL THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
            'biteboss:ad-attr-session:' || NEW.campaign_id::text || ':' || NEW.event_type || ':' ||
            NEW.session_key || ':' || coalesce(NEW.store_id::text, ''), 0));
        IF EXISTS (SELECT 1 FROM public.biteboss_ad_attribution_events e
            WHERE e.campaign_id = NEW.campaign_id AND e.event_type = NEW.event_type
              AND e.session_key = NEW.session_key AND e.store_id IS NOT DISTINCT FROM NEW.store_id)
        THEN RETURN NULL; END IF;
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('biteboss:ad-attr-actor:' || v_actor::text, 0));
    NEW.actor_user_id := v_actor;
    NEW.created_at := clock_timestamp();
    IF (SELECT count(*) FROM public.biteboss_ad_attribution_events e
        WHERE e.actor_user_id = v_actor
          AND e.created_at > clock_timestamp() - interval '10 minutes') >= 120
    THEN RETURN NULL; END IF;
    v_cap := CASE NEW.event_type WHEN 'impression' THEN 30 WHEN 'click' THEN 10 ELSE 5 END;
    IF (SELECT count(*) FROM public.biteboss_ad_attribution_events e
        WHERE e.actor_user_id = v_actor AND e.campaign_id = NEW.campaign_id
          AND e.event_type = NEW.event_type
          AND e.created_at > clock_timestamp() - interval '1 day') >= v_cap
    THEN RETURN NULL; END IF;
    RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS biteboss_ad_attr_guard_v8291 ON public.biteboss_ad_attribution_events;
CREATE TRIGGER biteboss_ad_attr_guard_v8291 BEFORE INSERT ON public.biteboss_ad_attribution_events
FOR EACH ROW EXECUTE FUNCTION public.biteboss_ad_attr_guard_v8291();
REVOKE ALL ON FUNCTION public.biteboss_ad_events_guard_v8291() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.biteboss_ad_attr_guard_v8291() FROM PUBLIC, anon, authenticated;
COMMIT;
