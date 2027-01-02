(() => {
  "use strict";

  // Styled dialogs instead of the browser's own (dialog.js).
  const alert = message => window.BiteBossDialog.alert(message);
  const confirm = message => window.BiteBossDialog.confirm(message);
  const prompt = (message, value) => window.BiteBossDialog.prompt(message, value);

  if(window.__BITEBOSS_STORE_ADMIN_BOOTED__) return;
  window.__BITEBOSS_STORE_ADMIN_BOOTED__ = true;

  const $ = q => document.querySelector(q);
  const $$ = q => [...document.querySelectorAll(q)];

  const storeCfg = window.BITEBOSS_CONFIG || {};
  const storeSb = window.supabase?.createClient && storeCfg.supabaseUrl && storeCfg.supabaseAnonKey
    ? window.supabase.createClient(storeCfg.supabaseUrl, storeCfg.supabaseAnonKey, {
        auth:{
          persistSession:true,
          autoRefreshToken:true,
          detectSessionInUrl:false,
          storageKey:"biteboss-store-auth-v2"
        },
        global:{ headers:{ "x-client-info":"biteboss-store-admin-web/1.1.9" } }
      })
    : null;

  if(storeSb) window.BiteBossErrors?.attach(storeSb, "매장 1.1.9");

  let session = null;
  let storeAccount = null;
  let accessibleStores = [];
  let currentStore = null;
  let currentStorePlan = { plan:"partner", label:"PARTNER", features:{} };
  let currentRole = null;
  let snapshot = {};
  let activeQr = null;
  let commentAdminPage = 1;
  let sharedSettingsSyncTimer = null;
  let lastSeoSyncSignature = "";
  let lastVideoSyncSignature = "";
  let sharedSettingsSyncBusy = false;
  let performanceRequest = 0;
  let reportRequest = 0;
  let reportStoreId = null;
  // What the store has filled in, for the report's to-do list. null = not known.
  const storeSetup = { photos:null, menu:null, offers:null };

  init().catch(showFatal);

  async function init(){
    bindNav();
    bindLogin();
    bindActivation();
    bindPinChange();
    bindForms();
    bindActions();

    if(!storeSb) throw new Error(window.BITEBOSS_BOOT_ERROR || "Supabase unavailable");
    await ensureStoreAuthSession();
    await restoreStoreSession();
    startSharedSettingsSync();
  }

  async function ensureStoreAuthSession(){
    const current = await storeSb.auth.getSession();
    session = current.data?.session || null;
    if(session) return session;

    const { data, error } = await storeSb.auth.signInAnonymously();
    if(error) throw error;
    session = data.session;
    return session;
  }

  function bindActivation(){
    $("#openStoreActivationBtn")?.addEventListener("click", () => {
      $("#storeLoginForm")?.classList.add("hidden");
      $("#storeActivationForm")?.classList.remove("hidden");
      setText("#storeActivationStatus", "");
    });
    $("#backToStoreLoginBtn")?.addEventListener("click", () => {
      $("#storeActivationForm")?.classList.add("hidden");
      $("#storeLoginForm")?.classList.remove("hidden");
      setText("#storeLoginStatus", "");
    });

    $("#storeActivationForm")?.addEventListener("submit", async event => {
      event.preventDefault();
      // event.currentTarget is null after the first await; keep the element.
      const formEl = event.currentTarget;
      const form = new FormData(formEl);
      const code = String(form.get("activation_code") || "").trim().toUpperCase();
      const username = String(form.get("store_id") || "").trim().toLowerCase();
      const pin = String(form.get("pin") || "").trim();
      const status = $("#storeActivationStatus");
      const submit = formEl.querySelector('button[type="submit"]');

      if(submit?.disabled) return;
      if(!code) return setText("#storeActivationStatus", "활성화 코드를 입력하세요.");
      if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return setText("#storeActivationStatus", "ID는 영문 소문자/숫자/._- 조합 3~32자입니다.");
      if(!/^\d{6}$/.test(pin)) return setText("#storeActivationStatus", "PIN은 숫자 6자리입니다.");

      if(submit) submit.disabled = true;
      if(status) status.textContent = "계정을 만드는 중…";
      let activated = false;
      try{
        await ensureStoreAuthSession();
        const { data, error } = await storeSb.rpc("biteboss_store_activate", {
          p_activation_code:code,
          p_username:username,
          p_pin:pin
        });
        if(error) throw error;
        if(!data?.ok) throw new Error(data?.error || "STORE_ACTIVATION_FAILED");
        activated = true;
        formEl.reset();
        if(status) status.textContent = "등록 완료";
      }catch(error){
        const message = String(error?.message || error);
        const text = message.includes("INVALID_OR_EXPIRED_CODE") ? "활성화 코드가 올바르지 않거나 만료되었습니다."
          : message.includes("USERNAME_TAKEN") ? "이미 사용 중인 ID입니다."
          : message.includes("STORE_ACCOUNT_EXISTS") ? "이미 매장 관리자 계정이 등록된 매장입니다."
          : message.includes("STORE_NOT_PARTNERED") ? "아직 정식 제휴 매장이 아닙니다."
          : "매장 계정을 만들지 못했습니다.";
        if(status) status.textContent = text;
      }finally{
        if(submit) submit.disabled = false;
      }

      // The account already exists at this point. A failure while opening the
      // session must not be reported as an activation failure.
      if(activated){
        try{
          await restoreStoreSession();
        }catch(error){
          console.error("BiteBoss store session after activation:", error);
          if(status) status.textContent = "등록 완료 · 새로 만든 ID와 PIN으로 로그인하세요.";
          $("#storeActivationForm")?.classList.add("hidden");
          $("#storeLoginForm")?.classList.remove("hidden");
        }
      }
    });
  }

  // 사장님과 스태프가 같은 창으로 로그인한다. 누구인지는 서버가 ID로 가른다.
  async function enterStore(username, pin, again = false){
    const args = { p_username:username, p_pin:pin };
    const result = await storeSb.rpc("biteboss_store_enter_v114", args);
    if(isMissingRpcError(result.error)) return storeSb.rpc("biteboss_store_login", args);
    if(result.data?.error === "FRESH_SESSION" && !again){
      await storeSb.auth.signOut();
      session = null;
      await ensureStoreAuthSession();
      return enterStore(username, pin, true);
    }
    return result;
  }
  const isStaff = () => storeAccount?.role === "staff";

  function bindLogin(){
    $("#storeLoginForm")?.addEventListener("submit", async event => {
      event.preventDefault();
      const formEl = event.currentTarget;
      const form = new FormData(formEl);
      const username = String(form.get("store_id") || "").trim().toLowerCase();
      const pin = String(form.get("pin") || "").trim();
      const status = $("#storeLoginStatus");
      const submit = formEl.querySelector('button[type="submit"]');

      if(submit?.disabled) return;
      if(!username || !/^\d{6}$/.test(pin)){
        if(status) status.textContent = "ID와 6자리 PIN을 확인하세요.";
        return;
      }

      if(submit) submit.disabled = true;
      if(status) status.textContent = "로그인 중…";

      try{
        await ensureStoreAuthSession();
        const { data, error } = await enterStore(username, pin);
        if(error) throw error;
        if(!data?.ok){
          if(status){
            status.textContent = data?.error === "LOCKED"
              ? "로그인 시도가 많습니다. 15분 후 다시 시도하세요."
              : data?.error === "STORE_INACTIVE"
                ? "비활성화된 매장입니다."
                : data?.error === "STORE_NOT_PARTNERED"
                  ? "정식 제휴 매장만 Store Admin을 사용할 수 있습니다."
                  : "ID 또는 PIN이 올바르지 않습니다.";
          }
          return;
        }
        if(status) status.textContent = "";
        await restoreStoreSession();
      }catch(error){
        console.error("BiteBoss store login failed:", error);
        if(status) status.textContent = `로그인 실패 · ${error?.message || "알 수 없는 오류"}`;
      }finally{
        if(submit) submit.disabled = false;
      }
    });
  }

  // 처음 로그인하면 새 비밀번호부터 정한다. 나중에 직접 바꿀 때는 지금 비밀번호도 묻는다.
  function showPinForm(first, staff = isStaff()){
    const form = $("#storePinForm");
    form.reset();
    form.dataset.first = first ? "1" : "";
    form.dataset.staff = staff ? "1" : "";
    form.elements.current_pin.hidden = first;
    form.elements.current_pin.required = !first;
    setText("#storePinNote", first ? "나만 아는 숫자 6자리로 바꿔 주세요. 다음부터 이 비밀번호로 로그인합니다." : "바꾸면 다른 기기에서는 로그아웃됩니다.");
    setText("#storePinStatus", "");
    setText("#storePinCancel", first ? "로그아웃" : "취소");
    showAuthGate();
    $("#storeLoginForm")?.classList.add("hidden");
    $("#storeActivationForm")?.classList.add("hidden");
    form.classList.remove("hidden");
  }

  function bindPinChange(){
    const form = $("#storePinForm");
    if(!form) return;
    const texts = {
      INVALID_PIN:"지금 비밀번호가 맞지 않습니다.", INVALID_NEW_PIN:"새 비밀번호는 숫자 6자리입니다.", WEAK_PIN:"너무 쉬운 비밀번호입니다. 다른 숫자로 정해 주세요.",
      SAME_PIN:"지금과 다른 비밀번호로 정해 주세요.", LOCKED:"시도가 많습니다. 15분 후 다시 시도해 주세요.", LOGIN_REQUIRED:"로그인이 끝났습니다. 다시 로그인해 주세요."
    };
    const close = () => { form.reset(); form.classList.add("hidden"); $("#storeLoginForm")?.classList.remove("hidden"); };
    $$("[data-store-pin]").forEach(button => button.addEventListener("click", () => showPinForm(false)));
    $("#storePinCancel")?.addEventListener("click", async () => {
      const first = Boolean(form.dataset.first);
      close();
      if(!first) return hideAuthGate();
      try{ await storeSb.rpc(form.dataset.staff ? "biteboss_store_staff_logout_v114" : "biteboss_store_logout"); }catch(error){ console.warn(error); }
      showAuthGate();
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const first = Boolean(form.dataset.first), submit = form.querySelector('button[type="submit"]'), value = name => form.elements[name].value.trim();
      if(submit.disabled) return;
      if(!first && !/^\d{6}$/.test(value("current_pin"))) return setText("#storePinStatus", "지금 비밀번호 숫자 6자리를 입력해 주세요.");
      if(!/^\d{6}$/.test(value("new_pin"))) return setText("#storePinStatus", texts.INVALID_NEW_PIN);
      if(value("new_pin") !== value("repeat_pin")) return setText("#storePinStatus", "새 비밀번호 두 개가 서로 다릅니다.");
      submit.disabled = true;
      setText("#storePinStatus", "바꾸는 중…");
      try{
        const { data, error } = await storeSb.rpc(form.dataset.staff ? "biteboss_store_staff_pin_v114" : "biteboss_store_change_pin_v1057", { p_current_pin:first ? null : value("current_pin"), p_new_pin:value("new_pin") });
        if(error) throw error;
        if(!data?.ok){ setText("#storePinStatus", texts[data?.error] || "비밀번호를 바꾸지 못했습니다."); return; }
        close();
        if(first) await restoreStoreSession();
        else hideAuthGate();
        alert("비밀번호를 바꿨습니다.");
      }catch(error){
        console.error("BiteBoss store pin change:", error);
        setText("#storePinStatus", "비밀번호를 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }finally{ submit.disabled = false; }
    });
  }

  async function restoreStoreSession(){
    const { data, error } = await storeSb.rpc("biteboss_store_session");
    if(error || !data?.authenticated){
      storeAccount = null;
      if(!await restoreStaffSession()) showAuthGate();
      return;
    }

    const pinState = await storeSb.rpc("biteboss_store_pin_state_v1057");
    if(pinState.data?.required){
      storeAccount = null;
      showPinForm(true);
      return;
    }

    storeAccount = data;
    currentRole = data.role || "owner";

    const result = await storeSb
      .from("biteboss_stores")
      .select("*")
      .eq("id", data.store_id)
      .single();

    if(result.error) throw result.error;
    currentStore = result.data;
    if(currentStore.partnership_status !== "partnered"){
      try{ await storeSb.rpc("biteboss_store_logout"); }catch{}
      clearAllRedeemRequestIds();
      storeAccount = null;
      currentStore = null;
      showAuthGate();
      setText("#storeLoginStatus", "정식 제휴 매장만 Store Admin을 사용할 수 있습니다.");
      return;
    }
    accessibleStores = [currentStore];

    applyRoleUi();
    hideAuthGate();
    await refreshStore();
  }

  // 스태프 화면은 혜택 확인 하나뿐이다. 나머지 기능은 서버도 받아 주지 않는다.
  async function restoreStaffSession(){
    const { data } = await storeSb.rpc("biteboss_store_staff_session_v114");
    if(!data?.authenticated) return false;
    if(data.pin_required){ showPinForm(true, true); return true; }
    storeAccount = data;
    currentRole = "staff";
    currentStore = { id:data.store_id, name:data.store_name };
    accessibleStores = [currentStore];
    applyRoleUi();
    setText("#storeSideName", data.store_name);
    openStoreAdminPage("offers");
    hideAuthGate();
    await loadRecentRedemptions();
    return true;
  }
  function endStaffSession(){
    storeAccount = null;
    currentStore = null;
    showAuthGate();
    setText("#storeLoginStatus", "로그인이 끝났습니다. 다시 로그인해 주세요.");
  }

  function showAuthGate(){
    closeStoreReport();
    $("#storeAuthGate")?.classList.remove("hidden");
    $("#storeAdminApp")?.classList.add("hidden");
  }

  function hideAuthGate(){
    $("#storeAuthGate")?.classList.add("hidden");
    $("#storeAdminApp")?.classList.remove("hidden");
  }

  function applyRoleUi(){
    $("#operatorAdminLink")?.classList.add("hidden");
    $("#storeAdminApp")?.classList.toggle("is-staff", isStaff());
    setText("#storeStaffName", isStaff() ? storeAccount.name : "");
  }

  function openStoreAdminPage(name, item = ""){
    const page = $(`#store-admin-${name}`);
    if(!page) return;
    $$(".store-admin-nav").forEach(item => item.classList.toggle("active", item.dataset.storeAdmin === name));
    $$(".store-admin-page").forEach(item => item.classList.remove("active"));
    page.classList.add("active");
    if(name === "comments") void loadStoreCommentAdmin(commentAdminPage);
    if(name === "promo") mountStorePromo();
    else BiteBossStoreGame.close();
    const target = item ? page.querySelector(`[data-info="${item}"]`) : null;
    if(target){ target.open = true; target.scrollIntoView({ block:"center" }); return; }
    window.scrollTo({ top:0, behavior:"smooth" });
  }
  function mountStorePromo(){
    if(!currentStore) return;
    BiteBossStorePromo.mount($("#storePromoEditor"), { client:storeSb, storeId:currentStore.id });
    void BiteBossStoreGame.mount($("#storeGameEditor"), { client:storeSb, storeId:currentStore.id, pro:String(currentStorePlan?.plan || "") === "pro" });
  }
  function bindNav(){
    $$(".store-admin-nav").forEach(btn => {
      btn.addEventListener("click", () => openStoreAdminPage(btn.dataset.storeAdmin));
    });
    $$('[data-open-store-page]').forEach(btn => {
      btn.addEventListener("click", () => openStoreAdminPage(btn.dataset.openStorePage));
    });
  }
  function bindForms(){
    $("#storeInfoForm")?.addEventListener("submit", saveStoreInfo);
    // A field that needs attention may sit in a closed item.
    $("#storeInfoForm")?.addEventListener("invalid", event => { const item = event.target.closest("details"); if(item) item.open = true; }, true);
    $("#storeVideoForm")?.addEventListener("submit", saveStoreVideo);
    $("#storeSeoForm")?.addEventListener("submit", saveStoreSeo);
    $("#menuForm")?.addEventListener("submit", addMenu);
    $("#offerForm")?.addEventListener("submit", addOffer);
    $("#benefitPassForm")?.addEventListener("submit", redeemBenefitPass);
    bindInfoLayout();
    $$("[data-benefit-scan]").forEach(button => button.addEventListener("click", scanBenefitPass));
  }

  function bindActions(){
    // 사장님이 계정을 지웠으면 스태프 화면도 다시 켰을 때 닫힌다.
    document.addEventListener("visibilitychange", () => { if(!document.hidden && isStaff()) void loadRecentRedemptions(); });
    $$("[data-store-logout]").forEach(button => button.addEventListener("click", async () => {
      closeStoreReport();
      clearAllRedeemRequestIds();
      try{ await storeSb.rpc(isStaff() ? "biteboss_store_staff_logout_v114" : "biteboss_store_logout"); }catch(error){ console.warn(error); }
      await storeSb.auth.signOut();
      session = null;
      storeAccount = null;
      location.reload();
    }));
    $("#clearBossBtn")?.addEventListener("click", releaseBoss);
    $("#storeUrlCopy")?.addEventListener("click", copyStoreUrl);
    $("#copyQrBtn")?.addEventListener("click", copyQr);
    $("#rotateQrBtn")?.addEventListener("click", rotateQr);
    $("#storeImpactDays")?.addEventListener("change", () => void loadStorePerformance());
    $("#storeImpactRefresh")?.addEventListener("click", async () => {
      const button=$("#storeImpactRefresh");
      if(button.disabled) return;
      button.disabled=true; button.classList.add("is-loading");
      try{ await Promise.all([loadStorePerformance(), new Promise(done=>setTimeout(done,500))]); }
      finally{ button.disabled=false; button.classList.remove("is-loading"); }
    });
    $("#storeReportOpen")?.addEventListener("click", openStoreReport);
    $("#storeReportClose")?.addEventListener("click", closeStoreReport);
    $("#storeReportDialog")?.addEventListener("close", clearStoreReport);
    $("#storeReportPrev")?.addEventListener("click", () => moveStoreReport(-1));
    $("#storeReportNext")?.addEventListener("click", () => moveStoreReport(1));
    $("#storeReportPrint")?.addEventListener("click", () => {
      if(reportStoreId && reportStoreId===String(currentStore?.id) && storeAccount && !$("#storeReportPrint").disabled) window.print();
    });

    $("#printQrBtn")?.addEventListener("click", () => {
      if(!BiteBossQrPrint.open({ link:qrLink(), name:currentStore?.name })) alert("정식 제휴 매장만 QR을 인쇄할 수 있습니다.");
    });
    const cameraInput = $("#cameraPhotoInput");
    const libraryInput = $("#libraryPhotoInput");
    $("#takePhotoBtn")?.addEventListener("click", () => cameraInput?.click());
    $("#choosePhotoBtn")?.addEventListener("click", () => libraryInput?.click());
    $("#quickPhotoBtn")?.addEventListener("click", () => {
      openStoreAdminPage("store");
      setTimeout(() => cameraInput?.click(), 120);
    });
    cameraInput?.addEventListener("change", quickAddPhoto);
    libraryInput?.addEventListener("change", quickAddPhoto);
  }

  // The plan comes from the server (biteboss_store_plan_v102, server time).
  // The config fallback only serves databases without the 1.0.2 SQL; every
  // PRO number is still checked again by the server RPC that returns it.
  async function loadCurrentStorePlan(){
    const storeId=String(currentStore?.id || "");
    if(!storeId) return {plan:"partner",started_at:null,expires_at:null};
    try{
      const response=await storeSb.rpc("biteboss_store_plan_v102",{p_store_id:storeId});
      if(!response.error && response.data?.ok===true){
        return {store_id:storeId,plan:response.data.plan==="pro" ? "pro" : "partner",started_at:response.data.started_at || null,expires_at:response.data.expires_at || null,server:true};
      }
      if(!isMissingRpcError(response.error)) return {plan:"partner",started_at:null,expires_at:null};
    }catch{
      return {plan:"partner",started_at:null,expires_at:null};
    }
    const {data,error}=await storeSb.from("biteboss_app_config").select("value").eq("key","store_plans").maybeSingle();
    if(error) return {plan:"partner",started_at:null,expires_at:null};
    const rows=Array.isArray(data?.value) ? data.value : [];
    const item=rows.find(row=>String(row?.store_id || "")===storeId);
    if(!item) return {plan:"partner",started_at:null,expires_at:null};
    const plan=String(item?.plan || "partner")==="pro" ? "pro" : "partner";
    const expired=plan==="pro" && item?.expires_at && new Date(item.expires_at).getTime()<=Date.now();
    return {store_id:storeId,plan:expired ? "partner" : plan,started_at:item?.started_at || null,expires_at:item?.expires_at || null};
  }

  async function refreshStore(){
    if(!currentStore) return;
    setText("#storeSyncStatus", "동기화 중");

    const fresh = await storeSb.from("biteboss_stores").select("*").eq("id", currentStore.id).single();
    if(fresh.error) throw fresh.error;
    currentStore = fresh.data;
    accessibleStores = accessibleStores.map(store => store.id === currentStore.id ? currentStore : store);

    const [snapshotResult,planResult,seatResult] = await Promise.all([
      storeSb.rpc("biteboss_store_snapshot", { p_store_id:currentStore.id }),
      Promise.resolve().then(async()=>({data:{ok:true,plan:await loadCurrentStorePlan()},error:null})),
      Promise.resolve(storeSb.rpc("biteboss_store_game_board_v631", { p_store_id:currentStore.id })).catch(error => ({ error })),
      loadPhotos(), loadStoreVideo(), loadStoreSeo(), loadMenu(), loadOffers(), loadQr(), loadActivity(), loadRecentRedemptions()
    ]);

    if(snapshotResult.error) throw snapshotResult.error;
    snapshot = snapshotResult.data || {};
    // The summary only knows a boss while the seat is protected. The game board is what players see: a boss stays until someone wins.
    if(seatResult?.data?.ok) Object.assign(snapshot, { current_boss_nickname:seatResult.data.current_boss_nickname || null, current_boss_avatar_url:seatResult.data.current_boss_avatar_url || "" });
    else if(seatResult?.error) console.warn("BiteBoss store seat:", seatResult.error);
    if(!(new Date(snapshot.protected_until || 0).getTime() > Date.now())) snapshot.protected_until = null;
    currentStorePlan = planResult.error
      ? {plan:"partner",label:"PARTNER",features:{}}
      : (planResult.data?.plan || {plan:"partner",label:"PARTNER",features:{}});
    renderOverview();
    void loadStorePerformance();
    renderStoreForm();
    BiteBossStoreProfile.mount($("#storeProfileEditor"), { client:storeSb, storeId:currentStore.id, onState:on => infoState("profile", on ? "등록" : "") });
    BiteBossStoreProfile.mountBusy($("#storeBusyEditor"), { client:storeSb, storeId:currentStore.id, onState:on => infoState("busy", on ? "등록" : "") });
    BiteBossStoreStaff.mount($("#storeStaffEditor"), { client:storeSb, storeId:currentStore.id, onState:text => infoState("staff", text) });
    if($("#store-admin-promo")?.classList.contains("active")) mountStorePromo();
    renderBoss();
    setText("#storeSyncStatus", "최신 상태");
  }

  function renderOverview(){
    setText("#storeSideName", currentStore.name || "내 매장");
    setText("#storeMetricBoss", snapshot.current_boss_nickname || "보스 없음");
    setText("#storeMetricExpire", snapshot.protected_until ? `${formatRemaining(snapshot.protected_until)} 후 도전 가능` : snapshot.current_boss_nickname ? "지금 도전 가능" : "도전 가능");
    const plan=String(currentStorePlan?.plan || "partner");
    const isPro=plan==="pro";
    setText("#storePlanName",isPro ? "PRO" : "PARTNER");
    setText("#storePlanDescription",isPro
      ? "추천 노출과 상세 성과 분석을 사용할 수 있습니다."
      : "PRO에서는 방문한 회원, 다시 온 회원, 혜택 사용 횟수까지 볼 수 있습니다.");
    $("#storeAdminApp")?.classList.toggle("store-plan-pro",isPro);
    $("#storeAdminApp")?.classList.toggle("store-plan-partner",!isPro);
    $$("[data-pro-feature]").forEach(card=>{
      card.classList.toggle("is-locked",!isPro);
      card.setAttribute("aria-disabled",isPro ? "false" : "true");
    });
    const proMetricState = [
      ["#impactUnique","#impactUniqueDelta"],
      ["#impactRepeat","#impactRepeatDelta"],
      ["#impactBenefits","#impactBenefitsDelta"]
    ];
    if(!isPro){
      proMetricState.forEach(([valueSelector,deltaSelector])=>{
        setText(valueSelector,"—");
        setText(deltaSelector,"PRO에서 사용");
      });
    }

    const card = $("#storeBossCard");
    if(card){
      card.innerHTML = `
        <i class="boss-face" aria-hidden="true"></i>
        <div><strong>${escapeHtml(snapshot.current_boss_nickname || "보스 없음")}</strong><p>${snapshot.protected_until ? `${escapeHtml(formatRemaining(snapshot.protected_until))} 후 도전 가능` : (snapshot.current_boss_nickname ? "지금 도전 가능" : "도전 가능")}</p></div>
      `;
    }
    $$(".boss-face").forEach(paintBossFace);
    $("#clearBossBtn")?.classList.toggle("hidden", !snapshot.protected_until);
  }

  // The boss's own picture; the crown stands in when there is none.
  function paintBossFace(face){
    const url = snapshot.current_boss_nickname ? String(snapshot.current_boss_avatar_url || "").trim() : "";
    const crown = () => { face.classList.remove("has-photo"); face.innerHTML = '<svg viewBox="2 2 20 20"><path d="M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"/></svg>'; };
    if(!/^https:\/\//.test(url)) return crown();
    const image = new Image();
    image.alt = ""; image.decoding = "async";
    image.onerror = crown;
    image.src = url;
    face.classList.add("has-photo");
    face.replaceChildren(image);
  }

  // On a wide screen the list stays on the left and the open item is shown beside it.
  function bindInfoLayout(){
    const layout = $(".info-layout"), wide = window.matchMedia("(min-width:1000px)");
    if(!layout) return;
    const items = $$(".info-item");
    const fit = () => { const body = layout.querySelector(".info-item[open] .info-body"); layout.style.minHeight = wide.matches && body ? `${body.offsetHeight}px` : ""; };
    const watch = new ResizeObserver(fit);
    const only = item => {
      items.forEach(other => { other.open = other === item; });
      watch.disconnect(); watch.observe(item.querySelector(".info-body")); fit();
    };
    const settle = () => { if(wide.matches) only(items.find(item => item.open) || items[0]); else fit(); };
    items.forEach(item => {
      item.querySelector("summary").addEventListener("click", event => { if(wide.matches){ event.preventDefault(); only(item); } });
      item.addEventListener("toggle", () => { if(wide.matches && item.open && items.some(other => other !== item && other.open)) only(item); });
    });
    wide.addEventListener("change", settle);
    settle();
  }

  function impactNumber(value){
    if(value === null || value === undefined || value === "") return null;
    const n=Number(value);
    return Number.isSafeInteger(n) && n>=0 ? n : null;
  }
  function showImpactMetric(id, value, previous, note){
    const n=impactNumber(value), p=impactNumber(previous);
    setText(`#${id}`, n===null ? "—" : n.toLocaleString("ko-KR"));
    let delta=note || "";
    if(n!==null && p!==null){
      const diff=n-p;
      const signed=`${diff>0?"+":""}${diff.toLocaleString("ko-KR")}`;
      delta=diff===0 ? "지난 기간과 같음" : `지난 기간보다 ${signed}`;
    }
    setText(`#${id}Delta`,delta);
  }
  function renderImpactTrend(data, days, note){
    const chart=$("#impactTrendChart"), axis=$("#impactTrendAxis"), rows=$("#impactTrendRows"), details=$("#impactTrendDetails");
    if(!chart || !axis || !rows || !details) return;
    chart.replaceChildren(); axis.replaceChildren(); rows.replaceChildren(); details.hidden=true; details.open=false;
    setText("#impactTrendNote",note || "불러오는 중입니다.");
    if(!Array.isArray(data?.daily) || data.daily.length!==days) return;
    const daily=data.daily.map(r=>({day:String(r?.day || ""),count:impactNumber(r?.account_days),guests:impactNumber(r?.anonymous_account_days)}));
    if(daily.some(r=>!/^\d{4}-\d{2}-\d{2}$/.test(r.day))) return;
    const values=daily.filter(r=>r.count!==null).map(r=>r.count+(r.guests || 0));
    const max=Math.max(1,...values);
    const ns="http://www.w3.org/2000/svg";
    const svg=document.createElementNS(ns,"svg");
    svg.setAttribute("viewBox",`0 0 ${days*10} 100`); svg.setAttribute("preserveAspectRatio","none");
    svg.setAttribute("role","img"); svg.setAttribute("aria-label","날짜별 회원과 게스트 조회. 정확한 숫자는 날짜별 조회 표에 있습니다.");
    const rect=(x,y,w,h,fill)=>{const el=document.createElementNS(ns,"rect"); for(const [k,v] of Object.entries({x,y,width:w,height:h,fill})) el.setAttribute(k,String(v)); svg.append(el);};
    rect(0,98,days*10,1,"#e5e5e8");
    daily.forEach((r,i)=>{
      const members=94*(r.count || 0)/max, guests=94*(r.guests || 0)/max;
      if(members) rect(i*10+1,98-members,8,members,"#d72f38");
      if(guests) rect(i*10+1,98-members-guests,8,guests,"#c9c9ce");
      const tr=document.createElement("tr");
      for(const value of [`${Number(r.day.slice(5,7))}월 ${Number(r.day.slice(8))}일`,...[r.count,r.guests].map(n=>n===null?"—":n.toLocaleString("ko-KR"))]){const cell=document.createElement("td");cell.textContent=value;tr.append(cell);}
      rows.prepend(tr);
    });
    chart.append(svg);
    for(const i of [0,Math.floor((days-1)/2),days-1]){const el=document.createElement("span");el.textContent=`${Number(daily[i].day.slice(5,7))}/${Number(daily[i].day.slice(8))}`;axis.append(el);}
    details.hidden=false;
    setText("#impactTrendNote",values.some(Boolean) ? "" : "조회 기록 없음");
  }
  async function loadStorePerformance(){
    if(!currentStore?.id) return;
    const request=++performanceRequest, id=String(currentStore.id);
    const days=Number($("#storeImpactDays")?.value || 30);
    if(![7,30,90].includes(days)) return;
    const isPro=currentStorePlan?.plan === "pro";
    const lockedNote=isPro ? "집계 데이터 미연결" : "PRO에서 사용";
    const stillCurrent=()=>request===performanceRequest && Boolean(storeAccount) && String(currentStore?.id || "")===id && Number($("#storeImpactDays")?.value || 30)===days;
    showImpactMetric("impactVisits",null,null,"불러오는 중");
    for(const key of ["impactUnique","impactRepeat","impactBenefits"]) showImpactMetric(key,null,null,lockedNote);
    for(const key of ["impactDetailDays","impactDetailGuests","impactDetailUsers","impactDetailRepeat"]) showImpactMetric(key,null,null,"불러오는 중");
    renderImpactTrend(null,days); setText("#impactPeriod",`최근 ${days}일`); setText("#storeImpactStatus","불러오는 중입니다.");
    const safeRpc=async(name)=>{try{return await storeSb.rpc(name,{p_store_id:id,p_days:days});}catch{return {error:true};}};
    const [growth,detail,benefits,proMetrics]=await Promise.all([safeRpc("biteboss_store_public_growth_v63"),safeRpc("biteboss_store_performance_v841"),isPro?safeRpc("biteboss_store_benefit_performance_v850"):Promise.resolve(null),isPro?safeRpc("biteboss_store_pro_metrics_v102"):Promise.resolve(null)]);
    if(!stillCurrent()) return;
    const g=!growth?.error && growth?.data?.ok!==false ? growth?.data : null;
    showImpactMetric("impactVisits",g?.visits,null,g ? "" : "지금은 불러오지 못했어요");
    if(isPro){
      // PRO numbers come only from the PRO RPC (server checks plan and session).
      const p=!proMetrics?.error && proMetrics?.data?.ok===true ? proMetrics.data : null;
      const proNote=p ? "" : proMetrics?.data?.error==="PRO_REQUIRED" ? "PRO 기간이 아님" : "불러오지 못함";
      showImpactMetric("impactUnique",p?.game_visit_accounts,null,proNote);
      showImpactMetric("impactRepeat",p?.repeat_game_visit_accounts,null,proNote);
      const b=!benefits?.error && benefits?.data?.ok===true ? benefits.data : null;
      showImpactMetric("impactBenefits",b?.recorded_redemptions,null,b ? "" : "불러오지 못함");
    }
    const d=!detail?.error && detail?.data?.ok===true ? detail.data : null;
    const comparable=d?.comparison_available===true;
    const detailNote=d ? "" : "불러오지 못함";
    showImpactMetric("impactDetailDays",d?.account_days,comparable?d.previous_account_days:null,detailNote);
    showImpactMetric("impactDetailGuests",d?.anonymous_account_days,comparable?d.previous_anonymous_account_days:null,detailNote);
    showImpactMetric("impactDetailUsers",d?.unique_accounts,comparable?d.previous_unique_accounts:null,detailNote);
    showImpactMetric("impactDetailRepeat",d?.repeat_accounts,comparable?d.previous_repeat_accounts:null,detailNote);
    renderImpactTrend(d,days,d?"조회 기록 없음":"불러오지 못함");
    const guestText=d?.metric_scope==="members" ? " 게스트는 로그인하지 않고 본 횟수이며, 방문객·고유 인원이 아닙니다." : "";
    const partial=d?.first_recorded_day && d.first_recorded_day>d.start_date ? ` 기록은 ${d.first_recorded_day}부터 있습니다.` : "";
    setText("#storeImpactStatus",d ? `${d.start_date || ""} ~ ${d.end_date || ""}, 오늘까지의 숫자입니다.${partial} 조회는 한 사람이 하루에 여러 번 봐도 1회로 셉니다. 다시 본 회원은 다른 날에 두 번 이상 본 회원입니다.${guestText} 방문은 앱에 남은 기록이며 결제나 매출이 아닙니다.` : "지금은 숫자를 불러오지 못했습니다. 잠시 후 새로고침해 주세요. 계속되면 고객지원에 알려주세요.");
  }

  function clearStoreReport(){
    ++reportRequest; reportStoreId=null;
    const content=$("#storeReportContent"), print=$("#storeReportPrint");
    if(content){ content.hidden=true; content.replaceChildren(); }
    if(print) print.disabled=true;
    setText("#storeReportStatus","");
  }
  function closeStoreReport(){
    clearStoreReport();
    const dialog=$("#storeReportDialog"); if(dialog?.open) dialog.close();
  }
  // Months are "YYYY-MM" in Korean time; the last 24 can be opened.
  const monthShift=(month,step)=>new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5))-1+step,1)).toISOString().slice(0,7);
  const thisMonth=()=>new Date(Date.now()+9*3600*1000).toISOString().slice(0,7);
  let reportMonth="";
  function openStoreReport(){
    const dialog=$("#storeReportDialog");
    if(!storeAccount || !currentStore?.id || !dialog || dialog.open) return;
    reportMonth=thisMonth();
    dialog.showModal(); $("#storeReportTitle")?.focus({preventScroll:true}); void loadStoreReport();
  }
  function moveStoreReport(step){
    const next=monthShift(reportMonth,step), last=thisMonth();
    if(next>last || next<monthShift(last,-23)) return;
    reportMonth=next; void loadStoreReport();
  }
  async function loadStoreReport(){
    const dialog=$("#storeReportDialog"), month=reportMonth, last=thisMonth();
    if(!dialog?.open || !storeAccount || !currentStore?.id) return;
    clearStoreReport();
    setText("#storeReportMonth",`${month.slice(0,4)}년 ${Number(month.slice(5))}월`);
    $("#storeReportNext").disabled=month>=last;
    $("#storeReportPrev").disabled=month<=monthShift(last,-23);
    const request=reportRequest, storeId=String(currentStore.id), args={p_store_id:storeId,p_month:month+"-01"};
    setText("#storeReportStatus","불러오는 중…");
    const ask=name=>Promise.resolve(storeSb.rpc(name,args)).catch(error=>({error}));
    const [views,report]=await Promise.all([ask("biteboss_store_month_report_v900"),ask("biteboss_store_report_v1065")]);
    if(request!==reportRequest || !dialog.open || !storeAccount || String(currentStore?.id)!==storeId) return;
    if(report?.error || report?.data?.ok!==true){
      console.warn("BiteBoss store report:",report?.error || report?.data);
      setText("#storeReportStatus","보고서를 불러오지 못했습니다. 잠시 후 다시 열어 주세요.");
      return;
    }
    const content=$("#storeReportContent");
    BiteBossStoreReport.render(content,{
      store:currentStore, month, report:report.data, views:views?.error || views?.data?.ok!==true ? null : views.data,
      setup:{ ...storeSetup, hours:Boolean(String(currentStore.hours || "").trim()) },
      boss:snapshot.current_boss_nickname || "",
      onGo:(page,item)=>{ closeStoreReport(); openStoreAdminPage(page,item); }
    });
    reportStoreId=storeId; content.hidden=false; $("#storeReportPrint").disabled=false; setText("#storeReportStatus","");
    dialog.scrollTop=0;
  }

  const STORE_DAY_KEYS = ["mon","tue","wed","thu","fri","sat","sun"];

  function parseStoreHours(value){
    const raw = String(value || "").trim();
    const [timePart = "", ...metaParts] = raw.split("|").map(part => part.trim());
    const match = timePart.match(/^(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/);
    const meta = Object.fromEntries(metaParts.map(part => {
      const index = part.indexOf("=");
      return index > 0 ? [part.slice(0,index).trim(), part.slice(index+1).trim()] : ["", ""];
    }).filter(([key]) => key));
    const breakMatch = String(meta.break || "").match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);
    return {
      breakStart:breakMatch ? breakMatch[1] : "",
      breakEnd:breakMatch ? breakMatch[2] : "",
      open:match ? match[1] : "",
      close:match ? match[2] : "",
      open24:meta.open24 === "1",
      closedDays:String(meta.closed || "").split(",").filter(day => STORE_DAY_KEYS.includes(day))
    };
  }

  function composeStoreHours(form){
    const open24 = String(form.get("open_24h") || "") === "1";
    const open = String(form.get("hours_open") || "").trim();
    const close = String(form.get("hours_close") || "").trim();
    const closedDays = form.getAll("closed_days").map(String).filter(day => STORE_DAY_KEYS.includes(day));
    const timePart = open24 ? "00:00 - 00:00" : (open && close ? `${open} - ${close}` : "");
    const breakStart = String(form.get("break_start") || "").trim();
    const breakEnd = String(form.get("break_end") || "").trim();
    const breakPart = breakStart && breakEnd ? `break=${breakStart}-${breakEnd}` : "";
    if(!timePart && !closedDays.length && !breakPart) return "";
    return [timePart, `open24=${open24 ? "1" : "0"}`, `closed=${closedDays.join(",")}`, breakPart].filter(Boolean).join("|");
  }

  function applyStoreHoursForm(form, value){
    const hours = parseStoreHours(value);
    if(form.elements.hours_open) form.elements.hours_open.value = hours.open;
    if(form.elements.hours_close) form.elements.hours_close.value = hours.close;
    if(form.elements.break_start) form.elements.break_start.value = hours.breakStart;
    if(form.elements.break_end) form.elements.break_end.value = hours.breakEnd;
    if(form.elements.hours) form.elements.hours.value = value || "";
    const open24 = form.elements.open_24h;
    if(open24) open24.checked = hours.open24;
    form.querySelectorAll('input[name="closed_days"]').forEach(input => {
      input.checked = hours.closedDays.includes(input.value);
    });
    const disabled = hours.open24;
    if(form.elements.hours_open) form.elements.hours_open.disabled = disabled;
    if(form.elements.hours_close) form.elements.hours_close.disabled = disabled;
  }

  function bindStoreHoursControls(form){
    const open24 = form?.elements?.open_24h;
    if(!open24 || open24.dataset.bound === "1") return;
    open24.dataset.bound = "1";
    open24.addEventListener("change", () => {
      if(form.elements.hours_open) form.elements.hours_open.disabled = open24.checked;
      if(form.elements.hours_close) form.elements.hours_close.disabled = open24.checked;
    });
  }

  // Every item says what is in it, so an empty one stands out without opening it.
  function infoState(item, value){
    const state = $(`[data-info-state="${item}"]`);
    if(!state) return;
    state.textContent = value || "미등록";
    state.classList.toggle("is-empty", !value);
  }

  let toastTimer = 0;
  function toast(text){
    let node = $("#storeToast");
    if(!node){
      node = document.createElement("p");
      node.id = "storeToast"; node.setAttribute("role", "status");
      document.body.append(node);
    }
    node.textContent = text;
    node.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove("is-on"), 2200);
  }

  function renderStoreForm(){
    const form = $("#storeInfoForm");
    if(!form) return;
    ["name","category","city","district","address","phone","website_url","instagram_url","youtube_url","tiktok_url","naver_blog_url","notice"].forEach(key => {
      if(form.elements[key]) form.elements[key].value = currentStore[key] || "";
    });
    applyStoreHoursForm(form, currentStore.hours);
    bindStoreHoursControls(form);
    const hours = parseStoreHours(currentStore.hours), channels = ["phone","website_url","instagram_url","youtube_url","tiktok_url","naver_blog_url"].filter(key => String(currentStore[key] || "").trim());
    infoState("basic", currentStore.address ? "등록" : "");
    infoState("hours", hours.open24 ? "24시간" : hours.open && hours.close ? `${hours.open}–${hours.close}` : "");
    infoState("contact", channels.length ? `${channels.length}개` : "");
  }

  async function saveStoreInfo(event){
    event.preventDefault();
    const formEl = event.currentTarget;
    return withFormLock(formEl, () => saveStoreInfoOnce(formEl));
  }

  async function saveStoreInfoOnce(formEl){
    if(!currentStore) return;
    const form = new FormData(formEl);
    const socialFields = ["website_url","instagram_url","youtube_url","tiktok_url","naver_blog_url"];
    const social = {};
    const breakStart = String(form.get("break_start") || ""), breakEnd = String(form.get("break_end") || "");
    if(Boolean(breakStart) !== Boolean(breakEnd)) return alert("브레이크 타임의 시작과 종료를 모두 선택하세요.");
    if(breakStart && breakStart === breakEnd) return alert("브레이크 타임의 시작과 종료를 다르게 선택하세요.");
    for(const key of socialFields){
      const raw = String(form.get(key) || "").trim();
      const normalized = normalizeExternalUrl(raw);
      if(raw && !normalized) return alert("링크는 http:// 또는 https:// 로 시작하는 주소만 저장할 수 있습니다.");
      social[key] = normalized || null;
    }
    const { error } = await storeSb.rpc("biteboss_update_store", {
      p_store_id:currentStore.id,
      p_name:String(form.get("name") || "").trim(),
      p_category:String(form.get("category") || "restaurant"),
      p_city:String(form.get("city") || "").trim(),
      p_district:String(form.get("district") || "").trim(),
      p_address:String(form.get("address") || "").trim(),
      p_hours:composeStoreHours(form),
      p_phone:String(form.get("phone") || "").trim(),
      p_notice:String(form.get("notice") || "").trim()
    });
    if(error) return alert(error.message);
    const socialUpdate = await storeSb.from("biteboss_stores").update(social).eq("id",currentStore.id).select("id");
    try{
      requireAffectedRows(socialUpdate, "SNS 링크 저장");
    }catch(updateError){
      await refreshStore().catch(() => undefined);
      return alert(updateError.message);
    }
    await refreshStore();
    toast("저장했습니다");
  }

  function storePublicUrl(slug){
    return currentStore?.id && slug ? `${location.origin}/store/${encodeURIComponent(slug)}` : "";
  }
  async function loadStoreSeo(){
    if(!currentStore) return;
    const {data,error}=await storeSb.rpc("biteboss_store_seo_settings",{p_store_id:currentStore.id});
    if(error) return console.warn("BiteBoss store SEO:",error);
    const input=$("#storeSeoForm")?.elements?.slug;
    const serverCustom=String(data?.custom_slug || "");
    if(input && (document.activeElement !== input || !lastSeoSyncSignature)) input.value=serverCustom;
    setText("#storeUrlPreview",storePublicUrl(String(data?.slug || "")));
    infoState("url", serverCustom || "자동");
    lastSeoSyncSignature=JSON.stringify([serverCustom,String(data?.slug || "")]);
  }
  async function saveStoreSeo(event){
    event.preventDefault();
    if(!currentStore) return;
    const formEl=event.currentTarget;
    const button=formEl.querySelector('button[type="submit"]');
    if(button?.disabled) return;
    const slug=String(new FormData(formEl).get("slug") || "").trim().toLowerCase();
    if(button){ button.disabled=true; button.classList.remove("is-saved"); button.textContent="저장 중…"; }
    setText("#storeSeoStatus","저장 중…");
    try{
      const {data,error}=await storeSb.rpc("biteboss_store_set_seo_slug",{p_store_id:currentStore.id,p_slug:slug});
      if(error || !data?.ok){
        const code=data?.error || "";
        if(button){ button.classList.add("is-error"); button.textContent="저장 실패"; }
        setText("#storeSeoStatus",code==="SLUG_TAKEN"?"이미 사용 중인 주소입니다.":code==="INVALID_SLUG"?"영문 소문자, 숫자, 하이픈만 입력하세요.":error?.message || code || "저장 실패");
        return;
      }
      if(button){ button.classList.remove("is-error"); button.classList.add("is-saved"); button.textContent="저장 완료 ✓"; }
      setText("#storeSeoStatus",slug ? "고유주소가 저장되었습니다." : "자동 주소로 설정되었습니다.");
      await loadStoreSeo();
      setTimeout(()=>{
        if(!button) return;
        button.classList.remove("is-saved");
        button.textContent="주소 저장";
        button.disabled=false;
      },1400);
    }catch(error){
      if(button){ button.classList.add("is-error"); button.textContent="저장 실패"; }
      setText("#storeSeoStatus",error?.message || "저장하지 못했습니다.");
    }finally{
      if(button && !button.classList.contains("is-saved")){
        button.disabled=false;
        setTimeout(()=>{ button.classList.remove("is-error"); button.textContent="주소 저장"; },1600);
      }
    }
  }

    async function copyStoreUrl(){
    const url=String($("#storeUrlPreview")?.textContent || "").trim();
    if(!url) return;
    await navigator.clipboard.writeText(url);
    setText("#storeSeoStatus","주소를 복사했습니다.");
  }


  function youtubeAdminMeta(value){
    const raw=String(value || "").trim();
    if(!raw) return null;
    try{
      const url=new URL(raw);
      const host=url.hostname.replace(/^www\./,"").toLowerCase();
      let id="";
      if(host==="youtu.be") id=url.pathname.split("/").filter(Boolean)[0] || "";
      else if(["youtube.com","m.youtube.com","music.youtube.com"].includes(host)){
        const parts=url.pathname.split("/").filter(Boolean);
        if(parts[0]==="shorts" || parts[0]==="embed") id=parts[1] || "";
        else id=url.searchParams.get("v") || "";
      }
      if(!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
      return {id,thumbnail:`https://i.ytimg.com/vi/${id}/hqdefault.jpg`,watch:`https://www.youtube.com/watch?v=${id}`};
    }catch{return null;}
  }

  async function loadStoreVideo(){
    if(!currentStore) return;
    const {data,error}=await storeSb.rpc("biteboss_store_video",{p_store_id:currentStore.id});
    if(error) return console.warn("BiteBoss store video:",error);
    const input=$("#storeVideoForm")?.elements?.video_url;
    if(input) input.value="";
    renderStoreVideoRows(Array.isArray(data?.videos) ? data.videos : []);
  }

  function renderStoreVideoRows(rows){
    const list=Array.isArray(rows) ? rows : [];
    lastVideoSyncSignature=JSON.stringify(list.map(item=>[String(item?.id || ""),String(item?.video_url || ""),Number(item?.sort_order || 0)]));
    infoState("video", list.length ? `${list.length}개` : "");
    const box=$("#storeVideoList");
    if(!box) return;
    box.innerHTML=list.map((item,index)=>{
      const meta=youtubeAdminMeta(item.video_url);
      return `<article class="store-video-admin-row">
        ${meta ? `<a class="store-video-thumb" href="${escapeAttr(meta.watch)}" target="_blank" rel="noopener noreferrer" aria-label="영상 ${index+1} YouTube에서 보기"><img src="${escapeAttr(meta.thumbnail)}" alt="" loading="lazy" decoding="async"/></a>` : ""}
        <div class="store-video-thumb-copy"><strong>영상 ${index+1}</strong><span>${escapeHtml(item.video_url || "")}</span></div>
        <button class="text-btn danger-text" data-delete-store-video="${escapeAttr(item.id)}" type="button">삭제</button>
      </article>`;
    }).join("");
    $$("[data-delete-store-video]").forEach(button=>button.onclick=()=>withButtonLock(button,()=>deleteStoreVideo(button.dataset.deleteStoreVideo)));
  }

  async function syncSharedStoreSettings({force=false}={}){
    if(isStaff()) return;
    if(!currentStore || !storeSb || sharedSettingsSyncBusy || document.hidden) return;
    sharedSettingsSyncBusy=true;
    try{
      const [seoResult,videoResult]=await Promise.all([
        storeSb.rpc("biteboss_store_seo_settings",{p_store_id:currentStore.id}),
        storeSb.rpc("biteboss_store_video",{p_store_id:currentStore.id})
      ]);
      if(!seoResult.error){
        const seo=seoResult.data || {};
        const sig=JSON.stringify([String(seo.custom_slug || ""),String(seo.slug || "")]);
        if(force || sig!==lastSeoSyncSignature){
          const input=$("#storeSeoForm")?.elements?.slug;
          if(input && document.activeElement !== input) input.value=String(seo.custom_slug || "");
          setText("#storeUrlPreview",storePublicUrl(String(seo.slug || "")));
          lastSeoSyncSignature=sig;
        }
      }
      if(!videoResult.error){
        const rows=Array.isArray(videoResult.data?.videos) ? videoResult.data.videos : [];
        const sig=JSON.stringify(rows.map(item=>[String(item?.id || ""),String(item?.video_url || ""),Number(item?.sort_order || 0)]));
        if(force || sig!==lastVideoSyncSignature) renderStoreVideoRows(rows);
      }
    }catch(error){ console.warn("BiteBoss shared settings sync:",error); }
    finally{ sharedSettingsSyncBusy=false; }
  }

  function startSharedSettingsSync(){
    if(sharedSettingsSyncTimer!==null) return;
    sharedSettingsSyncTimer=window.setInterval(()=>void syncSharedStoreSettings(),3000);
    const refresh=()=>{ if(!document.hidden) void syncSharedStoreSettings({force:true}); };
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("focus",refresh);
  }

  async function saveStoreVideo(event){
    event.preventDefault();
    const formEl=event.currentTarget;
    return withFormLock(formEl, () => saveStoreVideoOnce(formEl));
  }
  async function saveStoreVideoOnce(formEl){
    if(!currentStore) return;
    const form=new FormData(formEl);
    const url=String(form.get("video_url") || "").trim();
    if(!url) return setText("#storeVideoStatus","YouTube 주소를 입력하세요.");
    setText("#storeVideoStatus","추가 중…");
    const {data,error}=await storeSb.rpc("biteboss_store_add_video",{p_store_id:currentStore.id,p_video_url:url});
    if(error || !data?.ok) return setText("#storeVideoStatus",`추가 실패 · ${error?.message || data?.error || "다시 시도하세요."}`);
    setText("#storeVideoStatus","영상이 추가되었습니다.");
    await loadStoreVideo();
  }

  async function deleteStoreVideo(videoId){
    if(!currentStore || !videoId) return;
    setText("#storeVideoStatus","삭제 중…");
    const {data,error}=await storeSb.rpc("biteboss_store_delete_video",{p_store_id:currentStore.id,p_video_id:videoId});
    if(error || !data?.ok) return setText("#storeVideoStatus",`삭제 실패 · ${error?.message || data?.error || "다시 시도하세요."}`);
    setText("#storeVideoStatus","영상이 삭제되었습니다.");
    await loadStoreVideo();
  }

  async function loadPhotos(){
    const { data, error } = await storeSb.from("biteboss_store_photos").select("*").eq("store_id", currentStore.id).order("sort_order").order("created_at", { ascending:false });
    if(error) return console.warn(error);
    storeSetup.photos = (data || []).length;
    infoState("photos", storeSetup.photos ? `${storeSetup.photos}장` : "");
    const box = $("#photoList");
    if(!box) return;
    box.innerHTML = (data || []).map(photo => `
      <article class="store-photo-card">
        <img src="${escapeAttr(photo.image_url)}" alt="" />
        ${photo.is_cover ? `<span>대표</span>` : ""}
        <button data-delete-photo="${escapeAttr(photo.id)}" type="button" aria-label="사진 삭제"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></button>
      </article>
    `).join("");
    $$("[data-delete-photo]").forEach(btn => btn.onclick = () => withButtonLock(btn, async () => {
      if(!await confirm("이 사진을 삭제할까요?")) return;
      try{
        await deleteStorePhoto(btn.dataset.deletePhoto);
      }catch(error){
        console.error("BiteBoss photo delete:", error);
        alert(error?.message || "사진을 삭제하지 못했습니다.");
      }
      await loadPhotos();
      await refreshStoreRow().catch(() => undefined);
    }));
  }

  // DB first (atomic RPC when available), file last. A failed DB step never
  // leaves the store pointing at a deleted file; a failed file removal only
  // leaves an unreferenced object in storage.
  async function deleteStorePhoto(photoId){
    if(!currentStore || !photoId) return;
    let storagePath = "";
    const rpcResult = await storeSb.rpc("biteboss_store_delete_photo_v8289", { p_photo_id:photoId });
    if(!rpcResult.error){
      if(!rpcResult.data?.ok) throw new Error(rpcErrorMessage(rpcResult.data?.error, "사진을 삭제하지 못했습니다."));
      storagePath = String(rpcResult.data.storage_path || "");
      if(Object.prototype.hasOwnProperty.call(rpcResult.data, "store_photo_url")){
        currentStore.photo_url = rpcResult.data.store_photo_url || null;
      }
    }else if(isMissingRpcError(rpcResult.error)){
      storagePath = await deleteStorePhotoLegacy(photoId);
    }else{
      throw rpcResult.error;
    }
    if(storagePath){
      const removed = await storeSb.storage.from("biteboss-store-images").remove([storagePath]);
      if(removed.error) console.warn("BiteBoss photo file cleanup:", storagePath, removed.error);
    }
  }

  async function deleteStorePhotoLegacy(photoId){
    const deleted = await storeSb.from("biteboss_store_photos")
      .delete()
      .eq("id", photoId)
      .eq("store_id", currentStore.id)
      .select("id,image_url,storage_path,is_cover");
    const [row] = requireAffectedRows(deleted, "사진 삭제");
    const wasStoreCover = Boolean(row.is_cover) || (row.image_url && String(currentStore.photo_url || "") === String(row.image_url));
    if(wasStoreCover){
      const next = await storeSb.from("biteboss_store_photos")
        .select("id,image_url")
        .eq("store_id", currentStore.id)
        .order("sort_order")
        .order("created_at", { ascending:false })
        .limit(1);
      if(next.error) throw next.error;
      const nextPhoto = Array.isArray(next.data) ? next.data[0] : null;
      if(nextPhoto){
        requireAffectedRows(
          await storeSb.from("biteboss_store_photos").update({ is_cover:true }).eq("id", nextPhoto.id).select("id"),
          "대표 사진 변경"
        );
      }
      const nextUrl = nextPhoto?.image_url || null;
      requireAffectedRows(
        await storeSb.from("biteboss_stores").update({ photo_url:nextUrl, updated_at:new Date().toISOString() }).eq("id", currentStore.id).select("id"),
        "대표 이미지 동기화"
      );
      currentStore.photo_url = nextUrl;
    }
    return String(row.storage_path || "");
  }

  let photoUploadBusy = false;

  async function quickAddPhoto(event){
    const input = event.currentTarget;
    const file = input?.files?.[0];
    if(!(file instanceof File) || !file.size) return;
    if(photoUploadBusy){
      input.value = "";
      return;
    }

    const status = $("#photoUploadStatus");
    const inputs = [$("#cameraPhotoInput"), $("#libraryPhotoInput")].filter(Boolean);
    const buttons = [$("#takePhotoBtn"), $("#choosePhotoBtn"), $("#quickPhotoBtn")].filter(Boolean);
    photoUploadBusy = true;
    inputs.forEach(item => { item.disabled = true; });
    buttons.forEach(item => { item.disabled = true; });
    if(status) status.textContent = "사진을 저장하는 중…";
    try{
      await uploadStorePhoto(file);
      if(status) status.textContent = "";
      toast("사진을 등록했습니다");
      await loadPhotos();
    }catch(error){
      console.error(error);
      toast("사진을 등록하지 못했습니다");
      if(status) status.textContent = `사진 등록 실패 · ${error?.message || "다시 시도해주세요."}`;
    }finally{
      photoUploadBusy = false;
      inputs.forEach(item => { item.disabled = false; });
      buttons.forEach(item => { item.disabled = false; });
      input.value = "";
      setTimeout(() => { if(status) status.textContent = ""; }, 2500);
    }
  }

  async function uploadStorePhoto(file){
    if(!currentStore) throw new Error("매장을 먼저 불러오세요.");
    const blob = await imageFileToJpegBlob(file, 2000, 2000, 0.9);
    const path = `${currentStore.id}/${crypto.randomUUID()}.jpg`;
    const upload = await storeSb.storage.from("biteboss-store-images").upload(path, blob, { contentType:"image/jpeg", cacheControl:"86400" });
    if(upload.error) throw upload.error;

    const publicData = storeSb.storage.from("biteboss-store-images").getPublicUrl(path).data;
    try{
      const rpcResult = await storeSb.rpc("biteboss_store_add_photo_v8289", {
        p_store_id:currentStore.id,
        p_image_url:publicData.publicUrl,
        p_storage_path:path
      });
      if(!rpcResult.error){
        if(!rpcResult.data?.ok) throw new Error(rpcErrorMessage(rpcResult.data?.error, "사진을 저장하지 못했습니다."));
        if(rpcResult.data.store_photo_url) currentStore.photo_url = rpcResult.data.store_photo_url;
        return;
      }
      if(!isMissingRpcError(rpcResult.error)) throw rpcResult.error;
      await addStorePhotoLegacy(publicData.publicUrl, path);
    }catch(error){
      // No DB row references the uploaded file: remove it so storage and DB stay consistent.
      const cleanup = await storeSb.storage.from("biteboss-store-images").remove([path]);
      if(cleanup.error) console.warn("BiteBoss photo upload cleanup:", path, cleanup.error);
      throw error;
    }
  }

  async function addStorePhotoLegacy(imageUrl, path){
    const shouldCover = !currentStore.photo_url;
    const inserted = await storeSb.from("biteboss_store_photos").insert({
      store_id:currentStore.id,
      image_url:imageUrl,
      storage_path:path,
      caption:"",
      is_cover:false,
      sort_order:0
    }).select("id");
    const [row] = requireAffectedRows(inserted, "사진 저장");

    if(shouldCover){
      try{
        const cleared = await storeSb.from("biteboss_store_photos").update({ is_cover:false }).eq("store_id", currentStore.id).neq("id", row.id);
        if(cleared.error) throw cleared.error;
        requireAffectedRows(
          await storeSb.from("biteboss_store_photos").update({ is_cover:true }).eq("id", row.id).select("id"),
          "대표 사진 지정"
        );
        requireAffectedRows(
          await storeSb.from("biteboss_stores").update({ photo_url:imageUrl, updated_at:new Date().toISOString() }).eq("id", currentStore.id).select("id"),
          "대표 이미지 저장"
        );
        currentStore.photo_url = imageUrl;
      }catch(error){
        await storeSb.from("biteboss_store_photos").delete().eq("id", row.id);
        throw error;
      }
    }
  }

  async function loadMenu(){
    const { data, error } = await storeSb.from("biteboss_menu_items").select("*").eq("store_id", currentStore.id).order("sort_order").order("created_at");
    if(error) return console.warn(error);
    storeSetup.menu = (data || []).length;
    infoState("menu", storeSetup.menu ? `${storeSetup.menu}개` : "");
    const box = $("#menuList");
    if(!box) return;
    const rows = data || [];
    box.innerHTML = rows.map(item => `
      <article class="offer-row" data-menu="${escapeAttr(item.id)}">
        <div class="offer-row-view">
          <div class="offer-row-copy">
            <strong>${escapeHtml(item.name)}</strong>
            <span>${item.price ? `${Number(item.price).toLocaleString("ko-KR")}원` : "가격 미정"}</span>
            ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
          </div>
          ${item.is_signature ? `<em class="is-active">대표</em>` : ""}
          <div class="offer-row-actions">
            <button data-edit type="button" aria-label="${escapeAttr(item.name)} 수정">수정</button>
            <button class="is-delete" data-delete-menu type="button" aria-label="${escapeAttr(item.name)} 삭제">삭제</button>
          </div>
        </div>
      </article>
    `).join("");
    box.querySelectorAll("[data-menu]").forEach(row => {
      const item = rows.find(menu => String(menu.id) === row.dataset.menu), remove = row.querySelector("[data-delete-menu]");
      row.querySelector("[data-edit]").onclick = () => editMenu(row, item);
      remove.onclick = () => withButtonLock(remove, async () => {
        if(!await confirm(`'${item.name}' 메뉴를 삭제할까요?`)) return;
        const result = await storeSb.from("biteboss_menu_items").delete().eq("id", item.id).eq("store_id", currentStore.id).select("id");
        try{
          requireAffectedRows(result, "메뉴 삭제");
        }catch(error){
          alert(error.message);
        }
        await loadMenu();
      });
    });
  }

  async function addMenu(event){
    event.preventDefault();
    const formEl = event.currentTarget;
    return withFormLock(formEl, () => saveMenu(formEl, null));
  }

  async function saveMenu(formEl, item){
    if(!currentStore) return;
    const form = new FormData(formEl);
    const isSignature = String(form.get("is_signature")) === "true";
    const name = String(form.get("name") || "").trim();
    const rawPrice = String(form.get("price") || "").trim();
    const price = rawPrice ? Number(rawPrice) : null;
    if(!name) return alert("메뉴 이름을 입력하세요.");
    if(price !== null && (!Number.isFinite(price) || price < 0)) return alert("가격은 0 이상의 숫자로 입력하세요.");
    const description = String(form.get("description") || "").trim();

    try{
      if(item) await changeMenuItem(item, { name, price, description, is_signature:isSignature });
      else await saveMenuItem({ name, price, description, isSignature });
    }catch(error){
      console.error("BiteBoss menu save:", error);
      return alert("메뉴를 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }
    if(!item) formEl.reset();
    await loadMenu();
    toast(item ? "저장했습니다" : "메뉴를 추가했습니다");
  }

  // A store has one signature menu at most, so the present one steps aside first and comes back if saving fails.
  async function changeMenuItem(item, values){
    let before = [];
    if(values.is_signature && !item.is_signature){
      const cleared = await storeSb.from("biteboss_menu_items").update({ is_signature:false })
        .eq("store_id", currentStore.id).eq("is_signature", true).select("id");
      if(cleared.error) throw cleared.error;
      before = (cleared.data || []).map(row => row.id);
    }
    try{
      const saved = await storeSb.from("biteboss_menu_items").update(values).eq("id", item.id).eq("store_id", currentStore.id).select("id");
      requireAffectedRows(saved, "메뉴 저장");
    }catch(error){
      if(before.length) await storeSb.from("biteboss_menu_items").update({ is_signature:true }).in("id", before);
      throw error;
    }
  }

  // Signature change = "clear previous + insert new" in one DB transaction
  // (biteboss_store_add_menu_item_v8289). The legacy path compensates on failure.
  async function saveMenuItem({ name, price, description, isSignature }){
    const rpcResult = await storeSb.rpc("biteboss_store_add_menu_item_v8289", {
      p_store_id:currentStore.id,
      p_name:name,
      p_price:price,
      p_description:description,
      p_is_signature:isSignature
    });
    if(!rpcResult.error){
      if(!rpcResult.data?.ok) throw new Error(rpcErrorMessage(rpcResult.data?.error, "메뉴를 저장하지 못했습니다."));
      return;
    }
    if(!isMissingRpcError(rpcResult.error)) throw rpcResult.error;

    let previousSignatureIds = [];
    if(isSignature){
      const cleared = await storeSb.from("biteboss_menu_items")
        .update({ is_signature:false })
        .eq("store_id", currentStore.id)
        .eq("is_signature", true)
        .select("id");
      if(cleared.error) throw cleared.error;
      previousSignatureIds = (cleared.data || []).map(row => row.id);
    }
    const inserted = await storeSb.from("biteboss_menu_items").insert({
      store_id:currentStore.id,
      name,
      price,
      description,
      is_signature:isSignature,
      is_active:true
    }).select("id");
    try{
      requireAffectedRows(inserted, "메뉴 저장");
    }catch(error){
      if(previousSignatureIds.length){
        await storeSb.from("biteboss_menu_items").update({ is_signature:true }).in("id", previousSignatureIds);
      }
      throw error;
    }
  }

  async function loadQr(){
    if(currentStore?.partnership_status !== "partnered"){
      activeQr = null;
      renderQr();
      return;
    }
    const { data, error } = await storeSb.from("biteboss_qr_codes").select("*").eq("store_id", currentStore.id).eq("is_active", true).maybeSingle();
    if(error) return console.warn(error);
    activeQr = data || null;
    if(!activeQr){
      const rotated = await storeSb.rpc("biteboss_rotate_qr", { p_store_id:currentStore.id });
      if(rotated.error) return console.warn(rotated.error);
      activeQr = await newestQr(rotated.data);
    }
    renderQr();
  }

  // Issuing returns the token only; the row also holds the short code.
  async function newestQr(token){
    const { data } = await storeSb.from("biteboss_qr_codes").select("*").eq("store_id", currentStore.id).eq("is_active", true).maybeSingle();
    return data || { token };
  }

  function qrLink(){
    if(!activeQr?.token) return "";
    if(activeQr.short_code) return `${location.origin}/q/${activeQr.short_code}`;
    return `${location.origin}${location.pathname.replace(/store-admin\.html.*$/, "index.html")}?claim=${encodeURIComponent(activeQr.token)}`;
  }

  function renderQr(){
    const link = qrLink();
    setText("#storeQrToken", activeQr?.token || "-");
    setText("#storeQrLink", activeQr?.short_code ? link.replace(/^https?:\/\//, "") : link || "-");

    const image = $("#storeQrImage");
    if(!image) return;
    if(!link){
      image.removeAttribute("src");
      image.alt = "QR을 표시할 수 없습니다";
      return;
    }

    image.removeAttribute("src");
    image.onload = null;
    image.onerror = null;
    try {
      const small = window.BiteBossQr?.forLink(link);
      if (small) {
        const canvas = document.createElement("canvas"), count = small.getModuleCount(), cell = 20;
        // White quiet zone of four modules.
        canvas.width = canvas.height = (count + 8) * cell;
        const pen = canvas.getContext("2d");
        pen.fillStyle = "#ffffff";
        pen.fillRect(0, 0, canvas.width, canvas.height);
        pen.fillStyle = "#000000";
        for (let row = 0; row < count; row += 1) for (let col = 0; col < count; col += 1) {
          if (small.isDark(row, col)) pen.fillRect((col + 4) * cell, (row + 4) * cell, cell, cell);
        }
        image.alt = "매장 점령 QR";
        image.classList.remove("qr-error");
        image.src = canvas.toDataURL("image/png");
        return;
      }
      if (typeof window.QRCode !== "function") throw new Error("QR_LIBRARY_UNAVAILABLE");
      // Render locally. Never include the claim link in a network request or log.
      const target = document.createElement("div");
      new window.QRCode(target, { text:link, width:480, height:480,
        colorDark:"#000000", colorLight:"#ffffff", correctLevel:window.QRCode.CorrectLevel.M });
      const source = target.querySelector("canvas");
      if (!source) throw new Error("QR_CANVAS_UNAVAILABLE");
      const output = document.createElement("canvas");
      // White quiet zone >= four modules even for a version-1 QR.
      output.width = output.height = 672;
      const ctx = output.getContext("2d");
      if (!ctx) throw new Error("QR_CANVAS_UNAVAILABLE");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, 672, 672);
      ctx.drawImage(source, 96, 96);
      image.alt = "Bite Boss claim QR";
      image.classList.remove("qr-error");
      image.src = output.toDataURL("image/png");
    } catch {
      image.removeAttribute("src");
      image.classList.add("qr-error");
      image.alt = "QR image unavailable — copy link instead";
    }
  }

  async function copyQr(){
    const link = qrLink();
    if(!link) return alert("정식 제휴 매장만 QR을 사용할 수 있습니다.");
    try{ await navigator.clipboard.writeText(link); toast("링크를 복사했습니다"); }
    catch{ alert("링크를 복사하지 못했습니다."); }
  }

  async function rotateQr(){
    if(currentStore?.partnership_status !== "partnered") return alert("정식 제휴 매장만 QR을 사용할 수 있습니다.");
    if(!await confirm("기존 QR은 바로 쓸 수 없게 됩니다. 인쇄해 둔 QR도 새로 바꿔야 합니다. 재발급할까요?")) return;
    const { data, error } = await storeSb.rpc("biteboss_rotate_qr", { p_store_id:currentStore.id });
    if(error) return alert(error.message);
    activeQr = await newestQr(data);
    renderQr();
    toast("새 QR을 발급했습니다");
  }

  function renderBoss(){
    const box = $("#bossDetail");
    if(!box) return;
    box.innerHTML = `
      <article class="store-owner-card"><div class="store-owner-avatar">${escapeHtml(initials(snapshot.current_boss_nickname || "보스 없음"))}</div><div><strong>${escapeHtml(snapshot.current_boss_nickname || "보스 없음")}</strong><p>점령 ${Number(snapshot.claims || 0)} · 방문 ${Number(snapshot.checkins || 0)}</p><p>${snapshot.protected_until ? `보호 만료: ${escapeHtml(formatDate(snapshot.protected_until))}` : (snapshot.current_boss_nickname ? "지금 도전 가능" : "도전 가능")}</p></div></article>
    `;
  }

  async function releaseBoss(){
    if(!snapshot.protected_until) return;
    if(!await confirm("현재 보스 보호를 해제할까요?")) return;
    const { error } = await storeSb.rpc("biteboss_release_boss", { p_store_id:currentStore.id });
    if(error) return alert(error.message);
    await refreshStore();
  }

  async function loadOffers(){
    if(!currentStore) return;

    const { data, error } = await storeSb.rpc("biteboss_store_list_offers", {
      p_store_id:currentStore.id
    });

    if(error || !data?.ok){
      console.warn(error || data?.error);
      return;
    }

    const rows = Array.isArray(data.offers) ? data.offers : [];
    storeSetup.offers = rows.filter(offer => String(offer.status || "active") === "active").length;
    const box = $("#offerList");
    if(!box) return;

    box.innerHTML = rows.map(item => {
      const role = offerRole(item);
      const status = OFFER_STATUS[item.status] || OFFER_STATUS.active;
      return `
        <article class="offer-row" data-offer="${escapeAttr(item.id)}">
          <div class="offer-row-view">
            <div class="offer-row-copy">
              <strong>${escapeHtml(item.title)}</strong>
              <span>${escapeHtml(OFFER_AUDIENCE[role] || OFFER_AUDIENCE.visitor)}</span>
              ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
            </div>
            <em class="is-${escapeAttr(OFFER_STATUS[item.status] ? item.status : "active")}">${status}</em>
            <div class="offer-row-actions">
              <button data-edit type="button" aria-label="${escapeAttr(item.title)} 수정">수정</button>
              <button class="is-delete" data-delete-offer type="button" aria-label="${escapeAttr(item.title)} 삭제">삭제</button>
            </div>
          </div>
        </article>
      `;
    }).join("") || `<div class="timeline-item muted">등록된 혜택이 없습니다.</div>`;

    box.querySelectorAll("[data-offer]").forEach(row => {
      const item = rows.find(offer => String(offer.id) === row.dataset.offer);
      row.querySelector("[data-edit]").onclick = () => editOffer(row, item);
      const remove = row.querySelector("[data-delete-offer]");
      remove.onclick = () => withButtonLock(remove, async () => {
        if(!await confirm(`'${item.title}' 혜택을 삭제할까요?`)) return;
        const { data:result, error:deleteError } = await storeSb.rpc("biteboss_store_delete_offer", {
          p_store_id:currentStore.id,
          p_offer_id:item.id
        });
        if(deleteError || !result?.ok){
          console.warn("BiteBoss offer delete:", deleteError || result);
          return alert("혜택을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        }
        await loadOffers();
      });
    });
  }

  const PINNED_MARK = '<span class="store-comment-pinned" role="img" aria-label="고정된 댓글"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 3h6.8a.9.9 0 0 1 .5 1.6l-1.2 1V10l2.9 2.9a1 1 0 0 1-.7 1.7H13V20l-1 2-1-2v-5.4H7.1a1 1 0 0 1-.7-1.7L9.3 10V5.6l-1.2-1A.9.9 0 0 1 8.6 3z"/></svg></span>';
  const OFFER_STATUS = Object.freeze({ active:"진행 중", draft:"준비 중", ended:"종료" });
  const OFFER_AUDIENCE = Object.freeze({ visitor:"모든 방문자", crew:"크루 + 보스", boss:"보스만" });
  const offerRole = item => String(item.minimum_role || (item.boss_only ? "boss" : "visitor"));

  // The row turns into the same form it was made with, filled in.
  function editInPlace(row, source, values, save){
    $("form [data-cancel-edit]")?.click();
    const view = row.querySelector(".offer-row-view"), form = $(source).cloneNode(true);
    form.removeAttribute("id");
    delete form.dataset.busy;
    form.reset();
    Object.entries(values).forEach(([name, value]) => { form.elements[name].value = value; });
    const submit = form.querySelector('button[type="submit"]'), actions = document.createElement("div"), cancel = document.createElement("button");
    submit.disabled = false;
    submit.className = "primary-btn"; submit.textContent = "저장";
    cancel.type = "button"; cancel.className = "secondary-btn"; cancel.textContent = "취소"; cancel.dataset.cancelEdit = "";
    actions.className = "offer-edit-actions wide";
    submit.replaceWith(actions); actions.append(cancel, submit);
    cancel.addEventListener("click", () => { form.remove(); view.hidden = false; view.querySelector("[data-edit]").focus({ preventScroll:true }); });
    form.addEventListener("submit", event => { event.preventDefault(); void withFormLock(form, () => save(form)); });
    view.hidden = true;
    row.append(form);
    form.elements[Object.keys(values)[0]].focus({ preventScroll:true });
  }

  const editOffer = (row, item) => editInPlace(row, "#offerForm", {
    title:item.title || "", description:item.description || "",
    status:OFFER_STATUS[item.status] ? item.status : "active",
    minimum_role:OFFER_AUDIENCE[offerRole(item)] ? offerRole(item) : "visitor"
  }, form => saveOffer(form, item.id));

  const editMenu = (row, item) => editInPlace(row, "#menuForm", {
    name:item.name || "", price:item.price ?? "", description:item.description || "", is_signature:String(Boolean(item.is_signature))
  }, form => saveMenu(form, item));

  async function addOffer(event){
    event.preventDefault();
    const formEl = event.currentTarget;
    return withFormLock(formEl, () => saveOffer(formEl, null));
  }

  async function saveOffer(formEl, offerId){
    if(!currentStore) return;

    const form = new FormData(formEl);
    const title = String(form.get("title") || "").trim();
    if(!title) return alert("혜택 이름을 입력해 주세요.");
    const { data, error } = await storeSb.rpc("biteboss_store_upsert_offer", {
      p_store_id:currentStore.id,
      p_offer_id:offerId,
      p_title:title,
      p_description:String(form.get("description") || "").trim(),
      p_status:String(form.get("status") || "draft"),
      p_minimum_role:String(form.get("minimum_role") || "visitor")
    });

    if(error || !data?.ok){
      console.warn("BiteBoss offer save:", error || data);
      return alert("혜택을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }

    if(!offerId) formEl.reset();
    await loadOffers();
    toast(offerId ? "저장했습니다" : "혜택을 추가했습니다");
  }

  function scanBenefitPass(){
    openStoreAdminPage("offers");
    void BiteBossPassScan.open({
      onCode:code => {
        $("#benefitPassToken").value = code;
        void withFormLock($("#benefitPassForm"), redeemBenefitPassOnce);
      },
      onManual:() => {
        $("#benefitManual").open = true;
        $("#benefitPassToken").focus();
      }
    });
  }

  async function redeemBenefitPass(event){
    event.preventDefault();
    const formEl = event.currentTarget;
    return withFormLock(formEl, redeemBenefitPassOnce);
  }

  // A redemption request keeps one id until the server gives a definite
  // answer, so a retry after a lost response returns the original result
  // instead of a second redemption (biteboss_store_redeem_offer_pass_v101).
  const REDEEM_REQUEST_PREFIX="biteboss:redeem-request:v101:";
  const REDEEM_UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function newRedeemRequestId(){
    try{ if(typeof crypto?.randomUUID==="function") return crypto.randomUUID(); }catch{}
    const bytes=new Uint8Array(16);
    try{ crypto.getRandomValues(bytes); }catch{ for(let i=0;i<16;i+=1) bytes[i]=Math.floor(Math.random()*256); }
    bytes[6]=(bytes[6]&0x0f)|0x40; bytes[8]=(bytes[8]&0x3f)|0x80;
    const hex=[...bytes].map(b=>b.toString(16).padStart(2,"0")).join("");
    return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
  }
  const redeemRequestMemory=new Map();
  // Storage keys never contain the code itself (53-bit hash of store + code).
  function redeemKeyHash(text){
    let h1=0xdeadbeef^0x101, h2=0x41c6ce57^0x101;
    for(let i=0;i<text.length;i+=1){
      const c=text.charCodeAt(i);
      h1=Math.imul(h1^c,2654435761); h2=Math.imul(h2^c,1597334677);
    }
    h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);
    h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
    return (4294967296*(2097151&h2)+(h1>>>0)).toString(36);
  }
  function redeemStorageKey(storeId,token){
    return REDEEM_REQUEST_PREFIX+redeemKeyHash(String(storeId)+":"+String(token));
  }
  function clearAllRedeemRequestIds(){
    redeemRequestMemory.clear();
    try{
      const keys=[];
      for(let i=0;i<sessionStorage.length;i+=1){
        const key=sessionStorage.key(i);
        if(String(key||"").startsWith(REDEEM_REQUEST_PREFIX)) keys.push(key);
      }
      keys.forEach(key=>sessionStorage.removeItem(key));
    }catch{}
  }
  function redeemRequestId(storeId,token){
    const key=redeemStorageKey(storeId,token);
    let id=redeemRequestMemory.get(key);
    if(!id){ try{ id=sessionStorage.getItem(key) || ""; }catch{ id=""; } }
    if(!REDEEM_UUID_RE.test(id || "")){
      id=newRedeemRequestId();
      try{ sessionStorage.setItem(key,id); }catch{}
    }
    redeemRequestMemory.set(key,id);
    return id;
  }
  function clearRedeemRequestId(storeId,token){
    const key=redeemStorageKey(storeId,token);
    redeemRequestMemory.delete(key);
    try{ sessionStorage.removeItem(key); }catch{}
  }
  function redeemMinutesAgo(value){
    const at=new Date(value || "").getTime();
    if(!Number.isFinite(at)) return "";
    const minutes=Math.max(0,Math.floor((Date.now()-at)/60000));
    return minutes<1 ? "(1분 이내)" : minutes<60*24 ? `(${minutes}분 전)` : "";
  }
  const roleNames={ boss:"보스", crew:"크루", visitor:"방문자" };
  let recentRedemptionsRequest=0;
  async function loadRecentRedemptions(){
    const box=$("#benefitRecentList");
    if(!box || !currentStore || !storeAccount) return;
    const id=String(currentStore.id), request=++recentRedemptionsRequest;
    let response;
    try{ response=await (isStaff() ? storeSb.rpc("biteboss_store_staff_recent_v114") : storeSb.rpc("biteboss_store_recent_redemptions_v102",{p_store_id:id,p_limit:20})); }catch(error){ response={error}; }
    if(request!==recentRedemptionsRequest || String(currentStore?.id || "")!==id || !storeAccount) return;
    const data=response?.data;
    if(isStaff() && data?.error==="NOT_AUTHORIZED") return endStaffSession();
    if(response?.error || data?.ok!==true){
      box.innerHTML=`<p class="impact-status">${isMissingRpcError(response?.error) ? "최근 사용 처리 목록은 서버 업데이트 후 표시됩니다." : "최근 사용 처리 목록을 불러오지 못했습니다."}</p>`;
      return;
    }
    const items=Array.isArray(data.items) ? data.items : [];
    box.innerHTML=items.length
      ? `<ul class="benefit-recent-list">${items.map(item=>`<li><div><strong>${escapeHtml(item.offer_title || "혜택")}</strong><span>${escapeHtml([roleNames[String(item.player_role || "").toLowerCase()], item.handled_by && `${item.handled_by} 확인`].filter(Boolean).join(" · "))}</span></div><time>${escapeHtml(redeemTimeText(item.used_at))}</time></li>`).join("")}</ul>`
      : '<p class="impact-status">최근 7일간 사용 처리된 혜택이 없습니다.</p>';
  }
  function redeemTimeText(value){
    const at=new Date(value || "");
    return Number.isFinite(at.getTime()) ? at.toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"long",day:"numeric",hour:"numeric",minute:"2-digit"}) : "";
  }

  async function redeemBenefitPassOnce(){
    if(!currentStore) return;
    const storeId=String(currentStore.id);
    const tokenInput = $("#benefitPassToken");
    const resultBox = $("#benefitPassResult");
    const token = String(tokenInput?.value || "").trim().toUpperCase();
    const showResult=(title,...lines)=>{
      if(resultBox) resultBox.innerHTML=`<strong>${escapeHtml(title)}</strong>${lines.filter(Boolean).map(line=>`<p>${escapeHtml(line)}</p>`).join("")}`;
    };
    // The code stays in the box so that the same one can be checked again.
    const unknown=()=>{ const manual=$("#benefitManual"); if(manual) manual.open=true; showResult("처리 결과 미확인","서버 응답을 확인하지 못했습니다. 같은 코드로 다시 확인하면 이전 처리 결과를 그대로 알려드립니다. 혜택은 결과를 확인한 뒤 제공하세요."); };
    if(!/^[A-F0-9]{8}$/.test(token)){
      showResult("코드 확인","8자리 코드를 입력하세요.");
      return;
    }
    showResult("확인 중","서버에서 혜택 사용 가능 여부를 확인합니다.");
    const requestId=redeemRequestId(storeId,token);
    try{
      let response=await (isStaff()
        ? storeSb.rpc("biteboss_store_staff_redeem_v114",{p_token:token,p_request_id:requestId})
        : storeSb.rpc("biteboss_store_redeem_offer_pass_v101",{p_store_id:storeId,p_token:token,p_request_id:requestId}));
      if(!isStaff() && response?.error && isMissingRpcError(response.error)){
        // Database without 1.0.1 SQL yet: same guarantees as 1.0.0.
        response=await storeSb.rpc("biteboss_store_redeem_offer_pass_v850",{p_store_id:storeId,p_token:token});
      }
      const {data,error}=response || {};
      if(String(currentStore?.id || "")!==storeId) return;
      if(error || !data || typeof data!=="object"){
        unknown();
        return;
      }
      if(data.ok===true && data.recorded===true){
        clearRedeemRequestId(storeId,token);
        const when=redeemTimeText(data.recorded_at) || "서버 사용 확인";
        const who=[data.player_name || "", roleNames[String(data.player_role || "").toLowerCase()] || ""].filter(Boolean).join(" · ");
        if(data.replayed===true){
          showResult("사용 완료 (이전 요청 확인)",data.offer_title || "혜택",`${when}에 이 요청으로 이미 사용 처리되었습니다. 응답이 끊겼던 요청이며 새로 집계하지 않았습니다.`,"이미 혜택을 제공했다면 다시 제공하지 마세요.");
        }else{
          showResult("사용 완료",data.offer_title || "혜택",who,`${when} · 사용 기록 반영`);
        }
        if(tokenInput) tokenInput.value="";
        if(!isStaff()) void loadStorePerformance();
        void loadRecentRedemptions();
        return;
      }
      if(isStaff() && data.error==="NOT_AUTHORIZED"){ clearRedeemRequestId(storeId,token); return endStaffSession(); }
      if(data.error==="ALREADY_REDEEMED"){
        clearRedeemRequestId(storeId,token);
        const when=redeemTimeText(data.redeemed_at);
        const ago=redeemMinutesAgo(data.redeemed_at);
        if(data.redeemed_here===true && data.recent===true){
          showResult("방금 사용 처리된 코드",
            `${when || "최근"}${ago}에 이 매장에서 이미 사용 처리되었습니다. 이 코드는 다시 사용 처리되지 않습니다.`,
            "다른 기기·다른 탭에서 처리했거나, 응답이 끊겼던 요청이 서버에서는 완료된 경우입니다. 아래 최근 사용 처리 목록에서 시각과 혜택을 확인하세요.",
            "이미 혜택을 받은 고객에게 다시 제공하지 마세요. 처리 시각이 이 고객의 요청 시각과 맞는지 확인한 뒤 매장 기준에 따라 판단하세요.");
        }else if(data.redeemed_here===true){
          showResult("이전에 사용된 코드",`${when || "이전"}${ago}에 이 매장에서 사용된 코드입니다.`,"다시 혜택을 제공하지 마세요.");
        }else{
          showResult("사용 불가","이미 사용 처리된 코드입니다. 다시 혜택을 제공하지 마세요.");
        }
        void loadRecentRedemptions();
        return;
      }
      const message=({
        PASS_NOT_FOUND:"유효한 혜택 코드를 찾지 못했습니다.",
        PASS_EXPIRED:"만료된 코드입니다.",
        OFFER_NOT_ACTIVE:"현재 종료된 혜택입니다.",
        ROLE_CHANGED:"손님의 현재 보스·크루 상태가 변경되었습니다.",
        INVALID_TOKEN:"코드 형식이 올바르지 않습니다.",
        NOT_AUTHORIZED:"해당 매장의 관리자 권한이 필요합니다.",
        RATE_LIMITED:"확인 요청이 많습니다. 잠시 후 다시 시도하세요.",
        RETRY_REQUIRED:"요청을 다시 확인해 주세요.",
        REDEEM_FAILED:"서버에서 처리하지 못했습니다. 사용 처리되지 않았으니 잠시 후 다시 시도하세요."
      })[data.error] || "코드를 사용 처리하지 못했습니다.";
      // These answers are final for this request; the next try starts a new one.
      if(data.error!=="RATE_LIMITED" && data.error!=="RETRY_REQUIRED") clearRedeemRequestId(storeId,token);
      showResult("사용 불가",message);
    }catch{
      if(String(currentStore?.id || "")===storeId) unknown();
    }
  }

  async function loadStoreCommentAdmin(page=1){
    if(!currentStore) return;
    const list=$("#storeCommentAdminList");
    const nav=$("#storeCommentAdminPagination");
    if(list) list.innerHTML='<div class="inline-status">불러오는 중…</div>';
    const {data,error}=await storeSb.rpc("biteboss_store_admin_comments_v7582",{
      p_store_id:currentStore.id,
      p_page:Math.max(1,Number(page||1)),
      p_page_size:10
    });
    if(error || !data?.ok){
      if(list) list.innerHTML='<div class="inline-status">한마디를 불러오지 못했습니다.</div>';
      if(nav) nav.innerHTML='';
      return;
    }
    commentAdminPage=Math.max(1,Number(data.page||page||1));
    const total=Math.max(0,Number(data.total||0));
    setText("#storeCommentAdminCount",`${total}개`);
    const items=Array.isArray(data.items)?data.items:[];
    if(list){
      list.innerHTML=items.length?items.map(item=>`
        <article class="store-list-row" data-admin-comment="${escapeAttr(item.id)}">
          <div class="store-list-main">
            <strong>${escapeHtml(item.nickname||"사용자")}${item.is_hidden?" · 숨김":""}</strong>
            <p>${escapeHtml(item.body||"")}</p>
            <small>${item.is_pinned?PINNED_MARK:""}${escapeHtml(formatDate(item.created_at))}${item.edited_at?" · 수정됨":""}${Number(item.report_count||0)>0?` · 신고 ${Number(item.report_count||0)}건`:""}</small>
          </div>
          <div class="store-action-row">
            <button class="text-btn" data-comment-moderate="${item.is_pinned?"unpin":"pin"}" type="button">${item.is_pinned?"고정 해제":"고정"}</button>
            <button class="text-btn" data-comment-moderate="${item.is_hidden?"unhide":"hide"}" type="button">${item.is_hidden?"숨김 해제":"숨김"}</button>
            <button class="text-btn danger" data-comment-moderate="delete" type="button">삭제</button>
          </div>
        </article>
      `).join(""):'<div class="inline-status">등록된 한마디가 없습니다.</div>';
      list.querySelectorAll("[data-comment-moderate]").forEach(button=>button.addEventListener("click",async()=>{
        const row=button.closest("[data-admin-comment]");
        const id=row?.dataset.adminComment;
        const action=button.dataset.commentModerate;
        if(!id) return;
        if(action==="delete" && !await confirm("이 한마디를 영구 삭제할까요?")) return;
        button.disabled=true;
        const result=await storeSb.rpc("biteboss_store_comment_moderate_v7582",{p_comment_id:id,p_action:action});
        button.disabled=false;
        if(result.error || !result.data?.ok){
          alert(result.data?.error==="PIN_LIMIT"?"고정은 매장당 최대 3개입니다.":"처리하지 못했습니다.");
          return;
        }
        await loadStoreCommentAdmin(commentAdminPage);
      }));
    }
    if(nav){
      const pages=Math.max(1,Math.ceil(total/10));
      nav.innerHTML=pages>1?`<button class="secondary-btn" data-comment-prev type="button" ${commentAdminPage<=1?"disabled":""}>이전</button><span>${commentAdminPage} / ${pages}</span><button class="secondary-btn" data-comment-next type="button" ${commentAdminPage>=pages?"disabled":""}>다음</button>`:"";
      nav.querySelector("[data-comment-prev]")?.addEventListener("click",()=>loadStoreCommentAdmin(Math.max(1,commentAdminPage-1)));
      nav.querySelector("[data-comment-next]")?.addEventListener("click",()=>loadStoreCommentAdmin(Math.min(pages,commentAdminPage+1)));
    }
  }

  async function loadActivity(){
    const { data, error } = await storeSb.from("biteboss_event_logs").select("event_type,payload,created_at").eq("store_id", currentStore.id).order("created_at", { ascending:false }).limit(12);
    const box = $("#storeActivity");
    if(!box) return;
    if(error){ box.innerHTML = `<div class="timeline-item muted">활동을 불러오지 못했습니다.</div>`; return; }
    box.innerHTML = (data || []).map(item => `<div class="activity-row"><strong>${escapeHtml(eventLabel(item.event_type))}</strong><time>${escapeHtml(formatDate(item.created_at))}</time></div>`).join("") || `<div class="timeline-item muted">아직 활동이 없습니다.</div>`;
  }

  function eventLabel(type){
    return ({ boss_claimed:"보스 점령", boss_released:"보스 해제", qr_rotated:"QR 재발급", claim_rejected_distance:"거리 밖 점령 시도" })[type] || type || "Event";
  }
  function partnershipLabel(value){ return ({ unclaimed:"비제휴", claimed:"관리중", partnered:"정식 제휴" })[value] || "비제휴"; }
  function initials(value){ return String(value || "BB").trim().split(/\s+/).map(x => x[0]).join("").slice(0,2).toUpperCase() || "BB"; }
  function formatRemaining(value){ const diff = new Date(value).getTime() - Date.now(); if(diff <= 0) return "만료"; const m = Math.ceil(diff/60000); if(m < 60) return `${m}분`; return `${Math.floor(m/60)}시간${m%60 ? ` ${m%60}분` : ""}`; }
  function formatDate(value){ 
    if(!value) return "-";
    const date = new Date(value), options = { month:"long", day:"numeric", hour:"numeric", minute:"2-digit" };
    if(date.getFullYear() !== new Date().getFullYear()) options.year = "numeric";
    return date.toLocaleString("ko-KR", options);
  }
  function setText(selector, value){ const el = $(selector); if(el) el.textContent = String(value ?? ""); }
  // Duplicate-submit guard for forms: one in-flight submission per form.
  async function withFormLock(formEl, task){
    if(!formEl || formEl.dataset.busy === "1") return undefined;
    const submit = formEl.querySelector('button[type="submit"]');
    formEl.dataset.busy = "1";
    if(submit) submit.disabled = true;
    try{
      return await task();
    }finally{
      delete formEl.dataset.busy;
      if(submit) submit.disabled = false;
    }
  }

  async function withButtonLock(button, task){
    if(!button || button.disabled) return undefined;
    button.disabled = true;
    try{
      return await task();
    }finally{
      if(button.isConnected) button.disabled = false;
    }
  }

  // PostgREST reports success with 0 rows when RLS filters the target. Writes
  // done with .select() must therefore prove that at least one row changed.
  function requireAffectedRows(result, label){
    if(result?.error) throw result.error;
    const rows = Array.isArray(result?.data) ? result.data : [];
    if(!rows.length) throw new Error(`${label}: 변경된 데이터가 없습니다. 권한 또는 대상을 확인하세요.`);
    return rows;
  }

  function isMissingRpcError(error){
    const code = String(error?.code || "");
    const message = String(error?.message || "");
    return code === "PGRST202" || code === "42883" || /Could not find the function/i.test(message);
  }

  function rpcErrorMessage(code, fallback){
    return ({
      NOT_FOUND_OR_FORBIDDEN:"대상을 찾을 수 없거나 권한이 없습니다.",
      INVALID_INPUT:"입력값을 확인하세요.",
      STORE_NOT_FOUND:"매장을 찾을 수 없습니다."
    })[String(code || "")] || fallback;
  }

  function normalizeExternalUrl(value){
    const raw = String(value || "").trim();
    if(!raw) return "";
    try{
      const url = new URL(raw);
      return ["http:","https:"].includes(url.protocol) ? url.href : "";
    }catch{
      return "";
    }
  }

  async function refreshStoreRow(){
    if(!currentStore) return;
    const fresh = await storeSb.from("biteboss_stores").select("*").eq("id", currentStore.id).single();
    if(!fresh.error && fresh.data) currentStore = fresh.data;
  }

  function escapeHtml(value){ return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c])); }
  function escapeAttr(value){ return escapeHtml(value).replace(/`/g, "&#096;"); }

  function imageFileToJpegBlob(file, maxWidth, maxHeight, quality){
    return new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onerror = reject;
      reader.onload = () => {
        const image = new Image(); image.onerror = reject;
        image.onload = () => {
          const scale = Math.min(1, maxWidth/image.width, maxHeight/image.height);
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.width*scale)); canvas.height = Math.max(1, Math.round(image.height*scale));
          const context = canvas.getContext("2d");
          context.imageSmoothingQuality = "high";
          context.drawImage(image,0,0,canvas.width,canvas.height);
          canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image conversion failed")), "image/jpeg", quality);
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function showFatal(error){
    console.error(error);
    showAuthGate();
    const message=String(error?.message || "");
    const text=message === "NO_STORE_ACCESS"
      ? "관리 가능한 Bite Boss 매장이 없습니다."
      : /supabase|fetch|network|load/i.test(message)
        ? "서버에 연결하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요."
        : "매장 관리자 화면을 준비하지 못했습니다. 잠시 후 다시 시도하세요.";
    setText("#storeLoginStatus", text);
    const retry=$("#storeInitRetry");
    if(retry){
      retry.hidden=false;
      retry.onclick=()=>location.reload();
    }
  }
})();
