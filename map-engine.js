(() => {
  "use strict";

  // One small map interface for every screen. Kakao Maps draws the map; the
  // bundled Leaflet map takes over when Kakao cannot be loaded (offline, key or
  // domain problem, native build).
  const KAKAO_TIMEOUT_MS = 7000;
  let kakaoPromise = null;

  function loadKakao(){
    const key = String(window.BITEBOSS_CONFIG?.kakaoMapKey || "").trim();
    let native = false;
    try{ native = Boolean(window.Capacitor?.isNativePlatform?.()); }catch{}
    if(!key || native) return Promise.resolve(false);
    if(window.kakao?.maps?.Map) return Promise.resolve(true);
    return kakaoPromise ||= new Promise(resolve => {
      const done = ok => {
        clearTimeout(timer);
        if(!ok) kakaoPromise = null; // try again the next time a map opens
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), KAKAO_TIMEOUT_MS);
      const script = document.createElement("script");
      script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false`;
      script.onload = () => {
        try{ window.kakao.maps.load(() => done(Boolean(window.kakao?.maps?.Map))); }
        catch(error){ console.warn("BiteBoss Kakao map:", error); done(false); }
      };
      script.onerror = () => { script.remove(); console.warn("BiteBoss Kakao map: not available"); done(false); };
      document.head.appendChild(script);
    });
  }

  function dot(kind, title){
    const node = document.createElement("div");
    node.className = `map-dot is-${kind}`;
    if(title) node.title = title;
    return node;
  }
  function pressable(node, onClick, title){
    if(!onClick) return node;
    node.tabIndex = 0;
    node.setAttribute("role", "button");
    if(title) node.setAttribute("aria-label", title);
    node.addEventListener("click", event => { event.stopPropagation(); onClick(); });
    node.addEventListener("keydown", event => {
      if(event.key === "Enter" || event.key === " "){ event.preventDefault(); onClick(); }
    });
    return node;
  }

  // Zoom numbers follow the usual web scale (17 = street); Kakao counts the other way.
  const toLevel = zoom => Math.max(1, Math.min(14, Math.round(20 - zoom)));

  function kakaoMap(el, options){
    const K = window.kakao.maps;
    const at = p => new K.LatLng(p[0], p[1]);
    const map = new K.Map(el, { center:at(options.center || [37.5665, 126.978]), level:toLevel(options.zoom || 16), scrollwheel:options.wheel !== false });
    if(options.minZoom) map.setMaxLevel(toLevel(options.minZoom));
    if(options.controls) map.addControl(new K.ZoomControl(), K.ControlPosition.RIGHT);
    const on = (name, handler) => handler && K.event.addListener(map, name, handler);
    on("dragstart", options.onDragStart);
    on("idle", options.onMoveEnd);
    on("zoom_changed", options.onZoom);
    on("click", options.onClick);
    const api = {
      kind:"kakao",
      setView(point, zoom){ if(zoom) map.setLevel(toLevel(zoom)); map.setCenter(at(point)); },
      fit(points, { padding = 40, top = padding, bottom = padding, maxZoom = 17 } = {}){
        const bounds = new K.LatLngBounds();
        points.forEach(point => bounds.extend(at(point)));
        map.setBounds(bounds, top, padding, bottom, padding);
        if(map.getLevel() < toLevel(maxZoom)) map.setLevel(toLevel(maxZoom));
      },
      zoom:() => 20 - map.getLevel(),
      center(){ const c = map.getCenter(); return [c.getLat(), c.getLng()]; },
      corner(){ const c = map.getBounds().getNorthEast(); return [c.getLat(), c.getLng()]; },
      contains:point => map.getBounds().contain(at(point)),
      pixel(point){ const p = map.getProjection().containerPointFromCoords(at(point)); return [p.x, p.y]; },
      pin(point, node, { onClick, title = "", z = 0 } = {}){
        const overlay = new K.CustomOverlay({ map, position:at(point), content:pressable(node, onClick, title), xAnchor:.5, yAnchor:.5, zIndex:z, clickable:Boolean(onClick) });
        return Object.assign(() => overlay.setMap(null), { move:next => overlay.setPosition(at(next)) });
      },
      circle(point, radius){
        const circle = new K.Circle({ map, center:at(point), radius, strokeWeight:1, strokeColor:"#2f6fed", strokeOpacity:.25, fillColor:"#2f6fed", fillOpacity:.08 });
        return () => circle.setMap(null);
      },
      relayout(){ const c = map.getCenter(); map.relayout(); map.setCenter(c); },
      destroy(){ el.replaceChildren(); }
    };
    return api;
  }

  function leafletMap(el, options){
    const L = window.L;
    const map = L.map(el, { zoomControl:Boolean(options.controls), attributionControl:true, minZoom:options.minZoom || 7, scrollWheelZoom:options.wheel !== false });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom:19, attribution:"&copy; OpenStreetMap contributors" }).addTo(map);
    map.setView(options.center || [37.5665, 126.978], options.zoom || 16, { animate:false });
    const on = (name, handler) => handler && map.on(name, () => handler());
    on("dragstart", options.onDragStart);
    on("moveend", options.onMoveEnd);
    on("zoomend", options.onZoom);
    on("click", options.onClick);
    return {
      kind:"leaflet",
      setView:(point, zoom) => map.setView(point, zoom || map.getZoom(), { animate:false }),
      fit:(points, { padding = 40, top = padding, bottom = padding, maxZoom = 17 } = {}) => map.fitBounds(points, { paddingTopLeft:[padding, top], paddingBottomRight:[padding, bottom], maxZoom, animate:false }),
      zoom:() => map.getZoom(),
      center(){ const c = map.getCenter(); return [c.lat, c.lng]; },
      corner(){ const c = map.getBounds().getNorthEast(); return [c.lat, c.lng]; },
      contains:point => map.getBounds().contains(point),
      pixel(point){ const p = map.latLngToContainerPoint(point); return [p.x, p.y]; },
      pin(point, node, { onClick, title = "", z = 0 } = {}){
        const holder = document.createElement("div");
        holder.className = "map-pin-holder";
        holder.append(pressable(node, onClick, title));
        const marker = L.marker(point, { icon:L.divIcon({ className:"map-pin-wrap", html:holder, iconSize:[0, 0] }), keyboard:false, interactive:Boolean(onClick), zIndexOffset:z }).addTo(map);
        return Object.assign(() => marker.remove(), { move:next => marker.setLatLng(next) });
      },
      circle(point, radius){
        const circle = L.circle(point, { radius, weight:1, color:"#2f6fed", opacity:.25, fillColor:"#2f6fed", fillOpacity:.08, interactive:false }).addTo(map);
        return () => circle.remove();
      },
      relayout:() => map.invalidateSize(),
      destroy:() => map.remove()
    };
  }

  // Resolves to a map, or null when neither map can be shown.
  async function create(el, options = {}, ensureLeaflet = async () => Boolean(window.L)){
    if(await loadKakao() && el.isConnected){
      try{ return kakaoMap(el, options); }
      catch(error){ console.warn("BiteBoss Kakao map:", error); el.replaceChildren(); }
    }
    if(!el.isConnected || !(window.L || await ensureLeaflet()) || !window.L) return null;
    return leafletMap(el, options);
  }

  window.BiteBossMap = Object.freeze({ create, dot });
})();
