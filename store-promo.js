(() => {
  "use strict";

  // Store promotion shown on the capture and benefit screens. One editor for the store admin
  // and the operator admin; BiteBossStorePromo.fill() also draws the app card.
  const BUCKET = "biteboss-store-images";
  const SIZES = { banner:[1200,400], card:[600,600] };
  const ERRORS = {
    NOT_AUTHORIZED:"저장 권한이 없습니다. 다시 로그인해 주세요.",
    NOT_PARTNERED:"제휴 중인 매장만 사용할 수 있습니다.",
    IMAGE_REQUIRED:"배너 이미지를 선택하세요.",
    TITLE_REQUIRED:"카드 제목을 입력하세요.",
    INVALID_IMAGE:"이미지를 다시 선택하세요.",
    INVALID_INPUT:"글자 수와 입력 내용을 확인하세요."
  };

  function fill(node, promo){
    const banner = promo?.format === "banner";
    const image = String(promo?.image_url || "");
    const title = String(promo?.title || "").trim();
    const body = String(promo?.body || "").trim();
    node.replaceChildren();
    node.className = "";
    if(banner ? !image : !title) return false;
    node.className = `store-promo is-${banner ? "banner" : "card"}${image ? "" : " no-image"}`;
    if(image){
      const img = document.createElement("img");
      img.alt = banner ? "매장 홍보 배너" : "";
      img.addEventListener("error", () => {
        if(banner) (node.closest("[data-promo-slot]") || node).classList.add("hidden");
        else { img.remove(); node.classList.add("no-image"); }
      });
      img.src = image;
      node.append(img);
    }
    if(!banner){
      const copy = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = title;
      copy.append(strong);
      if(body){ const p = document.createElement("p"); p.textContent = body; copy.append(p); }
      node.append(copy);
    }
    return true;
  }

  async function crop(file, [width, height]){
    const url = URL.createObjectURL(file);
    try{
      const image = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("이미지를 읽지 못했습니다. JPG나 PNG 파일을 선택하세요."));
        el.src = url;
      });
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      context.fillStyle = "#fff"; context.fillRect(0, 0, width, height);
      const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      context.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("이미지를 변환하지 못했습니다.")), "image/jpeg", .88));
    }finally{ URL.revokeObjectURL(url); }
  }

  const MARKUP = `
    <form class="store-promo-form" novalidate>
      <div class="store-promo-field"><span id="storePromoTypeLabel">형식</span>
        <div class="store-promo-type" role="radiogroup" aria-labelledby="storePromoTypeLabel">
          <label><input type="radio" name="promo_format" value="card" checked/><span>카드</span></label>
          <label><input type="radio" name="promo_format" value="banner"/><span>배너</span></label>
        </div>
      </div>
      <div class="store-promo-field"><span>이미지</span><small data-promo="hint"></small>
        <div class="store-promo-actions"><label class="secondary-btn store-promo-pick"><span>이미지 선택</span><input type="file" accept="image/png,image/jpeg,image/webp" aria-label="홍보 이미지 선택"/></label><button class="text-btn" type="button" data-promo="clear" hidden>이미지 빼기</button></div>
      </div>
      <div data-promo="copy" class="store-promo-copy">
        <label>제목<input class="input" name="promo_title" maxlength="30" placeholder="예: 겨울 신메뉴가 나왔어요"/></label>
        <label>설명<textarea class="input" name="promo_body" maxlength="80" rows="2" placeholder="예: 직원에게 말씀하시면 시식해 보실 수 있어요."></textarea></label>
      </div>
      <label>노출 종료일<input class="input" name="promo_ends" type="date"/><small>비워두면 계속 노출합니다.</small></label>
      <label class="store-promo-toggle"><input type="checkbox" name="promo_active"/><span>손님에게 보여주기</span></label>
      <div class="store-promo-field"><span>미리보기</span><div data-promo="preview"></div><small data-promo="empty">내용을 입력하면 여기에 표시됩니다.</small></div>
      <button class="primary-btn" type="submit">저장</button>
      <p class="asset-status" data-promo="status" role="status" aria-live="polite"></p>
    </form>`;

  function mount(root, options){
    const { client, storeId } = options;
    if(!root || !client || !storeId) return;
    if(root.dataset.storeId === String(storeId)) return;
    root.dataset.storeId = String(storeId);
    root.innerHTML = MARKUP;
    const form = root.querySelector("form");
    const part = name => root.querySelector(`[data-promo="${name}"]`);
    const file = form.querySelector('input[type="file"]');
    const field = name => form.elements[name];
    const current = () => root.isConnected && root.contains(form);
    const say = text => { part("status").textContent = text; };
    let saved = { image_url:"", storage_path:"", format:"card" };
    let picked = null, blob = null, blobUrl = "", pickSeq = 0, busy = false;

    const format = () => field("promo_format").value;
    // A square card image cannot serve as a 3:1 banner, so a format change needs a new image.
    const savedImage = () => saved.format === format() ? saved.image_url : "";
    function draw(){
      const banner = format() === "banner";
      part("copy").hidden = banner;
      part("hint").textContent = banner ? "가로로 긴 이미지(1200×400)를 권장합니다. 비율이 다르면 가운데를 기준으로 자릅니다." : "선택 사항입니다. 정사각형으로 잘라 보여줍니다.";
      const shown = fill(part("preview"), { format:format(), title:field("promo_title").value, body:field("promo_body").value, image_url:blobUrl || savedImage() });
      part("empty").hidden = shown;
      part("clear").hidden = !(blobUrl || savedImage());
    }
    function dropBlob(){ if(blobUrl) URL.revokeObjectURL(blobUrl); blobUrl = ""; blob = null; }
    async function prepare(){
      const seq = ++pickSeq;
      dropBlob();
      if(picked){
        try{
          const next = await crop(picked, SIZES[format()]);
          if(seq !== pickSeq) return;
          blob = next; blobUrl = URL.createObjectURL(next);
        }catch(error){ if(seq === pickSeq){ picked = null; say(error.message); } }
      }
      draw();
    }
    file.addEventListener("change", () => { picked = file.files?.[0] || null; file.value = ""; say(""); void prepare(); });
    form.addEventListener("input", event => { if(event.target !== file && event.target.name !== "promo_format") draw(); });
    form.querySelectorAll('[name="promo_format"]').forEach(el => el.addEventListener("change", () => void prepare()));
    part("clear").addEventListener("click", () => { picked = null; saved = { ...saved, image_url:"", storage_path:"" }; void prepare(); });

    function apply(promo){
      saved = { image_url:promo?.image_url || "", storage_path:promo?.storage_path || "", format:promo?.format || "card" };
      field("promo_format").value = saved.format;
      field("promo_title").value = promo?.title || "";
      field("promo_body").value = promo?.body || "";
      field("promo_ends").value = promo?.ends_on || "";
      field("promo_active").checked = promo?.is_active === true;
      picked = null; pickSeq += 1; dropBlob(); draw();
    }
    const messageFor = error => /Could not find the function/i.test(String(error?.message || "")) || error?.code === "PGRST202"
      ? "아직 준비되지 않은 기능입니다. 운영자에게 문의하세요."
      : "연결하지 못했습니다. 잠시 후 다시 시도하세요.";

    form.addEventListener("submit", async event => {
      event.preventDefault();
      if(busy) return;
      const type = format(), active = field("promo_active").checked;
      const title = field("promo_title").value.trim();
      if(active && type === "banner" && !blob && !savedImage()) return say(ERRORS.IMAGE_REQUIRED);
      if(active && type === "card" && !title) return say(ERRORS.TITLE_REQUIRED);
      busy = true;
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      say("저장하는 중입니다.");
      const bucket = client.storage.from(BUCKET);
      let path = savedImage() ? saved.storage_path : "", url = savedImage(), uploaded = "";
      try{
        if(blob){
          path = `${storeId}/${crypto.randomUUID()}.jpg`;
          const upload = await bucket.upload(path, blob, { contentType:"image/jpeg", cacheControl:"86400" });
          if(upload.error) throw upload.error;
          uploaded = path;
          url = bucket.getPublicUrl(path).data.publicUrl;
        }
        const { data, error } = await client.rpc("biteboss_store_promo_save_v109", {
          p_store_id:storeId, p_format:type, p_title:title, p_body:field("promo_body").value.trim(),
          p_image_url:url, p_storage_path:path, p_is_active:active, p_ends_on:field("promo_ends").value || null
        });
        if(error) throw error;
        if(!data?.ok){
          if(uploaded) await bucket.remove([uploaded]).catch(() => null);
          if(current()) say(ERRORS[data?.error] || "저장하지 못했습니다.");
          return;
        }
        if(data.replaced_path) await bucket.remove([data.replaced_path]).catch(() => null);
        if(current()){ apply(data.promo); say(data.promo.is_active ? "저장했습니다. 점령 화면과 혜택 화면에 나옵니다." : "저장했습니다. 지금은 노출하지 않습니다."); }
      }catch(error){
        console.warn("BiteBoss store promo:", error);
        if(current()) say(messageFor(error));
      }finally{ busy = false; button.disabled = false; }
    });

    draw();
    form.inert = true;
    client.rpc("biteboss_store_promo_get_v109", { p_store_id:storeId }).then(({ data, error }) => {
      if(!current()) return;
      if(error || !data?.ok){
        // Stay locked: saving over an unread promo could erase it. Reopening retries.
        delete root.dataset.storeId;
        say(error ? messageFor(error) : (ERRORS[data?.error] || "불러오지 못했습니다."));
        return;
      }
      apply(data.promo);
      form.inert = false;
    }).catch(error => { if(current()){ delete root.dataset.storeId; say(messageFor(error)); } });
  }

  window.BiteBossStorePromo = Object.freeze({ fill, mount });
})();
