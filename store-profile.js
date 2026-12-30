(() => {
  "use strict";

  // Store introduction, facilities and keywords. One label list and one editor
  // for the app, the store admin and the operator admin.
  const FACILITIES = Object.freeze({
    parking:"주차", valet:"발렛파킹", reserve:"예약", takeout:"포장", delivery:"배달", group:"단체석", room:"룸",
    outdoor:"야외 좌석", wifi:"와이파이", outlet:"콘센트", pet:"반려동물 동반", kids:"유아 의자", wheelchair:"휠체어 출입"
  });
  const ERRORS = {
    NOT_AUTHORIZED:"저장 권한이 없습니다. 다시 로그인해 주세요.",
    NOT_PARTNERED:"제휴 중인 매장만 사용할 수 있습니다.",
    INTRO_TOO_LONG:"매장 소개는 600자까지 쓸 수 있습니다.",
    INVALID_KEYWORDS:"키워드는 10자 이내로 6개까지 쓸 수 있습니다."
  };
  const splitKeywords = value => [...new Set(String(value || "").split(/[,\n#]/).map(item => item.trim()).filter(Boolean))];

  function mount(root, { client, storeId }){
    if(!root || !client || !storeId || root.dataset.storeId === String(storeId)) return;
    root.dataset.storeId = String(storeId);
    root.innerHTML = `
      <form class="store-promo-form store-profile-form" novalidate>
        <label>소개<textarea class="input" name="intro" rows="6" maxlength="600" placeholder="어떤 음식을 하는 곳인지, 무엇이 자랑인지 적어 주세요."></textarea><small><span data-profile="count">0</span>/600</small></label>
        <div class="store-promo-field"><span>편의시설</span><div class="store-profile-checks">${Object.entries(FACILITIES).map(([key, label]) => `<label><input type="checkbox" name="facility" value="${key}"/><span>${label}</span></label>`).join("")}</div></div>
        <label>키워드<input class="input" name="keywords" maxlength="80" placeholder="예: 피자, 파스타, 와인"/><small>쉼표로 나눠 6개까지 적을 수 있습니다.</small></label>
        <button class="primary-btn" type="submit">저장</button>
        <p class="asset-status" data-promo="status" role="status" aria-live="polite"></p>
      </form>`;
    const form = root.querySelector("form");
    const say = text => { root.querySelector('[data-promo="status"]').textContent = text; };
    const current = () => root.contains(form);
    const count = () => { root.querySelector('[data-profile="count"]').textContent = String(form.elements.intro.value.length); };
    const fail = error => /Could not find the function/i.test(String(error?.message || "")) || error?.code === "PGRST202"
      ? "아직 준비되지 않은 기능입니다. 운영자에게 문의하세요." : "연결하지 못했습니다. 잠시 후 다시 시도하세요.";
    function apply(profile){
      form.elements.intro.value = profile?.intro || "";
      form.elements.keywords.value = (profile?.keywords || []).join(", ");
      const on = new Set(profile?.facilities || []);
      form.querySelectorAll('[name="facility"]').forEach(input => { input.checked = on.has(input.value); });
      count();
    }
    form.elements.intro.addEventListener("input", count);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const keywords = splitKeywords(form.elements.keywords.value);
      if(keywords.length > 6 || keywords.some(item => item.length > 10)) return say(ERRORS.INVALID_KEYWORDS);
      const button = form.querySelector('[type="submit"]');
      if(button.disabled) return;
      button.disabled = true;
      say("저장하는 중입니다.");
      let result;
      try{
        result = await client.rpc("biteboss_store_profile_save_v109", {
          p_store_id:storeId, p_intro:form.elements.intro.value,
          p_facilities:[...form.querySelectorAll('[name="facility"]:checked')].map(input => input.value), p_keywords:keywords
        });
      }catch(error){ result = { error }; }
      button.disabled = false;
      if(!current()) return;
      if(result.error) return say(fail(result.error));
      if(!result.data?.ok) return say(ERRORS[result.data?.error] || "저장하지 못했습니다.");
      apply(result.data.profile);
      say("저장했습니다. 매장 상세에 표시됩니다.");
    });
    // Locked until loaded: saving over unread text could erase it.
    form.inert = true;
    Promise.resolve(client.rpc("biteboss_store_profile_v109", { p_store_id:storeId })).then(({ data, error }) => {
      if(!current()) return;
      if(error) throw error;
      apply(data);
      form.inert = false;
    }).catch(error => { if(current()){ delete root.dataset.storeId; say(fail(error)); } });
  }

  window.BiteBossStoreProfile = Object.freeze({ FACILITIES, mount });
})();
