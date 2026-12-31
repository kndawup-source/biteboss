/* Shared behaviour for the public information pages (kept external for CSP). */
(() => {
  "use strict";
  const returnToProfile = event => {
    event.preventDefault();
    if(document.referrer){
      try{
        const ref = new URL(document.referrer);
        if(ref.origin === location.origin){
          history.back();
          return;
        }
      }catch{}
    }
    location.href = "./index.html#profile";
  };
  document.querySelectorAll("[data-return-profile]").forEach(link => link.addEventListener("click", returnToProfile));

  const asked = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
  if(asked instanceof HTMLDetailsElement){ asked.open = true; asked.scrollIntoView({ block:"center" }); }

  // Business information is managed in the admin and served by /brand/company.json.
  const OFFICIAL = "https://biteboss.dasaft.com";
  const LABELS = [["operator", "상호"], ["representative", "대표"], ["business_number", "사업자등록번호"], ["address", "주소"], ["phone", "전화"], ["email", "이메일"], ["mail_order_number", "통신판매업"]];

  function fill(company){
    document.querySelectorAll("[data-operator]").forEach(node => { if(company.operator) node.textContent = company.operator; });
    document.querySelectorAll("[data-company-value]").forEach(node => { const value = company[node.dataset.companyValue]; if(value) node.textContent = value; });
    // A line without its value yet stays out of sight instead of showing a blank.
    document.querySelectorAll("[data-company-row]").forEach(node => { node.hidden = !company[node.dataset.companyRow]; });
    if(company.email) document.querySelectorAll("[data-contact-email]").forEach(node => {
      const subject = node.dataset.subject ? `?subject=${encodeURIComponent(node.dataset.subject)}` : "";
      node.href = `mailto:${company.email}${subject}`;
      if(!node.hasAttribute("data-keep-text")) node.textContent = company.email;
    });
    document.querySelectorAll("[data-company-info]").forEach(list => {
      list.replaceChildren(...LABELS.filter(([key]) => company[key]).map(([key, label]) => {
        const row = document.createElement("div"), term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = label; value.textContent = company[key]; row.append(term, value);
        return row;
      }));
    });
  }

  const onWeb = location.protocol === "https:" && location.hostname !== "localhost";
  fetch(`${onWeb ? "" : OFFICIAL}/brand/company.json`)
    .then(response => response.ok ? response.json() : null)
    .then(company => { if(company) fill(company); })
    .catch(() => {});
})();

/* 제휴 문의 양식: 앱에 로그인하지 않아도 남길 수 있다. */
(() => {
  "use strict";
  const form = document.getElementById("inquiryForm");
  if(!form) return;
  const status = document.getElementById("inquiryStatus");
  const button = form.querySelector("button");
  const say = text => { status.textContent = text; };

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if(new URLSearchParams(location.search).has("preview")) return say("미리보기에서는 문의를 보내지 않습니다.");
    const value = name => String(form.elements[name].value || "").trim();
    const contact = value("contact");
    if(!value("store")) return say("매장 이름을 적어 주세요.");
    if(!/\d[\d\s().+-]{6,}\d/.test(contact) && !/[^\s@]+@[^\s@]+\.[^\s@]+/.test(contact)) return say("전화번호나 이메일을 확인해 주세요.");
    if(!form.elements.agree.checked) return say("개인정보 이용에 동의해 주세요.");
    button.disabled = true;
    say("보내는 중…");
    const config = window.BITEBOSS_CONFIG || {};
    let result = null;
    try{
      const response = await fetch(`${config.supabaseUrl}/rest/v1/rpc/biteboss_partner_inquiry_v1027`, {
        method:"POST",
        headers:{ "Content-Type":"application/json", apikey:config.supabaseAnonKey },
        body:JSON.stringify({ p_store_name:value("store"), p_contact:contact, p_message:value("message") })
      });
      if(response.ok) result = await response.json();
    }catch{ /* 아래에서 이메일을 안내한다. */ }
    button.disabled = false;
    if(result?.ok){
      const done = document.createElement("p");
      done.className = "inquiry-done";
      done.textContent = "문의를 받았습니다. 남겨 주신 연락처로 답변드리겠습니다.";
      form.replaceWith(done);
      status.textContent = "";
      return;
    }
    say(result?.error === "INVALID_INPUT" ? "매장 이름과 연락처를 확인해 주세요." : "보내지 못했습니다. 아래 이메일로 문의해 주세요.");
  });
})();
