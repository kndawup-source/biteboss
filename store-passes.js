/* How often people came past a store. The place itself never leaves the phone: only the ids of stores close by are sent, once a day each. */
(() => {
  "use strict";
  const NEAR_M = 100, MAX_IDS = 40, KEY = "biteboss-store-passes-v1", FRESH_MS = 10 * 60 * 1000;

  function create({ sb, getStores, haversine }){
    const day = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    let memory = null, busy = false, pausedUntil = 0;

    function seen(){
      const today = day();
      if(memory?.day !== today){
        let saved = null;
        try{ saved = JSON.parse(localStorage.getItem(KEY) || "null"); }catch{}
        memory = { day:today, ids:new Set(saved?.day === today && Array.isArray(saved.ids) ? saved.ids : []) };
      }
      return memory;
    }

    async function note(position){
      const here = position?.coords;
      if(!sb || busy || !here || Date.now() < pausedUntil || document.hidden) return;
      // A rough fix or a ride past at speed says nothing about being near a store.
      if(!(Number(here.accuracy) <= NEAR_M) || Number(here.speed || 0) > 8) return;
      const known = seen();
      const ids = getStores()
        .filter(store => store?.id && Number(store.latitude) && Number(store.longitude) && !known.ids.has(String(store.id)))
        .map(store => ({ id:String(store.id), far:haversine(here.latitude, here.longitude, Number(store.latitude), Number(store.longitude)) }))
        .filter(item => item.far <= NEAR_M).sort((a, b) => a.far - b.far).slice(0, MAX_IDS).map(item => item.id);
      if(!ids.length) return;
      busy = true;
      try{
        const { data, error } = await sb.rpc("biteboss_store_pass_v1058", { p_store_ids:ids });
        if(error || !data?.ok) throw error || new Error(data?.error || "PASS_FAILED");
        ids.forEach(id => known.ids.add(id));
        try{ localStorage.setItem(KEY, JSON.stringify({ day:known.day, ids:[...known.ids] })); }catch{}
      }catch{ pausedUntil = Date.now() + FRESH_MS; }
      finally{ busy = false; }
    }

    // For guests: the same busy graph as a store's own, from the people around it, when the store has none.
    const counts = new Map();
    const clock = hour => `${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}시`;
    const inner = list => {
      const hours = list.map(count => Math.max(0, Number(count) || 0)), top = Math.max(...hours), peak = hours.indexOf(top);
      const now = Number(new Intl.DateTimeFormat("en-GB", { hour:"2-digit", hourCycle:"h23", timeZone:"Asia/Seoul" }).format(new Date()));
      return `<h4>근처 붐비는 시간</h4>
        <p>${clock(peak)} 가장 붐빔</p>
        <div class="store-busy-bars" aria-hidden="true">${hours.map((count, hour) => `<i${hour === now ? ' class="is-now"' : ""} style="--level:${Math.round(count / top * 100)}"></i>`).join("")}</div>
        <div class="store-busy-hours" aria-hidden="true"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div>`;
    };
    const markup = id => `<section class="store-detail-section store-busy" data-store-around="${String(id).replace(/[^\w-]/g, "")}" hidden></section>`;
    function fill(key){
      const hours = counts.get(key)?.hours;
      if(hours) document.querySelectorAll("[data-store-around]").forEach(node => { if(node.dataset.storeAround === key){ node.innerHTML = inner(hours); node.hidden = false; } });
    }
    async function load(id){
      const key = String(id || ""), old = counts.get(key);
      if(!sb || !key) return;
      fill(key);
      if(old && Date.now() - old.at < FRESH_MS) return;
      counts.set(key, { hours:old?.hours || null, at:Date.now() });
      try{
        const { data, error } = await sb.rpc("biteboss_store_pitch_v1061", { p_store_id:key });
        if(error || !data?.ok) return;
        const usable = Array.isArray(data.hours) && data.hours.length === 24 && data.hours.some(count => Number(count) > 0);
        counts.set(key, { hours:usable ? data.hours : null, at:Date.now() });
        fill(key);
      }catch{}
    }
    return Object.freeze({ note, markup, load });
  }

  window.BiteBossStorePasses = Object.freeze({ create });
})();
