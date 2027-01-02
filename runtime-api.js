(() => {
  "use strict";
  const OFFICIAL_SITE_ORIGIN = "https://biteboss.dasaft.com";

  function createDefaultConfig(){
    return {
      protect_minutes:60,
      reclaim_cooldown_minutes:1440,
      capture_cooldown_minutes:60,
      gps_radius_m:50,
      max_location_accuracy_m:100,
      gps_dwell_seconds:30,
      gps_presence_ping_seconds:10,
      gps_nearby_refresh_distance_m:80,
      gps_nearby_refresh_min_seconds:12,
      gps_nearby_watch_max_accuracy_m:250,
      daily_store_limit:1,
      nearby_radius_m:3000,
      auto_store_import_enabled:true,
      auto_store_import_min_count:10,
      auto_store_import_radius_m:1000,
      feature_ranking:true,
      feature_offers:true,
      home_splash_image_url:"",
      default_profile_image_url:"",
      home_hook_enabled:true,
      home_hook_text:"찍고, 점령하고, 보스가 돼.",
      home_primary_cta:"QR 스캔하기",
      home_secondary_cta:"내 주변 보스 찾기",
      first_capture_guide_enabled:true,
      first_capture_guide_icon:"",
      first_capture_guide_title:"첫 점령 가이드",
      first_capture_guide_body:"가까운 미점령 매장부터 시작해 보세요.",
      first_capture_guide_link_mode:"none",
      first_capture_guide_post_id:"",
      first_capture_guide_link_url:"",
      wait_game_enabled:true,
      wait_game_kind:"mole",
      wait_game_character:"",
      wait_game_bonus:"",
      wait_game_bomb:"",
      wait_game_art:null,
      wait_game_stores:{},
      partner_banners:[],
      ad_public_campaigns:[],
      crew_qr_invite_hours:72,
      crew_qr_max_uses:30,
      crew_max_members:30,
      // Backend takeover-session policy keys remain available because the server RPC reads them.
      // The visible capture countdown is driven by biteboss_presence_ping only,
      // so users never see a timer finish before the server can actually award the store.
      takeover_empty_seconds:120,
      takeover_challenge_seconds:120,
      takeover_retake_seconds:120,
      takeover_hot_seconds:120,
      takeover_grace_seconds:3,
      takeover_cancel_outside_seconds:12,
      hot_store_challenges_24h:5,
      new_player_protection_claims:5
    };
  }

  function createRuntime(cfg){
    let accessTelemetryGeoPromise = null;
    // Web pages can be opened under nested paths (/store/:slug, /news/:slug), so
    // "./file.html" must resolve from the site root on the web. Native builds keep
    // the packaged relative path.
    function appPageHref(path){
      const value = String(path || "").trim();
      if(!value || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("/")) return value;
      let native = false;
      try{
        native = Boolean(window.Capacitor?.isNativePlatform?.()) ||
          (typeof window.Capacitor?.getPlatform === "function" && window.Capacitor.getPlatform() !== "web");
      }catch{}
      return native ? value : `/${value.replace(/^\.\//, "")}`;
    }

    async function ensureRuntimeDependency(name){
      try{
        if(window.BiteBossDeps?.ensure) await window.BiteBossDeps.ensure(name);
        return true;
      }catch(error){
        console.warn(`BiteBoss dependency ${name}:`, error);
        return false;
      }
    }

    function resolveApiBaseUrl(){
      const configured = String(cfg.apiBaseUrl || cfg.publicAppUrl || "").trim();
      if(configured){
        try{
          const candidate = new URL(configured);
          if(candidate.protocol === "https:" || candidate.protocol === "http:") return candidate;
        }catch{}
      }
      if(location.protocol === "https:" || location.protocol === "http:"){
        try{ return new URL(location.origin); }catch{}
      }
      return null;
    }

    function resolveAutoImportApiBaseUrl(){
      const configured = resolveApiBaseUrl();
      if(!configured) return null;

      // Auto-import mutates the shared store catalog. Browser previews must never
      // call a different deployment origin (CORS) or their own preview /api route
      // with potentially different environment settings. On non-canonical web
      // origins we simply skip auto-import and keep showing the existing Supabase
      // store catalog unchanged.
      if(location.protocol === "https:" || location.protocol === "http:"){
        try{
          const publicOrigin = new URL(String(cfg.publicAppUrl || configured.toString())).origin;
          if(location.origin !== publicOrigin) return null;
        }catch{
          return null;
        }
      }
      return configured;
    }

    async function accessTelemetryGeo(){
      if(accessTelemetryGeoPromise) return accessTelemetryGeoPromise;
      accessTelemetryGeoPromise=(async()=>{
        try{
          const apiBase = resolveApiBaseUrl();
          if(!apiBase) return {countryCode:"",regionCode:""};
          const endpoint = new URL("/api/access-context", apiBase).toString();
          const response=await fetch(endpoint,{cache:"no-store",credentials:"same-origin"});
          if(!response.ok) return {countryCode:"",regionCode:""};
          const data=await response.json();
          return {
            countryCode:String(data?.country_code || "").toUpperCase().slice(0,2),
            regionCode:String(data?.region_code || "").toUpperCase().slice(0,32)
          };
        }catch{
          return {countryCode:"",regionCode:""};
        }
      })();
      return accessTelemetryGeoPromise;
    }

    function isMissingRpcError(error){
      const message = String(error?.message || "");
      return message.includes("Could not find the function") || message.includes("PGRST202");
    }
    async function fetchConfigRows(sb){
      return await sb
        .from("biteboss_app_config")
        .select("key,value");
    }
    return Object.freeze({ appPageHref, ensureRuntimeDependency, resolveApiBaseUrl,
      resolveAutoImportApiBaseUrl, accessTelemetryGeo, isMissingRpcError, fetchConfigRows });
  }
  window.BiteBossRuntime = Object.freeze({ OFFICIAL_SITE_ORIGIN, createDefaultConfig, createRuntime });
})();
