(() => {
  "use strict";

  // Challenge screen: quick filters and the map view of the same stores.
  const FILTERS = Object.freeze([
    { id:"all", label:"전체", test:() => true },
    { id:"empty", label:"미점령", test:store => !hasBoss(store) },
    { id:"boss", label:"점령 중", test:store => hasBoss(store) },
    { id:"benefit", label:"혜택", test:store => hasBenefit(store) },
    { id:"restaurant", label:"음식점", test:store => store.category === "restaurant" },
    { id:"cafe", label:"카페", test:store => store.category === "cafe" }
  ]);
  const MAX_RADIUS_M = 3000;
  const MAX_ROWS = 100;

  function bossName(store){
    const name = String(store?.current_boss_nickname || store?.boss_nickname || "").trim();
    return name === "No Boss" || name === "미점령" ? "" : name;
  }
  function hasBoss(store){ return Boolean(bossName(store) || store?.current_boss_user_id || store?.boss_user_id); }
  function hasBenefit(store){ return Boolean(store?.has_benefit || Number(store?.active_offer_count || 0) > 0); }

  function create(deps){
    const { $, sb, getStores, getPosition, onFilter, openStore, mark:bossMark, isMine, categoryLabel, formatDistance, haversine, ensureLeaflet, toast } = deps;
    let filter = "all", map = null, layer = null, userLayer = null, extra = new Map(), selected = "", seq = 0, isOpen = false, movedByUser = false;

    const active = () => FILTERS.find(item => item.id === filter) || FILTERS[0];
    const apply = rows => filter === "all" ? rows : rows.filter(active().test);

    function paintChips(){
      document.querySelectorAll("[data-store-filters]").forEach(box => {
        if(!box.children.length) box.replaceChildren(...FILTERS.map(item => {
          const chip = document.createElement("button");
          chip.type = "button"; chip.dataset.storeFilter = item.id; chip.textContent = item.label;
          chip.addEventListener("click", () => {
            filter = item.id;
            paintChips(); onFilter(); if(isOpen){ select(""); drawMarkers(); }
          });
          return chip;
        }));
        [...box.children].forEach(chip => chip.setAttribute("aria-pressed", String(chip.dataset.storeFilter === filter)));
      });
    }

    const coords = store => {
      if(store?.latitude == null || store?.longitude == null) return null;
      const lat = Number(store.latitude), lng = Number(store.longitude);
      return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
    };
    function rows(){
      const all = new Map(extra);
      getStores().forEach(store => all.set(String(store.id), store));
      return [...all.values()].filter(coords);
    }

    function drawMarkers(){
      if(!layer) return;
      layer.clearLayers();
      apply(rows()).forEach(store => {
        const id = String(store.id), boss = bossName(store);
        const node = document.createElement("div");
        node.className = `store-pin${hasBoss(store) ? " has-boss" : ""}${isMine(store) ? " is-mine" : ""}${hasBenefit(store) ? " has-benefit" : ""}${id === selected ? " is-selected" : ""}`;
        node.innerHTML = bossMark(store);
        const label = document.createElement("span");
        label.textContent = store.name || "매장";
        node.append(label);
        L.marker(coords(store), {
          icon:L.divIcon({ className:"store-pin-wrap", html:node, iconSize:[40, 40], iconAnchor:[20, 20] }),
          title:`${store.name || "매장"}${boss ? `, 보스 ${boss}` : ", 미점령"}`, keyboard:true,
          zIndexOffset:id === selected ? 1000 : hasBenefit(store) ? 200 : hasBoss(store) ? 100 : 0
        }).on("click", () => select(id)).addTo(layer);
      });
    }

    function drawUser(){
      userLayer?.clearLayers();
      const at = getPosition()?.coords;
      if(at && userLayer) L.circleMarker([at.latitude, at.longitude], { radius:8, weight:3, color:"#fff", fillColor:"#2f6fed", fillOpacity:1, interactive:false }).addTo(userLayer);
    }

    function select(id){
      selected = String(id || "");
      const card = $("#storeMapCard");
      const store = selected ? rows().find(item => String(item.id) === selected) : null;
      card.classList.toggle("hidden", !store);
      card.replaceChildren();
      if(store){
        card.innerHTML = bossMark(store);
        const copy = document.createElement("span");
        copy.className = "store-map-card-copy";
        const name = document.createElement("strong"), meta = document.createElement("small"), state = document.createElement("small");
        name.textContent = store.name || "매장";
        meta.textContent = [categoryLabel(store.category), store.distance_m == null ? "" : formatDistance(store.distance_m)].filter(Boolean).join(" · ");
        const boss = bossName(store);
        state.className = "store-map-card-state";
        state.textContent = [hasBoss(store) ? boss ? `보스 ${boss}` : "점령 중" : "미점령", hasBenefit(store) ? "혜택 있음" : ""].filter(Boolean).join(" · ");
        copy.append(name, meta, state);
        card.append(copy);
        card.setAttribute("aria-label", `${store.name || "매장"} 상세 보기`);
        card.onclick = () => openStore(store);
      }
      drawMarkers();
    }

    async function searchHere(){
      const button = $("#storeMapSearch");
      const run = ++seq, center = map.getCenter();
      const radius = Math.min(MAX_RADIUS_M, Math.max(300, Math.round(center.distanceTo(map.getBounds().getNorthEast()))));
      button.disabled = true; button.textContent = "찾는 중";
      let result;
      try{ result = await sb.rpc("biteboss_nearby_stores_v631", { p_lat:center.lat, p_lng:center.lng, p_radius_m:radius, p_limit:MAX_ROWS }); }
      catch(error){ result = { error }; }
      if(run !== seq || !isOpen) return;
      button.disabled = false; button.textContent = "이 지역에서 찾기";
      if(result.error || !Array.isArray(result.data)){
        console.warn("BiteBoss map search:", result.error);
        toast("매장을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      // The server measured from the map centre; show the distance from the user.
      const at = getPosition()?.coords;
      extra = new Map(result.data.map(store => {
        const spot = coords(store);
        return [String(store.id), { ...store, distance_m:at && spot ? Math.round(haversine(at.latitude, at.longitude, spot[0], spot[1])) : null }];
      }));
      button.classList.add("hidden");
      movedByUser = false;
      if(!apply(rows()).some(store => map.getBounds().contains(coords(store)))) toast("이 지역에는 조건에 맞는 매장이 없습니다.");
      drawMarkers();
    }

    function home(){
      const at = getPosition()?.coords;
      if(at){ map.setView([at.latitude, at.longitude], 16, { animate:false }); return; }
      const points = rows().slice(0, 30).map(coords);
      if(points.length) map.fitBounds(points, { padding:[40, 60], maxZoom:16, animate:false });
      else map.setView([37.5665, 126.978], 13, { animate:false });
    }

    async function open(){
      const view = $("#storeMapView");
      if(isOpen || !view) return;
      isOpen = true;
      view.classList.remove("hidden");
      document.body.classList.add("store-map-open");
      if(!await ensureLeaflet() || typeof L === "undefined"){
        close();
        toast("지도를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      if(!isOpen) return;
      if(!map){
        map = L.map($("#storeMapCanvas"), { zoomControl:false, attributionControl:true, minZoom:11 });
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:19, attribution:"&copy; OpenStreetMap contributors" }).addTo(map);
        userLayer = L.layerGroup().addTo(map);
        layer = L.layerGroup().addTo(map);
        const names = () => $("#storeMapCanvas").classList.toggle("show-names", map.getZoom() >= 17);
        map.on("zoomend", names);
        map.on("dragstart", () => { movedByUser = true; });
        map.on("moveend", () => { if(movedByUser) $("#storeMapSearch").classList.remove("hidden"); });
        map.on("click", () => select(""));
        home(); names();
      }
      map.invalidateSize();
      drawUser(); drawMarkers();
      $("#storeMapClose").focus({ preventScroll:true });
    }

    function close(){
      if(!isOpen) return;
      isOpen = false; seq += 1;
      $("#storeMapView")?.classList.add("hidden");
      document.body.classList.remove("store-map-open");
      const button = $("#storeMapSearch");
      if(button){ button.disabled = false; button.textContent = "이 지역에서 찾기"; }
    }

    $("#storeMapOpen")?.addEventListener("click", () => void open());
    $("#storeMapClose")?.addEventListener("click", () => { close(); $("#storeMapOpen")?.focus({ preventScroll:true }); });
    $("#storeMapSearch")?.addEventListener("click", () => void searchHere());
    $("#storeMapLocate")?.addEventListener("click", () => {
      if(!getPosition()) return toast("현재 위치를 확인하지 못했습니다. 위치 권한을 허용해 주세요.");
      drawUser(); home();
    });
    paintChips();

    return Object.freeze({ apply, close, refresh(){ if(isOpen) drawMarkers(); }, isFiltered:() => filter !== "all" });
  }

  window.BiteBossMapView = Object.freeze({ FILTERS, create });
})();
