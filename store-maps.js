(() => {
  "use strict";

  // Domain module. Shared dependencies are injected by app.js through
  // live accessors; private state belongs to this module.
  function createStoreMaps(bridge){
    let storeDetailStorePoint = null;

    let storeDetailUserPoint = null;

    let storeDetailUserLayers = [];

    let territoryPins = [];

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

    function clearStoreDetailUser(){
      storeDetailUserLayers.forEach(remove => { try{ remove(); }catch(_error){} });
      storeDetailUserLayers = [];
      storeDetailUserPoint = null;
    }

    function destroyStoreDetailMap(){
      clearStoreDetailUser();
      if(bridge.storeDetailMap){
        try{ bridge.storeDetailMap.destroy(); }catch(_error){}
      }
      bridge.storeDetailMap = null;
      storeDetailStorePoint = null;
    }

    function fitStoreDetailMap(){
      if(!bridge.storeDetailMap || !storeDetailStorePoint) return;
      if(storeDetailUserPoint) bridge.storeDetailMap.fit([storeDetailStorePoint, storeDetailUserPoint], { padding:28, maxZoom:17 });
      else bridge.storeDetailMap.setView(storeDetailStorePoint, 17);
    }

    function updateStoreDetailUserLocation(pos = bridge.lastPosition, { fit=false } = {}){
      if(!bridge.storeDetailMap || !pos?.coords) return false;

      const lat = Number(pos.coords.latitude);
      const lng = Number(pos.coords.longitude);
      if(!Number.isFinite(lat) || !Number.isFinite(lng)) return false;

      clearStoreDetailUser();
      storeDetailUserPoint = [lat, lng];
      const accuracy = Number(pos.coords.accuracy);
      if(Number.isFinite(accuracy) && accuracy > 0) storeDetailUserLayers.push(bridge.storeDetailMap.circle(storeDetailUserPoint, accuracy));
      storeDetailUserLayers.push(bridge.storeDetailMap.pin(storeDetailUserPoint, window.BiteBossMap.dot("me", "내 위치")));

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

      try{
        const point = [coordinates.latitude, coordinates.longitude];
        const map = await window.BiteBossMap.create(mapEl, { center:point, zoom:17, controls:true, wheel:false }, () => (0, bridge.ensureRuntimeDependency)("leaflet"));
        // The sheet was closed or another store was opened while the map loaded.
        if(!document.body.contains(mapEl) || bridge.storeDetailMap){
          try{ map?.destroy(); }catch(_error){}
          return;
        }
        if(!map){
          renderStoreDetailMapState("지도를 불러오지 못했습니다.", { retry:true });
          return;
        }
        bridge.storeDetailMap = map;
        storeDetailStorePoint = point;
        map.pin(point, window.BiteBossMap.dot("store", String(store.name || "매장")), { z:2 });
        if(updateStoreDetailUserLocation(bridge.lastPosition)) fitStoreDetailMap();
        window.requestAnimationFrame(() => bridge.storeDetailMap?.relayout());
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
      let rows;
      try{
        rows = await fetchTerritoryRows({ force:true });
      }catch(error){
        console.warn("BiteBoss territory map:", error);
        if(summaryEl) summaryEl.textContent = "점령지 지도를 불러오지 못했습니다";
        return;
      }

      territoryMapRows = Array.isArray(rows) ? rows : [];

      const currentPosition = bridge.lastPosition || await (0, bridge.getPositionSafe)(false, { timeout:3000, maximumAge:300000 });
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
        const map = await window.BiteBossMap.create(mapEl, { zoom:15, controls:true }, () => (0, bridge.ensureRuntimeDependency)("leaflet")).catch(() => null);
        if(!map){
          if(summaryEl) summaryEl.textContent = "지도를 불러올 수 없습니다";
          return;
        }
        if(bridge.territoryMap) map.destroy();
        else bridge.territoryMap = map;
      }

      territoryPins.forEach(remove => remove());
      territoryPins = [];
      if(hasCurrentPosition) territoryPins.push(bridge.territoryMap.pin([currentLat,currentLng], window.BiteBossMap.dot("me", "내 위치")));

      const bounds = [];
      const orgIds = new Set();

      territoryMapRows.forEach(row => {
        const lat = Number(row.latitude);
        const lng = Number(row.longitude);
        if(!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        bounds.push([lat,lng]);
        if(row.organization_id) orgIds.add(String(row.organization_id));

        const rowOrganizationId = String(row.organization_id || row.crew_id || "").trim();
        const myOrganizationId = String(bridge.organization?.id || "").trim();
        const mine = Boolean(
          row.is_my_organization ||
          (rowOrganizationId && myOrganizationId && rowOrganizationId === myOrganizationId)
        );
        territoryPins.push(bridge.territoryMap.pin([lat,lng], window.BiteBossMap.dot(mine ? "mine" : "other"), {
          title:`${row.store_name || "매장"}, 보스 ${row.boss_name || "없음"}`,
          z:mine ? 2 : 1,
          onClick:() => { if(row.store_id) void (0, bridge.openStoreDetail)(String(row.store_id)); }
        }));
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
        bridge.territoryMap.relayout();
        if(hasCurrentPosition) bridge.territoryMap.setView([currentLat,currentLng], 15);
        else if(bounds.length === 1) bridge.territoryMap.setView(bounds[0], 15);
        else if(bounds.length > 1) bridge.territoryMap.fit(bounds, { padding:28, maxZoom:15 });
        else bridge.territoryMap.setView([37.5665,126.9780], 11);
      });
    }

    return Object.freeze({ cacheStoreCoordinates, resolveStoreDetailCoordinates, destroyStoreDetailMap, fitStoreDetailMap, updateStoreDetailUserLocation, renderStoreDetailMapState, renderStoreDetailMap, syncTerritoryMapVisibility, fetchTerritoryRows, territoryRankMatchesStore, openTerritoryRankStores, loadTerritoryMap });
  }

  window.BiteBossStoreMaps = Object.freeze({ createStoreMaps });
})();
