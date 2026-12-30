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
  const LABELS = [["operator", "운영사"], ["representative", "대표"], ["business_number", "사업자등록번호"], ["mail_order_number", "통신판매업"], ["address", "주소"], ["phone", "전화"], ["email", "메일"]];

  function fill(company){
    document.querySelectorAll("[data-operator]").forEach(node => { if(company.operator) node.textContent = company.operator; });
    document.querySelectorAll("[data-company-value]").forEach(node => { const value = company[node.dataset.companyValue]; if(value) node.textContent = value; });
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
