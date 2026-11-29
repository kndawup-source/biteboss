(() => {
  "use strict";

  // Domain module. Shared dependencies are injected by app.js through
  // live accessors; private state belongs to this module.
  function createStoreMaps(bridge){
    let storeDetailStorePoint = null;

    let storeDetailUserMarker = null;

    let storeDetailAccuracyCircle = null;

    let territoryMapLayer = null;

    let territoryUserLayer = null;

    let territoryMapRows = [];

    let territoryRowsPromise = null;

    function cacheStoreCoordinates(storeId, value = {}){
      const id = String(storeId || value?.id || "").trim();
      const coordinates = (0, bridge.normalizeStoreCoordinates)(value);
      if(id && coordinates) bridge.storeDetailCoordinateCache.set(id, coordinates);
      return coordinates;
    }

    async function resolveStoreDetailCoordinates(store = {}, cached = null){
      const id = String(store.id || "").trim();
      const direct = cacheStoreCoordinates(id, store);
      if(direct) return direct;

      const memory = cacheStoreCoordinates(id, cached) || bridge.storeDetailCoordinateCache.get(id) || null;
      if(memory){
        store.latitude = memory.latitude;
        store.longitude = memory.longitude;
        return memory;
      }

      if(!id) return null;

      try{
        const { data, error } = await sb
          .from("biteboss_stores")
          .select("id,latitude,longitude")
          .eq("id", id)
          .maybeSingle();
        if(error) throw error;
        const canonical = cacheStoreCoordinates(id, data);
        if(canonical){
          store.latitude = canonical.latitude;
          store.longitude = canonical.longitude;
          return canonical;
        }
      }catch(error){
        console.warn("BiteBoss canonical store coordinates:", error);
      }

      return null;
    }

    function destroyStoreDetailMap(){
      if(bridge.storeDetailMap){
        try{ bridge.storeDetailMap.remove(); }catch(_error){}
      }
      bridge.storeDetailMap = null;
      storeDetailStorePoint = null;
      storeDetailUserMarker = null;
      storeDetailAccuracyCircle = null;
    }

    function fitStoreDetailMap(){
      if(!bridge.storeDetailMap || !storeDetailStorePoint) return;

      const points = [storeDetailStorePoint];
      if(storeDetailUserMarker){
        points.push(storeDetailUserMarker.getLatLng());
      }

      if(points.length > 1){
        const bounds = L.latLngBounds(points);
        bridge.storeDetailMap.fitBounds(bounds, {
          padding:[28,28],
          maxZoom:17,
          animate:false
        });
      }else{
        bridge.storeDetailMap.setView(storeDetailStorePoint,17,{animate:false});
      }
    }

    function updateStoreDetailUserLocation(pos = bridge.lastPosition, { fit=false } = {}){
      if(!bridge.storeDetailMap || !pos?.coords || typeof L === "undefined") return false;

      const lat = Number(pos.coords.latitude);
      const lng = Number(pos.coords.longitude);
      if(!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

      const point = L.latLng(lat,lng);
      const accuracy = Number(pos.coords.accuracy);

      if(!storeDetailUserMarker){
        storeDetailUserMarker = L.circleMarker(point, {
          radius:6,
          weight:2,
          color:"#ffffff",
          fillColor:"#d33f3f",
          fillOpacity:1
        }).addTo(bridge.storeDetailMap).bindTooltip("내 위치", {
          permanent:false,
          direction:"top",
          offset:[0,-6]
        });
      }else{
        storeDetailUserMarker.setLatLng(point);
      }

      if(Number.isFinite(accuracy) && accuracy > 0){
        if(!storeDetailAccuracyCircle){
          storeDetailAccuracyCircle = L.circle(point, {
            radius:accuracy,
            weight:1,
            color:"#d33f3f",
            opacity:.22,
            fillColor:"#d33f3f",
            fillOpacity:.06,
            interactive:false
          }).addTo(bridge.storeDetailMap);
        }else{
          storeDetailAccuracyCircle.setLatLng(point);
          storeDetailAccuracyCircle.setRadius(accuracy);
        }
      }else if(storeDetailAccuracyCircle){
        try{ storeDetailAccuracyCircle.remove(); }catch(_error){}
        storeDetailAccuracyCircle = null;
      }

      if(fit) fitStoreDetailMap();
      return true;
    }

    function renderStoreDetailMapState(message, { retry = false } = {}){
      const mapEl = (0, bridge.$)("#storeDetailMap");
      if(!mapEl) return;
      mapEl.innerHTML = `<div class="store-detail-map-state"><span>${(0, bridge.escapeHtml)(message)}</span>${retry ? '<button class="store-detail-map-retry" type="button">다시 시도</button>' : ""}</div>`;
      const retryButton = mapEl.querySelector(".store-detail-map-retry");
      if(retryButton){
        retryButton.onclick = () => {
          const storeId = String(bridge.activeStoreDetailId || "").trim();
          if(storeId) void (0, bridge.openStoreDetail)(storeId, { preserveModal:true });
        };
      }
    }

    async function renderStoreDetailMap(store = {}){
      destroyStoreDetailMap();

      const mapEl = (0, bridge.$)("#storeDetailMap");
      if(!mapEl) return;

      const coordinates = (0, bridge.normalizeStoreCoordinates)(store);
      if(!coordinates){
        renderStoreDetailMapState("매장 위치 정보가 없습니다.");
        return;
      }

      if(!window.L && !await (0, bridge.ensureRuntimeDependency)("leaflet")){
        renderStoreDetailMapState("지도를 불러오지 못했습니다.", { retry:true });
        return;
      }
      if(!document.body.contains(mapEl) || typeof L === "undefined"){
        renderStoreDetailMapState("지도를 불러오지 못했습니다.", { retry:true });
        return;
      }

      try{
        bridge.storeDetailMap = L.map(mapEl, {
          zoomControl:true,
          attributionControl:true,
          preferCanvas:true,
          scrollWheelZoom:false
        });

        L.tileLayer(
          "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
          {
            maxZoom:19,
            subdomains:"abc",
            attribution:'&copy; OpenStreetMap contributors'
          }
        ).addTo(bridge.storeDetailMap);

        storeDetailStorePoint = L.latLng(coordinates.latitude, coordinates.longitude);

        L.circleMarker(storeDetailStorePoint, {
          radius:8,
          weight:3,
          color:"#ffffff",
          fillColor:"#111111",
          fillOpacity:1
        }).addTo(bridge.storeDetailMap).bindTooltip(String(store.name || "매장"), {
          permanent:false,
          direction:"top",
          offset:[0,-7]
        });

        const hasUserLocation = updateStoreDetailUserLocation(bridge.lastPosition);
        if(hasUserLocation) fitStoreDetailMap();
        else bridge.storeDetailMap.setView(storeDetailStorePoint,17,{animate:false});

        window.requestAnimationFrame(() => bridge.storeDetailMap?.invalidateSize());
      }catch(error){
        console.warn("BiteBoss store detail map:", error);
        destroyStoreDetailMap();
        renderStoreDetailMapState("지도를 불러오지 못했습니다.", { retry:true });
      }
    }

    function syncTerritoryMapVisibility(){
      const section = (0, bridge.$)("#territoryMapSection");
      if(!section) return;
      section.classList.toggle("hidden", bridge.currentRank !== "territory");
    }

    async function fetchTerritoryRows({ force=false } = {}){
      if(!force && territoryMapRows.length) return territoryMapRows;
      if(territoryRowsPromise) return territoryRowsPromise;

      territoryRowsPromise = (async () => {
        const { data, error } = await sb.rpc("biteboss_territory_map");
        if(error) throw error;
        territoryMapRows = Array.isArray(data) ? data : [];
        return territoryMapRows;
      })();

      try{
        return await territoryRowsPromise;
      }finally{
        territoryRowsPromise = null;
      }
    }

    function territoryRankMatchesStore(row = {}, target = {}){
      const same = (a,b) => String(a || "").trim() === String(b || "").trim();
      if(target.city && !same(row.city, target.city)) return false;
      if(target.district && !same(row.district, target.district)) return false;

      const targetOrganizationId = String(target.organizationId || "").trim();
      const rowOrganizationId = String(row.organization_id || row.crew_id || "").trim();
      if(targetOrganizationId) return rowOrganizationId === targetOrganizationId;

      const targetOrganizationName = String(target.organizationName || "").trim();
      return !targetOrganizationName || same(row.organization_name, targetOrganizationName);
    }

    async function openTerritoryRankStores(trigger){
      if(!trigger) return;

      const target = {
        city:String(trigger.dataset.territoryCity || "").trim(),
        district:String(trigger.dataset.territoryDistrict || "").trim(),
        organizationId:String(trigger.dataset.territoryOrganizationId || "").trim(),
        organizationName:String(trigger.dataset.territoryOrganizationName || "").trim()
      };
      const area = [target.city,target.district].filter(Boolean).join(" ") || "현재 점령 지역";
      const organizationName = target.organizationName || "크루";
      const TERRITORY_STORE_PAGE_SIZE = 10;
      let territoryStorePage = 1;

      (0, bridge.openModal)(area, `
        <div class="rank-territory-detail">
          <div class="rank-territory-detail-head">
            <span>${(0, bridge.escapeHtml)(organizationName)}</span>
            <strong>현재 점령 매장</strong>
          </div>
          <div class="rank-territory-store-list"><div class="app-state">점령 매장을 불러오는 중…</div></div>
          <nav class="list-pagination rank-territory-pagination hidden" aria-label="현재 점령 매장 페이지"></nav>
        </div>
      `);

      let rows = [];
      try{
        rows = (await fetchTerritoryRows()).filter(row => territoryRankMatchesStore(row, target));
      }catch(error){
        console.warn("BiteBoss territory rank stores:", error);
        const list = (0, bridge.$)(".rank-territory-store-list", (0, bridge.$)("#modalBody"));
        if(list) list.innerHTML = `<div class="app-state is-error">점령 매장을 불러오지 못했습니다.</div>`;
        return;
      }

      const body = (0, bridge.$)("#modalBody");
      const list = (0, bridge.$)(".rank-territory-store-list", body);
      const nav = (0, bridge.$)(".rank-territory-pagination", body);
      const head = (0, bridge.$)(".rank-territory-detail-head", body);
      if(!list || !nav) return;

      const bindStoreRows = () => {
        (0, bridge.$$)('[data-territory-store]', list).forEach(button => {
          button.addEventListener("click", async () => {
            const storeId = String(button.dataset.territoryStore || "").trim();
            if(!storeId) return;
            (0, bridge.closeModal)();
            await (0, bridge.openStoreDetail)(storeId);
          });
        });
      };

      const renderTerritoryStorePage = () => {
        const slice = (0, bridge.pageSlice)(rows, territoryStorePage, TERRITORY_STORE_PAGE_SIZE);
        territoryStorePage = slice.page;
        list.innerHTML = slice.rows.length ? slice.rows.map(row => {
          const protectedNow = Boolean(row.protected_until && new Date(row.protected_until).getTime() > Date.now());
          const status = protectedNow ? `보호 ${(0, bridge.formatRemaining)(row.protected_until)} 남음` : "도전 가능";
          return `
            <button class="rank-territory-store" type="button" data-territory-store="${(0, bridge.escapeAttr)(row.store_id || "")}">
              <span class="rank-territory-store-copy">
                <strong>${(0, bridge.escapeHtml)(row.store_name || "매장")}</strong>
                <small>${(0, bridge.escapeHtml)(row.boss_name || "보스")} · 방어력 ${Number(row.boss_defense || 0)} · ${(0, bridge.escapeHtml)(status)}</small>
              </span>
            </button>`;
        }).join("") : `<div class="app-state">현재 점령 중인 매장이 없습니다.</div>`;
        bindStoreRows();
        (0, bridge.renderPagination)(nav, territoryStorePage, rows.length, TERRITORY_STORE_PAGE_SIZE, nextPage => {
          territoryStorePage = nextPage;
          renderTerritoryStorePage();
          head?.scrollIntoView?.({block:"nearest"});
        });
      };

      renderTerritoryStorePage();
    }

    async function loadTerritoryMap(){
      const section = (0, bridge.$)("#territoryMapSection");
      const mapEl = (0, bridge.$)("#territoryMap");
      const summaryEl = (0, bridge.$)("#territoryMapSummary");

      if(!section || !mapEl) return;
      section.classList.remove("hidden");

      if(summaryEl) summaryEl.textContent = "점령지 불러오는 중…";
      if(!window.L && !await (0, bridge.ensureRuntimeDependency)("leaflet")){
        if(summaryEl) summaryEl.textContent = "지도를 불러올 수 없습니다";
        return;
      }

      let rows;
      try{
        rows = await fetchTerritoryRows({ force:true });
      }catch(error){
        console.warn("BiteBoss territory map:", error);
        if(summaryEl) summaryEl.textContent = "점령지 지도를 불러오지 못했습니다";
        return;
      }

      territoryMapRows = Array.isArray(rows) ? rows : [];

      const currentPosition = await (0, bridge.getPositionSafe)(false);
      const currentLat = Number(currentPosition?.coords?.latitude);
      const currentLng = Number(currentPosition?.coords?.longitude);
      const hasCurrentPosition = Number.isFinite(currentLat) && Number.isFinite(currentLng);

      if(hasCurrentPosition){
        territoryMapRows = [...territoryMapRows].sort((a,b) => {
          const aLat = Number(a.latitude);
          const aLng = Number(a.longitude);
          const bLat = Number(b.latitude);
          const bLng = Number(b.longitude);
          const aDistance = Number.isFinite(aLat) && Number.isFinite(aLng)
            ? (0, bridge.haversineMeters)(currentLat,currentLng,aLat,aLng)
            : Number.POSITIVE_INFINITY;
          const bDistance = Number.isFinite(bLat) && Number.isFinite(bLng)
            ? (0, bridge.haversineMeters)(currentLat,currentLng,bLat,bLng)
            : Number.POSITIVE_INFINITY;
          return aDistance - bDistance;
        });
      }

      if(!bridge.territoryMap){
        bridge.territoryMap = L.map(mapEl, {
          zoomControl:true,
          attributionControl:true,
          preferCanvas:true
        });

        L.tileLayer(
          "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
          {
            maxZoom:19,
            subdomains:"abc",
            attribution:'&copy; OpenStreetMap contributors'
          }
        ).addTo(bridge.territoryMap);

        territoryMapLayer = L.layerGroup().addTo(bridge.territoryMap);
        territoryUserLayer = L.layerGroup().addTo(bridge.territoryMap);

        bridge.territoryMap.on("popupopen", event => {
          const node = event.popup?.getElement?.();
          const button = node?.querySelector?.("[data-map-store]");
          if(!button) return;

          button.onclick = () => {
            const storeId = button.dataset.mapStore;
            bridge.territoryMap.closePopup();
            if(storeId) (0, bridge.openStoreDetail)(storeId);
          };
        });
      }

      territoryMapLayer.clearLayers();
      territoryUserLayer?.clearLayers();

      if(hasCurrentPosition && territoryUserLayer){
        const userMarker = L.circleMarker([currentLat,currentLng], {
          radius:7,
          weight:3,
          color:"#ffffff",
          fillColor:"#111111",
          fillOpacity:1
        });
        userMarker.bindTooltip("내 위치", {
          permanent:false,
          direction:"top",
          offset:[0,-6]
        });
        userMarker.addTo(territoryUserLayer);
      }

      const bounds = [];
      const orgIds = new Set();

      territoryMapRows.forEach(row => {
        const lat = Number(row.latitude);
        const lng = Number(row.longitude);
        if(!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        bounds.push([lat,lng]);
        if(row.organization_id) orgIds.add(String(row.organization_id));

        const protectedNow = Boolean(
          row.protected_until &&
          new Date(row.protected_until).getTime() > Date.now()
        );

        const rowOrganizationId = String(row.organization_id || row.crew_id || "").trim();
        const myOrganizationId = String(bridge.organization?.id || "").trim();
        const mine = Boolean(
          row.is_my_organization ||
          (rowOrganizationId && myOrganizationId && rowOrganizationId === myOrganizationId)
        );
        const distanceMeters = hasCurrentPosition
          ? (0, bridge.haversineMeters)(currentLat,currentLng,lat,lng)
          : null;
        const distanceLabel = Number.isFinite(distanceMeters)
          ? (distanceMeters < 1000
            ? `${Math.round(distanceMeters)}m`
            : `${(distanceMeters / 1000).toFixed(1)}km`)
          : "";

        const marker = L.circleMarker([lat,lng], {
          radius:mine ? 8 : 6,
          weight:mine ? 3 : 2,
          color:"#ffffff",
          fillColor:mine ? "#d72f38" : "#c8c8cc",
          fillOpacity:mine ? 1 : 0.95
        });

        marker.bindPopup(`
          <div class="territory-map-popup">
            <span>${(0, bridge.escapeHtml)(row.organization_name || "크루")}</span>
            <strong>${(0, bridge.escapeHtml)(row.store_name || "매장")}</strong>
            <p>${(0, bridge.escapeHtml)(row.boss_name || "보스")} · 방어력 ${Number(row.boss_defense || 0)}${distanceLabel ? ` · ${(0, bridge.escapeHtml)(distanceLabel)}` : ""}</p>
            <small>${protectedNow ? `보호 ${(0, bridge.escapeHtml)((0, bridge.formatRemaining)(row.protected_until))} 남음` : "도전 가능"}</small>
            <button type="button" data-map-store="${(0, bridge.escapeAttr)(row.store_id)}">Open store</button>
          </div>
        `, {
          closeButton:false,
          offset:[0,-2]
        });

        marker.addTo(territoryMapLayer);
      });

      if(summaryEl){
        const myOrganizationId = String(bridge.organization?.id || "").trim();
        const myTerritoryCount = territoryMapRows.filter(row => {
          const rowOrganizationId = String(row.organization_id || row.crew_id || "").trim();
          return Boolean(row.is_my_organization || (myOrganizationId && rowOrganizationId === myOrganizationId));
        }).length;
        summaryEl.textContent = myOrganizationId
          ? `${territoryMapRows.length}개 매장 · 내 크루 ${myTerritoryCount}개`
          : `${territoryMapRows.length}개 매장 · ${orgIds.size}개 크루`;
      }

      requestAnimationFrame(() => {
        bridge.territoryMap.invalidateSize();

        if(hasCurrentPosition){
          bridge.territoryMap.setView([currentLat,currentLng],15,{
            animate:false
          });
        }else if(bounds.length === 1){
          bridge.territoryMap.setView(bounds[0],15);
        }else if(bounds.length > 1){
          bridge.territoryMap.fitBounds(bounds,{
            padding:[28,28],
            maxZoom:15
          });
        }else{
          bridge.territoryMap.setView([37.5665,126.9780],11);
        }
      });
    }

    return Object.freeze({ cacheStoreCoordinates, resolveStoreDetailCoordinates, destroyStoreDetailMap, fitStoreDetailMap, updateStoreDetailUserLocation, renderStoreDetailMapState, renderStoreDetailMap, syncTerritoryMapVisibility, fetchTerritoryRows, territoryRankMatchesStore, openTerritoryRankStores, loadTerritoryMap });
  }

  window.BiteBossStoreMaps = Object.freeze({ createStoreMaps });
})();
