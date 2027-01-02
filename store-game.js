/* 점령 대기 게임의 그림. 어드민과 매장 관리자가 함께 쓰고, PRO 매장의 사장님이 직접 정하는 화면도 여기에 있다. */
window.BiteBossStoreGame = (() => {
  "use strict";
  const SIDE = 360, WIDE = { wide:[700, 100], bowl:[500, 200] }, BUCKET = "biteboss-store-images";
  const KEYS = ["wait_game_enabled", "wait_game_kind", "wait_game_character", "wait_game_bonus", "wait_game_bomb", "wait_game_art", "wait_game_stores"];
  const ERRORS = { PRO_REQUIRED:"PRO 매장에서 쓸 수 있습니다.", NOT_AUTHORIZED:"다시 로그인해 주세요.", INVALID_IMAGE:"이미지를 다시 선택해 주세요." };
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" }[c]));
  let run = 0;

  const encode = canvas => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("IMAGE_ENCODE_FAILED")), "image/png"));
  const sheet = (width, height) => { const canvas = Object.assign(document.createElement("canvas"), { width, height }), brush = canvas.getContext("2d", { willReadFrequently:true }); brush.imageSmoothingQuality = "high"; return { canvas, brush }; };

  // Layers, plates and obstacles keep their own outline: clear edges go, and wide ones fill their frame.
  // A photo with no clear edge answers null for an obstacle, which then becomes a coin like the others.
  function trimmed(image, shape){
    const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight)), w = Math.max(1, Math.round(image.naturalWidth * scale)), h = Math.max(1, Math.round(image.naturalHeight * scale));
    const { canvas, brush } = sheet(w, h);
    brush.drawImage(image, 0, 0, w, h);
    const alpha = brush.getImageData(0, 0, w, h).data;
    let left = w, top = h, right = -1, bottom = -1, clear = false;
    for(let y = 0; y < h; y += 1) for(let x = 0; x < w; x += 1){
      if(alpha[(y * w + x) * 4 + 3] < 24){ clear = true; continue; }
      if(x < left) left = x; if(x > right) right = x; if(y < top) top = y; if(y > bottom) bottom = y;
    }
    if(right < 0) throw new Error("IMAGE_EMPTY");
    const cw = right - left + 1, ch = bottom - top + 1, frame = WIDE[shape];
    if(!frame){
      if(!clear) return null;
      const fit = Math.min(1, SIDE / Math.max(cw, ch)), out = sheet(Math.max(1, Math.round(cw * fit)), Math.max(1, Math.round(ch * fit)));
      out.brush.drawImage(canvas, left, top, cw, ch, 0, 0, out.canvas.width, out.canvas.height);
      return out.canvas;
    }
    const [fw, fh] = frame, out = sheet(fw, fh), near = cw / ch > fw / fh * .45;
    if(!clear){ out.brush.beginPath(); if(shape === "bowl"){ out.brush.ellipse(fw / 2, 0, fw / 2, fh, 0, 0, Math.PI); }else out.brush.roundRect(0, 0, fw, fh, 34); out.brush.clip(); }
    // Close to the frame it is stretched to fill it; a tall picture is cut instead.
    if(clear && near) out.brush.drawImage(canvas, left, top, cw, ch, 0, 0, fw, fh);
    else{ const cover = fw / cw, tall = ch * cover; out.brush.drawImage(canvas, left, top, cw, ch, 0, (fh - Math.max(fh, tall)) / 2, fw, Math.max(fh, tall)); }
    return out.canvas;
  }

  // A photo without a clear background would sit in the game as a square, so it becomes a round coin.
  async function pictureBlob(file, shape = ""){
    const url = URL.createObjectURL(file);
    try{
      const image = new Image();
      await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
      if(shape){ const cut = trimmed(image, shape); if(cut) return await encode(cut); }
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
      return await encode(canvas);
    }finally{ URL.revokeObjectURL(url); }
  }

  const bar = (a, b, radius) => `<svg viewBox="0 0 60 24"><defs><linearGradient id="gameBar${a.slice(1)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect x="2" y="5" width="56" height="13" rx="${radius}" fill="url(#gameBar${a.slice(1)})"/></svg>`;
  const DRAWN = {
    bonus:`<span class="is-red">${window.BiteBossWaitGame.CROWN}</span>`, bomb:window.BiteBossWaitGame.BOMB,
    bun:bar("#f3bd70", "#bf752c", 5), layer1:bar("#8a5238", "#4a2617", 6), layer2:bar("#ffdc7c", "#eda92f", 3), layer3:bar("#f2686b", "#bb2a32", 5), layer4:bar("#f3bd71", "#bf752c", 4),
    plate:'<svg viewBox="0 0 60 24"><path d="M3 6a27 4 0 0 0 54 0c-2 9-14 13-27 13S5 15 3 6z" fill="#b9b9c2"/><ellipse cx="30" cy="6" rx="27" ry="4" fill="#1a1a1f" stroke="#fff" stroke-width="1.5"/></svg>',
    obstacle:'<svg viewBox="0 0 24 24" fill="#d6d6dc"><path d="M8 2h1.6v6h1.6V2h1.6v6h1.6V2H16v7.500a3.600 3.600 0 0 1-2.800 3.500V22h-2.400v-9A3.600 3.600 0 0 1 8 9.500z"/></svg>',
    back:'<svg viewBox="0 0 24 24" fill="#8b8b95"><circle cx="12" cy="5" r="1.400"/><path d="M3.500 16.500a8.500 9.500 0 0 1 17 0z"/><rect x="2" y="17.300" width="20" height="2" rx="1"/></svg>'
  };
  const markup = (name, value) => /^(https:|blob:)/.test(value) ? `<img src="${escape(value)}" alt="">` : value ? escape(value) : DRAWN[name] || window.BiteBossWaitGame.CROWN;

  // The picture tiles of one game at a time. Choices for the other games are kept until they are saved.
  function pictures(root, { shared = () => ({}), changed = () => {}, failed = () => {} } = {}){
    const games = window.BiteBossWaitGame;
    let saved = {}, drafts = {}, kind = "", turn = 0;
    const own = name => drafts[kind]?.[name]?.url || saved[kind]?.[name] || "";
    const names = () => (games.SLOTS[kind] || []).map(([name]) => name);
    const now = () => Object.fromEntries(names().map(name => [name, own(name) || shared(kind)?.[name] || ""]).filter(([, value]) => value));
    const forget = (game, name) => { const draft = drafts[game]?.[name]; if(draft){ URL.revokeObjectURL(draft.url); delete drafts[game][name]; } };
    function paint(){
      const look = now(), slots = games.SLOTS[kind] || [];
      root.hidden = !slots.length;
      root.dataset.count = slots.length;
      root.innerHTML = slots.map(([name, label, help, shape]) => `<div class="game-art${shape === "wide" || shape === "bowl" ? " is-wide" : ""}" role="group" aria-label="${label} 이미지" data-art="${name}"><strong>${label}</strong><label><span class="guide-mark-preview" aria-hidden="true">${markup(name, look[name] || "")}</span><small>${help}</small><span class="secondary-btn">${own(name) ? "변경" : "선택"}</span><input type="file" accept="image/png,image/jpeg,image/webp" aria-label="${label} 이미지 선택"></label>${own(name) ? '<button class="text-btn" type="button">기본으로</button>' : ""}</div>`).join("") + (slots.length ? `<p class="game-art-tip">${games.TIPS[kind]}</p>` : "");
    }
    root.addEventListener("change", async event => {
      const input = event.target, file = input.files?.[0], name = input.closest("[data-art]")?.dataset.art, game = kind, mine = turn;
      if(!file || !name) return;
      try{
        const blob = await pictureBlob(file, games.SLOTS[game].find(slot => slot[0] === name)[3]);
        if(mine !== turn) return;
        forget(game, name); (drafts[game] ||= {})[name] = { blob, url:URL.createObjectURL(blob) };
      }catch{ failed(); }
      if(kind === game){ paint(); changed(); }
    });
    root.addEventListener("click", event => {
      const button = event.target.closest("button"), name = button?.closest("[data-art]")?.dataset.art;
      if(!name) return;
      forget(kind, name); if(saved[kind]) delete saved[kind][name];
      paint(); changed();
      root.querySelector(`[data-art="${name}"] input`)?.focus();
    });
    return {
      set(next){ turn += 1; Object.keys(drafts).forEach(game => Object.keys(drafts[game]).forEach(name => forget(game, name))); drafts = {}; saved = JSON.parse(JSON.stringify(next || {})); paint(); },
      show(next){ kind = next || ""; paint(); },
      now,
      // The sets to save. Chosen pictures are sent first; an empty set is left out.
      async commit(send){
        const next = JSON.parse(JSON.stringify(saved));
        for(const [game, set] of Object.entries(drafts)) for(const [name, { blob }] of Object.entries(set)) (next[game] ||= {})[name] = await send(blob, name);
        return Object.fromEntries(Object.entries(next).filter(([, set]) => Object.keys(set).length));
      }
    };
  }
  const options = (kind, chosen = "") => `<option value="">기본 게임 (${window.BiteBossWaitGame.LABELS[kind]})</option>${Object.entries(window.BiteBossWaitGame.LABELS).map(([key, label]) => `<option value="${key}"${key === chosen ? " selected" : ""}>${label}</option>`).join("")}<option value="off"${chosen === "off" ? " selected" : ""}>게임 없음</option>`;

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

    root.innerHTML = `<form class="store-game-form" novalidate><label>게임<select class="input" name="game">${options(games.sharedKind(config), all?.[String(storeId)]?.game || "")}</select></label>
      <div class="game-art-row"></div>
      <div class="store-action-row"><button class="primary-btn" type="submit"${pro ? "" : " disabled"}>${pro ? "저장" : "PRO 전용"}</button><button class="secondary-btn" type="button" data-try>해보기</button></div>
      <p class="inline-status" role="status"></p></form>
      <div class="wait-game-demo" hidden><div class="wait-game-demo-head"><strong></strong><b class="wait-game-points"></b></div><div class="wait-game" hidden></div></div>`;
    const form = root.querySelector("form"), demo = root.querySelector(".wait-game-demo"), say = text => { root.querySelector(".inline-status").textContent = text || ""; };
    const chosen = () => { const value = form.elements.game.value; return value === "off" ? "" : value || games.sharedKind(config); };
    const everyone = games.sharedArt(config);
    const tiles = pictures(root.querySelector(".game-art-row"), { shared:kind => everyone[kind], changed:() => { say(""); if(!demo.hidden) play(); }, failed:() => say("이미지를 읽지 못했습니다. 다른 파일을 선택해 주세요.") });
    function play(){
      const kind = chosen();
      demo.hidden = !kind;
      if(!kind){ games.stop(); say("게임 없음으로 선택되어 있습니다."); return; }
      demo.querySelector("strong").textContent = games.LABELS[kind];
      games.start(demo.querySelector(".wait-game"), { kind, pictures:tiles.now() });
    }
    tiles.set(games.storeArt(config, storeId)); tiles.show(chosen());
    form.elements.game.addEventListener("change", () => { say(""); tiles.show(chosen()); if(!demo.hidden) play(); });
    root.querySelector("[data-try]").addEventListener("click", play);

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if(!pro) return;
      const button = form.querySelector("[type=submit]"), bucket = client.storage.from(BUCKET), added = [];
      button.disabled = true; say("저장 중…");
      try{
        const next = await tiles.commit(async blob => {
          const path = `${storeId}/game-${crypto.randomUUID()}.png`, upload = await bucket.upload(path, blob, { contentType:"image/png", cacheControl:"86400" });
          if(upload.error) throw upload.error;
          added.push(path);
          return bucket.getPublicUrl(path).data.publicUrl;
        });
        const { data:answer, error:failed } = await client.rpc("biteboss_store_game_save_v1113", { p_store_id:storeId, p_game:form.elements.game.value, p_art:next });
        if(failed) throw failed;
        if(!answer?.ok){ if(added.length) await bucket.remove(added); if(live()) say(ERRORS[answer?.error] || "저장하지 못했습니다."); return; }
        if(!live()) return;
        tiles.set(next); if(!demo.hidden) play(); say("저장되었습니다.");
      }catch(error){
        console.error("BiteBoss store game:", error);
        if(added.length) await bucket.remove(added).catch(() => {});
        if(live()) say("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      }finally{ button.disabled = false; }
    });
  }
  function close(){ run += 1; window.BiteBossWaitGame.stop(); }
  return Object.freeze({ pictures, options, mount, close });
})();
