(() => {
  "use strict";

  // Domain module. Shared dependencies are injected by app.js through
  // live accessors; private state belongs to this module.
  function createStoreDiscovery(bridge){
    let nearbyWatchId = null;

    let nearbyRefreshBusy = false;

    const autoImportAttempts = new Map();

    function shouldRefreshNearbyStores(pos){
      if(!pos?.coords) return false;

      const lat = Number(pos.coords.latitude);
      const lng = Number(pos.coords.longitude);
      if(!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

      const accuracy = Number(pos.coords.accuracy || 0);
      const maxAccuracy = Math.max(
        50,
        Number(bridge.config.gps_nearby_watch_max_accuracy_m || 250)
      );
      if(accuracy && accuracy > maxAccuracy) return false;

      if(!bridge.nearbyLastRefreshPosition?.coords) return true;

      const moved = haversineMeters(
        lat,
        lng,
        Number(bridge.nearbyLastRefreshPosition.coords.latitude),
        Number(bridge.nearbyLastRefreshPosition.coords.longitude)
      );

      const minDistance = Math.max(
        20,
        Number(bridge.config.gps_nearby_refresh_distance_m || 80)
      );
      const minSeconds = Math.max(
        5,
        Number(bridge.config.gps_nearby_refresh_min_seconds || 12)
      );
      const elapsed = Date.now() - Number(bridge.nearbyLastRefreshAt || 0);

      return moved >= minDistance && elapsed >= minSeconds * 1000;
    }

    async function refreshStoresForPosition(pos, { force=false } = {}){
      if(!pos?.coords || nearbyRefreshBusy) return false;
      if(!force && !shouldRefreshNearbyStores(pos)) return false;

      nearbyRefreshBusy = true;
      try{
        bridge.lastPosition = pos;
        await loadStores();
        bridge.nearbyLastRefreshPosition = pos;
        bridge.nearbyLastRefreshAt = Date.now();

        const input = (0, bridge.$)("#storeSearch");
        if(String(input?.value || "").trim()){
          await searchStores();
        }
        return true;
      }catch(error){
        console.warn("BiteBoss live nearby refresh:", error);
        return false;
      }finally{
        nearbyRefreshBusy = false;
      }
    }

    function startNearbyLocationWatch(){
      if(nearbyWatchId !== null || !bridge.locationConsent.has()) return;
      if(!navigator.geolocation?.watchPosition) return;

      try{
        nearbyWatchId = navigator.geolocation.watchPosition(
          position => {
            const hadLocation = Boolean(bridge.lastPosition?.coords);
            bridge.lastPosition = position;
            (0, bridge.updateStoreDetailUserLocation)(position);
            if(!hadLocation && (0, bridge.$)("#page-stores")?.classList.contains("active")){
              bridge.gamePulseLoadedAt = 0;
              void (0, bridge.loadGamePulse)(true);
            }
            // Runs after a list refresh so that stores around the new place are known.
            void refreshStoresForPosition(position).then(() => bridge.notePasses(position));
          },
          error => {
            if(error?.code !== 1){
              console.warn("BiteBoss location watch:", error);
            }
          },
          {
            enableHighAccuracy:true,
            maximumAge:5000,
            timeout:15000
          }
        );
      }catch(error){
        console.warn("BiteBoss location watch start:", error);
      }
    }

    function stopNearbyLocationWatch(){
      if(nearbyWatchId === null) return;
      try{
        navigator.geolocation?.clearWatch?.(nearbyWatchId);
      }catch{}
      nearbyWatchId = null;
    }

    function latestProtectionUntil(...values){
      let latestValue = null;
      let latestTime = 0;
      values.forEach(value => {
        const raw = String(value || "").trim();
        if(!raw) return;
        const time = new Date(raw).getTime();
        if(Number.isFinite(time) && time > latestTime){
          latestTime = time;
          latestValue = raw;
        }
      });
      return latestValue;
    }

    async function applyReclaimProtectionOverlay(list){
      const source = Array.isArray(list) ? list : [];
      const ids = [...new Set(source.map(store => String(store?.id || "").trim()).filter(Boolean))];
      if(!ids.length || !window.sb) return source;

      const { data, error } = await sb.rpc("biteboss_reclaim_protection_states_v8277", {
        p_store_ids:ids
      });

      if(error){
        if(!String(error?.message || "").includes("biteboss_reclaim_protection_states_v8277")){
          console.warn("BiteBoss reclaim protection:", error);
        }
        return source;
      }

      const protectionByStore = new Map(
        (Array.isArray(data) ? data : [])
          .filter(row => row?.store_id && row?.protected_until)
          .map(row => [String(row.store_id), String(row.protected_until)])
      );

      source.forEach(store => {
        const protectedUntil = protectionByStore.get(String(store?.id || ""));
        if(!protectedUntil) return;
        store.protected_until = latestProtectionUntil(store.protected_until, protectedUntil);
        const roleState = bridge.storeRoleMap.get(String(store.id));
        if(roleState){
          roleState.protected_until = latestProtectionUntil(roleState.protected_until, protectedUntil);
        }
      });

      return source;
    }

    async function loadStoreRoles(list){
      const ids = [...new Set(
        (Array.isArray(list) ? list : [])
          .map(store => String(store?.id || "").trim())
          .filter(Boolean)
      )];

      if(!ids.length || !bridge.playerSession?.authenticated){
        bridge.storeRoleMap.clear();
        return;
      }

      const { data, error } = await sb.rpc("biteboss_my_store_roles", {
        p_store_ids:ids
      });

      if(error){
        console.warn("BiteBoss store roles:", error);
        return;
      }

      ids.forEach(id => bridge.storeRoleMap.delete(id));

      (Array.isArray(data) ? data : []).forEach(row => {
        if(!row?.store_id) return;
        const storeId=String(row.store_id);
        bridge.storeRoleMap.set(storeId, row);
        if(row.is_my_boss_store || row.my_role === "boss") bridge.locallyOwnedStoreIds.set(storeId,Date.now());
      });
      (0, bridge.reconcileTakeoverOwnership)();
    }

    function renderBaseStoreList(options = {}){
      const keyword = String((0, bridge.$)("#storeSearch")?.value || "").trim();
      if(keyword || (0, bridge.storeCollectionOpen)()) return false;
      (0, bridge.renderStores)(bridge.stores, options);
      return true;
    }

    // Without a user position there is no distance, whatever the RPC returns.
    function dropUnknownDistances(rows){
      if(!bridge.lastPosition) rows.forEach(row => { if(row) row.distance_m = null; });
      return rows;
    }

    // The nearby list stops at the closest rows and the list without a position at
    // the newest, so taken stores are loaded on their own and never look empty.
    async function withHeldStores(rows, request = heldStoresRequest()){
      const at = bridge.lastPosition?.coords;
      let result;
      try{ result = await request; }
      catch(error){ result = { error }; }
      if(result.error || !Array.isArray(result.data)){
        if(result.error) console.warn("BiteBoss held stores:", result.error);
        return rows;
      }
      const radius = Number(bridge.config.nearby_radius_m || 3000);
      const known = new Set(rows.map(store => String(store.id)));
      const held = result.data.filter(store => !known.has(String(store.id)));
      held.forEach(store => { store.is_far = Boolean(at && Number(store.distance_m) > radius); });
      return at ? [...rows, ...held] : [...held, ...rows];
    }

    function heldStoresRequest(){
      const at = bridge.lastPosition?.coords;
      return Promise.resolve(sb.rpc("biteboss_held_stores_v112", { p_lat:at?.latitude ?? null, p_lng:at?.longitude ?? null })).catch(error => ({ error }));
    }

    // Store rows come without their benefits, so the stores that offer one are asked for on their own.
    let benefitStores = new Set(), benefitsAt = 0;
    async function loadBenefitStores(){
      if(Date.now() - benefitsAt < 60000) return;
      try{
        const { data, error } = await sb.rpc("biteboss_benefit_stores_v1077");
        if(error) throw error;
        benefitStores = new Set((Array.isArray(data) ? data : []).map(String));
        benefitsAt = Date.now();
      }catch(error){ console.warn("BiteBoss benefit stores:", error); }
    }
    function markBenefits(rows){
      rows.forEach(row => { if(row) row.has_benefit = benefitStores.has(String(row.id)); });
      return rows;
    }

    // A store with a benefit but no boss may be in neither list; it still belongs on the map and under "혜택".
    async function withBenefitStores(rows){
      const known = new Set(rows.map(store => String(store.id)));
      const missing = [...benefitStores].filter(id => !known.has(id)).slice(0, 100);
      if(!missing.length) return rows;
      let result;
      try{
        result = await sb.from("biteboss_stores")
          .select("id,name,category,city,district,address,latitude,longitude,photo_url,hours,partnership_status")
          .in("id", missing).eq("status", "active");
      }catch(error){ result = { error }; }
      if(result.error || !Array.isArray(result.data)){
        if(result.error) console.warn("BiteBoss benefit store rows:", result.error);
        return rows;
      }
      const at = bridge.lastPosition?.coords, radius = Number(bridge.config.nearby_radius_m || 3000);
      result.data.forEach(store => {
        const spot = at && normalizeStoreCoordinates(store);
        store.distance_m = spot ? Math.round(haversineMeters(at.latitude, at.longitude, spot.latitude, spot.longitude)) : null;
        store.is_far = Boolean(at && !(store.distance_m <= radius && spot));
      });
      return [...rows, ...result.data];
    }

    // The v1088 call answers the same and notes that a member's location was used, as the law asks.
    let noteless = false;
    async function nearbyStores(){
      const args = { p_lat:bridge.lastPosition.coords.latitude, p_lng:bridge.lastPosition.coords.longitude,
        p_radius_m:Number(bridge.config.nearby_radius_m || 3000), p_limit:bridge.NEARBY_STORE_FETCH_LIMIT };
      if(!noteless){
        const noted = await sb.rpc("biteboss_nearby_stores_v1088", args);
        if(!noted.error && Array.isArray(noted.data)) return noted;
        noteless = true;
      }
      return sb.rpc("biteboss_nearby_stores_v631", args);
    }

    async function loadStores(){
      let result;
      const held = heldStoresRequest(), benefits = loadBenefitStores();

      if(bridge.lastPosition){
        result = await nearbyStores();
      }else{
        result = await sb.rpc("biteboss_list_stores_v631", { p_limit:100 });
      }

      if(result.error){
        console.warn(result.error);
        (0, bridge.toast)("매장 정보를 불러오지 못했습니다.");
        (0, bridge.setRetryState)("#storeList", "매장 정보를 불러오지 못했습니다.", async () => {
          await loadStores();
        });
        return;
      }

      const listed = await withHeldStores(Array.isArray(result.data) ? result.data : [], held);
      await benefits;
      bridge.stores = dropUnknownDistances(await withBenefitStores(listed));
      markBenefits(bridge.stores);
      bridge.storesLoaded = true;
      sortNearbyStores(bridge.stores);

      // Fast first paint: show the nearby RPC result immediately.
      renderBaseStoreList({ resetPage:true });
      (0, bridge.renderHomeNearbyBosses)();

      // The partner banner may have painted before stores were available.
      // Repaint now that the canonical store rows (including photo_url) are loaded.
      (0, bridge.paintImmediatePartnerBanner)();

      const autoImportEnabled = bridge.config.auto_store_import_enabled !== false &&
        String(bridge.config.auto_store_import_enabled).toLowerCase() !== "false";

      const roleTask = loadStoreRoles(bridge.stores)
        .then(async () => {
          await applyReclaimProtectionOverlay(bridge.stores);
          sortNearbyStores(bridge.stores);
          renderBaseStoreList({ patch:true });
          void (0, bridge.loadGamePulse)(false);
          void (0, bridge.pingAccessTelemetry)();
        })
        .catch(error => console.warn("BiteBoss store roles:", error));

      const importTask = (bridge.lastPosition && autoImportEnabled)
        ? syncNearbyAutoStores(bridge.lastPosition).catch(error => {
            console.warn("BiteBoss auto store import:", error);
            return null;
          })
        : Promise.resolve(null);

      const sync = await importTask;
      if(sync?.ok && bridge.lastPosition){
        const refreshed = await nearbyStores();

        if(!refreshed.error){
          const nextStores = Array.isArray(refreshed.data) ? await withBenefitStores(await withHeldStores(refreshed.data)) : bridge.stores;
          const beforeIds = bridge.stores.map(store => String(store.id)).join("|");
          const afterIds = nextStores.map(store => String(store.id)).join("|");
          bridge.stores = markBenefits(nextStores);
          await applyReclaimProtectionOverlay(bridge.stores);
          await loadStoreRoles(bridge.stores);
          await applyReclaimProtectionOverlay(bridge.stores);
          void (0, bridge.pingAccessTelemetry)();
          sortNearbyStores(bridge.stores);

          if(beforeIds === afterIds){
            renderBaseStoreList({ patch:true });
          }else{
            renderBaseStoreList({ resetPage:true });
          }
          (0, bridge.renderHomeNearbyBosses)();
          (0, bridge.paintImmediatePartnerBanner)();
        }else{
          console.warn("BiteBoss nearby refresh:", refreshed.error);
        }
      }

      await roleTask;
    }

    const AUTO_IMPORT_RADIUS_BUCKETS_M = Object.freeze([300, 500, 1000, 2000]);

    function normalizeAutoImportRadius(value){
      const requested = Math.round(Number(value));
      const bounded = Number.isFinite(requested) ? Math.max(300, Math.min(2000, requested)) : 1000;
      return AUTO_IMPORT_RADIUS_BUCKETS_M.find(bucket => bucket >= bounded) || 2000;
    }

    function autoImportAttemptKey(pos, radius){
      const lat = Number(pos?.coords?.latitude);
      const lng = Number(pos?.coords?.longitude);
      if(!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
      return `${lat.toFixed(3)}:${lng.toFixed(3)}:${radius}`;
    }

    function shouldAttemptAutoImport(pos, radius){
      const key = autoImportAttemptKey(pos, radius);
      if(!key) return false;
      const now = Date.now();
      const last = Number(autoImportAttempts.get(key) || 0);
      if(now - last < bridge.RUNTIME.autoImportRetryMs) return false;
      autoImportAttempts.set(key, now);

      // Bound the small in-memory cache for long driving sessions.
      if(autoImportAttempts.size > bridge.RUNTIME.autoImportCacheLimit){
        const oldest = [...autoImportAttempts.entries()].sort((a,b) => a[1] - b[1]).slice(0, autoImportAttempts.size - bridge.RUNTIME.autoImportCacheLimit);
        oldest.forEach(([oldKey]) => autoImportAttempts.delete(oldKey));
      }
      return true;
    }

    async function syncNearbyAutoStores(pos){
      if(!pos?.coords) return null;

      try{
        const { data:sessionData } = await sb.auth.getSession();
        const accessToken = sessionData?.session?.access_token;
        if(!accessToken) return null;

        const lat = Number(pos.coords.latitude);
        const lng = Number(pos.coords.longitude);
        const radius = normalizeAutoImportRadius(bridge.config.auto_store_import_radius_m || 1000);

        if(!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        if(!shouldAttemptAutoImport(pos, radius)) return null;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), bridge.RUNTIME.apiTimeoutMs);

        try{
          const apiBase = (0, bridge.resolveAutoImportApiBaseUrl)();

          // Native packaged origins cannot host /api routes.
          // Without a configured HTTPS API, only auto-import is skipped.
          if(!apiBase) return null;

          const url = new URL("/api/nearby-stores", apiBase);
          url.searchParams.set("lat", String(lat));
          url.searchParams.set("lng", String(lng));
          url.searchParams.set("radius", String(radius));

          const response = await fetch(url, {
            method:"GET",
            headers:{
              "Accept":"application/json",
              "Authorization":`Bearer ${accessToken}`
            },
            cache:"no-store",
            signal:controller.signal
          });

          if(!response.ok){
            const message = await response.text().catch(() => "");
            console.warn("BiteBoss auto store import:", response.status, message);
            return null;
          }

          const payload = await response.json();
          if(payload?.error){
            console.warn("BiteBoss auto store import:", payload.error, payload.detail || "");
            return null;
          }
          return payload && typeof payload === "object" ? payload : null;
        }finally{
          clearTimeout(timer);
        }
      }catch(error){
        if(error?.name !== "AbortError"){
          console.warn("BiteBoss auto store import:", error);
        }
        return null;
      }
    }

    async function searchStores(){
      const input = (0, bridge.$)("#storeSearch");
      const keyword = String(input?.value || "").trim();
      const seq = ++bridge.storeSearchSeq;

      if(!keyword){
        (0, bridge.renderStores)(bridge.stores, { resetPage:true });
        return;
      }

      const box = (0, bridge.$)("#storeList");
      if(box) box.innerHTML = `<div class="app-state">검색 중…</div>`;

      const { data, error } = await sb.rpc("biteboss_search_stores_v631", {
        p_query:keyword,
        p_lat:bridge.lastPosition?.coords?.latitude ?? null,
        p_lng:bridge.lastPosition?.coords?.longitude ?? null,
        p_limit:50
      });

      if(seq !== bridge.storeSearchSeq) return;

      if(error){
        console.error("BiteBoss store search:", error);
        (0, bridge.setRetryState)(box, "매장 검색에 실패했습니다.", searchStores);
        return;
      }

      await loadBenefitStores();
      if(seq !== bridge.storeSearchSeq) return;
      const searchRows = markBenefits(dropUnknownDistances(Array.isArray(data) ? data : []));
      searchRows.sort((a,b) => compareStoreSearchResults(a,b,keyword));

      // The search RPC is the authoritative search result. Paint it immediately;
      // role hydration is secondary metadata and must never block a registered
      // store from appearing in search.
      (0, bridge.renderStores)(searchRows, { resetPage:true });

      try{
        await loadStoreRoles(searchRows);
      }catch(error){
        console.warn("BiteBoss search store roles:", error);
        return;
      }

      // Ignore stale role hydration when the user has already changed the query.
      if(seq !== bridge.storeSearchSeq) return;
      if(normalizeStoreSearchText((0, bridge.$)("#storeSearch")?.value) !== normalizeStoreSearchText(keyword)) return;

      searchRows.sort((a,b) => compareStoreSearchResults(a,b,keyword));
      (0, bridge.renderStores)(searchRows, { resetPage:true });
    }

    function normalizeStoreSearchText(value = ""){
      return String(value || "")
        .normalize("NFKC")
        .toLocaleLowerCase("ko-KR")
        .replace(/\s+/g," ")
        .trim();
    }

    function storeSearchRelevance(row = {}, keyword = ""){
      const query = normalizeStoreSearchText(keyword);
      if(!query) return 4;

      const name = normalizeStoreSearchText(row.name || row.store_name || "");
      if(name === query) return 0;
      if(name.startsWith(query)) return 1;

      const tokens = name.split(/[\s·._()\-\/]+/).filter(Boolean);
      if(tokens.some(token => token.startsWith(query))) return 2;
      if(name.includes(query)) return 3;
      return 4;
    }

    function compareStoreSearchResults(a,b,keyword){
      const relevanceDelta = storeSearchRelevance(a,keyword) - storeSearchRelevance(b,keyword);
      if(relevanceDelta) return relevanceDelta;

      const aDistance = Number(a.distance_m ?? a.distance ?? Number.POSITIVE_INFINITY);
      const bDistance = Number(b.distance_m ?? b.distance ?? Number.POSITIVE_INFINITY);
      if(Number.isFinite(aDistance) || Number.isFinite(bDistance)){
        if(aDistance !== bDistance) return aDistance - bDistance;
      }

      return compareNearbyStores(a,b);
    }

    function compareNearbyStores(a,b){
      if(Boolean(a.is_far)!==Boolean(b.is_far)) return a.is_far ? 1 : -1;
      const ar=bridge.storeRoleMap.get(String(a.id))||{}, br=bridge.storeRoleMap.get(String(b.id))||{};
      const aManaged=(0, bridge.isManagedStoreRole)(ar), bManaged=(0, bridge.isManagedStoreRole)(br);
      // A store the signed-in user manages is visible for information/management,
      // but it is never an active capture target. Keep managed stores below playable stores.
      if(aManaged!==bManaged) return aManaged ? 1 : -1;
      // My stores and protected ones keep their place by distance: hiding them at the
      // end made taken places look empty. The next target skips them on its own.
      const ad=a.distance_m!=null&&Number.isFinite(Number(a.distance_m))?Number(a.distance_m):Number.MAX_SAFE_INTEGER;
      const bd=b.distance_m!=null&&Number.isFinite(Number(b.distance_m))?Number(b.distance_m):Number.MAX_SAFE_INTEGER;
      return ad-bd;
    }

    // The closest partners lead the list; every other store, partner or not, keeps its place by distance.
    const LEADING_PARTNERS = 3;
    function sortNearbyStores(rows){
      rows.sort(compareNearbyStores);
      const leads=rows.filter(store=>String(store.partnership_status||"unclaimed")==="partnered" && !store.is_far
        && !(0, bridge.isManagedStoreRole)(bridge.storeRoleMap.get(String(store.id))||{})).slice(0,LEADING_PARTNERS);
      const rest=rows.filter(store=>!leads.includes(store));
      rows.splice(0,rows.length,...leads,...rest);
      return rows;
    }

    function normalizeStoreCoordinates(value = {}){
      const latitude = value?.latitude == null || value.latitude === "" ? NaN : Number(value.latitude);
      const longitude = value?.longitude == null || value.longitude === "" ? NaN : Number(value.longitude);
      return Number.isFinite(latitude) && Number.isFinite(longitude)
        ? { latitude, longitude }
        : null;
    }

    const STORE_DAY_LABELS = Object.freeze({sun:"일",mon:"월",tue:"화",wed:"수",thu:"목",fri:"금",sat:"토"});

    const STORE_DAY_ORDER = Object.freeze(["sun","mon","tue","wed","thu","fri","sat"]);

    function parsePublicStoreHours(value){
      const raw=String(value || "").trim();
      const [timePart="",...metaParts]=raw.split("|").map(part=>part.trim());
      const match=timePart.match(/^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/);
      const meta={};
      metaParts.forEach(part=>{
        const index=part.indexOf("=");
        if(index>0) meta[part.slice(0,index).trim()]=part.slice(index+1).trim();
      });
      const breakMatch=String(meta.break || "").match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);
      return {
        open:match ? match[1] : "",
        close:match ? match[2] : "",
        breakStart:breakMatch ? breakMatch[1] : "",
        breakEnd:breakMatch ? breakMatch[2] : "",
        open24:meta.open24==="1",
        closedDays:String(meta.closed || "").split(",").filter(day=>STORE_DAY_ORDER.includes(day))
      };
    }

    // Opening hours are Korean time, whatever time zone the device is in.
    function koreaNow(){
      const now=new Date();
      return new Date(now.getTime()+(540+now.getTimezoneOffset())*60000);
    }

    function storeBusinessInfo(value, now = koreaNow()){
      const hours=parsePublicStoreHours(value);
      const dayKey=STORE_DAY_ORDER[now.getDay()];
      const closedToday=hours.closedDays.includes(dayKey);
      const closedLabel=hours.closedDays.map(day=>STORE_DAY_LABELS[day]).join("·");
      const schedule=hours.open24 ? "24시간 영업" : (hours.open && hours.close ? `${hours.open}–${hours.close}` : "");
      const breakSchedule=hours.breakStart && hours.breakEnd ? `${hours.breakStart}–${hours.breakEnd}` : "";
      const current=now.getHours()*60+now.getMinutes();
      const toMinutes=value=>{
        const [h,m]=String(value || "").split(":").map(Number);
        return Number.isFinite(h) && Number.isFinite(m) ? h*60+m : NaN;
      };
      const inRange=(value,start,end)=> end<=start ? value>=start || value<end : value>=start && value<end;
      let status="";
      let openNow=false;
      if(closedToday){
        status="오늘 휴무";
      }else if(hours.open24){
        status="24시간 영업";
        openNow=true;
      }else if(hours.open && hours.close){
        const start=toMinutes(hours.open);
        const end=toMinutes(hours.close);
        openNow=inRange(current,start,end);
        if(end<=start){
          status=openNow ? `영업 중 · ${hours.close} 종료` : `영업 전 · ${hours.open} 시작`;
        }else{
          status=current<start ? `영업 전 · ${hours.open} 시작` : openNow ? `영업 중 · ${hours.close} 종료` : "영업 종료";
        }
      }
      if(openNow && breakSchedule){
        const breakStart=toMinutes(hours.breakStart);
        const breakEnd=toMinutes(hours.breakEnd);
        if(Number.isFinite(breakStart) && Number.isFinite(breakEnd) && inRange(current,breakStart,breakEnd)){
          status=`브레이크 타임 · ${hours.breakEnd} 재개`;
        }
      }
      return { ...hours, schedule, breakSchedule, closedLabel, closedToday, status };
    }

    function localStoreDistance(store){
      const directRaw = store?.distance_m;
      const direct = directRaw == null || directRaw === "" ? NaN : Number(directRaw);
      if(Number.isFinite(direct)) return direct;
      const lat = Number(store?.latitude);
      const lng = Number(store?.longitude);
      const userLat = Number(bridge.lastPosition?.coords?.latitude);
      const userLng = Number(bridge.lastPosition?.coords?.longitude);
      if([lat,lng,userLat,userLng].every(Number.isFinite)){
        return haversineMeters(userLat,userLng,lat,lng);
      }
      return Number.MAX_SAFE_INTEGER;
    }

    function haversineMeters(lat1, lng1, lat2, lng2){
      const toRad = value => value * Math.PI / 180;
      const earth = 6371000;
      const dLat = toRad(lat2 - lat1);
      const dLng = toRad(lng2 - lng1);
      const a = Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
      return earth * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    }

    async function getPositionSafe(showErrors = false, options = {}){
      // Only a request the person made waits for the agreement; the app itself goes on without a place.
      if(!bridge.locationConsent.has() && !(showErrors && await bridge.locationConsent.ask({ again:true }))) return null;
      const timeout = Math.max(1000, Number(options.timeout || 10000));
      const maximumAge = Math.max(0, Number(options.maximumAge ?? 10000));
      const enableHighAccuracy = options.enableHighAccuracy !== false;

      try{
        const geo = window.Capacitor?.Plugins?.Geolocation;
        if(geo){
          const result = await geo.getCurrentPosition({
            enableHighAccuracy,
            timeout,
            maximumAge
          });
          return result || null;
        }
      }catch(error){
        if(showErrors) console.warn("Native geolocation:", error);
      }

      return new Promise(resolve => {
        if(!navigator.geolocation) return resolve(null);
        navigator.geolocation.getCurrentPosition(
          position => resolve(position),
          error => {
            if(showErrors) console.warn("Web geolocation:", error);
            resolve(null);
          },
          { enableHighAccuracy, timeout, maximumAge }
        );
      });
    }

    return Object.freeze({ markBenefits, shouldRefreshNearbyStores, refreshStoresForPosition, startNearbyLocationWatch, stopNearbyLocationWatch, latestProtectionUntil, applyReclaimProtectionOverlay, loadStoreRoles, renderBaseStoreList, loadStores, normalizeAutoImportRadius, autoImportAttemptKey, shouldAttemptAutoImport, syncNearbyAutoStores, searchStores, normalizeStoreSearchText, storeSearchRelevance, compareStoreSearchResults, compareNearbyStores, normalizeStoreCoordinates, parsePublicStoreHours, storeBusinessInfo, haversineMeters, localStoreDistance, getPositionSafe });
  }

  window.BiteBossStoreDiscovery = Object.freeze({ createStoreDiscovery });
})();
