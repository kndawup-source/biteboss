/* 어드민 > 매장 > 제휴 안내: 안내 페이지의 문구와 요금제를 편집한다. */
(() => {
  "use strict";
  const Page = window.BiteBossPartnerPage;
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, className, handler, name) => {
    const node = make("button", className, label);
    node.type = "button";
    if(name) node.setAttribute("aria-label", name);
    node.addEventListener("click", handler);
    return node;
  };
  const copy = value => JSON.parse(JSON.stringify(value));

  function mount({ root, load, save }){
    let draft = Page.normalize(null), saved = "";
    const status = make("p", "brand-status");
    status.setAttribute("role", "status");
    const dirty = () => JSON.stringify(Page.normalize(draft)) !== saved;
    const changed = () => { status.textContent = dirty() ? "저장하지 않은 변경이 있습니다." : ""; };

    function text(label, target, key, max, { rows = 0, hint = "" } = {}){
      const wrap = make("label", rows ? "is-wide" : "", label), input = make(rows ? "textarea" : "input", "input");
      if(rows) input.rows = rows;
      input.maxLength = max; input.value = target[key]; input.autocomplete = "off";
      input.addEventListener("input", () => { target[key] = input.value; changed(); });
      wrap.append(input);
      if(hint) wrap.append(make("small", "", hint));
      return wrap;
    }
    function toggle(label, target, key){
      const wrap = make("label", "pp-toggle"), input = make("input");
      input.type = "checkbox"; input.checked = target[key];
      input.addEventListener("change", () => { target[key] = input.checked; changed(); });
      wrap.append(input, make("span", "", label));
      return wrap;
    }
    function icons(target){
      const wrap = make("label", "", "그림"), select = make("select", "input");
      Object.entries(Page.ICONS).forEach(([id, [name]]) => { const option = make("option", "", name); option.value = id; select.append(option); });
      select.value = target.icon;
      select.addEventListener("change", () => { target.icon = select.value; changed(); });
      wrap.append(select);
      return wrap;
    }
    function card(title, showKey, ...body){
      const node = make("section", "brand-card is-wide pp-card"), head = make("div", "pp-head");
      head.append(make("h3", "", title));
      if(showKey) head.append(toggle("표시", draft.show, showKey));
      node.append(head, ...body);
      return node;
    }
    const fields = (...nodes) => { const box = make("div", "brand-form"); box.append(...nodes); return box; };

    function movers(list, index, name){
      const box = make("div", "pp-movers");
      const shift = step => { const [item] = list.splice(index, 1); list.splice(index + step, 0, item); paint(); };
      const up = button("↑", "secondary-btn", () => shift(-1), `${name} 위로`), down = button("↓", "secondary-btn", () => shift(1), `${name} 아래로`);
      up.disabled = !index; down.disabled = index === list.length - 1;
      box.append(up, down, button("삭제", "secondary-btn danger-text", () => { list.splice(index, 1); paint(); }, `${name} 삭제`));
      return box;
    }
    const adder = (label, list, max, item) => { const node = button(label, "secondary-btn", () => { list.push(item()); paint(); }); node.disabled = list.length >= max; return node; };
    const trio = list => list.map((item, index) => { const row = make("div", "pp-trio"); row.append(make("b", "", String(index + 1)), icons(item), text("제목", item, "title", 14), text("설명", item, "text", 50)); return row; });

    function paint(){
      const table = make("div", "pp-rows");
      draft.rows.forEach((row, index) => {
        const line = make("div", "pp-row"), name = make("input", "input");
        name.maxLength = 24; name.value = row.label; name.placeholder = "기능 이름"; name.setAttribute("aria-label", `기능 ${index + 1}`);
        name.addEventListener("input", () => { row.label = name.value; changed(); });
        line.append(name, toggle("PARTNER", row, "partner"), toggle("PRO", row, "pro"), movers(draft.rows, index, row.label || "기능"));
        table.append(line);
      });
      const questions = draft.faq.map((item, index) => {
        const box = make("div", "pp-faq");
        box.append(text(`질문 ${index + 1}`, item, "q", 60), text("답변", item, "a", 400, { rows:3 }), movers(draft.faq, index, `질문 ${index + 1}`));
        return box;
      });
      root.querySelector(".pp-body").replaceChildren(
        card("첫 화면", "", fields(
          text("큰 문구", draft, "title", 40, { rows:2, hint:"줄을 바꾸면 화면에서도 줄이 바뀝니다." }),
          text("설명", draft, "text", 80, { rows:2 }),
          text("버튼", draft, "cta", 12)), toggle("앱 화면 예시 표시", draft.show, "demo")),
        card("이용 방법", "steps", fields(text("제목", draft, "steps_title", 20)), ...trio(draft.steps)),
        card("매장 혜택", "gains", fields(text("제목", draft, "gains_title", 20)), ...trio(draft.gains)),
        card("요금제", "plans", fields(text("제목", draft, "plans_title", 20)),
          fields(text("PARTNER 요금", draft, "price_partner", 30), text("PRO 요금", draft, "price_pro", 30)),
          table, adder("기능 추가", draft.rows, Page.MAX_ROWS, () => ({ label:"", partner:true, pro:true })),
          fields(text("표 아래 안내", draft, "note", 300, { rows:3 }))),
        card("자주 묻는 질문", "faq", fields(text("제목", draft, "faq_title", 20)), ...questions, adder("질문 추가", draft.faq, Page.MAX_FAQ, () => ({ q:"", a:"" }))),
        card("문의 양식", "", fields(text("제목", draft, "form_title", 20), text("설명", draft, "form_text", 80, { rows:2 }))));
      changed();
    }

    const body = make("div", "pp-body brand-grid"), bar = make("div", "pp-bar");
    const preview = button("미리보기", "secondary-btn", () => {
      try{ localStorage.setItem(Page.PREVIEW_KEY, JSON.stringify(Page.normalize(draft))); }catch{ status.textContent = "이 브라우저에서는 미리보기를 열 수 없습니다."; return; }
      window.open("./partners.html?preview=1", "biteboss-partner-preview");
    });
    const reset = button("기본 문구로", "secondary-btn", async () => {
      if(!await window.BiteBossDialog.confirm("모든 문구를 기본 문구로 되돌릴까요? 저장을 눌러야 실제 화면에 반영됩니다.")) return;
      draft = Page.normalize(null); paint();
    });
    const store = button("저장", "primary-btn", async () => {
      if(store.disabled) return;
      store.disabled = true; status.textContent = "저장하는 중…";
      const next = Page.normalize(draft);
      try{
        await save(next);
        saved = JSON.stringify(next); draft = copy(next); paint();
        status.textContent = "저장했습니다. 안내 페이지를 새로 열면 바로 보입니다.";
      }catch(error){
        console.warn("Admin partner page:", error);
        const message = String(error?.message || "");
        status.textContent = /[가-힣]/.test(message) ? message : `저장하지 못했습니다. (${message.slice(0, 100) || "알 수 없는 오류"})`;
      }finally{ store.disabled = false; }
    });
    bar.append(status, reset, preview, store);
    root.replaceChildren(body, bar);

    return Object.freeze({
      async refresh(){
        // 작성 중인 내용은 다른 메뉴를 다녀와도 지우지 않는다.
        if(saved && dirty()) return;
        draft = Page.normalize(await load());
        saved = JSON.stringify(draft);
        paint();
      }
    });
  }

  window.AdminPartnerPage = Object.freeze({ mount });
})();
