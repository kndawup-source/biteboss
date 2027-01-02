/* 점령 대기 게임의 그림. 어드민과 매장 관리자가 함께 쓰고, PRO 매장의 사장님이 직접 정하는 화면도 여기에 있다. */
window.BiteBossStoreGame = (() => {
  "use strict";
  const SIDE = 360, BUCKET = "biteboss-store-images";
  const KEYS = ["wait_game_enabled", "wait_game_kind", "wait_game_character", "wait_game_bonus", "wait_game_bomb", "wait_game_stores"];
  const PARTS = [["character", "캐릭터", "모든 게임"], ["bonus", "보너스", "3점"], ["bomb", "폭탄", "피할 것"]];
  const ERRORS = { PRO_REQUIRED:"PRO 매장에서 쓸 수 있습니다.", NOT_AUTHORIZED:"다시 로그인해 주세요.", INVALID_IMAGE:"이미지를 다시 선택해 주세요." };
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" }[c]));
  let run = 0;

  // A photo without a clear background would sit in the game as a square, so it becomes a round coin.
  async function pictureBlob(file){
    const url = URL.createObjectURL(file);
    try{
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
      const canvas = Object.assign(document.createElement("canvas"), { width:SIDE, height:SIDE }), brush = canvas.getContext("2d", { willReadFrequently:true });
      const place = scale => { const w = image.naturalWidth * scale, h = image.naturalHeight * scale; brush.drawImage(image, (SIDE - w) / 2, (SIDE - h) / 2, w, h); };
      const fit = Math.min(SIDE / image.naturalWidth, SIDE / image.naturalHeight), cover = Math.max(SIDE / image.naturalWidth, SIDE / image.naturalHeight);
      brush.imageSmoothingQuality = "high";
      place(cover);
      const corners = [[0, 0], [SIDE - 1, 0], [0, SIDE - 1], [SIDE - 1, SIDE - 1]].map(([x, y]) => brush.getImageData(x, y, 1, 1).data);
      brush.clearRect(0, 0, SIDE, SIDE);
      if(corners.some(pixel => pixel[3] < 250)) place(fit);
      else{
        const [r, g, b] = corners[0], ratio = image.naturalWidth / image.naturalHeight, long = Math.max(ratio, 1 / ratio) > 1.3, middle = SIDE / 2;
        brush.save();
        brush.beginPath(); brush.arc(middle, middle, middle, 0, Math.PI * 2); brush.clip();
        brush.fillStyle = `rgb(${r},${g},${b})`; brush.fillRect(0, 0, SIDE, SIDE);
        place(long ? fit * .84 : cover);
        brush.restore();
        brush.strokeStyle = "#fff"; brush.lineWidth = 14; brush.beginPath(); brush.arc(middle, middle, middle - 7, 0, Math.PI * 2); brush.stroke();
      }
      return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("IMAGE_ENCODE_FAILED")), "image/png"));
    }finally{ URL.revokeObjectURL(url); }
  }

  // The owner's own screen. Everyone may try it out; saving needs PRO, and the server checks that again.
  async function mount(root, { client, storeId, pro }){
    if(!root) return;
    const turn = ++run, games = window.BiteBossWaitGame, live = () => turn === run;
    games.stop();
    root.innerHTML = '<p class="inline-status">불러오는 중…</p>';
    const { data, error } = await client.from("biteboss_app_config").select("key,value").in("key", KEYS);
    if(!live()) return;
    if(error){ root.innerHTML = '<p class="inline-status">불러오지 못했습니다. 잠시 후 다시 열어 주세요.</p>'; return; }
    const config = Object.fromEntries((data || []).map(row => [row.key, row.value]));
    let all = config.wait_game_stores;
    if(typeof all === "string"){ try{ all = JSON.parse(all); }catch{ all = null; } }
    const saved = { game:"", character:"", bonus:"", bomb:"", ...all?.[String(storeId)] }, draft = {};

    root.innerHTML = `<form class="store-game-form" novalidate><label>게임<select class="input" name="game"><option value="">기본 게임</option>${Object.entries(games.LABELS).map(([key, label]) => `<option value="${key}">${label}</option>`).join("")}<option value="off">게임 없음</option></select></label>
      <div class="game-art-row">${PARTS.map(([name, label, help]) => `<div class="game-art is-art" role="group" aria-label="${label} 이미지" data-art="${name}"><strong>${label}</strong><span class="guide-mark-preview" aria-hidden="true"></span><small>${help}</small><label class="secondary-btn">선택<input type="file" accept="image/png,image/jpeg,image/webp" aria-label="${label} 이미지 선택"></label><button class="text-btn" type="button">기본으로</button></div>`).join("")}</div>
      <div class="store-action-row"><button class="primary-btn" type="submit"${pro ? "" : " disabled"}>${pro ? "저장" : "PRO 전용"}</button><button class="secondary-btn" type="button" data-try>해보기</button></div>
      <p class="inline-status" role="status"></p></form>
      <div class="wait-game-demo" hidden><div class="wait-game-demo-head"><strong></strong><b class="wait-game-points"></b></div><div class="wait-game" hidden></div></div>`;
    const form = root.querySelector("form"), demo = root.querySelector(".wait-game-demo"), say = text => { root.querySelector(".inline-status").textContent = text || ""; };
    form.elements.game.value = saved.game;

    const shown = () => Object.fromEntries(PARTS.map(([name]) => [name, draft[name]?.url || saved[name]]));
    const art = () => games.art({ ...config, wait_game_stores:{ store:shown() } }, "store");
    function paint(){
      const now = art();
      PARTS.forEach(([name]) => {
        const box = root.querySelector(`[data-art="${name}"] span`), value = now[name];
        box.innerHTML = /^(https:|blob:)/.test(value) ? `<img src="${escape(value)}" alt="">` : value ? escape(value) : name === "bomb" ? games.BOMB : name === "bonus" ? `<span class="is-red">${games.CROWN}</span>` : games.CROWN;
      });
    }
    function play(){
      const kind = games.pick({ wait_game_kind:config.wait_game_kind, wait_game_stores:{ store:{ game:form.elements.game.value } } }, "store");
      demo.hidden = !kind;
      if(!kind){ games.stop(); say("게임 없음으로 선택되어 있습니다."); return; }
      demo.querySelector("strong").textContent = games.LABELS[kind];
      games.start(demo.querySelector(".wait-game"), { kind, ...art() });
    }
    const forget = name => { if(draft[name]?.url) URL.revokeObjectURL(draft[name].url); delete draft[name]; };

    PARTS.forEach(([name]) => {
      const box = root.querySelector(`[data-art="${name}"]`), input = box.querySelector("input");
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if(!file) return;
        try{
          const blob = await pictureBlob(file);
          if(!live()) return;
          forget(name); draft[name] = { blob, url:URL.createObjectURL(blob) }; say("");
        }catch{ say("이미지를 읽지 못했습니다. 다른 파일을 선택해 주세요."); }
        input.value = ""; paint(); if(!demo.hidden) play();
      });
      box.querySelector("button").addEventListener("click", () => { forget(name); saved[name] = ""; paint(); if(!demo.hidden) play(); });
    });
    form.elements.game.addEventListener("change", () => { if(!demo.hidden) play(); });
    root.querySelector("[data-try]").addEventListener("click", play);

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if(!pro) return;
      const button = form.querySelector("[type=submit]"), bucket = client.storage.from(BUCKET), added = [], next = { ...saved, game:form.elements.game.value };
      button.disabled = true; say("저장 중…");
      try{
        for(const [name] of PARTS){
          if(!draft[name]) continue;
          const path = `${storeId}/game-${crypto.randomUUID()}.png`, upload = await bucket.upload(path, draft[name].blob, { contentType:"image/png", cacheControl:"86400" });
          if(upload.error) throw upload.error;
          added.push(path);
          next[name] = bucket.getPublicUrl(path).data.publicUrl;
        }
        const { data:answer, error:failed } = await client.rpc("biteboss_store_game_save_v119", { p_store_id:storeId, p_game:next.game, p_character:next.character, p_bonus:next.bonus, p_bomb:next.bomb });
        if(failed) throw failed;
        if(!answer?.ok){ if(added.length) await bucket.remove(added); if(live()) say(ERRORS[answer?.error] || "저장하지 못했습니다."); return; }
        if(!live()) return;
        PARTS.forEach(([name]) => forget(name));
        Object.assign(saved, next); paint(); say("저장되었습니다.");
      }catch(error){
        console.error("BiteBoss store game:", error);
        if(added.length) await bucket.remove(added).catch(() => {});
        if(live()) say("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }finally{ button.disabled = false; }
    });
    paint();
  }
  function close(){ run += 1; window.BiteBossWaitGame.stop(); }
  return Object.freeze({ pictureBlob, mount, close });
})();
