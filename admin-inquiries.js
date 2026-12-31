/* 제휴 안내 페이지에서 들어온 문의 */
(() => {
  "use strict";
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(text !== undefined) node.textContent = text;
    return node;
  };
  const when = value => new Date(value).toLocaleString("ko-KR", { month:"long", day:"numeric", hour:"numeric", minute:"2-digit" });

  async function load(rpc){
    const box = document.getElementById("inquiryList"), count = document.getElementById("inquiryCount");
    if(!box) return;
    let result;
    try{ result = await rpc("biteboss_admin_partner_inquiries_v1027", {}); }catch(error){ result = { error }; }
    if(result.error || !Array.isArray(result.data)){
      count.textContent = "";
      box.replaceChildren(make("p", "issue-empty", "문의를 불러오지 못했습니다. 제휴 문의 SQL을 실행했는지 확인해 주세요."));
      return;
    }
    const waiting = result.data.filter(item => item.status === "new").length;
    count.textContent = waiting ? `답변 대기 ${waiting}건` : "";
    const act = async (button, id, status) => {
      button.disabled = true;
      let response;
      try{ response = await rpc("biteboss_admin_partner_inquiry_set_v1027", { p_id:id, p_status:status }); }catch(error){ response = { error }; }
      if(response.error || !response.data?.ok){
        button.disabled = false;
        await window.BiteBossDialog.alert("처리하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      await load(rpc);
    };
    const action = (label, className, handler) => {
      const node = make("button", className, label);
      node.type = "button";
      node.addEventListener("click", () => void handler(node));
      return node;
    };
    box.replaceChildren(...(result.data.length ? result.data.map(item => {
      const done = item.status === "done";
      const row = make("article", `issue-row${done ? " is-done" : ""}`), copy = make("div", "issue-copy"), actions = make("div", "issue-actions");
      copy.append(make("strong", "", item.store_name), make("p", "inquiry-contact", item.contact));
      if(item.message) copy.append(make("p", "", item.message));
      copy.append(make("p", "", `${when(item.created_at)}${done ? " · 답변 완료" : ""}`));
      const mail = String(item.contact).match(/[^\s@]+@[^\s@]+\.[^\s@]+/), phone = String(item.contact).replace(/[^\d+]/g, "");
      const link = make("a", "text-btn", mail ? "메일 쓰기" : "전화하기");
      link.href = mail ? `mailto:${mail[0]}` : `tel:${phone}`;
      actions.append(link, action(done ? "대기로 되돌리기" : "답변 완료", "secondary-btn", node => act(node, item.id, done ? "new" : "done")));
      if(done) actions.append(action("삭제", "secondary-btn danger-text", async node => {
        if(await window.BiteBossDialog.confirm(`${item.store_name} 문의를 삭제할까요? 되돌릴 수 없습니다.`)) await act(node, item.id, "delete");
      }));
      row.append(copy, actions);
      return row;
    }) : [make("p", "issue-empty", "들어온 문의가 없습니다.")]));
  }

  window.BiteBossInquiries = Object.freeze({ load });
})();
