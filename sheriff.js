/* Game characters, kept apart from people. Guards patrol stores nobody holds; hunters take weakened seats of players. */
(function(){
  "use strict";
  const FRESH_MS = 60 * 1000;
  // One table, three signs: the boss wears the crown, the guard keeps the dish covered, the hunter comes with a fork.
  const GUARD_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.1 4.7a1.9 1.9 0 1 1 3.8 0c0 .5-.2 1-.5 1.300a8.500 8.500 0 0 1 7.200 8.400v.8H3.400v-.8A8.500 8.500 0 0 1 10.600 6a1.900 1.900 0 0 1-.5-1.300zM2.900 16.900h18.200a.7.7 0 0 1 .7.700c0 1.500-1.200 2.700-2.700 2.700H4.900a2.700 2.700 0 0 1-2.700-2.700.7.7 0 0 1 .7-.700z"/></svg>';
  const HUNTER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path transform="rotate(38 12 12)" d="M7.300 1.900a.95.95 0 0 1 1.900 0v5.300h1.850V1.900a.95.95 0 0 1 1.900 0v5.300h1.850V1.900a.95.95 0 0 1 1.900 0v6.700a4.200 4.200 0 0 1-3.150 4.060v8.690a1.550 1.550 0 0 1-3.100 0v-8.690A4.200 4.200 0 0 1 7.300 8.600z"/></svg>';

  // The mark stays next to the name everywhere, so nobody takes a character for a person.
  const BOT_MARK = '<i class="bot-mark" role="img" aria-label="봇, 게임 캐릭터">BOT</i>';
  const nameHtml = escapedName => `<span class="bot-name"><span>${escapedName}</span>${BOT_MARK}</span>`;
  const iconOf = who => who?.hunter ? HUNTER_SVG : GUARD_SVG;

  function create({ sb, isHeld, near }){
    const posts = new Map(), holds = new Map();
    let walking = [], coming = null, askedAt = 0, askedFrom = null, asking = null, clock = 0, bonus = 0;

    const at = id => holds.get(String(id || "")) || posts.get(String(id || "")) || null;
    const of = store => store && !isHeld(store) && store.partnership_status !== "partnered" ? at(store.id) : null;
    const moved = spot => Boolean(spot && (!askedFrom || Math.hypot(spot[0] - askedFrom[0], (spot[1] - askedFrom[1]) * .79) > .05));
    const fill = (box, rows) => {
      const same = rows.length === box.size && rows.every(([id, row]) => box.get(id)?.name === row.name);
      box.clear(); rows.forEach(([id, row]) => box.set(id, row));
      return !same;
    };

    // The characters around a place: where each one walks, what it holds, and whether a hunter is on its way to a seat of mine.
    // Asked once a minute, or sooner after a move of some kilometres. Resolves true when a store's mark changed.
    function sync(spot = near?.() || null){
      const age = Date.now() - askedAt;
      if(age <= FRESH_MS && !(moved(spot) && age > 3000)) return Promise.resolve(false);
      return asking ||= (async () => {
        let changed = false;
        askedAt = Date.now(); askedFrom = spot;
        try{
          const { data, error } = await sb.rpc("biteboss_bots_v1084", spot ? { p_lat:spot[0], p_lng:spot[1] } : {});
          if(!error && data){
            const list = key => Array.isArray(data[key]) ? data[key] : [];
            clock = new Date(data.now).getTime() - Date.now();
            bonus = Number(data.bonus || 0);
            coming = data.coming || null;
            walking = [...list("guards"), ...list("hunters").map(row => ({ ...row, hunter:true }))];
            changed = fill(posts, list("guards").filter(row => row.at_store).map(row => [String(row.at_store), { name:row.name }]));
            changed = fill(holds, list("holds").map(row => [String(row.store_id), { name:row.name, hunter:true }])) || changed;
          }
        }catch{ /* Without characters the game works as before. */ }
        asking = null;
        return changed;
      })();
    }

    // The server says when a character leaves and arrives; the place in between is worked out here.
    function placeOf(bot){
      const now = Date.now() + clock, from = new Date(bot.depart_at).getTime(), to = new Date(bot.arrive_at).getTime();
      const part = Math.min(1, Math.max(0, (now - from) / Math.max(1, to - from))), left = time => Math.max(1, Math.ceil((time - now) / 60000));
      return { point:[0, 1].map(i => bot.from[i] + (bot.to[i] - bot.from[i]) * part), resting:part <= 0 || part >= 1, minutes:left(to), leaves:left(from) };
    }
    async function comingToMe(){
      await sync();
      const left = coming ? new Date(coming.arrive_at).getTime() - Date.now() - clock : 0;
      return left > 0 ? { ...coming, minutes:Math.ceil(left / 60000) } : null;
    }
    // One store, wherever it is: who stands there now, and the hunters that took it before.
    async function logOf(storeId){
      const id = String(storeId || "");
      try{
        const { data, error } = await sb.rpc("biteboss_bots_v1084", { p_store_id:id });
        if(error || !data) return [];
        if(data.bonus != null) bonus = Number(data.bonus);
        posts.delete(id); holds.delete(id);
        if(data.here) (data.here.hunter ? holds : posts).set(id, data.here);
        return Array.isArray(data.log) ? data.log : [];
      }catch{ return []; }
    }

    // The guards that kept a store, latest first.
    async function patrolsOf(storeId){
      try{
        const { data, error } = await sb.rpc("biteboss_store_patrols_v1085", { p_store_id:String(storeId || "") });
        return !error && Array.isArray(data) ? data : [];
      }catch{ return []; }
    }

    const calm = id => { if(coming && String(coming.store_id) === String(id || "")) coming = null; };
    // A guard doubles the stay and pays for it.
    const stayAt = (store, seconds) => { const bot = of(store); return bot && !bot.hunter ? { seconds:seconds * 2, bonus } : { seconds, bonus:0 }; };

    return Object.freeze({ of, at, sync, walkers:() => walking, placeOf, comingToMe, logOf, patrolsOf, calm, stayAt, bonus:() => bonus,
      leave:id => { posts.delete(String(id || "")); holds.delete(String(id || "")); } });
  }

  window.BiteBossSheriff = Object.freeze({ create, GUARD_SVG, HUNTER_SVG, iconOf, nameHtml });
})();
