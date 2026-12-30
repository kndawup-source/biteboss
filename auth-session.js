(() => {
  "use strict";
  const DEFAULT_NICKNAME_AREAS = Object.freeze(["명동","성수","홍대","연남","을지로","종로","강남","잠실","신촌","이태원","망원","합정","한남","청담","압구정","건대","문래","익선","서촌","해방촌","일산","가로수길","용산","마포","여의도","광화문","동대문","신사","혜화","상수"]);
  const DEFAULT_NICKNAME_TITLES = Object.freeze(["먹깨비","먹짱","맛대장","한입왕","밥도둑","맛도깨비","냠냠왕","먹보스","맛보스","쩝쩝박사","한그릇왕","두그릇왕","맛집사냥꾼","메뉴정복자","골목미식가","야식대장","간식대장","국밥대장","면치기왕","고기대장","디저트왕","커피대장","빵순례자","밥친구","맛탐험가","먹방대장","맛부장","냠냠대장","식도락왕","한입대장","배부른왕","맛고수","먹고수","맛수집가","끼니대장","메뉴헌터","맛집대장","먹대장","맛짱","푸드파이터"]);
  const DEFAULT_NICKNAME_CAPACITY = DEFAULT_NICKNAME_AREAS.length * DEFAULT_NICKNAME_TITLES.length;
  const NICKNAME_MAX_LENGTH = 40;
  const SESSION_RETRY_MS = 600;

  function createAuth(state, { stableHash, rpcRow }){
    function normalizeNickname(value = ""){
      return String(value || "").trim().replace(/\s+/g, " ").slice(0, NICKNAME_MAX_LENGTH);
    }

    function generateDefaultNickname(seed = "", attempt = 0){
      const source = String(seed || `${Date.now()}-${Math.random()}`);
      const offset = Math.max(0, Number(attempt) || 0) % DEFAULT_NICKNAME_CAPACITY;
      const index = (stableHash(source) + offset * 7919) % DEFAULT_NICKNAME_CAPACITY;
      const area = DEFAULT_NICKNAME_AREAS[index % DEFAULT_NICKNAME_AREAS.length];
      const title = DEFAULT_NICKNAME_TITLES[Math.floor(index / DEFAULT_NICKNAME_AREAS.length) % DEFAULT_NICKNAME_TITLES.length];
      return `${area}${title}`;
    }

    function isNicknameConflict(error){
      const code = String(error?.code || "");
      const message = String(error?.message || error || "").toLowerCase();
      return code === "23505" || message.includes("nickname_unique") || message.includes("duplicate key") && message.includes("nickname");
    }

    async function nicknameAvailable(value){
      const nickname = normalizeNickname(value);
      if(!nickname) return false;
      const {data,error} = await sb.rpc("biteboss_nickname_available_v7543", {p_nickname:nickname});
      if(error) throw error;
      return data === true;
    }

    async function findAvailableDefaultNickname(seed, maxAttempts = 120){
      const attempts = Math.min(DEFAULT_NICKNAME_CAPACITY, Math.max(1, Number(maxAttempts) || 1));
      for(let attempt=0; attempt<attempts; attempt+=1){
        const candidate = generateDefaultNickname(seed, attempt);
        if(await nicknameAvailable(candidate)) return candidate;
      }
      throw new Error("NICKNAME_POOL_EXHAUSTED");
    }

    async function syncAuthNickname(nickname){
      const normalized = normalizeNickname(nickname);
      if(!state.authUser || !normalized || normalizeNickname(state.authUser.user_metadata?.nickname) === normalized) return;
      const {data,error} = await sb.auth.updateUser({data:{nickname:normalized}});
      if(error){
        console.warn("BiteBoss nickname metadata sync:", error);
        return;
      }
      state.authUser = data?.user || state.authUser;
    }

    // Only these answers prove that the stored session can never work again.
    // Network failures, timeouts, 429 and 5xx say nothing about the account.
    function isInvalidSessionError(error){
      if(!error) return false;
      if(String(error.name || "") === "AuthSessionMissingError") return true;
      const status = Number(error.status || 0);
      if([401,403,404].includes(status)) return true;
      return ["user_not_found","session_not_found","session_expired","bad_jwt",
        "refresh_token_not_found","refresh_token_already_used"].includes(String(error.code || ""));
    }

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    async function ensureUserSession(){
      const { data, error } = await sb.auth.getSession();
      if(error && !isInvalidSessionError(error)) throw error;
      const session = data?.session || null;

      if(session?.user){
        // Local storage may contain an auth session whose anonymous user
        // was already deleted from auth.users. Verify it against Supabase
        // before using its UUID in biteboss_player_sessions.
        let { data:userData, error:userError } = await sb.auth.getUser();
        if(userError && !isInvalidSessionError(userError)){
          await wait(SESSION_RETRY_MS);
          ({ data:userData, error:userError } = await sb.auth.getUser());
        }

        if(!userError && userData?.user){
          state.authUser = userData.user;
          return session;
        }

        // The check itself failed. Keep the stored login; replacing it here
        // would sign members out and orphan guest records.
        if(!isInvalidSessionError(userError)){
          console.warn("BiteBoss session check unavailable; keeping stored session:", userError);
          state.authUser = session.user;
          return session;
        }

        console.warn("BiteBoss stale auth session detected. Recreating anonymous user.");

        try{
          await sb.auth.signOut({ scope:"local" });
        }catch(error){
          console.warn("BiteBoss stale auth cleanup:", error);
        }

        state.authUser = null;
      }

      const guestNickname = generateDefaultNickname(`${Date.now()}-${Math.random()}`, 0);
      const signed = await sb.auth.signInAnonymously({
        options:{
          data:{
            app:"biteboss",
            nickname:guestNickname
          }
        }
      });

      if(signed.error) throw signed.error;

      state.authUser = signed.data.user || signed.data.session?.user || null;

      if(!state.authUser){
        throw new Error("AUTH_SESSION_UNAVAILABLE");
      }

      return signed.data.session;
    }

    async function loadCanonicalMemberProfile(){
      if(!state.playerSession?.authenticated) return null;

      const { data, error } = await sb.rpc("biteboss_current_profile");
      if(error) throw error;
      if(!data?.ok || !data?.profile) throw new Error(data?.error || "PROFILE_LOAD_FAILED");

      state.profile = data.profile;
      await syncAuthNickname(state.profile?.nickname);
      return state.profile;
    }

    async function syncProfileForCurrentPlayer(){
      if(state.playerSession?.authenticated){
        return loadCanonicalMemberProfile();
      }
      return ensureProfile();
    }

    async function ensureProfile(){
      const metadataNickname = normalizeNickname(state.authUser?.user_metadata?.nickname);
      const seed = state.authUser?.id || `${Date.now()}-${Math.random()}`;
      const preferredNickname = metadataNickname || generateDefaultNickname(seed, 0);
      let resolvedProfile = null;

      for(let attempt=0; attempt<120; attempt+=1){
        const candidate = attempt === 0 ? preferredNickname : generateDefaultNickname(seed, attempt);
        const {data,error} = await sb.rpc("biteboss_ensure_profile", {p_nickname:candidate});
        if(!error){
          resolvedProfile = rpcRow(data);
          break;
        }
        if(!isNicknameConflict(error)) throw error;
      }

      if(!resolvedProfile) throw new Error("NICKNAME_POOL_EXHAUSTED");
      state.profile = resolvedProfile;

      await syncAuthNickname(state.profile?.nickname);
    }

    function isTransientResponse(response){
      if(!response?.error) return false;
      const status = Number(response.status || 0);
      return status === 0 || status === 429 || status >= 500;
    }

    async function restorePlayerSession(){
      try{
        let response = await sb.rpc("biteboss_player_session");
        for(let attempt = 1; attempt < 3 && isTransientResponse(response); attempt += 1){
          await wait(SESSION_RETRY_MS * attempt);
          response = await sb.rpc("biteboss_player_session");
        }
        const { data, error } = response;
        if(error) throw error;
        state.playerSession = data?.authenticated ? data : null;
        return state.playerSession;
      }catch(error){
        console.warn("BiteBoss player session:", error);
        state.playerSession = null;
        return null;
      }
    }
    return Object.freeze({ normalizeNickname, generateDefaultNickname, isNicknameConflict, nicknameAvailable, findAvailableDefaultNickname, syncAuthNickname, ensureUserSession, loadCanonicalMemberProfile, syncProfileForCurrentPlayer, ensureProfile, restorePlayerSession });
  }
  window.BiteBossAuth = Object.freeze({ createAuth });
})();
