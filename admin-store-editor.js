/* 매장 수정 화면의 목록. 항목을 하나씩 열어 보고, 뒤로 가면 다시 목록이다. */
window.BiteBossStoreEditor = (() => {
  "use strict";
  // 각 항목은 admin.html의 data-edit(묶음)과 data-part(묶음 안의 일부)에 연결된다.
  const GROUPS = [
    ["매장 정보", [["info", "기본 정보"], ["hours", "영업시간"], ["contact", "연락처와 공지"], ["profile", "소개와 편의시설"], ["busy", "혼잡 시간대"], ["url", "매장 고유주소"]]],
    ["콘텐츠", [["photos", "사진"], ["video", "영상"], ["menu", "메뉴"]]],
    ["혜택과 게임", [["offers", "제휴 혜택"], ["game", "점령 대기 게임"]]],
    ["홍보", [["promo", "매장 홍보"], ["exposure", "추천 배너"]]],
    ["계약과 계정", [["plan", "플랜"], ["contract", "계약 조건"], ["billing", "청구와 수납"], ["account", "사장님 계정"]]],
    ["", [["danger", "매장 삭제"]]]
  ];
  const LABELS = Object.fromEntries(GROUPS.flatMap(([, rows]) => rows));
  const $ = selector => document.querySelector(selector);
  let view = "", states = {}, leave = () => {}, ready = false, top = 0;

  const sections = () => [...document.querySelectorAll("#adminStoreEditorBody [data-edit]")];
  const home = key => sections().find(section => section.dataset.edit.split(" ").includes(key));

  function setup(){
    if(ready) return;
    ready = true;
    const menu = $("#adminStoreEditorMenu");
    menu.addEventListener("click", event => { const row = event.target.closest("[data-open]"); if(row) open(row.dataset.open); });
    $("#adminStoreEditorBack").addEventListener("click", () => open(""));
    // 권한이나 제휴 상태에 따라 항목이 늦게 나타나거나 사라질 수 있다.
    const watch = new MutationObserver(draw);
    sections().forEach(section => watch.observe(section, { attributes:true, attributeFilter:["class"] }));
  }

  function draw(){
    const shown = key => { const section = home(key); return section && !section.classList.contains("hidden"); };
    if(view && !shown(view)) view = "";
    $("#adminStoreEditorMenu").innerHTML = GROUPS.map(([title, rows]) => {
      const list = rows.filter(([key]) => shown(key));
      return list.length ? `<section>${title ? `<h3>${title}</h3>` : ""}<div>${list.map(([key, label]) => `<button type="button" data-open="${key}"${key === "danger" ? ' class="is-danger"' : ""}><span>${label}</span><em></em></button>`).join("")}</div></section>` : "";
    }).join("");
    document.querySelectorAll("#adminStoreEditorMenu [data-open]").forEach(row => { row.querySelector("em").textContent = states[row.dataset.open] || ""; });
    $("#adminStoreEditor").dataset.view = view;
    $("#adminStoreEditorMenu").hidden = Boolean(view);
    $("#adminStoreEditorBack").hidden = !view;
    $("#adminStoreEditorTitle").textContent = view ? LABELS[view] : states.name || "매장";
    $("#adminStoreEditorMeta").textContent = view ? states.name || "" : states.meta || "";
    sections().forEach(section => {
      section.toggleAttribute("data-shut", section !== home(view));
      section.querySelectorAll("[data-part]").forEach(part => part.toggleAttribute("data-shut", !part.dataset.part.split(" ").includes(view)));
    });
  }

  function open(key){
    const panel = $("#adminStoreEditor .admin-editor-panel"), from = view;
    if(!from) top = panel.scrollTop;
    if(from !== key) leave(from);
    view = key;
    draw();
    panel.scrollTop = key ? 0 : top;
    (key ? $("#adminStoreEditorBack") : $(`#adminStoreEditorMenu [data-open="${from}"]`))?.focus({ preventScroll:true });
  }

  return Object.freeze({
    LABELS, open,
    reset(onLeave){ setup(); leave = onLeave || (() => {}); view = ""; states = {}; top = 0; },
    update(next){ setup(); states = { ...states, ...next }; draw(); }
  });
})();
