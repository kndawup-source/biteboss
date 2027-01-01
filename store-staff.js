/* 매장 관리자: 사장님이 스태프 계정을 만들고 지운다. 스태프는 혜택 확인만 할 수 있다. */
window.BiteBossStoreStaff = (() => {
  "use strict";
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" }[c]));
  const errors = {
    INVALID_NAME:"이름은 20자 안으로 입력해 주세요.", INVALID_USERNAME:"ID는 영문 소문자와 숫자 3자 이상입니다.", USERNAME_TAKEN:"이미 쓰고 있는 ID입니다.",
    STAFF_LIMIT:"스태프는 5명까지 만들 수 있습니다.", STORE_NOT_PARTNERED:"정식 제휴 매장만 만들 수 있습니다.", NOT_AUTHORIZED:"사장님 계정으로 다시 로그인해 주세요."
  };
  const day = value => { const at = new Date(value || ""); return Number.isFinite(at.getTime()) ? at.toLocaleDateString("ko-KR", { timeZone:"Asia/Seoul", month:"long", day:"numeric" }) : ""; };
  let run = 0;

  function mount(root, { client, storeId, onState }){
    if(!root) return;
    const turn = ++run;
    let items = [], limit = 5, busy = false;
    root.innerHTML = `<div data-staff="pin" role="status" aria-live="polite"></div><ul class="staff-list" data-staff="list"></ul>
      <form class="staff-form" data-staff="form" novalidate><input class="input" name="name" maxlength="20" placeholder="이름" aria-label="스태프 이름" autocomplete="off"><input class="input" name="username" maxlength="32" placeholder="로그인 ID" aria-label="스태프 로그인 ID" autocapitalize="none" autocomplete="off" spellcheck="false"><button class="primary-btn" type="submit">스태프 추가</button></form>
      <p class="inline-status" data-staff="status" role="status"></p>`;
    const part = name => root.querySelector(`[data-staff="${name}"]`), form = part("form");
    const say = text => { part("status").textContent = text || ""; };
    const live = () => turn === run;

    async function call(name, args){
      const { data, error } = await client.rpc(name, args);
      if(error) throw error;
      return data || {};
    }
    function draw(){
      part("list").innerHTML = items.map(item => `<li><div><strong>${escape(item.name)}</strong><span>${escape(item.username)} · ${item.waiting ? "첫 로그인 전" : item.last_seen_at ? `최근 접속 ${escape(day(item.last_seen_at))}` : "접속 기록 없음"}</span></div><button type="button" data-staff-reset="${escape(item.id)}">비밀번호 초기화</button><button type="button" data-staff-remove="${escape(item.id)}">삭제</button></li>`).join("");
      form.hidden = items.length >= limit;
      onState?.(items.length ? `${items.length}명` : "없음");
    }
    async function load(){
      try{
        const data = await call("biteboss_store_staff_list_v114", { p_store_id:storeId });
        if(!live()) return;
        if(!data.ok) throw new Error(data.error);
        items = data.items || []; limit = Number(data.limit) || 5;
        draw();
      }catch(error){
        if(!live()) return;
        console.warn("BiteBoss store staff:", error);
        form.hidden = true;
        onState?.("확인 불가");
        say("스태프를 불러오지 못했습니다.");
      }
    }
    // 임시 비밀번호는 서버에도 남지 않으므로 이 화면에서만 볼 수 있다.
    function showPin(data){
      part("pin").innerHTML = `<div class="staff-pin"><span>${escape(data.name)} · ${escape(data.username)}</span><strong>${escape(data.pin)}</strong><small>임시 비밀번호는 지금만 보입니다.</small><button class="secondary-btn" type="button" data-staff-copy>복사</button></div>`;
      part("pin").querySelector("[data-staff-copy]").addEventListener("click", async event => {
        const button = event.currentTarget;
        try{ await navigator.clipboard.writeText(`${location.origin}/store\nID ${data.username}\n임시 비밀번호 ${data.pin}`); button.textContent = "복사됨"; }
        catch{ button.textContent = "복사하지 못했습니다"; }
      });
    }
    async function act(task){
      if(busy) return;
      busy = true; root.classList.add("is-busy"); say("");
      try{ await task(); }
      catch(error){ console.error("BiteBoss store staff:", error); if(live()) say("처리하지 못했습니다. 잠시 후 다시 시도해 주세요."); }
      finally{ busy = false; root.classList.remove("is-busy"); }
    }
    const find = id => items.find(item => String(item.id) === id);

    form.addEventListener("submit", event => {
      event.preventDefault();
      const name = form.elements.name.value.trim(), username = form.elements.username.value.trim().toLowerCase();
      if(!name) return say("이름을 입력해 주세요.");
      if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) return say(errors.INVALID_USERNAME);
      void act(async () => {
        const data = await call("biteboss_store_staff_add_v114", { p_store_id:storeId, p_name:name, p_username:username });
        if(!live()) return;
        if(!data.ok) return say(errors[data.error] || "스태프를 추가하지 못했습니다.");
        form.reset(); showPin(data); await load();
      });
    });
    part("list").addEventListener("click", async event => {
      const reset = event.target.closest("[data-staff-reset]"), remove = event.target.closest("[data-staff-remove]");
      const person = find(reset?.dataset.staffReset || remove?.dataset.staffRemove || "");
      if(!person || busy) return;
      if(!await window.BiteBossDialog.confirm(reset ? `${person.name}님의 비밀번호를 초기화할까요?` : `${person.name}님의 계정을 삭제할까요? 바로 로그아웃됩니다.`)) return;
      void act(async () => {
        const data = await call(reset ? "biteboss_store_staff_reset_v114" : "biteboss_store_staff_remove_v114", { p_staff_id:person.id });
        if(!live()) return;
        if(!data.ok) return say(errors[data.error] || "처리하지 못했습니다.");
        if(reset) showPin(data); else part("pin").textContent = "";
        await load();
      });
    });
    void load();
  }
  return { mount };
})();
