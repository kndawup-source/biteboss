/* 메인 배너. 도전 화면 위쪽에서 좌우로 넘기는 배너를 만들고 순서를 정한다. */
window.BiteBossBannerAdmin = (() => {
  "use strict";
  const WIDTH = 1200, HEIGHT = 600;
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#039;" }[c]));
  const num = value => Number(value || 0).toLocaleString("ko-KR");
  const KINDS = [["", "모든 업종"], ["restaurant", "식당"], ["cafe", "카페"], ["dessert", "디저트"], ["bakery", "베이커리"], ["fastfood", "패스트푸드"], ["pub", "펍"]];
  const LINKS = [["none", "연결 안 함"], ["area", "지역 매장 모아보기"], ["store", "매장 한 곳"], ["news", "소식 글"], ["url", "외부 주소"]];
  const ERRORS = { EMPTY_BANNER:"이미지나 큰 문구 중 하나는 넣어 주세요.", INVALID_PERIOD:"종료가 시작보다 뒤여야 합니다.", INVALID_LINK:"연결할 곳을 선택해 주세요.", INVALID_INPUT:"입력한 내용을 확인해 주세요." };
  let ctx = null, banners = [], areas = [], news = [], editing = null, picked = null, pickedUrl = "", search = 0;

  const say = text => { $("#heroBannerStatus").textContent = text || ""; };
  const local = value => { if(!value) return ""; const at = new Date(value); return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const options = (rows, value) => rows.map(([key, label]) => `<option value="${esc(key)}"${key === value ? " selected" : ""}>${esc(label)}</option>`).join("");
  const areaName = link => [link.city, link.district].filter(Boolean).join(" ");

  function target(item){
    const link = item.link || {};
    if(item.link_type === "area") return ["매장 모아보기", areaName(link), (KINDS.find(([key]) => key && key === link.category) || [])[1], { partner:"제휴만", benefit:"혜택만" }[link.only]].filter(Boolean).join(" · ");
    if(item.link_type === "store") return `매장 · ${item.store_name || "삭제된 매장"}`;
    if(item.link_type === "news") return `소식 · ${news.find(post => String(post.id) === link.post_id)?.title || "삭제된 글"}`;
    if(item.link_type === "url") return link.url;
    return "연결 없음";
  }
  function state(item){
    if(!item.enabled) return "꺼짐";
    if(item.starts_at && new Date(item.starts_at) > new Date()) return "예약";
    if(item.ends_at && new Date(item.ends_at) <= new Date()) return "종료";
    return "노출 중";
  }

  function paint(){
    $("#heroBannerList").innerHTML = banners.map((item, index) => {
      const goal = item.kind === "goal";
      return `<li data-banner="${esc(item.id)}"><div class="hero-admin-thumb${goal ? " is-goal" : ""}">${item.image_url ? `<img src="${esc(item.image_url)}" alt="">` : `<span>${esc(goal ? "다음 목표" : item.headline)}</span>`}</div>
        <div class="hero-admin-copy"><strong>${esc(goal ? "다음 목표 카드" : item.headline || "이미지 배너")}</strong><p>${esc(goal ? "이용자마다 가까운 매장을 자동으로 보여 줍니다" : target(item))}</p><p>${state(item)}${goal ? "" : ` · ${item.kind === "ad" ? "광고" : "자체 소식"} · 본 사람 ${num(item.views)} · 누른 사람 ${num(item.clicks)}`}</p></div>
        <div class="hero-admin-actions"><button type="button" class="text-btn" data-move="-1" aria-label="위로"${index ? "" : " disabled"}>↑</button><button type="button" class="text-btn" data-move="1" aria-label="아래로"${index < banners.length - 1 ? "" : " disabled"}>↓</button><button type="button" class="text-btn" data-toggle>${item.enabled ? "끄기" : "켜기"}</button>${goal ? "" : '<button type="button" class="text-btn" data-edit>수정</button><button type="button" class="text-btn danger-text" data-remove>삭제</button>'}</div></li>`;
    }).join("");
  }

  async function load(next){
    ctx = next || ctx;
    const root = $("#adminBannersRoot");
    if(!root.childElementCount) build(root);
    const [result, posts] = await Promise.all([ctx.rpc("biteboss_admin_hero_banners_v116", {}), ctx.posts().catch(() => [])]);
    if(result.error || !result.data?.ok){
      console.warn("BiteBoss hero banners:", result.error);
      say("배너를 불러오지 못했습니다. 배너 SQL을 실행했는지 확인해 주세요.");
      return;
    }
    banners = result.data.banners; areas = result.data.areas; news = posts || [];
    paint();
    if(!editing) edit(null);
  }

  function build(root){
    root.innerHTML = `
      <section class="admin-section-card"><div class="admin-section-title admin-section-title-row"><div><h3>배너 순서</h3></div><button class="secondary-btn" type="button" id="heroBannerNew">새 배너</button></div><ul id="heroBannerList" class="hero-admin-list"></ul></section>
      <section class="admin-section-card" id="heroBannerEditor"><div class="admin-section-title"><h3 id="heroBannerTitle">새 배너</h3></div><form id="heroBannerForm" class="form-grid" novalidate></form><p id="heroBannerStatus" class="asset-status" aria-live="polite"></p></section>`;
    $("#heroBannerNew").addEventListener("click", () => { edit(null); $("#heroBannerEditor").scrollIntoView({ behavior:"smooth", block:"start" }); });
    $("#heroBannerList").addEventListener("click", event => void act(event));
    $("#heroBannerForm").addEventListener("submit", event => { event.preventDefault(); void save(); });
  }

  function edit(item){
    const form = $("#heroBannerForm"), link = item?.link || {};
    editing = item ? { ...item } : { id:crypto.randomUUID(), fresh:true };
    picked = null; if(pickedUrl) URL.revokeObjectURL(pickedUrl); pickedUrl = "";
    $("#heroBannerTitle").textContent = item ? "배너 수정" : "새 배너";
    say("");
    const cities = [...new Set(areas.map(area => area.city))].map(city => [city, `${city} 전체`, areas.filter(area => area.city === city).reduce((sum, area) => sum + Number(area.stores), 0)]);
    const regions = cities.flatMap(([city, label, stores]) => [[`${city}|`, `${label} (${num(stores)})`], ...areas.filter(area => area.city === city && area.district).map(area => [`${city}|${area.district}`, `${city} ${area.district} (${num(area.stores)})`])]);
    const region = link.city ? `${link.city}|${link.district || ""}` : "";
    if(region && !regions.some(([key]) => key === region)) regions.unshift([region, areaName(link)]);
    form.innerHTML = `
      <div class="wide"><div class="hero-admin-preview" id="heroBannerPreview"></div></div>
      <label class="wide">이미지<input class="input" name="file" type="file" accept="image/png,image/jpeg,image/webp"><small class="field-help">권장 1200×600 (2:1). 비율이 다르면 가운데를 기준으로 잘립니다.</small></label>
      <label>큰 문구 (선택)<input class="input" name="headline" maxlength="40" value="${esc(item?.headline)}"></label>
      <label>작은 문구 (선택)<input class="input" name="subline" maxlength="60" value="${esc(item?.subline)}"></label>
      <label>구분<select class="input" name="kind">${options([["ad", "광고 (광고 표시)"], ["own", "자체 소식"]], item?.kind || "ad")}</select></label>
      <label>누르면<select class="input" name="link_type">${options(LINKS, item?.link_type || "none")}</select></label>
      <label data-for="area">지역<select class="input" name="region"><option value="">지역 선택</option>${options(regions, region)}</select></label>
      <label data-for="area">업종<select class="input" name="category">${options(KINDS, link.category || "")}</select></label>
      <label data-for="area" class="wide">매장<select class="input" name="only">${options([["", "모든 매장"], ["partner", "제휴 매장만"], ["benefit", "혜택이 있는 매장만"]], link.only || "")}</select></label>
      <div data-for="store" class="wide hero-admin-store"><label>매장<input class="input" name="store" type="search" autocomplete="off" placeholder="매장명 · 지역 검색" value="${esc(item?.store_name)}"></label><div id="heroBannerStores"></div></div>
      <label data-for="news" class="wide">소식 글<select class="input" name="post"><option value="">글 선택</option>${options(news.map(post => [String(post.id), `${post.title}${post.published === false ? " (비공개)" : ""}`]), link.post_id || "")}</select></label>
      <label data-for="url" class="wide">주소<input class="input" name="url" type="url" inputmode="url" placeholder="https://" value="${esc(link.url)}"></label>
      <label>시작 (선택)<input class="input" name="starts_at" type="datetime-local" value="${local(item?.starts_at)}"></label>
      <label>종료 (선택)<input class="input" name="ends_at" type="datetime-local" value="${local(item?.ends_at)}"></label>
      <div class="admin-form-actions wide"><button class="primary-btn" type="submit">저장</button>${item ? '<button class="secondary-btn" type="button" id="heroBannerCancel">취소</button>' : ""}</div>`;
    const field = form.elements;
    editing.store_id = link.store_id || "";
    const show = () => form.querySelectorAll("[data-for]").forEach(node => node.classList.toggle("hidden", node.dataset.for !== field.link_type.value));
    field.link_type.addEventListener("change", show); show();
    [field.headline, field.subline, field.kind].forEach(node => node.addEventListener("input", preview));
    field.file.addEventListener("change", () => void pick(field.file.files[0]));
    field.store.addEventListener("input", () => { editing.store_id = ""; clearTimeout(search); search = setTimeout(() => void findStores(field.store.value), 250); });
    $("#heroBannerCancel")?.addEventListener("click", () => edit(null));
    preview();
  }

  function preview(){
    const field = $("#heroBannerForm").elements, image = pickedUrl || editing.image_url || "", head = field.headline.value.trim(), sub = field.subline.value.trim();
    $("#heroBannerPreview").innerHTML = `${image ? `<img src="${esc(image)}" alt="">` : ""}${head ? `<div><strong>${esc(head)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</div>` : image ? "" : "<p>이미지나 큰 문구를 넣으면 여기에 보입니다</p>"}${field.kind.value === "ad" ? "<em>광고</em>" : ""}`;
    $("#heroBannerPreview").classList.toggle("has-copy", Boolean(head && image));
  }

  // 항상 2:1로 잘라 올려 휴대폰에서 모양이 흐트러지지 않게 한다
  async function pick(file){
    if(!file) return;
    try{
      const url = URL.createObjectURL(file), image = new Image();
      await new Promise((ok, no) => { image.onload = ok; image.onerror = no; image.src = url; });
      const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight), w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      const canvas = Object.assign(document.createElement("canvas"), { width:WIDTH, height:HEIGHT }), brush = canvas.getContext("2d");
      brush.fillStyle = "#1d1d21"; brush.fillRect(0, 0, WIDTH, HEIGHT);
      brush.imageSmoothingQuality = "high";
      brush.drawImage(image, (WIDTH - w) / 2, (HEIGHT - h) / 2, w, h);
      URL.revokeObjectURL(url);
      picked = await new Promise((ok, no) => canvas.toBlob(blob => blob ? ok(blob) : no(new Error("IMAGE")), "image/jpeg", .9));
      if(pickedUrl) URL.revokeObjectURL(pickedUrl);
      pickedUrl = URL.createObjectURL(picked);
      say(image.naturalWidth < 900 ? "이미지가 작아 흐리게 보일 수 있습니다." : "");
      preview();
    }catch(error){ console.warn("BiteBoss hero image:", error); say("이미지를 읽지 못했습니다. 다른 파일을 선택해 주세요."); }
  }

  async function findStores(text){
    const box = $("#heroBannerStores"), word = text.replace(/[,%()"\\]/g, " ").replace(/\s+/g, " ").trim(), turn = editing;
    if(word.length < 2){ box.replaceChildren(); return; }
    const { data, error } = await ctx.sb.from("biteboss_stores").select("id,name,city,district").eq("status", "active").or(`name.ilike.%${word}%,district.ilike.%${word}%`).order("name").limit(8);
    if(turn !== editing || $("#heroBannerForm").elements.store.value !== text) return;
    box.innerHTML = error ? "<p>검색하지 못했습니다.</p>" : data.length ? data.map(store => `<button type="button" data-id="${esc(store.id)}"><strong>${esc(store.name)}</strong><span>${esc([store.city, store.district].filter(Boolean).join(" "))}</span></button>`).join("") : "<p>찾은 매장이 없습니다.</p>";
    box.querySelectorAll("button").forEach(button => button.addEventListener("click", () => {
      editing.store_id = button.dataset.id;
      $("#heroBannerForm").elements.store.value = button.querySelector("strong").textContent;
      box.replaceChildren();
    }));
  }

  async function save(){
    const form = $("#heroBannerForm"), field = form.elements, button = form.querySelector("[type=submit]");
    const type = field.link_type.value, [city, district] = field.region.value.split("|");
    const link = { area:{ city, district, category:field.category.value, only:field.only.value }, store:{ store_id:editing.store_id }, news:{ post_id:field.post.value }, url:{ url:field.url.value.trim() } }[type] || {};
    if(!picked && !editing.image_url && !field.headline.value.trim()) return say(ERRORS.EMPTY_BANNER);
    if((type === "area" && !city) || (type === "store" && !link.store_id) || (type === "news" && !link.post_id) || (type === "url" && !/^https?:\/\/\S+$/i.test(link.url))) return say(ERRORS.INVALID_LINK);
    button.disabled = true; say("저장 중…");
    let path = "";
    const bucket = ctx.sb.storage.from("biteboss-assets"), old = editing.storage_path || "";
    try{
      const banner = { kind:field.kind.value, enabled:editing.enabled !== false, headline:field.headline.value.trim(), subline:field.subline.value.trim(), image_url:editing.image_url || "", storage_path:old, link_type:type, link,
        starts_at:field.starts_at.value ? new Date(field.starts_at.value).toISOString() : "", ends_at:field.ends_at.value ? new Date(field.ends_at.value).toISOString() : "" };
      if(picked){
        path = `ads/${editing.id}/hero-${crypto.randomUUID()}.jpg`;
        const upload = await bucket.upload(path, picked, { contentType:"image/jpeg", cacheControl:"86400", upsert:false });
        if(upload.error){ path = ""; throw upload.error; }
        banner.image_url = bucket.getPublicUrl(path).data.publicUrl; banner.storage_path = path;
      }
      const { data, error } = await ctx.rpc("biteboss_admin_hero_banner_save_v116", { p_id:editing.id, p_banner:banner });
      if(error) throw error;
      if(!data?.ok){ if(path) await bucket.remove([path]); say(ERRORS[data?.error] || "저장하지 못했습니다."); return; }
      if(path && old) await bucket.remove([old]);
      editing = null;
      await load();
      say("저장되었습니다.");
    }catch(error){
      console.error("BiteBoss hero banner:", error);
      if(path) await bucket.remove([path]).catch(() => {});
      say("저장하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    }finally{ button.disabled = false; }
  }

  async function act(event){
    const button = event.target.closest("button"), row = button?.closest("[data-banner]");
    if(!row) return;
    const index = banners.findIndex(item => item.id === row.dataset.banner), item = banners[index];
    if(button.hasAttribute("data-edit")){ edit(item); $("#heroBannerEditor").scrollIntoView({ behavior:"smooth", block:"start" }); return; }
    if(button.hasAttribute("data-remove")){
      if(!await window.BiteBossDialog.confirm(`${item.headline || "이미지 배너"}\n삭제할까요? 본 사람과 누른 사람 기록도 함께 지워집니다.`)) return;
      const { data, error } = await ctx.rpc("biteboss_admin_hero_banner_delete_v116", { p_id:item.id });
      if(error || !data?.ok) return say("삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      if(item.storage_path) await ctx.sb.storage.from("biteboss-assets").remove([item.storage_path]);
      if(editing?.id === item.id) editing = null;
      return load();
    }
    const ids = banners.map(banner => banner.id), move = Number(button.dataset.move || 0), args = { p_ids:ids, p_id:null, p_enabled:null };
    if(move){ ids.splice(index, 1); ids.splice(index + move, 0, item.id); }
    else { args.p_id = item.id; args.p_enabled = !item.enabled; }
    $("#heroBannerList").inert = true;
    const { data, error } = await ctx.rpc("biteboss_admin_hero_banner_order_v116", args);
    $("#heroBannerList").inert = false;
    if(error || !data?.ok) return say("바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.");
    await load();
  }
  return Object.freeze({ load });
})();
