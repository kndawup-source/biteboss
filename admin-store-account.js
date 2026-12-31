/* 어드민 > 매장 수정 > 매장 계정: 사장님이 쓰는 ID를 만들고 비밀번호를 새로 발급한다. */
(() => {
  "use strict";
  const LOGIN_URL = "https://biteboss.dasaft.com/store-admin.html";
  const ERRORS = {
    INVALID_USERNAME:"ID는 영문 소문자와 숫자로 3자 이상 적어 주세요.",
    USERNAME_TAKEN:"이미 쓰고 있는 ID입니다. 다른 ID를 적어 주세요.",
    STORE_NOT_PARTNERED:"제휴 매장만 계정을 만들 수 있습니다.",
    STORE_INACTIVE:"비활성화된 매장입니다.",
    NOT_AUTHORIZED:"최고 관리자만 할 수 있습니다."
  };
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if(className) node.className = className;
    if(text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label, className) => { const node = make("button", className, label); node.type = "button"; return node; };
  let run = 0;

  async function mount(root, { rpc, storeId, storeName }){
    if(!root) return;
    const turn = ++run, live = () => turn === run;
    root.replaceChildren(make("p", "store-account-note", "불러오는 중…"));
    let result;
    try{ result = await rpc("biteboss_admin_store_account_v1056", { p_store_id:storeId }); }catch(error){ result = { error }; }
    if(!live()) return;
    if(result.error || !result.data?.ok){
      console.warn("Admin store account:", result.error || result.data);
      root.replaceChildren(make("p", "store-account-note", ERRORS[result.data?.error] || "불러오지 못했습니다. 1.0.56 SQL을 실행했는지 확인해 주세요."));
      return;
    }

    const status = make("p", "store-account-note");
    status.setAttribute("role", "status");
    async function issue(trigger, username){
      if(trigger.disabled) return;
      trigger.disabled = true; status.textContent = "처리하는 중…";
      let response;
      try{ response = await rpc("biteboss_admin_store_account_issue_v1056", { p_store_id:storeId, p_username:username }); }catch(error){ response = { error }; }
      if(!live()) return;
      trigger.disabled = false;
      if(response.error || !response.data?.ok){
        console.warn("Admin store account:", response.error || response.data);
        status.textContent = ERRORS[response.data?.error] || "처리하지 못했습니다. 잠시 후 다시 시도해 주세요.";
        return;
      }
      done(response.data);
    }

    // 비밀번호는 저장하지 않으므로 지금 한 번만 보여 준다.
    function done({ username, pin }){
      const list = make("dl", "store-account-issued"), actions = make("div", "store-account-actions");
      [["ID", username], ["비밀번호", pin]].forEach(([label, value]) => { const row = make("div"); row.append(make("dt", "", label), make("dd", "", value)); list.append(row); });
      const copy = button("복사", "primary-btn"), open = make("a", "secondary-btn", "로그인 화면");
      copy.addEventListener("click", async () => {
        try{ await navigator.clipboard.writeText(`${storeName} 매장 관리자\n${LOGIN_URL}\nID: ${username}\n비밀번호: ${pin}\n처음 로그인할 때 새 비밀번호를 정합니다.`); copy.textContent = "복사됨"; }
        catch{ status.textContent = "복사하지 못했습니다. 직접 적어 주세요."; }
      });
      open.href = "./store-admin.html"; open.target = "_blank"; open.rel = "noopener";
      actions.append(copy, open);
      status.textContent = "비밀번호는 지금만 보입니다. 복사해서 사장님께 전달해 주세요. 사장님이 처음 로그인할 때 새 비밀번호를 정합니다.";
      root.replaceChildren(list, actions, status);
    }

    const account = result.data.account;
    if(account){
      const list = make("dl", "store-account-issued"), row = make("div"), reset = button("새 비밀번호 발급", "secondary-btn");
      row.append(make("dt", "", "ID"), make("dd", "", account.username)); list.append(row);
      reset.addEventListener("click", async () => {
        if(await window.BiteBossDialog.confirm(`${storeName}의 비밀번호를 새로 발급할까요?\n지금 비밀번호는 쓸 수 없게 되고, 로그인한 기기에서 모두 로그아웃됩니다.`)) await issue(reset, null);
      });
      root.replaceChildren(list, reset, status);
      return;
    }
    const form = make("form", "store-account-form"), label = make("label", "", "사용할 ID"), input = make("input", "input"), create = make("button", "primary-btn", "계정 만들기");
    input.name = "store_username"; input.maxLength = 32; input.placeholder = "영문 소문자, 숫자"; input.autocomplete = "off"; input.spellcheck = false; input.setAttribute("autocapitalize", "none");
    create.type = "submit"; label.append(input); form.append(label, create);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const username = input.value.trim().toLowerCase();
      if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)){ status.textContent = ERRORS.INVALID_USERNAME; return; }
      void issue(create, username);
    });
    status.textContent = "아직 계정이 없습니다. ID를 정하면 비밀번호가 만들어집니다.";
    root.replaceChildren(form, status);
  }

  window.AdminStoreAccount = Object.freeze({ mount, close(){ run += 1; } });
})();
