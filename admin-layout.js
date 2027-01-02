/* 모든 앱이 함께 쓰는 어드민 틀. 메뉴는 admin-app.config.js에서만 바꿉니다. */
(() => {
  "use strict";
  // 공통 메뉴의 이름과 순서는 앱마다 같아야 하므로 여기에서 고정합니다.
  const HEAD = [
    { id:"overview", label:"현황", pages:[{ id:"dashboard", label:"서비스 현황" }, { id:"issues", label:"확인할 일" }] },
    { id:"members", label:"회원", pages:[{ id:"users", label:"회원 관리" }] },
    { id:"content", label:"콘텐츠", pages:[{ id:"news", label:"소식" }, { id:"comments", label:"댓글·신고" }] }
  ];
  const TAIL = [
    { id:"settings", label:"설정", pages:[{ id:"brand", label:"브랜드·회사 정보" }, { id:"assets", label:"화면 설정" }, { id:"maintenance", label:"유지보수" }] }
  ];

  function buildGroups(app){
    const enabled = app?.common || {};
    const pick = groups => groups
      .map(group => ({ ...group, pages:group.pages.filter(page => enabled[page.id] !== false) }))
      .filter(group => group.pages.length);
    const modules = (Array.isArray(app?.modules) ? app.modules : [])
      .filter(group => group?.id && Array.isArray(group.pages) && group.pages.length)
      .map(group => ({ ...group, appOnly:true }));
    // 앱에만 있는 설정 화면은 공통 설정 묶음의 유지보수 앞에 넣는다.
    const extra = Array.isArray(app?.settings) ? app.settings : [];
    const tail = pick(TAIL).map(group => ({ ...group, pages:[...group.pages.filter(page => page.id !== "maintenance"), ...extra, ...group.pages.filter(page => page.id === "maintenance")] }));
    const groups = [...pick(HEAD), ...modules, ...tail];
    const seen = new Set();
    for(const page of groups.flatMap(group => group.pages)){
      if(seen.has(page.id)) throw new Error(`ADMIN_PAGE_DUPLICATED:${page.id}`);
      seen.add(page.id);
    }
    return groups;
  }

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(text) node.textContent = text;
    return node;
  };

  function render(root, app, groups){
    root.querySelector("[data-admin-app-name]").textContent = app.name;
    const primary = root.querySelector(".admin-primary-nav");
    const secondary = root.querySelector(".admin-secondary-nav");
    const actions = root.querySelector(".admin-side-actions");
    groups.forEach((group, index) => {
      const tab = make("button", `admin-primary-nav-btn${index ? "" : " active"}`);
      tab.type = "button";
      tab.dataset.adminGroup = group.id;
      tab.dataset.adminDefault = group.pages[0].id;
      tab.appendChild(make("span", "", group.label));
      primary.appendChild(tab);

      // 왼쪽 메뉴는 묶음만 보이고, 고른 묶음만 펼쳐진다.
      const label = make("button", `admin-nav-label${index ? "" : " active"}${group.pages.length > 1 ? "" : " is-single"}`, group.label);
      label.type = "button";
      label.dataset.adminLabel = group.id;
      label.setAttribute("aria-expanded", String(!index));
      secondary.appendChild(label);
      group.pages.forEach((page, order) => {
        const button = make("button", `admin-section-nav${index ? " hidden" : order ? "" : " active"}`, page.label);
        button.type = "button";
        button.dataset.admin = page.id;
        button.dataset.adminGroup = group.id;
        if(group.pages.length < 2) button.classList.add("is-single");
        secondary.appendChild(button);
      });
    });
    (Array.isArray(app.links) ? app.links : []).slice().reverse().forEach(item => {
      const link = make("a", "admin-side-link", item.label);
      link.href = item.href;
      if(item.superAdminOnly) link.setAttribute("data-super-admin-only", "");
      actions.prepend(link);
    });
  }

  const app = window.ADMIN_APP || { name:"관리자", common:{}, modules:[] };
  const groups = buildGroups(app);
  const root = typeof document === "undefined" ? null : document.getElementById("adminApp");
  if(root) render(root, app, groups);
  window.AdminLayout = Object.freeze({
    buildGroups,
    groups:Object.freeze(Object.fromEntries(groups.map(group => [group.id, group.pages.map(page => page.id)])))
  });
})();
