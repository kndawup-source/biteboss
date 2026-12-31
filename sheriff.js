/* Game characters, kept apart from people. Guards stand in stores nobody holds; hunters walk around and take weakened seats. */
(function(){
  "use strict";
  const FRESH_MS = 3 * 60 * 1000, HUNTER_MS = 60 * 1000;
  // One table, three signs: the boss wears the crown, the guard keeps the dish covered, the hunter comes with a fork.
  const GUARD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.1 4.7a1.9 1.9 0 1 1 3.8 0c0 .5-.2 1-.5 1.300a8.500 8.500 0 0 1 7.200 8.400v.8H3.400v-.8A8.500 8.500 0 0 1 10.600 6a1.900 1.900 0 0 1-.5-1.300zM2.900 16.900h18.200a.7.7 0 0 1 .7.700c0 1.500-1.200 2.700-2.700 2.700H4.900a2.700 2.700 0 0 1-2.700-2.700.7.7 0 0 1 .7-.700z"/></svg>';
  const HUNTER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path transform="rotate(38 12 12)" d="M7.300 1.900a.95.95 0 0 1 1.900 0v5.300h1.850V1.900a.95.95 0 0 1 1.900 0v5.300h1.850V1.900a.95.95 0 0 1 1.900 0v6.700a4.200 4.200 0 0 1-3.150 4.060v8.690a1.550 1.550 0 0 1-3.100 0v-8.690A4.200 4.200 0 0 1 7.300 8.600z"/></svg>';

  // The mark stays next to the name everywhere, so nobody takes a character for a person.
  const BOT_MARK = '<i class="bot-mark" role="img" aria-label="봇, 게임 캐릭터">BOT</i>';
  const nameHtml = escapedName => `<span class="bot-name"><span>${escapedName}</span>${BOT_MARK}</span>`;
  const iconOf = who => who?.hunter ? HUNTER_SVG : GUARD_SVG;

  function create({ sb, isHeld }){
    const posts = new Map(), holds = new Map();
    const checkedAt = new Map();
    let running = false, walking = [], coming = null, huntersAt = 0, asking = null, clock = 0;

    const at = id => holds.get(String(id || "")) || posts.get(String(id || "")) || null;
    const of = store => store && !isHeld(store) && store.partnership_status !== "partnered" ? at(store.id) : null;

    async function syncPosts(rows){
      if(running) return false;
      const now = Date.now();
      const ids = [...new Set(rows.map(store => String(store?.id || "")).filter(Boolean))]
        .filter(id => now - (checkedAt.get(id) || 0) > FRESH_MS).slice(0, 600);
      if(!ids.length) return false;
      running = true;
      ids.forEach(id => checkedAt.set(id, now));
      let changed = false;
      try{
        const { data, error } = await sb.rpc("biteboss_npc_posts_v1023", { p_store_ids:ids });
        if(!error && Array.isArray(data)){
          const found = new Map(data.map(row => [String(row.store_id), row]));
          ids.forEach(id => {
            if((posts.get(id)?.name || "") !== (found.get(id)?.name || "")) changed = true;
            if(found.has(id)) posts.set(id, found.get(id)); else posts.delete(id);
          });
        }
      }catch{ /* Without guards the game works as before. */ }
      finally{ running = false; }
      return changed;
    }

    // Where every hunter is walking, which seats they hold, and whether one is on its way to a seat of mine.
    function syncHunters(){
      if(Date.now() - huntersAt <= HUNTER_MS) return Promise.resolve(false);
      return asking ||= (async () => {
        let changed = false;
        huntersAt = Date.now();
        try{
          const { data, error } = await sb.rpc("biteboss_hunters_v1079", {});
          if(!error && data){
            clock = new Date(data.now).getTime() - Date.now();
            walking = Array.isArray(data.hunters) ? data.hunters : [];
            coming = data.coming || null;
            const next = new Map((Array.isArray(data.holds) ? data.holds : []).map(row => [String(row.store_id), { name:row.name, hunter:true }]));
            changed = next.size !== holds.size || [...next].some(([id, row]) => holds.get(id)?.name !== row.name);
            holds.clear(); next.forEach((row, id) => holds.set(id, row));
          }
        }catch{ /* Without hunters the game works as before. */ }
        asking = null;
        return changed;
      })();
    }

    // Resolves true when something on screen changed.
    const sync = rows => Promise.all([syncPosts(rows), syncHunters()]).then(results => results.some(Boolean));

    // The server says when a hunter leaves and arrives; the place in between is worked out here.
    function placeOf(hunter){
      const now = Date.now() + clock, from = new Date(hunter.depart_at).getTime(), to = new Date(hunter.arrive_at).getTime();
      const part = Math.min(1, Math.max(0, (now - from) / Math.max(1, to - from)));
      return { point:[0, 1].map(i => hunter.from[i] + (hunter.to[i] - hunter.from[i]) * part), resting:part <= 0 || part >= 1, minutes:Math.max(1, Math.ceil((to - now) / 60000)) };
    }
    async function comingToMe(){
      await syncHunters();
      const left = coming ? new Date(coming.arrive_at).getTime() - Date.now() - clock : 0;
      return left > 0 ? { ...coming, minutes:Math.ceil(left / 60000) } : null;
    }
    async function logOf(storeId){
      try{
        const { data, error } = await sb.rpc("biteboss_hunters_v1079", { p_store_id:storeId });
        return !error && Array.isArray(data?.log) ? data.log : [];
      }catch{ return []; }
    }

    // While hunters are off, a guard may try one weakened seat of mine a day and fail. The notice
    // stays for a day or until I visit the store again.
    let attack = null, attackAt = 0;
    async function currentAttack(){
      if(Date.now() - attackAt <= FRESH_MS) return attack;
      try{
        const { data, error } = await sb.rpc("biteboss_npc_challenges_v1045", {});
        if(!error && data){ attack = data.mine || null; attackAt = Date.now(); }
      }catch{ /* No notice then. */ }
      return attack;
    }
    const calm = id => {
      if(attack && String(attack.store_id) === String(id || "")) attack = null;
      if(coming && String(coming.store_id) === String(id || "")) coming = null;
    };

    return Object.freeze({ of, at, sync, syncHunters, hunters:() => walking, placeOf, comingToMe, logOf, currentAttack, calm,
      leave:id => { posts.delete(String(id || "")); holds.delete(String(id || "")); } });
  }

  window.BiteBossSheriff = Object.freeze({ create, GUARD_SVG, HUNTER_SVG, iconOf, nameHtml });
})();
