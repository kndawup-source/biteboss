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

  function mount(root, { client, storeId, onState }){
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
      onState?.(Boolean(profile?.intro || profile?.keywords?.length || on.size));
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
      say("저장했습니다.");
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

  // Busy times: five parts of the day, each quiet, normal or busy.
  const BUSY_PARTS = Object.freeze([["아침",6,11],["점심",11,14],["오후",14,17],["저녁",17,21],["밤",21,26]].map(([label, from, to]) => Object.freeze({ label, from, to })));
  const BUSY_LEVELS = ["여유","보통","혼잡"];
  const busyPartOf = hour => BUSY_PARTS.findIndex(part => (hour >= part.from && hour < part.to) || hour + 24 < part.to);

  function busyHours(parts){
    // Every busy hour is equally long: a shorter bar must never stand for a busier time.
    return Array.from({ length:24 }, (_, hour) => { const at = busyPartOf(hour); return at < 0 ? 0 : [24, 58, 100][parts[at]]; });
  }

  // Twenty-four bars with the present hour in red, whether the store is open or not.
  function busyChart(levels){
    const hour = Number(new Intl.DateTimeFormat("en-GB", { hour:"2-digit", hourCycle:"h23", timeZone:"Asia/Seoul" }).format(new Date()));
    return `<div class="store-busy-chart" role="img" aria-label="시간대별 혼잡도, 지금 ${hour}시">
        <div class="store-busy-bars">${levels.map((value, at) => `<i${at === hour ? ' class="is-now"' : ""} style="--level:${value}"></i>`).join("")}</div>
        <div class="store-busy-hours"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div>
      </div>`;
  }

  function mountBusy(root, { client, storeId, onState }){
    if(!root || !client || !storeId || root.dataset.storeId === String(storeId)) return;
    root.dataset.storeId = String(storeId);
    const clock = hour => `${hour % 24}시`;
    root.innerHTML = `
      <form class="store-promo-form store-busy-form" novalidate>
        ${BUSY_PARTS.map((part, at) => `<div class="store-busy-row" role="radiogroup" aria-label="${part.label}"><span><b>${part.label}</b><small>${clock(part.from)}–${clock(part.to)}</small></span><div>${BUSY_LEVELS.map((label, level) => `<label><input type="radio" name="busy-${at}" value="${level}"/><span>${label}</span></label>`).join("")}</div></div>`).join("")}
        <div class="store-busy-bars" aria-hidden="true" hidden></div>
        <div class="store-busy-actions"><button class="primary-btn" type="submit">저장</button><button class="secondary-btn" data-busy="clear" type="button" hidden>지우기</button></div>
        <p class="asset-status" data-promo="status" role="status" aria-live="polite"></p>
      </form>`;
    const form = root.querySelector("form"), bars = root.querySelector(".store-busy-bars"), clear = root.querySelector('[data-busy="clear"]');
    const say = text => { root.querySelector('[data-promo="status"]').textContent = text; };
    const current = () => root.contains(form);
    const chosen = () => BUSY_PARTS.map((_, at) => form.querySelector(`[name="busy-${at}"]:checked`)).map(input => input ? Number(input.value) : null);
    function paint(){
      const parts = chosen();
      bars.hidden = parts.includes(null);
      if(!bars.hidden) bars.innerHTML = busyHours(parts).map(value => `<i style="--level:${value}"></i>`).join("");
    }
    async function save(parts, done){
      const buttons = [...form.querySelectorAll("button")];
      if(buttons.some(button => button.disabled)) return;
      buttons.forEach(button => { button.disabled = true; });
      say("저장하는 중입니다.");
      let result;
      try{ result = await client.rpc("biteboss_store_busy_save_v1032", { p_store_id:storeId, p_parts:parts }); }
      catch(error){ result = { error }; }
      buttons.forEach(button => { button.disabled = false; });
      if(!current()) return;
      if(result.error || !result.data?.ok) return say(ERRORS[result.data?.error] || "저장하지 못했습니다. 잠시 후 다시 시도하세요.");
      clear.hidden = !parts.length;
      onState?.(Boolean(parts.length));
      if(!parts.length) form.reset();
      paint();
      say(done);
    }
    form.addEventListener("change", paint);
    form.addEventListener("submit", event => {
      event.preventDefault();
      const parts = chosen();
      if(parts.includes(null)) return say(`${BUSY_PARTS.filter((_, at) => parts[at] === null).map(part => part.label).join(", ")}도 골라 주세요.`);
      void save(parts, "저장했습니다.");
    });
    clear.addEventListener("click", () => void save([], "지웠습니다."));
    form.inert = true;
    Promise.resolve(client.rpc("biteboss_store_busy_v1032", { p_store_id:storeId })).then(({ data, error }) => {
      if(!current()) return;
      if(error) throw error;
      if(data?.scope === "owner" && data.parts?.length === BUSY_PARTS.length){
        data.parts.forEach((level, at) => { const input = form.querySelector(`[name="busy-${at}"][value="${level}"]`); if(input) input.checked = true; });
        clear.hidden = false;
      }
      paint();
      onState?.(!clear.hidden);
      form.inert = false;
    }).catch(() => { if(current()){ delete root.dataset.storeId; say("불러오지 못했습니다. 잠시 후 다시 열어 주세요."); } });
  }

  window.BiteBossStoreProfile = Object.freeze({ FACILITIES, mount, mountBusy, BUSY_PARTS, busyHours, busyPartOf, busyChart });
})();
