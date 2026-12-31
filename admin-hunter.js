/* 헌터 관리. 매장 사이를 돌아다니며 방어력이 줄어든 점령지를 뺏는 게임 캐릭터. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const EVENT = { stole:"뺏음", settled:"빈 매장 차지", defeated:"이용자가 되찾음" };
  let call = null, built = false, saved = null;

  const el = (tag, className, text) => { const node = document.createElement(tag); if(className) node.className = className; if(text != null) node.textContent = text; return node; };
  const num = value => Number(value || 0).toLocaleString("ko-KR");
  const when = value => new Date(value).toLocaleString("ko-KR", { timeZone:"Asia/Seoul", month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false });
  const say = text => { $("#hunterStatus").textContent = text; };

  function build(root){
    root.innerHTML = `
      <section class="admin-section-card">
        <div class="gameops-summary sheriff-summary">
          <div><span>상태</span><strong id="hunterState">—</strong></div>
          <div><span>오늘 뺏은 매장</span><strong id="hunterStole">—</strong></div>
          <div><span>오늘 되찾은 매장</span><strong id="hunterDefeated">—</strong></div>
          <div><span>차지 중</span><strong id="hunterHolds">—</strong></div>
          <div><span>뺏길 수 있는 매장</span><strong id="hunterPrey">—</strong></div>
        </div>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>설정</h3></div>
        <form id="hunterForm" class="form-grid">
          <label>헌터<select id="hunterEnabled" class="input"><option value="false">끄기 (앱에 안 보임)</option><option value="true">켜기</option></select></label>
          <label>인원<input id="hunterPeople" class="input" type="number" inputmode="numeric" min="1" max="20" required></label>
          <label>하루에 뺏는 매장<input id="hunterLimit" class="input" type="number" inputmode="numeric" min="0" max="50" required><small class="field-help">모든 헌터를 합친 수. 한 이용자에게서는 하루 한 곳만 뺏습니다. 0이면 돌아다니기만 합니다.</small></label>
          <button class="primary-btn wide" type="submit">저장</button>
        </form>
        <p id="hunterStatus" class="asset-status" aria-live="polite"></p>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>지금 위치</h3></div>
        <div id="hunterList" class="sheriff-rows"></div>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>활동 기록</h3></div>
        <div id="hunterEvents" class="sheriff-rows"></div>
      </section>
      <section class="admin-section-card">
        <div class="admin-maintenance-row"><div><strong>모두 철수</strong><p>헌터를 끄고 차지한 매장과 활동 기록을 지웁니다. 이미 뺏은 매장은 빈 매장이 됩니다.</p></div><button id="hunterClear" class="danger-outline secondary-btn" type="button">모두 철수</button></div>
      </section>`;
    $("#hunterForm").addEventListener("submit", save);
    $("#hunterClear").addEventListener("click", clear);
    built = true;
  }

  function row(title, detail, side){
    const item = el("article", "sheriff-row"), copy = el("div");
    copy.append(el("strong", "", title), el("p", "", detail));
    item.append(copy, el("span", "sheriff-side", side));
    return item;
  }

  function paint(data){
    const set = saved = data.settings || {}, now = Date.now();
    $("#hunterState").textContent = set.enabled ? "켜짐" : "꺼짐";
    $("#hunterStole").textContent = `${num(data.today_stole)}곳`;
    $("#hunterDefeated").textContent = `${num(data.today_defeated)}곳`;
    $("#hunterHolds").textContent = `${num(data.holds)}곳`;
    $("#hunterPrey").textContent = `${num(data.prey)}곳`;
    $("#hunterEnabled").value = String(Boolean(set.enabled));
    $("#hunterPeople").value = Number(set.people ?? 12);
    $("#hunterLimit").value = Number(set.daily_limit ?? 5);
    $("#hunterList").replaceChildren(...(data.hunters || []).map(item => {
      const leaving = item.depart_at && new Date(item.depart_at).getTime() > now;
      return row(item.name, item.store_name ? `${leaving ? "다음 목적지" : "이동 중"} · ${item.store_name}${item.place ? ` · ${item.place}` : ""}` : "아직 출발 전", `${num(item.holds)}곳`);
    }));
    const events = data.events || [];
    $("#hunterEvents").replaceChildren(...(events.length ? events.map(item => row(item.store_name || "삭제된 매장", `${item.name} · ${EVENT[item.event_type] || ""}`, when(item.created_at))) : [el("p", "issue-empty", "아직 활동이 없습니다.")]));
  }

  async function load(rpc){
    call = rpc;
    if(!built) build($("#adminHunterRoot"));
    const { data, error } = await call("biteboss_admin_hunter_overview_v1079", {});
    if(error || !data?.ok){
      console.warn("BiteBoss hunter:", error);
      say("헌터 정보를 불러오지 못했습니다. 헌터 SQL을 실행했는지 확인해 주세요.");
      return;
    }
    paint(data);
  }

  async function save(event){
    event.preventDefault();
    const enabled = $("#hunterEnabled").value === "true";
    if(enabled && !saved?.enabled && !await BiteBossDialog.confirm("헌터를 켤까요? 모든 이용자의 지도에 바로 보이고, 방어력이 줄어든 점령지를 실제로 뺏습니다. 가드의 점령지 도전은 꺼집니다.")) return;
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true; say("저장 중…");
    const { data, error } = await call("biteboss_admin_hunter_save_v1079", { p_enabled:enabled, p_people:Math.round(Number($("#hunterPeople").value)), p_daily_limit:Math.round(Number($("#hunterLimit").value)) });
    button.disabled = false;
    if(error || !data?.ok){
      if(error) console.warn("BiteBoss hunter:", error);
      say(data?.error === "INVALID_INPUT" ? "인원은 1~20, 하루에 뺏는 매장은 0~50으로 넣어 주세요." : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      return;
    }
    await load(call); say("저장되었습니다.");
  }

  async function clear(){
    if(!await BiteBossDialog.confirm("헌터를 모두 철수시킬까요? 차지한 매장과 활동 기록이 삭제되고, 되돌릴 수 없습니다.")) return;
    const button = $("#hunterClear");
    button.disabled = true; say("처리 중…");
    const { data, error } = await call("biteboss_admin_hunter_clear_v1079", {});
    button.disabled = false;
    if(error || !data?.ok){ say("처리하지 못했습니다. 잠시 후 다시 시도해 주세요."); return; }
    await load(call); say(`${num(data.count)}곳에서 철수했습니다.`);
  }

  window.BiteBossHunterAdmin = Object.freeze({ load });
})();
