(() => {
  "use strict";

  // Domain module. Shared dependencies are injected by app.js through
  // live accessors; private state belongs to this module.
  function createGameCapture(bridge){
    let claimInFlight = false;

    let scanner = null;

    // A store QR opened while signed out is kept until login/registration
    // finishes. Location and QR validity are still checked by the server.
    let pendingClaim = null;
    const PENDING_CLAIM_TTL_MS = 10 * 60 * 1000;

    function captureCooldownActive(){
      const until = bridge.captureCooldown?.cooldown_until || null;
      return Boolean(bridge.captureCooldown?.active && until && new Date(until).getTime() > Date.now());
    }

    async function loadCaptureCooldownStatus(force=false){
      if(!bridge.playerSession?.authenticated){
        bridge.captureCooldown = null;
        return null;
      }
      if(!force && bridge.captureCooldown?.loaded_at && Date.now()-bridge.captureCooldown.loaded_at < 15000){
        return bridge.captureCooldown;
      }
      try{
        const {data,error}=await sb.rpc("biteboss_capture_cooldown_status_v7514");
        if(error){
          if(!String(error.message||"").includes("biteboss_capture_cooldown_status_v7514")) console.warn("BiteBoss capture cooldown:",error);
          return bridge.captureCooldown;
        }
        bridge.captureCooldown={...(data||{}),loaded_at:Date.now()};
        return bridge.captureCooldown;
      }catch(error){
        console.warn("BiteBoss capture cooldown:",error);
        return bridge.captureCooldown;
      }
    }

    function captureCooldownMessage(){
      if(!captureCooldownActive()) return "";
      return `다음 매장 점령까지 ${(0, bridge.formatRemaining)(bridge.captureCooldown.cooldown_until)} 남음`;
    }

    function hasRecentLocalOwnership(storeId){
      const key=String(storeId||"").trim();
      if(!key) return false;
      const ownedAt=Number(bridge.locallyOwnedStoreIds.get(key) || 0);
      if(!ownedAt) return false;
      if(Date.now()-ownedAt <= bridge.RUNTIME.localOwnershipGraceMs) return true;
      bridge.locallyOwnedStoreIds.delete(key);
      return false;
    }

    function currentUserIdSet(){
      return new Set([
        bridge.playerSession?.player_user_id,
        bridge.profile?.user_id,
        bridge.authUser?.id
      ].filter(Boolean).map(String));
    }

    function isMyBossStore(store){
      const storeId=String(store?.id || "").trim();
      if(!storeId) return false;
      if(hasRecentLocalOwnership(storeId)) return true;

      const role=bridge.storeRoleMap.get(storeId)||{};
      if(role.is_my_boss_store || role.my_role === "boss") return true;

      const bossUserId=String(store.current_boss_user_id || store.boss_user_id || "");
      if(bossUserId && currentUserIdSet().has(bossUserId)) return true;

      const myNickname=String(bridge.profile?.nickname || bridge.playerSession?.nickname || "").trim();
      const bossNickname=String(store.current_boss_nickname || "").trim();
      return Boolean(myNickname && bossNickname && myNickname === bossNickname);
    }

    function markStoreOwnedLocally(store){
      const storeId=String(store?.id || "").trim();
      if(!storeId) return;
      bridge.locallyOwnedStoreIds.set(storeId,Date.now());
      const previous=bridge.storeRoleMap.get(storeId)||{};
      bridge.storeRoleMap.set(storeId,{...previous,store_id:storeId,is_my_boss_store:true,my_role:"boss"});
    }

    function reconcileTakeoverOwnership(){
      if(!bridge.takeoverUi?.storeId) return;
      const activeStore=bridge.stores.find(item=>String(item.id)===String(bridge.takeoverUi.storeId));
      if(!activeStore || isMyBossStore(activeStore) || (0, bridge.isMyManagedStore)(activeStore)) closeTakeoverUi();
    }

    function currentTakeoverVisualRemaining(){
      if(!bridge.takeoverUi) return 0;
      if(bridge.TAKEOVER_IDLE_STATES.has(String(bridge.takeoverUi.status||""))){
        return Math.max(0,Number(bridge.takeoverRemaining||0));
      }
      const elapsed=Math.max(0,(Date.now()-bridge.takeoverLastServerAt)/1000);
      return Math.max(0,Number(bridge.takeoverRemaining||0)-elapsed);
    }

    function takeoverModeLabel(mode){
      return ({takeover:"점령 중",challenge:"도전 중",retake:"탈환 중",hot:"도전 중",reclaim:"점령 연장 중"})[String(mode||"")] || "점령 중";
    }

    function takeoverModeFromStore(store){
      const role=bridge.storeRoleMap.get(String(store?.id||""))||{};
      if((0, bridge.isManagedStoreRole)(role)) return "takeover";
      if(role.was_previous_boss || role.can_retake) return "retake";
      if(Number(store?.challenges_24h||0)>=Number(bridge.config.hot_store_challenges_24h||5) || store?.is_hot) return "hot";
      const boss=String(store?.current_boss_nickname||"").trim();
      return boss && boss!=="No Boss" && boss!=="미점령" ? "challenge" : "takeover";
    }

    function storeBossLabel(store){
      const boss=String(store?.current_boss_nickname||store?.boss_nickname||"").trim();
      return boss==="No Boss" || boss==="미점령" ? "" : boss;
    }

    function bossFace(url,name,className){
      const src=String(url||"").trim();
      const initial=Array.from(String(name||"").trim())[0]||"B";
      return src
        ? `<img class="boss-face ${className}" src="${(0, bridge.escapeAttr)(src)}" alt="" decoding="async"/>`
        : `<span class="boss-face ${className}" aria-hidden="true">${(0, bridge.escapeHtml)(initial)}</span>`;
    }

    function takeoverRivalMarkup(store,mode){
      if(mode==="reclaim") return "";
      const boss=storeBossLabel(store);
      const sheriff=boss ? null : bridge.sheriffs?.of(store);
      if(sheriff) return `<span class="boss-face is-small is-sheriff${sheriff.hunter ? " is-hunter" : ""}" aria-hidden="true">${window.BiteBossSheriff.iconOf(sheriff)}</span><span>${sheriff.hunter ? "뺏은 헌터" : "지키는 가드"}<b>${window.BiteBossSheriff.nameHtml((0, bridge.escapeHtml)(sheriff.name))}</b></span>`;
      if(!boss) return "";
      return `${bossFace(store?.current_boss_avatar_url||store?.boss_avatar_url,boss,"is-small")}<span>지금 보스<b>${(0, bridge.escapeHtml)(boss)}</b></span>`;
    }

    function takeoverFallbackSeconds(){
      // One authoritative capture clock: presence/dwell time.
      // takeover-session RPC is used for eligibility/cooldown/mode only.
      return Math.max(30,Number(bridge.config.gps_dwell_seconds||30));
    }

    function showTakeoverUi(store,state={}){
      if(!store?.id || bridge.takeoverCancelledLocally || (0, bridge.isMyManagedStore)(store)) return;
      const requestedMode=String(state.mode||"");
      if(isMyBossStore(store) && requestedMode!=="reclaim"){
        if(bridge.takeoverUi?.storeId===String(store.id)) closeTakeoverUi();
        return;
      }
      const screen=(0, bridge.$)("#takeoverScreen");
      if(!screen) return;
      const mode=String(state.mode||takeoverModeFromStore(store));
      const required=Math.max(5,Number(state.required_seconds||takeoverFallbackSeconds(mode)));
      const remaining=Math.max(0,Number(state.remaining_seconds ?? required));
      bridge.takeoverUi={storeId:String(store.id),storeName:String(store.name||"매장"),mode,status:String(state.status||"tracking")};
      screen.dataset.mode=mode;
      screen.dataset.status=String(state.status||"tracking");
      bridge.takeoverRequired=required;
      bridge.takeoverRemaining=remaining;
      bridge.takeoverLastServerAt=Date.now();
      (0, bridge.$)("#takeoverEyebrow").textContent=takeoverModeLabel(mode);
      (0, bridge.$)("#takeoverStoreName").textContent=bridge.takeoverUi.storeName;
      const rival=(0, bridge.$)("#takeoverRival");
      if(rival) rival.innerHTML=takeoverRivalMarkup(store,mode);
      updateTakeoverUi(state.status||"tracking",state.reason||"");
      screen.classList.remove("hidden");
      document.body.classList.add("takeover-active");
      (0, bridge.renderTakeoverAd)((0, bridge.activeCampaignFor)("takeover"));
      startTakeoverUiTicker();
      const storeId=String(store.id);
      const kind=window.BiteBossWaitGame?.pick(bridge.config,storeId)||"";
      if(kind){
        const art=key=>String(bridge.config[key]||"").trim();
        const game=window.BiteBossWaitGame?.start((0, bridge.$)("#waitGame"),{
          kind, character:art("wait_game_character"), bonus:art("wait_game_bonus"), bomb:art("wait_game_bomb"),
          onScore:score=>void saveWaitGameScore(storeId,kind,score,game)
        });
        if(game) void Promise.resolve(sb.rpc("biteboss_wait_game_top_v1033",{p_store_id:storeId,p_game:kind})).then(({data,error})=>{ if(!error) game.setTop(withFace(data)); }).catch(()=>{});
      }
    }

    // Someone without a picture of their own gets the app's default one, as everywhere else.
    const withFace=top=>top?.name ? {...top,avatar_url:top.avatar_url || String(bridge.config.default_profile_image_url || "")} : top;

    // Scores are only for fun: a failed save never touches the capture.
    async function saveWaitGameScore(storeId,kind,score,game){
      if(!bridge.playerSession?.authenticated) return;
      try{
        const {data,error}=await sb.rpc("biteboss_wait_game_submit_v1033",{p_store_id:storeId,p_game:kind,p_score:Math.min(100,score)});
        if(!error && data?.ok) game?.setTop(withFace(data.top));
      }catch{}
    }

    function startTakeoverUiTicker(){
      if(bridge.takeoverUiTimer) return;
      bridge.takeoverUiTimer=window.setInterval(()=>{
        if(!bridge.takeoverUi || bridge.TAKEOVER_IDLE_STATES.has(String(bridge.takeoverUi.status||""))) return;
        const elapsed=Math.max(0,(Date.now()-bridge.takeoverLastServerAt)/1000);
        const visual=Math.max(0,bridge.takeoverRemaining-elapsed);
        renderTakeoverCount(visual);
      },bridge.RUNTIME.takeoverUiTickMs);
    }

    function setTakeoverCountDisplay(value){
      const count=(0, bridge.$)("#takeoverCount");
      if(!count) return;
      if(typeof value === "string"){
        count.classList.add("is-word");
        count.innerHTML=`<span class="takeover-word">${(0, bridge.escapeHtml)(value)}</span>`;
        count.setAttribute("aria-label",value);
        return;
      }
      const whole=Math.max(0,Math.ceil(Number(value||0)));
      count.classList.remove("is-word");
      if(!count.querySelector(".takeover-seconds")) count.innerHTML='<span class="takeover-seconds"></span>';
      const seconds=count.querySelector(".takeover-seconds");
      const final=whole>0 && whole<=10;
      if(seconds.textContent!==String(whole)){
        seconds.textContent=String(whole);
        if(final){ seconds.classList.remove("is-beat"); void seconds.offsetWidth; seconds.classList.add("is-beat"); }
      }
      count.setAttribute("aria-label",`${whole}초`);
      count.classList.toggle("is-final",final);
    }

    function renderTakeoverCount(seconds){
      const bar=(0, bridge.$)("#takeoverProgressBar");
      setTakeoverCountDisplay(seconds);
      if(bar){
        const done=bridge.takeoverRequired>0 ? Math.max(0,Math.min(100,(1-Number(seconds||0)/bridge.takeoverRequired)*100)) : 0;
        bar.style.width=`${done}%`;
        (0, bridge.$)("#takeoverScreen")?.style.setProperty("--done",String(done));
      }
    }

    function updateTakeoverUi(status,reason=""){
      if(!bridge.takeoverUi) return;
      bridge.takeoverUi.status=String(status||"tracking");
      const screen=(0, bridge.$)("#takeoverScreen");
      if(screen){ screen.dataset.status=bridge.takeoverUi.status; screen.dataset.mode=bridge.takeoverUi.mode||"takeover"; }
      const label=(0, bridge.$)("#takeoverStatus");
      const count=(0, bridge.$)("#takeoverCount");
      if(status==="hold" || status==="outside"){
        if(label) label.textContent=reason==="SUSPICIOUS_SPEED" ? "위치를 확인하고 있어요" : "매장 안으로 돌아와 주세요";
        count?.classList.add("is-hold");
      }else if(status==="low_accuracy"){
        if(label) label.textContent="위치를 확인하고 있어요";
        count?.classList.add("is-hold");
      }else if(status==="cancelled"){
        if(label) label.textContent="취소됐어요. 매장 안에서 다시 시작해 주세요";
        count?.classList.add("is-hold");
      }else if(status==="ready"){
        if(label) label.textContent="점령 판정 중…";
        count?.classList.remove("is-hold");
        renderTakeoverCount(0);
      }else{
        if(label) label.textContent="매장 안에 머물러 주세요";
        count?.classList.remove("is-hold");
      }
      renderTakeoverCount(bridge.takeoverRemaining);
    }

    function syncTakeoverUi(store,state={}){
      if(!store?.id) return;
      const requestedMode=String(state.mode||"");
      if(isMyBossStore(store) && requestedMode!=="reclaim"){
        if(bridge.takeoverUi?.storeId===String(store.id)) closeTakeoverUi();
        return;
      }

      const status=String(state.status||"tracking");
      const storeId=String(store.id);
      const freshSession=!bridge.takeoverUi || bridge.takeoverUi.storeId!==storeId ||
        (["cancelled","ready"].includes(String(bridge.takeoverUi.status||"")) && status==="tracking");

      if(freshSession){
        showTakeoverUi(store,state);
        return;
      }

      const visualNow=currentTakeoverVisualRemaining();
      const incomingRaw=Number(state.remaining_seconds);
      const incomingRemaining=Number.isFinite(incomingRaw) ? Math.max(0,incomingRaw) : visualNow;

      // The server is authoritative, but a delayed GPS/RPC response must never make
      // an active countdown move backwards. A genuinely new session is handled above.
      bridge.takeoverRemaining=Math.min(visualNow,incomingRemaining);
      bridge.takeoverLastServerAt=Date.now();

      const incomingRequired=Number(state.required_seconds);
      if(Number.isFinite(incomingRequired) && incomingRequired>0){
        bridge.takeoverRequired=Math.max(30,incomingRequired);
      }else if(!bridge.takeoverRequired){
        bridge.takeoverRequired=takeoverFallbackSeconds();
      }
      if(state.mode) bridge.takeoverUi.mode=String(state.mode);
      (0, bridge.$)("#takeoverEyebrow").textContent=takeoverModeLabel(bridge.takeoverUi.mode);
      updateTakeoverUi(status,state.reason||"");
    }

    function closeTakeoverUi(delay=0){
      bridge.delayedTakeoverCloseTimer = (0, bridge.clearTimeoutRef)(bridge.delayedTakeoverCloseTimer);

      const run=()=>{
        (0, bridge.$)("#takeoverScreen")?.classList.add("hidden");
        (0, bridge.hideTakeoverAd)();
        window.BiteBossWaitGame?.stop();
        document.body.classList.remove("takeover-active");
        bridge.takeoverUiTimer = (0, bridge.clearIntervalRef)(bridge.takeoverUiTimer);
        bridge.takeoverUi=null; bridge.takeoverRemaining=0; bridge.takeoverRequired=0; bridge.takeoverLastServerAt=0;
        bridge.delayedTakeoverCloseTimer = null;
      };

      if(delay>0){
        bridge.delayedTakeoverCloseTimer = window.setTimeout(run, delay);
      }else{
        run();
      }
    }

    function isTakeoverStoreDismissed(storeId){
      const id=String(storeId||"").trim();
      return Boolean(id && bridge.dismissedTakeoverStores.has(id));
    }

    function dismissTakeoverStore(storeId){
      const id=String(storeId||"").trim();
      if(!id) return;
      bridge.dismissedTakeoverStores.set(id,Date.now());
      if(bridge.preferredTakeoverStoreId===id) bridge.preferredTakeoverStoreId="";
    }

    function pruneDismissedTakeoverStores(pos){
      if(!pos?.coords) return;
      for(const storeId of [...bridge.dismissedTakeoverStores.keys()]){
        const store=bridge.stores.find(item=>String(item?.id||"")===storeId);
        if(!store || !Number.isFinite(Number(store.latitude)) || !Number.isFinite(Number(store.longitude))){
          bridge.dismissedTakeoverStores.delete(storeId);
          continue;
        }
        const distance=(0, bridge.haversineMeters)(
          pos.coords.latitude,
          pos.coords.longitude,
          Number(store.latitude),
          Number(store.longitude)
        );
        if(distance>=bridge.TAKEOVER_DISMISS_RESET_DISTANCE_M) bridge.dismissedTakeoverStores.delete(storeId);
      }
      if(bridge.preferredTakeoverStoreId){
        const preferred=bridge.stores.find(item=>String(item?.id||"")===bridge.preferredTakeoverStoreId);
        if(!preferred || !Number.isFinite(Number(preferred.latitude)) || !Number.isFinite(Number(preferred.longitude))){
          bridge.preferredTakeoverStoreId="";
        }else{
          const distance=(0, bridge.haversineMeters)(
            pos.coords.latitude,
            pos.coords.longitude,
            Number(preferred.latitude),
            Number(preferred.longitude)
          );
          if(distance>=bridge.TAKEOVER_DISMISS_RESET_DISTANCE_M) bridge.preferredTakeoverStoreId="";
        }
      }
    }

    function dismissVisibleTakeoverChoices(){
      const body=(0, bridge.$)("#modalBody");
      if(!body) return;
      body.querySelectorAll("[data-takeover-choice]").forEach(button=>{
        dismissTakeoverStore(String(button.dataset.takeoverChoice||"").trim());
      });
    }

    function dismissNearbyTakeoverCandidates(pos, exceptStoreId=""){
      if(!pos?.coords) return;
      const excluded=String(exceptStoreId||"").trim();
      const radius=Math.max(20,Number(bridge.config.gps_capture_radius_m||bridge.config.gps_radius_m||80));
      bridge.stores.forEach(store=>{
        const id=String(store?.id||"").trim();
        if(!id || id===excluded || isMyBossStore(store)) return;
        if(!Number.isFinite(Number(store.latitude)) || !Number.isFinite(Number(store.longitude))) return;
        const distance=(0, bridge.haversineMeters)(
          pos.coords.latitude,
          pos.coords.longitude,
          Number(store.latitude),
          Number(store.longitude)
        );
        if(distance<=radius) dismissTakeoverStore(id);
      });
    }

    function closeTakeoverChoice(){
      bridge.takeoverChoiceOpen=false;
      (0, bridge.closeModal)();
    }

    function takeoverChoiceCard(row){
      const store=row?.store||{};
      const roleState=bridge.storeRoleMap.get(String(store.id))||{};
      const protectionUntil=roleState.protected_until||store.protected_until||null;
      const protectedNow=Boolean(protectionUntil&&new Date(protectionUntil).getTime()>Date.now());
      const isPartner=String(store.partnership_status||"unclaimed")==="partnered";
      const hasBenefit=Boolean(store.has_benefit||Number(store.active_offer_count||0)>0);
      const boss=String(store.current_boss_nickname||"").trim();
      const bossExists=Boolean(boss&&boss!=="No Boss"&&boss!=="미점령");
      const distance=Number.isFinite(Number(row?.distance))?(0, bridge.formatDistance)(row.distance):(Number.isFinite(Number(store.distance_m))?(0, bridge.formatDistance)(store.distance_m):"");
      const protectionSummary=protectedNow?`보호 ${(0, bridge.formatRemaining)(protectionUntil)} 남음`:"";
      const details=[(0, bridge.categoryLabel)(store.category),distance,protectionSummary].filter(Boolean).join(" · ");
      const badges=[hasBenefit?{label:"혜택",cls:"benefit"}:null].filter(Boolean);
      const cardMode=takeoverModeFromStore(store);
      return `<div class="takeover-choice-row" data-choice-row="${(0, bridge.escapeAttr)(store.id)}">
        <button class="takeover-choice-store" type="button" data-takeover-choice="${(0, bridge.escapeAttr)(store.id)}" aria-label="${(0, bridge.escapeAttr)(store.name||"매장")} 점령 선택">
          <article class="store-card challenge-card mode-${(0, bridge.escapeAttr)(cardMode)} ${isPartner?"is-partner-store":""}">
            <div class="store-card-main">
              ${(0, bridge.bossMarkMarkup)(store)}
              <div class="store-card-copy">
                <div class="store-card-title-row">
                  <strong class="store-card-name">${(0, bridge.escapeHtml)(store.name||"매장")}</strong>
                  ${badges.length?`<div class="store-status-tags">${badges.map(tag=>`<span class="store-status-tag ${tag.cls}">${tag.label}</span>`).join("")}</div>`:""}
                </div>
                <div class="store-card-meta">${bossExists?`<b class="store-card-boss">${(0, bridge.escapeHtml)(boss)}</b> · `:bridge.sheriffs?.of(store)?`${window.BiteBossSheriff.nameHtml((0, bridge.escapeHtml)(bridge.sheriffs.of(store).name))} · `:""}${(0, bridge.escapeHtml)(details)}</div>
              </div>
            </div>
          </article>
        </button>
        <button class="takeover-choice-dismiss" type="button" data-takeover-dismiss="${(0, bridge.escapeAttr)(store.id)}">제외</button>
      </div>`;
    }

    function openTakeoverChoice(rows){
      if(Array.isArray(rows)) rows=rows.filter(row=>!(0, bridge.isMyManagedStore)(row?.store));
      if(bridge.takeoverChoiceOpen||!Array.isArray(rows)||rows.length<2) return false;
      const modal=(0, bridge.$)("#modal");
      if(modal&&!modal.classList.contains("hidden")) return false;
      bridge.takeoverChoiceOpen=true;
      const visibleRows=rows.slice(0,8);
      (0, bridge.openModal)("점령할 매장 선택",`
        <div class="takeover-choice-list">${visibleRows.map(takeoverChoiceCard).join("")}</div>
        ${rows.length>visibleRows.length?`<div class="takeover-choice-more">가까운 매장 ${visibleRows.length}곳을 먼저 표시합니다.</div>`:""}
      `,{type:"notice"});
      const body=(0, bridge.$)("#modalBody");
      body?.querySelectorAll("[data-takeover-choice]").forEach(button=>{
        button.addEventListener("click",()=>{
          bridge.preferredTakeoverStoreId=String(button.dataset.takeoverChoice||"").trim();
          bridge.takeoverCancelledLocally=false;
          bridge.takeoverCancelResetTimer=(0, bridge.clearTimeoutRef)(bridge.takeoverCancelResetTimer);
          closeTakeoverChoice();
          void tickPresenceTracking();
        });
      });
      body?.querySelectorAll("[data-takeover-dismiss]").forEach(button=>{
        button.addEventListener("click",()=>{
          const storeId=String(button.dataset.takeoverDismiss||"").trim();
          dismissTakeoverStore(storeId);
          button.closest("[data-choice-row]")?.remove();
          const remaining=[...body.querySelectorAll("[data-takeover-choice]")].filter(item=>!bridge.dismissedTakeoverStores.has(String(item.dataset.takeoverChoice||"")));
          if(remaining.length===1){bridge.preferredTakeoverStoreId=String(remaining[0].dataset.takeoverChoice||"").trim();closeTakeoverChoice();void tickPresenceTracking();}
          else if(remaining.length===0) closeTakeoverChoice();
        });
      });
      return true;
    }

    function cancelTakeoverUi(){
      const cancelledStoreId=String(bridge.takeoverUi?.storeId||"").trim();
      if(cancelledStoreId) dismissTakeoverStore(cancelledStoreId);
      bridge.takeoverCancelledLocally=true;
      closeTakeoverUi();
      bridge.takeoverCancelResetTimer = (0, bridge.clearTimeoutRef)(bridge.takeoverCancelResetTimer);
      bridge.takeoverCancelResetTimer = window.setTimeout(()=>{
        bridge.takeoverCancelledLocally=false;
        bridge.takeoverCancelResetTimer=null;
      },Math.max(1200,Number(bridge.config.gps_presence_ping_seconds||10)*250));
      (0, bridge.showTakeoverCancelledNotice)();
    }

    async function pingTakeoverSession(store,pos){
      if(!store?.id || !pos?.coords || !window.sb || (0, bridge.isMyManagedStore)(store)) return null;
      try{
        const {data,error}=await sb.rpc("biteboss_takeover_session_ping_v8280",{
          p_store_id:String(store.id),
          p_lat:Number(pos.coords.latitude),
          p_lng:Number(pos.coords.longitude),
          p_accuracy_m:Number.isFinite(pos.coords.accuracy)?Number(pos.coords.accuracy):null
        });
        if(error){
          if(!String(error.message||"").includes("biteboss_takeover_session_ping_v8280")) console.warn("BiteBoss takeover session:",error);
          return null;
        }
        return data||null;
      }catch{return null;}
    }

    function startPresenceTracking(){
      stopPresenceTracking();
      if(document.hidden || !window.sb) return;
      if(!bridge.playerSession?.authenticated){
        bridge.presenceBlockedReason = "MEMBER_LOGIN_REQUIRED";
        (0, bridge.renderStores)();
        return;
      }

      const intervalSeconds = Math.max(5, Number(bridge.config.gps_presence_ping_seconds || 10));
      tickPresenceTracking();
      bridge.presenceTimer = window.setInterval(tickPresenceTracking, intervalSeconds * 1000);
    }

    function stopPresenceTracking(){
      bridge.presenceTimer = (0, bridge.clearIntervalRef)(bridge.presenceTimer);
    }

    async function tickPresenceTracking(){
      if(bridge.presenceBusy || document.hidden || !window.sb) return;
      bridge.presenceBusy = true;

      // Global capture cooldown is authoritative for every automatic nearby-capture flow.
      // Refresh it before choosing a target so app startup / resume cannot race ahead of
      // the cooldown RPC and reopen either an owned-store reclaim or a new-store chooser.
      await loadCaptureCooldownStatus();
      if(captureCooldownActive()){
        bridge.preferredTakeoverStoreId = "";
        if(bridge.takeoverChoiceOpen){
          bridge.takeoverChoiceOpen = false;
          (0, bridge.closeModal)();
        }
        if(bridge.takeoverUi) closeTakeoverUi();
        (0, bridge.updateChallengeCommand)(bridge.stores);
        bridge.presenceBusy = false;
        return;
      }

      const candidates = bridge.stores.filter(store => {
        if(!store?.id || store.is_far) return false;
        // Partnership controls store-management/benefit features only.
        // GPS capture eligibility is identical for partnered and ordinary stores.
        if(!Number.isFinite(Number(store.latitude)) || !Number.isFinite(Number(store.longitude))) return false;

        const roleState = bridge.storeRoleMap.get(String(store.id)) || {};
        if((0, bridge.isMyManagedStore)(store)) return false;
        const ownedByMe = isMyBossStore(store);
        const protectionUntil = (0, bridge.latestProtectionUntil)(roleState.protected_until, store.protected_until);
        const protectedNow = Boolean(
          protectionUntil &&
          new Date(protectionUntil).getTime() > Date.now()
        );

        return ownedByMe || !protectedNow;
      });

      if(!candidates.length){
        bridge.presenceBusy = false;
        return;
      }

      try{
        const pos = await (0, bridge.getPositionSafe)(false);
        if(!pos) return;
        bridge.lastPosition = pos;
        pruneDismissedTakeoverStores(pos);
        (0, bridge.updateStoreDetailUserLocation)(pos);
        void (0, bridge.refreshStoresForPosition)(pos);

        const accuracy = Number(pos.coords.accuracy || 0);
        const maxAccuracy = Math.max(1, Number(bridge.config.max_location_accuracy_m || 100));
        if(accuracy && accuracy > maxAccuracy){
          candidates.forEach(store => bridge.presenceState.set(String(store.id), {
            status:"low_accuracy",
            accuracy_m:accuracy,
            required_seconds:Number(bridge.config.gps_dwell_seconds || 30),
            remaining_seconds:Number(bridge.config.gps_dwell_seconds || 30)
          }));
          if(bridge.takeoverUi){
            const activeStore=bridge.stores.find(item=>String(item.id)===bridge.takeoverUi.storeId)||null;
            if(!activeStore || isMyBossStore(activeStore) || (0, bridge.isMyManagedStore)(activeStore)) closeTakeoverUi();
            else syncTakeoverUi(activeStore,{status:"low_accuracy",remaining_seconds:currentTakeoverVisualRemaining(),required_seconds:bridge.takeoverRequired});
          }
          const activeOwned = candidates.find(store => isMyBossStore(store) && String(store.id) === String(bridge.activeStoreDetailId || ""));
          if(activeOwned){
            (0, bridge.syncOwnerReclaimPresence)(activeOwned.id, {
              status:"low_accuracy",
              required_seconds:Number(bridge.config.gps_dwell_seconds || 30),
              remaining_seconds:Number(bridge.config.gps_dwell_seconds || 30)
            });
          }
          (0, bridge.renderBaseStoreList)({ patch:true });
          return;
        }

        const radius = Math.max(1, Number(bridge.config.gps_radius_m || 50));
        const distanceRows = candidates
          .map(store => ({
            store,
            ownedByMe:isMyBossStore(store),
            distance:(0, bridge.haversineMeters)(
              pos.coords.latitude,
              pos.coords.longitude,
              Number(store.latitude),
              Number(store.longitude)
            )
          }))
          .sort((a,b) => a.distance - b.distance);

        // Only an actually due reclaim should outrank a normal nearby challenge.
        // Resolve current-Boss reclaim state from the authoritative server (cached for 60s)
        // so an owned store still in its 24h cooldown cannot block another valid target.
        const ownedInRadius = distanceRows
          .filter(row => row.ownedByMe && row.distance <= radius)
          .slice(0,5);

        if(ownedInRadius.length){
          await Promise.all(ownedInRadius.map(async row => {
            const cached = (0, bridge.getCachedStoreReclaimState)(row.store.id);
            let reclaim = cached?.data || null;
            if(!cached?.fresh){
              reclaim = await (0, bridge.refreshOwnStoreReclaimState)(row.store.id) || reclaim;
            }
            row.reclaim = reclaim;
          }));
        }

        const reclaimTarget = ownedInRadius
          .filter(row => !isTakeoverStoreDismissed(row.store.id) && row.reclaim?.is_boss !== false && (row.reclaim?.eligible === true || Number(row.reclaim?.remaining_seconds || 0) <= 0))
          .sort((a,b) => a.distance - b.distance)[0];

        const challengeRowsInRadius = distanceRows.filter(row =>
          !row.ownedByMe &&
          row.distance <= radius &&
          !isTakeoverStoreDismissed(row.store.id)
        );

        let normalTarget = null;
        if(bridge.preferredTakeoverStoreId){
          normalTarget = distanceRows.find(row =>
            !row.ownedByMe &&
            String(row.store.id)===bridge.preferredTakeoverStoreId &&
            !isTakeoverStoreDismissed(row.store.id)
          ) || null;
        }

        if(!normalTarget && challengeRowsInRadius.length===1){
          normalTarget=challengeRowsInRadius[0];
          bridge.preferredTakeoverStoreId=String(normalTarget.store.id);
        }else if(!normalTarget && challengeRowsInRadius.length>1 && !reclaimTarget){
          if(openTakeoverChoice(challengeRowsInRadius)) return;
          // Do not silently choose the nearest store while another modal is open.
          return;
        }

        const nearest = reclaimTarget || normalTarget || distanceRows.find(row =>
          !isTakeoverStoreDismissed(row.store.id)
        );

        if(!nearest) return;

        const ownedByMe=nearest.ownedByMe;
        if(ownedByMe && bridge.takeoverUi?.storeId===String(nearest.store.id) && bridge.takeoverUi?.mode!=="reclaim") closeTakeoverUi();

        const nearestId = String(nearest.store.id);
        const withinRadius = nearest.distance <= radius;
        if(withinRadius){
          bridge.presenceBoundaryTargetId = nearestId;
          bridge.presenceLastInRadiusAt = Date.now();
        }
        const boundaryGraceActive = ownedByMe &&
          !withinRadius &&
          bridge.presenceBoundaryTargetId === nearestId &&
          (Date.now() - bridge.presenceLastInRadiusAt) <= bridge.PRESENCE_BOUNDARY_GRACE_MS;

        if(!withinRadius && !boundaryGraceActive){
          bridge.presenceState.set(nearestId, {
            status:"outside",
            distance_m:nearest.distance,
            required_seconds:Number(bridge.config.gps_dwell_seconds || 30),
            remaining_seconds:Number(bridge.config.gps_dwell_seconds || 30)
          });
          if(ownedByMe){
            const outsideState={
              status:"outside",
              mode:"reclaim",
              distance_m:nearest.distance,
              required_seconds:Number(bridge.config.gps_dwell_seconds || 30),
              remaining_seconds:Number(bridge.config.gps_dwell_seconds || 30)
            };
            (0, bridge.syncOwnerReclaimPresence)(nearest.store.id, outsideState);
            if(nearest.reclaim?.eligible === true || Number(nearest.reclaim?.remaining_seconds || 0) <= 0){
              syncTakeoverUi(nearest.store,outsideState);
            }
          }else if(bridge.takeoverUi?.storeId===nearestId){
            syncTakeoverUi(nearest.store,{status:"hold",reason:"OUTSIDE",remaining_seconds:currentTakeoverVisualRemaining(),required_seconds:bridge.takeoverRequired});
          }
          (0, bridge.renderBaseStoreList)({ patch:true });
          return;
        }

        // Already-owned stores still send the presence ping so defense/visit records
        // remain intact, but they never create a takeover session or takeover UI.
        const takeoverSession = ownedByMe ? null : await pingTakeoverSession(nearest.store, pos);
        if(takeoverSession?.reason === "CAPTURE_COOLDOWN"){
          bridge.captureCooldown={active:true,cooldown_until:takeoverSession.cooldown_until,loaded_at:Date.now()};
          if(bridge.takeoverUi?.storeId===String(nearest.store.id)) closeTakeoverUi();
          (0, bridge.updateChallengeCommand)(bridge.stores);
          return;
        }
        if(takeoverSession?.reason === "STORE_PROTECTED"){
          nearest.store.protected_until = (0, bridge.latestProtectionUntil)(nearest.store.protected_until, takeoverSession.protected_until);
          bridge.preferredTakeoverStoreId = "";
          if(bridge.takeoverUi?.storeId===String(nearest.store.id)) closeTakeoverUi();
          (0, bridge.renderBaseStoreList)({ patch:true });
          (0, bridge.updateChallengeCommand)(bridge.stores);
          return;
        }
        if(takeoverSession?.ok && takeoverSession.status === "cancelled"){
          bridge.presenceState.set(String(nearest.store.id), takeoverSession);
          if(bridge.takeoverUi?.storeId===String(nearest.store.id)){
            syncTakeoverUi(nearest.store,{
              ...takeoverSession,
              required_seconds:bridge.takeoverRequired || takeoverFallbackSeconds(),
              remaining_seconds:currentTakeoverVisualRemaining()
            });
          }
          (0, bridge.renderBaseStoreList)({ patch:true });
          return;
        }

        const hadOrganizationBeforeChallenge = Boolean(String(bridge.organization?.id || "").trim());

        const { data, error } = await sb.rpc("biteboss_presence_ping_v8280", {
          p_store_id:String(nearest.store.id),
          p_lat:pos.coords.latitude,
          p_lng:pos.coords.longitude,
          p_accuracy_m:Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null
        });

        if(error){
          console.warn("BiteBoss presence:", error);
          // Keep the last authoritative dwell clock on transient network failures.
          // The server session grace window handles the missed ping when connectivity returns.
          return;
        }

        if(!data?.eligible){
          bridge.presenceBlockedReason = String(data?.reason || "");
          if(bridge.presenceBlockedReason === "MEMBER_LOGIN_REQUIRED") stopPresenceTracking();
          if(bridge.presenceBlockedReason === "STORE_PROTECTED" && data?.protected_until){
            nearest.store.protected_until = (0, bridge.latestProtectionUntil)(nearest.store.protected_until, data.protected_until);
            bridge.preferredTakeoverStoreId = "";
            if(bridge.takeoverUi?.storeId===String(nearest.store.id)) closeTakeoverUi();
          }
          const blockedPresence = {
            status:data?.status || "blocked",
            mode:ownedByMe ? "reclaim" : String(takeoverSession?.mode || takeoverModeFromStore(nearest.store)),
            required_seconds:Number(data?.required_seconds || bridge.config.gps_dwell_seconds || 30),
            remaining_seconds:Number(data?.remaining_seconds || bridge.config.gps_dwell_seconds || 30),
            distance_m:Number(data?.distance_m || nearest.distance)
          };
          bridge.presenceState.set(String(nearest.store.id), blockedPresence);
          if(ownedByMe && String(data?.reason || "") === "OWN_STORE_RECLAIM_COOLDOWN"){
            const reclaimData = {
              is_boss:true,
              eligible:false,
              available_at:data?.reclaim_available_at || null,
              remaining_seconds:Number(data?.reclaim_remaining_seconds || 0)
            };
            bridge.storeReclaimCache.set(String(nearest.store.id), { data:reclaimData, fetchedAt:Date.now() });
            if(String(bridge.activeStoreDetailId || "") === String(nearest.store.id)) (0, bridge.applyOwnerReclaimState)(reclaimData);
            if(bridge.takeoverUi?.storeId===String(nearest.store.id) && bridge.takeoverUi?.mode==="reclaim") closeTakeoverUi();
          }else if(ownedByMe){
            (0, bridge.syncOwnerReclaimPresence)(nearest.store.id, blockedPresence);
          }
          (0, bridge.renderBaseStoreList)({ patch:true });
          return;
        }

        bridge.presenceBlockedReason = "";
        const presenceClock = {
          status:String(data?.status || "tracking"),
          mode:String(data?.mode || takeoverSession?.mode || (ownedByMe ? "reclaim" : takeoverModeFromStore(nearest.store))),
          required_seconds:Number(data?.required_seconds || bridge.config.gps_dwell_seconds || 30),
          remaining_seconds:Number(data?.remaining_seconds ?? data?.required_seconds ?? bridge.config.gps_dwell_seconds ?? 30),
          elapsed_seconds:Number(data?.elapsed_seconds || 0),
          distance_m:Number(data?.distance_m || nearest.distance)
        };

        // Single authoritative clock: the countdown the user sees is the same
        // server presence/dwell clock that can actually complete the capture.
        if(ownedByMe){
          (0, bridge.syncOwnerReclaimPresence)(nearest.store.id, presenceClock);
          if(!bridge.takeoverCancelledLocally && !isTakeoverStoreDismissed(nearest.store.id) && !["boss_visit","boss_reclaim"].includes(presenceClock.status)){
            syncTakeoverUi(nearest.store,{...presenceClock,mode:"reclaim"});
          }
        }else if(!bridge.takeoverCancelledLocally && !["claimed","crew","boss_visit","boss_reclaim"].includes(presenceClock.status)){
          syncTakeoverUi(nearest.store,presenceClock);
        }
        bridge.presenceState.set(String(nearest.store.id), presenceClock);

        if(["claimed","crew","boss_visit","boss_reclaim"].includes(String(data?.status || ""))){
          const outcomeStatus=String(data?.status || "");
          const outcome=String(data?.outcome || "");
          if(outcomeStatus === "claimed" || outcomeStatus === "boss_visit" || outcomeStatus === "boss_reclaim") markStoreOwnedLocally(nearest.store);
          if(outcomeStatus === "claimed" || outcomeStatus === "boss_reclaim"){
            // A completed capture must not immediately trigger another nearby-store
            // chooser while the player is standing in the same place. Nearby
            // candidates become available again after leaving their reset radius.
            dismissNearbyTakeoverCandidates(pos, nearest.store.id);
          }
          if(outcome === "boss_reclaim" || outcomeStatus === "boss_reclaim"){
            (0, bridge.applyOptimisticReclaimCompletion)(nearest.store.id, data?.reclaimed_at);
          }
          bridge.presenceState.delete(String(nearest.store.id));
          bridge.dismissedTakeoverStores.delete(String(nearest.store.id));
          if(bridge.preferredTakeoverStoreId===String(nearest.store.id)) bridge.preferredTakeoverStoreId="";
          if(bridge.presenceBoundaryTargetId === String(nearest.store.id)){
            bridge.presenceBoundaryTargetId = "";
            bridge.presenceLastInRadiusAt = 0;
          }
          if(bridge.takeoverUi?.storeId===String(nearest.store.id)){
            const won=String(data?.status||"")!=="crew";
            setTakeoverCountDisplay(won ? "보스" : "실패");
            const status=(0, bridge.$)("#takeoverStatus");
            if(status) status.textContent=String(data?.status||"")==="crew" ? "도전 결과를 확인하세요." : (String(data?.status||"")==="boss_reclaim" ? `${nearest.store.name||"매장"} 점령 연장` : `${nearest.store.name||"매장"} 점령 완료`);
            // The full-screen result takes over from the capture screen.
            closeTakeoverUi(outcomeStatus==="boss_visit" ? 900 : 0);
          }
          showChallengeOutcome({
            ...data,
            store_name:data?.store_name || nearest.store.name || "매장",
            had_organization_before:hadOrganizationBeforeChallenge
          });
          void (0, bridge.trackAdConversion)(nearest.store.id, "visit");
          if(["claimed","boss_reclaim"].includes(outcomeStatus)) void (0, bridge.trackAdConversion)(nearest.store.id, "capture");
          await Promise.all([
            loadCaptureCooldownStatus(true),
            (0, bridge.loadStores)(),
            (0, bridge.loadHome)(),
            (0, bridge.loadGameActivity)(),
            (0, bridge.loadMyOrganization)()
          ]);
          // Keep the capture result modal authoritative. Refreshing the store detail
          // while the victory modal is visible would reuse #modalBody and erase the
          // existing 확인 / 공유하기 / 매장 보기 actions before the user can act.
          const victoryModalVisible = !(0, bridge.$)("#modal")?.classList.contains("hidden")
            && (0, bridge.$)("#modal")?.classList.contains("victory-modal");
          if(String(bridge.activeStoreDetailId || "") === String(nearest.store.id) && !victoryModalVisible)
            await (0, bridge.openStoreDetail)(nearest.store.id, { preserveModal:true, showStoreManagerCard:false });
          return;
        }

        (0, bridge.renderBaseStoreList)({ patch:true });
      }finally{
        bridge.presenceBusy = false;
      }
    }

    function formatPresenceSeconds(value){
      return `${Math.max(0, Math.ceil(Number(value || 0)))}초`;
    }

    async function scanPrompt(){
      if(!bridge.playerSession?.authenticated) return (0, bridge.openMemberLogin)();
      if(!window.Html5Qrcode && !await (0, bridge.ensureRuntimeDependency)("scanner")){
        (0, bridge.toast)("QR 스캐너를 불러오지 못했습니다.");
        return;
      }
      (0, bridge.openModal)("QR 스캔", `
        <div class="scan-direct" data-scanner-state="opening">
          <div class="scanner-viewport">
            <div id="qrReader" class="scanner-box" aria-label="QR 카메라"></div>
            <div class="scanner-frame" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
            <div id="scannerError" class="scanner-error hidden" role="status" aria-live="polite">
              <span class="scanner-error-icon" aria-hidden="true">!</span>
              <strong>QR을 인식할 수 없습니다.</strong>
              <p>매장 또는 크루 QR이 화면 안에 잘 보이도록 맞춰주세요.</p>
              <button id="scannerRetry" class="scanner-retry" type="button">다시 시도</button>
            </div>
          </div>
          <p id="scannerHint" class="scanner-hint">매장 또는 크루 QR을 스캔하세요.</p>
        </div>
      `, {type:"scanner"});

      requestAnimationFrame(() => startScanner());
    }

    async function startScanner(){
      if(!window.Html5Qrcode){
        return (0, bridge.toast)("QR 스캐너를 불러오지 못했습니다.");
      }

      try{
        scanner = new Html5Qrcode("qrReader");
        // html5-qrcode keeps decoding (fps:10) until stop() resolves, so the
        // success callback can fire several times for one QR. Only the first
        // decode of this scanner session is handled.
        let scanHandled = false;
        await scanner.start(
          { facingMode:"environment" },
          { fps:10, qrbox:{ width:240, height:240 } },
          async decodedText => {
            if(scanHandled) return;
            scanHandled = true;
            await stopScanner();
            (0, bridge.closeModal)();
            await handleScannedQr(decodedText);
          }
        );

        const scanDirect = (0, bridge.$)(".scan-direct");
        if(scanDirect) scanDirect.dataset.scannerState = "scanning";
        const hint = (0, bridge.$)("#scannerHint");
        if(hint) hint.textContent = "매장 또는 크루 QR을 스캔하세요.";
      }catch(error){
        console.warn(error);
        const scanDirect = (0, bridge.$)(".scan-direct");
        if(scanDirect) scanDirect.dataset.scannerState = "error";
        const hint = (0, bridge.$)("#scannerHint");
        if(hint) hint.textContent = "카메라 권한을 확인한 뒤 다시 시도하세요.";
        const errorPanel = (0, bridge.$)("#scannerError");
        errorPanel?.classList.remove("hidden");
        const retry = (0, bridge.$)("#scannerRetry");
        if(retry){
          retry.onclick = async () => {
            await stopScanner();
            errorPanel?.classList.add("hidden");
            if(scanDirect) scanDirect.dataset.scannerState = "opening";
            if(hint) hint.textContent = "카메라를 여는 중입니다…";
            await startScanner();
          };
        }
      }
    }

    async function stopScanner(){
      if(!scanner) return;
      try{ await scanner.stop(); }catch{}
      try{ await scanner.clear(); }catch{}
      scanner = null;
    }

    function extractCrewInviteToken(raw){
      const value = String(raw || "").trim();
      if(!value) return "";

      if(value.startsWith("BITEBOSS:CREW:")){
        return value.slice("BITEBOSS:CREW:".length).trim();
      }

      try{
        const parsed = new URL(value, location.origin);
        return String(parsed.searchParams.get("crew_invite") || "").trim();
      }catch{
        return "";
      }
    }

    async function handleScannedQr(decodedText){
      const crewToken = extractCrewInviteToken(decodedText);
      if(crewToken){
        await (0, bridge.previewCrewInvite)(crewToken);
        return;
      }

      await claimByQrToken(extractToken(decodedText));
    }

    async function handleCrewInviteParam(){
      const url = new URL(location.href);
      const token = String(url.searchParams.get("crew_invite") || "").trim();
      if(!token) return;

      url.searchParams.delete("crew_invite");
      const next = `${url.pathname}${url.search}${url.hash}`;
      history.replaceState({}, "", next || location.pathname);

      await (0, bridge.previewCrewInvite)(token);
    }

    async function claimByQrToken(token){
      const cleanToken = String(token || "").trim();
      if(!cleanToken) return (0, bridge.toast)("유효한 QR이 아닙니다.");

      // One claim request at a time (QR callback, ?claim= deep link, app URL
      // listener). The server-side single-winner guarantee still applies.
      if(claimInFlight) return;
      claimInFlight = true;
      try{
        await claimByQrTokenOnce(cleanToken);
      }finally{
        claimInFlight = false;
      }
    }

    function requestLoginForClaim(cleanToken){
      pendingClaim = { token:cleanToken, savedAt:Date.now() };
      (0, bridge.openMemberLogin)();
      // toast() opens the shared modal and would replace the login form.
      const status = (0, bridge.$)("#memberAuthStatus");
      if(status) status.textContent = "로그인하면 이 매장 점령을 이어서 진행합니다.";
    }

    // Called after login/registration. Returns true when a saved QR was used.
    async function resumePendingClaim(){
      const pending = pendingClaim;
      pendingClaim = null;
      if(!pending || Date.now() - pending.savedAt > PENDING_CLAIM_TTL_MS) return false;
      if(!bridge.playerSession?.authenticated) return false;
      try{
        await claimByQrToken(pending.token);
      }catch(error){
        // Login already succeeded; a claim problem must not look like a login failure.
        console.warn("BiteBoss pending claim:", error);
        (0, bridge.toast)("점령을 이어가지 못했습니다. QR을 다시 스캔해 주세요.");
      }
      return true;
    }

    async function claimByQrTokenOnce(cleanToken){
      if(!bridge.playerSession?.authenticated) return requestLoginForClaim(cleanToken);

      await loadCaptureCooldownStatus(true);
      if(captureCooldownActive()) return (0, bridge.toast)(captureCooldownMessage());

      const pos = await (0, bridge.getPositionSafe)(true);
      if(!pos) return (0, bridge.toast)("보스 점령에는 위치 권한이 필요합니다.");

      const hadOrganizationBeforeChallenge = Boolean(String(bridge.organization?.id || "").trim());

      let qrToken = cleanToken;
      if(SHORT_QR.test(cleanToken)){
        const opened = await sb.rpc("biteboss_qr_open_v1076", { p_code:cleanToken });
        if(opened.error) console.warn("BiteBoss short QR:", opened.error);
        if(opened.error) return (0, bridge.toast)("QR을 확인하지 못했습니다. 잠시 후 다시 스캔해 주세요.");
        if(!opened.data) return (0, bridge.toast)("더 이상 사용할 수 없는 QR입니다.");
        qrToken = String(opened.data);
      }

      const { data, error } = await sb.rpc("biteboss_claim_store", {
        p_qr_token:qrToken,
        p_lat:pos.coords.latitude,
        p_lng:pos.coords.longitude,
        p_accuracy_m:Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null
      });

      if(error){
        console.warn(error);
        if(String(error.message || "").includes("MEMBER_LOGIN_REQUIRED")) return requestLoginForClaim(cleanToken);
        return (0, bridge.toast)(claimErrorMessage(error.message));
      }

      showChallengeOutcome({
        ...data,
        had_organization_before:hadOrganizationBeforeChallenge
      });
      if(data?.store_id){
        void (0, bridge.trackAdConversion)(data.store_id, "visit");
        if(String(data?.outcome || "") === "boss") void (0, bridge.trackAdConversion)(data.store_id, "capture");
      }
      bridge.lastPosition = pos;
      await Promise.all([
        loadCaptureCooldownStatus(true),
        (0, bridge.loadStores)(),
        (0, bridge.loadHome)(),
        (0, bridge.loadRank)(),
        (0, bridge.loadGameActivity)(),
        (0, bridge.loadAlerts)(),
        (0, bridge.loadMyOrganization)()
      ]);
    }

    function victoryMarkup({ title, storeName, copy, power = "", actions, rival = "", me = "" }){
      return `
        <div class="boss-victory">
          <div class="boss-victory-stage">
            <div class="boss-victory-scene${rival ? " has-rival" : ""}" aria-hidden="true">
              <span class="boss-seat">${me}<svg class="boss-victory-crown" viewBox="2 4.6 20 15.4"><path d="M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"/></svg></span>
              ${rival}
            </div>
            <strong class="boss-victory-title">${(0, bridge.escapeHtml)(title)}</strong>
            <p class="boss-victory-store">${(0, bridge.escapeHtml)(storeName)}</p>
            <p class="boss-victory-text">${(0, bridge.escapeHtml)(copy)}</p>
            ${power}
          </div>
          <div class="boss-victory-actions">${actions}</div>
        </div>`;
    }

    function myFace(){
      return bossFace(bridge.profile?.avatar_url,bridge.profile?.nickname||bridge.playerSession?.nickname,"is-me");
    }

    function defeatMarkup({ storeName, store, myPower, bossPower, needed, copy }){
      const boss=storeBossLabel(store) || "보스";
      const top=Math.max(myPower,bossPower,1);
      const row=(label,value,cls)=>`<div class="${cls}"><span>${(0, bridge.escapeHtml)(label)}</span><i><u style="--w:${Math.round(100*value/top)}%"></u></i><b>${value}</b></div>`;
      return `
        <div class="boss-victory is-defeat">
          <div class="boss-victory-stage">
            <div class="boss-victory-scene" aria-hidden="true">
              <span class="boss-seat">${bossFace(store?.current_boss_avatar_url||store?.boss_avatar_url,boss,"is-me")}<svg class="boss-victory-crown" viewBox="2 4.6 20 15.4"><path d="M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"/></svg></span>
              ${bossFace(bridge.profile?.avatar_url,bridge.profile?.nickname||bridge.playerSession?.nickname,"is-rival")}
            </div>
            <strong class="boss-victory-title">${needed > 1 ? `${needed - 1} 차이 패배` : needed ? "동점 패배" : "도전 실패"}</strong>
            <p class="boss-victory-store">${(0, bridge.escapeHtml)(storeName)}</p>
            <p class="boss-victory-text">${(0, bridge.escapeHtml)(copy)}</p>
            ${myPower && bossPower ? `<div class="boss-duel">${row(boss,bossPower,"duel-boss")}${row("나",myPower,"duel-me")}</div>` : ""}
          </div>
          <div class="boss-victory-actions">
            <button id="defeatStoreBtn" class="primary-btn" type="button">매장 보기</button>
            <button id="defeatOkBtn" class="secondary-btn" type="button">닫기</button>
          </div>
        </div>`;
    }

    function celebrateVictory(){
      try{ navigator.vibrate?.([70, 50, 160]); }catch{}
    }

    function showChallengeOutcome(data){
      const storeName = data?.store_name || "매장";
      const outcome = String(data?.outcome || "boss");

      if(outcome === "crew"){
        const myPower = Number(data?.challenger_power || 0);
        const bossPower = Number(data?.defender_power || 0);
        const needed = myPower && bossPower && myPower <= bossPower ? bossPower - myPower + 1 : 0;
        const hadOrganizationBefore = Boolean(data?.had_organization_before);
        const id = String(data?.store_id || "");
        const rivalStore = bridge.stores.find(item => id ? String(item.id) === id : item.name === storeName) || { id, name:storeName };
        (0, bridge.openModal)("도전 결과", defeatMarkup({
          storeName, store:rivalStore, myPower, bossPower, needed,
          copy:hadOrganizationBefore ? "크루 유지" : "보스 크루 합류"
        }), { type:"victory" });
        (0, bridge.$)("#defeatOkBtn")?.addEventListener("click", bridge.closeModal);
        (0, bridge.$)("#defeatStoreBtn")?.addEventListener("click", async () => {
          (0, bridge.closeModal)();
          if(rivalStore.id) await (0, bridge.openStoreDetail)(rivalStore.id);
        });
        return;
      }

      // A visit to my own seat restores it, so the sheriff gives up.
      if(outcome === "boss_visit" || outcome === "boss_reclaim") bridge.sheriffs?.calm(data?.store_id);
      if(outcome === "boss_visit"){
        return (0, bridge.toast)(`${storeName} 점령 유지 · 방어력 회복`);
      }

      if(outcome === "boss_reclaim"){
        (0, bridge.openModal)("점령 연장", victoryMarkup({
          title:"점령 연장",
          storeName,
          me:myFace(),
          copy:"보호 시간 재시작",
          actions:'<button id="reclaimOkBtn" class="primary-btn" type="button">확인</button>'
        }), { type:"victory" });
        celebrateVictory();
        (0, bridge.$)("#reclaimOkBtn")?.addEventListener("click", bridge.closeModal);
        return;
      }

      const myPower = Number(data?.challenger_power || 0);
      const bossPower = Number(data?.defender_power || 0);
      const storeId = String(data?.store_id || "");
      const store = bridge.stores.find(item => String(item.id) === storeId) || {
        id:storeId,
        name:storeName
      };

      const myNickname = String(bridge.profile?.nickname || data?.boss_nickname || "").trim();
      const previousBoss = storeBossLabel(store);
      // The sheriff leaves with the capture; remember who it was for this one screen.
      const sheriff = bossPower ? null : bridge.sheriffs?.at(storeId);
      bridge.sheriffs?.leave(storeId);
      (0, bridge.openModal)("점령 완료", victoryMarkup({
        title:"점령 완료",
        storeName,
        me:myFace(),
        rival:previousBoss && previousBoss !== myNickname ? bossFace(store.current_boss_avatar_url||store.boss_avatar_url,previousBoss,"is-rival") : sheriff ? `<span class="boss-face is-rival is-sheriff${sheriff.hunter ? " is-hunter" : ""}">${window.BiteBossSheriff.iconOf(sheriff)}</span>` : "",
        copy:previousBoss && previousBoss !== myNickname ? `${previousBoss} 격파` : bossPower ? "보스 격파" : sheriff ? `${sheriff.name} 격파${!sheriff.hunter && bridge.sheriffs.bonus() ? ` · +${bridge.sheriffs.bonus()} XP` : ""}` : "첫 점령",
        power:myPower ? `<dl><div><dt>내 파워</dt><dd>${myPower}</dd></div>${bossPower ? `<div><dt>이전 방어력</dt><dd>${bossPower}</dd></div>` : ""}</dl>` : "",
        actions:`<button id="victoryOkBtn" class="primary-btn" type="button">확인</button>
            <div class="boss-victory-secondary-actions">
              <button id="shareVictoryBtn" class="secondary-btn" type="button">공유하기</button>
              <button id="openVictoryStoreBtn" class="secondary-btn" type="button">매장 보기</button>
            </div>`
      }), { type:"victory" });
      celebrateVictory();

      (0, bridge.$)("#victoryOkBtn")?.addEventListener("click", bridge.closeModal);

      (0, bridge.$)("#shareVictoryBtn")?.addEventListener("click", () => (0, bridge.shareBossCard)({
        store,
        bossName:String(data?.boss_nickname || bridge.profile?.nickname || "보스"),
        bossDefense:Math.max(0, Number(data?.challenger_power || 0)),
        protectedNow:Boolean(data?.protected_until),
        protectionUntil:data?.protected_until || null,
        myPower,
        isBoss:true,
        context:"boss_win"
      }));

      (0, bridge.$)("#openVictoryStoreBtn")?.addEventListener("click", async () => {
        (0, bridge.closeModal)();
        if(storeId) await (0, bridge.openStoreDetail)(storeId);
      });
    }

    function claimErrorMessage(rawMessage){
      const message = String(rawMessage || "");
      if(message.includes("MEMBER_LOGIN_REQUIRED")) return "로그인이 필요해요.";
      if(message.includes("PARTNER_ONLY_QR")) return "QR 점령은 제휴 매장에서만 쓸 수 있어요.";
      if(message.includes("INVALID_QR")) return "사용할 수 없는 QR이에요.";
      if(message.includes("STORE_NOT_AVAILABLE")) return "지금은 도전할 수 없는 매장이에요.";
      if(message.includes("STORE_OWNER_CANNOT_CLAIM") || message.includes("STORE_MANAGER_CANNOT_CLAIM")) return "내가 관리하는 매장에는 도전할 수 없어요.";
      if(message.includes("STORE_STAFF_CANNOT_CLAIM")) return "이 매장의 직원은 도전할 수 없어요.";
      if(message.includes("ADMIN_CANNOT_CLAIM")) return "운영자 계정은 도전할 수 없어요.";
      if(message.includes("LOCATION_REQUIRED")) return "현재 위치를 확인할 수 없습니다.";
      if(message.includes("STORE_LOCATION_MISSING")) return "매장 위치가 아직 등록되지 않았습니다.";
      if(message.includes("LOCATION_ACCURACY_LOW")) return "GPS 정확도가 낮습니다. 매장 가까이에서 다시 시도하세요.";
      if(message.includes("TOO_FAR:")){
        const meters = Number(message.split("TOO_FAR:")[1]?.match(/\d+/)?.[0]);
        return Number.isFinite(meters) ? `매장까지 약 ${meters}m 남았어요.` : "매장에 더 가까이 가 주세요.";
      }
      if(message.includes("STORE_PROTECTED:")) return `아직 보호 중이에요. ${secondsFromError(message, "STORE_PROTECTED:")}`;
      if(message.includes("ALREADY_BOSS:")) return `이미 내가 보스예요. ${secondsFromError(message, "ALREADY_BOSS:")}`;
      if(message.includes("CAPTURE_COOLDOWN:")) return `아직 점령 대기 중이에요. ${secondsFromError(message, "CAPTURE_COOLDOWN:")}`;
      if(message.includes("RECLAIM_COOLDOWN:")) return `아직 연장할 수 없어요. ${secondsFromError(message, "RECLAIM_COOLDOWN:")}`;
      if(message.includes("DAILY_LIMIT_REACHED")) return "오늘 이 매장의 점령 횟수를 다 썼어요.";
      if(message.includes("ACCOUNT_BLOCKED")) return "현재 이 계정에서는 보스 기능을 사용할 수 없습니다.";
      return "점령에 실패했습니다. 잠시 후 다시 시도하세요.";
    }

    function secondsFromError(message, prefix){
      const value = Number(message.split(prefix)[1]?.match(/\d+/)?.[0] || 0);
      if(!value) return "";
      const minutes = Math.ceil(value / 60);
      if(minutes < 60) return `약 ${minutes}분 후 다시 시도하세요.`;
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      return `약 ${hours}시간${rest ? ` ${rest}분` : ""} 후 다시 시도하세요.`;
    }

    async function handleClaimParam(){
      const url = new URL(location.href);
      const token = url.searchParams.get("claim");
      if(!token) return;
      history.replaceState({}, "", location.pathname);
      await claimByQrToken(token);
    }

    // Printed QR codes carry a short address, /q/CODE; the token behind it is asked for when the claim starts.
    const SHORT_QR = /^[2-9A-HJKMNP-Z]{8}$/i;
    function shortQrCode(url){
      const code = /^\/q\/([^/]+)\/?$/i.exec(url.pathname)?.[1] || "";
      return SHORT_QR.test(code) ? code.toUpperCase() : "";
    }

    // Unlike extractToken, only a link that really carries ?claim= counts.
    function extractClaimLinkToken(raw){
      try{ const url = new URL(String(raw || "")); return String(url.searchParams.get("claim") || shortQrCode(url) || "").trim(); }
      catch{ return ""; }
    }

    function extractToken(raw){
      try{
        const parsed = new URL(raw);
        return parsed.searchParams.get("claim") || shortQrCode(parsed) || raw;
      }catch{
        return raw;
      }
    }

    return Object.freeze({ captureCooldownActive, loadCaptureCooldownStatus, captureCooldownMessage, hasRecentLocalOwnership, currentUserIdSet, isMyBossStore, markStoreOwnedLocally, reconcileTakeoverOwnership, currentTakeoverVisualRemaining, takeoverModeLabel, takeoverModeFromStore, takeoverFallbackSeconds, showTakeoverUi, startTakeoverUiTicker, setTakeoverCountDisplay, renderTakeoverCount, updateTakeoverUi, syncTakeoverUi, closeTakeoverUi, isTakeoverStoreDismissed, dismissTakeoverStore, pruneDismissedTakeoverStores, dismissVisibleTakeoverChoices, dismissNearbyTakeoverCandidates, closeTakeoverChoice, takeoverChoiceCard, openTakeoverChoice, cancelTakeoverUi, pingTakeoverSession, startPresenceTracking, stopPresenceTracking, tickPresenceTracking, formatPresenceSeconds, scanPrompt, startScanner, stopScanner, extractCrewInviteToken, handleScannedQr, handleCrewInviteParam, claimByQrToken, claimByQrTokenOnce, showChallengeOutcome, claimErrorMessage, secondsFromError, handleClaimParam, extractToken, extractClaimLinkToken, resumePendingClaim });
  }

  window.BiteBossGameCapture = Object.freeze({ createGameCapture });
})();
