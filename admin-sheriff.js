/* 가드 관리. 동네를 순찰하는 게임 캐릭터. 회원·점령 통계와 섞이지 않는다. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const PAGE = 20;
  let call = null, people = [], page = 1, built = false, saved = null;

  const el = (tag, className, text) => { const node = document.createElement(tag); if(className) node.className = className; if(text != null) node.textContent = text; return node; };
  const num = value => Number(value || 0).toLocaleString("ko-KR");
  const when = value => new Date(value).toLocaleString("ko-KR", { timeZone:"Asia/Seoul", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false });
  const say = text => { $("#sheriffStatus").textContent = text; };

  function build(root){
    root.innerHTML = `
      <section class="admin-section-card">
        <div class="gameops-summary sheriff-summary">
          <div><span>상태</span><strong id="sheriffState">—</strong></div>
          <div><span>가드</span><strong id="sheriffPeople">—</strong></div>
          <div><span>순찰하는 동네</span><strong id="sheriffAreas">—</strong></div>
          <div><span>지금 지키는 매장</span><strong id="sheriffPosts">—</strong></div>
          <div><span>오늘 유저가 이긴 수</span><strong id="sheriffDefeats">—</strong></div>
        </div>
        <p class="field-help">가드는 게임 캐릭터입니다. 이 숫자는 방문·도전·점령 통계, 순위, 사장님 보고서에 들어가지 않습니다.</p>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>설정</h3></div>
        <form id="sheriffForm" class="form-grid">
          <label>가드<select id="sheriffEnabled" class="input"><option value="false">끄기 (앱에 안 보임)</option><option value="true">켜기</option></select></label>
          <label>동네당 인원<input id="sheriffArea" class="input" type="number" inputmode="numeric" min="1" max="10" required><small class="field-help">점령지나 최근 방문이 있는 동네(약 2km)마다 이만큼 채웁니다. 매장이 많으면 두 배까지. 한번 들어온 가드는 사라지지 않습니다.</small></label>
          <label>전국 최대 인원<input id="sheriffMax" class="input" type="number" inputmode="numeric" min="1" max="20000" required></label>
          <label>이겼을 때 추가 XP<input id="sheriffBonus" class="input" type="number" inputmode="numeric" min="0" max="500" required></label>
          <button class="primary-btn wide" type="submit">저장</button>
        </form>
        <p id="sheriffStatus" class="asset-status" aria-live="polite"></p>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>가드 명단</h3></div>
        <input id="sheriffSearch" class="input" type="search" autocomplete="off" placeholder="이름 · 매장 검색">
        <div id="sheriffList" class="sheriff-rows"></div>
        <nav id="sheriffPages" class="list-pagination" aria-label="가드 명단 페이지"><button type="button" class="pagination-btn">이전</button><span class="pagination-status"></span><button type="button" class="pagination-btn">다음</button></nav>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>유저가 이긴 기록</h3></div>
        <div id="sheriffEvents" class="sheriff-rows"></div>
      </section>`;
    $("#sheriffSearch").addEventListener("input", () => { page = 1; paintPeople(); });
    const [previous, , next] = $("#sheriffPages").children;
    previous.addEventListener("click", () => { page -= 1; paintPeople(); });
    next.addEventListener("click", () => { page += 1; paintPeople(); });
    $("#sheriffForm").addEventListener("submit", save);
    built = true;
  }

  function row(title, detail, side){
    const item = el("article", "sheriff-row"), copy = el("div");
    copy.append(el("strong", "", title), el("p", "", detail));
    item.append(copy, el("span", "sheriff-side", side));
    return item;
  }

  function paint(data){
    const set = saved = data.settings || {};
    $("#sheriffState").textContent = set.enabled ? "켜짐" : "꺼짐";
    $("#sheriffPeople").textContent = `${num(data.people)}명`;
    $("#sheriffAreas").textContent = `${num(data.areas)}곳`;
    $("#sheriffPosts").textContent = `${num(data.guarding)}곳`;
    $("#sheriffDefeats").textContent = `${num(data.today_defeats)}건`;
    $("#sheriffEnabled").value = String(Boolean(set.enabled));
    $("#sheriffArea").value = Number(set.per_area ?? 3);
    $("#sheriffMax").value = Number(set.max_people ?? 2000);
    $("#sheriffBonus").value = Number(set.capture_bonus ?? 60);
    const events = data.events || [];
    $("#sheriffEvents").replaceChildren(...(events.length ? events.map(item => row(item.store_name || "삭제된 매장", item.name, when(item.created_at))) : [el("p", "issue-empty", "아직 기록이 없습니다.")]));
  }

  function paintPeople(){
    const query = $("#sheriffSearch").value.trim();
    const rows = people.filter(item => !query || `${item.name} ${item.at_name || ""} ${item.next_name || ""}`.includes(query));
    const last = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(Math.max(1, page), last);
    $("#sheriffList").replaceChildren(...(rows.length ? rows.slice((page - 1) * PAGE, page * PAGE)
      .map(item => row(item.name, item.at_name ? `지키는 중 · ${item.at_name}` : item.next_name ? `이동 중 · ${item.next_name}` : "쉬는 중", `패배 ${num(item.defeats)}`)) : [el("p", "issue-empty", "해당하는 가드가 없습니다.")]));
    const nav = $("#sheriffPages"), [previous, status, next] = nav.children;
    nav.classList.toggle("hidden", last < 2);
    status.textContent = `${page} / ${last}`;
    previous.disabled = page <= 1; next.disabled = page >= last;
  }

  async function load(rpc){
    call = rpc;
    if(!built) build($("#adminSheriffRoot"));
    const [overview, list] = await Promise.all([call("biteboss_admin_guard_overview_v1084", {}), call("biteboss_admin_guard_people_v1084", {})]);
    if(overview.error || !overview.data?.ok){
      console.warn("BiteBoss guard:", overview.error);
      say("가드 정보를 불러오지 못했습니다. 1.0.84 SQL을 실행했는지 확인해 주세요.");
      return;
    }
    paint(overview.data);
    people = Array.isArray(list.data) ? list.data : [];
    paintPeople();
  }

  async function save(event){
    event.preventDefault();
    const enabled = $("#sheriffEnabled").value === "true", whole = id => Math.round(Number($(id).value));
    if(enabled && !saved?.enabled && !await BiteBossDialog.confirm("가드를 켤까요? 모든 이용자의 앱에 바로 보입니다.")) return;
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true; say("저장 중…");
    const { data, error } = await call("biteboss_admin_guard_save_v1084", { p_enabled:enabled, p_per_area:whole("#sheriffArea"), p_max_people:whole("#sheriffMax"), p_capture_bonus:whole("#sheriffBonus") });
    button.disabled = false;
    if(error || !data?.ok){
      if(error) console.warn("BiteBoss guard:", error);
      say(data?.error === "INVALID_INPUT" ? "동네당 인원은 1~10, 최대 인원은 1~20,000, 추가 XP는 0~500으로 넣어 주세요." : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      return;
    }
    await load(call); say("저장되었습니다.");
  }

  window.BiteBossSheriffAdmin = Object.freeze({ load });
})();
