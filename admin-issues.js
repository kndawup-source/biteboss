(() => {
  "use strict";

  // 확인할 일: 폐업 신고와 화면 오류
  const when = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("ko-KR", { month:"long", day:"numeric", hour:"numeric", minute:"2-digit" });
  };
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(text !== undefined) node.textContent = text;
    return node;
  };

  async function load(rpc, onStoreChanged){
    const closedBox = document.getElementById("issueClosedList");
    const errorBox = document.getElementById("issueErrorList");
    if(!closedBox || !errorBox) return;
    let result;
    try{ result = await rpc("biteboss_admin_issues_v109", {}); }catch(error){ result = { error }; }
    if(result.error || !result.data?.ok){
      closedBox.replaceChildren(make("p", "issue-empty", "불러오지 못했습니다. 잠시 후 다시 열어 주세요."));
      errorBox.replaceChildren();
      return;
    }
    const reload = () => load(rpc, onStoreChanged);
    const act = async (button, kind, id, action) => {
      button.disabled = true;
      let response;
      try{ response = await rpc("biteboss_admin_issue_resolve_v109", { p_kind:kind, p_id:id, p_action:action }); }catch(error){ response = { error }; }
      if(response.error || !response.data?.ok){
        button.disabled = false;
        await window.BiteBossDialog.alert("처리하지 못했습니다. 잠시 후 다시 시도하세요.");
        return;
      }
      if(kind === "closed" && action === "deactivate") await onStoreChanged?.();
      await reload();
    };
    const button = (label, className, handler) => {
      const node = make("button", className, label);
      node.type = "button";
      node.addEventListener("click", () => void handler(node));
      return node;
    };

    const closed = Array.isArray(result.data.closed) ? result.data.closed : [];
    closedBox.replaceChildren(...(closed.length ? closed.map(item => {
      const row = make("article", "issue-row");
      const copy = make("div", "issue-copy");
      const partner = item.partnership_status === "partnered";
      copy.append(make("strong", "", item.name || "이름 없음"), make("p", "", `${partner ? "제휴 매장 · " : ""}신고 ${Number(item.reports || 0)}명 · ${when(item.last_at)}`), make("p", "", item.address || "주소 없음"));
      const actions = make("div", "issue-actions");
      const map = make("a", "text-btn", "카카오맵에서 확인");
      map.href = `https://map.kakao.com/?q=${encodeURIComponent([item.address, item.name].filter(Boolean).join(" "))}`;
      map.target = "_blank"; map.rel = "noopener noreferrer";
      actions.append(map,
        button("영업 중", "secondary-btn", node => act(node, "closed", item.store_id, "keep")),
        button("폐업 처리", "secondary-btn danger-text", async node => {
          const note = partner ? "\n제휴 매장입니다. 사장님께 먼저 확인하세요." : "";
          if(await window.BiteBossDialog.confirm(`${item.name || "이름 없음"}\n이 매장을 비활성화할까요?${note}\n기록은 남고 매장 관리에서 다시 켤 수 있습니다.`)) await act(node, "closed", item.store_id, "deactivate");
        }));
      row.append(copy, actions);
      return row;
    }) : [make("p", "issue-empty", "확인할 폐업 신고가 없습니다.")]));

    const errors = Array.isArray(result.data.errors) ? result.data.errors : [];
    errorBox.replaceChildren(...(errors.length ? errors.map(item => {
      const row = make("article", "issue-row");
      const copy = make("div", "issue-copy");
      copy.append(make("strong", "", item.message || "오류"), make("p", "", `${Number(item.hits || 0).toLocaleString("ko-KR")}번 · ${when(item.last_at)}`), make("p", "", [item.page, item.source, item.device, item.build].filter(Boolean).join(" · ")));
      const actions = make("div", "issue-actions");
      actions.append(button("확인함", "secondary-btn", node => act(node, "error", item.fingerprint, "done")));
      row.append(copy, actions);
      return row;
    }) : [make("p", "issue-empty", "기록된 오류가 없습니다.")]));
  }

  window.BiteBossIssues = Object.freeze({ load });
})();
