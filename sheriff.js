/* Sheriffs are game characters, kept apart from people: they only stand in stores nobody holds. */
(function(){
  "use strict";
  const FRESH_MS = 3 * 60 * 1000;
  const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.2 2.5 5.6 6.1.6-4.6 4.1 1.3 6-5.3-3.1-5.3 3.1 1.3-6L3.4 9.4l6.1-.6z"/></svg>';

  // The mark stays next to the name everywhere, so nobody takes a sheriff for a person.
  const BOT_MARK = '<i class="bot-mark" role="img" aria-label="봇, 게임 캐릭터">BOT</i>';
  const nameHtml = escapedName => `<span class="bot-name"><span>${escapedName}</span>${BOT_MARK}</span>`;

  function create({ sb, isHeld }){
    const posts = new Map();
    const checkedAt = new Map();
    let running = false;

    const at = id => posts.get(String(id || "")) || null;
    const of = store => store && !isHeld(store) && store.partnership_status !== "partnered" ? at(store.id) : null;

    // Asks once per store every few minutes. Resolves true when something on screen changed.
    async function sync(rows){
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
      }catch{ /* Without sheriffs the game works as before. */ }
      finally{ running = false; }
      return changed;
    }

    // Once a day a sheriff tries one weakened seat of mine and fails. The notice stays
    // for a day or until I visit the store again.
    let attack = null, attackAt = 0;
    async function currentAttack(){
      if(Date.now() - attackAt <= FRESH_MS) return attack;
      try{
        const { data, error } = await sb.rpc("biteboss_npc_challenges_v1045", {});
        if(!error && data){ attack = data.mine || null; attackAt = Date.now(); }
      }catch{ /* No notice then. */ }
      return attack;
    }
    const calm = id => { if(attack && String(attack.store_id) === String(id || "")) attack = null; };

    return Object.freeze({ of, at, sync, currentAttack, calm, leave:id => posts.delete(String(id || "")) });
  }

  window.BiteBossSheriff = Object.freeze({ create, STAR_SVG, nameHtml });
})();
