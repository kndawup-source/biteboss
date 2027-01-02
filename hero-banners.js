/* The swipeable banners on top of the challenge page. The "next target" card is one of the slides. */
(() => {
  "use strict";
  const KEY = "biteboss-hero-banners-v1", TURN_MS = 5000;

  function create({ sb, escape, openStore, openNews, showStores, isCurrent, toast }){
    const root = document.getElementById("heroBanners"), goal = document.getElementById("challengeNextCard");
    if(!root || !goal) return null;
    const track = root.querySelector(".hero-track"), count = root.querySelector(".hero-count");
    const counted = new Set();
    let list = [], drawn = "", timer = 0, touched = false, frame = 0;

    const slides = () => [...track.children].filter(node => !node.hidden);
    const at = () => Math.round(track.scrollLeft / (track.clientWidth || 1));
    const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    function go(index, smooth = true){ track.scrollTo({ left:track.clientWidth * index, behavior:smooth && !calm() ? "smooth" : "auto" }); }

    function sync(){
      const all = slides(), index = Math.max(0, Math.min(at(), all.length - 1));
      count.hidden = all.length < 2;
      count.textContent = `${index + 1} / ${all.length}`;
      count.setAttribute("aria-label", `배너 ${all.length}개 중 ${index + 1}번째, 다음 보기`);
      all.forEach((node, n) => { node.inert = n !== index; });
      const id = all[index]?.dataset.hero;
      if(id && isCurrent() && !document.hidden) hit(id, false);
    }

    function hit(id, click){
      const key = `${id}:${click ? "click" : "view"}`;
      if(counted.has(key)) return;
      counted.add(key);
      Promise.resolve(sb.rpc("biteboss_hero_banner_hit_v116", { p_banner_id:id, p_click:click })).catch(() => {});
    }

    // Turns by itself until the person takes over.
    function turn(){
      clearInterval(timer);
      if(touched || calm() || slides().length < 2) return;
      timer = setInterval(() => {
        if(document.hidden || !isCurrent() || !track.clientWidth) return;
        go((at() + 1) % slides().length);
      }, TURN_MS);
    }
    const take = () => { touched = true; clearInterval(timer); };

    function markup(item){
      const copy = item.headline ? `<span class="hero-copy"><strong>${escape(item.headline)}</strong>${item.subline ? `<small>${escape(item.subline)}</small>` : ""}</span>` : "";
      return `${item.image_url ? `<img src="${escape(item.image_url)}" alt="${escape(item.headline || "배너")}" decoding="async" draggable="false">` : ""}${copy}${item.kind === "ad" ? '<em class="hero-ad">광고</em>' : ""}`;
    }

    function draw(items){
      list = Array.isArray(items) ? items : [];
      const source = JSON.stringify(list);
      if(source === drawn) return;
      drawn = source;
      const keep = slides()[at()]?.dataset.hero;
      track.querySelectorAll("[data-hero]").forEach(node => node.remove());
      const place = list.findIndex(item => item.kind === "goal");
      goal.hidden = place < 0 && list.length > 0;
      list.forEach((item, index) => {
        if(item.kind === "goal") return;
        const node = document.createElement(item.link_type === "none" ? "div" : "button");
        if(node.tagName === "BUTTON") node.type = "button";
        node.className = `hero-slide${item.image_url ? " has-image" : ""}`;
        node.dataset.hero = item.id;
        node.innerHTML = markup(item);
        node.querySelector("img")?.addEventListener("error", event => { if(item.headline){ event.target.remove(); node.classList.remove("has-image"); } else { node.remove(); sync(); } });
        if(place >= 0 && index < place) goal.before(node); else track.append(node);
      });
      const kept = slides().findIndex(node => node.dataset.hero === keep);
      go(keep && kept > 0 ? kept : 0, false);
      sync(); turn();
    }

    async function open(id){
      const item = list.find(row => row.id === id), link = item?.link || {};
      if(!item) return;
      hit(id, true);
      if(item.link_type === "store") return openStore(link.store_id);
      if(item.link_type === "news") return openNews(link.post_id);
      if(item.link_type === "url" && /^https?:\/\//i.test(link.url || "")){
        if(new URL(link.url).origin === location.origin) location.assign(link.url);
        else window.open(link.url, "_blank", "noopener,noreferrer");
        return;
      }
      if(item.link_type !== "area") return;
      const slide = track.querySelector(`[data-hero="${CSS.escape(id)}"]`);
      if(slide.classList.contains("is-busy")) return;
      slide.classList.add("is-busy");
      try{
        const { data, error } = await sb.rpc("biteboss_hero_banner_stores_v116", { p_banner_id:id });
        if(error || !Array.isArray(data)) throw error || new Error("NO_ROWS");
        showStores(item.headline || [link.city, link.district].filter(Boolean).join(" "), data);
      }catch(error){ console.warn("BiteBoss hero stores:", error); toast("매장을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."); }
      finally{ slide.classList.remove("is-busy"); }
    }

    async function load(){
      const { data, error } = await sb.rpc("biteboss_hero_banners_v116");
      if(error || !Array.isArray(data)) return;
      draw(data);
      try{ localStorage.setItem(KEY, JSON.stringify(data)); }catch{}
    }

    track.addEventListener("click", event => { const slide = event.target.closest("[data-hero]"); if(slide) void open(slide.dataset.hero); });
    track.addEventListener("scroll", () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(sync); }, { passive:true });
    ["pointerdown", "wheel", "keydown"].forEach(type => root.addEventListener(type, take, { passive:true }));
    count.addEventListener("click", () => go((at() + 1) % slides().length));
    window.addEventListener("resize", () => go(at(), false));
    try{ draw(JSON.parse(localStorage.getItem(KEY) || "[]")); }catch{}
    sync();
    return Object.freeze({ load:() => load().catch(error => console.warn("BiteBoss hero banners:", error)), seen:sync });
  }
  window.BiteBossHeroBanners = Object.freeze({ create });
})();
