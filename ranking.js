(() => {
  "use strict";

  // Domain module. Shared dependencies are injected by app.js through
  // live accessors; private state belongs to this module.
  function createRanking(bridge){
    const RANK_PERIODS = new Set(["week","month","all"]);

    function normalizeRankPeriod(value){
      const period = String(value || "").trim();
      return RANK_PERIODS.has(period) ? period : "week";
    }

    let rankLoadSeq = 0;

    let rankPage = 1;

    const RANK_PAGE_SIZE = 10;

    let rankViewItems = [];

    function rankingPlayerName(row = {}){
      const nickname = String(row?.nickname || "").trim();
      if(nickname && nickname !== "사용자") return nickname;

      const seed = String(row?.user_id || row?.username || "").trim();
      return (0, bridge.generateDefaultNickname)(seed || "biteboss-player");
    }

    function renderRankPage(){
      const box = (0, bridge.$)("#rankList");
      if(!box) return;
      const view = (0, bridge.pageSlice)(rankViewItems, rankPage, RANK_PAGE_SIZE);
      rankPage = view.page;
      box.innerHTML = view.rows.join("") || `<div class="app-state">표시할 순위가 없습니다.</div>`;
      (0, bridge.renderPagination)("#rankPagination", rankPage, rankViewItems.length, RANK_PAGE_SIZE, nextPage => {
        rankPage = nextPage;
        renderRankPage();
        window.scrollTo({ top:0, behavior:"smooth" });
      });
    }

    function setRankItems(items, emptyText){
      rankViewItems = Array.isArray(items) ? items : [];
      rankPage = 1;
      if(!rankViewItems.length){
        const box = (0, bridge.$)("#rankList");
        if(box) box.innerHTML = `<div class="app-state">${(0, bridge.escapeHtml)(emptyText || "표시할 순위가 없습니다.")}</div>`;
        const nav = (0, bridge.$)("#rankPagination");
        nav?.classList.add("hidden");
        if(nav) nav.innerHTML = "";
        return;
      }
      renderRankPage();
    }

    async function filterActivePlayerRankRows(rows){
      const source = Array.isArray(rows) ? rows : [];
      const ids = [...new Set(source.map(row => String(row?.user_id || "").trim()).filter(Boolean))];
      if(!ids.length) return [];

      try{
        const { data, error } = await sb.rpc("biteboss_active_player_ids_v7520", { p_user_ids:ids });
        if(error){
          const message = String(error.message || "");
          if(!message.includes("biteboss_active_player_ids_v7520")) console.warn("BiteBoss active ranking players:", error);
          return source;
        }
        const activeIds = new Set((Array.isArray(data) ? data : []).map(value => String(value || "")));
        return source.filter(row => activeIds.has(String(row?.user_id || "")));
      }catch(error){
        console.warn("BiteBoss active ranking players:", error);
        return source;
      }
    }

    function crewLeaderName(row = {}, members = []){
      const direct = [row.leader_name, row.founder_name, row.founder_nickname]
        .map(value => String(value || "").trim())
        .find(Boolean);
      if(direct) return direct;

      const leader = (Array.isArray(members) ? members : []).find(member =>
        String(member?.role || "").toLowerCase() === "leader"
      );
      return String(leader?.nickname || leader?.username || "").trim();
    }

    async function hydrateCrewLeaderNames(rows = [], idKeys = ["id"]){
      const source = Array.isArray(rows) ? rows : [];
      const missingIds = [...new Set(source
        .filter(row => !crewLeaderName(row))
        .map(row => idKeys.map(key => String(row?.[key] || "").trim()).find(Boolean) || "")
        .filter(Boolean))];
      if(!missingIds.length) return source;

      try{
        const { data, error } = await sb.rpc("biteboss_crew_leader_names_v8167", {
          p_organization_ids:missingIds
        });
        if(error) throw error;
        const names = new Map((Array.isArray(data) ? data : []).map(row => [
          String(row.organization_id || ""),
          String(row.leader_name || "").trim()
        ]));
        return source.map(row => {
          if(crewLeaderName(row)) return row;
          const id = idKeys.map(key => String(row?.[key] || "").trim()).find(Boolean) || "";
          const leaderName = names.get(id) || "";
          return leaderName ? {...row, leader_name:leaderName, founder_name:leaderName} : row;
        });
      }catch(error){
        console.warn("BiteBoss crew leader names:", error);
        return source;
      }
    }

    function crewMetaMarkup(row = {}, members = []){
      const leaderName = crewLeaderName(row, members);
      const memberCount = Number(row.member_count || 0);
      return (0, bridge.escapeHtml)([leaderName ? `개설자 ${leaderName}` : "", `멤버 ${memberCount}명`].filter(Boolean).join(" · "));
    }

    function syncRankPeriodVisibility(){
      const periods = (0, bridge.$)("#rankPeriodTabs");
      if(!periods) return;
      const supported = bridge.currentRank === "players" || bridge.currentRank === "organizations";
      periods.classList.toggle("hidden", !supported);
      const activePeriod = normalizeRankPeriod(bridge.currentRankPeriod);
      (0, bridge.$$)('[data-rank-period]').forEach(button => {
        button.classList.toggle("active", button.dataset.rankPeriod === activePeriod);
        button.setAttribute("aria-pressed", button.dataset.rankPeriod === activePeriod ? "true" : "false");
      });
    }

    async function loadRank(){
      const box = (0, bridge.$)("#rankList");
      const myBox = (0, bridge.$)("#myRankSummary");
      if(!box) return;

      (0, bridge.syncTerritoryMapVisibility)();
      const requestedRank = bridge.currentRank;
      const requestSeq = ++rankLoadSeq;
      const isCurrentRequest = () => requestSeq === rankLoadSeq && requestedRank === bridge.currentRank;
      const commitRankView = ({ hideMyRank = true } = {}) => {
        if(!isCurrentRequest()) return false;
        if(hideMyRank) myBox?.classList.add("hidden");
        return true;
      };

      if(bridge.config.feature_ranking === false){
        if(commitRankView()) box.innerHTML = `<div class="app-state">순위 기능이 현재 비활성화되어 있습니다.</div>`;
        return;
      }

      // Keep the previous tab visible while the next ranking is fetched.
      // Replacing it with a temporary loading row caused a visible one-frame flash.

      if(requestedRank === "local_crew"){
        const position = bridge.lastPosition || await (0, bridge.getPositionSafe)(false, { timeout:2500, maximumAge:60000 });
        if(!isCurrentRequest()) return;
        if(!position){
          commitRankView();
          box.innerHTML = `<div class="app-state"><strong>위치 권한이 필요합니다.</strong><span>현재 위치를 허용하면 주변 크루 순위를 볼 수 있습니다.</span></div>`;
          return;
        }

        const { data, error } = await sb.rpc("biteboss_local_crew_rank_v660", {
          p_lat:Number(position.coords.latitude),
          p_lng:Number(position.coords.longitude),
          p_radius_km:5,
          p_limit:30
        });
        if(!isCurrentRequest()) return;

        if(error){
          commitRankView();
          console.warn("BiteBoss local crew ranking:", error);
          box.innerHTML = `<div class="app-state is-error">주변 크루 순위를 불러오지 못했습니다.</div>`;
          return;
        }

        let rows = Array.isArray(data) ? data : [];
        rows = await hydrateCrewLeaderNames(rows, ["crew_id", "id"]);
        if(!isCurrentRequest()) return;
        if(!commitRankView()) return;
        setRankItems(rows.map((row,index)=>`
            <article class="rank-card local-crew-rank-card">
              <span class="rank-number">${index+1}</span>
              <span
                class="rank-avatar-slot crew-rank-profile-trigger"
                data-organization-profile="${(0, bridge.escapeAttr)(row.crew_id || "")}"
                role="button"
                tabindex="0"
                aria-label="${(0, bridge.escapeAttr)(row.crew_name || "크루")} 크루 프로필 열기">
                ${(0, bridge.bossAvatarMarkup)(row.avatar_url || "", row.crew_name || "크루", "crew-rank-avatar")}
              </span>
              <div class="rank-copy crew-rank-copy">
                <strong
                  class="rank-title crew-rank-name-link crew-rank-profile-trigger"
                  data-organization-profile="${(0, bridge.escapeAttr)(row.crew_id || "")}"
                  role="button"
                  tabindex="0">${(0, bridge.escapeHtml)(row.crew_name || "크루")}</strong>
                <div class="rank-meta meta">${crewMetaMarkup(row)}</div>
              </div>
              <div class="rank-result">
                <b>${Number(row.territory_count || 0)}</b>
                <span>점령지</span>
              </div>
            </article>
          `), "주변에 점령지를 가진 크루가 아직 없습니다.");
        return;
      }

      const period = normalizeRankPeriod(bridge.currentRankPeriod);
      const usePeriodRanking = requestedRank === "players" || requestedRank === "organizations";
      const rankingRequest = usePeriodRanking
        ? sb.rpc("biteboss_period_rank_v8160", { p_scope:requestedRank, p_period:period, p_limit:50 })
        : sb.rpc("biteboss_game_rankings_v656", { p_scope:requestedRank, p_limit:50 });
      const { data, error } = await rankingRequest;
      if(!isCurrentRequest()) return;

      if(error){
        commitRankView();
        console.warn("BiteBoss ranking:", error);
        box.innerHTML = `<div class="app-state is-error">순위를 불러오지 못했습니다.</div>`;
        return;
      }

      let rows = Array.isArray(data) ? data : [];
      // Someone without activity in the period has no rank in it.
      if(usePeriodRanking) rows = rows.filter(row => row?.score == null || Number(row.score) > 0);
      if(requestedRank === "organizations"){
        rows = await hydrateCrewLeaderNames(rows, ["id"]);
        if(!isCurrentRequest()) return;
      }

      if(requestedRank === "organizations"){
        if(!commitRankView()) return;
        const myOrganizationId = String(bridge.organization?.id || "").trim();
        const myOrganizationIndex = myOrganizationId
          ? rows.findIndex(row => String(row.id || "").trim() === myOrganizationId)
          : -1;

        if(myBox && myOrganizationId){
          const me = myOrganizationIndex >= 0 ? rows[myOrganizationIndex] : bridge.organization;
          const myCrewName = String(me?.name || bridge.organization?.name || "내 크루").trim();
          const myCrewAvatar = String(me?.avatar_url || bridge.organization?.avatar_url || "").trim();
          const myCrewLeader = crewLeaderName(me, bridge.organizationMembers)
            || crewLeaderName(bridge.organization, bridge.organizationMembers)
            || (bridge.organization?.is_leader ? String(bridge.profile?.nickname || "").trim() : "");
          const myCrewMembers = Number(me?.member_count ?? bridge.organization?.member_count ?? 0);
          const myCrewTerritories = Number(me?.territory_count ?? bridge.organization?.territory_count ?? 0);

          myBox.innerHTML=`
            <strong class="my-rank-position ${myOrganizationIndex < 0 ? "is-out" : ""}">${myOrganizationIndex >= 0 ? myOrganizationIndex + 1 : "–"}</strong>
            <span
              class="crew-rank-profile-trigger"
              data-organization-profile="${(0, bridge.escapeAttr)(myOrganizationId)}"
              role="button"
              tabindex="0"
              aria-label="${(0, bridge.escapeAttr)(myCrewName)} 크루 프로필 열기">
              ${(0, bridge.bossAvatarMarkup)(myCrewAvatar, myCrewName, "my-rank-avatar")}
            </span>
            <div class="my-rank-copy">
              <b
                class="crew-rank-profile-trigger"
                data-organization-profile="${(0, bridge.escapeAttr)(myOrganizationId)}"
                role="button"
                tabindex="0">${(0, bridge.escapeHtml)(myCrewName)}</b>
              <small>${(0, bridge.escapeHtml)([myCrewLeader ? `개설자 ${myCrewLeader}` : "", `멤버 ${myCrewMembers}명`, usePeriodRanking ? `활동 ${Number(me?.score || 0)}` : `점령지 ${myCrewTerritories}`].filter(Boolean).join(" · "))}</small>
            </div>
            <span class="my-rank-label">${myOrganizationIndex >= 0 ? "내 크루" : "순위 없음"}</span>`;
          myBox.classList.remove("hidden");
        }

        setRankItems(rows.map((row,index)=>`
          <article class="rank-card organization-rank-card">
            <span class="rank-number">${index+1}</span>
            <span
              class="rank-avatar-slot crew-rank-profile-trigger"
              data-organization-profile="${(0, bridge.escapeAttr)(row.id || "")}"
              role="button"
              tabindex="0"
              aria-label="${(0, bridge.escapeAttr)(row.name || "크루")} 크루 프로필 열기">
              ${(0, bridge.bossAvatarMarkup)(row.avatar_url || "", row.name || "크루", "crew-rank-avatar")}
            </span>
            <div class="rank-copy crew-rank-copy">
              <strong
                class="rank-title crew-rank-name-link crew-rank-profile-trigger"
                data-organization-profile="${(0, bridge.escapeAttr)(row.id || "")}"
                role="button"
                tabindex="0">${(0, bridge.escapeHtml)(row.name || "크루")}</strong>
              <div class="rank-meta meta">${crewMetaMarkup(row)}</div>
            </div>
            <div class="rank-result">
              <b>${Number(usePeriodRanking ? row.score : (row.territory_count || 0)).toLocaleString("ko-KR")}</b>
              <span>${usePeriodRanking ? "활동" : "점령지"}</span>
            </div>
          </article>
        `), "아직 크루 순위가 없습니다.");
        return;
      }

      if(requestedRank === "territory"){
        if(!commitRankView()) return;
        (0, bridge.syncTerritoryMapVisibility)();
        (0, bridge.loadTerritoryMap)();
        setRankItems(rows.map((row,index)=>{
          const area=[row.city,row.district].filter(Boolean).join(" ");
          return `
            <article
              class="rank-card territory-rank-card"
              data-territory-rank
              data-territory-city="${(0, bridge.escapeAttr)(row.city || "")}"
              data-territory-district="${(0, bridge.escapeAttr)(row.district || "")}"
              data-territory-organization-id="${(0, bridge.escapeAttr)(row.organization_id || row.crew_id || "")}"
              data-territory-organization-name="${(0, bridge.escapeAttr)(row.organization_name || "")}"
              role="button"
              tabindex="0"
              aria-label="${(0, bridge.escapeAttr)(`${area || "지역 정보 없음"} ${row.organization_name || "크루"} 현재 점령 매장 보기`)}">
              <span class="rank-number">${index+1}</span>
              <div>
                <strong>${(0, bridge.escapeHtml)(area || "지역 정보 없음")}</strong>
                <div class="meta">${(0, bridge.escapeHtml)(row.organization_name || "크루")}</div>
              </div>
              <div class="rank-result territory-rank-result">
                <b>${Number(row.store_count || 0)}</b>
                <span>매장</span>
              </div>
            </article>`;
        }), "아직 현재 점령 순위가 없습니다.");
        return;
      }

      // Ranking rows use BiteBoss's stable logical player ID.
      // A member login can run on top of a different anonymous Supabase auth ID,
      // so authUser.id must not be used as the primary identity here.
      rows = await filterActivePlayerRankRows(rows);
      if(!commitRankView()) return;

      const myId=String(
        bridge.playerSession?.player_user_id ||
        bridge.profile?.user_id ||
        bridge.authUser?.id ||
        ""
      );
      const myIndex=rows.findIndex(row=>String(row.user_id || "")===myId);
      if(myBox && myIndex>=0){
        const me=rows[myIndex];
        const myAvatar=String(bridge.profile?.avatar_url || me.avatar_url || "").trim();
        const myCrewName=String(me.organization_name || bridge.organization?.name || "").trim();
        const myRankMeta=[myCrewName, `BOSS ${Number(me.boss_count || 0)}`].filter(Boolean).join(" · ");
        myBox.innerHTML=`
          <strong class="my-rank-position">${myIndex+1}</strong>
          ${(0, bridge.bossAvatarMarkup)(myAvatar, rankingPlayerName(me) || "나", "my-rank-avatar")}
          <div class="my-rank-copy">
            <b>${(0, bridge.escapeHtml)(rankingPlayerName(me) || bridge.profile?.nickname || bridge.playerSession?.nickname || "나")}</b>
            <small>${(0, bridge.escapeHtml)(myRankMeta)} · Lv ${Number(me.level || 1)}</small>
          </div>
          <span class="my-rank-label">내 순위</span>`;
        myBox.classList.remove("hidden");
      }else if(myBox && bridge.playerSession?.authenticated){
        const myAvatar=String(bridge.profile?.avatar_url || "").trim();
        myBox.innerHTML=`
          <strong class="my-rank-position is-out">–</strong>
          ${(0, bridge.bossAvatarMarkup)(myAvatar, bridge.profile?.nickname || bridge.playerSession?.nickname || "나", "my-rank-avatar")}
          <div class="my-rank-copy">
            <b>${(0, bridge.escapeHtml)(bridge.profile?.nickname || bridge.playerSession?.nickname || "나")}</b>
            <small>활동하면 순위에 표시됩니다.</small>
          </div>
          <span class="my-rank-label">순위 없음</span>`;
        myBox.classList.remove("hidden");
      }

      setRankItems(rows.map((row,index)=>{
        const rowIsMe = String(row.user_id || "") === myId;
        const playerName=rankingPlayerName(row);
        const crewName=String(row.organization_name || "").trim();
        const rankMeta=[crewName, `BOSS ${Number(row.boss_count || 0)}`].filter(Boolean).join(" · ");
        const personalAvatar = rowIsMe
          ? String(bridge.profile?.avatar_url || row.avatar_url || "").trim()
          : String(row.avatar_url || "").trim();
        return `
          <article
            class="rank-card player-rank-card ${rowIsMe ? "is-me" : ""}"
            data-player-profile="${(0, bridge.escapeAttr)(row.user_id || "")}"
            data-player-avatar="${(0, bridge.escapeAttr)(personalAvatar)}">
            <span class="rank-number">${index+1}</span>
            <span class="rank-avatar-slot">${(0, bridge.bossAvatarMarkup)(personalAvatar, playerName, "rank-player-avatar")}</span>
            <div class="rank-copy rank-player-copy">
              <strong class="rank-title">${(0, bridge.escapeHtml)(playerName)}</strong>
              <div class="rank-meta meta">${(0, bridge.escapeHtml)(rankMeta)}</div>
            </div>
            <div class="rank-result">
              <b>${Number(usePeriodRanking ? row.score : (row.xp || 0)).toLocaleString("ko-KR")}</b>
              <span>${usePeriodRanking ? "활동" : "XP"}</span>
            </div>
          </article>`;
      }), "아직 사용자 순위가 없습니다.");
    }

    function battleCount(value){
      const number=Math.floor(Number(value));
      return Number.isFinite(number) && number > 0 ? number : 0;
    }

    function normalizeBattleRecord(candidate){
      if(!candidate || typeof candidate !== "object") return null;
      const wins=battleCount(candidate.wins ?? candidate.win_count ?? candidate.victories);
      const rawLosses=candidate.losses ?? candidate.loss_count ?? candidate.defeats;
      const rawTotal=candidate.total ?? candidate.total_battles ?? candidate.matches;
      const hasTotal=rawTotal !== undefined && rawTotal !== null && rawTotal !== "" && Number.isFinite(Number(rawTotal));
      const total=hasTotal ? battleCount(rawTotal) : 0;
      // Battles have no draws: when only total and wins are known, the rest are losses.
      let losses=battleCount(rawLosses);
      if(hasTotal && total > wins + losses) losses = Math.max(losses, total - wins);
      return { total:Math.max(total,wins+losses), wins, losses };
    }

    function getPlayerBattleRecord(data){
      const candidates=[
        data?.canonical_battle_record,
        data?.battle_record,
        data?.record,
        data?.player?.battle_record,
        data?.player?.record
      ];
      for(const candidate of candidates){
        const record=normalizeBattleRecord(candidate);
        if(record) return record;
      }
      return { total:0,wins:0,losses:0 };
    }

    function xpRequiredForNextLevel(level = 1){
      const lv = Math.max(1, Math.floor(Number(level) || 1));
      if(lv <= 4) return [500,650,800,1000][lv - 1];
      if(lv <= 10) return Math.round((1200 + (lv - 5) * (800 / 5)) / 50) * 50;
      if(lv <= 30) return Math.round((2000 + (lv - 10) * 150) / 50) * 50;
      return Math.round((5000 + (lv - 30) * 150) / 50) * 50;
    }

    function levelProgressFromXp(xp = 0){
      const totalXp = Math.max(0, Math.floor(Number(xp) || 0));
      let level = 1;
      let floorXp = 0;
      let target = xpRequiredForNextLevel(level);

      // A hard guard protects rendering even if a malformed XP value reaches the client.
      while(level < 1000 && totalXp >= floorXp + target){
        floorXp += target;
        level += 1;
        target = xpRequiredForNextLevel(level);
      }

      return {
        level,
        current:Math.max(0, totalXp - floorXp),
        target,
        floorXp,
        totalXp
      };
    }

    return Object.freeze({ normalizeRankPeriod, rankingPlayerName, renderRankPage, setRankItems, filterActivePlayerRankRows, crewLeaderName, hydrateCrewLeaderNames, crewMetaMarkup, syncRankPeriodVisibility, loadRank, battleCount, normalizeBattleRecord, getPlayerBattleRecord, xpRequiredForNextLevel, levelProgressFromXp });
  }

  window.BiteBossRanking = Object.freeze({ createRanking });
})();
