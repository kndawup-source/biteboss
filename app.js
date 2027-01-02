(() => {
  "use strict";

  // Styled dialogs instead of the browser's own (dialog.js).
  const confirm = message => window.BiteBossDialog.confirm(message);
  const prompt = (message, value) => window.BiteBossDialog.prompt(message, value);


  const BITEBOSS_BUILD = "1.1.7";
  window.__BITEBOSS_BUILD__ = BITEBOSS_BUILD;
  if(window.sb) window.BiteBossErrors?.attach(window.sb, BITEBOSS_BUILD);
  if(window.__BITEBOSS_APP_BOOTED__) return;
  const { stableHash, rpcRow, configBoolean, categoryLabel, getOwnStoreReclaimRemainingSeconds, formatOwnStoreReclaim, formatRemaining, formatDistance, formatDate, escapeHtml, escapeAttr } = window.BiteBossCore;
  window.__BITEBOSS_APP_BOOTED__ = true;

  const $ = q => document.querySelector(q);
  const $$ = q => [...document.querySelectorAll(q)];

  const cfg = window.BITEBOSS_CONFIG || {};
  const { OFFICIAL_SITE_ORIGIN, createDefaultConfig, createRuntime } = window.BiteBossRuntime;
  const { appPageHref, ensureRuntimeDependency, resolveAutoImportApiBaseUrl, accessTelemetryGeo, isMissingRpcError, fetchConfigRows } = createRuntime(cfg);


  function notificationKindLabel(kind){
    return ({
      boss_lost:"점령", boss_won:"점령", boss_protection:"방어",
      crew_invite:"크루", crew_joined:"크루", crew_member_joined:"크루",
      crew_member_left:"크루", crew_kicked:"크루", crew_leader_changed:"크루",
      store_offer:"매장", system:"시스템"
    })[String(kind || "")] || "Bite Boss";
  }

  function notificationIsUnread(item = {}){
    if(Object.prototype.hasOwnProperty.call(item,"is_read")) return item.is_read === false;
    if(Object.prototype.hasOwnProperty.call(item,"read_at")) return !item.read_at;
    return false;
  }

  function notificationIconMarkup(kind){
    const category = notificationKindLabel(kind);
    const path = category === "점령"
      ? '<path d="M12 3v18M5 8h14M7 8l2-3h6l2 3M8 21h8"/>'
      : category === "방어"
        ? '<path d="M12 3 5.5 5.5v5.7c0 4.3 2.7 7.9 6.5 9.8 3.8-1.9 6.5-5.5 6.5-9.8V5.5L12 3z"/><path d="m9.2 12 1.8 1.8 3.8-4"/>'
        : category === "크루"
          ? '<path d="M8.5 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM15.8 10a2.4 2.4 0 1 0 0-4.8M3.5 19a5 5 0 0 1 10 0M14 14.5a4.3 4.3 0 0 1 6.5 3.7"/>'
          : category === "매장"
            ? '<path d="M5 9 6.2 5h11.6L19 9M6 11v8h12v-8M9 19v-5h6v5"/>'
            : '<path d="M12 8v4l2.5 2.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"/>';
    return `<span class="notification-kind-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${path}</svg></span>`;
  }

  function notificationFallbackTitle(item = {}){
    return ({
      boss_lost:"점령지를 빼앗겼습니다", boss_won:"새 매장을 점령했습니다", boss_protection:"보호 상태가 변경됐습니다",
      crew_invite:"크루 초대가 도착했습니다", crew_joined:"크루에 가입했습니다", crew_member_joined:"새 크루원이 합류했습니다",
      crew_member_left:"크루원이 떠났습니다", crew_kicked:"크루에서 제외되었습니다", crew_leader_changed:"크루 리더가 변경됐습니다",
      store_offer:"새 매장 혜택이 있습니다", system:"Bite Boss 안내"
    })[String(item.kind || "")] || "Bite Boss 알림";
  }
  let homeSplashRequestId = 0;
  const HOME_SPLASH_CACHE_KEY = "biteboss:home-splash-url";

  const NEARBY_STORE_FETCH_LIMIT = 100;
  const HOME_COPY_CACHE_KEY = "biteboss:home-copy-v1";
  const PARTNER_BANNERS_CACHE_KEY = "biteboss:partner-banners";

  const config = createDefaultConfig();

  const DEFAULT_PROFILE_IMAGE_CACHE_KEY = "biteboss-default-profile-image-v1";

  function readCachedDefaultProfileImage(){
    try{ return String(localStorage.getItem(DEFAULT_PROFILE_IMAGE_CACHE_KEY) || "").trim(); }
    catch{ return ""; }
  }

  function cacheDefaultProfileImage(url){
    try{
      const value = String(url || "").trim();
      if(value) localStorage.setItem(DEFAULT_PROFILE_IMAGE_CACHE_KEY, value);
      else localStorage.removeItem(DEFAULT_PROFILE_IMAGE_CACHE_KEY);
    }catch{}
  }

  function defaultProfileImageUrl(){
    return String(config.default_profile_image_url || readCachedDefaultProfileImage() || "").trim();
  }

  const defaultProfilePreloads = new Map();
  function preloadDefaultProfileImage(url = defaultProfileImageUrl()){
    const src = String(url || "").trim();
    if(!src) return Promise.resolve(false);
    if(defaultProfilePreloads.has(src)) return defaultProfilePreloads.get(src);

    const request = new Promise(resolve => {
      const image = new Image();
      image.decoding = "sync";
      image.fetchPriority = "high";
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
      image.src = src;
      if(image.complete && image.naturalWidth > 0) resolve(true);
    });
    defaultProfilePreloads.set(src, request);
    return request;
  }

  // Warm-start campaign/profile assets before async boot.
  config.partner_banners = readCachedPartnerBanners();
  config.partner_banners.forEach(banner=>{
    const storeId=String(banner?.store_id || banner?.target_store_id || banner?.id || "").trim();
    const photoUrl=String(banner?.photo_url || banner?.store_photo_url || cachedPartnerBannerPhoto(storeId) || "").trim();
    if(photoUrl){
      banner.photo_url=photoUrl;
      preloadPartnerBannerPhoto(photoUrl);
    }
  });
  config.default_profile_image_url = readCachedDefaultProfileImage();
  void preloadDefaultProfileImage(config.default_profile_image_url);

  // The guide is written by the operator. Until those words are known (saved from the
  // last visit or just loaded) nothing is shown, so built-in text never flashes first.
  const GUIDE_CACHE_KEY = "biteboss-first-guide-v1";
  const GUIDE_DEFAULTS = Object.fromEntries(Object.entries(config).filter(([key]) => key.startsWith("first_capture_guide_")));
  let guideKnown = false;
  try{
    const saved = JSON.parse(localStorage.getItem(GUIDE_CACHE_KEY) || "null");
    if(saved && typeof saved === "object"){
      Object.keys(GUIDE_DEFAULTS).forEach(key => { if(Object.hasOwn(saved, key)) config[key] = saved[key]; });
      guideKnown = true;
      const picture = String(config.first_capture_guide_icon || "");
      if(/^https:\/\//.test(picture)) new Image().src = picture;
    }
  }catch{}

  let newsPublicPosts = [];

  const RUNTIME = Object.freeze({
    foregroundRefreshMinMs:30000,
    autoImportRetryMs:120000,
    autoImportCacheLimit:12,
    apiTimeoutMs:7000,
    initialLocationTimeoutMs:2500,
    initialLocationMaxAgeMs:60000,
    foregroundLocationMaxAgeMs:30000,
    takeoverUiTickMs:250,
    localOwnershipGraceMs:120000,
    gamePulseCacheMs:15000,
    storeSearchDebounceMs:250
  });
  const TAKEOVER_IDLE_STATES = new Set(["hold","outside","low_accuracy","cancelled","ready"]);


  let authUser = null;
  let profile = null;
  let organization = null;
  let organizationCooldown = null;
  let captureCooldown = null;
  let organizationInvites = [];
  let organizationMembers = [];
  let playerSession = null;
  const { normalizeNickname, generateDefaultNickname, isNicknameConflict, nicknameAvailable, findAvailableDefaultNickname, syncAuthNickname, ensureUserSession, loadCanonicalMemberProfile, syncProfileForCurrentPlayer, ensureProfile, restorePlayerSession } = window.BiteBossAuth.createAuth({
    get authUser(){ return authUser; },
    set authUser(value){ authUser = value; },
    get profile(){ return profile; },
    set profile(value){ profile = value; },
    get playerSession(){ return playerSession; },
    set playerSession(value){ playerSession = value; }
  }, { stableHash, rpcRow });
  const storeCommentState = new Map();
  const newsCommentState = new Map();
  let stores = [];
  let lastPosition = null;


  let nearbyLastRefreshPosition = null;
  let nearbyLastRefreshAt = 0;


  let currentRank = "players";
  let currentRankPeriod = "week";


  let storePage = 1;
  const STORE_PAGE_SIZE = 15;
  let storeViewRows = [];
  let storeBaseRows = [];
  let storeMapView = null;


  let profileActivityRows = [];
  let visitRows = [];
  let profileActivityAllPage = 1;
  const PROFILE_ACTIVITY_ALL_PAGE_SIZE = 10;
  let profileCommentTotal = 0;
  let summary = null;
  let homeLoadPromise = null;
  let storeSearchTimer = null;
  let storeSearchSeq = 0;
  let presenceTimer = null;
  let accessTelemetryTimer = null;
  let accessTelemetryBusy = false;
  let accessTelemetryUnavailable = false;
  let delayedTakeoverCloseTimer = null;
  let takeoverCancelResetTimer = null;

  let presenceBusy = false;
  let presenceBlockedReason = "";
  let presenceBoundaryTargetId = "";
  let presenceLastInRadiusAt = 0;
  const PRESENCE_BOUNDARY_GRACE_MS = 15 * 1000;
  let takeoverUi = null;
  let takeoverUiTimer = null;
  let storeReclaimTimer = null;
  let activeStoreDetailId = "";
  const storeReclaimCache = new Map();
  const storeReclaimInflight = new Map();
  const STORE_RECLAIM_CACHE_TTL_MS = 60 * 1000;
  let takeoverLastServerAt = 0;
  let takeoverRemaining = 0;
  let takeoverRequired = 0;
  let takeoverCancelledLocally = false;
  const dismissedTakeoverStores = new Map();
  let preferredTakeoverStoreId = "";
  let takeoverChoiceOpen = false;
  const TAKEOVER_DISMISS_RESET_DISTANCE_M = 180;
  let modalScrollY = 0;
  let modalReturnFocus = null;
  let benefitPassTimer = null;
  let benefitPassRequestInFlight = false;
  let benefitPassReturnFocus = null;
  let activeBenefitOfferId = "";
  let gamePulseLoadedAt = 0;
  let activeBanner = null;
  const presenceState = new Map();
  const storeRoleMap = new Map();
  const locallyOwnedStoreIds = new Map();
  let territoryMap = null;
  let storeDetailMap = null;


  let pendingCrewInviteToken = "";
  let storesLoaded = false;
  // Set once init() has restored the member session. A native link that
  // arrives earlier waits, so a member is never asked to log in again.
  let claimLinksReady = false;
  let queuedClaimToken = "";
  let lastForegroundRefreshAt = 0;
  let foregroundRefreshPromise = null;
  let pushListenersBound = false;
  let pushDeviceToken = "";
  let pushPermissionState = "unknown";
  let pushPreferences = null;
  let pushUnreadCount = 0;
  let notificationPage = 1;
  const NOTIFICATION_PAGE_SIZE = 8;
  const adSessionKey = getAdSessionKey();


  // Runtime composition: factories only capture accessors during creation.
  const locationConsent = window.BiteBossLocationConsent.create({
    sb:{ rpc:(...args) => sb.rpc(...args) },
    isMember:() => playerSession?.authenticated ? String(playerSession.player_user_id || "") : "",
    termsHref:() => appPageHref("./location-terms.html"),
    onAgree(){
      paintLocationConsent();
      startNearbyLocationWatch();
      startPresenceTracking();
      void getPositionSafe(false).then(position => position && refreshStoresForPosition(position, { force:true }));
    },
    onWithdraw(){
      stopNearbyLocationWatch();
      stopPresenceTracking();
      lastPosition = null;
      paintLocationConsent();
      void loadStores();
    }
  });

  const { markBenefits, shouldRefreshNearbyStores, refreshStoresForPosition, startNearbyLocationWatch, stopNearbyLocationWatch, latestProtectionUntil, applyReclaimProtectionOverlay, loadStoreRoles, renderBaseStoreList, loadStores, normalizeAutoImportRadius, autoImportAttemptKey, shouldAttemptAutoImport, syncNearbyAutoStores, searchStores, normalizeStoreSearchText, storeSearchRelevance, compareStoreSearchResults, compareNearbyStores, normalizeStoreCoordinates, parsePublicStoreHours, storeBusinessInfo, haversineMeters, localStoreDistance, getPositionSafe } = window.BiteBossStoreDiscovery.createStoreDiscovery({
    get locationConsent(){ return locationConsent; },
    get storeCollectionOpen(){ return () => Boolean(storeCollection); },
    get notePasses(){ return position => storePasses?.note(position); },
    get $(){ return $; },
    get config(){ return config; },
    get gamePulseLoadedAt(){ return gamePulseLoadedAt; },
    set gamePulseLoadedAt(value){ gamePulseLoadedAt = value; },
    get isManagedStoreRole(){ return isManagedStoreRole; },
    get isMyBossStore(){ return isMyBossStore; },
    get lastPosition(){ return lastPosition; },
    set lastPosition(value){ lastPosition = value; },
    get loadGamePulse(){ return loadGamePulse; },
    get storesLoaded(){ return storesLoaded; },
    set storesLoaded(value){ storesLoaded = value; },
    get locallyOwnedStoreIds(){ return locallyOwnedStoreIds; },
    get NEARBY_STORE_FETCH_LIMIT(){ return NEARBY_STORE_FETCH_LIMIT; },
    get nearbyLastRefreshAt(){ return nearbyLastRefreshAt; },
    set nearbyLastRefreshAt(value){ nearbyLastRefreshAt = value; },
    get nearbyLastRefreshPosition(){ return nearbyLastRefreshPosition; },
    set nearbyLastRefreshPosition(value){ nearbyLastRefreshPosition = value; },
    get paintImmediatePartnerBanner(){ return paintImmediatePartnerBanner; },
    get pingAccessTelemetry(){ return pingAccessTelemetry; },
    get playerSession(){ return playerSession; },
    set playerSession(value){ playerSession = value; },
    get reconcileTakeoverOwnership(){ return reconcileTakeoverOwnership; },
    get renderHomeNearbyBosses(){ return renderHomeNearbyBosses; },
    get renderStores(){ return renderStores; },
    get resolveAutoImportApiBaseUrl(){ return resolveAutoImportApiBaseUrl; },
    get RUNTIME(){ return RUNTIME; },
    get setRetryState(){ return setRetryState; },
    get storeRoleMap(){ return storeRoleMap; },
    get stores(){ return stores; },
    set stores(value){ stores = value; },
    get storeSearchSeq(){ return storeSearchSeq; },
    set storeSearchSeq(value){ storeSearchSeq = value; },
    get toast(){ return toast; },
    get updateStoreDetailUserLocation(){ return updateStoreDetailUserLocation; }
  });

  const { cacheStoreCoordinates, resolveStoreDetailCoordinates, destroyStoreDetailMap, fitStoreDetailMap, updateStoreDetailUserLocation, renderStoreDetailMapState, renderStoreDetailMap, syncTerritoryMapVisibility, fetchTerritoryRows, territoryRankMatchesStore, openTerritoryRankStores, loadTerritoryMap } = window.BiteBossStoreMaps.createStoreMaps({
    get $(){ return $; },
    get $$(){ return $$; },
    get activeStoreDetailId(){ return activeStoreDetailId; },
    set activeStoreDetailId(value){ activeStoreDetailId = value; },
    get closeModal(){ return closeModal; },
    get currentRank(){ return currentRank; },
    set currentRank(value){ currentRank = value; },
    get ensureRuntimeDependency(){ return ensureRuntimeDependency; },
    get escapeAttr(){ return escapeAttr; },
    get escapeHtml(){ return escapeHtml; },
    get formatRemaining(){ return formatRemaining; },
    get getPositionSafe(){ return getPositionSafe; },
    get haversineMeters(){ return haversineMeters; },
    get lastPosition(){ return lastPosition; },
    set lastPosition(value){ lastPosition = value; },
    get normalizeStoreCoordinates(){ return normalizeStoreCoordinates; },
    get openModal(){ return openModal; },
    get openStoreDetail(){ return openStoreDetail; },
    get organization(){ return organization; },
    set organization(value){ organization = value; },
    get pageSlice(){ return pageSlice; },
    get regionLabel(){ return regionLabel; },
    get renderPagination(){ return renderPagination; },
    get storeDetailCoordinateCache(){ return storeDetailCoordinateCache; },
    get storeDetailMap(){ return storeDetailMap; },
    set storeDetailMap(value){ storeDetailMap = value; },
    get territoryMap(){ return territoryMap; },
    set territoryMap(value){ territoryMap = value; }
  });

  const { captureCooldownActive, loadCaptureCooldownStatus, captureCooldownMessage, hasRecentLocalOwnership, currentUserIdSet, isMyBossStore, markStoreOwnedLocally, reconcileTakeoverOwnership, currentTakeoverVisualRemaining, takeoverModeLabel, takeoverModeFromStore, takeoverFallbackSeconds, showTakeoverUi, startTakeoverUiTicker, setTakeoverCountDisplay, renderTakeoverCount, updateTakeoverUi, syncTakeoverUi, closeTakeoverUi, isTakeoverStoreDismissed, dismissTakeoverStore, pruneDismissedTakeoverStores, dismissVisibleTakeoverChoices, dismissNearbyTakeoverCandidates, closeTakeoverChoice, takeoverChoiceCard, openTakeoverChoice, cancelTakeoverUi, pingTakeoverSession, startPresenceTracking, stopPresenceTracking, tickPresenceTracking, formatPresenceSeconds, scanPrompt, startScanner, stopScanner, extractCrewInviteToken, handleScannedQr, handleCrewInviteParam, claimByQrToken, claimByQrTokenOnce, showChallengeOutcome, claimErrorMessage, secondsFromError, handleClaimParam, extractToken, extractClaimLinkToken, resumePendingClaim } = window.BiteBossGameCapture.createGameCapture({
    get sheriffs(){ return sheriffs; },
    get $(){ return $; },
    get activeCampaignFor(){ return activeCampaignFor; },
    get activeStoreDetailId(){ return activeStoreDetailId; },
    set activeStoreDetailId(value){ activeStoreDetailId = value; },
    get applyOptimisticReclaimCompletion(){ return applyOptimisticReclaimCompletion; },
    get applyOwnerReclaimState(){ return applyOwnerReclaimState; },
    get authUser(){ return authUser; },
    set authUser(value){ authUser = value; },
    get captureCooldown(){ return captureCooldown; },
    set captureCooldown(value){ captureCooldown = value; },
    get categoryLabel(){ return categoryLabel; },
    get clearIntervalRef(){ return clearIntervalRef; },
    get clearTimeoutRef(){ return clearTimeoutRef; },
    get closeModal(){ return closeModal; },
    get config(){ return config; },
    get delayedTakeoverCloseTimer(){ return delayedTakeoverCloseTimer; },
    set delayedTakeoverCloseTimer(value){ delayedTakeoverCloseTimer = value; },
    get dismissedTakeoverStores(){ return dismissedTakeoverStores; },
    get ensureRuntimeDependency(){ return ensureRuntimeDependency; },
    get escapeAttr(){ return escapeAttr; },
    get escapeHtml(){ return escapeHtml; },
    get formatDistance(){ return formatDistance; },
    get formatRemaining(){ return formatRemaining; },
    get getCachedStoreReclaimState(){ return getCachedStoreReclaimState; },
    get getPositionSafe(){ return getPositionSafe; },
    get haversineMeters(){ return haversineMeters; },
    get hideTakeoverAd(){ return hideTakeoverAd; },
    get isManagedStoreRole(){ return isManagedStoreRole; },
    get isMyManagedStore(){ return isMyManagedStore; },
    get lastPosition(){ return lastPosition; },
    set lastPosition(value){ lastPosition = value; },
    get latestProtectionUntil(){ return latestProtectionUntil; },
    get loadAlerts(){ return loadAlerts; },
    get loadGameActivity(){ return loadGameActivity; },
    get loadHome(){ return loadHome; },
    get loadMyOrganization(){ return loadMyOrganization; },
    get loadRank(){ return loadRank; },
    get loadStores(){ return loadStores; },
    get locallyOwnedStoreIds(){ return locallyOwnedStoreIds; },
    get bossMarkMarkup(){ return bossMarkMarkup; },
    get shortPlace(){ return shortPlace; },
    get openMemberLogin(){ return openMemberLogin; },
    get openModal(){ return openModal; },
    get openStoreDetail(){ return openStoreDetail; },
    get organization(){ return organization; },
    set organization(value){ organization = value; },
    get playerSession(){ return playerSession; },
    set playerSession(value){ playerSession = value; },
    get preferredTakeoverStoreId(){ return preferredTakeoverStoreId; },
    set preferredTakeoverStoreId(value){ preferredTakeoverStoreId = value; },
    get PRESENCE_BOUNDARY_GRACE_MS(){ return PRESENCE_BOUNDARY_GRACE_MS; },
    get presenceBlockedReason(){ return presenceBlockedReason; },
    set presenceBlockedReason(value){ presenceBlockedReason = value; },
    get presenceBoundaryTargetId(){ return presenceBoundaryTargetId; },
    set presenceBoundaryTargetId(value){ presenceBoundaryTargetId = value; },
    get presenceBusy(){ return presenceBusy; },
    set presenceBusy(value){ presenceBusy = value; },
    get presenceLastInRadiusAt(){ return presenceLastInRadiusAt; },
    set presenceLastInRadiusAt(value){ presenceLastInRadiusAt = value; },
    get presenceState(){ return presenceState; },
    get presenceTimer(){ return presenceTimer; },
    set presenceTimer(value){ presenceTimer = value; },
    get previewCrewInvite(){ return previewCrewInvite; },
    get profile(){ return profile; },
    set profile(value){ profile = value; },
    get refreshOwnStoreReclaimState(){ return refreshOwnStoreReclaimState; },
    get refreshStoresForPosition(){ return refreshStoresForPosition; },
    get renderBaseStoreList(){ return renderBaseStoreList; },
    get renderStores(){ return renderStores; },
    get renderTakeoverAd(){ return renderTakeoverAd; },
    get RUNTIME(){ return RUNTIME; },
    get shareBossCard(){ return shareBossCard; },
    get showTakeoverCancelledNotice(){ return showTakeoverCancelledNotice; },
    get storeReclaimCache(){ return storeReclaimCache; },
    get storeRoleMap(){ return storeRoleMap; },
    get stores(){ return stores; },
    set stores(value){ stores = value; },
    get syncOwnerReclaimPresence(){ return syncOwnerReclaimPresence; },
    get TAKEOVER_DISMISS_RESET_DISTANCE_M(){ return TAKEOVER_DISMISS_RESET_DISTANCE_M; },
    get TAKEOVER_IDLE_STATES(){ return TAKEOVER_IDLE_STATES; },
    get takeoverCancelledLocally(){ return takeoverCancelledLocally; },
    set takeoverCancelledLocally(value){ takeoverCancelledLocally = value; },
    get takeoverCancelResetTimer(){ return takeoverCancelResetTimer; },
    set takeoverCancelResetTimer(value){ takeoverCancelResetTimer = value; },
    get takeoverChoiceOpen(){ return takeoverChoiceOpen; },
    set takeoverChoiceOpen(value){ takeoverChoiceOpen = value; },
    get takeoverLastServerAt(){ return takeoverLastServerAt; },
    set takeoverLastServerAt(value){ takeoverLastServerAt = value; },
    get takeoverRemaining(){ return takeoverRemaining; },
    set takeoverRemaining(value){ takeoverRemaining = value; },
    get takeoverRequired(){ return takeoverRequired; },
    set takeoverRequired(value){ takeoverRequired = value; },
    get takeoverUi(){ return takeoverUi; },
    set takeoverUi(value){ takeoverUi = value; },
    get takeoverUiTimer(){ return takeoverUiTimer; },
    set takeoverUiTimer(value){ takeoverUiTimer = value; },
    get toast(){ return toast; },
    get trackAdConversion(){ return trackAdConversion; },
    get updateChallengeCommand(){ return updateChallengeCommand; },
    get updateStoreDetailUserLocation(){ return updateStoreDetailUserLocation; }
  });

  const { normalizeRankPeriod, rankingPlayerName, renderRankPage, setRankItems, filterActivePlayerRankRows, crewLeaderName, hydrateCrewLeaderNames, crewMetaMarkup, syncRankPeriodVisibility, loadRank, battleCount, normalizeBattleRecord, getPlayerBattleRecord, xpRequiredForNextLevel, levelProgressFromXp } = window.BiteBossRanking.createRanking({
    get $(){ return $; },
    get $$(){ return $$; },
    get authUser(){ return authUser; },
    set authUser(value){ authUser = value; },
    get bossAvatarMarkup(){ return bossAvatarMarkup; },
    get config(){ return config; },
    get currentRank(){ return currentRank; },
    set currentRank(value){ currentRank = value; },
    get currentRankPeriod(){ return currentRankPeriod; },
    set currentRankPeriod(value){ currentRankPeriod = value; },
    get escapeAttr(){ return escapeAttr; },
    get escapeHtml(){ return escapeHtml; },
    get generateDefaultNickname(){ return generateDefaultNickname; },
    get getPositionSafe(){ return getPositionSafe; },
    get lastPosition(){ return lastPosition; },
    set lastPosition(value){ lastPosition = value; },
    get loadTerritoryMap(){ return loadTerritoryMap; },
    get organization(){ return organization; },
    set organization(value){ organization = value; },
    get organizationMembers(){ return organizationMembers; },
    set organizationMembers(value){ organizationMembers = value; },
    get pageSlice(){ return pageSlice; },
    get regionLabel(){ return regionLabel; },
    get playerSession(){ return playerSession; },
    set playerSession(value){ playerSession = value; },
    get profile(){ return profile; },
    set profile(value){ profile = value; },
    get renderPagination(){ return renderPagination; },
    get syncTerritoryMapVisibility(){ return syncTerritoryMapVisibility; },
    get canStartCrew(){ return !playerSession?.authenticated || Number(summary?.active_boss_count || 0) > 0; },
    get startCrew(){ return startCrewFromRank; }
  });

  const { renderBenefitPromo, hideBenefitPromo, adRegionKeyForStore, currentAdRegion, campaignMatchesPlacement, campaignMatchesRegion, campaignStoreProfile, campaignImageForPlacement, activeCampaignFor, storeListCampaignFor, storeListAdMarkup, bindStoreListAd, loadBanner, hideTakeoverAd, renderTakeoverAd, rememberAdAttribution, trackAdEvent, trackAdConversion } = window.BiteBossAds.createAds({
    get $(){ return $; },
    get activeBanner(){ return activeBanner; },
    set activeBanner(value){ activeBanner = value; },
    get adSessionKey(){ return adSessionKey; },
    get config(){ return config; },
    get escapeAttr(){ return escapeAttr; },
    get lastPosition(){ return lastPosition; },
    set lastPosition(value){ lastPosition = value; },
    get localStoreDistance(){ return localStoreDistance; },
    get storePage(){ return storePage; },
    set storePage(value){ storePage = value; },
    get stores(){ return stores; },
    set stores(value){ stores = value; },
    get takeoverUi(){ return takeoverUi; },
    set takeoverUi(value){ takeoverUi = value; }
  });


  function syncRuntimeShell(){
    let native = false;
    try{
      native = Boolean(window.Capacitor?.isNativePlatform?.()) ||
        (typeof window.Capacitor?.getPlatform === "function" && window.Capacitor.getPlatform() !== "web");
    }catch{}

    const standalone = !native && (
      window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
      window.navigator.standalone === true
    );

    document.documentElement.classList.toggle("native-shell", native);
    document.body?.classList.toggle("native-shell", native);
    document.documentElement.classList.toggle("pwa-standalone", standalone);
    document.body?.classList.toggle("pwa-standalone", standalone);
    return native || standalone;
  }

  const partnerBannerPhotoHydration = new Map();

  function accessTelemetrySessionKey(){
    const storageKey="biteboss-access-session-v8219";
    try{
      let value=sessionStorage.getItem(storageKey);
      if(!value){
        value=globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        sessionStorage.setItem(storageKey,value);
      }
      return String(value).slice(0,80);
    }catch{
      return `volatile-${String(authUser?.id||"guest").slice(0,36)}`;
    }
  }

  function accessTelemetryVisitorKey(){
    const storageKey="biteboss-access-visitor-v1";
    try{
      let value=localStorage.getItem(storageKey);
      if(!value){
        value=globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        localStorage.setItem(storageKey,value);
      }
      return String(value).slice(0,80);
    }catch{
      return accessTelemetrySessionKey();
    }
  }

  function accessTelemetryDevice(){
    const ua=String(navigator.userAgent || "");
    const platform=String(navigator.userAgentData?.platform || navigator.platform || "").toLowerCase();
    const mobileHint=navigator.userAgentData?.mobile === true;
    const isIpad=/iPad/i.test(ua) || (platform.includes("mac") && navigator.maxTouchPoints>1);
    const isMobile=mobileHint || /iPhone|iPod|Android.+Mobile|Mobile Safari/i.test(ua);
    const isTablet=isIpad || /Tablet|Android(?!.*Mobile)/i.test(ua);
    const deviceClass=isTablet ? "tablet" : isMobile ? "mobile" : "desktop";
    let os="other";
    if(/iPhone|iPad|iPod/i.test(ua) || isIpad) os="ios";
    else if(/Android/i.test(ua)) os="android";
    else if(/Windows/i.test(ua)) os="windows";
    else if(/CrOS/i.test(ua)) os="chromeos";
    else if(/Macintosh|Mac OS X/i.test(ua)) os="macos";
    else if(/Linux/i.test(ua)) os="linux";
    let browser="other";
    if(/SamsungBrowser/i.test(ua)) browser="samsung";
    else if(/Edg\//i.test(ua)) browser="edge";
    else if(/Firefox|FxiOS/i.test(ua)) browser="firefox";
    else if(/CriOS|Chrome\//i.test(ua)) browser="chrome";
    else if(/Safari\//i.test(ua)) browser="safari";
    return {deviceClass,os,browser};
  }


  function accessTelemetrySurface(){
    try{
      const platform=String(window.Capacitor?.getPlatform?.() || "web").toLowerCase();
      if(platform==="ios" || platform==="android") return platform;
    }catch{}
    const standalone=window.matchMedia?.("(display-mode: standalone)")?.matches===true || window.navigator.standalone===true;
    return standalone ? "pwa" : "web";
  }

  const STORE_MANAGEMENT_ROLES = new Set(["owner","manager","staff","admin","store_admin","store_owner"]);

  function isManagedStoreRole(row = {}){
    const role=String(row?.store_role || row?.admin_role || row?.my_store_role || row?.management_role || "").toLowerCase();
    return Boolean(
      row?.is_store_owner || row?.is_store_admin || row?.is_manager || row?.is_staff ||
      row?.can_manage || row?.can_manage_store || row?.is_my_store || STORE_MANAGEMENT_ROLES.has(role)
    );
  }

  function isMyManagedStore(storeOrId){
    const storeId=String(typeof storeOrId === "object" ? storeOrId?.id : storeOrId || "").trim();
    if(!storeId || !playerSession?.authenticated) return false;
    return isManagedStoreRole(storeRoleMap.get(storeId) || {});
  }

  function accessTelemetryOwnerContext(){
    const ownerStoreIds=[];
    storeRoleMap.forEach((row,storeId)=>{
      if(isManagedStoreRole(row)) ownerStoreIds.push(String(storeId));
    });
    if(!ownerStoreIds.length) return {isStoreOwner:false,tier:playerSession?.authenticated?"member":"guest"};

    const ownerStores=ownerStoreIds.map(id=>stores.find(store=>String(store?.id||"")===id)).filter(Boolean);
    void refreshProStores(ownerStoreIds);
    if(ownerStoreIds.some(isProStoreId)) return {isStoreOwner:true,tier:"pro"};
    if(ownerStores.some(store=>String(store?.partnership_status||"")==="partnered")) return {isStoreOwner:true,tier:"partner"};
    return {isStoreOwner:true,tier:"store_owner"};
  }

  function accessTelemetryPath(){
    const active=document.querySelector(".page.active");
    if(active?.id) return String(active.id).replace(/^page-/,"").slice(0,80);
    return String(location.pathname || "/").slice(0,80);
  }

  async function pingAccessTelemetry(){
    if(accessTelemetryBusy || accessTelemetryUnavailable || document.hidden || !window.sb || !authUser?.id) return;
    accessTelemetryBusy=true;
    try{
      const owner=accessTelemetryOwnerContext();
      const nickname=String(profile?.nickname || playerSession?.nickname || authUser?.user_metadata?.nickname || (playerSession?.authenticated?"회원":"게스트")).trim().slice(0,40);
      const device=accessTelemetryDevice();
      const geo=await accessTelemetryGeo();
      const {error}=await sb.rpc("biteboss_access_ping_v8224",{
        p_session_key:accessTelemetrySessionKey(),
        p_visitor_key:accessTelemetryVisitorKey(),
        p_player_user_id:playerSession?.authenticated ? (playerSession?.player_user_id || null) : null,
        p_nickname:nickname,
        p_account_kind:playerSession?.authenticated ? "member" : "guest",
        p_access_tier:owner.tier,
        p_is_store_owner:owner.isStoreOwner,
        p_surface:accessTelemetrySurface(),
        p_current_path:accessTelemetryPath(),
        p_country_code:geo.countryCode,
        p_region_code:geo.regionCode,
        p_device_class:device.deviceClass,
        p_os_family:device.os,
        p_browser_family:device.browser
      });
      if(error){
        const message=String(error?.message || error || "");
        if(/function .*biteboss_access_ping_v8224|PGRST202|42883/i.test(message)) accessTelemetryUnavailable=true;
        console.warn("BiteBoss access telemetry:",error);
      }
    }catch(error){
      console.warn("BiteBoss access telemetry:",error);
    }finally{
      accessTelemetryBusy=false;
    }
  }

  function startAccessTelemetry(){
    void pingAccessTelemetry();
    if(accessTelemetryTimer!==null) return;
    accessTelemetryTimer=window.setInterval(()=>void pingAccessTelemetry(),60*1000);
    document.addEventListener("visibilitychange",()=>{ if(!document.hidden) void pingAccessTelemetry(); });
    window.addEventListener("focus",()=>void pingAccessTelemetry(),{passive:true});
  }

  async function init(){
    syncRuntimeShell();
    syncViewportMetrics();
    bindUi();
    bindStaticUi();
    const initialTab = primaryTabFromPath(location.pathname);
    if(initialTab === "home"){
      setHomeViewportLocked(true);
    }
    // The browser puts back an old scroll position after a reload or "back"; the picture has one right place.
    if(CUTS_FIXED_LAYERS){
      window.addEventListener("scroll", () => {
        if(document.documentElement.classList.contains("home-in-page") && Math.round(window.scrollY) !== HOME_ABOVE) showHomeTop();
      }, { passive:true });
    }
    setupNativeUrlListener();
    setupPushListeners();
    updateNetworkState();

    // Home copy must be available on the first frame. Use the last confirmed
    // admin-configured value immediately, then reconcile with Supabase below.
    if(restoreCachedHomeCopy()) renderHomeCopy();

    // Paint the last successful hero immediately while auth/config load in the background.
    renderHomeSplashImage({ preferCached:true, allowEmpty:false });
    paintImmediatePartnerBanner();

    if(!window.sb){
      throw new Error(window.BITEBOSS_BOOT_ERROR || "BiteBoss could not connect to Supabase.");
    }

    await ensureUserSession();
    await restorePlayerSession();
    await syncProfileForCurrentPlayer();

    // Paint persisted member values before config/organization/network refreshes begin.
    // This makes the next-level number and bar available on the first rank frame.
    if(playerSession?.authenticated){
      const cachedMemberSummary = readCachedMemberSummary();
      if(cachedMemberSummary) paintMemberSummary(cachedMemberSummary);
      else restoreRankMeter(); // legacy cache fallback; migrated on the next successful summary refresh
    }

    // Who is looking decides which cards the first frame holds.
    ["#page-stores","#page-rank"].forEach(id => $(id)?.classList.toggle("is-guest", !playerSession?.authenticated));

    // Do not activate a deep-linked primary tab before auth/profile cache restoration.
    // In particular, #rank used to render the HTML 0 / 500 XP placeholder for one frame.
    if(["stores","rank","profile"].includes(initialTab)) openTab(initialTab, { historyMode:"replace" });

    // Only config is critical for the first location/store query.
    await loadConfig();
    const newsReady=loadPublicNews();
    const initialNewsRoute=newsRouteFromPath(location.pathname);
    if(!initialNewsRoute) void Promise.resolve(newsReady).catch(error=>console.warn("BiteBoss news:",error));
    if(initialNewsRoute){
      await newsReady;
      if(initialNewsRoute.slug) openNewsPost(initialNewsRoute.slug,{historyMode:"replace"});
      else showNewsList({historyMode:"replace"});
    }
    void Promise.allSettled([
      loadMyOrganization(),
      loadGameActivity(),
      loadCaptureCooldownStatus()
    ]);

    renderHomeSplashImage();
    renderHomeCopy();
    paintImmediatePartnerBanner();
    updateProfileUi();
    void refreshNotificationState({ registerIfGranted:true });

    const initialStoreRoute=storeRouteFromPath(location.pathname);
    if(initialStoreRoute){
      const resolvedStoreRoute=await resolveStoreRoute(initialStoreRoute);
      if(resolvedStoreRoute?.id){
        await openStoreDetail(resolvedStoreRoute.id,{historyMode:"replace",fromRoute:true});
      }
    }
    const sharedStoreId=String(new URLSearchParams(location.search).get("store") || "").trim();
    if(!initialStoreRoute && /^[0-9a-f-]{36}$/i.test(sharedStoreId)){
      history.replaceState(history.state,"",location.pathname);
      await openStoreDetail(sharedStoreId,{historyMode:"replace"});
    }

    const initialPositionPromise = getPositionSafe(false, {
      timeout:RUNTIME.initialLocationTimeoutMs,
      maximumAge:RUNTIME.initialLocationMaxAgeMs
    });

    void Promise.allSettled([
      loadHome(),
      loadAlerts(),
      loadBanner()
    ]);

    // The list does not wait for the phone to find itself: it opens first and is sorted by distance after.
    locationPending = true;
    lastPosition = await Promise.race([initialPositionPromise, new Promise(resolve => setTimeout(() => resolve(null), 300))]);
    const listedFirst = !lastPosition?.coords;
    if(listedFirst){
      await loadStores();
      lastPosition = await initialPositionPromise;
    }
    locationPending = false;
    if(lastPosition?.coords){
      gamePulseLoadedAt = 0;
      if($("#page-stores")?.classList.contains("active")) void loadGamePulse(true);
    }
    if(!listedFirst || lastPosition?.coords) await loadStores();
    else updateChallengeCommand(stores);
    startAccessTelemetry();
    if(lastPosition?.coords){
      nearbyLastRefreshPosition = lastPosition;
      nearbyLastRefreshAt = Date.now();
    }
    startNearbyLocationWatch();
    locationConsent.sync();
    if($("#page-stores")?.classList.contains("active")) void locationConsent.ask();

    // Cleanup is non-critical. Never delay app readiness for maintenance work.

    claimLinksReady = true;
    await handleClaimParam();
    if(queuedClaimToken){
      const token = queuedClaimToken;
      queuedClaimToken = "";
      await claimByQrToken(token);
    }
    await handleCrewInviteParam();
    startPresenceTracking();
    registerServiceWorker();
  }

  function setupNativeUrlListener(){
    try{
      const appPlugin = window.Capacitor?.Plugins?.App;
      if(!appPlugin?.addListener) return;

      appPlugin.addListener("appUrlOpen", async event => {
        const incoming = String(event?.url || "").trim();
        if(!incoming) return;

        const crewToken = extractCrewInviteToken(incoming);
        if(crewToken){
          pendingCrewInviteToken = crewToken;
          await previewCrewInvite(crewToken);
          return;
        }

        const claimToken = extractClaimLinkToken(incoming);
        if(!claimToken) return;
        if(claimLinksReady) await claimByQrToken(claimToken);
        else queuedClaimToken = claimToken;
      });
    }catch(error){
      console.warn("BiteBoss app URL listener:", error);
    }
  }

  function bindStaticUi(){
    const privacy = $("#privacyLink");
    const support = $("#supportLink");
    if(privacy) privacy.href = appPageHref(cfg.privacyUrl || "./privacy-policy.html?return=profile");
    if(support) support.href = appPageHref(cfg.supportUrl || "./support.html?return=profile");
    $$("[data-app-page]").forEach(link => { link.href = appPageHref(link.dataset.appPage); });

    window.addEventListener("online", updateNetworkState);
    window.addEventListener("offline", updateNetworkState);
    window.addEventListener("resize", () => { syncRuntimeShell(); syncViewportMetrics(); }, { passive:true });
    window.addEventListener("orientationchange", () => { syncRuntimeShell(); syncViewportMetrics(); }, { passive:true });
    window.visualViewport?.addEventListener("resize", syncViewportMetrics, { passive:true });

    const resume = () => {
      if(document.hidden) return;
      startNearbyLocationWatch();
      // Resume GPS capture immediately. The full foreground refresh can finish in parallel.
      startPresenceTracking();
      refreshAfterForeground().catch(error => {
        console.warn("BiteBoss foreground refresh:", error);
      });
    };

    document.addEventListener("visibilitychange", () => {
      if(document.hidden){
        stopPresenceTracking();
        stopNearbyLocationWatch();
        return;
      }
      resume();
    });
    window.addEventListener("focus", resume);
    window.addEventListener("pagehide", cleanupRuntime, { once:false });
  }

  function clearTimeoutRef(value){
    if(value !== null) clearTimeout(value);
    return null;
  }

  function clearIntervalRef(value){
    if(value !== null) clearInterval(value);
    return null;
  }

  function cleanupRuntime(){
    stopPresenceTracking();
    stopNearbyLocationWatch();
    storeSearchTimer = clearTimeoutRef(storeSearchTimer);
    takeoverUiTimer = clearIntervalRef(takeoverUiTimer);
    storeReclaimTimer = clearIntervalRef(storeReclaimTimer);
    delayedTakeoverCloseTimer = clearTimeoutRef(delayedTakeoverCloseTimer);
    takeoverCancelResetTimer = clearTimeoutRef(takeoverCancelResetTimer);
  }

  async function refreshAfterForeground(){
    if(!window.sb || document.hidden) return;
    if(foregroundRefreshPromise) return foregroundRefreshPromise;

    const now = Date.now();
    const elapsed = now - lastForegroundRefreshAt;

    // Returning from Control Center / camera can trigger visibility repeatedly.
    // Avoid re-fetching the entire app more than once every 30 seconds.
    if(elapsed < RUNTIME.foregroundRefreshMinMs){
      startPresenceTracking();
      return;
    }

    lastForegroundRefreshAt = now;
    foregroundRefreshPromise = (async () => {
      await loadConfig();
      renderHomeSplashImage();
      renderHomeCopy();
  
      const positionPromise = getPositionSafe(false, {
        timeout:RUNTIME.initialLocationTimeoutMs,
        maximumAge:RUNTIME.foregroundLocationMaxAgeMs
      });

      await Promise.all([
        loadHome(),
        loadMyOrganization(),
        loadBanner(),
        loadGameActivity(),
        refreshNotificationState({ registerIfGranted:true })
      ]);

      const nextPosition = await positionPromise;
      if(nextPosition) lastPosition = nextPosition;
      await loadStores();

      if($("#page-alerts")?.classList.contains("active")) await loadAlerts();
      if($("#page-rank")?.classList.contains("active")) await loadRank();

      startPresenceTracking();
    })();

    try{
      await foregroundRefreshPromise;
    }finally{
      foregroundRefreshPromise = null;
    }
  }

  function bindUi(){
    document.addEventListener("touchmove", blockHomeViewportScroll, { passive:false });
    document.addEventListener("wheel", blockHomeViewportScroll, { passive:false });
    window.addEventListener("popstate", async () => {
      const newsRoute=newsRouteFromPath(location.pathname);
      if(newsRoute){
        if(newsRoute.slug) openNewsPost(newsRoute.slug,{historyMode:"replace"});
        else showNewsList({historyMode:"replace"});
        return;
      }
      const storeRoute=storeRouteFromPath(location.pathname);
      if(storeRoute){
        const resolvedStoreRoute=await resolveStoreRoute(storeRoute);
        if(resolvedStoreRoute?.id){
          openStoreDetail(resolvedStoreRoute.id,{historyMode:"replace",fromRoute:true});
          return;
        }
      }
      if(activeStoreDetailId) closeModal({restoreUrl:false});
      resetPublicSeoMeta();
      openTab(primaryTabFromPath(location.pathname), { historyMode:"replace" });
    });

    $$(".nav-btn,[data-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        const tab=btn.dataset.tab;
        if(tab==="stores") closeStoreCollection();
        if(tab==="news") showNewsList({historyMode:"push"});
        else openTab(tab);
      });
    });

    $("#modalClose")?.addEventListener("click", closeModal);
    $("#modal")?.addEventListener("click", event => {
      if(event.target.id === "modal") closeModal();
    });
    $("#benefitPassClose")?.addEventListener("click", closeBenefitPassScreen);
    $("#benefitPassRetry")?.addEventListener("click", () => {
      const retryKey=activeBenefitOfferId;
      closeBenefitPassScreen({restoreFocus:false});
      if(retryKey) void createBenefitPass(retryKey);
    });
    document.addEventListener("keydown", event => {
      if(event.key !== "Escape" || event.defaultPrevented) return;
      const modal = $("#modal");
      if(modal && !modal.classList.contains("hidden")){
        event.preventDefault();
        closeModal();
        return;
      }
      if(!$("#storeMapView")?.classList.contains("hidden") && $("#storeMapClose")){
        event.preventDefault();
        $("#storeMapClose").click();
        return;
      }
      if($("#newsScreen")?.classList.contains("active")){
        event.preventDefault();
        closeNewsScreen();
        return;
      }
      if(!$("#benefitPassScreen")?.classList.contains("hidden")){
        event.preventDefault();
        closeBenefitPassScreen();
      }
    });

    $("#newsScreen")?.addEventListener("click", event=>{
      const filter=event.target.closest("[data-news-filter]");
      if(filter){ renderNewsList(filter.dataset.newsFilter || "ALL"); return; }
      const post=event.target.closest("[data-news-open]");
      if(post){
        if(post.tagName==="A" && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button!==0)) return;
        event.preventDefault();
        newsListScrollY=window.scrollY || window.pageYOffset || 0;
        openNewsPost(post.dataset.newsOpen);
      }
    });
    storeMapView = window.BiteBossMapView?.create({
      $, sb, categoryLabel, formatDistance, toast, markBenefits,
      askLocation:async () => !locationConsent.has() && locationConsent.ask({ again:true }),
      getStores:() => stores,
      getPosition:() => lastPosition,
      onFilter:() => renderStores(storeBaseRows,{resetPage:true}),
      openStore:store => openStoreDetail(store.id,{storeFallback:store}),
      mark:bossMarkMarkup,
      sheriffs,
      isMine:isMyBossStore,
      haversine:haversineMeters,
      ensureLeaflet:async () => Boolean(window.L) || await ensureRuntimeDependency("leaflet")
    }) || null;
    heroBanners = window.BiteBossHeroBanners?.create({
      sb, escape:escapeAttr, toast, showStores:showStoreCollection, openStore:id => openStoreDetail(id),
      openNews:id => { openTab("news"); openNewsPost(id); },
      isCurrent:() => Boolean($("#page-stores")?.classList.contains("active"))
    }) || null;
    void heroBanners?.load();
    $("#storeCollectionClose")?.addEventListener("click", closeStoreCollection);
    $("#scanBtn")?.addEventListener("click", scanPrompt);
    $("#storeSearchOpen")?.addEventListener("click", event => {
      const box = $("#storeSearchBox"), input = $("#storeSearch");
      const open = box?.classList.toggle("hidden") === false;
      event.currentTarget.setAttribute("aria-expanded", String(open));
      $("#page-stores")?.classList.toggle("is-searching", open);
      if(open) input?.focus();
      else if(input?.value){ input.value = ""; void searchStores(); }
    });
    $("#storeSearch")?.addEventListener("input", () => {
      clearTimeout(storeSearchTimer);
      storeSearchTimer = setTimeout(searchStores, RUNTIME.storeSearchDebounceMs);
    });
    $("#homeEditProfile")?.addEventListener("click", openProfileEditor);
    $("#homeAvatarButton")?.addEventListener("click", openProfileEditor);
    $("#profileAvatarButton")?.addEventListener("click", openProfileEditor);
    $("#profileEditBtn")?.addEventListener("click", openProfileEditor);
    $$("[data-profile-action]").forEach(button => {
      button.addEventListener("click", () => {
        const action = button.dataset.profileAction;
        if(action === "level"){
          openTab("rank");
          return;
        }
        $("#profileRecentActivitySection")?.scrollIntoView?.({ behavior:"smooth", block:"start" });
      });
    });
    $("#profileActivityAllBtn")?.addEventListener("click", openProfileActivityAll);
    $("#profileCommentAllBtn")?.addEventListener("click", () => openProfileCommentAll(1));
    $("#storesLoginBtn")?.addEventListener("click", openMemberLogin);
    $("#addStoreBtn")?.addEventListener("click", openMemberStoreForm);
    const organizationAction = (selector, handler) => {
      $(selector)?.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        handler(event);
      });
    };

    organizationAction("#createOrganizationBtn", openOrganizationCreate);
    organizationAction("#leaveOrganizationBtn", openOrganizationLeave);
    organizationAction("#inviteOrganizationMemberBtn", openOrganizationInvite);
    organizationAction("#foundIndependentOrganizationBtn", openIndependentOrganizationCreate);
    organizationAction("#organizationAvatarButton", openOrganizationAvatarEditor);

    $("#organizationInvites")?.addEventListener("click", handleOrganizationInviteAction);
    $("#organizationMemberList")?.addEventListener("click", handleOrganizationMemberAction);
    document.addEventListener("click", handlePlayerProfileOpen);

    const openCrewProfileFromRank = event => {
      const trigger = event.target.closest(".crew-rank-profile-trigger");
      if(!trigger) return;

      if(event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;

      const organizationId = String(trigger.dataset.organizationProfile || "").trim();
      if(!organizationId) return;

      event.preventDefault();
      event.stopPropagation();
      openOrganizationDetail(organizationId);
    };

    ["#rankList", "#myRankSummary", "#crewWar"].forEach(box => ["click", "keydown"].forEach(type => $(box)?.addEventListener(type, openCrewProfileFromRank)));

    const openTerritoryStoresFromRank = event => {
      const trigger = event.target.closest("[data-territory-rank]");
      if(!trigger) return;
      if(event.type === "keydown" && event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      openTerritoryRankStores(trigger);
    };
    $("#rankList")?.addEventListener("click", openTerritoryStoresFromRank);
    $("#rankList")?.addEventListener("keydown", openTerritoryStoresFromRank);

    $("#organizationPanelOpen")?.addEventListener("click", event => {
      if(event.target.closest("button,a,input,select,textarea,label,summary")) return;
      if(event.target.closest("[data-player-profile],[data-manage-member]")) return;
      if(!organization?.id) return;
      openCurrentOrganizationDetail();
    });
    $("#takeoverCancelBtn")?.addEventListener("click", cancelTakeoverUi);
    $("#challengeNextCard")?.addEventListener("click", () => {
      const storeId = String($("#challengeNextCard")?.dataset.storeId || "").trim();
      markLostSeatSeen(storeId);
      if(storeId) openStoreDetail(storeId);
    });
    $("#deleteAccountBtn")?.addEventListener("click", openDeleteAccount);
    $("#logoutBtn")?.addEventListener("click", logout);
    $("#changePinBtn")?.addEventListener("click", () => openChangePin());
    $("#locationConsentBtn")?.addEventListener("click", changeLocationConsent);
    paintLocationConsent();
    $("#blockedUsersBtn")?.addEventListener("click", () => void openBlockedUsers());
    $("#profileLoginBtn")?.addEventListener("click", () => openMemberLogin());
    $("#profileRegisterBtn")?.addEventListener("click", () => openMemberRegister());

    // Each side of the ranking keeps its own last choice.
    let playerPeriod = "week", crewView = "week";
    const showRank = async kind => {
      const byPlace = kind === "organizations" && ["local_crew", "territory"].includes(crewView);
      currentRank = byPlace ? crewView : kind;
      if(!byPlace) currentRankPeriod = normalizeRankPeriod(kind === "organizations" ? crewView : playerPeriod);
      $$("[data-rank]").forEach(item => item.classList.toggle("active", item.dataset.rank === kind));
      syncTerritoryMapVisibility();
      syncRankPeriodVisibility();
      await loadRank();
    };
    $$("[data-rank]").forEach(btn => btn.addEventListener("click", () => showRank(btn.dataset.rank || "players")));
    $$("[data-crew-view]").forEach(btn => btn.addEventListener("click", async () => {
      crewView = btn.dataset.crewView;
      // Only this view needs to know where I am.
      if(crewView === "local_crew") await locationConsent.ask({ again:true });
      void showRank("organizations");
    }));
    const openBattleStore = event => {
      const row = event.target.closest("[data-battle-store]");
      if(!row || (event.type === "keydown" && event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      openStoreDetail(row.dataset.battleStore);
    };
    $("#rankList")?.addEventListener("click", openBattleStore);
    $("#rankList")?.addEventListener("keydown", openBattleStore);
    $$("[data-rank-period]").forEach(btn => {
      btn.addEventListener("click", () => { playerPeriod = btn.dataset.rankPeriod; void showRank("players"); });
    });
  }

  function syncViewportMetrics(){
    const viewportHeight = Math.max(1, Math.round(document.documentElement.clientHeight || window.innerHeight || 1));
    document.documentElement.style.setProperty("--app-viewport-height", `${viewportHeight}px`);
  }

  function setHomeViewportLocked(locked){
    syncViewportMetrics();
    document.body.classList.toggle("home-active", locked);
    document.documentElement.classList.toggle("home-active", locked);
    document.documentElement.classList.toggle("home-in-page", locked && CUTS_FIXED_LAYERS);
    if(locked) showHomeTop();
  }

  // iPhone Safari cuts fixed layers at its clock and address bar, so there the picture lies in the page and runs past both.
  const CUTS_FIXED_LAYERS = Boolean(window.CSS?.supports?.("-webkit-touch-callout", "none")) && window.navigator.standalone !== true && !window.Capacitor?.isNativePlatform?.();
  const HOME_ABOVE = 70;
  function showHomeTop(){
    if(!document.body.classList.contains("modal-open")) window.scrollTo(0, document.documentElement.classList.contains("home-in-page") ? HOME_ABOVE : 0);
  }

  function blockHomeViewportScroll(event){
    if(!document.body.classList.contains("home-active")) return;
    if(event.target?.closest?.(".modal-card,.news-screen")) return;
    event.preventDefault();
  }

  const PRIMARY_TAB_PATHS = Object.freeze({
    home:"/",
    stores:"/stores",
    rank:"/rank",
    profile:"/profile"
  });

  function partnerStoreAutoSlug(storeId){
    return `store-${String(storeId || "").replace(/-/g,"").slice(0,8).toLowerCase()}`;
  }

  function partnerStorePath(store, seoSlug=""){
    const id=String(store?.id || "").trim();
    if(!id) return "";
    const slug=String(seoSlug || store?.seo_slug || partnerStoreAutoSlug(id)).trim().toLowerCase();
    return slug ? `/store/${encodeURIComponent(slug)}` : "";
  }

  function storeRouteFromPath(pathname=location.pathname){
    const parts=String(pathname || "").match(/^\/store\/([^/]+)(?:\/([^/?#]+))?\/?$/);
    if(!parts) return null;
    try{
      const first=decodeURIComponent(parts[1]);
      const second=parts[2] ? decodeURIComponent(parts[2]) : "";
      const legacyId=/^[0-9a-f-]{36}$/i.test(first) ? first : "";
      return legacyId ? {id:legacyId,slug:second,legacy:true} : {id:"",slug:first.toLowerCase(),legacy:false};
    }catch{return null;}
  }

  async function resolveStoreRoute(route){
    if(route?.id) return route;
    const slug=String(route?.slug || "").trim().toLowerCase();
    if(!slug) return null;
    const {data,error}=await sb.rpc("biteboss_store_resolve_slug",{p_slug:slug});
    if(error || !data?.store_id) return null;
    return {id:String(data.store_id),slug:String(data.slug || slug),legacy:false};
  }

  function syncPartnerStoreUrl(store, historyMode="push"){
    if(String(store?.partnership_status || "")!=="partnered") return;
    const path=partnerStorePath(store);
    if(!path) return;
    const current=`${location.pathname}${location.search || ""}`;
    const next=`${path}${location.search || ""}`;
    if(current===next) return;
    const method=historyMode==="replace" ? "replaceState" : "pushState";
    history[method]({...(history.state || {}),bitebossStoreId:String(store.id)}, "", next);
  }

  function resetPublicSeoMeta(){
    document.title="Bite Boss";
    const description=document.querySelector('meta[name="description"]');
    if(description) description.content="Bite Boss는 주변 매장을 발견하고 방문·도전·점령 기록과 크루 순위를 즐기는 위치 기반 게임입니다.";
    document.querySelector('link[rel="canonical"]')?.setAttribute("href",`${OFFICIAL_SITE_ORIGIN}${location.pathname}`);
    document.querySelector('meta[property="og:url"]')?.setAttribute("content",`${OFFICIAL_SITE_ORIGIN}${location.pathname}`);
  }

  function paintPartnerStoreSeoMeta(data){
    const store=data?.store || {};
    if(String(store.partnership_status || "")!=="partnered") return;
    const place=[store.city,store.district].filter(Boolean).join(" ");
    const description=[place,store.category,store.notice].filter(Boolean).join(" · ").slice(0,155) || `${store.name || "매장"}의 Bite Boss 매장 정보입니다.`;
    document.title=`${store.name || "매장"} | Bite Boss`;
    const meta=document.querySelector('meta[name="description"]');
    if(meta) meta.content=description;
    document.querySelector('meta[property="og:title"]')?.setAttribute("content",`${store.name || "매장"} | Bite Boss`);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content",description);
    const cover=(Array.isArray(data?.photos) ? data.photos : []).find(photo=>Boolean(photo?.is_cover))
      || (Array.isArray(data?.photos) ? data.photos[0] : null);
    if(cover?.image_url) document.querySelector('meta[property="og:image"]')?.setAttribute("content",String(cover.image_url));
    document.querySelector('link[rel="canonical"]')?.setAttribute("href",`${OFFICIAL_SITE_ORIGIN}${partnerStorePath(store)}`);
    document.querySelector('meta[property="og:url"]')?.setAttribute("content",`${OFFICIAL_SITE_ORIGIN}${partnerStorePath(store)}`);
  }

  function newsRouteFromPath(pathname=location.pathname){
    const path=String(pathname || "").replace(/\/+$/, "") || "/";
    if(path==="/news") return {slug:""};
    const match=path.match(/^\/news\/([^/?#]+)$/);
    if(!match) return null;
    try{ return {slug:decodeURIComponent(match[1]).trim()}; }catch{ return null; }
  }

  function newsPostPath(post){
    const slug=String(post?.slug || "").trim();
    return slug ? `/news/${encodeURIComponent(slug)}` : "/news";
  }

  function syncNewsUrl(post=null, historyMode="push"){
    const path=post ? newsPostPath(post) : "/news";
    const current=`${location.pathname}${location.search || ""}`;
    const next=`${path}${location.search || ""}`;
    if(current===next) return;
    const method=historyMode==="replace" ? "replaceState" : "pushState";
    history[method]({...(history.state || {}),bitebossNewsSlug:String(post?.slug || "")},"",next);
  }

  function paintNewsSeoMeta(post=null){
    const title=post?.title ? `${post.title} | Bite Boss` : "소식 | Bite Boss";
    const description=post?.summary || "Bite Boss의 공지와 이벤트, 업데이트를 전합니다.";
    const canonical=post ? `${location.origin}${newsPostPath(post)}` : `${location.origin}/news`;
    document.title=title;
    document.querySelector('meta[name="description"]')?.setAttribute("content",description.slice(0,155));
    document.querySelector('meta[property="og:title"]')?.setAttribute("content",title);
    document.querySelector('meta[property="og:description"]')?.setAttribute("content",description.slice(0,155));
    document.querySelector('meta[property="og:url"]')?.setAttribute("content",canonical);
    if(post?.image_url) document.querySelector('meta[property="og:image"]')?.setAttribute("content",post.image_url);
    document.querySelector('link[rel="canonical"]')?.setAttribute("href",canonical);
  }

  function primaryTabFromPath(pathname = location.pathname){
    const path = String(pathname || "/").replace(/\/+$/, "") || "/";
    if(path === "/stores") return "stores";
    if(path === "/rank") return "rank";
    if(path === "/profile") return "profile";
    return "home";
  }

  function syncPrimaryTabUrl(tab, historyMode = "push"){
    const path = PRIMARY_TAB_PATHS[tab];
    if(!path) return;
    const next = `${path}${location.search || ""}`;
    const current = `${location.pathname}${location.search || ""}`;
    if(current === next && !location.hash) return;
    const method = historyMode === "replace" ? "replaceState" : "pushState";
    history[method]({ ...(history.state || {}), bitebossTab:tab }, "", next);
  }

  function paintLocationConsent(){
    setText("#locationConsentState", locationConsent.has() ? "동의함" : "동의 안 함");
  }
  async function changeLocationConsent(){
    if(!locationConsent.has()) return void await locationConsent.ask({ again:true });
    if(!await confirm("위치 정보 이용 동의를 철회할까요?\n점령과 거리 표시를 쓸 수 없고, 저장된 위치 이용 기록이 삭제됩니다.")) return;
    toast(await locationConsent.withdraw() ? "동의를 철회했습니다." : "철회하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }

  function openTab(tab, options = {}){
    if(!tab) return;
    const isHome = tab === "home";
    storeMapView?.close();
    setHomeViewportLocked(isHome);

    // Each primary tab is a top-level screen. Never inherit scroll position from the previous screen.
    window.scrollTo({ top:0, left:0, behavior:"auto" });

    $("#newsScreen")?.classList.remove("active");
    $$(".page").forEach(page => page.classList.remove("active"));
    $(`#page-${tab}`)?.classList.add("active");
    $$(".nav-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.tab === tab));
    if(["home","stores","rank","profile"].includes(tab)){
      // Public primary screens use clean paths instead of URL fragments.
      syncPrimaryTabUrl(tab, options.historyMode || "push");
    }

    if(isHome){
      showHomeTop();
      loadHome();
      loadBanner();
    }
    if(tab === "stores") heroBanners?.seen();
    if(tab === "stores") void locationConsent.ask();
    if(tab === "stores"){
      const storeList = $("#storeList");
      if(storeList && !storeList.children.length) renderStores();
      paintImmediatePartnerBanner();
      void loadGamePulse();
    }
    if(tab === "rank"){
      // Paint synchronously from memory. Persistent storage is only a cold-start fallback.
      if(summary && Number.isFinite(Number(summary.xp))) updateRankMeter(summary.xp);
      else restoreRankMeter();
      syncTerritoryMapVisibility();
      loadRank();
    }
    if(tab === "alerts") loadAlerts();
    if(tab === "profile"){
      loadHistory();
      loadMyOrganization();
      loadGameActivity();
      loadMyCommentHistory();
    }
  }


  function readCachedPartnerBanners(){
    try{
      const parsed = JSON.parse(localStorage.getItem(PARTNER_BANNERS_CACHE_KEY) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    }catch{
      return [];
    }
  }

  function cachePartnerBanners(rows){
    try{
      if(Array.isArray(rows)) localStorage.setItem(PARTNER_BANNERS_CACHE_KEY, JSON.stringify(rows));
    }catch{}
  }

  const PARTNER_BANNER_PHOTO_CACHE_KEY = "biteboss-partner-banner-photos-v1";

  function readPartnerBannerPhotoCache(){
    try{
      const parsed=JSON.parse(localStorage.getItem(PARTNER_BANNER_PHOTO_CACHE_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    }catch{
      return {};
    }
  }

  function cachePartnerBannerPhoto(storeId,url){
    const id=String(storeId || "").trim();
    const src=String(url || "").trim();
    if(!id || !src) return;
    try{
      const cached=readPartnerBannerPhotoCache();
      cached[id]=src;
      localStorage.setItem(PARTNER_BANNER_PHOTO_CACHE_KEY,JSON.stringify(cached));
    }catch{}
  }

  function cachedPartnerBannerPhoto(storeId){
    const id=String(storeId || "").trim();
    if(!id) return "";
    return String(readPartnerBannerPhotoCache()[id] || "").trim();
  }

  function preloadPartnerBannerPhoto(url){
    const src=String(url || "").trim();
    if(!src) return;
    const image=new Image();
    image.decoding="sync";
    image.fetchPriority="high";
    image.src=src;
  }

  async function loadConfig(){
    const { data, error } = await fetchConfigRows(sb);

    if(error){
      console.warn("BiteBoss config:", error);
      guideKnown = true;
      return;
    }

    const rows = Object.fromEntries((data || []).map(row => [row.key, row.value]));
    Object.keys(config).forEach(key => {
      if(Object.prototype.hasOwnProperty.call(rows, key)) config[key] = rows[key];
    });
    Object.keys(GUIDE_DEFAULTS).forEach(key => { if(!Object.hasOwn(rows, key)) config[key] = GUIDE_DEFAULTS[key]; });
    guideKnown = true;
    try{ localStorage.setItem(GUIDE_CACHE_KEY, JSON.stringify(Object.fromEntries(Object.keys(GUIDE_DEFAULTS).map(key => [key, config[key]])))); }catch{}
    cacheHomeCopy();
    if(Array.isArray(rows.partner_banners)){
      config.partner_banners = rows.partner_banners;
      cachePartnerBanners(config.partner_banners);
      config.partner_banners.forEach(banner=>{
        const storeId=String(banner?.store_id || banner?.target_store_id || banner?.id || "").trim();
        const photoUrl=String(banner?.photo_url || banner?.store_photo_url || "").trim();
        if(storeId && photoUrl) cachePartnerBannerPhoto(storeId,photoUrl);
      });
    }

    if(Object.prototype.hasOwnProperty.call(rows, "default_profile_image_url")){
      config.default_profile_image_url = String(rows.default_profile_image_url || "").trim();
      cacheDefaultProfileImage(config.default_profile_image_url);
      void preloadDefaultProfileImage(config.default_profile_image_url);
    }

    // Canonical partner-banner payload. Older store-id entries are normalized on read.
    // compatibility source; the public renderer itself uses one payload only.
    if(!Array.isArray(config.partner_banners) || !config.partner_banners.length){
      const ids = Array.isArray(rows.partner_banner_store_ids) ? rows.partner_banner_store_ids.map(String) : [];
      const copies = rows.partner_banner_copy && typeof rows.partner_banner_copy === "object" ? rows.partner_banner_copy : {};
      const distances = rows.partner_banner_distance_km && typeof rows.partner_banner_distance_km === "object" ? rows.partner_banner_distance_km : {};
      const priorities = rows.partner_banner_priority && typeof rows.partner_banner_priority === "object" ? rows.partner_banner_priority : {};
      const legacyCandidates = stores.filter(store => ids.includes(String(store?.id || "")));
      if(legacyCandidates.length){
        config.partner_banners = legacyCandidates.map(store => ({
          id:String(store.id),
          name:String(store.name || ""),
          photo_url:String(store.photo_url || ""),
          status:String(store.status || "active"),
          latitude:Number(store.latitude),
          longitude:Number(store.longitude),
          partnership_status:String(store.partnership_status || ""),
          copy:String(copies[String(store.id)] || ""),
          distance_km:distances[String(store.id)] ?? 5,
          priority:Number(priorities[String(store.id)] || 3)
        }));
        cachePartnerBanners(config.partner_banners);
      }
    }
    gamePulseLoadedAt = 0;
    if($("#page-stores")?.classList.contains("active")) paintImmediatePartnerBanner();
    resetProStores();
    if(Array.isArray(config.partner_banners) && config.partner_banners.length){
      void refreshProStores(config.partner_banners.map(bannerStoreId)).then(changed=>{
        if(changed && $("#page-stores")?.classList.contains("active")) paintImmediatePartnerBanner();
      });
    }
  }

  function renderHomeSplashImage(options = {}){
    const image = $("#homeSplashImage");
    const promo = $("#homePromo");
    if(!image || !promo) return;

    const preferCached = Boolean(options.preferCached);
    const allowEmpty = options.allowEmpty !== false;
    let cachedUrl = "";
    try{ cachedUrl = String(localStorage.getItem(HOME_SPLASH_CACHE_KEY) || "").trim(); }catch{}

    const configuredUrl = String(config.home_splash_image_url || "").trim();
    const url = preferCached ? (cachedUrl || configuredUrl) : (configuredUrl || cachedUrl);

    if(!url){
      if(!allowEmpty) return;
      homeSplashRequestId += 1;
      image.removeAttribute("src");
      delete image.dataset.loadedUrl;
      image.classList.add("hidden");
      promo.classList.remove("has-splash");
      return;
    }

    const currentUrl = String(image.dataset.loadedUrl || image.getAttribute("src") || "").trim();
    if(currentUrl === url && !image.classList.contains("hidden")){
      promo.classList.add("has-splash");
      return;
    }

    const requestId = ++homeSplashRequestId;
    image.onload = () => {
      if(requestId !== homeSplashRequestId) return;
      image.dataset.loadedUrl = url;
      image.classList.remove("hidden");
      promo.classList.add("has-splash");
      try{ localStorage.setItem(HOME_SPLASH_CACHE_KEY, url); }catch{}
    };
    image.onerror = () => {
      if(requestId !== homeSplashRequestId) return;
      // If the configured URL failed, keep a previously cached hero when available.
      if(configuredUrl && cachedUrl && cachedUrl !== configuredUrl){
        image.src = cachedUrl;
        return;
      }
      image.classList.add("hidden");
      promo.classList.remove("has-splash");
    };

    image.classList.remove("hidden");
    image.src = url;
    if(image.complete && image.naturalWidth > 0){
      image.onload();
    }
  }


  function readCachedHomeCopy(){
    try{
      const parsed = JSON.parse(localStorage.getItem(HOME_COPY_CACHE_KEY) || "null");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    }catch{
      return null;
    }
  }

  function restoreCachedHomeCopy(){
    const cached = readCachedHomeCopy();
    if(!cached) return false;
    for(const key of ["home_hook_enabled","home_hook_text","home_primary_cta","home_secondary_cta"]){
      if(Object.prototype.hasOwnProperty.call(cached, key)) config[key] = cached[key];
    }
    return true;
  }

  function cacheHomeCopy(){
    try{
      localStorage.setItem(HOME_COPY_CACHE_KEY, JSON.stringify({
        home_hook_enabled:config.home_hook_enabled,
        home_hook_text:String(config.home_hook_text || ""),
        home_primary_cta:String(config.home_primary_cta || ""),
        home_secondary_cta:String(config.home_secondary_cta || "")
      }));
    }catch{}
  }

  function renderHomeCopy(){
    const hook = $("#homeHook");
    const primary = $("#homePrimaryCtaLabel");
    const secondary = $("#homeSecondaryCtaLabel");

    const hookText = String(config.home_hook_text || "").trim();
    const hookEnabled = configBoolean(config.home_hook_enabled, true) && Boolean(hookText);
    if(hook){
      hook.textContent = hookText;
      hook.classList.toggle("hidden", !hookEnabled);
    }

    if(primary){
      const text = String(config.home_primary_cta || "").trim();
      primary.textContent = text || "QR 스캔하기";
    }
    if(secondary){
      const text = String(config.home_secondary_cta || "").trim();
      secondary.textContent = text || "내 주변 보스 찾기";
    }
  }

  function getAdSessionKey(){
    try{
      const key = sessionStorage.getItem("biteboss-ad-session");
      if(key) return key;
      const next = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem("biteboss-ad-session", next);
      return next;
    }catch{
      return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
  }




  function clampPage(page, totalItems, pageSize){
    const pages = Math.max(1, Math.ceil(Math.max(0, Number(totalItems || 0)) / Math.max(1, Number(pageSize || 1))));
    return Math.min(pages, Math.max(1, Number(page || 1)));
  }

  function pageSlice(items, page, pageSize){
    const rows = Array.isArray(items) ? items : [];
    const safePage = clampPage(page, rows.length, pageSize);
    const start = (safePage - 1) * pageSize;
    return { page:safePage, pages:Math.max(1, Math.ceil(rows.length / pageSize)), rows:rows.slice(start, start + pageSize), start };
  }

  function renderPagination(selector, page, totalItems, pageSize, onChange){
    const nav = typeof selector === "string" ? $(selector) : selector;
    if(!nav) return;
    const total = Math.max(0, Number(totalItems || 0));
    const pages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
    const safePage = clampPage(page, total, pageSize);
    const shouldShow = pages > 1;
    nav.classList.toggle("hidden", !shouldShow);
    if(!shouldShow){ nav.innerHTML = ""; return; }
    nav.innerHTML = `
      <button type="button" class="pagination-btn" data-page-prev ${safePage <= 1 ? "disabled" : ""} aria-label="이전 페이지">이전</button>
      <span class="pagination-status" aria-live="polite"><b>${safePage}</b><span>/ ${pages}</span></span>
      <button type="button" class="pagination-btn" data-page-next ${safePage >= pages ? "disabled" : ""} aria-label="다음 페이지">다음</button>
    `;
    nav.querySelector("[data-page-prev]")?.addEventListener("click", () => onChange(Math.max(1, safePage - 1)));
    nav.querySelector("[data-page-next]")?.addEventListener("click", () => onChange(Math.min(pages, safePage + 1)));
  }

  function setRetryState(target, message, retry){
    const el = typeof target === "string" ? $(target) : target;
    if(!el) return;
    el.innerHTML = `
      <div class="app-state is-error app-state-retry">
        <span>${escapeHtml(message || "불러오지 못했습니다.")}</span>
        ${typeof retry === "function" ? '<button class="app-state-retry-btn" type="button">다시 시도</button>' : ''}
      </div>
    `;
    const button = el.querySelector(".app-state-retry-btn");
    if(button && typeof retry === "function"){
      button.addEventListener("click", async () => {
        if(button.disabled) return;
        button.disabled = true;
        button.textContent = "불러오는 중…";
        try{
          await retry();
        }catch(error){
          console.warn("BiteBoss retry:", error);
          button.disabled = false;
          button.textContent = "다시 시도";
        }
      }, { once:true });
    }
  }


  // A seat that was taken from me is shown big once; after it was opened the small card remains.
  let locationPending = false;
  let lostSeats = [];
  const LOST_SEEN_KEY = "biteboss-lost-seen";
  const lostSeatKey = seat => `${seat.store_id}:${storeBossName(stores.find(store => String(store.id) === String(seat.store_id)) || seat)}`;
  function seenLostSeats(){ try{ return JSON.parse(localStorage.getItem(LOST_SEEN_KEY) || "[]"); }catch{ return []; } }
  function markLostSeatSeen(storeId){
    const seat = lostSeats.find(item => String(item.store_id) === String(storeId));
    if(!seat) return;
    try{ localStorage.setItem(LOST_SEEN_KEY, JSON.stringify([...new Set([...seenLostSeats(), lostSeatKey(seat)])].slice(-30))); }catch{}
  }

  function updateChallengeCommand(list = stores){
    const rows = Array.isArray(list) ? list : [];
    const card = $("#challengeNextCard");
    setText("#challengeNextLabel", "다음 목표");
    const target = $("#challengeNextTarget");
    const meta = $("#challengeNextMeta");

    if(captureCooldownActive()){
      if(card){
        card.dataset.storeId = "";
        card.disabled = true;
      }
      if(target) target.textContent = "점령 대기";
      ["#challengeNextDistance","#challengeNextCrown"].forEach(id => $(id)?.classList.add("hidden"));
      if(meta){
        meta.textContent = `${formatRemaining(captureCooldown.cooldown_until)} 후 가능`;
        meta.classList.remove("hidden");
      }
      return;
    }

    const isProtected = store => new Date(latestProtectionUntil(storeRoleMap.get(String(store.id))?.protected_until, store.protected_until) || 0).getTime() > Date.now();
    const challengeableRows = rows.filter(store => !isMyBossStore(store) && !isMyManagedStore(store) && !store.is_far && !isProtected(store));
    const seen = seenLostSeats();
    const lost = playerSession?.authenticated ? lostSeats.map(seat => stores.find(store => String(store.id) === String(seat.store_id)))
      .find(store => store && (storeBossName(store) || sheriffs?.of(store)?.hunter) && !isMyBossStore(store) && !isMyManagedStore(store) && !isProtected(store) && !seen.includes(lostSeatKey({ store_id:store.id }))) : null;
    // Someone new starts with the closest seat no person holds.
    const isNew = !playerSession?.authenticated || (Number(profile?.level || 1) <= 1 && !stores.some(isMyBossStore));
    const easy = isNew && lastPosition?.coords ? challengeableRows.find(store => !storeBossName(store)) : null;
    // The list runs by distance; the card points at the first seat the player can take now.
    const winnable = playerSession?.authenticated ? challengeableRows.find(store => {
      const role = storeRoleMap.get(String(store.id)) || {};
      return !storeBossName(store) || Number(role.my_power || 0) > Number(store.boss_defense || role.boss_defense || 0);
    }) : null;
    const next = locationPending ? null : lost || easy || winnable || challengeableRows[0] || null;
    setText("#challengeNextLabel", next && next === lost ? "뺏긴 매장" : next && next === easy ? "첫 점령 추천" : "다음 목표");
    if(card){
      card.dataset.storeId = next?.id ? String(next.id) : "";
      card.disabled = !next?.id;
    }
    if(target) target.textContent = next?.name ? String(next.name) : "주변 매장 찾는 중";
    syncPulseBanner();
    if(meta){
      const boss = String(next?.current_boss_nickname || "").trim();
      const occupied = Boolean(boss && boss !== "No Boss" && boss !== "미점령");
      const distance = next && next.distance_m != null && Number.isFinite(Number(next.distance_m)) ? formatDistance(next.distance_m) : "";
      const summary = next && next === lost ? (boss ? `${boss}님이 점령` : `${sheriffs.of(next).name} BOT`) : next ? [distance ? "" : shortPlace(next), categoryLabel(next.category), occupied ? boss : sheriffs?.of(next) ? sheriffs.of(next).name : "보스 없음"].filter(Boolean).join(" · ") : "";
      meta.textContent = summary;
      meta.classList.toggle("hidden", !summary);
      $("#challengeNextCrown")?.classList.remove("hidden");
      $("#challengeNextCrown")?.classList.toggle("is-vacant", !occupied);
      const far = $("#challengeNextDistance");
      if(far){
        far.innerHTML = distance ? escapeHtml(distance).replace(/^([\d.,]+)(.*)$/, "$1<i>$2</i>") : "";
        far.classList.toggle("hidden", !distance);
      }
    }
  }

  // The markup a card was drawn with. Same markup means the card on screen stays as it is.
  const storeCardSource = new WeakMap();

  // A redrawn list keeps the pictures it already shows: the loaded <img> moves into
  // the new markup, so faces and photos never blink while the list refreshes.
  function collectLoadedImages(root){
    const loaded = new Map();
    root?.querySelectorAll("img").forEach(image => {
      if(!image.complete || !image.naturalWidth) return;
      const key = image.getAttribute("src");
      loaded.set(key, [...(loaded.get(key) || []), image]);
    });
    return loaded;
  }
  function reuseLoadedImages(root, loaded){
    if(!loaded.size) return;
    root.querySelectorAll("img").forEach(image => {
      const kept = loaded.get(image.getAttribute("src"))?.shift();
      if(!kept || kept === image) return;
      [...kept.attributes].forEach(({name}) => { if(!image.hasAttribute(name)) kept.removeAttribute(name); });
      [...image.attributes].forEach(({name,value}) => { if(kept.getAttribute(name) !== value) kept.setAttribute(name, value); });
      image.replaceWith(kept);
    });
  }

  function bindStoreCard(card){
    if(!card || card.dataset.bound === "1") return;
    card.dataset.bound = "1";
    const open = () => openStoreDetail(card.dataset.storeDetail, { storeFallback:storeViewRows.find(store => String(store.id) === card.dataset.storeDetail) || null });
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
      if(event.key === "Enter" || event.key === " "){
        event.preventDefault();
        open();
      }
    });
  }

  // Returns false only when the list itself changed (other stores or another order).
  function patchVisibleStoreCards(rows){
    const box = $("#storeList");
    if(!box) return false;
    const cards = [...box.querySelectorAll("[data-store-detail]")];
    if(cards.length !== rows.length || rows.some((store,index) => cards[index].dataset.storeDetail !== String(store?.id || ""))) return false;

    rows.forEach((store,index) => {
      const card = cards[index], html = storeCard(store).trim();
      if(storeCardSource.get(card) === html) return;
      const template = document.createElement("template");
      template.innerHTML = html;
      const next = template.content.firstElementChild;
      if(!next) return;
      const loaded = collectLoadedImages(card);
      storeCardSource.set(next, html);
      card.replaceWith(next);
      reuseLoadedImages(next, loaded);
      bindStoreCard(next);
    });
    return true;
  }

  function storeListEmptyMessage(){
    if(storeMapView?.isFiltered() && storeBaseRows.length) return "조건에 맞는 매장이 없습니다.";
    if(String($("#storeSearch")?.value || "").trim()) return "검색 결과가 없습니다.";
    return "주변에 등록된 매장이 없습니다.";
  }

  function renderStores(list = stores, options = {}){
    const box = $("#storeList");
    if(!box) return;

    storeBaseRows = Array.isArray(list) ? list : [];
    // Far stores belong to the map and to the filters that ask for them, not to the list around me.
    const listed = storeMapView?.showsFar() ? storeBaseRows : storeBaseRows.filter(store => !store.is_far);
    storeViewRows = storeMapView ? storeMapView.apply(listed) : listed;
    storeMapView?.refresh();
    if(options.resetPage) storePage = 1;
    const view = pageSlice(storeViewRows, storePage, STORE_PAGE_SIZE);
    storePage = view.page;

    const canPatch = options.patch === true && box.children.length > 0;
    if(!canPatch || !patchVisibleStoreCards(view.rows)){
      const cards=view.rows.map(store => storeCard(store).trim()), sources=[...cards];
      const listCampaign=storeListCampaignFor(storePage);
      if(listCampaign && cards.length > 8) cards.splice(8,0,storeListAdMarkup(listCampaign));
      const loaded = collectLoadedImages(box);
      box.innerHTML = cards.join("") || (storesLoaded ? `<div class="app-state">${storeListEmptyMessage()}</div>`
        : `<div class="store-skeleton" role="status" aria-label="매장을 불러오는 중">${"<i></i>".repeat(6)}</div>`);
      reuseLoadedImages(box, loaded);
      box.querySelectorAll("[data-store-detail]").forEach((card,index) => { storeCardSource.set(card, sources[index]); bindStoreCard(card); });
      bindStoreListAd(listCampaign);
    }else{
      const listCampaign=storeListCampaignFor(storePage);
      const existingAd=box.querySelector("[data-store-list-ad]");
      if(listCampaign && !existingAd){
        const cards=[...box.querySelectorAll("[data-store-detail]")];
        const after=cards[7];
        if(after) after.insertAdjacentHTML("afterend",storeListAdMarkup(listCampaign));
      }else if(!listCampaign && existingAd){
        existingAd.remove();
      }else if(listCampaign && existingAd && String(existingAd.dataset.storeListAd)!==String(listCampaign.id)){
        existingAd.outerHTML=storeListAdMarkup(listCampaign);
      }
      bindStoreListAd(listCampaign);
    }

    updateChallengeCommand(storeBaseRows);
    void sheriffs?.sync().then(changed => { if(changed) renderStores(storeBaseRows, { patch:true }); });
    renderPagination("#storePagination", storePage, storeViewRows.length, STORE_PAGE_SIZE, nextPage => {
      storePage = nextPage;
      renderStores(storeBaseRows);
      $("#page-stores")?.scrollTo?.({ top:0, behavior:"smooth" });
      window.scrollTo({ top:0, behavior:"smooth" });
    });

    ["#page-stores","#page-rank"].forEach(id => $(id)?.classList.toggle("is-guest", !playerSession?.authenticated));
    const loginNotice = $("#storesLoginNotice");
    const guestNeedsLogin = !playerSession?.authenticated;
    loginNotice?.classList.toggle("hidden", !guestNeedsLogin);
  }


  const occupiedAvatarPreloads = new Set();
  function preloadOccupiedAvatar(url){
    const src = String(url || "").trim();
    if(!src || occupiedAvatarPreloads.has(src)) return;
    occupiedAvatarPreloads.add(src);
    const image = new Image();
    image.decoding = "async";
    image.fetchPriority = "high";
    image.src = src;
  }

  const CROWN_SVG = '<svg viewBox="2 2 20 20" aria-hidden="true"><path d="M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"/></svg>';

  // Empty stores show what kind of place they are.
  const KIND_OF = Object.freeze({ cafe:"cup", dessert:"cup", bakery:"cup", pub:"beer" });
  const KIND_SVG = Object.freeze({
    food:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5v17M4.2 3.5V8a2.8 2.8 0 0 0 5.6 0V3.5M17 20.5v-17c-2.4 1-3.5 3.6-3.5 7.5 0 1.7 1 2.5 3.5 2.5"/></svg>',
    cup:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9h12v6a4.5 4.5 0 0 1-4.5 4.5H9A4.5 4.5 0 0 1 4.5 15zM16.5 10.5h1.3a2.5 2.5 0 0 1 0 5h-1.5M8 3.5v2.3M12.5 3.5v2.3"/></svg>',
    beer:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8.5h10.5v12H5zM15.5 11h2a1.8 1.8 0 0 1 1.8 1.8v3a1.8 1.8 0 0 1-1.8 1.8h-2M8.5 12v5M12 12v5M5 8.5a2.5 2.5 0 0 1 2-4 3.5 3.5 0 0 1 6-.3 2.5 2.5 0 0 1 2.5 4.3"/></svg>'
  });

  // "경기 고양시 일산동구" reads as "일산동구", "경기 파주시" as "파주시".
  function shortPlace(store){
    return String(store?.district || "").trim().split(/\s+/).pop() || String(store?.city || "").trim();
  }

  // How busy the store usually is, hour by hour. Hidden until enough members have visited.
  function storeBusyMarkup(busy, info){
    const tool = window.BiteBossStoreProfile;
    const parts = busy?.scope === "owner" && busy.parts?.length === tool?.BUSY_PARTS.length && busy.parts.every(level => [0,1,2].includes(level)) ? busy.parts : null;
    // Only what the store said or its own visits: another store's visitors say nothing about this one.
    const levels = parts ? tool.busyHours(parts) : busy?.scope === "store" && Array.isArray(busy?.levels) && busy.levels.length === 24 ? busy.levels.map(value => Math.max(0, Math.min(100, Number(value) || 0))) : null;
    if(!levels) return "";
    const minutes = value => { const [h,m] = String(value || "").split(":").map(Number); return h * 60 + m; };
    const start = info.open ? minutes(info.open) : 0, end = info.close ? minutes(info.close) : 0;
    const known = !info.open24 && info.open && info.close;
    const pause = info.breakStart && info.breakEnd ? [minutes(info.breakStart), minutes(info.breakEnd)] : null;
    const inBreak = hour => Boolean(pause) && hour * 60 >= pause[0] && hour * 60 + 60 <= pause[1];
    const isOpen = hour => !inBreak(hour) && (!known || (end <= start ? hour * 60 + 59 >= start || hour * 60 < end : hour * 60 + 59 >= start && hour * 60 < end));
    const now = Number(new Intl.DateTimeFormat("en-GB",{hour:"2-digit",hourCycle:"h23",timeZone:"Asia/Seoul"}).format(new Date()));
    const shown = levels.map((value,hour) => isOpen(hour) ? value : 0);
    const peak = shown.indexOf(Math.max(...shown));
    if(!shown[peak]) return "";
    const status = String(info.status || "").split(" · ")[0];
    const closed = info.closedToday || /^(영업 전|영업 종료|브레이크)/.test(status);
    const level = parts ? parts[tool.busyPartOf(now)] ?? 0 : shown[now] >= 80 ? 2 : shown[now] >= 40 ? 1 : 0;
    const state = info.closedToday ? "오늘 휴무" : closed ? status : ["여유","보통","혼잡"][level];
    // The store named parts of the day, so its answer is those parts with their hours; its own visits name one hour.
    const openParts = parts ? tool.BUSY_PARTS.map((part,at) => ({ ...part, level:parts[at], open:Array.from({length:part.to - part.from},(_,i) => (part.from + i) % 24).some(isOpen) })).filter(part => part.open) : [];
    const high = Math.max(...openParts.map(part => part.level)), busiest = openParts.filter(part => part.level === high);
    const when = !parts ? `${peak < 12 ? "오전" : "오후"} ${peak % 12 || 12}시` : busiest.length === openParts.length ? "하루 종일 비슷함" : busiest.map(part => `${part.label} ${part.from}–${part.to % 24 || 24}시`).join(" · ");
    return `
          <section class="store-detail-section store-busy">
            <div class="store-busy-head"><h4>혼잡 시간대</h4><span${!closed && level === 2 ? ' class="is-high"' : ""}>${escapeHtml(state)}</span></div>
            <p>${when}</p>
            ${tool.busyChart(shown)}
            <small>${parts ? "매장 제공" : "최근 90일 회원 방문 기준"}</small>
          </section>`;
  }

  // A banner can open a set of stores. It takes the place of the list until it is closed.
  let storeCollection = null, heroBanners = null;
  function showStoreCollection(title, rows){
    const at = lastPosition?.coords;
    storeCollection = rows.map(store => ({ ...store, distance_m:at && store.latitude != null && store.longitude != null
      ? Math.round(haversineMeters(at.latitude, at.longitude, Number(store.latitude), Number(store.longitude))) : null }));
    if(at) storeCollection.sort((a,b) => (a.distance_m ?? Infinity) - (b.distance_m ?? Infinity));
    setText("#storeCollectionTitle", title);
    setText("#storeCollectionCount", `${rows.length}곳`);
    $("#storeCollection")?.classList.remove("hidden");
    $("#page-stores")?.classList.add("is-collection");
    renderStores(storeCollection, { resetPage:true });
    window.scrollTo({ top:0 });
    $("#storeCollectionTitle")?.focus({ preventScroll:true });
  }
  function closeStoreCollection(){
    if(!storeCollection) return;
    storeCollection = null;
    $("#storeCollection")?.classList.add("hidden");
    $("#page-stores")?.classList.remove("is-collection");
    renderStores(stores, { resetPage:true });
    heroBanners?.seen();
  }

  // Sheriffs live in their own records. Null when the file or the feature is absent.
  const storePasses = window.BiteBossStorePasses?.create({ sb:window.sb, getStores:() => stores, haversine:haversineMeters });

  const sheriffs = window.BiteBossSheriff?.create({
    sb:{ rpc:(...args) => sb.rpc(...args) },
    near:() => lastPosition?.coords ? [lastPosition.coords.latitude, lastPosition.coords.longitude] : null,
    isHeld:store => Boolean(storeBossName(store) || store?.current_boss_user_id || store?.boss_user_id)
  }) || null;

  function storeBossName(store){
    const name = String(store?.current_boss_nickname || store?.boss_nickname || "").trim();
    return name === "No Boss" || name === "미점령" ? "" : name;
  }

  function bossFaceMarkup(url){
    preloadOccupiedAvatar(url);
    return `<img class="boss-mark-face" src="${escapeAttr(url)}" alt="" loading="eager" decoding="sync" />`;
  }

  // One sign for "taken" everywhere: black crown = taken, red crown = mine, dashed = empty.
  function bossMarkMarkup(store){
    const boss = storeBossName(store);
    const taken = Boolean(boss || store?.current_boss_user_id || store?.boss_user_id);
    const bot = taken ? null : sheriffs?.of(store);
    if(bot) return `<span class="boss-mark is-sheriff${bot.hunter ? " is-hunter" : ""}" aria-hidden="true"><i>${window.BiteBossSheriff.iconOf(bot)}</i></span>`;
    if(!taken) return `<span class="boss-mark is-empty" aria-hidden="true"><i>${KIND_SVG[KIND_OF[store?.category] || "food"]}</i></span>`;
    const face = String(store?.current_boss_avatar_url || store?.boss_avatar_url || "").trim();
    return `<span class="boss-mark${isMyBossStore(store) ? " is-mine" : ""}${face ? " has-face" : ""}" aria-hidden="true">${face ? bossFaceMarkup(face) : ""}<i>${CROWN_SVG}</i></span>`;
  }

  function bossAvatarMarkup(avatarUrl, nickname, className = "boss-avatar"){
    const customUrl = String(avatarUrl || "").trim();
    const defaultUrl = defaultProfileImageUrl();
    const url = customUrl || defaultUrl;
    const name = String(nickname || "보스").trim();
    if(url){
      // User avatars are small and repeatedly reused across ranking/profile/activity views.
      // Preload every avatar once and avoid lazy-load flashes when lists rerender or scroll.
      preloadOccupiedAvatar(url);
      const criticalAvatar = !customUrl || /(?:arena-boss-avatar|boss-focus-avatar|my-rank-avatar)/.test(String(className));
      const priority = criticalAvatar ? ` fetchpriority="high"` : "";
      return `<img class="${escapeAttr(className)}" src="${escapeAttr(url)}" alt="${escapeAttr(name)} 프로필" loading="eager"${priority} decoding="async" />`;
    }
    return `<span class="${escapeAttr(className)} boss-avatar-fallback" aria-hidden="true">${escapeHtml(Array.from(name)[0] || "B")}</span>`;
  }


  function storeCard(store){
    const roleState = storeRoleMap.get(String(store.id)) || {};
    const managedByMe = isMyManagedStore(store);
    const ownedByMe = isMyBossStore(store);
    const protectionUntil = latestProtectionUntil(roleState.protected_until, store.protected_until);
    const protectedNow = Boolean(protectionUntil && new Date(protectionUntil).getTime() > Date.now());

    const boss = String(store.current_boss_nickname || "").trim();
    const bossExists = Boolean(boss && boss !== "No Boss" && boss !== "미점령");

    const distance = Number.isFinite(Number(store.distance_m)) ? formatDistance(store.distance_m) : "";
    const place = shortPlace(store);
    const protectionSummary = protectedNow ? "보호 중" : "";
    // One fact per line: who holds it, or what kind of place it is.
    const sheriff = bossExists ? null : sheriffs?.of(store);
    const openState = String(storeBusinessInfo(store.hours).status || "").split(" · ")[0];
    const closedNow = ["영업 종료", "영업 전", "오늘 휴무", "브레이크 타임"].includes(openState) ? openState : "";
    const details = [bossExists || sheriff ? "" : categoryLabel(store.category), protectionSummary, closedNow].filter(Boolean).join(" · ");
    const isPartner = String(store.partnership_status || "unclaimed") === "partnered";
    const presence = presenceState.get(String(store.id));
    const requiredSeconds = Math.max(30, Number(presence?.required_seconds || config.gps_dwell_seconds || 30));
    const remainingSeconds = Math.max(0, Number(presence?.remaining_seconds ?? requiredSeconds));

    // Two lines per store: name, then who holds it. Countdowns, distances left and
    // the QR button belong to the store sheet; only a running capture shows here.
    const capturing = ["tracking","grace"].includes(String(presence?.status || ""));

    const badges = [
      Boolean(store.has_benefit || Number(store.active_offer_count || 0) > 0) ? {label:"혜택", cls:"benefit"} : isPartner ? {label:"제휴", cls:"partner"} : null
    ].filter(Boolean);


    const cardMode = takeoverModeFromStore(store);
    return `
      <article class="store-card store-card-open challenge-card mode-${escapeAttr(cardMode)} ${isPartner ? "is-partner-store" : ""}" data-store-detail="${escapeAttr(store.id)}" role="button" tabindex="0" aria-label="${escapeAttr(store.name)}, ${bossExists ? `보스 ${escapeAttr(boss)}` : sheriff ? escapeAttr(sheriff.name) : "보스 없음"}">
        <div class="store-card-main">
          ${bossMarkMarkup(store)}
          <div class="store-card-copy">
            <div class="store-card-title-row">
              <strong class="store-card-name">${escapeHtml(store.name)}</strong>
              ${badges.length ? `<div class="store-status-tags">${badges.map(tag => `<span class="store-status-tag ${tag.cls}">${tag.label}</span>`).join("")}</div>` : ""}
            </div>
            ${sheriff ? `<div class="store-card-meta">${window.BiteBossSheriff.nameHtml(escapeHtml(sheriff.name))}${closedNow ? ` · ${closedNow}` : ""}</div>` : details || bossExists ? `<div class="store-card-meta">${bossExists ? `<b class="store-card-boss${ownedByMe ? " is-mine" : ""}">${managedByMe ? "내 매장" : ownedByMe ? "내 점령지" : escapeHtml(boss)}</b>${details ? " · " : ""}` : ""}${escapeHtml(details)}</div>` : ""}
          </div>
        </div>
        <div class="store-card-side">${capturing ? `<b class="is-live" aria-live="polite">${formatPresenceSeconds(remainingSeconds)}</b>` : `<b>${escapeHtml(distance || place)}</b>`}</div>
      </article>
    `;
  }


  const storeDetailCoordinateCache = new Map();


  const STORE_DETAIL_CACHE_TTL_MS = 2 * 60 * 1000;
  const storeDetailMemoryCache = new Map();

  function readCachedStoreDetail(storeId){
    const key=String(storeId || "").trim();
    const cached=storeDetailMemoryCache.get(key);
    if(!cached) return null;
    const age=Date.now()-cached.savedAt;
    if(!Number.isFinite(age) || age<0 || age>STORE_DETAIL_CACHE_TTL_MS){
      storeDetailMemoryCache.delete(key);
      return null;
    }
    return cached.data;
  }

  function cacheStoreDetail(storeId,data){
    const key=String(storeId || "").trim();
    if(!key || !data?.store) return;
    storeDetailMemoryCache.set(key,{savedAt:Date.now(),data});
    if(storeDetailMemoryCache.size>12){
      const oldest=[...storeDetailMemoryCache.entries()].sort((a,b)=>a[1].savedAt-b[1].savedAt)[0];
      if(oldest) storeDetailMemoryCache.delete(oldest[0]);
    }
  }

  function preloadStoreDetailPhotos(data){
    (Array.isArray(data?.photos) ? data.photos : []).slice(0,2).forEach((photo,index)=>{
      const src=String(photo?.image_url || "").trim();
      if(!src) return;
      const image=new Image();
      image.decoding=index===0 ? "sync" : "async";
      image.fetchPriority=index===0 ? "high" : "auto";
      image.src=src;
    });
  }

  // Count at most one authenticated account per partnered store per Korean calendar day.
  // Analytics must never block the store detail or game.
  const detailAnalyticsInFlight = new Set();
  async function trackStoreDetailDay(store){
    if(!store?.id || store.partnership_status !== "partnered") return;
    const key=String(store.id);
    if(detailAnalyticsInFlight.has(key)) return;
    detailAnalyticsInFlight.add(key);
    try{
      await sb.rpc("biteboss_track_store_detail_v840",{p_store_id:store.id});
    }catch{} finally{ detailAnalyticsInFlight.delete(key); }
  }

  async function openStoreDetail(storeId, options = {}){
    const cached=stores.find(store=>String(store.id)===String(storeId))
      || (options?.storeFallback && String(options.storeFallback.id)===String(storeId) ? options.storeFallback : null);
    const cachedDetail=readCachedStoreDetail(storeId);
    if(cachedDetail){
      activeStoreDetailId=String(storeId);
      if(options?.preserveModal!==true) openModal("","",{type:"store-detail"});
      renderStoreDetail(cachedDetail,options);
      if(options?.preserveModal!==true) void trackStoreDetailDay(cachedDetail.store);
      preloadStoreDetailPhotos(cachedDetail);
      return;
    }
    if(options?.preserveModal!==true){
      openModal("",`<div class="app-state">매장 정보를 불러오는 중…</div>`,{type:"store-detail"});
    }
    try{
      const detailPromise=sb.rpc("biteboss_store_detail",{p_store_id:storeId});
      const statusPromise=sb.rpc("biteboss_my_store_status",{p_store_id:storeId});
      const orgPromise=sb.rpc("biteboss_store_organization_status",{p_store_id:storeId});
      const offerPromise=sb.rpc("biteboss_store_offer_access",{p_store_id:storeId});
      const videoPromise=sb.rpc("biteboss_store_video",{p_store_id:storeId});
      const seoPromise=sb.rpc("biteboss_store_seo_settings",{p_store_id:storeId});
      const planPromise=refreshProStores([storeId]).then(()=>({data:{ok:true,plan:publicStorePlan(storeId)},error:null}),()=>({data:{ok:true,plan:publicStorePlan(storeId)},error:null}));
      const socialPromise=sb.from("biteboss_stores").select("website_url,instagram_url,youtube_url,tiktok_url,naver_blog_url").eq("id",storeId).single();
      const waitGameKind=window.BiteBossWaitGame?.pick(config,storeId)||"";
      const secondaryPromise=Promise.all([
        playerSession?.authenticated && options?.showStoreManagerCard!==false
          ? sb.rpc("biteboss_partner_request_status",{p_store_id:storeId})
          : Promise.resolve({data:null,error:null}),
        sb.rpc("biteboss_store_public_growth_v63",{p_store_id:storeId,p_days:30}),
        sb.rpc("biteboss_store_game_board_v631",{p_store_id:storeId}),
        sb.rpc("biteboss_store_history_v71",{p_store_id:storeId,p_limit:50}),
        sheriffs?.logOf(storeId) || [],
        waitGameKind ? Promise.resolve(sb.rpc("biteboss_wait_game_top_v1033",{p_store_id:storeId,p_game:waitGameKind})).catch(error=>({error})) : null,
        Promise.resolve(sb.rpc("biteboss_store_busy_v1032",{p_store_id:storeId})).catch(error=>({error})),
        sheriffs?.patrolsOf(storeId) || []
      ]);
      const profilePromise=Promise.resolve(sb.rpc("biteboss_store_profile_v109",{p_store_id:storeId})).catch(error=>({error}));
      const [detailResult,statusResult,orgResult,offerResult,videoResult,seoResult,planResult,socialResult]=await Promise.all([
        detailPromise,statusPromise,orgPromise,offerPromise,videoPromise,seoPromise,planPromise,socialPromise
      ]);
      if(detailResult.error) throw detailResult.error;
      if(!detailResult.data?.store) throw new Error("STORE_NOT_FOUND");
      if(statusResult.error) console.warn("BiteBoss store battle status:",statusResult.error);
      if(orgResult.error) console.warn("BiteBoss store organization status:",orgResult.error);
      if(offerResult.error) console.warn("BiteBoss store offer access:",offerResult.error);

      const data=detailResult.data;
      preloadStoreDetailPhotos(data);
      data.game=statusResult.error ? null : (statusResult.data || null);
      data.organization=orgResult.error ? null : (orgResult.data || null);
      data.offerAccess=offerResult.error ? null : (offerResult.data || null);
      data.video=videoResult?.error ? null : (videoResult.data || null);
      data.seo=seoResult?.error ? null : (seoResult.data || null);
      data.plan=planResult?.error ? null : (planResult.data || null);
      if(!socialResult?.error && socialResult?.data) data.store={...(data.store || {}),...socialResult.data};
      const profileResult=await profilePromise;
      data.profile=profileResult?.error ? null : (profileResult?.data || null);
      data.partnerRequest=null; data.publicGrowth=null; data.arena=null; data.history=[];
      const cachedReclaim=getCachedStoreReclaimState(storeId);
      data.reclaim=cachedReclaim?.data || deriveOptimisticStoreReclaimState([],String(data.game?.my_role||"visitor")==="boss");
      if(cached && !formatDistance(data.store.distance_m) && formatDistance(cached.distance_m)){
        data.store.distance_m=Number(cached.distance_m);
      }
      data.listed_boss={ name:storeBossName(cached), avatar:String(cached?.current_boss_avatar_url || "") };
      const directCoords=cacheStoreCoordinates(String(storeId),data.store)
        || cacheStoreCoordinates(String(storeId),cached)
        || storeDetailCoordinateCache.get(String(storeId)) || null;
      if(directCoords){
        data.store.latitude=directCoords.latitude;
        data.store.longitude=directCoords.longitude;
      }
      cacheStoreDetail(storeId,data);
      activeStoreDetailId=String(storeId);
      renderStoreDetail(data,options);
      if(options?.preserveModal!==true) void trackStoreDetailDay(data.store);
      if(!directCoords){
        void resolveStoreDetailCoordinates(data.store,cached).then(()=>{
          cacheStoreDetail(storeId,data);
          if(activeStoreDetailId===String(storeId)) renderStoreDetail(data,options);
        });
      }
      void secondaryPromise.then(([partnerRequestResult,growthResult,arenaResult,historyResult,hunterLog,gameTopResult,busyResult,patrols])=>{
        data.patrols=Array.isArray(patrols) ? patrols : [];
        data.hunterLog=Array.isArray(hunterLog) ? hunterLog : [];
        data.busy=busyResult?.error ? null : (busyResult?.data||null);
        data.gameTop=gameTopResult?.error || !gameTopResult?.data?.name ? null : {...gameTopResult.data,game:window.BiteBossWaitGame.LABELS[waitGameKind]};
        data.partnerRequest=partnerRequestResult?.error ? null : (partnerRequestResult?.data||null);
        data.publicGrowth=growthResult?.error ? null : (growthResult?.data||null);
        data.arena=arenaResult?.error ? null : (arenaResult?.data||null);
        data.history=historyResult?.error || !Array.isArray(historyResult?.data) ? [] : historyResult.data;
        const reclaimCache=getCachedStoreReclaimState(storeId);
        data.reclaim=reclaimCache?.data || deriveOptimisticStoreReclaimState(data.history,String(data.game?.my_role||"visitor")==="boss");
        cacheStoreDetail(storeId,data);
        if(activeStoreDetailId===String(storeId)) renderStoreDetail(data,options);
      }).catch(error=>console.warn("BiteBoss store detail secondary:",error));
      if(playerSession?.authenticated && String(data.game?.my_role||"visitor")==="boss" && !cachedReclaim?.fresh){
        void refreshOwnStoreReclaimState(storeId);
      }
    }catch(error){
      console.warn("BiteBoss store detail:",error);
      setRetryState($("#modalBody"),"매장 정보를 불러오지 못했습니다.",async()=>openStoreDetail(storeId,options));
    }
  }

  function getCachedStoreReclaimState(storeId){
    const key = String(storeId || "").trim();
    if(!key) return null;
    const entry = storeReclaimCache.get(key);
    if(!entry?.data) return null;
    const age = Date.now() - Number(entry.fetchedAt || 0);
    return { data:entry.data, fresh:Number.isFinite(age) && age >= 0 && age < STORE_RECLAIM_CACHE_TTL_MS };
  }

  function deriveOptimisticStoreReclaimState(history = [], isBoss = false){
    if(!isBoss || !Array.isArray(history)) return null;
    const current = history.find(row => row && !row.ended_at && row.started_at);
    if(!current?.started_at) return null;

    const startedAtMs = new Date(current.started_at).getTime();
    if(!Number.isFinite(startedAtMs)) return null;

    const cooldownMinutes = Math.max(1, Number(config.reclaim_cooldown_minutes || 1440));
    const availableAtMs = startedAtMs + cooldownMinutes * 60 * 1000;
    const remainingSeconds = Math.max(0, Math.ceil((availableAtMs - Date.now()) / 1000));

    return {
      is_boss:true,
      available_at:new Date(availableAtMs).toISOString(),
      remaining_seconds:remainingSeconds,
      eligible:remainingSeconds <= 0,
      optimistic:true
    };
  }

  async function refreshOwnStoreReclaimState(storeId){
    const key = String(storeId || "").trim();
    if(!key || !playerSession?.authenticated) return null;

    let request = storeReclaimInflight.get(key);
    if(!request){
      request = sb.rpc("biteboss_own_store_reclaim_state_v7546", { p_store_id:storeId })
        .then(result => {
          if(result?.error) throw result.error;
          const data = result?.data || null;
          storeReclaimCache.set(key, { data, fetchedAt:Date.now() });
          return data;
        })
        .catch(error => {
          if(!String(error?.message || "").includes("biteboss_own_store_reclaim_state_v7546")){
            console.warn("BiteBoss reclaim state:", error);
          }
          return null;
        })
        .finally(() => storeReclaimInflight.delete(key));
      storeReclaimInflight.set(key, request);
    }

    const data = await request;
    if(data && activeStoreDetailId === key && !$("#modal")?.classList.contains("hidden")){
      applyOwnerReclaimState(data);
    }
    return data;
  }

  function applyOwnerReclaimState(reclaim = {}){
    const card = $(".owner-store-reclaim");
    if(!card) return;
    // Reclaim timing is store-specific information and stays visible even
    // while the player-wide capture cooldown blocks new capture actions.
    card.classList.remove("hidden");
    const label = card.querySelector("span");
    const value = card.querySelector("strong");
    const note = card.querySelector("small");
    const availableAt = reclaim?.is_boss ? String(reclaim.available_at || "").trim() : "";

    card.classList.toggle("is-unavailable", !availableAt);
    if(label) label.textContent = "점령 연장";
    if(value){
      value.id = availableAt ? "ownerReclaimCountdown" : "";
      if(availableAt){
        value.dataset.reclaimAt = availableAt;
        value.textContent = formatOwnStoreReclaim(availableAt);
      }else{
        delete value.dataset.reclaimAt;
        value.textContent = "확인 불가";
      }
    }
    if(note){
      note.textContent = availableAt
        ? (reclaim?.eligible ? "방문 시 연장" : "이후 방문 시 연장")
        : "점령 상태 확인 불가";
    }
    startOwnerReclaimCountdown();
  }

  function syncOwnerReclaimPresence(storeId, state = {}){
    if(String(activeStoreDetailId || "") !== String(storeId || "")) return;
    const card = $(".owner-store-reclaim");
    if(!card) return;
    if(captureCooldownActive()){
      card.classList.remove("hidden");
      startOwnerReclaimCountdown();
      return;
    }
    card.classList.remove("hidden");
    const label = card.querySelector("span");
    const value = card.querySelector("strong");
    const note = card.querySelector("small");
    if(!value) return;

    const status = String(state?.status || "");
    const radius = Math.max(1, Number(config.gps_radius_m || 50));
    const remaining = Math.max(0, Number(state?.remaining_seconds ?? config.gps_dwell_seconds ?? 30));

    if((status === "tracking" || status === "grace") && String(state?.mode || "") === "reclaim"){
      if(label) label.textContent = "연장 확인";
      value.textContent = formatPresenceSeconds(remaining);
      delete value.dataset.reclaimAt;
      if(note) note.textContent = "이 자리에 머물러 주세요.";
      card.classList.remove("is-unavailable");
      return;
    }

    if(status === "outside"){
      if(label) label.textContent = "연장 확인";
      value.textContent = `${radius}m 이내`;
      delete value.dataset.reclaimAt;
      if(note) note.textContent = "매장 위치 안으로 들어오면 자동 확인이 시작됩니다.";
      return;
    }

    if(status === "low_accuracy"){
      if(label) label.textContent = "연장 확인";
      value.textContent = "GPS 확인 중";
      delete value.dataset.reclaimAt;
      if(note) note.textContent = "위치 정확도가 안정되면 자동으로 계속 진행됩니다.";
    }
  }

  function applyOptimisticReclaimCompletion(storeId, reclaimedAt){
    const key = String(storeId || "").trim();
    if(!key) return;
    const base = new Date(reclaimedAt || Date.now()).getTime();
    const cooldownMinutes = Math.max(1, Number(config.reclaim_cooldown_minutes || 1440));
    const availableAt = new Date((Number.isFinite(base) ? base : Date.now()) + cooldownMinutes * 60000).toISOString();
    const data = {
      is_boss:true,
      eligible:false,
      available_at:availableAt,
      remaining_seconds:cooldownMinutes * 60
    };
    storeReclaimCache.set(key, { data, fetchedAt:Date.now() });
    if(String(activeStoreDetailId || "") === key) applyOwnerReclaimState(data);
  }


  function youtubeVideoMeta(value){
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
      return {id,embed:`https://www.youtube-nocookie.com/embed/${id}?playsinline=1&rel=0`};
    }catch{return null;}
  }

  function storeVideoMarkup(items,storeName){
    const videos=(Array.isArray(items) ? items : [])
      .map(item=>({item,meta:youtubeVideoMeta(item?.video_url)}))
      .filter(entry=>entry.meta);
    if(!videos.length) return "";
    return `<section class="store-detail-video-gallery" aria-label="${escapeAttr(storeName || "매장")} 영상">
      <div class="store-detail-video-track">
        ${videos.map(({meta})=>`<div class="store-detail-video-slide"><iframe src="${escapeAttr(meta.embed)}" title="${escapeAttr(storeName || "매장")} YouTube 영상" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`).join("")}
      </div>
    </section>`;
  }

  // Addresses that failed once are not tried again, so no broken picture icon ever shows.
  const brokenImages = new Set();
  function handleBrokenImage(event){
    const image = event.target;
    if(image?.tagName !== "IMG") return;
    if(image.matches(".boss-mark-face")){
      image.closest(".boss-mark")?.classList.remove("has-face");
      image.remove();
      return;
    }
    const slide = image.closest(".store-detail-photo-slide");
    if(!slide) return;
    brokenImages.add(image.getAttribute("src"));
    const section = slide.closest(".store-detail-photo-section");
    slide.remove();
    section?.querySelector("[data-store-photo-dot]:last-child")?.remove();
    const left = section?.querySelectorAll(".store-detail-photo-slide").length || 0;
    if(!left) section?.remove();
    else if(left === 1) section.querySelector("[data-store-photo-dots]")?.remove();
  }
  // A photo smaller than its frame keeps its own size instead of being blown up.
  function fitStorePhoto(event){
    const image = event.target;
    if(image?.tagName !== "IMG" || !image.closest(".store-detail-photo-slide")) return;
    image.classList.toggle("is-small", image.naturalWidth < image.closest(".store-detail-photo-slide").clientWidth * .8);
  }
  document.addEventListener("error", handleBrokenImage, true);
  document.addEventListener("load", fitStorePhoto, true);

  function renderStoreDetail(data, options = {}){
    const store = data.store || {};
    const game = data.game || {};
    const orgStatus = data.organization || {};
    const offerAccess = data.offerAccess || {};
    const partnerRequest = data.partnerRequest || {};
    const publicGrowth = data.publicGrowth || {};
    const arena = data.arena || {};
    const reclaim = data.reclaim || {};
    const growth = game.growth || {};
    const defenseActivity = game.defense_activity || {};
    const photos = (Array.isArray(data.photos) ? data.photos : []).filter(photo => photo?.image_url && !brokenImages.has(photo.image_url));
    const videos = Array.isArray(data.video?.videos) ? data.video.videos : [];
    const menu = Array.isArray(data.menu) ? data.menu : [];
    const offers = Array.isArray(offerAccess.offers)
      ? offerAccess.offers
      : (Array.isArray(data.offers) ? data.offers.filter(item => item.status === "active") : []);
    const isPartner = String(store.partnership_status || "unclaimed") === "partnered";
    const storePlan=String(data.plan?.plan || "partner");
    const isProStore=isPartner && storePlan==="pro";
    if(isPartner){
      const seoSlug=String(data.seo?.slug || store.seo_slug || "").trim();
      syncPartnerStoreUrl({...store,seo_slug:seoSlug}, options.historyMode || (options.fromRoute ? "replace" : "push"));
      paintPartnerStoreSeoMeta({...data,store:{...store,seo_slug:seoSlug}});
    }

    const protectionUntil = latestProtectionUntil(game.protected_until, store.protected_until);
    const protectedNow = Boolean(game.protected ?? (protectionUntil && new Date(protectionUntil).getTime() > Date.now()));
    const cooldownUntil = game.challenge_cooldown_until || null;
    const cooldownNow = Boolean(cooldownUntil && new Date(cooldownUntil).getTime() > Date.now());

    // The detail row itself carries no boss. The game board answers for everyone;
    // until it arrives, use what the list already showed.
    const bossName = storeBossName({ current_boss_nickname:game.boss_nickname
      || (arena.ok ? arena.current_boss_nickname : storeBossName(store) || data.listed_boss?.name) });
    const bossExists = Boolean(game.boss_user_id || bossName);
    // The boss is a person: their own face and name, with the crew as a small line below.
    const bossCrewName = String(orgStatus.boss_organization_name || arena.current_crew_name || "").trim();
    const bossAvatar = arena.current_boss_avatar_url || store.current_boss_avatar_url || "";
    const myRole = String(game.my_role || "visitor");
    const isBoss = myRole === "boss";
    const seat = { ...store, current_boss_nickname:bossName || (bossExists ? "보스" : ""), current_boss_avatar_url:bossExists ? bossAvatar || data.listed_boss?.avatar || "" : "" };
    const seatIsMine = isBoss || (bossExists && isMyBossStore(seat));
    const sheriff = bossExists || isPartner ? null : sheriffs?.of(seat);
    const stay = (seconds => (sheriff && sheriffs.stayAt(seat, seconds)) || { seconds, bonus:0 })(Math.max(30, Number(config.gps_dwell_seconds || 30)));
    const stayText = stay.bonus ? `${stay.seconds}초 체류 · +${stay.bonus} XP` : `${stay.seconds}초 체류 시 점령`;
    const isCrew = myRole === "crew";
    const managedByMe = isMyManagedStore(store);
    const showStoreManagerCard = shouldShowStoreManagerCard({ isBoss:isBoss && !managedByMe, options });
    const myPower = Math.max(0, Number(game.my_power ?? 0));
    const bossDefense = Math.max(0, Number(game.boss_defense || 0));



    const globalCaptureCooldownNow = captureCooldownActive();

    const distance = Number.isFinite(Number(store.distance_m)) ? formatDistance(store.distance_m) : "";
    const place = [store.city, store.district].filter(Boolean).join(" ");
    const address = String(store.address || "").trim();
    const detailLine = [categoryLabel(store.category), place, distance].filter(Boolean).join(" · ");


    const nextDefenseAt = defenseActivity.next_decay_at || null;

    const gallery = photos.length ? `
      <section class="store-detail-photo-section" aria-label="매장 사진">
        <div class="store-detail-gallery" data-store-photo-gallery>
          ${photos.map((photo,index) => `
            <figure class="store-detail-photo-slide">
              <img src="${escapeAttr(photo.image_url)}" alt="${escapeAttr(photo.caption || `${store.name || "매장"} 사진 ${index + 1}`)}" loading="${index === 0 ? "eager" : "lazy"}" decoding="async" />
            </figure>`).join("")}
        </div>
        ${photos.length > 1 ? `<div class="store-detail-photo-dots" data-store-photo-dots aria-label="사진 ${photos.length}장">
          ${photos.map((_,index)=>`<button class="store-detail-photo-dot${index === 0 ? " active" : ""}" type="button" data-store-photo-dot="${index}" aria-label="${index + 1}번째 사진" aria-current="${index === 0 ? "true" : "false"}"></button>`).join("")}
        </div>` : ""}
      </section>` : "";
    const videoHtml = isPartner ? storeVideoMarkup(videos, store.name) : "";

    const managerManagedStore = hasStoreManagerAccount(store, partnerRequest) || isPartner;
    const prioritizedMenu = [...menu].sort((a,b) => Number(Boolean(b?.is_signature)) - Number(Boolean(a?.is_signature)));

    const noticeHtml = managerManagedStore && store.notice ? `
      <section class="store-managed-notice" aria-label="매장 공지">
        <strong>${escapeHtml(store.notice)}</strong>
      </section>` : "";

    // One list under the menu tab, signature dishes first.
    const menuHtml = `
      <section class="store-detail-section" aria-label="메뉴">
        <div class="store-detail-menu">
          ${prioritizedMenu.map(item => `
            <article>
              <div>
                <strong>${escapeHtml(item.name)}</strong>
                ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
              </div>
              <span>${item.price != null && item.price !== "" ? `${Number(item.price).toLocaleString("ko-KR")}원` : ""}${item.is_signature ? `<small>대표</small>` : ""}</span>
            </article>`).join("")}
        </div>
      </section>`;

    const history = Array.isArray(data.history) ? data.history : [];


    const offersHtml = isPartner ? `
      <section class="store-detail-section partner-benefits">
        <div class="partner-benefits-head">
          <h4>혜택</h4>
        </div>
        <div class="store-detail-offers">
          ${offers.length ? offers.map(item => {
            const minimumRole = String(item.minimum_role || (item.boss_only ? "boss" : "visitor"));
            const eligible = item.eligible !== false && (
              item.eligible === true ||
              minimumRole === "visitor" ||
              (minimumRole === "crew" && (myRole === "crew" || myRole === "boss")) ||
              (minimumRole === "boss" && myRole === "boss")
            );
            const accessLabels = minimumRole === "boss"
              ? ["보스"]
              : minimumRole === "crew"
                ? ["크루","보스"]
                : ["모두 사용"];

            return `
              <article class="partner-benefit ${eligible ? "is-eligible" : "is-locked"}">
                <div>
                  <div class="benefit-role-badges" aria-label="${escapeAttr(accessLabels.join(", "))}">
                    ${accessLabels.map(label => `<span class="store-status-tag">${escapeHtml(label)}</span>`).join("")}
                  </div>
                  <strong>${escapeHtml(item.title)}</strong>
                  ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
                </div>
                ${eligible
                  ? `<button class="text-btn benefit-use-btn" type="button" data-benefit-offer="${escapeAttr(item.id)}">혜택 사용</button>`
                  : ""}
              </article>
            `;
          }).join("") : `<div class="store-detail-empty">현재 사용 가능한 혜택이 없습니다.</div>`}
        </div>
      </section>` : "";

    const safeExternalUrl = value => {
      const raw=String(value || "").trim();
      if(!raw) return "";
      try{ const url=new URL(raw); return ["http:","https:"].includes(url.protocol) ? url.href : ""; }
      catch{return "";}
    };
    const socialChannelDisplay = (label, value) => {
      const url=safeExternalUrl(value);
      if(!url) return "";
      try{
        const parsed=new URL(url);
        const path=decodeURIComponent(parsed.pathname || "").replace(/^\/+|\/+$/g, "");
        if(label === "Instagram" || label === "TikTok"){
          const account=(path.split("/")[0] || "").replace(/^@/, "");
          return account ? `@${account}` : parsed.hostname.replace(/^www\./, "");
        }
        if(label === "YouTube"){
          const first=path.split("/")[0] || "";
          if(first.startsWith("@")) return first;
          return path ? "채널 보기" : parsed.hostname.replace(/^www\./, "");
        }
        if(label === "네이버 블로그"){
          const account=path.split("/")[0] || "";
          return account || "블로그 보기";
        }
        return parsed.hostname.replace(/^www\./, "");
      }catch{return "바로가기";}
    };
    const socialChannels = [
      ["웹사이트",store.website_url],["Instagram",store.instagram_url],["YouTube",store.youtube_url],
      ["TikTok",store.tiktok_url],["네이버 블로그",store.naver_blog_url]
    ].map(([label,value])=>{
      const url=safeExternalUrl(value);
      return url ? {label,url,display:socialChannelDisplay(label,url)} : null;
    }).filter(Boolean);
    // Phone and the main channel are buttons at the top, so the list only adds what is not there.
    const mainChannel = socialChannels.find(item => item.label === "Instagram") || socialChannels[0] || null;
    const socialHtml=socialChannels.filter(item=>item!==mainChannel).map(({label,url,display})=>`
      <div class="store-detail-link-row">
        <span>${escapeHtml(label)}</span>
        <a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(display)}</a>
      </div>
    `).join("");

    const businessInfo = storeBusinessInfo(store.hours);
    const openBadge = String(businessInfo.status || "").split(" · ")[0];
    const storeInfoHtml = (businessInfo.schedule || businessInfo.breakSchedule || businessInfo.closedLabel || socialHtml || (!managerManagedStore && store.notice)) ? `
      <section class="store-detail-section store-detail-info">
        <h4>매장 정보</h4>
        ${businessInfo.schedule ? `<div><span>영업시간</span><strong>${escapeHtml(businessInfo.schedule)}</strong></div>` : ""}
        ${businessInfo.breakSchedule ? `<div><span>브레이크 타임</span><strong>${escapeHtml(businessInfo.breakSchedule)}</strong></div>` : ""}
        ${businessInfo.closedLabel ? `<div><span>정기 휴무</span><strong>매주 ${escapeHtml(businessInfo.closedLabel)}요일</strong></div>` : ""}
        ${socialHtml}
        ${!managerManagedStore && store.notice ? `<div><span>안내</span><strong>${escapeHtml(store.notice)}</strong></div>` : ""}
      </section>` : "";

    const profile=data.profile || {};
    const introHtml=profile.intro ? `
      <section class="store-detail-section store-detail-intro">
        <h4>매장 소개</h4>
        <p data-store-intro>${escapeHtml(profile.intro)}</p>
        <button class="hidden" data-store-intro-toggle type="button" aria-expanded="false">더보기</button>
      </section>` : "";
    const facilityLabels=(Array.isArray(profile.facilities) ? profile.facilities : []).map(key=>window.BiteBossStoreProfile?.FACILITIES?.[key]).filter(Boolean);
    const keywordLabels=(Array.isArray(profile.keywords) ? profile.keywords : []).map(item=>String(item || "").trim()).filter(Boolean);
    const facilitiesHtml=facilityLabels.length ? `
      <section class="store-detail-section">
        <h4>편의시설</h4>
        <ul class="store-detail-tags">${facilityLabels.map(label=>`<li>${escapeHtml(label)}</li>`).join("")}</ul>
      </section>` : "";
    const keywordsHtml=keywordLabels.length ? `<ul class="store-detail-keywords" aria-label="키워드">${keywordLabels.map(label=>`<li>#${escapeHtml(label)}</li>`).join("")}</ul>` : "";
    // A partner's own page never sends its guests to another store.
    const nearbyHtml=isPartner || managedByMe ? "" : nearbyStoresMarkup(store);

    const arenaLongestHours = Math.max(0, Number(arena.longest_reign_hours || 0));
    const arenaMonthVisits = Math.max(0, Number(arena.month_visits || publicGrowth.visits || 0));

    const impactVisits = Math.max(0, Number(publicGrowth.visits || 0));
    const impactUnique = Math.max(0, Number(publicGrowth.unique_visitors || 0));
    const impactRepeat = Math.max(0, Number(publicGrowth.repeat_visitors || 0));
    const impactChallengers = Math.max(0, Number(publicGrowth.challengers || 0));
    const impactShares = Math.max(0, Number(publicGrowth.shares || 0));
    const ownerClaimHtml = showStoreManagerCard ? renderPartnerRequestCard(store, partnerRequest, isPartner, {
      visits:impactVisits,
      users:impactUnique,
      repeats:impactRepeat,
      challengers:impactChallengers,
      shares:impactShares
    }) : "";





    const reclaimAvailableAt = reclaim?.is_boss ? reclaim.available_at : null;
    const managedStoreHtml = managedByMe ? `
      <section class="store-owner-conversion approved" aria-label="내 관리 매장">
        <span class="store-owner-kicker">매장 관리자</span>
        <strong>내가 관리하는 매장입니다.</strong>
        <p>공정한 점령을 위해 이 매장에서는 점령과 연장에 참여할 수 없습니다.</p>
        <button id="detailManagedStoreAdmin" class="primary-btn" type="button">매장 관리자 열기</button>
      </section>
    ` : "";

    // My own seat: its strength sits on the boss card, with the times that matter below it.
    const ownsSeat = isBoss && bossExists && !managedByMe;
    const defenseTime = protectedNow ? ["보호 종료", formatRemaining(protectionUntil)] : nextDefenseAt ? ["방어력 감소", formatRemaining(nextDefenseAt)] : null;
    const ownerFootHtml = ownsSeat ? `
            <div class="boss-foot">
              ${defenseTime ? `<article><span>${defenseTime[0]}</span><strong>${escapeHtml(defenseTime[1])}</strong></article>` : ""}
              ${globalCaptureCooldownNow ? "" : (reclaimAvailableAt ? `<article class="owner-store-reclaim">
                <span>점령 연장</span>
                <strong id="ownerReclaimCountdown" data-reclaim-at="${escapeAttr(reclaimAvailableAt)}">${escapeHtml(formatOwnStoreReclaim(reclaimAvailableAt))}</strong>
              </article>` : `<article class="owner-store-reclaim is-unavailable"><span>점령 연장</span><strong></strong></article>`)}
            </div>` : "";

    // Waiting times are shown beside the boss, so the bottom only holds what can be done now.
    const action = isPartner && !managedByMe && !isBoss && !protectedNow && !globalCaptureCooldownNow && !cooldownNow
      ? `<button id="detailScanQr" class="primary-btn store-detail-primary" type="button">QR로 도전</button>` : "";

    $("#modal")?.classList.add("store-detail-modal");
    setText("#modalTitle", "");
    const body = $("#modalBody");
    if(!body) return;

    // One screen for the essentials; everything else waits behind a tab.
    // Crossed swords: can be taken now. Shield: protected for the time beside it. Clock: I have to wait.
    const waitUntil = [cooldownNow ? cooldownUntil : "", globalCaptureCooldownNow ? captureCooldown?.cooldown_until : ""].filter(Boolean)
      .sort((a,b) => new Date(b).getTime() - new Date(a).getTime())[0] || "";
    const seatState = managedByMe || seatIsMine ? null
      : protectedNow ? { icon:"shield", label:"보호 중", time:formatRemaining(protectionUntil) }
      : cooldownNow || globalCaptureCooldownNow ? { icon:"clock", label:"도전 대기", time:waitUntil ? formatRemaining(waitUntil) : "" }
      : { icon:"swords", label:"도전 가능", time:"" };
    const mapPoint = normalizeStoreCoordinates(store);
    const quick = [
      store.phone ? `<a href="tel:${escapeAttr(String(store.phone).replace(/[^0-9+]/g,""))}">${STORE_ACTION_SVG.phone}<span>전화</span></a>` : "",
      mapPoint ? `<a href="https://map.kakao.com/link/to/${encodeURIComponent(String(store.name || "매장").replace(/,/g," "))},${mapPoint.latitude},${mapPoint.longitude}" target="_blank" rel="noopener noreferrer">${STORE_ACTION_SVG.route}<span>길찾기</span></a>` : "",
      `<button id="detailShare" type="button">${STORE_ACTION_SVG.share}<span>공유</span></button>`,
      mainChannel ? `<a href="${escapeAttr(mainChannel.url)}" target="_blank" rel="noopener noreferrer">${STORE_ACTION_SVG.link}<span>${mainChannel.label === "Instagram" ? "인스타그램" : mainChannel.label === "웹사이트" ? "홈페이지" : escapeHtml(mainChannel.label)}</span></a>` : ""
    ].filter(Boolean);
    // Written for a visitor: how busy, how long the best reign was, and who has held the seat.
    const spanText = hours => hours < 1 ? "1시간 미만" : hours < 24 ? `${Math.floor(hours)}시간` : `${Math.floor(hours / 24)}일`;
    const dateText = (value,options) => new Intl.DateTimeFormat("ko-KR",{...options,timeZone:"Asia/Seoul"}).format(new Date(value));
    const thisYear = dateText(Date.now(),{year:"numeric"});
    const dayText = value => dateText(value,{ month:"long", day:"numeric", ...(dateText(value,{year:"numeric"}) === thisYear ? {} : {year:"numeric"}) });
    const hoursBetween = (from,to) => Math.max(0,((to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()) / 3600000);
    const allReigns = continuousReigns(history, arena.current_reign_started_at);
    const reigns = allReigns.slice(0,8);
    const bossCount = new Set(allReigns.map(row => String(row.boss_nickname || ""))).size;
    const historyIsFull = history.length >= 50;
    // Under the name: how long the seat has been held, then the crew.
    const heldSince = arena.current_reign_started_at || (allReigns[0] && !allReigns[0].ended_at ? allReigns[0].started_at : "");
    const heldText = bossExists && Number.isFinite(new Date(heldSince || NaN).getTime())
      ? (hours => hours < 1 ? "방금 점령" : `점령 ${spanText(hours)}`)(hoursBetween(heldSince)) : "";
    const bossLine = [heldText, seatIsMine ? "" : bossCrewName].filter(Boolean).join(" · ");
    const longestText = arenaLongestHours ? spanText(arenaLongestHours) : "";
    const visitCount = Math.max(arenaMonthVisits, impactVisits);
    const gameTopHtml = data.gameTop?.name ? `
          <section class="store-detail-section">
            <h4>대기 게임 1등</h4>
            <ol class="store-reigns has-faces"><li><span class="boss-mark is-past game-top-face" aria-hidden="true">${bossAvatarMarkup(data.gameTop.avatar_url, data.gameTop.name, "game-top-avatar")}</span><span><strong>${escapeHtml(data.gameTop.name)}</strong><small>${escapeHtml(data.gameTop.game)}${data.gameTop.mine ? " · 내 기록" : ""}</small></span><b>${Number(data.gameTop.score || 0)}점</b></li></ol>
          </section>` : "";
    const figure = (value,label) => `<div><strong>${value}</strong><span>${label}</span></div>`;
    // A hunter that took the seat stands in the same record, between the bosses before and after it.
    const hunterLog = (data.hunterLog || []).filter(row => row.event_type === "stole").map(row => ({ hunter:true, name:row.name, started_at:row.started_at || row.created_at, ended_at:row.ended_at || null, now:Boolean(row.now) }));
    const patrols = (data.patrols || []).slice(0,5).map(row => ({ ...row, guard:true }));
    const seatLog = [...reigns, ...hunterLog, ...patrols].sort((left,right) => new Date(right.started_at) - new Date(left.started_at)).slice(0,13);
    const clockText = value => dateText(value,{ hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
    const patrolEnd = row => row.beaten ? "패배" : !row.ended_at ? "지키는 중" : (minutes => minutes < 60 ? `${minutes}분` : `${Math.floor(minutes / 60)}시간`)(Math.max(1, Math.round(hoursBetween(row.started_at,row.ended_at) * 60)));
    const recordHtml = visitCount || impactChallengers || longestText || reigns.length || hunterLog.length || patrols.length ? `
          ${(longestText || reigns.length) && allReigns.length !== 1 ? `
          <section class="store-detail-section" aria-label="매장 기록">
            <div class="store-figures">
              ${longestText ? figure(arenaLongestHours < 1 ? "1 미만" : Math.floor(arenaLongestHours < 24 ? arenaLongestHours : arenaLongestHours / 24).toLocaleString("ko-KR"),arenaLongestHours < 24 ? "최장 시간" : "최장 일수") : ""}
              ${reigns.length ? figure(`${history.length}${historyIsFull ? "+" : ""}`,"점령 횟수") : ""}
              ${reigns.length ? figure(`${bossCount}${historyIsFull ? "+" : ""}`,"역대 보스") : ""}
            </div>
          </section>` : ""}
          ${seatLog.length ? `
          <section class="store-detail-section">
            <h4>점령 기록</h4>
            <ol class="store-reigns has-faces">
              ${seatLog.map(row => {
                if(row.guard) return `<li${!row.ended_at ? ` class="is-now"` : ""}><span class="boss-mark is-sheriff" aria-hidden="true"><i>${window.BiteBossSheriff.GUARD_SVG}</i></span><span><strong>${window.BiteBossSheriff.nameHtml(escapeHtml(row.name))}</strong><small>${dayText(row.started_at)} ${clockText(row.started_at)}</small></span><b>${patrolEnd(row)}</b></li>`;
                const now = row.hunter ? row.now : !row.ended_at, from = dayText(row.started_at), to = row.ended_at ? dayText(row.ended_at) : "";
                const days = now ? `${from}부터` : !to || from === to ? from : `${from} – ${from.slice(0,5) === to.slice(0,5) && from[4] === "년" ? to.slice(6) : to}`;
                if(row.hunter) return `<li${now ? ` class="is-now"` : ""}><span class="boss-mark is-sheriff is-hunter" aria-hidden="true"><i>${window.BiteBossSheriff.HUNTER_SVG}</i></span><span><strong>${window.BiteBossSheriff.nameHtml(escapeHtml(row.name))}</strong><small>${escapeHtml(days)}</small></span><b>${now || to ? spanText(hoursBetween(row.started_at,row.ended_at)) : ""}</b></li>`;
                const face = String(row.boss_avatar_url || "").trim();
                // The crown and the ring belong to whoever holds the seat now; earlier bosses keep their face.
                const mark = now && bossExists ? bossMarkMarkup(seat) : `<span class="boss-mark is-past" aria-hidden="true">${face ? bossAvatarMarkup(face, row.boss_nickname, "past-boss-face") : escapeHtml(Array.from(String(row.boss_nickname || "보스").trim())[0])}</span>`;
                return `<li${now ? ` class="is-now"` : ""}>${mark}<span><strong>${escapeHtml(row.boss_nickname || "보스")}</strong><small>${escapeHtml(days)}${row.captures > 1 ? ` · 점령 ${row.captures}회` : ""}</small></span><b>${spanText(hoursBetween(row.started_at,row.ended_at))}</b></li>`;
              }).join("")}
            </ol>
            ${allReigns.length === 1 && !allReigns[0].ended_at && !historyIsFull && !hunterLog.length ? `<p class="store-reigns-note">빼앗긴 적 없음</p>` : ""}
          </section>` : ""}
          ${visitCount || impactChallengers ? `
          <section class="store-detail-section">
            <h4>최근 30일</h4>
            <div class="store-figures">
              ${visitCount ? figure(visitCount.toLocaleString("ko-KR"),"방문") : ""}
              ${impactChallengers ? figure(Number(impactChallengers).toLocaleString("ko-KR"),"도전") : ""}
            </div>
          </section>` : ""}` : `
          <p class="store-record-empty">기록 없음</p>`;
    const tabs = [
      {id:"info", label:"정보", html:`
          ${storeBusyMarkup(data.busy, businessInfo) || storePasses?.markup(store.id) || ""}
          ${noticeHtml}
          ${introHtml}
          ${storeInfoHtml}
          ${facilitiesHtml}
        <section class="store-detail-section store-detail-location" aria-label="매장 위치">
          <h4>위치</h4>
          ${address ? `<p class="store-detail-address">${escapeHtml(address)}</p>` : ""}
          <div class="store-detail-map-section"><div id="storeDetailMap" class="store-detail-map" aria-label="${escapeAttr(store.name || "매장")} 지도"></div></div>
        </section>

          ${nearbyHtml}
        ${ownerClaimHtml && !ownerClaimHtml.includes("detailPartnerRequest") ? `<div class="store-owner-entry">${ownerClaimHtml}</div>` : ""}
        ${isPartner || managedByMe ? "" : `
        ${ownerClaimHtml.includes("detailPartnerRequest") ? `<section class="store-detail-section store-more" aria-label="매장 제휴">${ownerClaimHtml}</section>` : ""}
        <button class="store-report-closed" data-report-closed="${escapeAttr(store.id)}" type="button">폐업 신고</button>`}`},
      menu.length ? {id:"menu", label:"메뉴", html:menuHtml} : null,
      {id:"record", label:"기록", html:recordHtml + gameTopHtml},
      {id:"talk", label:"한마디", html:`
        <section class="store-comments" data-store-comments="${escapeAttr(store.id)}" aria-label="매장 한마디">
          ${playerSession?.authenticated ? `
            <form class="store-comment-form" data-store-comment-form="${escapeAttr(store.id)}">
              <div class="store-comment-input-row">
                <span class="store-comment-input-viewport">
                  <input class="store-comment-input" name="body" type="text" maxlength="120" autocomplete="off" placeholder="한마디 남겨보세요" aria-label="한마디 입력" />
                </span>
                <button class="store-comment-submit" type="submit">등록</button>
              </div>
              <div class="store-comment-form-meta">
                <span data-store-comment-status aria-live="polite"></span>
                <span><b data-store-comment-length>0</b>/120</span>
              </div>
            </form>
          ` : `<button class="store-comment-login" data-store-comment-login type="button">로그인하고 한마디 남기기</button>`}
          <div class="store-comment-list" data-store-comment-list>
            <div class="app-state">한마디를 불러오는 중…</div>
          </div>
          <nav class="list-pagination store-comment-pagination hidden" data-store-comment-pagination aria-label="한마디 페이지"></nav>
        </section>`}
    ].filter(Boolean);
    if(storeDetailTab.id !== String(store.id)) storeDetailTab = {id:String(store.id), tab:"info"};
    const activeTab = tabs.some(item => item.id === storeDetailTab.tab) ? storeDetailTab.tab : "info";

    const loadedImages = collectLoadedImages(body);
    body.innerHTML = `
      <div class="store-detail">
        <div class="store-bar">
          <strong aria-hidden="true">${escapeHtml(store.name || "매장")}</strong>
          <button id="detailClose" type="button" aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
        </div>
        ${gallery}
        <header class="store-detail-head compact-store-head store-detail-identity">
          <div class="store-detail-identity-copy">
            <strong>${escapeHtml(store.name || "매장")}</strong>
            ${openBadge ? `<span class="store-open-badge${["영업 중","24시간 영업"].includes(openBadge) ? " is-open" : ""}">${escapeHtml(openBadge)}</span>` : ""}
            ${detailLine ? `<p>${escapeHtml(detailLine)}</p>` : ""}
          </div>
          ${keywordsHtml}
          <nav class="store-quick" aria-label="매장 바로가기">${quick.join("")}</nav>
        </header>
          <div class="boss-strip${seatIsMine ? " is-mine" : bossExists ? "" : " is-empty"}${sheriff ? " has-sheriff" : ""}">
            ${bossMarkMarkup(seat)}
            <span class="boss-strip-copy"><strong>${bossExists ? escapeHtml(storeBossName(seat)) : sheriff ? window.BiteBossSheriff.nameHtml(escapeHtml(sheriff.name)) : "보스 없음"}</strong>${bossExists ? "" : `<span class="boss-strip-crew">${escapeHtml(stayText)}</span>`}${bossExists ? `<span class="boss-strip-crew">${escapeHtml(bossLine || (seatIsMine ? "내 점령지" : "승리 시 점령"))}</span>` : ""}</span>
            ${seatState ? `<em class="seat-state is-${seatState.icon}" role="img" aria-label="${escapeAttr([seatState.label, seatState.time].filter(Boolean).join(" "))}" title="${escapeAttr(seatState.label)}">${SEAT_STATE_SVG[seatState.icon]}${seatState.time ? `<span>${escapeHtml(seatState.time)}</span>` : ""}</em>` : ""}
            ${ownsSeat ? `<em class="boss-defense" role="img" aria-label="방어력 ${bossDefense}" title="방어력"><svg viewBox="0 0 48 54" aria-hidden="true"><path d="M24 1.5c6 4.4 13 6.6 20.5 7v17.6c0 12-8 21-20.5 26.4C11.5 47.1 3.5 38.1 3.5 26.1V8.5C11 8.1 18 5.9 24 1.5z"/></svg><b>${bossDefense}</b></em>` : ""}${ownerFootHtml}
          </div>
        ${managedStoreHtml}
        ${offersHtml}
        ${videoHtml}
        <div class="store-tabs" role="tablist" aria-label="매장 상세">
          ${tabs.map(item => `<button type="button" role="tab" id="storeTab-${item.id}" data-store-tab="${item.id}" aria-controls="storePanel-${item.id}" aria-selected="${item.id === activeTab}" tabindex="${item.id === activeTab ? 0 : -1}">${item.label}</button>`).join("")}
        </div>
        ${tabs.map(item => `<div class="store-panel" role="tabpanel" id="storePanel-${item.id}" data-store-panel="${item.id}" aria-labelledby="storeTab-${item.id}"${item.id === activeTab ? "" : " hidden"}>${item.html}</div>`).join("")}

        ${action ? `<div class="store-detail-bottom-action">${action}</div>` : ""}
      </div>
    `;

    reuseLoadedImages(body, loadedImages);
    if(body.querySelector("[data-store-around]")) void storePasses?.load(store.id);
    bindStoreDetailChrome(body, store, String(data.seo?.slug || store.seo_slug || "").trim());
    void renderStoreDetailMap(store);
    bindStoreDetailPhotoGallery(body);
    bindStoreComments(store.id);
    $("[data-report-closed]")?.addEventListener("click", event => void reportClosedStore(event.currentTarget, store));

    $("#detailManagedStoreAdmin")?.addEventListener("click", () => { location.href = appPageHref("./store-admin.html"); });
    if(ownerClaimHtml){
      $("#detailPartnerRequest")?.addEventListener("click", () => {
        recordGrowthEvent(store.id, "claim_store_opened", {});
        location.href = appPageHref(`./partners.html?store=${encodeURIComponent(store.id)}`);
      });
      $("#detailPartnerAdmin")?.addEventListener("click", () => { location.href = appPageHref("./store-admin.html"); });
    }
    $("#shareBossCardBtn")?.addEventListener("click",()=>shareBossCard({
      store,bossName,bossDefense,protectedNow,protectionUntil,myPower,isBoss,context:"store_detail"
    }));

    startOwnerReclaimCountdown();

    $("#detailScanQr")?.addEventListener("click", () => {
      closeModal();
      scanPrompt();
    });


    $$("[data-benefit-offer]", body).forEach(button => {
      button.addEventListener("click", () => createBenefitPass(button.dataset.benefitOffer));
    });
  }


  function bindStoreDetailPhotoGallery(root){
    const gallery=root?.querySelector?.("[data-store-photo-gallery]");
    const dots=[...(root?.querySelectorAll?.("[data-store-photo-dot]") || [])];
    if(!gallery || dots.length < 2) return;

    const setActive = (index) => {
      const safeIndex=Math.max(0,Math.min(dots.length-1,Number(index) || 0));
      dots.forEach((dot,dotIndex)=>{
        const active=dotIndex===safeIndex;
        dot.classList.toggle("active",active);
        dot.setAttribute("aria-current",active ? "true" : "false");
      });
    };

    let frame=0;
    gallery.addEventListener("scroll",()=>{
      if(frame) cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const width=gallery.clientWidth || 1;
        setActive(Math.round(gallery.scrollLeft / width));
      });
    },{passive:true});

    dots.forEach((dot,index)=>{
      dot.addEventListener("click",()=>{
        gallery.scrollTo({left:gallery.clientWidth*index,behavior:"smooth"});
        setActive(index);
      });
    });
  }


  function nearbyStoresMarkup(store){
    const lat=Number(store?.latitude), lng=Number(store?.longitude);
    if(store?.latitude==null || store?.longitude==null || !Number.isFinite(lat) || !Number.isFinite(lng)) return "";
    const nearby=stores
      .filter(item=>String(item.id)!==String(store.id) && item.latitude!=null && item.longitude!=null)
      .map(item=>({item,distance:haversineMeters(lat,lng,Number(item.latitude),Number(item.longitude))}))
      .filter(row=>Number.isFinite(row.distance) && row.distance<=1000)
      .sort((a,b)=>Number(b.item.category===store.category)-Number(a.item.category===store.category) || a.distance-b.distance);
    if(!nearby.length) return "";
    const withPhoto=nearby.filter(row=>row.item.photo_url);
    const cards=withPhoto.length>=3;
    const rows=cards ? withPhoto.slice(0,8) : nearby.slice(0,3);
    return `
      <section class="store-detail-nearby" aria-label="가까운 다른 매장">
        <h4>가까운 다른 매장</h4>
        <div class="${cards ? "store-nearby-cards" : "store-nearby-rows"}">
          ${rows.map(({item,distance})=>{
            const boss=storeBossName(item), mine=isMyBossStore(item);
            const meta=escapeHtml([categoryLabel(item.category),formatDistance(Math.round(distance))].filter(Boolean).join(" · "));
            return `<button type="button" data-nearby-store="${escapeAttr(item.id)}">
              ${cards ? `<img src="${escapeAttr(item.photo_url)}" alt="" loading="lazy" decoding="async"/>` : bossMarkMarkup(item)}
              <span><strong>${escapeHtml(item.name || "매장")}</strong><small>${boss || mine ? `<b class="store-card-boss${mine ? " is-mine" : ""}">${mine ? "내 점령지" : escapeHtml(boss)}</b> · ` : ""}${meta}</small></span>
            </button>`;
          }).join("")}
        </div>
      </section>`;
  }

  // Partner stores have their own page (/store/schwabing); every other store opens by id.
  function storeShareUrl(store, seoSlug=""){
    const path=String(store?.partnership_status || "")==="partnered" ? partnerStorePath(store,seoSlug) : "";
    return `${OFFICIAL_SITE_ORIGIN}${path || `/stores?store=${encodeURIComponent(String(store?.id || ""))}`}`;
  }

  async function shareStoreDetail(store, seoSlug=""){
    const url=storeShareUrl(store,seoSlug), name=String(store.name || "매장"), address=String(store.address || "").trim();
    try{
      if(navigator.share){ await navigator.share({title:name,text:[name,address].filter(Boolean).join("\n"),url}); return; }
      await navigator.clipboard.writeText([name,address,url].filter(Boolean).join("\n"));
      toast("매장 주소를 복사했습니다.");
    }catch(error){
      if(error?.name!=="AbortError") toast("공유하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  let storeBarObserver=null;
  let storeDetailTab={id:"",tab:"info"};
  // Retaking a seat nobody took away continues the same reign.
  function continuousReigns(rows, currentStartedAt){
    const at = value => new Date(value || NaN).getTime();
    const merged = [];
    rows.filter(row => Number.isFinite(at(row?.started_at)))
      .sort((left,right) => at(right.started_at) - at(left.started_at))
      .forEach(row => {
        const later = merged[merged.length - 1];
        const sameSeat = later && String(later.boss_nickname || "") === String(row.boss_nickname || "")
          && (!row.ended_at || at(later.started_at) - at(row.ended_at) < 60000);
        if(sameSeat){ later.started_at = row.started_at; later.captures += 1; }
        else merged.push({ ...row, captures:1 });
      });
    if(merged[0] && !merged[0].ended_at && at(currentStartedAt) < at(merged[0].started_at)) merged[0].started_at = currentStartedAt;
    return merged;
  }

  const SEAT_STATE_SVG=Object.freeze({
    swords:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.500 17.500 3.500 6.500v-3h3l11 11M13 19l6-6M16 16l4.500 4.500M14.300 6.700l3.200-3.200h3v3l-3.200 3.200M5 13l6 6M8 16l-4.500 4.500"/></svg>',
    shield:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.200 5 5.700v5.600c0 4.500 2.900 7.800 7 9.500 4.100-1.700 7-5 7-9.500V5.700z"/></svg>',
    clock:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.500"/><path d="M12 7.200V12l3.200 2"/></svg>'
  });
  const STORE_ACTION_SVG=Object.freeze({
    phone:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z"/></svg>',
    route:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/></svg>',
    share:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M8 7.500 12 3.500l4 4M5 12v7a1.500 1.500 0 0 0 1.500 1.500h11A1.500 1.500 0 0 0 19 19v-7"/></svg>',
    link:'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.500"/><path d="M3.500 12h17M12 3.500c2.500 2.400 3.600 5.200 3.600 8.500s-1.100 6.100-3.600 8.500c-2.500-2.400-3.600-5.200-3.600-8.500s1.100-6.100 3.600-8.500z"/></svg>'
  });
  function bindStoreDetailChrome(body, store, seoSlug=""){
    $("#detailClose")?.addEventListener("click",()=>closeModal());
    $("#detailShare")?.addEventListener("click",()=>void shareStoreDetail(store,seoSlug));
    const tabButtons=[...body.querySelectorAll("[data-store-tab]")];
    const showTab=(id,focus=false)=>{
      storeDetailTab={id:String(store.id),tab:id};
      const tabsBefore=body.querySelector(".store-tabs"), barBefore=body.querySelector(".store-bar");
      const pinned=Boolean(tabsBefore && barBefore) && tabsBefore.getBoundingClientRect().top<=barBefore.getBoundingClientRect().bottom+1;
      tabButtons.forEach(button=>{
        const on=button.dataset.storeTab===id;
        button.setAttribute("aria-selected",String(on));
        button.tabIndex=on ? 0 : -1;
        if(on && focus) button.focus({preventScroll:true});
      });
      body.querySelectorAll("[data-store-panel]").forEach(panel=>{ panel.hidden=panel.dataset.storePanel!==id; });
      // Keep the tabs in place when a shorter panel replaces a longer one.
      const card=body.closest(".modal-card"), row=body.querySelector(".store-tabs"), bar=body.querySelector(".store-bar");
      if(!pinned || !card || !row || !bar) return;
      const start=row.previousElementSibling.getBoundingClientRect().bottom+parseFloat(getComputedStyle(row).marginTop || 0);
      card.scrollTop+=Math.min(0,start-bar.getBoundingClientRect().bottom);
    };
    tabButtons.forEach((button,index)=>{
      button.addEventListener("click",()=>showTab(button.dataset.storeTab));
      button.addEventListener("keydown",event=>{
        const step=event.key==="ArrowRight" ? 1 : event.key==="ArrowLeft" ? -1 : 0;
        if(!step) return;
        event.preventDefault();
        showTab(tabButtons[(index+step+tabButtons.length)%tabButtons.length].dataset.storeTab,true);
      });
    });
    storeBarObserver?.disconnect();
    const bar=body.querySelector(".store-bar"), name=body.querySelector(".store-detail-identity-copy>strong");
    if(bar && name && "IntersectionObserver" in window){
      storeBarObserver=new IntersectionObserver(([entry])=>bar.classList.toggle("is-stuck",!entry.isIntersecting),{root:body.closest(".modal-card"),rootMargin:"-52px 0px 0px 0px"});
      storeBarObserver.observe(name);
    }
    const intro=body.querySelector("[data-store-intro]"), toggle=body.querySelector("[data-store-intro-toggle]");
    if(intro && toggle && intro.scrollHeight>intro.clientHeight+2){
      toggle.classList.remove("hidden");
      toggle.addEventListener("click",()=>{
        const open=intro.classList.toggle("is-open");
        toggle.textContent=open ? "접기" : "더보기";
        toggle.setAttribute("aria-expanded",String(open));
      });
    }
    body.querySelectorAll("[data-nearby-store]").forEach(button=>button.addEventListener("click",()=>{
      const card=body.closest(".modal-card");
      void openStoreDetail(button.dataset.nearbyStore);
      if(card) card.scrollTop=0;
    }));
  }

  async function reportClosedStore(button, store){
    if(button.disabled) return;
    if(!await confirm(`${store.name || "이 매장"}\n폐업한 매장이 맞나요? 운영자가 확인한 뒤 목록에서 내립니다.`)) return;
    button.disabled = true;
    let result;
    try{ result = await sb.rpc("biteboss_store_report_closed_v109",{p_store_id:store.id}); }catch(error){ result = {error}; }
    const code = String(result.data?.error || "");
    if(result.data?.ok || code === "ALREADY_REPORTED"){
      button.textContent = code ? "이미 신고한 매장입니다" : "폐업 신고를 보냈습니다";
      return;
    }
    button.disabled = false;
    toast(code === "RATE_LIMITED" ? "오늘은 더 보낼 수 없습니다. 내일 다시 시도해 주세요." : "보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }

  function bindStoreComments(storeId){
    const root = $(`[data-store-comments="${cssEscape(storeId)}"]`);
    if(!root) return;

    const input = root.querySelector(".store-comment-input");
    const length = root.querySelector("[data-store-comment-length]");
    if(input && length){
      const syncLength = () => { length.textContent = String(Array.from(input.value || "").length); };
      input.addEventListener("input", syncLength);
      syncLength();
    }

    root.querySelector("[data-store-comment-login]")?.addEventListener("click", () => openMemberLogin());
    root.querySelector("[data-store-comment-form]")?.addEventListener("submit", event => submitStoreComment(event, storeId));
    void loadStoreComments(storeId, 1);
  }

  function cssEscape(value){
    if(window.CSS?.escape) return CSS.escape(String(value ?? ""));
    return String(value ?? "").replace(/["\\]/g, "\\$&");
  }

  async function loadStoreComments(storeId, page=1){
    const root = $(`[data-store-comments="${cssEscape(storeId)}"]`);
    if(!root) return;
    const list = root.querySelector("[data-store-comment-list]");
    const pagination = root.querySelector("[data-store-comment-pagination]");
    if(list) list.innerHTML = `<div class="app-state">한마디를 불러오는 중…</div>`;

    const { data, error } = await sb.rpc("biteboss_store_comments_v7582", {
      p_store_id:storeId,
      p_page:Math.max(1, Number(page || 1)),
      p_page_size:10
    });

    if(error){
      console.warn("BiteBoss store comments:", error);
      if(list) setRetryState(list, "한마디를 불러오지 못했습니다.", () => loadStoreComments(storeId, page));
      return;
    }

    const payload = data && typeof data === "object" ? data : {};
    const items = Array.isArray(payload.items) ? payload.items : [];
    const total = Math.max(0, Number(payload.total || 0));
    const safePage = Math.max(1, Number(payload.page || page || 1));
    storeCommentState.set(String(storeId), { page:safePage, total });

    const count = root.querySelector("[data-store-comment-count]");
    if(count) count.textContent = String(total);

    if(list){
      list.innerHTML = items.length
        ? items.map(comment => storeCommentMarkup(comment)).join("")
        : `<div class="store-comment-empty">한마디 없음</div>`;
    }

    bindStoreCommentRows(root, storeId);
    renderPagination(pagination, safePage, total, 10, next => loadStoreComments(storeId, next));
  }

  function commentYoutubeId(value){
    const text=String(value || "");
    const match=text.match(/https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?[^\s]*v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{6,15})[^\s]*/i);
    return match ? match[1] : "";
  }

  function commentYoutubeEmbed(body){
    const id=commentYoutubeId(body);
    if(!id) return "";
    return `<div class="store-comment-youtube"><iframe src="https://www.youtube-nocookie.com/embed/${escapeAttr(id)}" title="YouTube 영상" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`;
  }

  function commentVisibleBody(body){
    const text=String(body || "");
    if(!commentYoutubeId(text)) return text;
    return text
      .replace(/https?:\/\/(?:www\.)?(?:youtube\.com\/(?:watch\?[^\s]*v=|shorts\/|embed\/)|youtu\.be\/)[^\s]+/ig,"")
      .replace(/[ \t]+\n/g,"\n")
      .replace(/\n{3,}/g,"\n\n")
      .trim();
  }

  const PINNED_MARK = '<span class="store-comment-pinned" role="img" aria-label="고정된 댓글"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 3h6.8a.9.9 0 0 1 .5 1.6l-1.2 1V10l2.9 2.9a1 1 0 0 1-.7 1.7H13V20l-1 2-1-2v-5.4H7.1a1 1 0 0 1-.7-1.7L9.3 10V5.6l-1.2-1A.9.9 0 0 1 8.6 3z"/></svg></span>';
  function storeCommentMarkup(comment){
    const nickname = String(comment.nickname || "사용자");
    const time = formatCommentTime(comment.created_at);
    const edited = comment.edited_at ? " · 수정됨" : "";

    return       `<article class="store-comment-row ${comment.is_pinned ? "is-pinned" : ""}" data-store-comment-id="${escapeAttr(comment.id)}">
        <button class="store-comment-profile" type="button" data-player-profile="${escapeAttr(comment.user_id || "")}" aria-label="${escapeAttr(nickname)} 프로필">
          ${bossAvatarMarkup(comment.avatar_url || "", nickname, "store-comment-avatar")}
        </button>
        <div class="store-comment-copy">
          <div class="store-comment-topline">
            <div class="store-comment-identity">
              <button type="button" class="store-comment-name" data-player-profile="${escapeAttr(comment.user_id || "")}">${escapeHtml(nickname)}</button>
              <time>${escapeHtml(time + edited)}</time>${comment.is_pinned ? PINNED_MARK : ''}
            </div>
            <div class="store-comment-actions">
              ${comment.is_mine ? `<button type="button" data-comment-edit>수정</button><button type="button" data-comment-delete>삭제</button>` : `<button type="button" data-comment-report>신고</button>`}
            </div>
          </div>
          ${commentVisibleBody(comment.body || "") ? `<p>${escapeHtml(commentVisibleBody(comment.body || ""))}</p>` : ""}
          ${commentYoutubeEmbed(comment.body || "")}
        </div>
      </article>`;
  }

  function bindStoreCommentRows(root, storeId){
    root.querySelectorAll("[data-store-comment-id]").forEach(row => {
      const id = String(row.dataset.storeCommentId || "");
      row.querySelector("[data-comment-edit]")?.addEventListener("click", async () => {
        const bodyEl = row.querySelector(".store-comment-copy p");
        const current = String(bodyEl?.textContent || "");
        const next = await prompt("한마디 수정", current);
        if(next === null) return;
        const body = String(next).trim();
        if(!body || Array.from(body).length > 120){
          toast("한마디는 1~120자로 작성해 주세요.");
          return;
        }
        const { data, error } = await sb.rpc("biteboss_store_comment_update_v7582", { p_comment_id:id, p_body:body });
        if(error || !data?.ok){
          toast("수정하지 못했습니다.");
          return;
        }
        const state = storeCommentState.get(String(storeId));
        await loadStoreComments(storeId, state?.page || 1);
      });

      row.querySelector("[data-comment-delete]")?.addEventListener("click", async () => {
        if(!await confirm("이 한마디를 삭제할까요?")) return;
        const { data, error } = await sb.rpc("biteboss_store_comment_delete_v7582", { p_comment_id:id });
        if(error || !data?.ok){
          toast("삭제하지 못했습니다.");
          return;
        }
        const state = storeCommentState.get(String(storeId));
        await loadStoreComments(storeId, state?.page || 1);
      });

      row.querySelector("[data-comment-report]")?.addEventListener("click", async () => {
        if(!playerSession?.authenticated){
          openMemberLogin();
          return;
        }
        const { data, error } = await sb.rpc("biteboss_store_comment_report_v7582", { p_comment_id:id, p_reason:"user_report" });
        if(error || !data?.ok){
          const code = String(data?.error || error?.message || "");
          toast(code.includes("ALREADY_REPORTED") ? "이미 신고한 한마디입니다." : "신고하지 못했습니다.");
          return;
        }
        toast("신고가 접수되었습니다.");
      });
    });
  }

  async function submitStoreComment(event, storeId){
    event.preventDefault();
    if(!playerSession?.authenticated){
      openMemberLogin();
      return;
    }
    const form = event.currentTarget;
    const input = form.elements.body;
    const button = form.querySelector('button[type="submit"]');
    const status = form.querySelector("[data-store-comment-status]");
    const body = String(input?.value || "").trim();

    if(!body || Array.from(body).length > 120){
      if(status) status.textContent = "1~120자로 작성해 주세요.";
      return;
    }

    if(button) button.disabled = true;
    if(status) status.textContent = "등록 중…";
    try{
      const { data, error } = await sb.rpc("biteboss_store_comment_create_v7582", {
        p_store_id:storeId,
        p_body:body
      });
      if(error || !data?.ok){
        const code = String(data?.error || error?.message || "");
        if(status) status.textContent = code.includes("COMMENT_COOLDOWN")
          ? "잠시 후 다시 작성해 주세요."
          : "등록하지 못했습니다.";
        return;
      }
      form.reset();
      const length = form.querySelector("[data-store-comment-length]");
      if(length) length.textContent = "0";
      if(status) status.textContent = "";
      await loadStoreComments(storeId, 1);
    }finally{
      if(button) button.disabled = false;
    }
  }

  function formatCommentTime(value){
    if(!value) return "";
    const date = new Date(value);
    const time = date.getTime();
    if(!Number.isFinite(time)) return "";
    const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
    if(seconds < 60) return "방금 전";
    const minutes = Math.floor(seconds / 60);
    if(minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    if(hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours / 24);
    if(days < 7) return `${days}일 전`;

    const now = new Date();
    const options = date.getFullYear() === now.getFullYear()
      ? { month:"numeric", day:"numeric" }
      : { year:"numeric", month:"numeric", day:"numeric" };
    return date.toLocaleDateString("ko-KR", options);
  }


  function shouldShowStoreManagerCard({ isBoss = false, options = {} } = {}){
    // A player who currently owns this territory is in the Boss flow, not the store-owner claim flow.
    // Explicitly hidden entry points (profile battle history, compact activity views, etc.) also stay hidden.
    return !isBoss && options?.showStoreManagerCard !== false;
  }

  function smoothScrollToStoreOwner(ownerSection, afterScroll){
    if(!ownerSection){
      afterScroll?.();
      return;
    }

    const modalCard = ownerSection.closest(".modal-card");
    if(!modalCard){
      ownerSection.scrollIntoView({ behavior:"smooth", block:"start" });
      afterScroll?.();
      return;
    }

    const targetTop = Math.max(
      0,
      modalCard.scrollTop + ownerSection.getBoundingClientRect().top - modalCard.getBoundingClientRect().top
    );

    if(Math.abs(modalCard.scrollTop - targetTop) <= 2){
      afterScroll?.();
      return;
    }

    let completed = false;
    let fallbackTimer = 0;
    const complete = () => {
      if(completed) return;
      completed = true;
      if(fallbackTimer) window.clearTimeout(fallbackTimer);
      modalCard.removeEventListener("scrollend", complete);
      afterScroll?.();
    };

    modalCard.addEventListener("scrollend", complete, { once:true });
    modalCard.scrollTo({ top:targetTop, behavior:"smooth" });
    fallbackTimer = window.setTimeout(complete, 650);
  }

  function hasStoreManagerAccount(store = {}, request = {}){
    const truthyFlags = [
      store.has_store_admin, store.store_admin_exists, store.manager_exists, store.has_manager,
      store.admin_account_exists, store.store_admin_active, request.store_admin_exists,
      request.manager_exists, request.account_exists, request.activated, request.is_activated
    ];
    if(truthyFlags.some(value => value === true || String(value).toLowerCase() === "true")) return true;

    const ids = [
      store.store_admin_id, store.store_admin_user_id, store.manager_user_id, store.manager_id,
      store.admin_user_id, store.store_admin_username, request.store_admin_id,
      request.store_admin_user_id, request.manager_user_id, request.manager_id,
      request.store_admin_username
    ];
    if(ids.some(value => String(value || "").trim())) return true;

    const activatedAt = request.activated_at || request.account_activated_at || request.store_admin_activated_at || store.store_admin_activated_at;
    return Boolean(String(activatedAt || "").trim());
  }

  function getStoreOwnerClaimState(store = {}, request = {}, isPartner = false){
    if(hasStoreManagerAccount(store, request)) return "managed";
    const status = String(request?.status || "").trim().toLowerCase();
    const activationCode = String(request?.activation_code || "").trim();
    if(status === "approved" && activationCode) return "approved";
    if(status === "pending") return "pending";
    if(isPartner) return "partner";
    if(status === "rejected") return "rejected";
    return "available";
  }

  function renderPartnerRequestCard(store, request, isPartner){
    const ownerState=getStoreOwnerClaimState(store,request,isPartner);
    const activationCode=String(request?.activation_code || "").trim();
    if(ownerState === "managed" || ownerState === "partner") return "";

    if(ownerState === "approved"){
      return `
        <section class="store-owner-conversion approved">
          <span class="store-owner-kicker">매장 관리자</span>
          <strong>제휴 승인 완료</strong>
          <p>활성화 코드로 관리자 계정을 만들어 주세요.</p>
          <code>${escapeHtml(activationCode)}</code>
          <button id="detailPartnerAdmin" class="primary-btn" type="button">매장 관리자 열기</button>
        </section>`;
    }
    if(ownerState === "pending"){
      return `
        <section class="store-owner-conversion pending">
          <strong>제휴 신청 확인 중</strong>
          <p>확인이 끝나면 이 화면에서 알려드립니다.</p>
        </section>`;
    }

    return `
      <button id="detailPartnerRequest" type="button"><span>매장 제휴 안내</span><i aria-hidden="true">›</i></button>`;
  }

  async function recordGrowthEvent(storeId, eventType, payload = {}){
    if(!playerSession?.authenticated || !storeId) return;
    try{
      await sb.rpc("biteboss_record_growth_event_v63", {
        p_store_id:storeId,
        p_event_type:String(eventType || "share"),
        p_payload:payload || {}
      });
    }catch(error){
      console.warn("BiteBoss growth event:", error);
    }
  }

  async function shareBossCard({
    store,
    bossName,
    bossDefense,
    protectedNow,
    protectionUntil,
    myPower,
    isBoss=false,
    context="store_detail"
  }){
    const canvas=document.createElement("canvas");
    canvas.width=1080;
    canvas.height=1350;
    const ctx=canvas.getContext("2d");

    const storeName=String(store?.name||"매장").trim();
    const place=[store?.city,store?.district].filter(Boolean).join(" ");
    const owner=String(bossName||"").trim();
    const headline=isBoss ? "점령 완료" : owner ? "지금 보스는" : "보스를 기다리는 중";
    const dateText=new Intl.DateTimeFormat("ko-KR",{year:"numeric",month:"long",day:"numeric",timeZone:"Asia/Seoul"}).format(new Date());
    const family='"BiteBoss Sans",-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif';
    try{ await document.fonts?.load?.(`800 120px ${family}`, headline+owner+storeName+place+dateText+"Bite Boss"); }catch{}

    // Shrinks the type until the text fits; very long names end with an ellipsis.
    const line=(text,y,size,weight=800,min=44)=>{
      let value=String(text||""), px=size;
      ctx.font=`${weight} ${px}px ${family}`;
      while(ctx.measureText(value).width>936 && px>min){ px-=4; ctx.font=`${weight} ${px}px ${family}`; }
      while(ctx.measureText(value).width>936 && value.length>2) value=`${Array.from(value.replace(/…$/,"")).slice(0,-1).join("")}…`;
      ctx.fillText(value,72,y);
    };

    ctx.fillStyle=isBoss ? "#d72f38" : "#0b0b0d";
    ctx.fillRect(0,0,1080,1350);
    ctx.fillStyle="#fff";
    ctx.save();
    ctx.translate(48,64);
    ctx.scale(11,11);
    ctx.fill(new Path2D("M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"));
    ctx.restore();
    line(headline,790,150);
    if(owner) line(owner,892,72,700);
    ctx.fillRect(72,966,936,2);
    line(storeName,1068,68,700);
    if(place) line(place,1128,38,400,32);
    line(`Bite Boss · ${dateText}`,1262,32,500,28);

    const blob=await new Promise((resolve,reject)=>
      canvas.toBlob(b=>b?resolve(b):reject(new Error("CARD_EXPORT_FAILED")),"image/png")
    );
    const file=new File(
      [blob],
      `biteboss-${storeName.replace(/[^a-z0-9가-힣_-]+/gi,"-")}.png`,
      {type:"image/png"}
    );

    let shared=false;
    try{
      if(navigator.share&&navigator.canShare?.({files:[file]})){
        await navigator.share({
          files:[file],
          title:`${storeName} · Bite Boss`,
          text:`${storeName} · Bite Boss`
        });
        shared=true;
      }
    }catch(error){
      if(error?.name==="AbortError") return;
    }

    if(!shared){
      const url=URL.createObjectURL(blob);
      const a=document.createElement("a");
      a.href=url;
      a.download=file.name;
      a.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }

    await recordGrowthEvent(store?.id, shared ? "share_card_shared" : "share_card_saved", {
      context,
      is_boss:Boolean(isBoss)
    });
  }


  function closeBenefitPassScreen(options = {}){
    benefitPassTimer = clearIntervalRef(benefitPassTimer);
    activeBenefitOfferId = "";
    const screen=$("#benefitPassScreen");
    screen?.classList.add("hidden");
    screen?.classList.remove("is-expired");
    setText("#benefitPassCode", ""); void renderBenefitQr("");
    $("#benefitPassCodePanel")?.classList.add("hidden");
    hideBenefitPromo();
    const retry=$("#benefitPassRetry");
    retry?.classList.add("hidden");
    if(options.restoreFocus === false) return;
    const returnFocus=benefitPassReturnFocus;
    benefitPassReturnFocus=null;
    window.requestAnimationFrame(() => returnFocus?.focus?.({preventScroll:true}));
  }

  function benefitPassToken(data){
    // Only display a valid server-issued code; never generate a replacement locally.
    const fields=[data?.token,data?.pass_token,data?.code].filter(value=>value!==undefined && value!==null && value!=="");
    const tokens=fields.map(value=>typeof value==="string" ? value.trim().toUpperCase() : "");
    if(!tokens.length || tokens.some(token=>!/^[A-F0-9]{8}$/.test(token) || token!==tokens[0])) return "";
    return tokens[0];
  }

  // The staff scans this; the code under it is there for when a camera does not work.
  async function renderBenefitQr(token){
    const target=$("#benefitPassQr");
    if(!target) return;
    target.replaceChildren();
    target.dataset.code=token;
    target.hidden=!token;
    if(!token) return;
    const ready=window.QRCode || await ensureRuntimeDependency("qrcode");
    if(target.dataset.code!==token) return;
    if(!ready || !window.QRCode){ target.hidden=true; return; }
    new QRCode(target,{ text:token, width:420, height:420, correctLevel:QRCode.CorrectLevel.M });
    target.removeAttribute("title");
  }

  function openBenefitPassScreen(data, offerId){
    const screen=$("#benefitPassScreen");
    if(!screen) return;
    const token=benefitPassToken(data);
    const expiresAt=new Date(data?.expires_at || "").getTime();
    if(!token || !Number.isFinite(expiresAt) || expiresAt<=Date.now()){
      toast("혜택을 불러오지 못했습니다. 다시 시도해 주세요.");
      return;
    }
    benefitPassTimer = clearIntervalRef(benefitPassTimer);
    benefitPassReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    activeBenefitOfferId=String(offerId || "");
    setText("#benefitPassLiveLabel","사용 전");
    setText("#benefitPassCode",token);
    $("#benefitPassCodePanel")?.classList.toggle("hidden",!token);
    void renderBenefitQr(token);
    const role=String(data?.player_role || "").toLowerCase();
    setText("#benefitPassStore", data?.store_name || "매장");
    setText("#benefitPassTitle", data?.offer_title || "매장 혜택");
    const description=String(data?.offer_description || data?.description || "").trim();
    const descEl=$("#benefitPassDescription");
    if(descEl){
      descEl.textContent=description;
      descEl.classList.toggle("hidden", !description);
    }
    const nickname=String(data?.player_nickname || profile?.nickname || "").trim();
    const roleLabel=role === "crew" ? "보스 크루" : role === "boss" ? "보스" : "방문자";
    setText("#benefitPassIdentity", [nickname, roleLabel].filter(Boolean).join(" · "));

    const liveInstruction="직원에게 이 QR을 보여주세요.";
    const retry=$("#benefitPassRetry");
    const fullTime=Math.max(1, expiresAt - Date.now());
    const tick=()=>{
      const now=new Date();
      const clock=$("#benefitPassClock");
      if(clock) clock.textContent=new Intl.DateTimeFormat("ko-KR",{hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).format(now);
      const remaining=Number.isFinite(expiresAt) ? Math.max(0, expiresAt - Date.now()) : 0;
      const totalSeconds=Math.ceil(remaining/1000);
      const minutes=Math.floor(totalSeconds/60);
      const seconds=totalSeconds%60;
      const countdown=$("#benefitPassCountdown");
      if(countdown) countdown.textContent=`${String(minutes).padStart(2,"0")}:${String(seconds).padStart(2,"0")}`;
      const bar=$("#benefitPassBar");
      if(bar) bar.style.transform=`scaleX(${Math.min(1, remaining/fullTime) || 0})`;
      const expired=remaining <= 0;
      screen.classList.toggle("is-expired", expired);
      retry?.classList.toggle("hidden", !expired);
      if(expired){
        setText("#benefitPassInstruction", "시간이 지났습니다. 다시 인증하면 새로 열립니다.");
        setText("#benefitPassCode", ""); void renderBenefitQr("");
        $("#benefitPassCodePanel")?.classList.add("hidden");
        setText("#benefitPassLiveLabel", "만료");
        benefitPassTimer = clearIntervalRef(benefitPassTimer);
      }else{
        setText("#benefitPassInstruction", liveInstruction);
      }
    };

    screen.classList.remove("hidden","is-expired");
    void renderBenefitPromo(data?.store_id || activeStoreDetailId);
    retry?.classList.add("hidden");
    tick();
    if(expiresAt>Date.now()) benefitPassTimer=window.setInterval(tick,1000);
    $("#benefitPassClose")?.focus?.({preventScroll:true});
  }

  async function createBenefitPass(offerId){
    if(!offerId || benefitPassRequestInFlight) return;
    benefitPassRequestInFlight=true;
    try{
      const { data, error } = await sb.rpc("biteboss_create_offer_pass", {
        p_offer_id:offerId
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인 후 혜택을 사용할 수 있습니다.",
          OFFER_NOT_FOUND:"현재 사용할 수 없는 혜택입니다.",
          RATE_LIMITED:"요청이 많습니다. 잠시 후 다시 시도하세요.",
          ALREADY_REDEEMED:"이미 사용한 혜택입니다.",
          STORE_NOT_PARTNERED:"제휴 매장에서만 사용할 수 있습니다.",
          ROLE_REQUIRED:data?.minimum_role === "boss"
            ? "현재 보스만 사용할 수 있는 혜택입니다."
            : "현재 크루 이상만 사용할 수 있는 혜택입니다."
        })[data?.error] || "혜택 화면을 열지 못했습니다.";

        toast(message);
        return;
      }

      openBenefitPassScreen(data, offerId);
    }catch(error){
      console.warn("BiteBoss benefit pass request failed");
      toast("혜택 화면을 열지 못했습니다.");
    }finally{
      benefitPassRequestInFlight=false;
    }
  }


  function renderHomeNearbyBosses(){
    const box = $("#homeNearbyBosses");
    if(!box) return;

    const nearby = stores.slice(0, 8);
    box.innerHTML = nearby.map(store => {
      const boss = store.current_boss_nickname || "보스 없음";
      const label = formatDistance(store.distance_m)
        ? `${store.name} · ${formatDistance(store.distance_m)}`
        : store.name;
      const avatar = String(store.current_boss_avatar_url || "").trim();
      return `
        <button class="nearby-boss" type="button" data-tab="stores">
          ${boss !== "보스 없음"
            ? bossAvatarMarkup(avatar, boss, "nearby-avatar")
            : `<span class="nearby-avatar boss-avatar-fallback" aria-hidden="true"></span>`}
          <strong>${escapeHtml(boss)}</strong>
          <small>${escapeHtml(label)}</small>
        </button>
      `;
    }).join("") || `
      <button class="nearby-empty" type="button" data-tab="stores">
        <strong>주변 매장이 아직 없습니다.</strong>
        <small>위치 권한을 허용하면 가까운 보스를 찾습니다.</small>
      </button>
    `;

    $$("#homeNearbyBosses [data-tab]").forEach(btn => btn.onclick = () => openTab(btn.dataset.tab));
  }

  function attachActivityRowHandlers(scope){
    const root = scope || document;
    [...root.querySelectorAll("[data-activity-store]")].forEach(button => {
      button.onclick = event => {
        const storeId = button.dataset.activityStore;
        if(!storeId) return;
        const fromProfileBattleLog = Boolean(button.closest("#profileRecentActivity"));
        if(fromProfileBattleLog){
          event?.preventDefault?.();
          event?.stopPropagation?.();
        }
        openStoreDetail(storeId, {
          source:fromProfileBattleLog ? "profile_battle" : "activity",
          showStoreManagerCard:!fromProfileBattleLog
        });
      };
    });
  }

  function activityTimestamp(row, type){
    const value = type === "visit"
      ? (row.claimed_at || row.visited_at || row.created_at)
      : row.created_at;
    const time = new Date(value || 0).getTime();
    return Number.isFinite(time) ? time : 0;
  }

  function profileActivityItems(){
    const battles = profileActivityRows.map(row => ({
      type:"battle",
      row,
      time:activityTimestamp(row,"battle")
    }));
    // One stay writes both a visit and a result. The result already says the person was there.
    const visits = visitRows.map(row => ({
      type:"visit",
      row,
      time:activityTimestamp(row,"visit")
    })).filter(visit => !battles.some(battle =>
      String(battle.row.store_id || "") === String(visit.row.store_id || "") && Math.abs(battle.time - visit.time) < 600000
    ));
    return [...battles,...visits].sort((a,b) => b.time-a.time);
  }

  function activityStoreState(row = {}){
    const storeId = String(row.store_id || "").trim();
    const storeDeleted = Boolean(row.store_deleted || !storeId);
    const storeName = String(row.store_name || (storeDeleted ? "삭제된 매장" : "매장")).trim();
    return { storeId, storeDeleted, storeName };
  }

  // What happened, in one sentence, from my side.
  function battleActivityCopy(row){
    const result = String(row.result || "");
    const side = String(row.viewer_side || "");
    const rival = String(row.actor_name || "").trim();
    const { storeName } = activityStoreState(row);
    const copy = (mark, detail) => ({ storeName, mark, detail });
    if(result === "boss_win"){
      if(side === "defender") return copy("lost", rival ? `점령 상실 · ${rival}` : "점령 상실");
      if(side === "org_defender") return copy("lost", "크루 점령 상실");
      if(side === "org_challenger") return copy("crown", rival ? `크루 점령 · ${rival}` : "크루 점령");
      return copy("crown", "점령 성공");
    }
    if(result === "crew"){
      if(side === "defender") return copy("shield", rival ? `방어 성공 · ${rival}` : "방어 성공");
      if(side === "org_defender") return copy("shield", "크루 방어 성공");
      if(side === "org_challenger") return copy("lost", "크루 도전 실패");
      return copy("lost", "도전 실패");
    }
    if(result === "boss_visit") return copy("shield", "점령 유지");
    if(result === "boss_reclaim") return copy("crown", "점령 연장");
    return copy("lost", "보스 도전");
  }

  const ACTIVITY_MARK_SVG = Object.freeze({
    crown:CROWN_SVG,
    shield:SEAT_STATE_SVG.shield,
    lost:SEAT_STATE_SVG.swords,
    visit:STORE_ACTION_SVG.route
  });

  function profileActivityLine(item){
    const row = item.row || {};
    const isVisit = item.type === "visit";
    const { storeId, storeDeleted, storeName } = activityStoreState(row);
    const copy = isVisit ? { storeName, mark:"visit", detail:"방문" } : battleActivityCopy(row);
    const tag = storeDeleted ? "div" : "button";
    const attrs = storeDeleted ? 'role="group"' : `type="button" ${isVisit ? "data-visit-store" : "data-activity-store"}="${escapeAttr(storeId)}"`;
    const time = isVisit ? (row.claimed_at || row.visited_at || row.created_at) : row.created_at;
    return `
      <${tag} class="activity-line ${storeDeleted ? "is-deleted-store" : ""}" ${attrs}>
        <i class="activity-mark is-${copy.mark}" aria-hidden="true">${ACTIVITY_MARK_SVG[copy.mark]}</i>
        <span><strong>${escapeHtml(copy.storeName)}</strong><small>${escapeHtml(copy.detail)}</small></span>
        <time>${escapeHtml(formatActivityTime(time))}</time>
      </${tag}>`;
  }

  function renderProfileRecentActivity(limit = 5){
    const box=$("#profileRecentActivity");
    if(!box) return;
    const items=profileActivityItems();
    const visible=Number.isFinite(Number(limit)) ? items.slice(0,Number(limit)) : items;
    const allBtn=$("#profileActivityAllBtn");
    if(allBtn) allBtn.classList.toggle("hidden",items.length <= 5);
    // An empty card says nothing: the section appears with the first record.
    $("#profileRecentActivitySection")?.classList.toggle("hidden",!items.length);

    box.innerHTML=visible.map(profileActivityLine).join("");

    attachProfileRecentActivityHandlers(box);
  }

  function attachProfileRecentActivityHandlers(root){
    [...root.querySelectorAll("[data-activity-store]")].forEach(row => {
      row.addEventListener("click", () => {
        const storeId=String(row.dataset.activityStore || "").trim();
        if(storeId) openStoreDetail(storeId,{source:"profile_activity",showStoreManagerCard:false});
      });
    });
    [...root.querySelectorAll("[data-visit-store]")].forEach(row => {
      row.addEventListener("click", () => {
        const storeId=String(row.dataset.visitStore || "").trim();
        if(storeId) openStoreDetail(storeId,{source:"profile_visit",showStoreManagerCard:false});
      });
    });
  }

  function profileActivityAllPageCount(){
    return Math.max(1,Math.ceil(profileActivityItems().length / PROFILE_ACTIVITY_ALL_PAGE_SIZE));
  }

  function renderProfileActivityAllPage(){
    const body=$("#modalBody");
    if(!body) return;
    const items=profileActivityItems();
    const pageCount=profileActivityAllPageCount();
    profileActivityAllPage=Math.min(Math.max(1,profileActivityAllPage),pageCount);
    const start=(profileActivityAllPage-1)*PROFILE_ACTIVITY_ALL_PAGE_SIZE;
    const pageItems=items.slice(start,start+PROFILE_ACTIVITY_ALL_PAGE_SIZE);

    body.innerHTML=`
      <div class="profile-activity-all">
        ${pageItems.length ? pageItems.map(profileActivityLine).join("") : `<div class="profile-record-empty">활동 기록 없음</div>`}
      </div>
      ${items.length > PROFILE_ACTIVITY_ALL_PAGE_SIZE ? `
        <nav class="list-pagination profile-activity-pagination" aria-label="전체 활동 페이지">
          <button type="button" class="pagination-btn" data-profile-activity-page="prev" ${profileActivityAllPage<=1 ? "disabled" : ""} aria-label="이전 페이지">이전</button>
          <span class="pagination-status" aria-live="polite"><b>${profileActivityAllPage}</b><span>/ ${pageCount}</span></span>
          <button type="button" class="pagination-btn" data-profile-activity-page="next" ${profileActivityAllPage>=pageCount ? "disabled" : ""} aria-label="다음 페이지">다음</button>
        </nav>
      ` : ""}
    `;

    attachProfileRecentActivityHandlers(body);
    body.querySelector('[data-profile-activity-page="prev"]')?.addEventListener("click",()=>{
      if(profileActivityAllPage<=1) return;
      profileActivityAllPage-=1;
      renderProfileActivityAllPage();
      body.scrollTo?.({top:0,behavior:"smooth"});
    });
    body.querySelector('[data-profile-activity-page="next"]')?.addEventListener("click",()=>{
      if(profileActivityAllPage>=pageCount) return;
      profileActivityAllPage+=1;
      renderProfileActivityAllPage();
      body.scrollTo?.({top:0,behavior:"smooth"});
    });
  }

  function openProfileActivityAll(){
    profileActivityAllPage=1;
    openModal("전체 활동",`<div class="profile-record-empty">활동 기록을 불러오는 중입니다.</div>`,{type:"detail-sheet"});
    renderProfileActivityAllPage();
  }


  async function loadGameActivity(){
    const homeBox = $("#homeActivity");
    const profileBox = $("#profileRecentActivity");

    if(!playerSession?.authenticated){
      if(homeBox) homeBox.innerHTML = `<div class="activity-empty">로그인 후 전투 기록을 확인할 수 있습니다.</div>`;
      if(profileBox) profileBox.innerHTML = `<div class="activity-empty">로그인 후 활동 기록을 확인할 수 있습니다.</div>`;
      return;
    }

    const [activityResult,reclaimResult,hunterResult] = await Promise.all([
      sb.rpc("biteboss_game_activity", { p_limit:30 }),
      sb.rpc("biteboss_reclaim_activity_v8280", { p_limit:30 }),
      Promise.resolve(sb.rpc("biteboss_my_hunter_losses_v1083")).catch(error => ({ error }))
    ]);

    if(activityResult.error){
      console.warn("BiteBoss activity:", activityResult.error);
      if(homeBox) homeBox.innerHTML = `<div class="activity-empty">활동 기록을 불러오지 못했습니다.</div>`;
      setRetryState(profileBox, "활동 기록을 불러오지 못했습니다.", loadGameActivity);
      return;
    }
    if(reclaimResult.error && !String(reclaimResult.error?.message || "").includes("biteboss_reclaim_activity_v8280")){
      console.warn("BiteBoss reclaim activity:", reclaimResult.error);
    }

    const baseRows = Array.isArray(activityResult.data) ? activityResult.data : [];
    const reclaimRows = Array.isArray(reclaimResult.data) ? reclaimResult.data : [];
    const seenReclaims = new Set();
    const hunterRows = Array.isArray(hunterResult?.data) ? hunterResult.data : [];
    const rows = [...baseRows,...reclaimRows,...hunterRows]
      .sort((a,b) => new Date(b?.created_at || 0).getTime() - new Date(a?.created_at || 0).getTime())
      .filter(row => {
        if(String(row?.result || "") !== "boss_reclaim") return true;
        const createdAt = new Date(row?.created_at || 0).getTime();
        const bucket = Number.isFinite(createdAt) ? Math.floor(createdAt / 90000) : 0;
        const key = `${String(row?.store_id || "")}:${bucket}`;
        if(seenReclaims.has(key)) return false;
        seenReclaims.add(key);
        return true;
      })
      .slice(0,30);
    profileActivityRows = rows;

    if(homeBox){
      homeBox.innerHTML = renderActivityRows(rows.slice(0,5), true);
      attachActivityRowHandlers(homeBox);
    }
    if(profileBox) renderProfileRecentActivity();
  }

  function renderActivityRows(rows, compact){
    if(!rows.length){
      return `<div class="activity-empty">${compact ? "활동 기록 없음" : "활동 기록 없음"}</div>`;
    }

    return rows.map(row => {
      const result = String(row.result || "");
      const actor = row.actor_name || "사용자";
      const defender = row.defender_name || "보스";
      const { storeId, storeDeleted, storeName } = activityStoreState(row);

      const perspective = String(row.viewer_side || "");
      let title = "보스 도전";
      let detail = `${actor} → ${defender}`;

      if(result === "boss_win"){
        if(perspective === "defender") title = "보스 상실";
        else if(perspective === "org_defender") title = "크루 점령지 상실";
        else if(perspective === "org_challenger") title = "크루 점령";
        else title = "보스 점령";
        detail = perspective === "defender" || perspective === "org_defender" ? actor : actor;
      }else if(result === "crew"){
        if(perspective === "defender") title = "방어 성공";
        else if(perspective === "org_defender") title = "크루 방어 성공";
        else if(perspective === "org_challenger") title = "크루 점령 실패";
        else title = "점령 실패";
        detail = actor;
      }else if(result === "boss_visit"){
        title = "방어 유지";
        detail = actor;
      }else if(result === "boss_reclaim"){
        title = "점령 연장";
        detail = "점령 연장";
      }

      if(compact){
        const scope = row.is_mine ? "나" : row.is_org ? "크루" : "";
        const tag = storeDeleted ? "div" : "button";
        const attrs = storeDeleted
          ? `role="group" data-player-profile="${escapeAttr(row.actor_user_id || "")}"`
          : `type="button" data-activity-store="${escapeAttr(storeId)}" data-player-profile="${escapeAttr(row.actor_user_id || "")}"`;
        return `
          <${tag} class="activity-row is-compact ${storeDeleted ? "is-deleted-store" : ""}" ${attrs}>
            <div class="activity-main">
              <div class="activity-title-row">
                <strong>${escapeHtml(title)}</strong>
                ${scope ? `<span class="activity-scope">${escapeHtml(scope)}</span>` : ""}
              </div>
              <p><b>${escapeHtml(storeName)}</b><span>${escapeHtml(detail)}</span></p>
            </div>
            <time>${escapeHtml(formatActivityTime(row.created_at))}</time>
          </${tag}>
        `;
      }

      const cachedStore = stores.find(item => String(item.id) === storeId) || null;
      const photoUrl = String(
        row.store_photo_url ||
        row.photo_url ||
        cachedStore?.photo_url ||
        ""
      ).trim();
      const fallback = Array.from(String(storeName).trim())[0] || "B";
      const thumb = photoUrl
        ? `<img class="profile-record-thumb" src="${escapeAttr(photoUrl)}" alt="" loading="lazy" decoding="async" />`
        : `<span class="profile-record-thumb profile-record-thumb-fallback" aria-hidden="true">${escapeHtml(fallback)}</span>`;

      const tag = storeDeleted ? "div" : "button";
      const attrs = storeDeleted
        ? `role="group" data-player-profile="${escapeAttr(row.actor_user_id || "")}"`
        : `type="button" data-activity-store="${escapeAttr(storeId)}" data-player-profile="${escapeAttr(row.actor_user_id || "")}"`;
      return `
        <${tag} class="profile-record-row has-thumb ${storeDeleted ? "is-deleted-store" : ""}" ${attrs}>
          ${thumb}
          <span class="profile-record-main">
            <strong class="profile-record-title">${escapeHtml(title)}</strong>
            <span class="profile-record-meta profile-record-meta-with-time"><span>${escapeHtml(storeName)} · ${escapeHtml(detail)}</span><time class="profile-record-time">${escapeHtml(formatActivityTime(row.created_at))}</time></span>
          </span>
        </${tag}>
      `;
    }).join("");
  }

  function formatActivityTime(value){
    const time = new Date(value).getTime();
    if(!Number.isFinite(time)) return "";
    const diff = Math.max(0,Date.now()-time);
    const minutes = Math.floor(diff/60000);
    if(minutes < 1) return "방금";
    if(minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes/60);
    if(hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours/24);
    if(days < 7) return `${days}일 전`;
    return new Date(value).toLocaleDateString("ko-KR",{month:"numeric",day:"numeric"});
  }


  function rankMeterCacheKey(){
    const playerId = String(
      playerSession?.player_user_id ||
      profile?.user_id ||
      authUser?.id ||
      ""
    ).trim();
    return playerId ? `biteboss-rank-meter:${playerId}` : "";
  }

  function summaryCacheKey(){
    const playerId = String(
      playerSession?.player_user_id ||
      profile?.user_id ||
      authUser?.id ||
      ""
    ).trim();
    return playerId ? `biteboss-summary:${playerId}` : "";
  }

  function cacheRankMeterXp(xp){
    const key = rankMeterCacheKey();
    if(!key) return;
    try{
      localStorage.setItem(key, String(Math.max(0, Number(xp) || 0)));
    }catch{}
  }

  function cacheMemberSummary(data){
    const key = summaryCacheKey();
    if(!key || !data || typeof data !== "object") return;
    try{
      localStorage.setItem(key, JSON.stringify(data));
    }catch{}
  }

  function readCachedMemberSummary(){
    const key = summaryCacheKey();
    if(!key) return null;
    try{
      const value = JSON.parse(localStorage.getItem(key) || "null");
      return value && typeof value === "object" ? value : null;
    }catch{
      return null;
    }
  }

  function paintLevelProgress(progress){
    const left = Math.max(0, progress.target - progress.current);
    setText("#profileNextLevel", `다음 레벨까지 ${left.toLocaleString("ko-KR")} XP`);
    const fill = $("#profileLevelFill");
    if(fill) fill.style.width = `${Math.min(100, Math.round(progress.current / Math.max(1, progress.target) * 100))}%`;
  }

  function paintMemberSummary(data, { cache = false } = {}){
    if(!data || typeof data !== "object") return false;
    summary = data;
    const bossCount = Number(data.active_boss_count || 0);
    const crewCount = Number(data.crew_count || 0);
    const checkins = Number(data.checkin_count || 0);
    const claims = Number(data.claim_count || 0);
    const xp = Math.max(0, Number(data.xp || 0));
    const progress = levelProgressFromXp(xp);
    const level = progress.level;

    setText("#homeBossCount", bossCount);
    setText("#myBossCount", bossCount);
    setText("#myCrewCount", crewCount);
    setText("#myLevel", level);
    paintLevelProgress(progress);
    setText("#homeCheckinCount", checkins);
    setText("#myCheckinCount", checkins);
    setText("#homeStreakCount", claims);
    setText("#homeXp", `Lv ${level} · ${xp} XP`);
    renderOrganizationUi();
    if(hasCapturedBefore() && $("#gamePulse .is-guide")) paintImmediatePartnerBanner();
    updateHomeProtectionMeter(data);
    updateProfileMeter(bossCount);
    updateRankMeter(xp);

    if(cache){
      cacheRankMeterXp(xp);
      cacheMemberSummary(data);
    }
    return true;
  }

  function restoreRankMeter(){
    const liveXp = Number(summary?.xp);
    if(Number.isFinite(liveXp)){
      updateRankMeter(liveXp);
      return true;
    }

    const cachedSummary = readCachedMemberSummary();
    const summaryXp = Number(cachedSummary?.xp);
    if(Number.isFinite(summaryXp) && summaryXp >= 0){
      updateRankMeter(summaryXp);
      return true;
    }

    const key = rankMeterCacheKey();
    if(!key) return false;
    try{
      const raw = localStorage.getItem(key) ?? sessionStorage.getItem(key);
      if(raw === null) return false;
      const cached = Number(raw);
      if(Number.isFinite(cached) && cached >= 0){
        updateRankMeter(cached);
        return true;
      }
    }catch{}
    return false;
  }

  async function loadHome(){
    if(!playerSession?.authenticated){
      resetMemberSummaryUi();
      return;
    }

    // Warm paint first. Read persistent state only when there is no in-memory summary.
    // paintMemberSummary already paints the rank meter, so avoid the old duplicate restore pass.
    if(!summary){
      const cachedMemberSummary = readCachedMemberSummary();
      if(cachedMemberSummary) paintMemberSummary(cachedMemberSummary);
      else restoreRankMeter(); // compatibility with pre-summary-cache builds
    }else{
      updateRankMeter(summary.xp);
    }

    // Many actions refresh home/rank together. Share one in-flight summary RPC instead of
    // issuing duplicate requests that compete with ranking and store requests.
    if(homeLoadPromise) return homeLoadPromise;

    homeLoadPromise = (async () => {
      const { data, error } = await sb.rpc("biteboss_my_summary");
      if(error){
        console.warn(error);
        return;
      }
      paintMemberSummary(data || {}, { cache:true });
    })().finally(() => {
      homeLoadPromise = null;
    });

    return homeLoadPromise;
  }

  function updateHomeProtectionMeter(data){
    const expiresAt = data?.protected_until;
    if(!expiresAt){
      setPageMeter("home", "보스 기록 없음", "-", 0, true);
      return;
    }

    const totalMs = Math.max(1, Number(config.protect_minutes || 60)) * 60 * 1000;
    const remainingMs = Math.max(0, new Date(expiresAt).getTime() - Date.now());
    const name = data.active_store_name || "매장";
    setPageMeter("home", `${name} 보스`, formatRemaining(expiresAt), remainingMs / totalMs * 100, false);
  }

  async function loadHistory(){
    const box = $("#myHistory");
    if(!box) return;

    const { data, error } = await sb.rpc("biteboss_my_history", { p_limit:30 });
    if(error){
      console.warn(error);
      setRetryState(box, "방문 기록을 불러오지 못했습니다.", loadHistory);
      return;
    }

    visitRows = Array.isArray(data) ? data : [];
    renderProfileRecentActivity();
  }

  function renderVisitLog(entries){
    if(Array.isArray(entries)) visitRows=entries;
    renderProfileRecentActivity();
  }


  function resolvePulseStoreId(row){
    if(!row || typeof row !== "object") return "";
    const directCandidates = [row.store_id, row.store?.id, row.storeId]
      .map(value => String(value ?? "").trim())
      .filter(Boolean);

    for(const candidate of directCandidates){
      if(stores.some(store => String(store?.id || "").trim() === candidate)) return candidate;
    }

    const targetName = String(row.store_name || row.name || row.store?.name || "").trim().toLowerCase();
    if(targetName){
      const exact = stores.find(store => String(store?.name || "").trim().toLowerCase() === targetName);
      if(exact?.id) return String(exact.id);
    }

    return directCandidates[0] || "";
  }

  function normalizePulseStore(row){
    if(!row || typeof row !== "object") return null;
    const storeName = row.store_name || row.name || row.store?.name || "매장";
    const storeId = resolvePulseStoreId({...row, store_name:storeName});
    if(!storeId) return null;
    return {
      ...row,
      store_id:storeId,
      store_name:storeName,
      challenges_24h:Number(row.challenges_24h ?? row.challenge_count ?? row.store?.challenges_24h ?? 0)
    };
  }

  function localStoreForPulse(row){
    const id = String(row?.store_id || "").trim();
    const name = String(row?.store_name || "").trim().toLowerCase();
    return stores.find(store => String(store?.id || "").trim() === id)
      || (name ? stores.find(store => String(store?.name || "").trim().toLowerCase() === name) : null)
      || null;
  }


  function nearbyHotRows(rows){
    const seen = new Set();
    return rows
      .map(row => ({ row, store:localStoreForPulse(row) }))
      .filter(item => item.store)
      .sort((a,b) => localStoreDistance(a.store) - localStoreDistance(b.store))
      .filter(item => {
        const id = String(item.store.id);
        if(seen.has(id)) return false;
        seen.add(id);
        return true;
      })
      .map(item => ({
        ...item.row,
        store_id:String(item.store.id),
        store_name:item.store.name || item.row.store_name
      }));
  }

  // PRO status comes from the server (biteboss_public_pro_stores_v102): only
  // "is this store PRO now" is public; plan dates and history are not.
  const PRO_STORE_ID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const proStoreState={ ids:new Set(), checked:new Set(), available:true };
  function bannerStoreId(banner){
    return String(banner?.store_id || banner?.target_store_id || banner?.id || "").trim();
  }
  function isProStoreId(storeId){
    return proStoreState.ids.has(String(storeId || "").toLowerCase());
  }
  async function refreshProStores(storeIds){
    if(!proStoreState.available || !window.sb) return false;
    const wanted=[...new Set((storeIds || []).map(id=>String(id || "").toLowerCase()).filter(id=>PRO_STORE_ID_RE.test(id)))]
      .filter(id=>!proStoreState.checked.has(id)).slice(0,300);
    if(!wanted.length) return false;
    try{
      const { data, error } = await sb.rpc("biteboss_public_pro_stores_v102", { p_store_ids:wanted });
      if(error){
        if(isMissingRpcError(error)) proStoreState.available=false;
        return false;
      }
      wanted.forEach(id=>{ proStoreState.checked.add(id); proStoreState.ids.delete(id); });
      (Array.isArray(data) ? data : []).forEach(row=>{
        const id=String(row?.store_id || row || "").toLowerCase();
        if(PRO_STORE_ID_RE.test(id)) proStoreState.ids.add(id);
      });
      return true;
    }catch{
      return false;
    }
  }
  function resetProStores(){
    proStoreState.checked.clear();
  }

  function publicStorePlan(storeId){
    return {plan:isProStoreId(storeId) ? "pro" : "partner",started_at:null,expires_at:null};
  }

  function currentPartnerBanner(){
    const banners = Array.isArray(config.partner_banners) ? config.partner_banners : [];
    const hasLocation = Boolean(
      lastPosition?.coords &&
      Number.isFinite(Number(lastPosition.coords.latitude)) &&
      Number.isFinite(Number(lastPosition.coords.longitude))
    );
    const eligible = banners.filter(banner => {
      if(!banner?.id || String(banner.status || "active") !== "active") return false;
      // Recommended banners are a PRO feature: once the server has answered,
      // an expired, inactive or non-PRO store is not shown.
      const bannerStore=bannerStoreId(banner).toLowerCase();
      if(proStoreState.checked.has(bannerStore) && !isProStoreId(bannerStore)) return false;
      // The banner must paint immediately when the Stores tab opens.
      // Distance becomes enforceable only after GPS is available; before that, do not
      // incorrectly treat "location not ready" as "store is out of range".
      if(!hasLocation) return true;
      const rawLimit = banner.distance_km ?? 5;
      const limitKm = rawLimit === "all" ? Infinity : Math.max(0, Number(rawLimit));
      if(!Number.isFinite(limitKm)) return true;
      const distanceM = localStoreDistance(banner);
      return Number.isFinite(distanceM) && distanceM <= limitKm * 1000;
    });
    const topPriority = eligible.reduce((max,banner) => Math.max(max, Number(banner.priority || 3)), -Infinity);
    const top = eligible
      .filter(banner => Number(banner.priority || 3) === topPriority)
      .sort((left,right) => localStoreDistance(left) - localStoreDistance(right));
    if(!top.length) return null;
    const slot = Math.floor(Date.now() / (30 * 60 * 1000));
    return top[slot % top.length];
  }

  function partnerBannerMarkup(banner){
    if(!banner) return "";
    const bannerId=String(banner.id || "").trim();
    const explicitStoreId=String(banner.store_id || banner.target_store_id || "").trim();
    const bannerName=String(banner.name || banner.store_name || "").trim();
    // partner_banners.id can be a banner/config row id. Resolve the actual store
    // by an explicit store id first, then legacy id, then the store name.
    const registeredStore =
      (explicitStoreId ? stores.find(store=>String(store.id)===explicitStoreId) : null)
      || (bannerId ? stores.find(store=>String(store.id)===bannerId) : null)
      || (bannerName ? stores.find(store=>String(store.name || "").trim().toLowerCase()===bannerName.toLowerCase()) : null)
      || null;
    const storeId=String(registeredStore?.id || explicitStoreId || bannerId).trim();
    const storeName=String(registeredStore?.name || bannerName || "매장").trim();
    const defaultCopy = String(banner.partnership_status || registeredStore?.partnership_status || "") === "partnered"
      ? "이 매장에서 Bite Boss 혜택을 확인해 보세요."
      : "지금 이 매장을 확인해 보세요.";
    const copy = String(banner.copy || defaultCopy).trim();
    const image = String(
      banner.photo_url
      || banner.store_photo_url
      || cachedPartnerBannerPhoto(storeId)
      || registeredStore?.photo_url
      || ""
    ).trim();
    const visual = image
      ? `<span class="partner-banner-thumb" aria-hidden="true"><img src="${escapeAttr(image)}" alt="" loading="eager" decoding="async" fetchpriority="high" /></span>`
      : `<span class="partner-banner-thumb partner-banner-fallback" aria-hidden="true"></span>`;
    return `<button class="game-pulse-item is-partner-banner" type="button" data-pulse-store="${escapeAttr(storeId)}" data-pulse-name="${escapeAttr(storeName)}">${visual}<strong>${escapeHtml(storeName)}</strong><small>${escapeHtml(copy)}</small></button>`;
  }

  async function hydratePartnerBannerPhoto(banner, { force=false } = {}){
    if(!banner) return;
    const storeId=String(banner.store_id || banner.target_store_id || banner.id || "").trim();
    if(!storeId || partnerBannerPhotoHydration.has(storeId)) return partnerBannerPhotoHydration.get(storeId);
    const immediatePhoto=String(banner.photo_url || banner.store_photo_url || cachedPartnerBannerPhoto(storeId) || "").trim();
    if(immediatePhoto && !force){
      preloadPartnerBannerPhoto(immediatePhoto);
      return immediatePhoto;
    }

    const request=(async()=>{
      try{
        const { data, error }=await sb.rpc("biteboss_store_detail", { p_store_id:storeId });
        if(error) throw error;
        const photos=Array.isArray(data?.photos) ? data.photos : [];
        const cover=photos.find(photo=>Boolean(photo?.is_cover)) || photos[0] || null;
        const imageUrl=String(cover?.image_url || data?.store?.photo_url || "").trim();
        if(!imageUrl) return;

        const current=(Array.isArray(config.partner_banners) ? config.partner_banners : [])
          .find(item=>String(item?.id || item?.store_id || item?.target_store_id || "").trim()===storeId);
        if(current) current.photo_url=imageUrl;
        cachePartnerBannerPhoto(storeId,imageUrl);
        cachePartnerBanners(config.partner_banners);
        preloadPartnerBannerPhoto(imageUrl);
        paintImmediatePartnerBanner();
      }catch(error){
        console.warn("BiteBoss partner banner photo:", error);
      }
    })();
    partnerBannerPhotoHydration.set(storeId,request);
    return request;
  }

  let activeNewsPostId="";
  let activeNewsCategory="ALL";
  let activeNewsPage=1;
  const NEWS_PAGE_SIZE=8;
  let previousNewsTab="home";
  let newsListScrollY=0;

  function openNewsScreen({scrollTop=true}={}){
    const screen=$("#newsScreen");
    if(!screen) return;
    const activeNav=$$(".nav-btn").find(btn=>btn.classList.contains("active") && btn.dataset.tab!=="news");
    if(activeNav?.dataset?.tab) previousNewsTab=activeNav.dataset.tab;
    setHomeViewportLocked(false);
    $$(".page").forEach(page=>page.classList.remove("active"));
    $$(".nav-btn").forEach(btn=>btn.classList.toggle("active",btn.dataset.tab==="news"));
    screen.classList.add("active");
    if(scrollTop) window.scrollTo({top:0,left:0,behavior:"auto"});
  }

  function closeNewsScreen(){
    activeNewsPostId="";
    openTab(previousNewsTab || "home", {historyMode:"replace"});
    resetPublicSeoMeta();
  }

  function showNewsList({restoreScroll=false,historyMode="push"}={}){
    activeNewsPostId="";
    openNewsScreen({scrollTop:!restoreScroll});
    syncNewsUrl(null,historyMode);
    paintNewsSeoMeta(null);
    $("#newsDetail")?.classList.add("hidden");
    $("#newsListView")?.classList.remove("hidden");
    renderNewsList(activeNewsCategory,{page:activeNewsPage,preservePage:restoreScroll});
    if(restoreScroll){
      requestAnimationFrame(()=>window.scrollTo({top:Math.max(0,newsListScrollY),left:0,behavior:"auto"}));
    }
  }

  function renderNewsList(category="ALL",{page=1,preservePage=false}={}){
    const nextCategory=String(category || "ALL").toUpperCase();
    if(!preservePage || nextCategory!==activeNewsCategory) activeNewsPage=1;
    activeNewsCategory=nextCategory;
    const allPosts=publicNewsPosts();
    const filtered=allPosts.filter(post=>activeNewsCategory==="ALL" || post.category===activeNewsCategory);
    const featured=filtered.find(post=>post.featured) || null;
    const listPosts=featured ? filtered.filter(post=>post.id!==featured.id) : filtered;
    const slice=pageSlice(listPosts,page || activeNewsPage,NEWS_PAGE_SIZE);
    activeNewsPage=slice.page;
    const featuredBox=$("#newsFeatured");
    if(featuredBox){
      featuredBox.innerHTML=featured ? newsFeaturedMarkup(featured) : "";
      featuredBox.classList.toggle("hidden",!featured);
    }
    const list=$("#newsList");
    if(list){
      list.innerHTML=slice.rows.length
        ? slice.rows.map((post,index)=>newsCardMarkup(post,{lead:!featured && activeNewsPage===1 && index===0})).join("")
        : `<div class="news-empty${featured ? " is-after-featured" : ""}">${featured ? "이 카테고리의 다른 소식이 없습니다." : "등록된 소식이 없습니다."}</div>`;
    }
    renderPagination("#newsPagination",activeNewsPage,listPosts.length,NEWS_PAGE_SIZE,nextPage=>{
      renderNewsList(activeNewsCategory,{page:nextPage,preservePage:true});
      const top=$("#newsListView")?.getBoundingClientRect?.().top ?? 0;
      window.scrollTo({top:Math.max(0,(window.scrollY || 0)+top-12),left:0,behavior:"auto"});
    });
    $$('[data-news-filter]',$('#newsScreen')).forEach(button=>button.classList.toggle("active",button.dataset.newsFilter===activeNewsCategory));
  }

  function newsBodyImageUrl(rawUrl){
    const raw=String(rawUrl || "").trim();
    if(!/^https?:\/\//i.test(raw)) return "";
    try{
      const url=new URL(raw);
      const path=url.pathname.toLowerCase();
      if(/\.(?:avif|gif|jpe?g|png|webp)(?:$|\?)/i.test(raw) || path.includes("/storage/v1/object/public/") || path.includes("/storage/v1/render/image/public/")) return url.href;
    }catch{}
    return "";
  }

  function newsBodyMedia(post){
    if(post?.image_url) return {type:"image",url:String(post.image_url).trim()};
    const lines=String(post?.body || "").replace(/\r\n?/g,"\n").split("\n");
    for(const line of lines){
      const raw=line.trim();
      if(!/^https?:\/\//i.test(raw)) continue;
      const imageUrl=newsBodyImageUrl(raw);
      if(imageUrl) return {type:"image",url:imageUrl};
      const videoId=youtubeEmbedId(raw);
      if(videoId && /^[A-Za-z0-9_-]{6,20}$/.test(videoId)) return {type:"youtube",url:`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,videoId};
    }
    return null;
  }

  function newsThumbnailMarkup(post,className,priority="lazy"){
    const media=newsBodyMedia(post);
    if(!media?.url) return "";
    return `<span class="${escapeAttr(className)}"><img src="${escapeAttr(media.url)}" alt="" loading="${priority}" decoding="async"${priority==="eager" ? ' fetchpriority="high"' : ""}/></span>`;
  }

  function newsCategoryLabel(category){
    const labels={NOTICE:"공지",EVENT:"이벤트",UPDATE:"업데이트",PEOPLE:"사람들"};
    return labels[String(category || "").toUpperCase()] || "소식";
  }

  function newsFeaturedMarkup(post){
    const date=newsDate(post.updated_at || post.created_at);
    return `
      <a class="news-featured-card" href="${escapeAttr(newsPostPath(post))}" data-news-open="${escapeAttr(post.slug || post.id)}">
        ${newsThumbnailMarkup(post,"news-featured-visual","eager")}
        <span class="news-featured-copy">
          <span class="news-featured-label">대표 소식</span>
          <span class="news-list-meta"><small>${escapeHtml(newsCategoryLabel(post.category))}</small>${date ? `<time>${escapeHtml(date)}</time>` : ""}</span>
          <strong>${escapeHtml(post.title)}</strong>
          ${post.summary ? `<p>${escapeHtml(post.summary)}</p>` : ""}
        </span>
      </a>`;
  }


  function newsDate(value){
    if(!value) return "";
    const date=new Date(value);
    if(!Number.isFinite(date.getTime())) return "";
    try{ return new Intl.DateTimeFormat("ko-KR",{year:"numeric",month:"2-digit",day:"2-digit"}).format(date).replace(/\. /g,".").replace(/\.$/,""); }catch{ return ""; }
  }

  function newsFeedExcerpt(post){
    const summary=String(post?.summary || "").trim();
    if(summary) return summary;
    const body=String(post?.body || "")
      .replace(/https?:\/\/\S+/gi," ")
      .replace(/\s+/g," ")
      .trim();
    if(!body) return "";
    return body.length>110 ? `${body.slice(0,110).trim()}…` : body;
  }

  function newsCardMarkup(post,{compact=false,lead=false}={}){
    const date=newsDate(post.updated_at || post.created_at);
    const classes=["news-list-card"];
    if(compact) classes.push("is-related");
    else classes.push("is-feed");
    if(lead) classes.push("is-lead");
    const excerpt=compact ? String(post.summary || "").trim() : newsFeedExcerpt(post);
    return `
      <a class="${classes.join(" ")}" href="${escapeAttr(newsPostPath(post))}" data-news-open="${escapeAttr(post.slug || post.id)}">
        ${compact ? newsThumbnailMarkup(post,"news-list-visual") : newsThumbnailMarkup(post,"news-feed-visual")}
        <span class="news-list-copy">
          <span class="news-list-meta"><small>${escapeHtml(newsCategoryLabel(post.category))}</small>${date ? `<time>${escapeHtml(date)}</time>` : ""}</span>
          <strong>${escapeHtml(post.title)}</strong>
          ${excerpt ? `<p>${escapeHtml(excerpt)}</p>` : ""}
          ${compact ? '<i aria-hidden="true">›</i>' : ""}
        </span>
      </a>`;
  }

  function newsRelatedPosts(post,limit=3){
    const currentId=String(post?.id || "");
    const category=String(post?.category || "").toUpperCase();
    const byLatest=(a,b)=>{
      const aTime=new Date(a.updated_at || a.created_at || 0).getTime() || 0;
      const bTime=new Date(b.updated_at || b.created_at || 0).getTime() || 0;
      return bTime-aTime;
    };
    const candidates=publicNewsPosts().filter(item=>String(item.id)!==currentId);
    const sameCategory=candidates.filter(item=>item.category===category).sort(byLatest);
    const latest=candidates.filter(item=>item.category!==category).sort(byLatest);
    return [...sameCategory,...latest].slice(0,Math.max(0,Number(limit || 0)));
  }

  function youtubeEmbedId(rawUrl){
    const raw=String(rawUrl || "").trim();
    if(!raw) return "";
    try{
      const url=new URL(raw);
      const host=url.hostname.replace(/^www\./i,"").toLowerCase();
      if(host==="youtu.be") return String(url.pathname.split("/").filter(Boolean)[0] || "").trim();
      if(host==="youtube.com" || host==="m.youtube.com" || host==="music.youtube.com"){
        if(url.pathname==="/watch") return String(url.searchParams.get("v") || "").trim();
        const parts=url.pathname.split("/").filter(Boolean);
        if(["shorts","embed","live"].includes(parts[0])) return String(parts[1] || "").trim();
      }
    }catch{}
    return "";
  }

  function newsBodyMarkup(body){
    const lines=String(body || "").replace(/\r\n?/g,"\n").split("\n");
    const chunks=[];
    let textLines=[];
    const flushText=()=>{
      if(!textLines.length) return;
      chunks.push(`<div class="news-body-text">${escapeHtml(textLines.join("\n"))}</div>`);
      textLines=[];
    };
    for(const line of lines){
      const trimmed=line.trim();
      const imageUrl=/^https?:\/\//i.test(trimmed) ? newsBodyImageUrl(trimmed) : "";
      const videoId=!imageUrl && /^https?:\/\//i.test(trimmed) ? youtubeEmbedId(trimmed) : "";
      if(imageUrl){
        flushText();
        chunks.push(`<img class="news-body-image" src="${escapeAttr(imageUrl)}" alt="" loading="lazy" decoding="async"/>`);
      }else if(videoId && /^[A-Za-z0-9_-]{6,20}$/.test(videoId)){
        flushText();
        chunks.push(`<div class="news-youtube"><iframe src="https://www.youtube-nocookie.com/embed/${escapeAttr(videoId)}?playsinline=1&rel=0" title="YouTube video player" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`);
      }else if(line===""){
        flushText();
        chunks.push('<span class="news-body-gap" aria-hidden="true"></span>');
      }else{
        textLines.push(line);
      }
    }
    flushText();
    return chunks.join("");
  }

  function newsCommentsMarkup(postId){
    return `<section class="store-comments news-comments" data-news-comments="${escapeAttr(postId)}" aria-label="게시글 댓글">
      <div class="news-comments-head"><h3>한마디</h3></div>
      ${playerSession?.authenticated ? `
        <form class="store-comment-form" data-news-comment-form="${escapeAttr(postId)}">
          <div class="store-comment-input-row">
            <span class="store-comment-input-viewport">
              <input class="store-comment-input" name="body" type="text" maxlength="120" autocomplete="off" placeholder="한마디 남겨보세요" aria-label="댓글 입력" />
            </span>
            <button class="store-comment-submit" type="submit">등록</button>
          </div>
          <div class="store-comment-form-meta">
            <span data-news-comment-status aria-live="polite"></span>
            <span><b data-news-comment-length>0</b>/120</span>
          </div>
        </form>
      ` : `<button class="store-comment-login" data-news-comment-login type="button">로그인하고 한마디 남기기</button>`}
      <div class="store-comment-list" data-news-comment-list>
        <div class="app-state">한마디를 불러오는 중…</div>
      </div>
      <nav class="list-pagination store-comment-pagination hidden" data-news-comment-pagination aria-label="댓글 페이지"></nav>
    </section>`;
  }

  function bindNewsComments(postId){
    const root=$(`[data-news-comments="${cssEscape(postId)}"]`);
    if(!root) return;
    const input=root.querySelector('.store-comment-input');
    const length=root.querySelector('[data-news-comment-length]');
    if(input && length){
      const syncLength=()=>{ length.textContent=String(Array.from(input.value || '').length); };
      input.addEventListener('input',syncLength);
      syncLength();
    }
    root.querySelector('[data-news-comment-login]')?.addEventListener('click',()=>openMemberLogin());
    root.querySelector('[data-news-comment-form]')?.addEventListener('submit',event=>submitNewsComment(event,postId));
    void loadNewsComments(postId,1);
  }

  async function loadNewsComments(postId,page=1){
    const root=$(`[data-news-comments="${cssEscape(postId)}"]`);
    if(!root) return;
    const list=root.querySelector('[data-news-comment-list]');
    const pagination=root.querySelector('[data-news-comment-pagination]');
    if(list) list.innerHTML='<div class="app-state">한마디를 불러오는 중…</div>';
    const {data,error}=await sb.rpc('biteboss_news_comments_v8273',{
      p_post_id:postId,
      p_page:Math.max(1,Number(page || 1)),
      p_page_size:10
    });
    if(error){
      console.warn('BiteBoss news comments:',error);
      if(list) setRetryState(list,'한마디를 불러오지 못했습니다.',()=>loadNewsComments(postId,page));
      return;
    }
    const payload=data && typeof data==='object' ? data : {};
    const items=Array.isArray(payload.items) ? payload.items : [];
    const total=Math.max(0,Number(payload.total || 0));
    const safePage=Math.max(1,Number(payload.page || page || 1));
    newsCommentState.set(String(postId),{page:safePage,total});
    if(list){
      list.innerHTML=items.length
        ? items.map(comment=>newsCommentMarkup(comment)).join('')
        : '<div class="store-comment-empty">한마디 없음</div>';
    }
    bindNewsCommentRows(root,postId);
    renderPagination(pagination,safePage,total,10,next=>loadNewsComments(postId,next));
  }

  function newsCommentMarkup(comment){
    const nickname=String(comment.nickname || '사용자');
    const time=formatCommentTime(comment.created_at);
    const edited=comment.edited_at ? ' · 수정됨' : '';
    return `<article class="store-comment-row ${comment.is_pinned ? 'is-pinned' : ''}" data-news-comment-id="${escapeAttr(comment.id)}">
      <button class="store-comment-profile" type="button" data-player-profile="${escapeAttr(comment.user_id || '')}" aria-label="${escapeAttr(nickname)} 프로필">
        ${bossAvatarMarkup(comment.avatar_url || '',nickname,'store-comment-avatar')}
      </button>
      <div class="store-comment-copy">
        <div class="store-comment-topline">
          <div class="store-comment-identity">
            <button type="button" class="store-comment-name" data-player-profile="${escapeAttr(comment.user_id || '')}">${escapeHtml(nickname)}</button>
            <time>${escapeHtml(time + edited)}</time>${comment.is_pinned ? PINNED_MARK : ''}
          </div>
          <div class="store-comment-actions">
            ${comment.is_mine ? '<button type="button" data-news-comment-edit>수정</button><button type="button" data-news-comment-delete>삭제</button>' : '<button type="button" data-news-comment-report>신고</button>'}
          </div>
        </div>
        ${commentVisibleBody(comment.body || '') ? `<p>${escapeHtml(commentVisibleBody(comment.body || ''))}</p>` : ''}
        ${commentYoutubeEmbed(comment.body || '')}
      </div>
    </article>`;
  }

  function bindNewsCommentRows(root,postId){
    root.querySelectorAll('[data-news-comment-id]').forEach(row=>{
      const id=String(row.dataset.newsCommentId || '');
      row.querySelector('[data-news-comment-edit]')?.addEventListener('click',async()=>{
        const bodyEl=row.querySelector('.store-comment-copy p');
        const current=String(bodyEl?.textContent || '');
        const next=await prompt('한마디 수정',current);
        if(next===null) return;
        const body=String(next).trim();
        if(!body || Array.from(body).length>120){ toast('한마디는 1~120자로 작성해 주세요.'); return; }
        const {data,error}=await sb.rpc('biteboss_news_comment_update_v8273',{p_comment_id:id,p_body:body});
        if(error || !data?.ok){ toast('수정하지 못했습니다.'); return; }
        const state=newsCommentState.get(String(postId));
        await loadNewsComments(postId,state?.page || 1);
      });
      row.querySelector('[data-news-comment-delete]')?.addEventListener('click',async()=>{
        if(!await confirm('이 한마디를 삭제할까요?')) return;
        const {data,error}=await sb.rpc('biteboss_news_comment_delete_v8273',{p_comment_id:id});
        if(error || !data?.ok){ toast('삭제하지 못했습니다.'); return; }
        const state=newsCommentState.get(String(postId));
        await loadNewsComments(postId,state?.page || 1);
      });
      row.querySelector('[data-news-comment-report]')?.addEventListener('click',async()=>{
        if(!playerSession?.authenticated){ openMemberLogin(); return; }
        const {data,error}=await sb.rpc('biteboss_news_comment_report_v8273',{p_comment_id:id,p_reason:'user_report'});
        if(error || !data?.ok){
          const code=String(data?.error || error?.message || '');
          toast(code.includes('ALREADY_REPORTED') ? '이미 신고한 한마디입니다.' : '신고하지 못했습니다.');
          return;
        }
        toast('신고가 접수되었습니다.');
      });
    });
  }

  async function submitNewsComment(event,postId){
    event.preventDefault();
    if(!playerSession?.authenticated){ openMemberLogin(); return; }
    const form=event.currentTarget;
    const input=form.elements.body;
    const button=form.querySelector('button[type="submit"]');
    const status=form.querySelector('[data-news-comment-status]');
    const body=String(input?.value || '').trim();
    if(!body || Array.from(body).length>120){ if(status) status.textContent='1~120자로 작성해 주세요.'; return; }
    if(button) button.disabled=true;
    if(status) status.textContent='등록 중…';
    try{
      const nickname=String(profile?.nickname || playerSession?.nickname || authUser?.user_metadata?.nickname || '사용자').trim().slice(0,40);
      const avatarUrl=String(profile?.avatar_url || authUser?.user_metadata?.avatar_url || '').trim().slice(0,500);
      const {data,error}=await sb.rpc('biteboss_news_comment_create_v8273',{
        p_post_id:postId,
        p_body:body,
        p_nickname:nickname,
        p_avatar_url:avatarUrl
      });
      if(error || !data?.ok){
        const code=String(data?.error || error?.message || '');
        if(status) status.textContent=code.includes('COMMENT_COOLDOWN')
          ? '잠시 후 다시 작성해 주세요.'
          : code.includes('MEMBER_LOGIN_REQUIRED') || code.includes('LOGIN_REQUIRED')
            ? '로그인 정보를 다시 확인해 주세요.'
            : code.includes('NEWS_POST_NOT_FOUND')
              ? '게시글을 찾을 수 없습니다.'
              : '등록하지 못했습니다.';
        return;
      }
      form.reset();
      const length=form.querySelector('[data-news-comment-length]');
      if(length) length.textContent='0';
      if(status) status.textContent='';
      await loadNewsComments(postId,1);
    }finally{
      if(button) button.disabled=false;
    }
  }

  function openNewsPost(identifier,{historyMode="push"}={}){
    const key=String(identifier || "").trim();
    const post=publicNewsPosts().find(item=>item.id===key || item.slug===key);
    if(!post){ showNewsList({historyMode}); return; }
    activeNewsPostId=post.id;
    openNewsScreen();
    syncNewsUrl(post,historyMode);
    paintNewsSeoMeta(post);
    $("#newsListView")?.classList.add("hidden");
    const detail=$("#newsDetail");
    if(detail){
      const related=newsRelatedPosts(post,3);
      const date=newsDate(post.updated_at || post.created_at);
      detail.classList.remove("hidden");
      detail.innerHTML=`
        <article class="news-article">
          <button class="news-inline-back" type="button" data-news-list aria-label="소식 목록으로">← 소식 목록</button>
          <header>
            <span class="news-article-meta"><small>${escapeHtml(newsCategoryLabel(post.category))}</small>${date ? `<time>${escapeHtml(date)}</time>` : ""}</span>
            <h2>${escapeHtml(post.title)}</h2>
            ${post.summary ? `<p>${escapeHtml(post.summary)}</p>` : ""}
          </header>
          ${post.image_url ? `<img class="news-cover" src="${escapeAttr(post.image_url)}" alt=""/>` : ""}
          <div class="news-body">${newsBodyMarkup(post.body)}</div>
        </article>
        ${newsCommentsMarkup(post.id)}
        ${related.length ? `<section class="news-related" aria-label="다른 소식"><div class="news-related-head"><h3>다른 소식</h3><button type="button" data-news-list>전체보기</button></div><div class="news-related-list">${related.map(item=>newsCardMarkup(item,{compact:true})).join("")}</div></section>` : ""}`;
      $$('[data-news-list]',detail).forEach(button=>button.addEventListener('click',()=>showNewsList({restoreScroll:true})));
      bindNewsComments(post.id);
    }
  }

  async function loadPublicNews(){
    const {data,error}=await sb.from("biteboss_news_posts")
      .select("id,slug,category,title,summary,image_url,body,pinned,featured,created_at,updated_at")
      .eq("published",true)
      .order("pinned",{ascending:false})
      .order("updated_at",{ascending:false});
    if(error){
      console.warn("BiteBoss news:",error);
      newsPublicPosts=[];
      return;
    }
    newsPublicPosts=Array.isArray(data) ? data : [];
  }

  function publicNewsPosts(){
    const allowed=new Set(["NOTICE","EVENT","UPDATE","PEOPLE"]);
    return newsPublicPosts.map(item=>({
      id:String(item?.id || "").trim(),
      slug:String(item?.slug || "").trim(),
      category:allowed.has(String(item?.category || "").toUpperCase()) ? String(item.category).toUpperCase() : "NOTICE",
      title:String(item?.title || "").trim(),
      summary:String(item?.summary || "").trim(),
      image_url:String(item?.image_url || "").trim(),
      body:String(item?.body || ""),
      published:true,
      pinned:item?.pinned === true,
      featured:item?.featured === true,
      created_at:String(item?.created_at || ""),
      updated_at:String(item?.updated_at || "")
    })).filter(item=>item.id && item.title);
  }

  function firstCaptureGuideMarkup(){
    const icon=String(config.first_capture_guide_icon ?? "").trim();
    const title=String(config.first_capture_guide_title ?? "첫 점령 가이드").trim();
    const body=String(config.first_capture_guide_body ?? "가까운 미점령 매장부터 시작해 보세요.").trim();
    const mark=/^https:\/\//.test(icon) ? `<img src="${escapeAttr(icon)}" alt="" decoding="sync" />` : icon ? escapeHtml(icon.slice(0,20)) : CROWN_SVG;
    const content=`<span class="guide-mark" aria-hidden="true">${mark}</span><strong>${escapeHtml(title)}</strong>${body ? `<small>${escapeHtml(body)}</small>` : ""}`;
    const mode=String(config.first_capture_guide_link_mode || (config.first_capture_guide_post_id ? "internal" : (config.first_capture_guide_link_url ? "external" : "none"))).trim();
    const postId=String(config.first_capture_guide_post_id || "").trim();
    if(mode==="internal" && publicNewsPosts().some(post=>post.id===postId)){
      return `<button class="game-pulse-item is-guide is-linked" type="button" data-news-post="${escapeAttr(postId)}" aria-label="${escapeAttr(`${title} 소식 열기`)}">${content}</button>`;
    }
    const rawLink=mode==="external" ? String(config.first_capture_guide_link_url ?? "").trim() : "";
    let linkUrl="";
    if(rawLink){
      try{ const parsed=new URL(rawLink); if(["http:","https:"].includes(parsed.protocol)) linkUrl=parsed.href; }catch{}
    }
    return linkUrl
      ? `<a class="game-pulse-item is-guide is-linked" href="${escapeAttr(linkUrl)}" data-guide-link="${escapeAttr(linkUrl)}" aria-label="${escapeAttr(`${title} 링크 열기`)}">${content}</a>`
      : !publicNewsPosts().length
      ? `<div class="game-pulse-item is-guide">${content}</div>`
      : `<button class="game-pulse-item is-guide is-linked" type="button" data-news-list aria-label="${escapeAttr(`${title} 소식 목록 열기`)}">${content}</button>`;
  }

  // Kept on the device as well, so the guide does not flash before the session is back.
  const FIRST_CAPTURE_DONE_KEY = "biteboss-first-capture-done-v1";
  function hasCapturedBefore(){
    const me = playerSession?.authenticated ? String(playerSession.player_user_id || "") : "";
    let saved = "";
    try{ saved = localStorage.getItem(FIRST_CAPTURE_DONE_KEY) || ""; }catch{}
    if(!me) return Boolean(saved);
    const done = saved === me || Number(summary?.claim_count || 0) > 0 || Number(summary?.active_boss_count || 0) > 0 || lostSeats.length > 0 || stores.some(isMyBossStore);
    if(done && saved !== me){ try{ localStorage.setItem(FIRST_CAPTURE_DONE_KEY, me); }catch{} }
    return done;
  }

  function shouldShowFirstCaptureGuide(){
    // For people who have not taken a seat yet; the operator can turn it off for everyone.
    return guideKnown && !hasCapturedBefore() && String(config.first_capture_guide_enabled ?? "true").toLowerCase() !== "false";
  }


  function bindGamePulseStoreLinks(box){
    $$('[data-news-post]',box).forEach(button=>button.addEventListener('click',()=>openNewsPost(button.dataset.newsPost)));
    $$('[data-news-list]',box).forEach(button=>button.addEventListener('click',showNewsList));
    $$('[data-guide-link]',box).forEach(link => link.addEventListener('click',event=>{
      const url=String(link.dataset.guideLink || link.getAttribute('href') || '').trim();
      if(!/^https?:\/\//i.test(url)){
        event.preventDefault();
        return;
      }
      // iOS/Capacitor WebView can ignore target=_blank links. Navigate explicitly
      // in the current webview so the notice always responds to a tap.
      event.preventDefault();
      window.location.assign(url);
    }));
    $$("[data-pulse-store]",box).forEach(btn => btn.addEventListener("click",()=>{
      const rawStoreId=String(btn.dataset.pulseStore||"").trim();
      const storeName=String(btn.dataset.pulseName||"").trim();
      const matchedStore = stores.find(store => String(store?.id || "").trim() === rawStoreId)
        || (storeName ? stores.find(store => String(store?.name || "").trim().toLowerCase() === storeName.toLowerCase()) : null);
      const bannerStore = (Array.isArray(config.partner_banners) ? config.partner_banners : [])
        .find(store => String(store?.id || "").trim() === rawStoreId);
      const storeId = String(matchedStore?.id || bannerStore?.id || rawStoreId || "").trim();
      if(storeId) openStoreDetail(storeId, { storeFallback:matchedStore || bannerStore || null });
    }));
  }


  // The red card already shows this store, so its banner would only repeat it.
  function syncPulseBanner(){
    const nextId = $("#challengeNextCard")?.dataset.storeId || "";
    $$("#gamePulse :is(.is-partner-banner,.is-retake)").forEach(item => { item.hidden = Boolean(nextId) && item.dataset.pulseStore === nextId; });
  }

  // Drawing the same cards again would reload their pictures and make them blink.
  let drawnPulse = "";
  function drawGamePulse(box,markup){
    if(markup !== drawnPulse || !box.childElementCount){
      box.innerHTML=markup;
      drawnPulse=markup;
      bindGamePulseStoreLinks(box);
    }
    syncPulseBanner();
    box.classList.remove("hidden");
  }

  function paintImmediatePartnerBanner(){
    const box=$("#gamePulse");
    if(!box) return;

    const items=[];
    if(shouldShowFirstCaptureGuide()){
      items.push(firstCaptureGuideMarkup());
    }

    const banner=currentPartnerBanner();
    const markup=partnerBannerMarkup(banner);
    if(markup) items.push(markup);
    items.push(...[...box.querySelectorAll(".is-attack,.is-retake,.is-hot")].map(item => { const copy=item.cloneNode(true); copy.removeAttribute("hidden"); return copy.outerHTML; }));

    // This immediate painter shares #gamePulse with the guide. It must never
    // clear the guide just because a partner banner is unavailable.
    if(!items.length){
      box.innerHTML="";
      box.classList.add("hidden");
      return;
    }

    drawGamePulse(box,items.join(""));
    if(banner) void hydratePartnerBannerPhoto(banner);
  }

  async function loadGamePulse(force=false){
    const box=$("#gamePulse");
    if(!box) return;
    if(!force && Date.now()-gamePulseLoadedAt<RUNTIME.gamePulseCacheMs) return;
    gamePulseLoadedAt=Date.now();

    // Paint the campaign from config immediately. No network request is required
    // before the user can see the store banner.
    const partnerBanner=currentPartnerBanner();
    paintImmediatePartnerBanner();

    const comingPromise = playerSession?.authenticated ? sheriffs?.comingToMe() : null;
    const nearbyIds=stores.map(store=>String(store?.id||"")).filter(id=>/^[0-9a-f-]{36}$/i.test(id)).slice(0,200);
    const battlesPromise=nearbyIds.length ? Promise.resolve(sb.rpc("biteboss_battlegrounds_v1093",{p_store_ids:nearbyIds,p_limit:10})).then(result=>Array.isArray(result.data)?result.data:[],()=>[]) : Promise.resolve([]);
    let data=null;
    try{
      const result=await sb.rpc("biteboss_game_pulse_v71");
      if(!result.error) data=result.data;
    }catch{}

    const fallbackRetakes=stores
      .filter(s=>Boolean((storeRoleMap.get(String(s.id))||{}).can_retake))
      .slice(0,3)
      .map(s=>({store_id:s.id,store_name:s.name}));
    const retakes=(Array.isArray(data?.retakes)?data.retakes:fallbackRetakes)
      .map(normalizePulseStore).filter(Boolean)
      .filter(row=>{
        const store=stores.find(item=>String(item.id)===String(row.store_id))||{};
        return !isMyBossStore(store) && !isMyManagedStore(store);
      });
    const hot=nearbyHotRows((await battlesPromise).map(normalizePulseStore).filter(row=>row && Number(row.battles)>1))
      .filter(row=>{
        const store=stores.find(item=>String(item.id)===String(row.store_id))||{};
        return !isMyBossStore(store) && !isMyManagedStore(store);
      });
    lostSeats = retakes;
    const showFirstCaptureGuide=shouldShowFirstCaptureGuide();

    const items=[];
    if(showFirstCaptureGuide){
      items.push(firstCaptureGuideMarkup());
    }
    if(partnerBanner) items.push(partnerBannerMarkup(partnerBanner));
    const coming = playerSession?.authenticated ? await comingPromise : null;
    if(coming) items.push(`<button class="game-pulse-item is-attack is-coming" type="button" data-pulse-store="${escapeAttr(coming.store_id)}" data-pulse-name="${escapeAttr(coming.store_name||"")}"><span class="guide-mark" aria-hidden="true">${window.BiteBossSheriff.HUNTER_SVG}</span><strong>${escapeHtml(coming.store_name||"내 점령지")}</strong><small>${escapeHtml(coming.name)} BOT · ${coming.minutes}분 후 도착</small></button>`);
    updateChallengeCommand(storeBaseRows);
    if(retakes[0]){
      items.push(`<button class="game-pulse-item is-retake" type="button" data-pulse-store="${escapeAttr(retakes[0].store_id)}" data-pulse-name="${escapeAttr(retakes[0].store_name||"")}"><span class="guide-mark" aria-hidden="true">${SEAT_STATE_SVG.swords}</span><strong>${escapeHtml(retakes[0].store_name||"빼앗긴 매장")}</strong><small>뺏긴 매장</small></button>`);
    }
    if(hot[0]){
      items.push(`<button class="game-pulse-item is-hot" type="button" data-pulse-store="${escapeAttr(hot[0].store_id)}" data-pulse-name="${escapeAttr(hot[0].store_name||"")}"><span class="guide-mark" aria-hidden="true">${SEAT_STATE_SVG.swords}</span><strong>${escapeHtml(hot[0].store_name||"격전지")}</strong><small>격전지 · 30일간 주인 ${Number(hot[0].battles)}번 교체</small></button>`);
    }

    if(!items.length){
      box.innerHTML="";
      box.classList.add("hidden");
      return;
    }
    drawGamePulse(box,items.join(""));
  }


  async function loadAlerts(){
    const box = $("#alertsList");
    if(!box) return;

    if(config.feature_offers === false){
      updateAlertMeter(0);
      box.innerHTML = `<div class="timeline-item muted">매장 소식 기능이 현재 비활성화되어 있습니다.</div>`;
      return;
    }

    const { data, error } = await sb.rpc("biteboss_active_offers", {
      p_limit:20
    });

    if(error){
      console.warn("BiteBoss offers:", error);
      updateAlertMeter(0);
      box.innerHTML = `<div class="app-state is-error">매장 소식을 불러오지 못했습니다.</div>`;
      return;
    }

    const rows = Array.isArray(data) ? data : [];
    updateAlertMeter(rows.length);

    box.innerHTML = rows.map(item => {
      const place = [item.city,item.district].filter(Boolean).join(" ");
      const role = String(item.minimum_role || "visitor");
      const audience = role === "boss" ? "보스 전용" : role === "crew" ? "크루 + 보스" : "모두 사용";
      const eligible = item.eligible !== false;

      return `
        <article class="timeline-item offer-feed-item ${eligible ? "" : "is-locked"}">
          <strong>${escapeHtml(item.title)}</strong>
          <div class="meta">${escapeHtml(item.store_name || "Bite Boss")}${place ? ` · ${escapeHtml(place)}` : ""} · ${escapeHtml(audience)}</div>
          ${item.description ? `<p>${escapeHtml(item.description)}</p>` : ""}
          ${eligible ? "" : `<small>${role === "boss" ? "보스가 되면 사용할 수 있습니다" : "크루가 되면 사용할 수 있습니다"}</small>`}
        </article>
      `;
    }).join("") || `<div class="app-state">새 소식 없음</div>`;
  }


  function publicAppBaseUrl(){
    const configured = String(cfg.publicAppUrl || "").trim();
    if(configured){
      try{
        const url = new URL(configured);
        if(url.protocol === "https:" || url.protocol === "http:") return url;
      }catch{}
    }

    if(location.protocol === "https:" || location.protocol === "http:"){
      const url = new URL(location.href);
      url.search = "";
      url.hash = "";
      return url;
    }

    return null;
  }

  function crewInviteShareUrl(token){
    const base = publicAppBaseUrl();
    if(!base){
      // In native builds without a public HTTPS URL, keep the QR usable
      // inside BiteBoss instead of producing an invalid capacitor:// link.
      return `BITEBOSS:CREW:${String(token || "").trim()}`;
    }

    base.searchParams.set("crew_invite", String(token || "").trim());
    return base.toString();
  }

  async function previewCrewInvite(token){
    const cleanToken = String(token || "").trim();
    if(!cleanToken) return toast("유효한 크루 초대 QR이 아닙니다.");

    pendingCrewInviteToken = cleanToken;

    try{
      const { data, error } = await sb.rpc("biteboss_preview_crew_qr_invite_v624", {
        p_token:cleanToken
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          INVITE_NOT_FOUND:"유효하지 않은 크루 초대 QR입니다.",
          INVITE_EXPIRED:"만료된 크루 초대 QR입니다.",
          INVITE_REVOKED:"취소된 크루 초대 QR입니다.",
          INVITE_EXHAUSTED:"사용 가능한 인원이 모두 찬 크루 초대 QR입니다."
        })[data?.error] || "크루 초대 정보를 확인하지 못했습니다.";
        toast(message);
        return;
      }

      const canJoin = data.can_join === true;
      const reason = String(data.join_error || "");
      const founder = data.founder_nickname || "개설자";
      const remaining = Math.max(0, Number(data.remaining_uses || 0));
      const memberCount = Number(data.member_count || 0);
      const territoryCount = Number(data.territory_count || 0);
      const expires = data.expires_at ? formatRemaining(data.expires_at) : "-";

      let actionHtml = "";
      if(canJoin){
        actionHtml = `<button id="crewQrJoinBtn" class="primary-btn wide" type="button">크루 가입</button>`;
      }else if(reason === "MEMBER_LOGIN_REQUIRED"){
        actionHtml = `
          <button id="crewQrLoginBtn" class="primary-btn wide" type="button">로그인 후 가입</button>
          <button id="crewQrRegisterBtn" class="secondary-btn wide" type="button">계정 만들기</button>
        `;
      }else{
        const label = ({
          ALREADY_IN_THIS_CREW:"이미 이 크루의 멤버입니다.",
          ALREADY_IN_CREW:"다른 크루에 소속되어 있습니다. 먼저 현재 크루를 나가야 합니다.",
          CREW_COOLDOWN:data.cooldown_until
            ? `크루 가입 대기 시간이 ${formatRemaining(data.cooldown_until)} 남았습니다.`
            : "크루 가입 대기 시간이 남았습니다.",
          CREW_FULL:"크루 최대 인원에 도달했습니다."
        })[reason] || "현재 이 크루에 가입할 수 없습니다.";
        actionHtml = `<p class="crew-join-state">${escapeHtml(label)}</p>`;
      }

      openModal(escapeHtml(data.crew_name || "크루"), `
        <div class="crew-join-preview crew-invite-detail">
          <div class="crew-invite-detail-head">
            <p>개설자 ${escapeHtml(founder)}</p>
          </div>
          <div class="crew-join-stats" aria-label="크루 정보">
            <div><span>멤버</span><b>${memberCount}</b></div>
            <div><span>점령지</span><b>${territoryCount}</b></div>
          </div>
          <div class="crew-invite-facts">
            <span>초대 만료 ${escapeHtml(expires)}</span>
            <span>남은 참여 ${remaining}명</span>
          </div>
          <div class="crew-invite-detail-actions">${actionHtml}</div>
        </div>
      `, { type:"detail-sheet" });

      $("#crewQrJoinBtn")?.addEventListener("click", () => joinCrewByQr(cleanToken));
      $("#crewQrLoginBtn")?.addEventListener("click", openMemberLogin);
      $("#crewQrRegisterBtn")?.addEventListener("click", openMemberRegister);
    }catch(error){
      console.warn("BiteBoss crew QR preview:", error);
      toast("크루 초대 정보를 확인하지 못했습니다.");
    }
  }

  async function joinCrewByQr(token){
    const button = $("#crewQrJoinBtn");
    if(button) button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_join_crew_by_qr_v624", {
        p_token:String(token || "").trim()
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          INVITE_NOT_FOUND:"유효하지 않은 크루 초대 QR입니다.",
          INVITE_EXPIRED:"만료된 크루 초대 QR입니다.",
          INVITE_REVOKED:"취소된 크루 초대 QR입니다.",
          INVITE_EXHAUSTED:"사용 가능한 인원이 모두 찼습니다.",
          ALREADY_IN_THIS_CREW:"이미 이 크루의 멤버입니다.",
          ALREADY_IN_CREW:"다른 크루에 소속되어 있습니다.",
          CREW_COOLDOWN:data?.cooldown_until
            ? `크루 가입 대기 시간이 ${formatRemaining(data.cooldown_until)} 남았습니다.`
            : "크루 가입 대기 시간이 남았습니다.",
          CREW_FULL:"크루 최대 인원에 도달했습니다."
        })[data?.error] || "크루에 가입하지 못했습니다.";
        toast(message);
        return;
      }

      pendingCrewInviteToken = "";
      organization = data.organization || null;
      closeModal();

      await Promise.all([
        loadMyOrganization(),
        loadHome(),
        loadRank(),
        loadGameActivity()
      ]);

      toast(`${organization?.name || data.crew_name || "크루"}에 가입했습니다.`);
    }catch(error){
      console.warn("BiteBoss crew QR join:", error);
      toast("크루에 가입하지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }


  function openMemberLogin(){
    openModal("로그인", `
      <div class="form-grid member-auth-form">
        <label class="wide">아이디<input id="memberLoginId" class="input" maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="영문 소문자, 숫자" /></label>
        <label class="wide">숫자 6자리 비밀번호<input id="memberLoginPin" class="input" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" placeholder="000000" /></label>
        <button id="memberLoginSubmit" class="primary-btn wide" type="button">로그인</button>
        <button id="memberAuthSwitchToRegister" class="auth-switch-btn wide" type="button">계정이 없나요? 계정 만들기</button>
        <a class="auth-help-link wide" href="${escapeAttr(appPageHref("./support.html"))}#pin">비밀번호를 잊었나요?</a>
        <p id="memberAuthStatus" class="inline-status wide" aria-live="polite"></p>
      </div>
    `);
    $("#memberLoginSubmit").onclick = loginMember;
    $("#memberAuthSwitchToRegister").onclick = openMemberRegister;
  }

  async function loginMember(){
    const username = String($("#memberLoginId")?.value || "").trim().toLowerCase();
    const pin = String($("#memberLoginPin")?.value || "").trim();
    const status = $("#memberAuthStatus");
    const button = $("#memberLoginSubmit");

    if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)){
      setStatus(status, "ID를 확인하세요.");
      return;
    }
    if(!/^\d{6}$/.test(pin)){
      setStatus(status, "비밀번호는 숫자 6자리입니다.");
      return;
    }

    if(button) button.disabled = true;
    setStatus(status, "로그인 중…");

    try{
      // A logical BiteBoss account always runs on top of a live anonymous Supabase session.
      // Refresh/restore it before the login RPC so stale browser auth cannot break member login.
      const session = await ensureUserSession();
      if(!session?.user && !authUser){
        throw new Error("AUTH_SESSION_UNAVAILABLE");
      }

      const { data, error } = await sb.rpc("biteboss_player_login", {
        p_username:username,
        p_pin:pin
      });

      if(error){
        console.error("BiteBoss member login RPC:", error);
        throw new Error(error.message || error.code || "LOGIN_RPC_FAILED");
      }

      if(!data?.ok){
        throw new Error(data?.error || "LOGIN_FAILED");
      }

      // Re-read the server session instead of trusting only the login response.
      const restored = await restorePlayerSession();
      if(!restored?.authenticated){
        throw new Error("SESSION_RESTORE_FAILED");
      }

      playerSession = restored;
      await loadCanonicalMemberProfile();

      // Login state is authoritative from this point. Clear the guest-only
      // presence block before repainting any store/login UI so the
      // "로그인이 필요합니다" notice disappears in the same frame as login.
      if(presenceBlockedReason === "MEMBER_LOGIN_REQUIRED"){
        presenceBlockedReason = "";
      }
      presenceState.clear();

      closeModal();
      updateProfileUi();
      renderStores(storeViewRows.length ? storeViewRows : stores);

      const loginPositionPromise = getPositionSafe(false, {
        timeout:3000,
        maximumAge:30000
      });

      await Promise.all([
        loadHome(),
        loadMyOrganization(),
        loadGameActivity(),
        loadAlerts()
      ]);

      lastPosition = await loginPositionPromise;
      await loadStores();
      void pingAccessTelemetry();
      if(lastPosition?.coords){
        nearbyLastRefreshPosition = lastPosition;
        nearbyLastRefreshAt = Date.now();
      }
      locationConsent.sync();
      startNearbyLocationWatch();

      startPresenceTracking();
      await refreshNotificationState({ registerIfGranted:true });

      if(data.pin_change_required) return openChangePin(true);

      // The claim result owns the modal; a saved Crew invite waits for its turn.
      if(!await resumePendingClaim() && pendingCrewInviteToken){
        await previewCrewInvite(pendingCrewInviteToken);
      }
    }catch(error){
      const code = String(error?.message || error || "LOGIN_FAILED");
      console.error("BiteBoss member login:", code);

      const message =
        code.includes("ACCOUNT_BLOCKED")
          ? "이용이 제한된 계정입니다. 고객지원으로 문의해 주세요."
          : code.includes("LOCKED")
          ? "로그인 시도가 많습니다. 15분 후 다시 시도하세요."
          : code.includes("AUTH_REQUIRED") || code.includes("AUTH_SESSION_UNAVAILABLE")
            ? "로그인 세션을 만들지 못했습니다. 새로고침 후 다시 시도하세요."
            : code.includes("SESSION_RESTORE_FAILED")
              ? "로그인은 확인됐지만 세션 복원에 실패했습니다. 다시 시도하세요."
              : code.includes("INVALID_CREDENTIALS")
                ? "ID 또는 비밀번호가 올바르지 않습니다."
                : "로그인하지 못했습니다. 잠시 후 다시 시도하세요.";

      setStatus(status, message);
    }finally{
      if(button) button.disabled = false;
    }
  }

  const memberAgreed = () => { const boxes = $$(".member-agree input"); return boxes.length === 4 && boxes.every(box => box.checked); };

  function openMemberRegister(){
    const suggestionSeed = `register-${Date.now()}-${Math.random()}`;
    const suggestedNickname = generateDefaultNickname(suggestionSeed, 0);
    openModal("계정 만들기", `
      <div class="form-grid member-auth-form">
        <label class="wide">아이디<input id="memberRegisterId" class="input" maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="영문 소문자, 숫자" /></label>
        <label class="wide">닉네임<input id="memberRegisterNick" class="input" maxlength="40" value="${escapeAttr(suggestedNickname)}" placeholder="${escapeAttr(suggestedNickname)}" /></label>
        <p class="member-nickname-hint wide">나중에 프로필에서 바꿀 수 있습니다.</p>
        <label class="wide">숫자 6자리 비밀번호<input id="memberRegisterPin" class="input" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" placeholder="000000" /></label>
        <fieldset class="member-agree wide"><legend>필수 동의</legend>
          ${[["Age", "만 14세 이상입니다.", ""], ["Terms", "이용약관에 동의합니다.", "./terms.html"], ["Location", "위치기반서비스 이용약관에 동의합니다.", "./location-terms.html"], ["Privacy", "개인정보 수집·이용에 동의합니다.", "./privacy-policy.html"]]
            .map(([key, text, page]) => `<div><label><input id="memberAgree${key}" type="checkbox" /><span>[필수] ${text}</span></label>${page ? `<a href="${escapeAttr(appPageHref(page))}" target="_blank" rel="noopener" aria-label="${text.replace(/에 동의합니다\.$/, "")} 보기">보기</a>` : ""}</div>`).join("")}
        </fieldset>
        <button id="memberRegisterSubmit" class="primary-btn wide" type="button" disabled>계정 만들기</button>
        <button id="memberAuthSwitchToLogin" class="auth-switch-btn wide" type="button">이미 계정이 있나요? 로그인</button>
        <p id="memberAuthStatus" class="inline-status wide" aria-live="polite"></p>
      </div>
    `);
    $("#memberRegisterSubmit").onclick = registerMember;
    $$(".member-agree input").forEach(box => box.addEventListener("change", () => { $("#memberRegisterSubmit").disabled = !memberAgreed(); }));
    $("#memberAuthSwitchToLogin").onclick = openMemberLogin;

    void findAvailableDefaultNickname(suggestionSeed).then(uniqueNickname => {
      const input = $("#memberRegisterNick");
      if(input && input.value === suggestedNickname) input.value = uniqueNickname;
    }).catch(error => console.warn("BiteBoss nickname suggestion:", error));
  }

  async function registerMember(){
    const username = String($("#memberRegisterId")?.value || "").trim().toLowerCase();
    const nickname = normalizeNickname($("#memberRegisterNick")?.value);
    const pin = String($("#memberRegisterPin")?.value || "").trim();
    const status = $("#memberAuthStatus");
    const button = $("#memberRegisterSubmit");
    if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return setStatus(status, "ID는 영문 소문자/숫자/._- 조합 3~32자입니다.");
    if(!/^\d{6}$/.test(pin)) return setStatus(status, "비밀번호는 숫자 6자리입니다.");
    if(isWeakPin(pin)) return setStatus(status, "너무 쉬운 번호입니다. 다른 번호를 입력해 주세요.");
    if(!memberAgreed()) return setStatus(status, "필수 항목에 모두 동의해 주세요.");
    if(button) button.disabled = true;
    setStatus(status, "계정을 만드는 중…");
    try{
      const finalNickname = nickname || await findAvailableDefaultNickname(username);
      if(!(await nicknameAvailable(finalNickname))) throw new Error("NICKNAME_TAKEN");
      const { data, error } = await sb.rpc("biteboss_member_register_v1089", { p_username:username, p_pin:pin, p_nickname:finalNickname, p_age_14:true, p_terms:true, p_location:true, p_privacy:true });
      if(error) throw error;
      if(!data?.ok) throw new Error(data?.error || "REGISTER_FAILED");
      playerSession = data;
      locationConsent.accept();
      await loadCanonicalMemberProfile();
      closeModal();
      updateProfileUi();
      const registerPositionPromise = getPositionSafe(false, {
        timeout:3000,
        maximumAge:30000
      });
      await Promise.all([loadHome(), loadMyOrganization()]);
      lastPosition = await registerPositionPromise;
      await loadStores();
      void pingAccessTelemetry();
      if(lastPosition?.coords){
        nearbyLastRefreshPosition = lastPosition;
        nearbyLastRefreshAt = Date.now();
      }
      locationConsent.sync();
      startNearbyLocationWatch();
      startPresenceTracking();
      await refreshNotificationState({ registerIfGranted:true });

      // The claim result owns the modal; a saved Crew invite waits for its turn.
      if(!await resumePendingClaim() && pendingCrewInviteToken){
        await previewCrewInvite(pendingCrewInviteToken);
      }
    }catch(error){
      const code = String(error?.message || error);
      const message = code.includes("USERNAME_TAKEN")
        ? "이미 사용 중인 ID입니다."
        : code.includes("NICKNAME_TAKEN") || isNicknameConflict(error)
          ? "이미 사용 중인 닉네임입니다."
          : code.includes("CONSENT_REQUIRED")
            ? "필수 항목에 모두 동의해 주세요."
          : code.includes("ALREADY_REGISTERED")
            ? "이 기기에서 이미 회원 계정이 만들어져 있습니다."
            : "계정을 만들지 못했습니다.";
      setStatus(status, message);
    }finally{
      if(button) button.disabled = !memberAgreed();
    }
  }

  async function openMemberStoreForm(){
    if(!playerSession?.authenticated) return openMemberLogin();

    let requestPosition = lastPosition?.coords ? lastPosition : null;
    if(!requestPosition){
      requestPosition = await getPositionSafe(false, {
        timeout:5000,
        maximumAge:60000,
        enableHighAccuracy:false
      });
    }

    const renderRequestLocation = position => {
      const lat = Number(position?.coords?.latitude);
      const lng = Number(position?.coords?.longitude);
      const hasLocation = Number.isFinite(lat) && Number.isFinite(lng);
      const state = $("#memberStoreLocation");
      const submit = $("#memberStoreSubmit");
      if(state){
        state.textContent = hasLocation
          ? "현재 위치를 함께 보냅니다."
          : "현재 위치를 확인하지 못했습니다. 위치 권한을 허용한 뒤 다시 확인해 주세요.";
      }
      if(submit) submit.disabled = !hasLocation;
      return hasLocation ? { latitude:lat, longitude:lng } : null;
    };

    openModal("매장 등록 요청", `
      <div class="form-grid member-store-form">
        <div class="wide member-store-request-note">주변 검색에 없는 실제 매장만 요청해 주세요. 요청한 매장은 확인 후 Bite Boss에 등록됩니다.</div>
        <label class="wide">매장명<input id="memberStoreName" class="input" maxlength="120" placeholder="매장명" /></label>
        <label>카테고리<select id="memberStoreCategory" class="input"><option value="restaurant">음식점</option><option value="cafe">카페</option><option value="dessert">디저트</option><option value="bakery">베이커리</option><option value="fastfood">패스트푸드</option><option value="pub">펍</option></select></label>
        <label>도시<input id="memberStoreCity" class="input" maxlength="120" placeholder="서울" /></label>
        <label>지역<input id="memberStoreDistrict" class="input" maxlength="120" placeholder="강남구" /></label>
        <label class="wide">주소<input id="memberStoreAddress" class="input" maxlength="300" placeholder="주소 (선택)" /></label>
        <div class="wide member-location-state" id="memberStoreLocation"></div>
        <button id="memberStoreLocationRetry" class="secondary-btn wide" type="button">현재 위치 다시 확인</button>
        <button id="memberStoreSubmit" class="primary-btn wide" type="button">등록 요청</button>
        <p id="memberStoreStatus" class="inline-status wide" aria-live="polite"></p>
      </div>
    `);

    let coordinates = renderRequestLocation(requestPosition);

    $("#memberStoreLocationRetry").onclick = async event => {
      const button = event.currentTarget;
      button.disabled = true;
      const state = $("#memberStoreLocation");
      if(state) state.textContent = "현재 위치 확인 중…";
      try{
        const nextPosition = await getPositionSafe(true, {
          timeout:10000,
          maximumAge:0,
          enableHighAccuracy:false
        });
        if(nextPosition?.coords){
          lastPosition = nextPosition;
          coordinates = renderRequestLocation(nextPosition);
        }else{
          coordinates = renderRequestLocation(null);
        }
      }finally{
        button.disabled = false;
      }
    };

    $("#memberStoreSubmit").onclick = () => submitMemberStoreRequest(
      coordinates?.latitude,
      coordinates?.longitude
    );
  }

  async function submitMemberStoreRequest(latitude, longitude){
    const name = String($("#memberStoreName")?.value || "").trim();
    const status = $("#memberStoreStatus");
    const button = $("#memberStoreSubmit");

    if(!name) return setStatus(status, "매장명을 입력하세요.");
    if(!Number.isFinite(latitude) || !Number.isFinite(longitude)){
      return setStatus(status, "현재 위치를 확인해 주세요. PC에서는 브라우저의 위치 권한 허용이 필요합니다.");
    }

    if(button) button.disabled = true;
    setStatus(status, "요청을 보내는 중…");

    try{
      const { data, error } = await sb.rpc("biteboss_member_request_store", {
        p_name:name,
        p_category:String($("#memberStoreCategory")?.value || "restaurant"),
        p_city:String($("#memberStoreCity")?.value || "").trim(),
        p_district:String($("#memberStoreDistrict")?.value || "").trim(),
        p_address:String($("#memberStoreAddress")?.value || "").trim(),
        p_latitude:latitude,
        p_longitude:longitude
      });

      if(error) throw error;
      if(!data?.ok) throw new Error(data?.error || "STORE_REQUEST_FAILED");

      closeModal();
      toast(data?.duplicate_store
        ? "이미 등록된 매장입니다. 매장 검색에서 확인해 주세요."
        : data?.already_pending
          ? "이미 확인 중인 등록 요청이 있습니다."
          : `${name} 등록 요청을 보냈습니다.`);
    }catch(error){
      const code = String(error?.message || error);
      const message = code.includes("MEMBER_LOGIN_REQUIRED")
        ? "회원 로그인이 필요합니다."
        : code.includes("TOO_FAR_FROM_CURRENT")
          ? "현재 위치와 너무 먼 매장은 요청할 수 없습니다."
          : "매장 등록 요청을 보내지 못했습니다.";
      setStatus(status, message);
    }finally{
      if(button) button.disabled = false;
    }
  }

  function setStatus(node, text){
    if(node) node.textContent = text;
  }

  function openProfileEditor(){
    if(!playerSession?.authenticated){
      openMemberLogin();
      return;
    }
    const nickname = profile?.nickname || "보스";
    const avatarUrl = String(profile?.avatar_url || "").trim();
    openModal("프로필 수정", `
      <div class="profile-edit-form">
        <section class="profile-edit-section">
          <div class="profile-edit-label">
            <strong>프로필 이미지</strong>
          </div>
          <label class="profile-image-picker" for="profilePhotoInput">
            <span class="profile-image-picker-preview">
              ${avatarUrl ? `<img src="${escapeAttr(avatarUrl)}" alt="" loading="eager" decoding="async" />` : `<span aria-hidden="true"></span>`}
            </span>
            <span class="profile-image-picker-copy">
              <strong>이미지 선택</strong>
              <small>JPG · PNG · WEBP</small>
            </span>
            <span class="profile-image-picker-action" aria-hidden="true">변경</span>
          </label>
          <input id="profilePhotoInput" class="visually-hidden-file" type="file" accept="image/png,image/jpeg,image/webp" />
        </section>

        <section class="profile-edit-section">
          <div class="profile-edit-label">
            <strong>닉네임</strong>
          </div>
          <input id="profileNickInput" class="input profile-edit-input" maxlength="40" autocomplete="nickname" value="${escapeAttr(nickname)}" />
        </section>

        <button id="saveProfileBtn" class="primary-btn profile-edit-save" type="button">저장</button>
      </div>
    `);
    $("#saveProfileBtn").onclick = saveProfileFromModal;
  }

  async function saveProfileFromModal(){
    const button = $("#saveProfileBtn");
    const nickname = normalizeNickname($("#profileNickInput")?.value);
    const file = $("#profilePhotoInput")?.files?.[0];
    if(!nickname) return toast("닉네임을 입력하세요.");

    if(button) button.disabled = true;
    try{
      const currentNickname = normalizeNickname(profile?.nickname);
      if(nickname.toLocaleLowerCase("ko-KR") !== currentNickname.toLocaleLowerCase("ko-KR") && !(await nicknameAvailable(nickname))){
        return toast("이미 사용 중인 닉네임입니다.");
      }

      let avatarUrl = profile?.avatar_url || "";
      if(file) avatarUrl = await uploadAvatar(file);

      const { data, error } = await sb.rpc("biteboss_update_profile", {
        p_nickname:nickname,
        p_avatar_url:avatarUrl
      });

      if(error) throw error;
      profile = rpcRow(data);
      await syncAuthNickname(profile?.nickname);
      closeModal();
      updateProfileUi();
      await Promise.all([loadStores(), loadHome()]);
    }catch(error){
      console.warn(error);
      toast(isNicknameConflict(error) ? "이미 사용 중인 닉네임입니다." : "프로필을 저장하지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }

  async function uploadAvatar(file){
    const blob = await imageFileToJpegBlob(file, 720, 720, 0.86);
    const path = `${authUser.id}/avatar.jpg`;
    const { error } = await sb.storage
      .from("biteboss-avatars")
      .upload(path, blob, { contentType:"image/jpeg", upsert:true, cacheControl:"3600" });
    if(error) throw error;
    const { data } = sb.storage.from("biteboss-avatars").getPublicUrl(path);
    return `${data.publicUrl}?v=${Date.now()}`;
  }


  async function uploadOrganizationAvatar(file){
    if(!organization?.id) throw new Error("CREW_NOT_FOUND");
    if(!file) throw new Error("CREW_AVATAR_FILE_REQUIRED");

    const allowedTypes = new Set(["image/jpeg","image/png","image/webp","image/heic","image/heif"]);
    const fileType = String(file.type || "").toLowerCase();
    if(fileType && !allowedTypes.has(fileType)){
      throw new Error("CREW_AVATAR_UNSUPPORTED_FILE");
    }

    const { data:userData, error:userError } = await sb.auth.getUser();
    if(userError) throw new Error(`CREW_AVATAR_AUTH:${userError.message || "AUTH_FAILED"}`);

    const storageUserId = String(userData?.user?.id || "").trim();
    if(!storageUserId) throw new Error("CREW_AVATAR_AUTH_REQUIRED");

    let blob;
    try{
      blob = await imageFileToJpegBlob(file, 720, 720, 0.86);
    }catch(error){
      throw new Error(`CREW_AVATAR_IMAGE:${error?.message || "IMAGE_CONVERT_FAILED"}`);
    }

    const path = `${storageUserId}/crew/${organization.id}/avatar.jpg`;
    const { error:uploadError } = await sb.storage
      .from("biteboss-avatars")
      .upload(path, blob, {
        contentType:"image/jpeg",
        upsert:true,
        cacheControl:"3600"
      });

    if(uploadError){
      throw new Error(`CREW_AVATAR_STORAGE:${uploadError.message || "UPLOAD_FAILED"}`);
    }

    const { data } = sb.storage.from("biteboss-avatars").getPublicUrl(path);
    const publicUrl = String(data?.publicUrl || "").trim();
    if(!publicUrl) throw new Error("CREW_AVATAR_PUBLIC_URL_FAILED");
    return `${publicUrl}?v=${Date.now()}`;
  }

  function openOrganizationAvatarEditor(){
    if(!playerSession?.authenticated || !organization?.id){
      toast("크루 정보를 찾지 못했습니다.");
      return;
    }
    if(!organization?.is_leader){
      toast("크루 개설자만 크루 프로필을 변경할 수 있습니다.");
      return;
    }

    const currentUrl = String(organization.avatar_url || "").trim();
    const crewName = String(organization.name || "크루").trim();
    const fallback = Array.from(crewName)[0] || "C";
    const renameAvailableAt = organization.name_change_available_at || null;
    const renameLocked = Boolean(
      renameAvailableAt &&
      new Date(renameAvailableAt).getTime() > Date.now()
    );

    openModal("크루 프로필", `
      <div class="crew-profile-editor">
        <div class="crew-profile-editor-hero">
          <div class="crew-avatar-editor-preview">
            ${currentUrl
              ? `<img src="${escapeAttr(currentUrl)}" alt="${escapeAttr(crewName)} 크루 프로필" loading="lazy" decoding="async" />`
              : `<span aria-hidden="true">${escapeHtml(fallback)}</span>`}
          </div>
          <div class="crew-profile-hero-copy">
            <strong>${escapeHtml(crewName)}</strong>
          </div>
        </div>

        <section class="crew-profile-edit-section">
          <div class="profile-edit-label">
            <strong>크루 이미지</strong>
          </div>
          <label class="crew-image-picker" for="organizationAvatarInput">
            <span class="crew-image-picker-copy">
              <strong>이미지 선택</strong>
              <small>JPG · PNG · WEBP</small>
            </span>
            <span class="crew-image-picker-action" aria-hidden="true">선택</span>
          </label>
          <input id="organizationAvatarInput" class="visually-hidden-file" type="file" accept="image/png,image/jpeg,image/webp" />
          <div class="crew-profile-edit-actions">
            <button id="saveOrganizationAvatarBtn" class="secondary-btn" type="button">이미지 저장</button>
            ${currentUrl ? `<button id="removeOrganizationAvatarBtn" class="text-btn crew-avatar-remove" type="button">이미지 삭제</button>` : ""}
          </div>
        </section>

        <section class="crew-profile-edit-section crew-name-edit-section">
          <div class="profile-edit-label">
            <strong>크루명</strong>
            <span>${renameLocked ? `다음 변경까지 ${escapeHtml(formatRemaining(renameAvailableAt))}` : "크루명은 월 1회 변경할 수 있습니다."}</span>
          </div>
          <input
            id="organizationRenameInput"
            class="input profile-edit-input"
            type="text"
            maxlength="30"
            autocomplete="off"
            value="${escapeAttr(crewName)}" />
          <button
            id="renameOrganizationBtn"
            class="primary-btn crew-name-save"
            type="button"
            ${renameLocked ? "disabled" : ""}>
            ${renameLocked ? "변경 대기" : "크루명 저장"}
          </button>
        </section>
      </div>
    `);

    $("#saveOrganizationAvatarBtn")?.addEventListener("click", saveOrganizationAvatarFromModal);
    $("#removeOrganizationAvatarBtn")?.addEventListener("click", removeOrganizationAvatar);
    $("#renameOrganizationBtn")?.addEventListener("click", renameOrganizationFromModal);
  }

  async function saveOrganizationAvatarFromModal(){
    const button = $("#saveOrganizationAvatarBtn");
    const file = $("#organizationAvatarInput")?.files?.[0];
    if(!file){
      toast("이미지를 선택하세요.");
      return;
    }

    if(button) button.disabled = true;
    try{
      const avatarUrl = await uploadOrganizationAvatar(file);
      const { data, error } = await sb.rpc("biteboss_update_organization_avatar_v649", {
        p_avatar_url:avatarUrl
      });

      if(error) throw new Error(`CREW_AVATAR_RPC:${error.message || "RPC_FAILED"}`);
      if(!data?.ok) throw new Error(`CREW_AVATAR_RPC:${data?.error || "CREW_AVATAR_UPDATE_FAILED"}`);

      organization = data.organization || organization;
      closeModal();
      renderOrganizationUi();
      updateProfileUi();
      await Promise.all([loadStores(), loadHome()]);
      toast("크루 프로필 이미지를 변경했습니다.");
    }catch(error){
      console.warn("BiteBoss crew avatar:", error);
      const code = String(error?.message || "");
      let message = "크루 프로필 이미지를 저장하지 못했습니다.";

      if(code.includes("LEADER_REQUIRED")){
        message = "크루 개설자만 프로필 이미지를 변경할 수 있습니다.";
      }else if(code.includes("CREW_AVATAR_STORAGE")){
        message = "이미지를 올리지 못했습니다. 잠시 후 다시 시도해 주세요.";
      }else if(code.includes("CREW_AVATAR_RPC") && code.includes("Could not find the function")){
        message = "지금은 크루 이미지를 바꿀 수 없습니다. 잠시 후 다시 시도해 주세요.";
      }else if(code.includes("CREW_AVATAR_RPC")){
        message = "이미지를 저장하지 못했습니다. 다시 시도해 주세요.";
      }else if(code.includes("CREW_AVATAR_IMAGE") || code.includes("UNSUPPORTED_FILE")){
        message = "이 이미지를 처리하지 못했습니다. JPG, PNG 또는 WEBP 이미지를 사용하세요.";
      }else if(code.includes("CREW_AVATAR_AUTH")){
        message = "로그인 세션을 확인하지 못했습니다. 다시 로그인한 뒤 시도하세요.";
      }

      toast(message);
    }finally{
      if(button) button.disabled = false;
    }
  }

  async function removeOrganizationAvatar(){
    const button = $("#removeOrganizationAvatarBtn");
    if(button) button.disabled = true;
    try{
      const { data, error } = await sb.rpc("biteboss_update_organization_avatar_v649", {
        p_avatar_url:""
      });
      if(error) throw error;
      if(!data?.ok) throw new Error(data?.error || "CREW_AVATAR_UPDATE_FAILED");

      organization = data.organization || organization;
      closeModal();
      renderOrganizationUi();
      updateProfileUi();
      await Promise.all([loadStores(), loadHome()]);
      toast("크루 프로필 이미지를 삭제했습니다.");
    }catch(error){
      console.warn("BiteBoss remove crew avatar:", error);
      toast("크루 프로필 이미지를 삭제하지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }


  async function renameOrganizationFromModal(){
    if(!organization?.is_leader){
      toast("크루 개설자만 크루명을 변경할 수 있습니다.");
      return;
    }

    const button = $("#renameOrganizationBtn");
    const input = $("#organizationRenameInput");
    const nextName = String(input?.value || "").trim().replace(/\s+/g," ");
    const currentName = String(organization?.name || "").trim().replace(/\s+/g," ");

    if(nextName.length < 2 || nextName.length > 30){
      toast("크루명은 2~30자로 입력하세요.");
      return;
    }
    if(nextName === currentName){
      toast("현재 크루명과 같습니다.");
      return;
    }

    if(button) button.disabled = true;
    try{
      const { data, error } = await sb.rpc("biteboss_rename_organization_v652", {
        p_name:nextName
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          LEADER_REQUIRED:"크루 개설자만 크루명을 변경할 수 있습니다.",
          INVALID_NAME:"크루명은 2~30자로 입력하세요.",
          SAME_NAME:"현재 크루명과 같습니다.",
          NAME_TAKEN:"이미 사용 중인 크루명입니다.",
          NAME_RESERVED:"이미 사용 중인 크루명입니다."
        })[data?.error];

        if(data?.error === "RENAME_COOLDOWN"){
          toast(data?.available_at
            ? `크루명은 ${formatRemaining(data.available_at)} 후 다시 변경할 수 있습니다.`
            : "크루명은 월 1회 변경할 수 있습니다.");
        }else{
          toast(message || "크루명을 변경하지 못했습니다.");
        }
        return;
      }

      organization = data.organization || organization;
      closeModal();
      await loadMyOrganization();
      await Promise.all([loadStores(), loadHome(), loadRank()]);
      toast(`크루명이 ${organization?.name || nextName}(으)로 변경되었습니다.`);
    }catch(error){
      console.warn("BiteBoss crew rename:", error);
      toast("크루명을 변경하지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }

  async function loadMyOrganization(){
    if(!window.sb){
      organization = null;
      organizationCooldown = null;
      organizationInvites = [];
      organizationMembers = [];
      renderOrganizationUi();
      return null;
    }

    try{
      const [orgResult, cooldownResult, invitesResult, membersResult] = await Promise.all([
        sb.rpc("biteboss_my_organization"),
        sb.rpc("biteboss_organization_cooldown_status"),
        sb.rpc("biteboss_my_organization_invites"),
        sb.rpc("biteboss_organization_members")
      ]);

      if(orgResult.error) throw orgResult.error;

      organization = orgResult.data || null;
      organizationInvites = Array.isArray(invitesResult.data) ? invitesResult.data : [];
      organizationMembers = Array.isArray(membersResult.data) ? membersResult.data : [];

      if(cooldownResult.error){
        console.warn("BiteBoss organization cooldown:", cooldownResult.error);
        organizationCooldown = null;
      }else{
        organizationCooldown = cooldownResult.data || null;
      }

      if(invitesResult.error){
        console.warn("BiteBoss organization invites:", invitesResult.error);
        organizationInvites = [];
      }

      if(membersResult.error){
        console.warn("BiteBoss organization members:", membersResult.error);
        organizationMembers = [];
      }
    }catch(error){
      console.warn("BiteBoss organization:", error);
      organization = null;
      organizationCooldown = null;
      organizationInvites = [];
      organizationMembers = [];
    }

    renderOrganizationUi();
    updateProfileUi();
    return organization;
  }

  function crewMemberName(member){
    return String(member?.nickname || member?.username || "사용자").trim();
  }

  function crewMemberAvatar(member){
    const isMe = Boolean(profile?.nickname && crewMemberName(member) === String(profile.nickname).trim());
    return String(
      member?.avatar_url ||
      member?.profile_avatar_url ||
      member?.profile_image_url ||
      member?.photo_url ||
      member?.image_url ||
      (isMe ? profile?.avatar_url : "") ||
      ""
    ).trim();
  }

  function renderOrganizationUi(){
    const hasOrg = Boolean(organization?.id);
    const name = String(organization?.name || "").trim();
    const cooldownActive = Boolean(organizationCooldown?.active);
    const cooldownUntil = organizationCooldown?.cooldown_until || null;

    setText("#organizationName", hasOrg ? name : "크루 없음");
    $("#organizationPanelOpen")?.classList.toggle("is-empty", !hasOrg);
    setText(
      "#organizationRole",
      hasOrg
        ? `점령지 ${Number(organization.territory_count || 0)}곳`
        : cooldownActive && cooldownUntil
          ? `다시 가입하기까지 ${formatRemaining(cooldownUntil)}`
          : ""
    );
    const roleEl = $("#organizationRole");
    if(roleEl) roleEl.classList.toggle("hidden", !hasOrg && !cooldownActive);

    $("#crewManage")?.classList.toggle("hidden", !hasOrg);

    const crewAvatarButton = $("#organizationAvatarButton");
    const crewAvatarImage = $("#organizationAvatarImage");
    const crewAvatarFallback = $("#organizationAvatarFallback");
    const crewAvatarUrl = hasOrg ? String(organization.avatar_url || "").trim() : "";
    if(crewAvatarButton){
      crewAvatarButton.classList.toggle("hidden", !hasOrg);
      crewAvatarButton.disabled = !Boolean(hasOrg && organization?.is_leader);
      crewAvatarButton.classList.toggle("is-editable", Boolean(hasOrg && organization?.is_leader));
      crewAvatarButton.setAttribute(
        "aria-label",
        organization?.is_leader ? "크루 프로필 이미지 변경" : "크루 프로필 이미지"
      );
    }
    if(crewAvatarImage){
      if(crewAvatarUrl){
        crewAvatarImage.src = crewAvatarUrl;
        crewAvatarImage.alt = `${name || "크루"} 프로필`;
        crewAvatarImage.classList.remove("hidden");
      }else{
        crewAvatarImage.removeAttribute("src");
        crewAvatarImage.alt = "";
        crewAvatarImage.classList.add("hidden");
      }
    }
    if(crewAvatarFallback){
      crewAvatarFallback.textContent = Array.from(name || "C")[0] || "C";
      crewAvatarFallback.classList.toggle("hidden", Boolean(crewAvatarUrl));
    }

    const create = $("#createOrganizationBtn");
    if(create){
      const hasBoss = Number(summary?.active_boss_count || 0) > 0;
      const loggedIn = Boolean(playerSession?.authenticated);
      const canCreate = Boolean(
        loggedIn &&
        !hasOrg &&
        hasBoss &&
        !cooldownActive
      );

      create.classList.toggle("hidden", hasOrg || !loggedIn);
      create.disabled = Boolean(loggedIn && !canCreate);

      if(loggedIn && cooldownActive && cooldownUntil){
        create.textContent = `재가입 대기 ${formatRemaining(cooldownUntil)}`;
      }else if(loggedIn){
        create.textContent = canCreate ? "크루 만들기" : "보스가 되어 크루 만들기";
      }
    }

    const crewActions = $(".crew-actions");
    const isCrewLeader = Boolean(hasOrg && organization?.is_leader);
    crewActions?.classList.toggle("is-leader-actions", isCrewLeader);

    const invite = $("#inviteOrganizationMemberBtn");
    if(invite){
      const canInvite = isCrewLeader;
      invite.classList.toggle("hidden", !canInvite);
      invite.disabled = !canInvite;
    }

    const independence = $("#foundIndependentOrganizationBtn");
    if(independence){
      const canFoundIndependent = Boolean(
        hasOrg &&
        !organization?.is_leader &&
        Number(summary?.active_boss_count || 0) > 0
      );
      independence.classList.toggle("hidden", !canFoundIndependent);
      independence.disabled = !canFoundIndependent;
    }

    const leave = $("#leaveOrganizationBtn");
    if(leave){
      leave.classList.toggle("hidden", !hasOrg);
      leave.textContent = organization?.is_leader ? "크루 해산" : "크루 탈퇴";
    }

    const memberBox = $("#organizationMemberList");
    if(memberBox){
      memberBox.classList.toggle("hidden", !hasOrg);

      if(hasOrg && organizationMembers.length){
        memberBox.innerHTML = organizationMembers.map(member => {
          const memberName = crewMemberName(member);
          const memberAvatar = crewMemberAvatar(member);
          const isLeader = member.role === "leader";
          const canManage = Boolean(organization?.is_leader && !isLeader && member.user_id);

          return `
            <article class="crew-member" data-player-profile="${escapeAttr(member.user_id || "")}" data-player-avatar="${escapeAttr(memberAvatar)}">
              ${bossAvatarMarkup(memberAvatar, memberName, "crew-member-avatar")}
              <strong>${escapeHtml(memberName)}</strong>
              ${isLeader ? `<span class="crew-member-role">개설자</span>` : ""}
              ${canManage ? `<button class="crew-member-more" type="button" data-manage-member="${escapeAttr(member.user_id)}" data-member-name="${escapeAttr(memberName)}" aria-label="${escapeAttr(memberName)} 관리"><i></i></button>` : ""}
            </article>
          `;
        }).join("");
      }else{
        memberBox.innerHTML = "";
      }
    }
    setText("#crewMemberCount", organizationMembers.length || Number(organization?.member_count || 0));
    const faces = $("#crewFaces");
    if(faces){
      faces.innerHTML = organizationMembers.slice(0, 4)
        .map(member => bossAvatarMarkup(crewMemberAvatar(member), crewMemberName(member), "crew-face"))
        .join("");
    }

    const invitesBox = $("#organizationInvites");
    if(invitesBox){
      const showInvites = !hasOrg && organizationInvites.length > 0;
      invitesBox.classList.toggle("hidden", !showInvites);

      if(showInvites){
        invitesBox.innerHTML = `
          <div class="organization-invites-head">
            <span>초대</span>
            <strong>${organizationInvites.length}</strong>
          </div>
          ${organizationInvites.map(inviteRow => `
            <article class="organization-invite-row">
              <div>
                <strong>${escapeHtml(inviteRow.organization_name || "크루")}</strong>
                <span>${escapeHtml(formatRemaining(inviteRow.expires_at))} 남음</span>
              </div>
              <div class="organization-invite-actions">
                <button type="button" data-org-invite="${escapeAttr(inviteRow.id)}" data-accept="true">참여</button>
                <button type="button" data-org-invite="${escapeAttr(inviteRow.id)}" data-accept="false">거절</button>
              </div>
            </article>
          `).join("")}
        `;
      }else{
        invitesBox.innerHTML = "";
      }
    }
  }

  function startCrewFromRank(){
    if(!playerSession?.authenticated || Number(summary?.active_boss_count || 0) > 0) openOrganizationCreate();
    else openTab("stores");
  }

  function openOrganizationCreate(){
    if(!playerSession?.authenticated){
      openMemberLogin();
      return;
    }

    if(organization?.id){
      toast("이미 크루에 소속되어 있습니다.");
      return;
    }

    if(organizationCooldown?.active){
      toast(`크루 가입과 창설 대기 시간이 ${formatRemaining(organizationCooldown.cooldown_until)} 남았습니다.`);
      return;
    }

    if(Number(summary?.active_boss_count || 0) < 1){
      toast("한 매장의 보스가 된 뒤 크루를 만들 수 있습니다.");
      return;
    }

    openModal("크루 만들기", `
      <div class="form-grid organization-create-form">
        <label>
          크루명
          <input id="organizationNameInput" class="input" maxlength="30" autocomplete="off" placeholder="2~30자" />
        </label>
        <p class="organization-create-note">현재 보스 매장 1곳 이상이 필요합니다. 대소문자·연속 공백만 다른 크루명은 같은 이름으로 처리됩니다.</p>
        <button id="organizationCreateSubmit" class="primary-btn" type="button">만들기</button>
      </div>
    `);

    $("#organizationCreateSubmit")?.addEventListener("click", createOrganization);
  }

  async function createOrganization(){
    const name = String($("#organizationNameInput")?.value || "").trim().replace(/\s+/g," ");
    if(name.length < 2 || name.length > 30){
      toast("크루명은 2~30자로 입력하세요.");
      return;
    }

    const button = $("#organizationCreateSubmit");
    if(button) button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_create_organization_v62", { p_name:name });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          BOSS_REQUIRED:"한 매장의 보스가 된 뒤 크루를 만들 수 있습니다.",
          ALREADY_IN_CREW:"이미 크루에 소속되어 있습니다.",
          CREW_COOLDOWN:data?.cooldown_until ? `크루 창설 대기 시간이 ${formatRemaining(data.cooldown_until)} 남았습니다.` : "크루 창설 대기 시간이 남았습니다.",
          NAME_TAKEN:"이미 사용 중인 크루 이름입니다.",
          NAME_RESERVED:"대소문자·공백만 다른 동일 크루 이름이 이미 사용 중입니다.",
          INVALID_NAME:"크루 이름은 2~30자로 입력하세요."
        })[data?.error] || "크루를 만들지 못했습니다.";
        toast(message);
        return;
      }

      organization = data.organization || null;
      organizationCooldown = null;
      closeModal();
      await loadMyOrganization();
      renderOrganizationUi();
      updateProfileUi();
      toast(`${organization?.name || name} 크루를 만들었습니다.`);
      if(organization?.id) await openOrganizationDetail(organization.id);
    }catch(error){
      console.warn("BiteBoss create crew:", error);
      toast("크루를 만들지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }

  function handleOrganizationMemberAction(event){
    const button = event.target.closest("[data-manage-member]");
    if(!button) return;
    event.preventDefault();
    event.stopPropagation();
    const userId = String(button.dataset.manageMember || "").trim();
    if(userId) openCrewMemberActions(userId, String(button.dataset.memberName || "멤버").trim());
  }

  function openCrewMemberActions(userId, memberName){
    openModal(memberName, `
      <div class="crew-member-actions">
        <button type="button" data-transfer-leader>리더 넘기기</button>
        <button type="button" class="is-danger" data-kick-member>크루에서 내보내기</button>
      </div>
    `);
    $("[data-transfer-leader]")?.addEventListener("click", () => openLeadershipTransferConfirm(userId, memberName));
    $("[data-kick-member]")?.addEventListener("click", () => openOrganizationKickConfirm(userId, memberName));
  }

  function openOrganizationKickConfirm(userId, memberName){
    if(!organization?.is_leader){
      toast("크루 개설자만 멤버를 내보낼 수 있습니다.");
      return;
    }

    openModal("멤버 내보내기", `
      <div class="organization-kick-confirm">
        <span>내보낼 멤버</span>
        <strong>${escapeHtml(memberName)}</strong>
        <p>${escapeHtml(organization?.name || "크루")}에서 이 멤버를 제외합니다.</p>
        <p class="organization-kick-note">멤버의 보스 기록과 경험치는 유지됩니다. 크루 점령 집계에서는 즉시 제외됩니다.</p>
        <button
          id="organizationKickConfirm"
          class="danger-btn"
          type="button"
          data-kick-user="${escapeAttr(userId)}">
          내보내기
        </button>
      </div>
    `);

    $("#organizationKickConfirm")?.addEventListener("click", kickOrganizationMember);
  }
  async function kickOrganizationMember(event){
    const button = event.currentTarget;
    const userId = String(button?.dataset?.kickUser || "").trim();
    if(!userId) return;

    if(button) button.disabled = true;
    try{
      const { data, error } = await sb.rpc("biteboss_kick_organization_member_v7513", {
        p_target_user_id:userId
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          LEADER_REQUIRED:"크루 개설자만 멤버를 내보낼 수 있습니다.",
          TARGET_REQUIRED:"내보낼 멤버를 선택하세요.",
          CANNOT_KICK_SELF:"본인은 내보낼 수 없습니다. 크루 해산 또는 리더 넘기기를 이용하세요.",
          TARGET_NOT_MEMBER:"현재 크루 멤버가 아닙니다.",
          CANNOT_KICK_LEADER:"개설자는 내보낼 수 없습니다."
        })[data?.error] || "멤버를 내보내지 못했습니다.";
        toast(message);
        return;
      }

      closeModal();
      await Promise.all([
        loadMyOrganization(),
        loadStores(),
        loadHome(),
        loadRank()
      ]);
      toast(`${data?.member_name || "크루원"}을(를) 크루에서 제외했습니다.`);
    }catch(error){
      console.warn("BiteBoss kick organization member:", error);
      const message = String(error?.message || "");
      if(message.includes("Could not find the function") || message.includes("PGRST202")){
        toast("지금은 멤버를 내보낼 수 없습니다. 잠시 후 다시 시도해 주세요.");
      }else{
        toast("멤버를 내보내지 못했습니다.");
      }
    }finally{
      if(button) button.disabled = false;
    }
  }
  function openLeadershipTransferConfirm(userId, memberName){
    if(!organization?.is_leader){
      toast("현재 개설자만 리더를 넘길 수 있습니다.");
      return;
    }

    openModal("리더 넘기기", `
      <div class="organization-transfer-confirm">
        <span>새 개설자</span>
        <strong>${escapeHtml(memberName)}</strong>
        <p>${escapeHtml(organization?.name || "크루")}의 개설자 권한을 이 멤버에게 넘깁니다.</p>
        <div class="organization-transfer-rules">
          <p>경험치 <strong>그대로</strong></p>
          <p>보스 매장과 점령지 <strong>그대로</strong></p>
          <p>재가입 대기 <strong>없음</strong></p>
        </div>
        <p class="organization-transfer-note">이전 개설자는 일반 멤버가 됩니다. 이후 크루를 탈퇴하면 일반 멤버 탈퇴 규칙이 적용됩니다.</p>
        <button
          id="organizationTransferConfirm"
          class="primary-btn"
          type="button"
          data-new-leader="${escapeAttr(userId)}">
          리더 넘기기
        </button>
      </div>
    `);

    $("#organizationTransferConfirm")?.addEventListener("click", transferOrganizationLeadership);
  }
  async function transferOrganizationLeadership(event){
    const button = event.currentTarget;
    const userId = String(button?.dataset?.newLeader || "").trim();
    if(!userId) return;

    button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_transfer_organization_leadership", {
        p_new_leader_user_id:userId
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          TARGET_REQUIRED:"새 개설자를 선택하세요.",
          ALREADY_LEADER:"이미 현재 개설자입니다.",
          LEADER_REQUIRED:"현재 개설자만 리더를 넘길 수 있습니다.",
          TARGET_NOT_MEMBER:"같은 크루의 멤버만 개설자로 지정할 수 있습니다."
        })[data?.error] || "리더를 넘기지 못했습니다.";

        toast(message);
        return;
      }

      closeModal();
      await loadMyOrganization();
      toast(`${data.new_leader_name || "멤버"}에게 개설자 권한을 넘겼습니다.`);
    }catch(error){
      console.warn("BiteBoss transfer organization leadership:", error);
      toast("리더를 넘기지 못했습니다.");
    }finally{
      button.disabled = false;
    }
  }


  function handlePlayerProfileOpen(event){
    if(event.target.closest("button,a,input,select,textarea,label,[data-kick-member],[data-transfer-leader]")) return;
    const target = event.target.closest("[data-player-profile]");
    if(!target) return;

    const userId = String(target.dataset.playerProfile || "").trim();
    if(!userId) return;

    if(target.matches("[data-activity-store]")){
      const storeId = target.dataset.activityStore;
      if(event.metaKey || event.ctrlKey){
        if(storeId) openStoreDetail(storeId);
        return;
      }
    }

    event.preventDefault();
    event.stopPropagation();

    const avatarHint = String(target.dataset.playerAvatar || "").trim();
    openPlayerProfile(userId, avatarHint);
  }


  async function fetchPlayerProfileData(userId){
    const params = { p_user_id:userId };
    const rpcNames = [
      "biteboss_player_profile_v8129",
      "biteboss_player_profile_v766",
      "biteboss_player_profile_v7568",
      "biteboss_player_profile"
    ];

    for(const rpcName of rpcNames){
      const result = await sb.rpc(rpcName, params);
      if(!result.error || !isMissingRpcError(result.error)) return result;
    }

    return { data:null, error:new Error("PLAYER_PROFILE_RPC_MISSING") };
  }

  async function fetchCanonicalPlayerBattleRecord(userId){
    const targetUserId=String(userId || "").trim();
    if(!targetUserId) return null;
    const { data, error } = await sb.rpc("biteboss_player_battle_record_v8280", { p_user_id:targetUserId });
    if(error){
      if(!isMissingRpcError(error)) console.warn("BiteBoss canonical battle record:", error);
      return null;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if(!row || row.ok === false) return null;
    return row;
  }

  async function fetchPlayerReclaimActivity(userId, limit=20){
    const targetUserId=String(userId || "").trim();
    if(!targetUserId) return [];
    const { data, error } = await sb.rpc("biteboss_player_reclaim_activity_v8280", {
      p_user_id:targetUserId,
      p_limit:Math.max(1,Math.min(50,Number(limit)||20))
    });
    if(error){
      if(!isMissingRpcError(error)) console.warn("BiteBoss player reclaim activity:", error);
      return [];
    }
    return Array.isArray(data) ? data : [];
  }

  function mergePlayerRecentActivity(baseRows, reclaimRows, limit=20){
    const seen=new Set();
    return [...(Array.isArray(baseRows)?baseRows:[]),...(Array.isArray(reclaimRows)?reclaimRows:[])]
      .sort((a,b)=>new Date(b?.created_at||0).getTime()-new Date(a?.created_at||0).getTime())
      .filter(row=>{
        const key=[String(row?.result||""),String(row?.store_id||""),String(row?.created_at||"")].join(":");
        if(seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0,Math.max(1,Number(limit)||20));
  }

  async function openPlayerProfile(userId, avatarHint = ""){
    openModal("사용자 프로필", `<div class="app-state">사용자 정보를 불러오는 중…</div>`, { type:"player-profile" });

    try{
      const [{ data, error }, canonicalRecord, reclaimRows] = await Promise.all([
        fetchPlayerProfileData(userId),
        fetchCanonicalPlayerBattleRecord(userId),
        fetchPlayerReclaimActivity(userId,20)
      ]);

      if(error) throw error;
      if(!data?.ok) throw new Error(data?.error || "PLAYER_LOAD_FAILED");

      if(canonicalRecord) data.canonical_battle_record = canonicalRecord;
      data.recent_activity = mergePlayerRecentActivity(data.recent_activity,reclaimRows,20);

      if(data?.player){
        const sameAsCurrentProfile = Boolean(
          profile?.nickname &&
          data.player.nickname &&
          String(profile.nickname).trim() === String(data.player.nickname).trim()
        );

        data.player.avatar_url = String(
          data.player.avatar_url ||
          data.player.profile_avatar_url ||
          data.player.profile_image_url ||
          data.player.photo_url ||
          data.player.image_url ||
          avatarHint ||
          (sameAsCurrentProfile ? profile?.avatar_url : "") ||
          ""
        ).trim();
      }

      renderPlayerProfile(data, userId);
    }catch(error){
      console.warn("BiteBoss player profile:", error);
      const body = $("#modalBody");
      setRetryState(body, "이용자 정보를 불러오지 못했습니다.", async () => {
        await openPlayerProfile(userId, avatarHint);
      });
    }
  }


  // The same activity row as on my own profile, told about someone else.
  function playerActivityLine(row){
    const result = String(row.result || ""), took = Boolean(row.as_challenger);
    const [mark, detail] = {
      boss_win:took ? ["crown", "점령 성공"] : ["lost", "점령 상실"],
      crew:took ? ["lost", "도전 실패"] : ["shield", "방어 성공"],
      boss_visit:["shield", "점령 유지"],
      boss_reclaim:["crown", "점령 연장"],
      crew_kicked:["visit", "크루 제외"],
      crew_left:["visit", "크루 탈퇴"],
      crew_joined:["visit", "크루 합류"],
      crew_disbanded:["visit", "크루 해산"],
      crew_leader_changed:["visit", "개설자 변경"]
    }[result] || ["lost", "보스 도전"];
    const storeId = String(row.store_id || "").trim();
    const tag = storeId ? "button" : "div";
    return `
      <${tag} class="activity-line" ${storeId ? `type="button" data-profile-store="${escapeAttr(storeId)}"` : 'role="group"'}>
        <i class="activity-mark is-${mark}" aria-hidden="true">${ACTIVITY_MARK_SVG[mark]}</i>
        <span><strong>${escapeHtml(row.store_name || row.organization_name || "크루")}</strong><small>${detail}</small></span>
        <time>${escapeHtml(formatActivityTime(row.created_at))}</time>
      </${tag}>`;
  }

  // One name per area: "경기 고양시" also stands for its districts; Seoul stays by district.
  function regionLabel(city, district){
    const parts = [city, district].map(value => String(value || "").trim()).filter(Boolean).join(" ").split(/\s+/).filter(Boolean);
    const name = parts.filter((part, index) => part !== parts[index - 1]);
    const provincial = /^(경기|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주)/.test(name[0] || "");
    return provincial && /시$/.test(name[1] || "") ? `${name[0]} ${name[1]}` : name.join(" ");
  }

  function renderPlayerProfile(data, userId){
    const player = data.player || {};
    const recentAll = Array.isArray(data.recent_activity) ? data.recent_activity : [];
    const battleRecord = getPlayerBattleRecord(data);
    const recent = recentAll.slice(0, 3);

    // Modal shell is generic; the nickname is the hero title.
    setText("#modalTitle", "사용자 프로필");

    const orgLine = player.organization_name
      ? `${player.organization_name}${player.organization_role === "leader" ? " · 개설자" : ""}`
      : "소속 크루 없음";

    const figure = (value, label) => `<p><b>${value}</b><span>${label}</span></p>`;
    const total = Number(battleRecord.total || 0), wins = Number(battleRecord.wins || 0);

    const body = $("#modalBody");
    if(!body) return;

    body.innerHTML = `
      <div class="who">
        <section class="who-top">
          <div class="who-head">
            ${bossAvatarMarkup(player.avatar_url || "", player.nickname || "사용자", "who-avatar")}
            <div><strong>${escapeHtml(player.nickname || "사용자")}</strong><p>${escapeHtml(orgLine)}</p></div>
          </div>
          <div class="who-stats" aria-label="사용자 기록">
            ${figure(Number(player.level || 1), "레벨")}
            ${figure(Number(player.boss_count || 0).toLocaleString("ko-KR"), "보스")}
            ${figure(Number(player.valid_visits || 0).toLocaleString("ko-KR"), "방문")}
          </div>
        </section>
        ${total ? `
        <section class="who-card">
          <h4>전적</h4>
          <div class="who-figures">
            ${figure(wins.toLocaleString("ko-KR"), "승리")}
            ${figure(Number(battleRecord.losses || 0).toLocaleString("ko-KR"), "패배")}
            ${figure(`${Math.round(wins / total * 100)}%`, "승률")}
          </div>
        </section>` : ""}
        ${recent.length ? `
        <section class="who-card">
          <h4>최근 활동</h4>
          <div>${recent.map(playerActivityLine).join("")}</div>
        </section>` : total ? "" : `<section class="who-card who-empty">활동 기록 없음</section>`}
        ${playerSession?.role === "member" && String(playerSession.player_user_id || "") !== String(userId) ? `<button class="player-block-btn" data-block-player type="button">이 사용자 차단</button>` : ""}
      </div>
    `;

    $("[data-block-player]", body)?.addEventListener("click", async event => {
      const button = event.currentTarget;
      if(!await confirm(`${player.nickname || "사용자"}님을 차단할까요?\n이 사용자의 한마디가 보이지 않습니다.`)) return;
      button.disabled = true;
      if(!await setUserBlocked(userId, true)){ button.disabled = false; return; }
      $$(`[data-store-comment-id],[data-news-comment-id]`).forEach(row => {
        if(row.querySelector(`[data-player-profile="${cssEscape(userId)}"]`)) row.remove();
      });
      closeModal();
      toast("차단했습니다. 프로필에서 해제할 수 있습니다.");
    });

    $$("[data-profile-store]", body).forEach(button => {
      button.addEventListener("click", () => {
        const storeId = button.dataset.profileStore;
        closeModal();
        if(storeId){
          openStoreDetail(storeId, {
            source:"player_profile_battle",
            showStoreManagerCard:false
          });
        }
      });
    });

  }

  function profileCommentRowMarkup(row){
    const visibleBody=commentVisibleBody(row.body || "");
    return `
      <button class="profile-comment-line" type="button" data-profile-comment-store="${escapeAttr(row.store_id || "")}">
        <span class="profile-comment-copy">
          <strong>${escapeHtml(row.store_name || "매장")}</strong>
          ${visibleBody ? `<small>${escapeHtml(visibleBody)}</small>` : `<small>영상 한마디</small>`}
        </span>
        <time>${escapeHtml(formatCommentTime(row.created_at))}${row.edited_at ? " · 수정됨" : ""}</time>
      </button>
    `;
  }

  function bindProfileCommentRows(root){
    root?.querySelectorAll("[data-profile-comment-store]").forEach(button => {
      button.addEventListener("click", () => {
        const storeId=String(button.dataset.profileCommentStore || "").trim();
        if(storeId) openStoreDetail(storeId,{source:"my_profile_comment",showStoreManagerCard:false});
      });
    });
  }

  async function loadMyCommentHistory(){
    const section=$("#profileCommentSection");
    const list=$("#profileCommentList");
    const allBtn=$("#profileCommentAllBtn");
    if(!section || !list) return;

    if(!playerSession?.authenticated){
      section.classList.add("hidden");
      list.innerHTML="";
      allBtn?.classList.add("hidden");
      profileCommentTotal=0;
      return;
    }

    const userId=String(
      playerSession?.player_user_id ||
      profile?.user_id ||
      authUser?.id ||
      ""
    ).trim();
    if(!userId){
      section.classList.add("hidden");
      return;
    }

    section.classList.remove("hidden");
    list.innerHTML=`<div class="app-state">한마디 기록을 불러오는 중…</div>`;

    const {data,error}=await sb.rpc("biteboss_player_comment_history_v7585",{
      p_user_id:userId,
      p_page:1,
      p_page_size:5
    });

    if(error){
      console.warn("BiteBoss my comment history:",error);
      setRetryState(list,"한마디 기록을 불러오지 못했습니다.",loadMyCommentHistory);
      return;
    }

    const payload=data && typeof data==="object" ? data : {};
    const items=Array.isArray(payload.items) ? payload.items : [];
    profileCommentTotal=Math.max(0,Number(payload.total || 0));
    allBtn?.classList.toggle("hidden",profileCommentTotal <= 5);

    list.innerHTML=items.length
      ? items.map(profileCommentRowMarkup).join("")
      : `<div class="profile-record-empty">한마디 없음</div>`;
    bindProfileCommentRows(list);
  }

  async function openProfileCommentAll(page = 1){
    const userId=String(
      playerSession?.player_user_id ||
      profile?.user_id ||
      authUser?.id ||
      ""
    ).trim();
    if(!userId) return;

    openModal("내 한마디",`<div class="profile-record-empty">한마디 기록을 불러오는 중입니다.</div>`,{type:"detail-sheet"});
    const body=$("#modalBody");
    if(!body) return;

    const safeRequestPage=Math.max(1,Number(page || 1));
    const {data,error}=await sb.rpc("biteboss_player_comment_history_v7585",{
      p_user_id:userId,
      p_page:safeRequestPage,
      p_page_size:10
    });

    if(error){
      console.warn("BiteBoss my comment history all:",error);
      setRetryState(body,"한마디 기록을 불러오지 못했습니다.",()=>openProfileCommentAll(safeRequestPage));
      return;
    }

    const payload=data && typeof data==="object" ? data : {};
    const items=Array.isArray(payload.items) ? payload.items : [];
    const total=Math.max(0,Number(payload.total || 0));
    const safePage=Math.max(1,Number(payload.page || safeRequestPage));
    const pageCount=Math.max(1,Math.ceil(total/10));

    body.innerHTML=`
      <div class="profile-comment-all">
        ${items.length ? items.map(profileCommentRowMarkup).join("") : `<div class="profile-record-empty">한마디 없음</div>`}
      </div>
      ${total > 10 ? `<nav id="profileCommentAllPagination" class="list-pagination profile-comment-pagination" aria-label="내 한마디 페이지"></nav>` : ""}
    `;
    bindProfileCommentRows(body);
    if(total > 10){
      renderPagination("#profileCommentAllPagination", safePage, total, 10, nextPage => {
        openProfileCommentAll(nextPage);
      });
    }
  }

  async function openCurrentOrganizationDetail(){
    const orgId = organization?.id;
    if(!orgId){
      toast("소속된 크루가 없습니다.");
      return;
    }

    await openOrganizationDetail(orgId);
  }


  function organizationMemberAvatar(member = {}){
    return String(
      member.avatar_url ||
      member.profile_avatar_url ||
      member.profile_image_url ||
      member.photo_url ||
      member.image_url ||
      ""
    ).trim();
  }

  function organizationMemberUserIds(member = {}){
    return [...new Set([
      member.user_id,
      member.player_user_id,
      member.member_user_id,
      member.profile_user_id,
      member.player_id
    ].map(value => String(value || "").trim()).filter(Boolean))];
  }

  async function hydrateOrganizationMemberAvatars(members = []){
    const source = Array.isArray(members) ? members : [];
    const hydrated = await Promise.all(source.map(async member => {
      if(organizationMemberAvatar(member)) return member;

      for(const userId of organizationMemberUserIds(member)){
        try{
          const { data:profileData, error:profileError } = await sb.rpc("biteboss_player_profile", {
            p_user_id:userId
          });
          if(profileError || !profileData?.ok || !profileData?.player) continue;
          const avatarUrl = organizationMemberAvatar(profileData.player);
          if(avatarUrl) return {...member, avatar_url:avatarUrl, user_id:member.user_id || userId};
        }catch(profileError){
          console.warn("BiteBoss crew member profile avatar:", profileError);
        }
      }

      return member;
    }));

    const needsRankFallback = hydrated.some(member => !organizationMemberAvatar(member));
    if(!needsRankFallback) return hydrated;

    try{
      const { data:rankData, error:rankError } = await sb.rpc("biteboss_game_rankings_v656", {
        p_scope:"players",
        p_limit:50
      });
      if(rankError || !Array.isArray(rankData)) return hydrated;

      const byUserId = new Map();
      const byNickname = new Map();
      rankData.forEach(row => {
        const avatarUrl = organizationMemberAvatar(row);
        if(!avatarUrl) return;
        const userId = String(row.user_id || "").trim();
        const nickname = String(row.nickname || "").trim();
        if(userId) byUserId.set(userId, avatarUrl);
        if(nickname && !byNickname.has(nickname)) byNickname.set(nickname, avatarUrl);
      });

      return hydrated.map(member => {
        if(organizationMemberAvatar(member)) return member;
        const matchedId = organizationMemberUserIds(member).find(userId => byUserId.has(userId));
        const nickname = String(member.nickname || member.username || "").trim();
        const avatarUrl = (matchedId && byUserId.get(matchedId)) || byNickname.get(nickname) || "";
        return avatarUrl ? {...member, avatar_url:avatarUrl} : member;
      });
    }catch(rankError){
      console.warn("BiteBoss crew member ranking avatar fallback:", rankError);
      return hydrated;
    }
  }

  async function openOrganizationDetail(orgId){
    openModal("크루 프로필", `<div class="store-detail-loading">크루 정보를 불러오는 중…</div>`, { type:"player-profile" });

    try{
      const { data, error } = await sb.rpc("biteboss_organization_detail", {
        p_organization_id:orgId
      });
      if(error) throw error;
      if(!data?.ok) throw new Error(data?.error || "CREW_LOAD_FAILED");

      if(Array.isArray(data.members) && data.members.length){
        data.members = await hydrateOrganizationMemberAvatars(data.members);
      }

      renderOrganizationDetail(data, orgId);
    }catch(error){
      console.warn("BiteBoss organization detail:", error);
      const body = $("#modalBody");
      if(body) body.innerHTML = `<div class="store-detail-empty is-error-state"><strong>크루 정보를 불러오지 못했습니다.</strong><button id="organizationDetailRetry" class="secondary-btn" type="button">다시 시도</button></div>`;
      $("#organizationDetailRetry")?.addEventListener("click", () => openOrganizationDetail(orgId));
    }
  }

  function territoryRecencyValue(row = {}){
    const value = row.started_at || row.captured_at || row.claimed_at || row.updated_at || row.created_at || "";
    const timestamp = value ? new Date(value).getTime() : 0;
    return Number.isFinite(timestamp) ? timestamp : 0;
  }

  function renderOrganizationDetail(data, requestedOrgId = ""){
    const org = data.organization || {};
    const members = Array.isArray(data.members) ? data.members : [];
    const allTerritories = Array.isArray(data.territories) ? data.territories : [];
    const isOwnOrganization = Boolean(
      organization?.id &&
      String(organization.id) === String(requestedOrgId || org.id || "")
    );
    const sortedTerritories = [...allTerritories].sort((a,b) => territoryRecencyValue(b) - territoryRecencyValue(a));
    const publicTerritories = sortedTerritories.slice(0,3);
    const leaderName = crewLeaderName(org, members);
    const CREW_PAGE_SIZE = 8;
    let territoryPage = 1;
    let memberPage = 1;

    setText("#modalTitle", "크루 프로필");

    const body = $("#modalBody");
    if(!body) return;

    const memberRowMarkup = member => {
      const memberName = String(member.nickname || member.username || "사용자").trim();
      const memberAvatar = String(
        member.avatar_url ||
        member.profile_avatar_url ||
        member.profile_image_url ||
        member.photo_url ||
        member.image_url ||
        ""
      ).trim();
      return `
        <div class="who-row">
          ${bossAvatarMarkup(memberAvatar, memberName, "who-row-avatar")}
          <strong>${escapeHtml(memberName)}</strong>
          ${member.role === "leader" ? "<small>개설자</small>" : ""}
        </div>
      `;
    };

    const territoryRegionKey = row => regionLabel(row.city, row.district) || "기타 지역";

    const territoryRegionGroups = rows => {
      const groups = new Map();
      rows.forEach(row => {
        const key = territoryRegionKey(row);
        if(!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      });
      return [...groups.entries()]
        .map(([region, items]) => ({ region, items }))
        .sort((a,b) => b.items.length - a.items.length || a.region.localeCompare(b.region, "ko"));
    };

    const territoryStoreMarkup = row => {
      const protectedNow = Boolean(
        row.protected_until &&
        new Date(row.protected_until).getTime() > Date.now()
      );
      const privateStatus = protectedNow
        ? `보호 ${formatRemaining(row.protected_until)} 남음`
        : "";
      const detail = isOwnOrganization
        ? [row.boss_nickname || "보스", privateStatus].filter(Boolean).join(" · ")
        : territoryRegionKey(row);

      return `
        <button class="who-row" type="button" data-org-territory-store="${escapeAttr(row.store_id)}">
          <span><strong>${escapeHtml(row.store_name || "매장")}</strong><small>${escapeHtml(detail)}</small></span>
          <i class="who-go" aria-hidden="true"></i>
        </button>
      `;
    };

    const territoryRegionCardMarkup = (group, index, open) => `
        <div class="who-region" data-crew-region-card>
          <button class="who-row" type="button" aria-expanded="${open}" aria-controls="crewRegionStores${index}" data-crew-region-toggle>
            <strong>${escapeHtml(group.region)}</strong>
            <b>${group.items.length}</b>
            <i class="who-go is-down" aria-hidden="true"></i>
          </button>
          <div id="crewRegionStores${index}" class="who-region-stores${open ? "" : " hidden"}" data-crew-region-stores>
            ${group.items.map(territoryStoreMarkup).join("")}
          </div>
        </div>
      `;

    body.innerHTML = `
      <div class="who">
        <section class="who-top">
          <div class="who-head">
            ${bossAvatarMarkup(String(org.avatar_url || "").trim(), org.name || "크루", "who-avatar")}
            <div>
              <strong>${escapeHtml(org.name || "크루")}</strong>
              ${leaderName ? `<p>개설자 ${escapeHtml(leaderName)}</p>` : ""}
            </div>
          </div>
          <div class="who-stats" aria-label="크루 기록">
            <p><b>${Number(org.territory_count || allTerritories.length || 0).toLocaleString("ko-KR")}</b><span>점령지</span></p>
            <p><b>${Number(org.member_count || members.length || 0)}</b><span>멤버</span></p>
          </div>
        </section>

        <section class="who-card">
          <div class="crew-detail-tabs" role="tablist" aria-label="크루 상세">
            <button class="crew-detail-tab active" type="button" role="tab" aria-selected="true" data-crew-detail-tab="territory">${isOwnOrganization ? "점령지" : "최근 점령지"}</button>
            <button class="crew-detail-tab" type="button" role="tab" aria-selected="false" data-crew-detail-tab="members">멤버</button>
          </div>
          <div data-crew-detail-panel="territory">
            <div data-crew-territory-list></div>
            <nav class="list-pagination hidden" data-crew-territory-pagination aria-label="크루 점령지 페이지"></nav>
            ${!isOwnOrganization && Number(org.territory_count || allTerritories.length) > publicTerritories.length
              ? `<p class="who-note">최근 ${publicTerritories.length}곳만 공개</p>`
              : ""}
          </div>
          <div class="hidden" data-crew-detail-panel="members">
            <div data-crew-member-list></div>
            <nav class="list-pagination hidden" data-crew-member-pagination aria-label="크루 멤버 페이지"></nav>
          </div>
        </section>
      </div>
    `;

    const bindTerritoryRows = () => {
      $$('[data-org-territory-store]', body).forEach(button => {
        button.addEventListener("click", () => {
          const storeId = button.dataset.orgTerritoryStore;
          closeModal();
          if(storeId) openStoreDetail(storeId);
        });
      });
    };

    const renderTerritoryPage = () => {
      const list = $('[data-crew-territory-list]', body);
      const nav = $('[data-crew-territory-pagination]', body);
      if(!list || !nav) return;

      const source = isOwnOrganization ? sortedTerritories : publicTerritories;
      const groups = territoryRegionGroups(source);
      const REGION_PAGE_SIZE = 4;
      const slice = pageSlice(groups, territoryPage, REGION_PAGE_SIZE);
      territoryPage = slice.page;

      list.innerHTML = !source.length ? `<p class="who-empty">점령지 없음</p>`
        : isOwnOrganization ? slice.rows.map((group,index) => territoryRegionCardMarkup(group, index, groups.length === 1)).join("")
        : source.map(territoryStoreMarkup).join("");
      bindTerritoryRows();

      $$('[data-crew-region-toggle]', list).forEach(toggle => {
        toggle.addEventListener("click", () => {
          const card = toggle.closest("[data-crew-region-card]");
          const stores = card?.querySelector("[data-crew-region-stores]");
          if(!card || !stores) return;
          const opening = toggle.getAttribute("aria-expanded") !== "true";

          $$('[data-crew-region-card]', list).forEach(otherCard => {
            const otherToggle = otherCard.querySelector("[data-crew-region-toggle]");
            const otherStores = otherCard.querySelector("[data-crew-region-stores]");
            otherToggle?.setAttribute("aria-expanded", "false");
            otherStores?.classList.add("hidden");
          });

          toggle.setAttribute("aria-expanded", opening ? "true" : "false");
          stores.classList.toggle("hidden", !opening);
        });
      });

      renderPagination(nav, territoryPage, groups.length, REGION_PAGE_SIZE, nextPage => {
        territoryPage = nextPage;
        renderTerritoryPage();
        $('[data-crew-detail-panel="territory"]', body)?.scrollIntoView({block:"nearest"});
      });
    };

    const renderMemberPage = () => {
      const list = $('[data-crew-member-list]', body);
      const nav = $('[data-crew-member-pagination]', body);
      if(!list || !nav) return;
      const slice = pageSlice(members, memberPage, CREW_PAGE_SIZE);
      memberPage = slice.page;
      list.innerHTML = slice.rows.map(memberRowMarkup).join("") || `<p class="who-empty">멤버 없음</p>`;
      renderPagination(nav, memberPage, members.length, CREW_PAGE_SIZE, nextPage => {
        memberPage = nextPage;
        renderMemberPage();
        $('[data-crew-detail-panel="members"]', body)?.scrollIntoView({block:"nearest"});
      });
    };

    renderTerritoryPage();
    renderMemberPage();

    $$('[data-crew-detail-tab]', body).forEach(tab => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.crewDetailTab;
        $$('[data-crew-detail-tab]', body).forEach(item => {
          const active = item === tab;
          item.classList.toggle("active", active);
          item.setAttribute("aria-selected", active ? "true" : "false");
        });
        $$('[data-crew-detail-panel]', body).forEach(panel => {
          panel.classList.toggle("hidden", panel.dataset.crewDetailPanel !== target);
        });
      });
    });
  }


  function openIndependentOrganizationCreate(){
    if(!playerSession?.authenticated){
      toast("회원 로그인이 필요합니다.");
      return;
    }

    if(!organization?.id || organization?.is_leader){
      toast("현재 크루의 일반 멤버만 독립할 수 있습니다.");
      return;
    }

    const bossCount = Number(summary?.active_boss_count || 0);
    if(bossCount < 1){
      toast("한 매장의 보스가 된 뒤 독립할 수 있습니다.");
      return;
    }

    openModal("독립 크루 만들기", `
      <div class="form-grid organization-create-form independence-create-form">
        <div class="independence-summary">
          <strong>내 크루를 새로 만듭니다</strong>
          <p>지금 보스인 매장 ${bossCount}곳이 새 크루의 점령지가 됩니다.</p>
        </div>
        <label>
          크루 이름
          <input id="independentOrganizationNameInput" class="input" maxlength="30" autocomplete="off" placeholder="2~30자" />
        </label>
        <div class="independence-rules">
          <p>경험치 <strong>그대로</strong></p>
          <p>보스 매장 <strong>그대로</strong></p>
          <p>다시 독립하기 <strong>14일 뒤</strong></p>
        </div>
                <button id="independentOrganizationCreateSubmit" class="primary-btn" type="button">크루 만들기</button>
      </div>
    `);

    $("#independentOrganizationCreateSubmit")?.addEventListener("click", foundIndependentOrganization);
  }

  async function foundIndependentOrganization(){
    const name = String($("#independentOrganizationNameInput")?.value || "").trim().replace(/\s+/g," ");
    if(name.length < 2 || name.length > 30){
      toast("크루 이름은 2~30자로 입력하세요.");
      return;
    }

    const button = $("#independentOrganizationCreateSubmit");
    if(button) button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_found_independent_organization_v62", {
        p_name:name
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          INVALID_NAME:"크루 이름은 2~30자로 입력하세요.",
          CREW_MEMBERSHIP_REQUIRED:"현재 소속 크루가 없습니다.",
          ALREADY_CREW_LEADER:"이미 자기 크루의 개설자입니다.",
          CREW_NOT_FOUND:"현재 크루 정보를 찾지 못했습니다.",
          BOSS_REQUIRED:"현재 보스인 매장이 1곳 이상 있어야 독립할 수 있습니다.",
          INDEPENDENCE_COOLDOWN:data?.cooldown_until ? `다시 독립하려면 ${formatRemaining(data.cooldown_until)} 남았습니다.` : "독립 창설 대기 시간이 남았습니다.",
          NAME_TAKEN:"이미 사용 중인 크루 이름입니다.",
          NAME_RESERVED:"대소문자·공백만 다른 동일 크루 이름이 이미 사용 중입니다."
        })[data?.error] || "독립 크루를 만들지 못했습니다.";

        toast(message);
        return;
      }

      organization = data.new_organization || null;
      organizationCooldown = null;
      organizationInvites = [];

      closeModal();

      await Promise.all([
        loadHome(),
        loadMyOrganization(),
        loadRank()
      ]);

      toast(`${organization?.name || name} 창설 · 점령 매장 ${Number(data.boss_count || 0)}곳이 새 점령지가 되었습니다.`);
    }catch(error){
      console.warn("BiteBoss independent organization:", error);
      toast("독립 크루를 만들지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }


  async function openOrganizationInvite(){
    if(!organization?.id || !organization?.is_leader){
      toast("크루 개설자만 초대 QR을 만들 수 있습니다.");
      return;
    }

    openModal(escapeHtml(organization?.name || "크루"), `
      <div class="crew-invite-shell">
        <div class="crew-invite-loading">QR을 준비하는 중…</div>
      </div>
    `, { type:"detail-sheet" });

    await loadCrewInviteQr();
  }

  async function loadCrewInviteQr(forceNew = false){
    const shell = $(".crew-invite-shell");
    if(!shell) return;

    try{
      let data = null;

      if(!forceNew){
        const current = await sb.rpc("biteboss_crew_qr_invite_status_v624");
        if(current.error) throw current.error;
        if(current.data?.ok && current.data?.active){
          data = current.data;
        }
      }

      if(!data){
        const created = await sb.rpc("biteboss_create_crew_qr_invite_v624");
        if(created.error) throw created.error;
        data = created.data;
      }

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          LEADER_REQUIRED:"크루 개설자만 초대 QR을 만들 수 있습니다.",
          CREW_NOT_FOUND:"크루 정보를 찾지 못했습니다."
        })[data?.error] || "크루 초대 QR을 만들지 못했습니다.";
        shell.innerHTML = `<p class="crew-join-state">${escapeHtml(message)}</p>`;
        return;
      }

      const token = String(data.token || "").trim();
      const shareUrl = crewInviteShareUrl(token);
      const expires = formatRemaining(data.expires_at);
      const uses = Number(data.use_count || 0);
      const maxUses = Number(data.max_uses || config.crew_qr_max_uses || 30);

      shell.innerHTML = `
        <div class="crew-invite-head">
          <p>QR을 공유하면 상대방이 크루 정보를 확인한 뒤 가입할 수 있습니다.</p>
        </div>

        <div class="crew-invite-qr-wrap">
          <div id="crewInviteQr" class="crew-invite-qr" aria-label="크루 초대 QR"></div>
        </div>

        <div class="crew-invite-facts">
          <span>만료까지 ${escapeHtml(expires)}</span>
          <span>${uses}/${maxUses}명 참여</span>
        </div>

        <div class="crew-invite-actions">
          <button id="crewInviteShareBtn" class="primary-btn crew-invite-share" type="button">QR 공유</button>
          <button id="crewInviteNewBtn" class="secondary-btn" type="button">새 QR 만들기</button>
          <button id="crewInviteRevokeBtn" class="secondary-btn danger-text" type="button">QR 폐기</button>
        </div>

        <details class="crew-id-invite">
          <summary>ID로 직접 초대</summary>
          <div class="organization-invite-form">
            <label>
              사용자 ID
              <input id="organizationInviteUsername" class="input" maxlength="32" autocapitalize="none" autocomplete="off" placeholder="사용자 ID" />
            </label>
            <p>ID 초대는 보조 수단입니다. 상대방이 초대를 수락해야 가입됩니다.</p>
            <button id="organizationInviteSubmit" class="secondary-btn wide" type="button">초대 보내기</button>
          </div>
        </details>
      `;

      await renderCrewInviteQr(shareUrl);

      $("#crewInviteShareBtn")?.addEventListener("click", () => shareCrewInvite(shareUrl));
      $("#crewInviteNewBtn")?.addEventListener("click", rotateCrewInviteQr);
      $("#crewInviteRevokeBtn")?.addEventListener("click", revokeCrewInviteQr);
      $("#organizationInviteSubmit")?.addEventListener("click", sendOrganizationInvite);
    }catch(error){
      console.warn("BiteBoss crew invite QR:", error);
      shell.innerHTML = `<p class="crew-join-state">크루 초대 QR을 불러오지 못했습니다.</p>`;
    }
  }

  async function renderCrewInviteQr(value){
    const target = $("#crewInviteQr");
    if(!target) return;

    target.innerHTML = "";

    if(!window.QRCode && !await ensureRuntimeDependency("qrcode")){
      target.innerHTML = `<div class="crew-qr-fallback">QR을 사용할 수 없습니다.</div>`;
      return;
    }
    if(!document.body.contains(target)) return;

    new QRCode(target, {
      text:value,
      width:220,
      height:220,
      correctLevel:QRCode.CorrectLevel.M
    });
  }

  async function shareCrewInvite(url){
    const shareValue = String(url || "");
    const isPublicUrl = /^https?:\/\//i.test(shareValue);

    if(!isPublicUrl){
      toast("앱 출시 전 app-config.js의 publicAppUrl에 공개 HTTPS 주소를 설정하세요.");
      return;
    }

    const payload = {
      title:`${organization?.name || "크루"} · Bite Boss`,
      text:`Bite Boss에서 ${organization?.name || "우리"} 크루에 초대합니다.`,
      url:shareValue
    };

    try{
      if(navigator.share){
        await navigator.share(payload);
        return;
      }

      if(navigator.clipboard?.writeText){
        await navigator.clipboard.writeText(shareValue);
        toast("크루 초대 링크를 복사했습니다.");
        return;
      }

      toast("이 기기에서는 공유 기능을 사용할 수 없습니다.");
    }catch(error){
      if(error?.name !== "AbortError") console.warn("BiteBoss crew share:", error);
    }
  }

  async function rotateCrewInviteQr(){
    const button = $("#crewInviteNewBtn");
    if(button) button.disabled = true;

    try{
      const revoked = await sb.rpc("biteboss_revoke_crew_qr_invite_v624");
      if(revoked.error) throw revoked.error;
      await loadCrewInviteQr(true);
    }catch(error){
      console.warn("BiteBoss rotate crew QR:", error);
      toast("새 크루 QR을 만들지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }

  async function revokeCrewInviteQr(){
    const button = $("#crewInviteRevokeBtn");
    if(button) button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_revoke_crew_qr_invite_v624");
      if(error) throw error;
      if(!data?.ok) throw new Error(data?.error || "REVOKE_FAILED");

      const shell = $(".crew-invite-shell");
      if(shell){
        shell.innerHTML = `
          <div class="crew-invite-revoked">
            <strong>QR이 폐기되었습니다</strong>
            <p>기존 QR은 더 이상 사용할 수 없습니다.</p>
            <button id="crewInviteCreateAgainBtn" class="primary-btn" type="button">새 QR 만들기</button>
          </div>
        `;
        $("#crewInviteCreateAgainBtn")?.addEventListener("click", () => loadCrewInviteQr(true));
      }
    }catch(error){
      console.warn("BiteBoss revoke crew QR:", error);
      toast("크루 QR을 취소하지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }

  async function sendOrganizationInvite(){
    const username = String($("#organizationInviteUsername")?.value || "").trim().toLowerCase();
    if(!username){
      toast("초대할 회원 ID를 입력하세요.");
      return;
    }

    const button = $("#organizationInviteSubmit");
    if(button) button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_organization_invite_member_v62", {
        p_username:username
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          USERNAME_REQUIRED:"회원 ID를 입력하세요.",
          LEADER_REQUIRED:"Founder만 초대할 수 있습니다.",
          MEMBER_NOT_FOUND:"해당 회원 ID를 찾지 못했습니다.",
          CANNOT_INVITE_SELF:"자기 자신은 초대할 수 없습니다.",
          ALREADY_IN_CREW:"이미 크루에 소속된 회원입니다.",
          INVITE_ALREADY_PENDING:"이미 초대를 보낸 회원입니다.",
          INVITE_RATE_LIMIT_TARGET:data?.retry_at ? `같은 회원은 ${formatRemaining(data.retry_at)} 뒤 다시 초대할 수 있습니다.` : "같은 회원에게 너무 자주 초대했습니다.",
          INVITE_RATE_LIMIT_DAILY:"오늘 보낼 수 있는 크루 초대 한도에 도달했습니다.",
          CREW_COOLDOWN:data?.cooldown_until
            ? `상대방의 크루 대기 시간이 ${formatRemaining(data.cooldown_until)} 남았습니다.`
            : "상대방의 크루 가입 대기 시간이 남았습니다."
        })[data?.error] || "초대를 보내지 못했습니다.";

        toast(message);
        return;
      }

      toast(`${data.invitee_username || username}에게 크루 초대를 보냈습니다.`);
    }catch(error){
      console.warn("BiteBoss crew ID invite:", error);
      toast("크루 초대를 보내지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }


  async function handleOrganizationInviteAction(event){
    const button = event.target.closest("[data-org-invite]");
    if(!button) return;

    const inviteId = button.dataset.orgInvite;
    const accept = button.dataset.accept === "true";
    if(!inviteId) return;

    button.disabled = true;

    try{
      const { data, error } = await sb.rpc("biteboss_respond_organization_invite", {
        p_invite_id:inviteId,
        p_accept:accept
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          INVITE_NOT_FOUND:"초대를 찾지 못했습니다.",
          INVITE_NOT_PENDING:"이미 만료되거나 처리된 초대입니다.",
          ALREADY_IN_CREW:"이미 크루에 소속되어 있습니다.",
          CREW_NOT_FOUND:"크루가 존재하지 않습니다.",
          CREW_COOLDOWN:data?.cooldown_until
            ? `크루 가입 대기 시간이 ${formatRemaining(data.cooldown_until)} 남았습니다.`
            : "크루 가입 대기 시간이 남았습니다."
        })[data?.error] || "초대를 처리하지 못했습니다.";

        toast(message);
        await loadMyOrganization();
        return;
      }

      if(data.accepted){
        organization = data.organization || null;
        organizationInvites = [];
        toast(`${organization?.name || "크루"}에 가입했습니다.`);
      }else{
        toast("크루 초대를 거절했습니다.");
      }

      await loadMyOrganization();
    }catch(error){
      console.warn("BiteBoss organization invitation response:", error);
      toast("초대를 처리하지 못했습니다.");
    }finally{
      button.disabled = false;
    }
  }

  function openOrganizationLeave(){
    if(!organization?.id){
      toast("소속된 크루가 없습니다.");
      return;
    }

    const isLeader = Boolean(organization.is_leader);
    const memberCount = Number(organization.member_count || 0);

    if(isLeader && memberCount > 1){
      toast("멤버가 남아 있습니다. 개설자를 먼저 이전해야 합니다.");
      return;
    }

    const penaltyPercent = isLeader ? 15 : 10;
    const cooldownDays = isLeader ? 14 : 7;
    const title = isLeader ? "크루 해산" : "크루 탈퇴";
    const orgName = String(organization.name || "크루").trim();

    openModal(title, `
      <div class="organization-leave-confirm">
        <section class="organization-leave-summary">
          <strong class="organization-leave-name">${escapeHtml(orgName)}</strong>
          <div class="organization-leave-copy">
            <p>현재 보스 매장은 유지되지만 이 크루의 점령지에서는 제외됩니다.</p>
            <p>탈퇴 후 XP는 최대 ${penaltyPercent}% 차감되고 ${cooldownDays}일 동안 크루 가입과 창설이 제한됩니다.</p>
          </div>
        </section>
        ${isLeader ? `
          <section class="organization-disband-confirm">
            <label for="organizationDisbandNameConfirm">해산 확인</label>
            <input id="organizationDisbandNameConfirm" class="input" autocomplete="off" placeholder="${escapeAttr(orgName)}" />
            <p class="organization-disband-note">실수 방지를 위해 크루명을 정확히 입력해야 해산할 수 있습니다.</p>
          </section>
        ` : ""}
        <button id="organizationLeaveConfirm" class="danger-btn organization-leave-submit" type="button">${isLeader ? "크루 해산" : "크루 탈퇴"}</button>
      </div>
    `);

    $("#organizationLeaveConfirm")?.addEventListener("click", leaveOrganization);
  }

  async function leaveOrganization(){
    const button = $("#organizationLeaveConfirm");
    if(button) button.disabled = true;

    const isLeader = Boolean(organization?.is_leader);
    const confirmation = isLeader
      ? String($("#organizationDisbandNameConfirm")?.value || "").trim().replace(/\s+/g," ")
      : "";

    if(isLeader && confirmation !== String(organization?.name || "").trim().replace(/\s+/g," ")){
      toast("크루 이름을 정확히 입력하세요.");
      if(button) button.disabled = false;
      return;
    }

    try{
      const { data, error } = await sb.rpc("biteboss_leave_organization_v62", {
        p_confirm_name:confirmation || null
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          NOT_IN_CREW:"소속된 크루가 없습니다.",
          CREW_NOT_FOUND:"크루 정보를 찾지 못했습니다.",
          LEADER_TRANSFER_REQUIRED:"멤버가 남아 있습니다. 개설자를 먼저 이전해야 합니다.",
          DISBAND_CONFIRMATION_REQUIRED:"해산하려면 크루 이름을 정확히 입력해야 합니다."
        })[data?.error] || "크루를 탈퇴하지 못했습니다.";

        toast(message);
        return;
      }

      organization = null;
      organizationCooldown = {
        active:true,
        cooldown_until:data.cooldown_until,
        seconds_remaining:0,
        reason:"leave"
      };

      closeModal();

      await Promise.all([
        loadHome(),
        loadMyOrganization()
      ]);

      const penalty = Number(data.xp_penalty || 0);
      const days = Number(data.cooldown_days || 0);
      toast(`크루 탈퇴 완료 · XP -${penalty.toLocaleString("ko-KR")} · ${days}일 제한`);
    }catch(error){
      console.warn("BiteBoss leave organization:", error);
      toast("크루를 탈퇴하지 못했습니다.");
    }finally{
      if(button) button.disabled = false;
    }
  }


  function updateProfileUi(){
    const loggedIn = Boolean(playerSession?.authenticated);
    const profilePage = $("#page-profile");
    profilePage?.classList.toggle("is-guest", !loggedIn);
    profilePage?.classList.toggle("is-member", loggedIn);
    $("#profileGuestInfo")?.classList.toggle("hidden", loggedIn);
    $("#page-profile .profile-actions")?.classList.toggle("hidden", loggedIn);

    const nickname = loggedIn ? (profile?.nickname || "보스") : "게스트";
    const avatar = loggedIn ? (profile?.avatar_url || "") : "";
    const organizationName = loggedIn ? String(organization?.name || "").trim() : "";
    const homeDisplayName = organizationName ? `${nickname} · ${organizationName}` : nickname;

    setText("#profileName", nickname);
    setText("#homeProfileName", homeDisplayName);
    const profileMeta = $("#profileMeta");
    if(profileMeta){
      const metaText = loggedIn
        ? ""
        : "로그인하면 점령 기록과 크루를 관리할 수 있습니다.";
      profileMeta.textContent = metaText;
      profileMeta.classList.toggle("hidden", !metaText);
    }
    setText("#homeProfileMeta", loggedIn
      ? (organizationName ? `${organizationName} · 점령지 ${Number(organization.territory_count || 0)}개` : "매장 가까이 머물거나 QR을 스캔해 보스를 차지하세요.")
      : "로그인하면 보스 기록을 쌓을 수 있습니다.");

    renderProfilePhoto("#homeProfilePhoto", "#homeProfileFallback", avatar);
    renderProfilePhoto("#profilePhoto", "#profileFallback", avatar);

    const addStore = $("#addStoreBtn");
    const deleteAccount = $("#deleteAccountBtn");
    const logout = $("#logoutBtn");
    // 매장 등록 요청은 PC/모바일 모두 항상 접근 가능하게 둔다.
    // 비로그인 사용자가 누르면 openMemberStoreForm()이 로그인 창으로 연결한다.
    addStore?.classList.remove("hidden");
    addStore?.removeAttribute("disabled");
    addStore?.setAttribute("aria-disabled", "false");
    deleteAccount?.classList.toggle("hidden", !loggedIn);
    logout?.classList.toggle("hidden", !loggedIn);
    ["#changePinBtn", "#blockedUsersBtn"].forEach(id => $(id)?.classList.toggle("hidden", !loggedIn || playerSession?.role !== "member"));
    setText("#memberSessionLabel", "");
    renderOrganizationUi();
  }

  function resetMemberSummaryUi(){
    summary = null;
    setText("#homeBossCount", 0);
    setText("#myBossCount", 0);
    setText("#myCrewCount", 0);
    setText("#myLevel", 1);
    paintLevelProgress(levelProgressFromXp(0));
    setText("#homeCheckinCount", 0);
    setText("#myCheckinCount", 0);
    setText("#homeStreakCount", 0);
    setText("#homeXp", "Lv 1 · 0 XP");
    updateHomeProtectionMeter(null);
    updateProfileMeter(0);
    updateRankMeter(0);
    const history = $("#myHistory");
    if(history) history.innerHTML = `<div class="activity-empty">로그인 후 전투 기록을 확인할 수 있습니다.</div>`;
    const activity = $("#profileActivity");
    if(activity) activity.innerHTML = `<div class="activity-empty">로그인 후 전투 기록을 확인할 수 있습니다.</div>`;
    const commentSection = $("#profileCommentSection");
    commentSection?.classList.add("hidden");
    const commentList = $("#profileCommentList");
    if(commentList) commentList.innerHTML = "";
    setText("#profileCommentCount", "0건");
    $("#profileCommentPagination")?.classList.add("hidden");
  }

  const stableProfileImageRequests = new Map();
  const stableProfileImageTokens = new WeakMap();

  function preloadStableProfileImage(url){
    const src=String(url || "").trim();
    if(!src) return Promise.resolve(false);
    if(stableProfileImageRequests.has(src)) return stableProfileImageRequests.get(src);
    const request=new Promise(resolve=>{
      const probe=new Image();
      probe.decoding="async";
      probe.onload=()=>resolve(true);
      probe.onerror=()=>resolve(false);
      probe.src=src;
      if(probe.complete && probe.naturalWidth>0) resolve(true);
    });
    stableProfileImageRequests.set(src,request);
    return request;
  }

  function renderProfilePhoto(imageSelector, fallbackSelector, url){
    const image = $(imageSelector);
    const fallback = $(fallbackSelector);
    const customUrl = String(url || "").trim();
    const resolvedUrl = customUrl || defaultProfileImageUrl();
    if(!image) return;
    if(fallback) fallback.textContent = Array.from(String(profile?.nickname || "").trim())[0] || "";

    if(!resolvedUrl){
      stableProfileImageTokens.delete(image);
      image.removeAttribute("src");
      image.classList.add("hidden");
      fallback?.classList.remove("hidden");
      return;
    }

    const current=String(image.getAttribute("src") || "").trim();
    if(current===resolvedUrl && image.complete && image.naturalWidth>0){
      image.classList.remove("hidden");
      fallback?.classList.add("hidden");
      return;
    }

    // Keep the already-rendered avatar visible until the replacement is decoded.
    // This prevents the image/fallback from alternating during async profile refreshes.
    const token=Symbol("profile-image");
    stableProfileImageTokens.set(image,token);
    if(!current){
      image.classList.add("hidden");
      fallback?.classList.remove("hidden");
    }
    void preloadStableProfileImage(resolvedUrl).then(ok=>{
      if(stableProfileImageTokens.get(image)!==token) return;
      if(!ok){
        if(!current){
          image.classList.add("hidden");
          fallback?.classList.remove("hidden");
        }
        return;
      }
      if(image.getAttribute("src")!==resolvedUrl) image.src=resolvedUrl;
      image.decoding="async";
      image.fetchPriority=customUrl ? "auto" : "high";
      image.classList.remove("hidden");
      fallback?.classList.add("hidden");
    });
  }


  function isNativeApp(){
    try{
      return Boolean(window.Capacitor?.isNativePlatform?.()) ||
        (typeof window.Capacitor?.getPlatform === "function" && window.Capacitor.getPlatform() !== "web");
    }catch{
      return false;
    }
  }

  function pushPlugin(){
    return window.Capacitor?.Plugins?.PushNotifications || null;
  }

  async function setupPushListeners(){
    if(pushListenersBound || !isNativeApp()) return;
    const push = pushPlugin();
    if(!push?.addListener) return;
    pushListenersBound = true;

    await push.addListener("registration", async token => {
      pushDeviceToken = String(token?.value || "").trim();
      if(!pushDeviceToken || !playerSession?.authenticated) return;
      try{
        const { data, error } = await sb.rpc("biteboss_register_push_device_v627", {
          p_token:pushDeviceToken,
          p_platform:"ios",
          p_environment:String(cfg.pushEnvironment || "production")
        });
        if(error) throw error;
        if(!data?.ok) throw new Error(data?.error || "PUSH_REGISTER_FAILED");
        try{ localStorage.setItem("biteboss-push-token", pushDeviceToken); }catch{}
          }catch(error){
        console.warn("BiteBoss push token register:", error);
      }
    });

    await push.addListener("registrationError", error => {
      console.warn("BiteBoss push registration:", error);
      pushPermissionState = "error";
      });

    await push.addListener("pushNotificationReceived", async notification => {
      const data = notification?.data || {};
      const title = String(notification?.title || notificationKindLabel(data.kind));
      if(title) toast(title);
      await refreshPushInboxSummary();
    });

    await push.addListener("pushNotificationActionPerformed", async action => {
      const data = action?.notification?.data || {};
      await handlePushAction(data);
      await refreshPushInboxSummary();
    });
  }

  async function handlePushAction(data = {}){
    const kind = String(data.kind || "");
    const storeId = String(data.store_id || "").trim();

    if(storeId){
      openTab("stores");
      await loadStores();
      await openStoreDetail(storeId);
      return;
    }

    if(kind.startsWith("crew_")){
      openTab("profile");
      await loadMyOrganization();
      await loadGameActivity();
      return;
    }

    openTab("profile");
  }

  async function readPushPermission(){
    if(!isNativeApp()){
      pushPermissionState = "web";
      return pushPermissionState;
    }
    const push = pushPlugin();
    if(!push?.checkPermissions){
      pushPermissionState = "unavailable";
      return pushPermissionState;
    }
    try{
      const result = await push.checkPermissions();
      pushPermissionState = String(result?.receive || "prompt");
    }catch(error){
      console.warn("BiteBoss push permission:", error);
      pushPermissionState = "error";
    }
    return pushPermissionState;
  }

  async function registerPushIfGranted(){
    if(!isNativeApp() || !playerSession?.authenticated) return false;
    const push = pushPlugin();
    if(!push?.register) return false;
    const permission = await readPushPermission();
    if(permission !== "granted") return false;
    try{
      await setupPushListeners();
      await push.register();
      return true;
    }catch(error){
      console.warn("BiteBoss push register:", error);
      return false;
    }
  }

  async function enablePushNotifications(){
    if(!playerSession?.authenticated){
      openMemberLogin();
      return;
    }
    if(!isNativeApp()){
      toast("푸시 알림은 iOS 앱에서 사용할 수 있습니다.");
      return;
    }
    const push = pushPlugin();
    if(!push?.requestPermissions || !push?.register){
      toast("이 빌드에서는 푸시 알림을 사용할 수 없습니다.");
      return;
    }

    try{
      await setupPushListeners();
      let permission = await readPushPermission();
      if(permission !== "granted"){
        const result = await push.requestPermissions();
        permission = String(result?.receive || "denied");
        pushPermissionState = permission;
      }

      if(permission !== "granted"){
        toast("알림 권한이 허용되지 않았습니다. iPhone 설정에서 Bite Boss 알림을 허용해 주세요.");
            return;
      }

      await push.register();
      await sb.rpc("biteboss_update_notification_preferences_v627", {
        p_push_enabled:true,
        p_boss_events:pushPreferences?.boss_events ?? true,
        p_crew_events:pushPreferences?.crew_events ?? true,
        p_store_offers:pushPreferences?.store_offers ?? false,
        p_system_events:pushPreferences?.system_events ?? true
      });
      await refreshNotificationState();
      await loadNotificationInbox();
      renderNotificationSettingsModal();
      toast("Bite Boss 알림을 켰습니다.");
    }catch(error){
      console.warn("BiteBoss enable push:", error);
      toast("알림을 켜지 못했습니다.");
    }
  }

  async function disablePushNotifications(){
    if(!playerSession?.authenticated) return;
    try{
      await sb.rpc("biteboss_update_notification_preferences_v627", {
        p_push_enabled:false,
        p_boss_events:pushPreferences?.boss_events ?? true,
        p_crew_events:pushPreferences?.crew_events ?? true,
        p_store_offers:pushPreferences?.store_offers ?? false,
        p_system_events:pushPreferences?.system_events ?? true
      });
      if(pushDeviceToken){
        await sb.rpc("biteboss_unregister_push_device_v627", { p_token:pushDeviceToken });
      }
      await refreshNotificationState();
      await loadNotificationInbox();
      renderNotificationSettingsModal();
      toast("Bite Boss 푸시 알림을 껐습니다.");
    }catch(error){
      console.warn("BiteBoss disable push:", error);
      toast("알림 설정을 변경하지 못했습니다.");
    }
  }

  async function refreshNotificationState({ registerIfGranted = false } = {}){
    if(!playerSession?.authenticated){
      pushPreferences = null;
      pushUnreadCount = 0;
      pushPermissionState = isNativeApp() ? "unknown" : "web";
        return;
    }

    await Promise.all([
      loadNotificationPreferences(),
      refreshPushInboxSummary(),
      readPushPermission()
    ]);

    if(registerIfGranted && pushPermissionState === "granted" && pushPreferences?.push_enabled !== false){
      await registerPushIfGranted();
    }
  }

  async function loadNotificationPreferences(){
    try{
      const { data, error } = await sb.rpc("biteboss_my_notification_preferences_v627");
      if(error) throw error;
      pushPreferences = data || null;
    }catch(error){
      console.warn("BiteBoss notification preferences:", error);
      pushPreferences = null;
    }
  }

  async function refreshPushInboxSummary(){
    if(!playerSession?.authenticated){
      pushUnreadCount = 0;
        return;
    }
    try{
      const { data, error } = await sb.rpc("biteboss_notification_summary_v627");
      if(error) throw error;
      pushUnreadCount = Math.max(0, Number(data?.unread_count || 0));
      }catch(error){
      console.warn("BiteBoss notification summary:", error);
    }
  }

  async function markNotificationsRead(){
    try{
      const { error } = await sb.rpc("biteboss_mark_notifications_read_v627");
      if(error) throw error;
      pushUnreadCount = 0;
      }catch(error){
      console.warn("BiteBoss mark notifications read:", error);
    }
  }

  async function loadNotificationInbox(){
    try{
      const { data, error } = await sb.rpc("biteboss_my_notifications_v627", { p_limit:50 });
      if(error) throw error;
      window.__BITEBOSS_NOTIFICATION_INBOX__ = (Array.isArray(data) ? data : []).map(item => ({
        ...item,
        __was_unread:notificationIsUnread(item)
      }));
    }catch(error){
      console.warn("BiteBoss notification inbox:", error);
      window.__BITEBOSS_NOTIFICATION_INBOX__ = [];
    }
  }

  function notificationToggleRow(key, label, description){
    const value = pushPreferences?.[key] === true;
    return `
      <button class="notification-pref-row ${value ? "is-on" : ""}" type="button" role="switch" aria-checked="${value}" data-notification-pref="${escapeAttr(key)}">
        <span>
          <strong>${escapeHtml(label)}</strong>
          <small>${escapeHtml(description)}</small>
        </span>
        <b class="notification-switch" aria-hidden="true"></b>
      </button>
    `;
  }

  function renderNotificationSettingsModal(){
    const inbox = Array.isArray(window.__BITEBOSS_NOTIFICATION_INBOX__) ? window.__BITEBOSS_NOTIFICATION_INBOX__ : [];
    const native = isNativeApp();
    const pushEnabled = pushPreferences?.push_enabled === true && pushPermissionState === "granted";
    const totalPages = Math.max(1, Math.ceil(inbox.length / NOTIFICATION_PAGE_SIZE));
    notificationPage = Math.min(Math.max(1, notificationPage), totalPages);
    const pageStart = (notificationPage - 1) * NOTIFICATION_PAGE_SIZE;
    const pageItems = inbox.slice(pageStart, pageStart + NOTIFICATION_PAGE_SIZE);

    openModal("알림", `
      <div class="notification-settings">
        ${native ? `<section class="notification-master">
          <div class="notification-master-copy">
            <span>푸시 알림</span>
            <strong>${pushEnabled ? "알림 켜짐" : "알림 꺼짐"}</strong>
            <p>점령, 방어, 크루 변화를 중요한 순간에 알려줍니다.</p>
          </div>
          <button id="notificationMasterBtn" class="notification-master-action ${pushEnabled ? "is-on" : ""}" type="button">${pushEnabled ? "끄기" : "알림 켜기"}</button>
        </section>

        <section class="notification-preferences" aria-label="알림 종류 설정">
          <div class="notification-section-head"><span>알림 종류</span><small>${pushEnabled ? "필요한 알림만 선택하세요." : "푸시를 켜면 설정할 수 있습니다."}</small></div>
          <div class="notification-pref-list ${pushEnabled ? "" : "is-disabled"}">
            ${notificationToggleRow("boss_events", "점령 · 방어", "점령 성공, 빼앗김, 보호시간 변화")}
            ${notificationToggleRow("crew_events", "크루", "초대, 가입, 멤버 및 리더 변화")}
            ${notificationToggleRow("store_offers", "매장 혜택", "제휴 매장의 혜택과 이벤트")}
            ${notificationToggleRow("system_events", "시스템", "계정과 서비스에 필요한 중요 안내")}
          </div>
        </section>` : ""}

        <section class="notification-inbox">
          <div class="notification-inbox-head">
            <div><span>최근 알림</span>${inbox.length ? `<small>${inbox.length}개</small>` : ""}</div>
          </div>
          <div class="notification-inbox-list">
            ${pageItems.map(item => {
              const unread = item.__was_unread === true;
              return `
                <button class="notification-inbox-row ${unread ? "is-unread" : ""}" type="button"
                  data-notification-kind="${escapeAttr(item.kind || "")}"
                  data-notification-store="${escapeAttr(item.data?.store_id || "")}">
                  ${notificationIconMarkup(item.kind)}
                  <span class="notification-inbox-copy">
                    <span class="notification-inbox-meta"><b>${escapeHtml(notificationKindLabel(item.kind))}</b>${unread ? '<i>새 알림</i>' : ""}</span>
                    <strong>${escapeHtml(item.title || notificationFallbackTitle(item))}</strong>
                    ${item.body ? `<p>${escapeHtml(item.body)}</p>` : ""}
                    <small>${escapeHtml(formatDate(item.created_at))}</small>
                  </span>
                  <span class="notification-row-arrow" aria-hidden="true">›</span>
                </button>
              `;
            }).join("") || `
              <div class="notification-empty-state">
                <strong>알림 없음</strong>
                <p>점령, 방어, 크루 변화가 생기면 이곳에 표시됩니다.</p>
              </div>`}
          </div>
          <nav id="notificationPagination" class="list-pagination ${inbox.length > NOTIFICATION_PAGE_SIZE ? "" : "hidden"}" aria-label="알림 페이지"></nav>
        </section>
      </div>
    `);

    if(inbox.length > NOTIFICATION_PAGE_SIZE){
      renderPagination("#notificationPagination", notificationPage, inbox.length, NOTIFICATION_PAGE_SIZE, nextPage => {
        notificationPage = nextPage;
        renderNotificationSettingsModal();
        $("#modalBody")?.scrollTo({top:0,behavior:"smooth"});
      });
    }

    $("#notificationMasterBtn")?.addEventListener("click", () => pushEnabled ? disablePushNotifications() : enablePushNotifications());

    $$('[data-notification-pref]').forEach(button => {
      button.addEventListener("click", async () => {
        if(!pushEnabled){
          toast("먼저 푸시 알림을 켜주세요.");
          return;
        }
        const key = button.dataset.notificationPref;
        if(!key || !pushPreferences) return;

        const next = {
          push_enabled:true,
          boss_events:pushPreferences.boss_events === true,
          crew_events:pushPreferences.crew_events === true,
          store_offers:pushPreferences.store_offers === true,
          system_events:pushPreferences.system_events === true
        };
        next[key] = !next[key];

        try{
          button.disabled = true;
          const { data, error } = await sb.rpc("biteboss_update_notification_preferences_v627", {
            p_push_enabled:next.push_enabled,
            p_boss_events:next.boss_events,
            p_crew_events:next.crew_events,
            p_store_offers:next.store_offers,
            p_system_events:next.system_events
          });
          if(error) throw error;
          pushPreferences = data || next;
          renderNotificationSettingsModal();
              }catch(error){
          console.warn("BiteBoss notification pref update:", error);
          toast("알림 설정을 변경하지 못했습니다.");
          button.disabled = false;
        }
      });
    });

    $$(".notification-inbox-row").forEach(button => {
      button.addEventListener("click", async () => {
        const data = {
          kind:button.dataset.notificationKind || "",
          store_id:button.dataset.notificationStore || ""
        };
        closeModal();
        await handlePushAction(data);
      });
    });
  }


  async function unregisterCurrentPushDevice(){
    const token = pushDeviceToken || (() => {
      try{ return localStorage.getItem("biteboss-push-token") || ""; }catch{ return ""; }
    })();
    if(!token || !playerSession?.authenticated) return;

    try{
      await sb.rpc("biteboss_unregister_push_device_v627", { p_token:token });
    }catch(error){
      console.warn("BiteBoss push unregister:", error);
    }

    try{ localStorage.removeItem("biteboss-push-token"); }catch{}
    pushDeviceToken = "";
  }

  // 숫자 6자리 비밀번호: 같은 숫자 반복과 연속 숫자는 받지 않는다
  const isWeakPin = pin => /^(.)\1{5}$/.test(pin) || ["123456", "654321", "012345"].includes(pin);
  const pinField = (id, label, autocomplete) => `<label class="wide">${label}<input id="${id}" class="input" type="password" inputmode="numeric" maxlength="6" autocomplete="${autocomplete}" placeholder="000000" /></label>`;

  function openChangePin(temporary = false){
    if(playerSession?.role !== "member") return openMemberLogin();
    openModal(temporary === true ? "새 비밀번호 만들기" : "비밀번호 변경", `
      <form id="changePinForm" class="form-grid member-auth-form" novalidate>
        ${temporary === true ? `<p class="member-nickname-hint wide">임시 비밀번호로 로그인했습니다. 앞으로 쓸 비밀번호를 정해 주세요.</p>` : ""}
        ${pinField("changePinCurrent", temporary === true ? "임시 비밀번호" : "현재 비밀번호", "current-password")}
        ${pinField("changePinNew", "새 비밀번호 (숫자 6자리)", "new-password")}
        ${pinField("changePinAgain", "새 비밀번호 확인", "new-password")}
        <button id="changePinSubmit" class="primary-btn wide" type="submit">변경</button>
        <p id="changePinStatus" class="inline-status wide" aria-live="polite">변경하면 다른 기기에서는 로그아웃됩니다.</p>
      </form>
    `);
    $("#changePinForm")?.addEventListener("submit", event => { event.preventDefault(); void changePin(); });
  }

  async function changePin(){
    const value = id => String($(id)?.value || "").trim();
    const current = value("#changePinCurrent"), next = value("#changePinNew");
    const status = $("#changePinStatus"), button = $("#changePinSubmit");
    if(!/^\d{6}$/.test(current)) return setStatus(status, "현재 비밀번호를 입력해 주세요.");
    if(!/^\d{6}$/.test(next)) return setStatus(status, "새 비밀번호는 숫자 6자리입니다.");
    if(isWeakPin(next)) return setStatus(status, "너무 쉬운 번호입니다. 다른 번호를 입력해 주세요.");
    if(next !== value("#changePinAgain")) return setStatus(status, "새 비밀번호가 서로 다릅니다.");
    if(button) button.disabled = true;
    setStatus(status, "변경하는 중…");
    let result;
    try{ result = await sb.rpc("biteboss_member_change_pin_v110", { p_current_pin:current, p_new_pin:next }); }catch(error){ result = { error }; }
    if(button) button.disabled = false;
    if(result.error || !result.data?.ok){
      if(result.error) console.warn("BiteBoss change PIN:", result.error);
      return setStatus(status, ({
        INVALID_PIN:"현재 비밀번호가 올바르지 않습니다.",
        LOCKED:"여러 번 틀렸습니다. 15분 후 다시 시도하세요.",
        WEAK_PIN:"너무 쉬운 번호입니다. 다른 번호를 입력해 주세요.",
        SAME_PIN:"지금 쓰는 비밀번호와 다른 번호를 입력해 주세요.",
        MEMBER_LOGIN_REQUIRED:"다시 로그인해 주세요."
      })[result.data?.error] || "변경하지 못했습니다. 잠시 후 다시 시도하세요.");
    }
    closeModal();
    toast("비밀번호를 변경했습니다.");
  }

  async function setUserBlocked(userId, blocked){
    let result;
    try{ result = await sb.rpc("biteboss_user_block_v110", { p_user_id:userId, p_blocked:blocked }); }catch(error){ result = { error }; }
    if(!result.error && result.data?.ok) return true;
    if(result.error) console.warn("BiteBoss user block:", result.error);
    toast(blocked ? "차단하지 못했습니다." : "차단을 해제하지 못했습니다.");
    return false;
  }

  async function openBlockedUsers(){
    if(playerSession?.role !== "member") return openMemberLogin();
    openModal("차단한 사용자", `<div id="blockedUserList" class="blocked-user-list"><div class="app-state">불러오는 중…</div></div>`);
    const list = $("#blockedUserList");
    let result;
    try{ result = await sb.rpc("biteboss_user_blocks_v110"); }catch(error){ result = { error }; }
    if(!list?.isConnected) return;
    if(result.error || !result.data?.ok) return setRetryState(list, "차단 목록을 불러오지 못했습니다.", openBlockedUsers);
    const items = Array.isArray(result.data.items) ? result.data.items : [];
    list.innerHTML = items.map(item => `
      <div class="blocked-user-row">
        ${bossAvatarMarkup(item.avatar_url || "", item.nickname || "사용자", "store-comment-avatar")}
        <strong>${escapeHtml(item.nickname || "사용자")}</strong>
        <button type="button" data-unblock-user="${escapeAttr(item.user_id)}">차단 해제</button>
      </div>`).join("") || `<div class="app-state">차단한 사용자가 없습니다.</div>`;
    $$("#blockedUserList [data-unblock-user]").forEach(button => button.addEventListener("click", async () => {
      button.disabled = true;
      if(await setUserBlocked(button.dataset.unblockUser, false)) await openBlockedUsers();
      else button.disabled = false;
    }));
  }

  function openDeleteAccount(){
    if(!playerSession?.authenticated){
      toast("회원 로그인이 필요합니다.");
      return;
    }

    openModal("계정 삭제", `
      <form id="deleteAccountForm" class="account-delete-form" novalidate>
        <strong>삭제하면 되돌릴 수 없습니다.</strong>
        <p>프로필, 점령·방문 기록과 크루 소속이 모두 삭제됩니다.</p>
        <label>
          비밀번호
          <input id="deleteAccountPin" class="input" type="password" inputmode="numeric" maxlength="6" autocomplete="current-password" placeholder="000000" />
        </label>
        <button id="deleteAccountConfirmBtn" class="primary-btn danger-action" type="submit">계정 삭제</button>
        <p id="deleteAccountStatus" class="inline-status" aria-live="polite"></p>
      </form>
    `);

    $("#deleteAccountForm")?.addEventListener("submit", event => { event.preventDefault(); void deleteMyAccount(); });
  }

  async function removeAvatarBeforeAccountDelete(){
    const avatarUrl = String(profile?.avatar_url || "").trim();
    if(!avatarUrl || !window.sb) return;

    try{
      const marker = "/object/public/biteboss-avatars/";
      const index = avatarUrl.indexOf(marker);
      if(index < 0) return;

      const rawPath = avatarUrl.slice(index + marker.length).split("?")[0];
      const path = decodeURIComponent(rawPath);
      if(!path) return;

      await sb.storage.from("biteboss-avatars").remove([path]);
    }catch(error){
      console.warn("BiteBoss avatar cleanup:", error);
    }
  }

  async function deleteMyAccount(){
    const pin = String($("#deleteAccountPin")?.value || "").trim();
    const status = $("#deleteAccountStatus");
    const button = $("#deleteAccountConfirmBtn");

    if(!/^\d{6}$/.test(pin)){
      setStatus(status, "비밀번호는 숫자 6자리입니다.");
      return;
    }
    if(!await confirm("정말 삭제할까요?\n기록은 다시 되살릴 수 없습니다.")) return;

    if(button) button.disabled = true;
    setStatus(status, "계정을 삭제하는 중…");

    try{
      // The photo can only be removed while signed in, so check the PIN before touching it.
      const check = await sb.rpc("biteboss_player_login", { p_username:playerSession.username, p_pin:pin });
      if(check.error) throw check.error;
      if(!check.data?.ok){
        setStatus(status, String(check.data?.error || "") === "LOCKED" ? "여러 번 틀렸습니다. 15분 후 다시 시도하세요." : "비밀번호가 올바르지 않습니다.");
        return;
      }
      await removeAvatarBeforeAccountDelete();

      const { data, error } = await sb.rpc("biteboss_delete_my_account_v625", {
        p_pin:pin
      });
      if(error) throw error;

      if(!data?.ok){
        const message = ({
          MEMBER_LOGIN_REQUIRED:"회원 로그인이 필요합니다.",
          INVALID_PIN:"비밀번호가 올바르지 않습니다.",
          MEMBER_NOT_FOUND:"회원 계정을 찾지 못했습니다."
        })[data?.error] || "계정을 삭제하지 못했습니다.";
        setStatus(status, message);
        return;
      }

      try{ localStorage.removeItem("biteboss-push-token"); }catch{}
      pushDeviceToken = "";
      pushPreferences = null;
      pushUnreadCount = 0;
      try{ await sb.auth.signOut({ scope:"local" }); }catch{}

      closeModal();
      playerSession = null;
      authUser = null;
      profile = null;
      summary = null;
      organization = null;
      organizationCooldown = null;
      organizationInvites = [];
      organizationMembers = [];
      storeRoleMap.clear();
      locallyOwnedStoreIds.clear();
      presenceBlockedReason = "MEMBER_LOGIN_REQUIRED";
      presenceState.clear();
      stopPresenceTracking();
      resetMemberSummaryUi();
      updateProfileUi();
      renderOrganizationUi();

      toast("Bite Boss 계정이 삭제되었습니다.");
      openTab("home");
    }catch(error){
      console.warn("BiteBoss account deletion:", error);
      setStatus(status, "계정을 삭제하지 못했습니다. 네트워크 연결 후 다시 시도하세요.");
    }finally{
      if(button) button.disabled = false;
    }
  }


  async function logout(){
    await unregisterCurrentPushDevice();
    try{ await sb.rpc("biteboss_player_logout"); }catch(error){ console.warn(error); }
    playerSession = null;
    profile = null;
    summary = null;
    organization = null;
    organizationCooldown = null;
    organizationInvites = [];
    organizationMembers = [];
    storeRoleMap.clear();
    locallyOwnedStoreIds.clear();
    presenceBlockedReason = "MEMBER_LOGIN_REQUIRED";
    presenceState.clear();
    stopPresenceTracking();
    resetMemberSummaryUi();
    updateProfileUi();
    renderOrganizationUi();
    await loadStores();
    void pingAccessTelemetry();
  }




  function updateRankMeter(xp = 0){
    const progress = levelProgressFromXp(xp);
    const valueEl = $("#rankMeterValue");
    const barEl = $("#rankMeterBar");
    const percent = Math.max(0, Math.min(100, (progress.current / progress.target) * 100));

    if(valueEl) valueEl.textContent = `${progress.current} / ${progress.target} XP`;
    if(barEl) barEl.style.width = `${percent}%`;
  }

  function updateProfileMeter(count = 0){
    const active = Math.max(0, Number(count) || 0);
    setPageMeter(
      "profile",
      active ? "활동 중" : "활동 없음",
      `${active}곳`,
      active ? 100 : 0,
      active === 0
    );
  }

  function updateAlertMeter(count = 0){
    const unread = Math.max(0, Number(count) || 0);
    setPageMeter("alerts", unread ? "새 알림" : "새 알림 없음", `${unread}`, unread ? 100 : 0, unread === 0);
  }

  function setPageMeter(prefix, title, value, percent, muted = false){
    const titleEl = $(`#${prefix}MeterTitle`);
    const valueEl = $(`#${prefix}MeterValue`);
    const barEl = $(`#${prefix}MeterBar`);
    const safePercent = Math.max(0, Math.min(100, Number(percent) || 0));
    if(titleEl) titleEl.textContent = title;
    if(valueEl) valueEl.textContent = value;
    if(barEl){
      barEl.style.width = `${safePercent}%`;
      barEl.classList.toggle("muted", muted);
    }
  }


  function updateOwnerReclaimCountdown(){
    const target = $("#ownerReclaimCountdown");
    if(!target) return false;
    // The player-wide capture cooldown blocks every claim (including a reclaim
    // revisit), so a reclaim countdown must not be shown while it is active.
    if(captureCooldownActive()){
      const card = target.closest(".owner-store-reclaim");
      card?.classList.add("hidden");
      storeReclaimTimer = clearIntervalRef(storeReclaimTimer);
      return false;
    }
    const availableAt = String(target.dataset.reclaimAt || "").trim();
    if(!availableAt) return false;

    const remainingSeconds = getOwnStoreReclaimRemainingSeconds(availableAt);
    target.textContent = formatOwnStoreReclaim(availableAt);

    if(remainingSeconds === null) return false;
    if(remainingSeconds <= 0){
      const card = target.closest(".owner-store-reclaim");
      const label = card?.querySelector("span");
      const note = card?.querySelector("small");
      if(label) label.textContent = "점령 연장";
      if(note) note.textContent = "방문 시 연장";
      storeReclaimTimer = clearIntervalRef(storeReclaimTimer);
      return false;
    }
    return true;
  }

  function startOwnerReclaimCountdown(){
    storeReclaimTimer = clearIntervalRef(storeReclaimTimer);
    const target = $("#ownerReclaimCountdown");
    if(!target) return;
    if(updateOwnerReclaimCountdown()){
      storeReclaimTimer = setInterval(updateOwnerReclaimCountdown, 1000);
    }
  }


  function updateNetworkState(){
    $("#offlineBanner")?.classList.toggle("hidden", navigator.onLine !== false);
  }

  function lockModalScroll(){
    if(document.body.classList.contains("modal-open")) return;
    modalScrollY = window.scrollY || window.pageYOffset || 0;
    document.body.style.top = `-${modalScrollY}px`;
    document.body.classList.add("modal-open");
    document.documentElement.classList.add("modal-open");
  }

  function unlockModalScroll(){
    if(!document.body.classList.contains("modal-open")) return;
    document.body.classList.remove("modal-open");
    document.documentElement.classList.remove("modal-open");
    document.body.style.top = "";
    window.scrollTo(0, modalScrollY);
  }

  function openModal(title, body, options = {}){
    stopScanner();

    const modal = $("#modal");
    const modalType = String(options?.type || "").trim();
    if(!modal) return;

    modalReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const detailTypes = new Set(["detail-sheet", "store-detail", "player-profile", "partner-request"]);
    const isDetailSheet = detailTypes.has(modalType);
    modal.classList.remove("modal-detail-sheet", "modal-compact", "store-detail-modal", "player-profile-modal", "partner-request-modal", "notice-modal", "victory-modal", "scanner-modal");
    modal.classList.toggle("modal-detail-sheet", isDetailSheet);
    modal.classList.toggle("modal-compact", !isDetailSheet);
    modal.classList.toggle("store-detail-modal", modalType === "store-detail");
    modal.classList.toggle("player-profile-modal", modalType === "player-profile");
    modal.classList.toggle("partner-request-modal", modalType === "partner-request");
    modal.classList.toggle("notice-modal", modalType === "notice");
    modal.classList.toggle("victory-modal", modalType === "victory");
    modal.classList.toggle("scanner-modal", modalType === "scanner");

    setText("#modalTitle", title);

    const bodyEl = $("#modalBody");
    if(bodyEl){
      bodyEl.innerHTML = body;
      bodyEl.scrollTop = 0;
    }

    lockModalScroll();
    modal.classList.remove("hidden");
    const modalCard = modal.querySelector(".modal-card");
    if(modalCard) modalCard.scrollTop = 0;
    // Do not force focus onto the close button. Touch browsers can retain a
    // focused/active visual state on the top-right X after the modal transition.
  }

  function closeModal(options = {}){
    // Closing the nearby-store chooser is an explicit dismissal. Keep every
    // currently offered store suppressed until the user leaves the area so the
    // chooser cannot reopen on the next GPS tick. Programmatic selection uses
    // closeTakeoverChoice(), which clears takeoverChoiceOpen first.
    if(takeoverChoiceOpen) dismissVisibleTakeoverChoices();
    stopScanner();
    destroyStoreDetailMap();
    storeReclaimTimer = clearIntervalRef(storeReclaimTimer);
    activeStoreDetailId = "";

    if(options.restoreUrl !== false && storeRouteFromPath(location.pathname)){
      history.pushState({...(history.state || {}),bitebossTab:"stores"}, "", "/stores");
      resetPublicSeoMeta();
    }

    const modal = $("#modal");
    takeoverChoiceOpen=false;
    modal?.classList.add("hidden");
    modal?.classList.remove("modal-detail-sheet", "modal-compact", "store-detail-modal", "player-profile-modal", "partner-request-modal", "notice-modal", "victory-modal", "scanner-modal");
    unlockModalScroll();
    const returnFocus = modalReturnFocus;
    modalReturnFocus = null;
    window.requestAnimationFrame(() => returnFocus?.focus?.({preventScroll:true}));
  }

  function showTakeoverCancelledNotice(){
    openModal("점령 취소", `
      <div class="notice-copy">점령을 취소했습니다.</div>
      <button class="primary-btn notice-confirm" id="takeoverCancelOk" type="button">확인</button>
    `, {type:"notice"});
    $("#takeoverCancelOk").onclick = closeModal;
  }

  let appNoteTimer = 0;
  function toast(message){
    const text = String(message || "").trim();
    if(!text) return;
    const modal = $("#modal");
    if(modal && !modal.classList.contains("hidden")){
      // A finished form or scanner closes behind the note. Store and player
      // sheets stay open, and so does a form when the note reports a problem.
      const sheet = modal.matches(".modal-detail-sheet,.victory-modal");
      const problem = /못|없|실패|세요|이미|필요|않/.test(text);
      if(modal.matches(".scanner-modal") || (!sheet && !problem)) closeModal();
    }
    let note = $("#appNote");
    if(!note){
      note = document.createElement("div");
      note.id = "appNote";
      note.className = "app-note";
      note.setAttribute("role", "status");
      document.body.append(note);
    }
    note.textContent = text;
    note.classList.remove("is-on");
    void note.offsetWidth;
    note.classList.add("is-on");
    clearTimeout(appNoteTimer);
    appNoteTimer = setTimeout(() => note.classList.remove("is-on"), Math.min(6000, 2200 + text.length * 60));
  }

  function fatalError(error){
    console.error(error);
    openModal("Bite Boss", `
      <div class="app-state is-error">
        <strong>앱을 시작하지 못했습니다.</strong>
        <span>네트워크 연결을 확인한 뒤 다시 실행해 주세요.</span>
      </div>
    `);
  }

  function setText(selector, value){
    const el = $(selector);
    if(el) el.textContent = String(value ?? "");
  }


  function imageFileToJpegBlob(file, maxWidth, maxHeight, quality){
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => {
        const image = new Image();
        image.onerror = reject;
        image.onload = () => {
          const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
          const width = Math.max(1, Math.round(image.width * scale));
          const height = Math.max(1, Math.round(image.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d");
          context.drawImage(image, 0, 0, width, height);
          canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Image conversion failed")), "image/jpeg", quality);
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function registerServiceWorker(){
    let native = false;
    try{
      native = Boolean(window.Capacitor?.isNativePlatform?.()) ||
        (typeof window.Capacitor?.getPlatform === "function" && window.Capacitor.getPlatform() !== "web");
    }catch{}

    // Capacitor/WKWebView uses packaged files. A service worker adds no value
    // there and can create stale-web-asset behavior during app updates.
    if(native) return;
    if(!("serviceWorker" in navigator)) return;
    if(location.protocol !== "https:" && location.hostname !== "localhost") return;

    // When a new build's worker takes control of a page that was already
    // controlled by an older one, reload once at a safe moment (page hidden)
    // so HTML and JS/CSS never run from two different builds.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadScheduled = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if(!hadController || reloadScheduled) return;
      reloadScheduled = true;
      if(document.visibilityState === "hidden"){
        location.reload();
        return;
      }
      document.addEventListener("visibilitychange", () => {
        if(document.visibilityState === "hidden") location.reload();
      });
    });

    navigator.serviceWorker.register("/service-worker.js")
      .catch(error => console.warn("SW:", error));
  }

  init().catch(fatalError);

})();
