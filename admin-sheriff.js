/* 보안관 NPC 관리. 회원·점령 통계와 섞이지 않는 별도 화면. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const EVENT = { posted:"근무 시작", moved:"자리 이동", defeated:"실제 유저가 점령" };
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
          <div><span>보안관</span><strong id="sheriffPeople">—</strong></div>
          <div><span>근무 매장</span><strong id="sheriffPosts">—</strong></div>
          <div><span>오늘 활동</span><strong id="sheriffToday">—</strong></div>
          <div><span>오늘 점령지 도전</span><strong id="sheriffAttacks">—</strong></div>
          <div><span>오늘 유저가 이긴 수</span><strong id="sheriffDefeats">—</strong></div>
        </div>
        <p class="field-help">보안관은 게임 캐릭터입니다. 이 숫자는 방문·도전·점령 통계, 순위, 사장님 보고서에 들어가지 않습니다.</p>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>설정</h3></div>
        <form id="sheriffForm" class="form-grid">
          <label>보안관<select id="sheriffEnabled" class="input"><option value="false">끄기 (앱에 안 보임)</option><option value="true">켜기</option></select></label>
          <label>점령지 도전<select id="sheriffAttack" class="input"><option value="true">켜기</option><option value="false">끄기</option></select><small id="sheriffWeak" class="field-help"></small></label>
          <label>하루 이동 횟수<input id="sheriffDaily" class="input" type="number" inputmode="numeric" min="0" max="200" required><small class="field-help">날마다 이 숫자의 80~120% 사이로 움직입니다. 0이면 제자리를 지킵니다.</small></label>
          <label>쉬는 기준 (%)<input id="sheriffRatio" class="input" type="number" inputmode="numeric" min="5" max="100" required><small class="field-help">지역의 점령 매장 중 실제 유저 비율이 이만큼 되면 그 지역에는 새로 서지 않습니다.</small></label>
          <button class="primary-btn wide" type="submit">저장</button>
        </form>
        <p id="sheriffStatus" class="asset-status" aria-live="polite"></p>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>지역별 배치</h3></div>
        <div id="sheriffRegions" class="sheriff-rows"></div>
        <p id="sheriffPaused" class="field-help"></p>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>보안관 명단</h3></div>
        <input id="sheriffSearch" class="input" type="search" autocomplete="off" placeholder="이름 · 지역 검색">
        <div id="sheriffList" class="sheriff-rows"></div>
        <nav id="sheriffPages" class="list-pagination" aria-label="보안관 명단 페이지"><button type="button" class="pagination-btn">이전</button><span class="pagination-status"></span><button type="button" class="pagination-btn">다음</button></nav>
      </section>
      <section class="admin-section-card">
        <div class="admin-section-title"><h3>보안관 활동 기록</h3></div>
        <div id="sheriffEvents" class="sheriff-rows"></div>
      </section>
      <section class="admin-section-card">
        <div class="admin-maintenance-row"><div><strong>빈자리 채우기</strong><p>비어 있는 자리를 처음 목표(약 3,000곳)까지 다시 채웁니다.</p></div><button id="sheriffFill" class="secondary-btn" type="button">채우기</button></div>
        <div class="admin-maintenance-row"><div><strong>모두 철수</strong><p>보안관을 끄고, 모든 근무 자리와 활동 기록을 지웁니다. 실제 유저 기록은 그대로입니다.</p></div><button id="sheriffClear" class="danger-outline secondary-btn" type="button">모두 철수</button></div>
      </section>`;
    $("#sheriffSearch").addEventListener("input", () => { page = 1; paintPeople(); });
    const [previous, , next] = $("#sheriffPages").children;
    previous.addEventListener("click", () => { page -= 1; paintPeople(); });
    next.addEventListener("click", () => { page += 1; paintPeople(); });
    $("#sheriffForm").addEventListener("submit", save);
    $("#sheriffFill").addEventListener("click", event => void reset("fill", event.currentTarget));
    $("#sheriffClear").addEventListener("click", event => void reset("clear", event.currentTarget));
    built = true;
  }

  function row(title, detail, side, tag){
    const item = el("article", "sheriff-row"), copy = el("div"), head = el("strong", "", title);
    if(tag) head.append(el("span", "sheriff-tag", tag));
    copy.append(head, el("p", "", detail));
    item.append(copy, el("span", "sheriff-side", side));
    return item;
  }

  function paint(data){
    const set = data.settings || {};
    saved = set;
    $("#sheriffState").textContent = set.enabled ? "켜짐" : "꺼짐";
    $("#sheriffPeople").textContent = `${num(data.people)}명`;
    $("#sheriffPosts").textContent = `${num(data.posts)}곳`;
    $("#sheriffToday").textContent = `${num(data.today_moves)}건`;
    $("#sheriffDefeats").textContent = `${num(data.today_defeats)}건`;
    $("#sheriffEnabled").value = String(Boolean(set.enabled));
    $("#sheriffDaily").value = Number(set.daily_move_limit ?? 75);
    $("#sheriffRatio").value = Math.round(Number(set.auto_pause_human_ratio ?? .2) * 100);
    $("#sheriffRegions").replaceChildren(...(data.regions || []).map(item => row(item.region, `보안관 ${num(item.people)}명`, `${num(item.posts)}곳`)));
    const paused = data.paused || [];
    $("#sheriffPaused").textContent = paused.length ? `새로 서지 않는 지역: ${paused.join(", ")}` : "";
    const events = data.events || [];
    $("#sheriffEvents").replaceChildren(...(events.length ? events.map(item => row(item.store_name || "삭제된 매장", `${item.name} · ${EVENT[item.event_type] || ""}`, when(item.created_at))) : [el("p", "issue-empty", "아직 활동이 없습니다.")]));
  }

  function paintPeople(){
    const query = $("#sheriffSearch").value.trim();
    const rows = people.filter(item => (!query || `${item.name} ${item.region}`.includes(query)));
    const last = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(Math.max(1, page), last);
    $("#sheriffList").replaceChildren(...(rows.length ? rows.slice((page - 1) * PAGE, page * PAGE).map(item => row(item.name, `${item.region} · Lv ${item.level} · 유저가 이긴 횟수 ${num(item.defeats)}`, `${num(item.posts)}곳`)) : [el("p", "issue-empty", "해당하는 보안관이 없습니다.")]));
    const nav = $("#sheriffPages"), [previous, status, next] = nav.children;
    nav.classList.toggle("hidden", last < 2);
    status.textContent = `${page} / ${last}`;
    previous.disabled = page <= 1; next.disabled = page >= last;
  }

  async function load(rpc){
    call = rpc;
    const root = $("#adminSheriffRoot");
    if(!built) build(root);
    const [overview, list, attack] = await Promise.all([call("biteboss_admin_npc_overview_v1023", {}), call("biteboss_admin_npc_people_v1023", {}), call("biteboss_admin_npc_challenge_v1045", {})]);
    if(overview.error || !overview.data?.ok){
      console.warn("BiteBoss sheriff:", overview.error);
      say("보안관 정보를 불러오지 못했습니다. 보안관 SQL을 실행했는지 확인해 주세요.");
      return;
    }
    paint(overview.data);
    const attacks = attack.data?.ok ? attack.data : null;
    $("#sheriffAttacks").textContent = attacks ? `${num(attacks.today)}건` : "—";
    $("#sheriffAttack").disabled = !attacks;
    if(attacks) $("#sheriffAttack").value = String(Boolean(attacks.enabled));
    $("#sheriffWeak").textContent = attacks ? `방어력이 줄어든 점령지에 도전합니다. 점령은 하지 않고, 보스 한 명에게 하루 한 곳만 갑니다. 지금 대상 ${num(attacks.weak)}곳` : "1.0.45 SQL을 실행하면 쓸 수 있습니다.";
    people = Array.isArray(list.data) ? list.data : [];
    paintPeople();
  }

  async function save(event){
    event.preventDefault();
    const enabled = $("#sheriffEnabled").value === "true";
    if(enabled && !saved?.enabled && !await BiteBossDialog.confirm("보안관을 켤까요? 모든 이용자의 앱에 바로 보입니다.")) return;
    const button = event.target.querySelector("button[type=submit]");
    button.disabled = true; say("저장 중…");
    const { data, error } = await call("biteboss_admin_npc_save_v1023", { p_enabled:enabled, p_daily_move_limit:Math.round(Number($("#sheriffDaily").value)), p_auto_pause_human_ratio:Number($("#sheriffRatio").value) / 100 });
    if(!error && data?.ok && !$("#sheriffAttack").disabled){
      const attack = await call("biteboss_admin_npc_challenge_set_v1045", { p_enabled:$("#sheriffAttack").value === "true" });
      if(attack.error || !attack.data?.ok){ button.disabled = false; say("점령지 도전 설정을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요."); return; }
    }
    button.disabled = false;
    if(error || !data?.ok){ say(data?.error === "INVALID_INPUT" ? "저장하지 못했습니다. 이동 횟수는 0~200, 쉬는 기준은 5~100으로 넣어 주세요." : "저장하지 못했습니다. 잠시 후 다시 시도해 주세요."); if(error) console.warn("BiteBoss sheriff:", error); return; }
    await load(call); say("저장되었습니다.");
  }

  async function reset(action, button){
    const clear = action === "clear";
    const ok = clear
      ? await BiteBossDialog.confirm("보안관을 모두 철수시킬까요? 근무 자리와 보안관 활동 기록이 삭제되고, 되돌릴 수 없습니다. 실제 유저 기록은 그대로입니다.")
      : await BiteBossDialog.confirm("빈자리를 다시 채울까요?");
    if(!ok) return;
    button.disabled = true; say("처리 중…");
    const { data, error } = await call("biteboss_admin_npc_reset_v1023", { p_action:action });
    button.disabled = false;
    if(error || !data?.ok){ say("처리하지 못했습니다. 잠시 후 다시 시도해 주세요."); return; }
    await load(call);
    say(clear ? `${num(data.count)}곳에서 철수했습니다.` : `${num(data.count)}곳을 채웠습니다.`);
  }

  window.BiteBossSheriffAdmin = Object.freeze({ load });
})();
