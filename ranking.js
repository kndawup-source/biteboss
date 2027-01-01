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
    let rankHeading = null;
    let shownRank = "";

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
      // What the numbers count is said once, above the list.
      const heading = rankHeading ? `<p class="rank-list-head${rankPage === 1 ? " is-top" : ""}"><span>${(0, bridge.escapeHtml)(rankHeading[0])}</span><span>${(0, bridge.escapeHtml)(rankHeading[1])}</span></p>` : "";
      box.innerHTML = view.rows.length ? heading + view.rows.join("") : `<div class="app-state">순위 없음</div>`;
      (0, bridge.renderPagination)("#rankPagination", rankPage, rankViewItems.length, RANK_PAGE_SIZE, nextPage => {
        rankPage = nextPage;
        renderRankPage();
        window.scrollTo({ top:0, behavior:"smooth" });
      });
    }

    function setRankItems(items, emptyText, heading = null){
      rankHeading = heading;
      rankViewItems = Array.isArray(items) ? items : [];
      rankPage = 1;
      if(!rankViewItems.length){
        const box = (0, bridge.$)("#rankList");
        if(box) box.innerHTML = `<div class="app-state">${(0, bridge.escapeHtml)(emptyText || "순위 없음")}</div>`;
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
      // Players are ranked by period. Crews are seen by week, in total, near me or by area.
      const isPlayers = bridge.currentRank === "players", isCrew = ["organizations", "local_crew", "territory"].includes(bridge.currentRank);
      const period = normalizeRankPeriod(bridge.currentRankPeriod), crewView = bridge.currentRank === "organizations" ? period : bridge.currentRank;
      (0, bridge.$)("#rankPeriodTabs")?.classList.toggle("hidden", !isPlayers);
      (0, bridge.$)("#rankCrewTabs")?.classList.toggle("hidden", !isCrew);
      const mark = (selector, key, value) => (0, bridge.$$)(selector).forEach(button => {
        button.classList.toggle("active", button.dataset[key] === value);
        button.setAttribute("aria-pressed", String(button.dataset[key] === value));
      });
      if(isPlayers) mark("[data-rank-period]", "rankPeriod", period);
      if(isCrew) mark("[data-crew-view]", "crewView", crewView);
    }

    // Every crew tab opens with my own crew, or with the way to start one.
    function showMyCrew({ index = -1, crew = null, value = "", note = "" } = {}){
      const box = (0, bridge.$)("#myRankSummary");
      if(!box) return;
      const mine = bridge.organization;
      const id = String(mine?.id || "").trim();
      if(!id){
        const ready = bridge.canStartCrew;
        box.innerHTML = `
          <span class="my-rank-avatar crew-start-mark" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span>
          <div class="my-rank-copy">
            <b>${ready ? "내 크루를 만들어 보세요" : "크루 만들기"}</b>
            <small>${ready ? "친구와 함께 점령지를 늘려요" : "보스가 되면 열려요"}</small>
          </div>
          <button class="crew-start-btn" type="button">${ready ? "만들기" : "매장 보기"}</button>`;
        box.querySelector(".crew-start-btn")?.addEventListener("click", () => bridge.startCrew());
        box.classList.remove("hidden");
        return;
      }
      const name = String(crew?.name || crew?.crew_name || mine.name || "내 크루").trim();
      const avatar = String(crew?.avatar_url || mine.avatar_url || "").trim();
      const members = Number(crew?.member_count ?? mine.member_count ?? 0);
      const territories = Number(mine.territory_count ?? crew?.territory_count ?? 0);
      const place = value || (index >= 0 ? `${index + 1}<i>위</i>` : "순위 없음");
      const trigger = `class="crew-rank-profile-trigger" data-organization-profile="${(0, bridge.escapeAttr)(id)}" role="button" tabindex="0"`;
      box.innerHTML = `
        <strong class="my-rank-position ${!value && index < 0 ? "is-out" : ""}">${place}</strong>
        <span ${trigger} aria-label="${(0, bridge.escapeAttr)(name)} 크루 프로필 열기">${(0, bridge.bossAvatarMarkup)(avatar, name, "my-rank-avatar")}</span>
        <div class="my-rank-copy">
          <b ${trigger}>${(0, bridge.escapeHtml)(name)}</b>
          <small>${note ? (0, bridge.escapeHtml)(note) : value ? `멤버 ${members}명` : `멤버 ${members}명 · 점령지 ${territories}곳`}</small>
        </div>`;
      box.classList.remove("hidden");
    }

    // Weekly crew war: newly taken stores since Monday. Everyone starts from zero each week.
    async function showCrewWar(war, isCurrentRequest, commitRankView){
      const rows = await hydrateCrewLeaderNames(Array.isArray(war.rows) ? war.rows : [], ["id"]);
      if(!isCurrentRequest() || !commitRankView()) return;
      const days = Math.max(1, Math.ceil((new Date(war.ends_at).getTime() - Date.now()) / 86400000));
      const box = (0, bridge.$)("#crewWar");
      if(box){
        box.innerHTML = `
          <div><h3>주간 크루전</h3><p>이번 주 점령 매장 수 대결</p></div>
          <strong>${days > 1 ? `${days}일 남음` : "오늘 마감"}</strong>
          ${war.last?.name ? `<div class="crew-war-last crew-rank-profile-trigger" data-organization-profile="${(0, bridge.escapeAttr)(war.last.id || "")}" role="button" tabindex="0" aria-label="지난주 우승 ${(0, bridge.escapeAttr)(war.last.name)} 크루 프로필 열기">${(0, bridge.bossAvatarMarkup)(war.last.avatar_url || "", war.last.name, "crew-war-face")}<span><small>지난주 우승</small><b>${(0, bridge.escapeHtml)(war.last.name)}</b></span><strong>${Number(war.last.score || 0)}곳</strong></div>` : ""}`;
        box.classList.remove("hidden");
      }
      const mine = String(bridge.organization?.id || "").trim();
      const index = mine ? rows.findIndex(row => String(row.id || "") === mine) : -1;
      const gap = index > 0 ? Number(rows[0].score || 0) - Number(rows[index].score || 0) : 0;
      showMyCrew({ index, crew:rows[index], note:index === 0 ? "현재 1위" : index > 0 ? (gap ? `1위까지 ${gap + 1}곳` : "1곳 더 점령 시 1위") : "점령 시 참가" });
      setRankItems(rows.map((row,rank) => {
        const id = (0, bridge.escapeAttr)(row.id || ""), name = (0, bridge.escapeHtml)(row.name || "크루");
        return `
          <article class="rank-card organization-rank-card">
            <span class="rank-number">${rank + 1}</span>
            <span class="rank-avatar-slot crew-rank-profile-trigger" data-organization-profile="${id}" role="button" tabindex="0" aria-label="${(0, bridge.escapeAttr)(row.name || "크루")} 크루 프로필 열기">${(0, bridge.bossAvatarMarkup)(row.avatar_url || "", row.name || "크루", "crew-rank-avatar")}</span>
            <div class="rank-copy crew-rank-copy">
              <strong class="rank-title crew-rank-name-link crew-rank-profile-trigger" data-organization-profile="${id}" role="button" tabindex="0">${name}</strong>
              <div class="rank-meta meta">${crewMetaMarkup(row)}</div>
            </div>
            <div class="rank-result"><b>${Number(row.score || 0).toLocaleString("ko-KR")}</b></div>
          </article>`;
      }), "이번 주 점령 없음", ["크루", "점령한 매장"]);
    }

    // Whoever took the seat last.
    function battleFace(side){
      const who = side || {}, name = String(who.name || "").trim();
      const face = who.hunter ? `<i>${window.BiteBossSheriff.HUNTER_SVG}</i>`
        : who.avatar_url ? (0, bridge.bossAvatarMarkup)(who.avatar_url, name, "past-boss-face")
        : (0, bridge.escapeHtml)(Array.from(name || "보스")[0]);
      return `<span class="boss-mark ${who.hunter ? "is-sheriff is-hunter" : "is-past"}" aria-hidden="true">${face}</span>`;
    }

    function battleRow(row, index){
      const place = [row.district || row.city, `${Number(row.rivals || 0)}명 경쟁`].filter(Boolean).join(" · ");
      return `
        <article class="rank-card battle-rank-card" data-battle-store="${(0, bridge.escapeAttr)(row.store_id || "")}" role="button" tabindex="0">
          <span class="rank-number">${index + 1}</span>
          ${battleFace(row.winner)}
          <div class="rank-copy">
            <strong class="rank-title">${(0, bridge.escapeHtml)(row.store_name || "매장")}</strong>
            <div class="rank-meta meta">${(0, bridge.escapeHtml)(place)}</div>
          </div>
          <div class="rank-result"><b>${Number(row.battles || 0).toLocaleString("ko-KR")}회</b></div>
        </article>`;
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
        shownRank = requestedRank;
        if(hideMyRank) myBox?.classList.add("hidden");
        (0, bridge.$)("#crewWar")?.classList.add("hidden");
        return true;
      };

      if(bridge.config.feature_ranking === false){
        if(commitRankView()) box.innerHTML = `<div class="app-state">순위 기능이 현재 비활성화되어 있습니다.</div>`;
        return;
      }

      // A quick answer replaces the previous list directly, without a flash. When it
      // takes longer, the old list must not stay under the newly selected tab.
      setTimeout(() => {
        if(!isCurrentRequest() || shownRank === requestedRank) return;
        shownRank = "";
        box.innerHTML = `<div class="store-skeleton" role="status" aria-label="순위를 불러오는 중">${"<i></i>".repeat(4)}</div>`;
        (0, bridge.$)("#rankPagination")?.classList.add("hidden");
      }, 250);

      if(requestedRank === "battles"){
        const { data, error } = await sb.rpc("biteboss_battlegrounds_v1093");
        if(!isCurrentRequest() || !commitRankView()) return;
        if(error){
          console.warn("BiteBoss battlegrounds:", error);
          setRankItems([], "격전지를 불러오지 못했습니다.");
          return;
        }
        setRankItems((Array.isArray(data) ? data : []).map(battleRow), "아직 격전지 없음", ["매장", "30일간 주인 교체"]);
        return;
      }

      if(requestedRank === "local_crew"){
        const position = bridge.lastPosition || await (0, bridge.getPositionSafe)(false, { timeout:2500, maximumAge:60000 });
        if(!isCurrentRequest()) return;
        if(!position){
          commitRankView();
          showMyCrew();
          box.innerHTML = `<div class="app-state rank-location-state"><strong>위치를 켜 주세요</strong><span>내 주변 5km 안의 크루 순위를 보여드려요</span></div>`;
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
        const myCrewId = String(bridge.organization?.id || "");
        const myLocalIndex = myCrewId ? rows.findIndex(row => String(row.crew_id || "") === myCrewId) : -1;
        showMyCrew({ index:myLocalIndex, crew:rows[myLocalIndex] });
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
              </div>
            </article>
          `), "주변 크루 없음", ["크루", "점령지"]);
        return;
      }

      const period = normalizeRankPeriod(bridge.currentRankPeriod);
      const usePeriodRanking = requestedRank === "players" || requestedRank === "organizations";
      const rankingRequest = usePeriodRanking
        ? sb.rpc("biteboss_period_rank_v8160", { p_scope:requestedRank, p_period:period, p_limit:50 })
        : sb.rpc("biteboss_game_rankings_v656", { p_scope:requestedRank, p_limit:50 });
      if(requestedRank === "organizations" && period === "week"){
        let war = null;
        try{ war = await sb.rpc("biteboss_crew_war_v1027"); }catch(error){ war = { error }; }
        if(!isCurrentRequest()) return;
        if(!war.error && war.data?.ok) return showCrewWar(war.data, isCurrentRequest, commitRankView);
        console.warn("BiteBoss crew war:", war.error);
      }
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

        showMyCrew({ index:myOrganizationIndex, crew:rows[myOrganizationIndex] });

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
            </div>
          </article>
        `), "크루 순위 없음", ["크루", usePeriodRanking ? "활동 점수" : "점령지"]);
        return;
      }

      if(requestedRank === "territory"){
        if(!commitRankView()) return;
        showMyCrew({ value:`${Number(bridge.organization?.territory_count || 0)}<i>곳</i>` });
        (0, bridge.syncTerritoryMapVisibility)();
        (0, bridge.loadTerritoryMap)();
        // Stores of one city are written with and without a district: count them as one area.
        const areas = new Map();
        rows.forEach(row => {
          const area = (0, bridge.regionLabel)(row.city, row.district);
          const key = `${area}|${row.organization_id || row.crew_id || row.organization_name || ""}`;
          const known = areas.get(key);
          if(known) known.store_count += Number(row.store_count || 0);
          else areas.set(key, { ...row, area, store_count:Number(row.store_count || 0) });
        });
        const areaRows = [...areas.values()].sort((a,b) => b.store_count - a.store_count);
        setRankItems(areaRows.map((row,index)=>{
          const area=row.area;
          return `
            <article
              class="rank-card territory-rank-card"
              data-territory-rank
              data-territory-region="${(0, bridge.escapeAttr)(area)}"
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
              </div>
            </article>`;
        }), "점령한 매장 없음", ["지역", "점령한 매장"]);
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
        const myRankMeta=[myCrewName, `보스 ${Number(me.boss_count || 0)}회`].filter(Boolean).join(" · ");
        myBox.innerHTML=`
          <strong class="my-rank-position">${myIndex+1}<i>위</i></strong>
          ${(0, bridge.bossAvatarMarkup)(myAvatar, rankingPlayerName(me) || "나", "my-rank-avatar")}
          <div class="my-rank-copy">
            <b>${(0, bridge.escapeHtml)(rankingPlayerName(me) || bridge.profile?.nickname || bridge.playerSession?.nickname || "나")}</b>
            <small>${(0, bridge.escapeHtml)(myRankMeta)} · Lv ${Number(me.level || 1)}</small>
          </div>`;
        myBox.classList.remove("hidden");
      }else if(myBox && bridge.playerSession?.authenticated){
        const myAvatar=String(bridge.profile?.avatar_url || "").trim();
        myBox.innerHTML=`
          <strong class="my-rank-position is-out">순위 없음</strong>
          ${(0, bridge.bossAvatarMarkup)(myAvatar, bridge.profile?.nickname || bridge.playerSession?.nickname || "나", "my-rank-avatar")}
          <div class="my-rank-copy">
            <b>${(0, bridge.escapeHtml)(bridge.profile?.nickname || bridge.playerSession?.nickname || "나")}</b>
            <small>점령 기록 없음</small>
          </div>`;
        myBox.classList.remove("hidden");
      }

      setRankItems(rows.map((row,index)=>{
        const rowIsMe = String(row.user_id || "") === myId;
        const playerName=rankingPlayerName(row);
        const crewName=String(row.organization_name || "").trim();
        const rankMeta=[crewName, `보스 ${Number(row.boss_count || 0)}회`].filter(Boolean).join(" · ");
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
            </div>
          </article>`;
      }), "사용자 순위 없음", ["사용자", usePeriodRanking ? "활동 점수" : "XP"]);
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
