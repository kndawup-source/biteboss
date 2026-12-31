(() => {
  "use strict";

  // Challenge screen: quick filters and the map view of the same stores.
  const FILTERS = Object.freeze([
    { id:"all", label:"전체", test:() => true },
    { id:"empty", label:"미점령", test:store => !hasBoss(store) },
    { id:"boss", label:"점령 중", test:store => hasBoss(store) },
    { id:"benefit", label:"혜택", test:store => hasBenefit(store) }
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
    const { $, sb, getStores, getPosition, onFilter, openStore, mark:bossMark, sheriffs, isMine, categoryLabel, formatDistance, haversine, ensureLeaflet, toast, markBenefits, askLocation } = deps;
    let filter = "all", drawn = "", map = null, pins = [], userPin = null, extra = new Map(), selected = "", seq = 0, walkers = new Map(), walking = 0, chosen = "", isOpen = false, movedByUser = false, opening = null;

    const active = () => FILTERS.find(item => item.id === filter) || FILTERS[0];
    const apply = rows => filter === "all" ? rows : rows.filter(active().test);

    function paintChips(){
      document.querySelectorAll("[data-store-filters]").forEach(box => {
        if(!box.children.length) box.replaceChildren(...FILTERS.map(item => {
          const chip = document.createElement("button");
          chip.type = "button"; chip.dataset.storeFilter = item.id; chip.textContent = item.label;
          chip.addEventListener("click", () => {
            filter = item.id;
            paintChips(); onFilter(); if(isOpen){ select(""); drawMarkers(); drawBots(); }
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

    // Stores whose marks would overlap on screen share one mark with their number.
    // Closest in, stores in the same building are fanned out so each can be pressed.
    const GROUP_PX = 46, STACK_PX = 24, SINGLE_ZOOM = 18;
    function groups(list, reach){
      const open = [];
      list.forEach(store => {
        const [x, y] = map.pixel(coords(store));
        const near = open.find(group => Math.hypot(group.x - x, group.y - y) < reach);
        if(near) near.stores.push(store);
        else open.push({ x, y, stores:[store] });
      });
      return open.map(group => group.stores);
    }
    function fan(index, count){
      if(count < 2) return "";
      const radius = Math.max(24, count * 38 / (2 * Math.PI)), angle = 2 * Math.PI * index / count - Math.PI / 2;
      return `translate(${Math.round(Math.cos(angle) * radius)}px,${Math.round(Math.sin(angle) * radius)}px)`;
    }
    function drawGroup(group){
      const taken = group.some(hasBoss);
      const node = document.createElement("div");
      node.className = `store-group${taken ? " has-boss" : ""}${group.some(hasBenefit) ? " has-benefit" : ""}${group.some(store => String(store.id) === selected) ? " is-selected" : ""}`;
      node.textContent = String(group.length);
      const points = group.map(coords);
      pins.push(map.pin(points[0], node, {
        title:`매장 ${group.length}곳 확대해서 보기`,
        z:300,
        onClick:() => {
          const before = map.zoom();
          map.fit(points, { padding:50, ...room(), maxZoom:SINGLE_ZOOM });
          if(map.zoom() <= before) map.setView(points[0], Math.min(SINGLE_ZOOM, before + 2));
          drawMarkers();
        }
      }));
    }

    // Skips the redraw when nothing on the map changed, so faces do not blink.
    function drawKey(){
      return JSON.stringify([map.zoom(), selected, apply(rows()).map(store => [store.id, coords(store), store.name, bossMark(store), hasBenefit(store)])]);
    }
    function drawMarkers(){
      if(!map) return;
      void sheriffs?.sync(map.center()).then(changed => { if(changed && isOpen) drawMarkers(); });
      const key = drawKey();
      if(pins.length && key === drawn) return;
      drawn = key;
      pins.forEach(remove => remove());
      pins = [];
      const close = map.zoom() >= SINGLE_ZOOM;
      groups(apply(rows()), close ? STACK_PX : GROUP_PX).forEach(group => {
        if(!close && group.length > 1) return drawGroup(group);
        group.forEach((store, index) => drawStore(store, fan(index, group.length)));
      });
    }
    function drawStore(store, transform){
      const id = String(store.id), boss = bossName(store);
      const node = document.createElement("div");
      node.className = `store-pin${hasBoss(store) ? " has-boss" : ""}${isMine(store) ? " is-mine" : ""}${hasBenefit(store) ? " has-benefit" : ""}${id === selected ? " is-selected" : ""}`;
      node.innerHTML = bossMark(store);
      node.style.transform = transform;
      const label = document.createElement("span");
      label.textContent = store.name || "매장";
      node.append(label);
      pins.push(map.pin(coords(store), node, {
        title:`${store.name || "매장"}${boss ? `, 보스 ${boss}` : sheriffs?.of(store) ? `, ${sheriffs.of(store).name}` : ", 미점령"}`,
        z:id === selected ? 1000 : hasBenefit(store) ? 200 : hasBoss(store) ? 100 : 1,
        onClick:() => select(id)
      }));
    }

    // Characters walk between stores; the map moves them every second and asks for their next steps once a minute.
    // Seen from afar, those that would overlap share one mark with their number, beside the stores' own numbers.
    const CROWD_PX = 40, CROWD_ZOOM = 15;
    function crowds(list){
      const far = map.zoom() < CROWD_ZOOM, open = [];
      list.forEach(bot => {
        const { point } = sheriffs.placeOf(bot), [x, y] = far ? map.pixel(point) : [0, 0];
        const near = far && String(bot.id) !== chosen ? open.find(crowd => crowd.hunter === Boolean(bot.hunter) && Math.hypot(crowd.x - x, crowd.y - y) < CROWD_PX) : null;
        if(near) near.points.push(point); else open.push({ id:String(bot.id), bot, hunter:Boolean(bot.hunter), x, y, points:[point] });
      });
      return open;
    }
    function drawBots(){
      if(!map || !sheriffs) return;
      const open = crowds(isOpen && filter !== "benefit" ? sheriffs.walkers() : []), ids = new Set(open.map(crowd => crowd.id));
      const far = map.zoom() < CROWD_ZOOM;
      walkers.forEach((pin, id) => { if(!ids.has(id)){ pin.remove(); walkers.delete(id); } });
      open.forEach(({ id, bot, hunter, points }) => {
        let pin = walkers.get(id);
        if(!pin){
          const node = document.createElement("div"), count = document.createElement("b");
          node.innerHTML = window.BiteBossSheriff.iconOf(bot);
          node.append(count);
          pin = { node, count, points };
          pin.remove = map.pin(points[0], node, { title:`${bot.name}, 봇`, z:hunter ? 900 : 800, onClick:() => pin.points.length > 1 ? map.fit(pin.points, { padding:60, ...room(), maxZoom:CROWD_ZOOM }) : showBot(id) });
          walkers.set(id, pin);
        }
        pin.points = points;
        const look = `bot-pin${hunter ? " is-hunter" : ""}${far ? " is-far" : ""}`, text = points.length > 1 ? String(points.length) : "";
        if(pin.node.className !== look) pin.node.className = look;
        if(pin.count.textContent !== text) pin.count.textContent = text;
        pin.remove.move(points[0]);
      });
      if(chosen) showBot(chosen, true);
    }
    function walk(){
      clearInterval(walking);
      if(!sheriffs) return;
      let ticks = 0;
      const ask = () => void sheriffs.sync(map ? map.center() : undefined).then(changed => { if(!isOpen) return; drawBots(); if(changed) drawMarkers(); });
      ask();
      walking = setInterval(() => {
        if(document.hidden) return;
        drawBots();
        if((ticks += 1) % 5 === 0) ask();
      }, 1000);
    }
    function showBot(id, again = false){
      const bot = sheriffs.walkers().find(item => String(item.id) === String(id));
      if(!bot){ if(again) select(""); return; }
      if(!again){ select(""); chosen = String(id); }
      const card = $("#storeMapCard"), { resting, minutes, leaves } = sheriffs.placeOf(bot);
      const name = document.createElement("strong"), state = document.createElement("small"), copy = document.createElement("span"), mark = document.createElement("span");
      const line = resting && bot.at_store ? `${bot.at_name} 지키는 중 · ${leaves}분 남음` : resting || !bot.store_name ? "잠시 쉬는 중" : `${bot.store_name} 쪽으로 이동 · ${minutes}분 후 도착`;
      if(again && card.dataset.line === line) return;
      card.dataset.line = line;
      mark.className = `boss-mark is-sheriff${bot.hunter ? " is-hunter" : ""}`; mark.innerHTML = `<i>${window.BiteBossSheriff.iconOf(bot)}</i>`;
      name.innerHTML = window.BiteBossSheriff.nameHtml("");
      name.querySelector(".bot-name > span").textContent = bot.name;
      state.textContent = line;
      copy.className = "store-map-card-copy"; copy.append(name, state);
      card.replaceChildren(mark, copy);
      card.setAttribute("aria-label", `${bot.name}, 봇, ${line}`);
      const store = resting && bot.at_store ? { id:bot.at_store, name:bot.at_name } : { id:bot.store_id, name:bot.store_name };
      card.onclick = () => { if(store.id) void openStore(store); };
      card.classList.remove("hidden");
    }

    function drawUser(){
      userPin?.();
      const at = getPosition()?.coords;
      userPin = at && map ? map.pin([at.latitude, at.longitude], window.BiteBossMap.dot("me", "내 위치")) : null;
    }

    function select(id){
      selected = String(id || ""); chosen = "";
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
        state.textContent = [hasBoss(store) ? boss || "점령 중" : sheriffs?.of(store) ? sheriffs.of(store).name : "미점령", hasBenefit(store) ? "혜택 있음" : ""].filter(Boolean).join(" · ");
        copy.append(name, meta, state);
        card.append(copy);
        card.setAttribute("aria-label", `${store.name || "매장"} 상세 보기`);
        card.onclick = () => openStore(store);
      }
      drawMarkers();
    }

    async function searchHere(){
      const button = $("#storeMapSearch");
      const run = ++seq, center = map.center(), corner = map.corner();
      const radius = Math.min(MAX_RADIUS_M, Math.max(300, Math.round(haversine(center[0], center[1], corner[0], corner[1]))));
      button.disabled = true; button.textContent = "찾는 중";
      let result;
      try{ result = await sb.rpc("biteboss_nearby_stores_v631", { p_lat:center[0], p_lng:center[1], p_radius_m:radius, p_limit:MAX_ROWS }); }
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
      extra = new Map(markBenefits(result.data).map(store => {
        const spot = coords(store);
        return [String(store.id), { ...store, distance_m:at && spot ? Math.round(haversine(at.latitude, at.longitude, spot[0], spot[1])) : null }];
      }));
      button.classList.add("hidden");
      movedByUser = false;
      if(!apply(rows()).some(store => map.contains(coords(store)))) toast("이 지역에는 조건에 맞는 매장이 없습니다.");
      drawMarkers();
    }

    // The map runs behind the filters, the buttons and the menu: keep stores out from under them.
    function room(){
      const top = $("#storeMapView .store-filters"), buttons = $("#storeMapClose"), canvas = $("#storeMapCanvas");
      const area = canvas.getBoundingClientRect();
      return { top:Math.round(top.getBoundingClientRect().bottom - area.top) + 40, bottom:Math.max(40, Math.round(area.bottom - buttons.getBoundingClientRect().top) + 30) };
    }

    const ABOVE = 70;
    let backTo = null;
    // iPhone Safari cuts fixed layers at its address bar; the installed app does not.
    function layInPage(view){
      const inSafari = Boolean(window.CSS?.supports?.("-webkit-touch-callout", "none")) && window.navigator.standalone !== true && !window.Capacitor?.isNativePlatform?.();
      view.classList.toggle("is-page", inSafari);
      backTo = inSafari ? Math.max(0, Math.round(window.scrollY || 0)) : null;
      if(inSafari) view.style.setProperty("--map-top", `${Math.max(backTo, ABOVE) - ABOVE}px`);
    }

    // Only what lies above the scroll position shows behind the clock, so the page moves down past the map's upper edge.
    function showAbove(){
      if(backTo !== null) window.scrollTo(0, Math.max(backTo, ABOVE));
    }

    function home(){
      const at = getPosition()?.coords;
      if(at){ map.setView([at.latitude, at.longitude], 16); return; }
      const points = rows().slice(0, 30).map(coords);
      if(points.length) map.fit(points, { padding:50, ...room(), maxZoom:16 });
      else map.setView([37.5665, 126.978], 13);
    }

    async function open(){
      const view = $("#storeMapView");
      if(isOpen || !view) return;
      isOpen = true;
      layInPage(view);
      view.classList.remove("hidden");
      showAbove();
      document.body.classList.add("store-map-open");
      if(!map){
        const canvas = $("#storeMapCanvas");
        let redraw = 0;
        const names = () => {
          if(!map) return;
          canvas.classList.toggle("show-names", map.zoom() >= 17);
          clearTimeout(redraw);
          redraw = setTimeout(() => { if(isOpen) drawMarkers(); }, 60);
        };
        opening ||= window.BiteBossMap.create(canvas, {
          minZoom:10,
          onZoom:names,
          onDragStart:() => { movedByUser = true; },
          onMoveEnd:() => { if(movedByUser) $("#storeMapSearch").classList.remove("hidden"); },
          onClick:() => select("")
        }, ensureLeaflet).catch(error => { console.warn("BiteBoss map:", error); return null; });
        const made = await opening;
        opening = null;
        if(!made){
          close();
          toast("지도를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
          return;
        }
        if(!map){ map = made; home(); names(); }
      }
      if(!isOpen) return;
      map.relayout();
      drawUser(); drawMarkers(); walk();
      $("#storeMapClose").focus({ preventScroll:true });
    }

    function close(){
      if(!isOpen) return;
      isOpen = false; seq += 1;
      clearInterval(walking); drawBots();
      $("#storeMapView")?.classList.add("hidden");
      document.body.classList.remove("store-map-open");
      if(backTo !== null) window.scrollTo(0, backTo);
      backTo = null;
      const button = $("#storeMapSearch");
      if(button){ button.disabled = false; button.textContent = "이 지역에서 찾기"; }
    }

    $("#storeMapOpen")?.addEventListener("click", () => void open());
    $("#storeMapClose")?.addEventListener("click", () => { close(); $("#storeMapOpen")?.focus({ preventScroll:true }); });
    $("#storeMapSearch")?.addEventListener("click", () => void searchHere());
    $("#storeMapLocate")?.addEventListener("click", async () => {
      if(!getPosition() && await askLocation()) return;
      if(!getPosition()) return toast("현재 위치를 확인하지 못했습니다. 위치 권한을 허용해 주세요.");
      drawUser(); home();
    });
    paintChips();

    return Object.freeze({ apply, close, refresh(){ if(isOpen) drawMarkers(); }, isFiltered:() => filter !== "all", showsFar:() => filter === "boss" || filter === "benefit" });
  }

  window.BiteBossMapView = Object.freeze({ FILTERS, create });
})();
