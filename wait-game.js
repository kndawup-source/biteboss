/* Games for the wait. Every game is one 30-second round played with taps, shares one frame (seconds, points, one line)
   and never touches the capture itself. The operator picks the game, for everyone or for a single store. */
(function(){
  "use strict";
  const ROUND = 30, MAX_SCORE = 100;
  const PAUSED = new Set(["hold", "outside", "low_accuracy", "cancelled"]);
  const LABELS = Object.freeze({ mole:"두더지 잡기", stack:"버거 쌓기", catch:"음식 받기", timing:"타이밍 맞추기", runner:"포크 넘기" });
  const HINTS = { mole:"열리면 탭하세요", stack:"탭해서 쌓으세요", catch:"접시를 움직여 받으세요", timing:"빨간 칸에서 탭하세요", runner:"탭하면 점프" };
  const RED = "#d72f38", LINE = "#3d3d46", PLATE = "#1d1d22";
  const CROWN_PATH = "M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z";
  const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="2 2 20 20" fill="#fff">${body}</svg>`;
  const CROWN = svg(`<path d="${CROWN_PATH}"/>`);
  const BOMB = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 24 24"><circle cx="11" cy="14.5" r="7.5" fill="#8b8b95"/><path d="M8 11.5a4 4 0 0 1 2.4-1.6" fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/><path d="m15.6 8.6 1.5-1.7q1.2-1.2 2.6-.4" fill="none" stroke="#c9c9d0" stroke-width="1.6" stroke-linecap="round"/><path d="m20.6 3.4.5 2 1.9.6-1.9.7-.5 2-.7-2-1.9-.7 1.9-.6z" fill="#ff5a63"/></svg>';
  let game = null;

  const bestKey = kind => `biteboss-game-best-${kind}`;
  const readBest = kind => { try{ return Number(localStorage.getItem(bestKey(kind))) || 0; }catch{ return 0; } };
  const saveBest = (kind, value) => { try{ localStorage.setItem(bestKey(kind), String(value)); }catch{} };
  const between = (low, high) => low + Math.random() * (high - low);

  // Which game a store plays: its own choice first, then the default. "" means no game.
  function pick(config, storeId){
    if(String(config?.wait_game_enabled ?? "true").toLowerCase() === "false") return "";
    let own = config?.wait_game_stores;
    if(typeof own === "string"){ try{ own = JSON.parse(own); }catch{ own = null; } }
    const chosen = String(own?.[String(storeId || "")]?.game || "");
    if(chosen === "off") return "";
    const kind = LABELS[chosen] ? chosen : String(config?.wait_game_kind || "");
    return LABELS[kind] ? kind : "mole";
  }

  // A picture, an emoji or the built-in drawing: as markup for plates and as a drawing for the canvas games.
  function asset(source, builtIn, onBadge){
    const value = String(source || "").trim(), isPicture = /^(https:|blob:)/.test(value), emoji = value && !isPicture ? value : "";
    const picture = new Image();
    picture.decoding = "async";
    picture.src = isPicture ? value : `data:image/svg+xml,${encodeURIComponent(builtIn)}`;
    const ready = () => picture.complete && picture.naturalWidth > 0;
    return {
      builtIn:!value,
      html(){
        if(emoji){ const span = document.createElement("span"); span.className = "wait-game-emoji"; span.textContent = emoji; return span.outerHTML; }
        return isPicture && ready() ? `<img src="${value.replace(/"/g, "%22")}" alt="" draggable="false">` : builtIn;
      },
      draw(ctx, x, y, size){
        if(onBadge){ ctx.fillStyle = RED; ctx.beginPath(); ctx.arc(x, y, size / 2, 0, Math.PI * 2); ctx.fill(); size *= .62; }
        if(emoji){
          ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.font = `${size * .84}px system-ui, "Apple Color Emoji", sans-serif`;
          ctx.fillText(emoji, x, y + size * .04);
          return;
        }
        if(!ready()) return;
        const scale = Math.min(size / picture.naturalWidth, size / picture.naturalHeight);
        ctx.drawImage(picture, x - picture.naturalWidth * scale / 2, y - picture.naturalHeight * scale / 2, picture.naturalWidth * scale, picture.naturalHeight * scale);
      }
    };
  }

  /* ---- the five games: each gets the stage and answers step(seconds), press(x, y, target), reset() ---- */

  function mole({ stage, art, api }){
    // Nine covered plates. A lid lifts, and the hand slams it shut on whatever was underneath.
    const plate = '<svg class="wait-game-plate" viewBox="0 0 120 30"><ellipse cx="60" cy="15" rx="59" ry="13.500"/><ellipse cx="60" cy="13.500" rx="43" ry="8"/></svg>';
    const lid = '<svg class="wait-game-lid" viewBox="0 0 120 80"><defs><linearGradient id="waitGameLid" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b5b66"/><stop offset=".55" stop-color="#34343c"/><stop offset="1" stop-color="#25252b"/></linearGradient></defs><circle cx="60" cy="8" r="6"/><path d="M10 68a50 54 0 0 1 100 0z"/><rect x="4" y="67" width="112" height="8" rx="4"/><path class="shine" d="M23 54a38 39 0 0 1 20-26"/></svg>';
    stage.innerHTML = `<div class="wait-game-board">${`<div class="wait-game-cell"><div class="wait-game-set">${plate}${lid}<span class="wait-game-pop"></span><i class="wait-game-ring"></i></div></div>`.repeat(9)}</div>`;
    const cells = [...stage.querySelectorAll(".wait-game-cell")].map(node => ({ node, pop:node.querySelector(".wait-game-pop"), kind:"", until:0, free:0 }));
    let clock = 0, next = .25;
    const hide = cell => { cell.kind = ""; cell.free = clock + .3; if(cell.node.classList.contains("is-up")) cell.node.classList.replace("is-up", "is-shut"); };
    function show(){
      const pace = api.pace();
      next = api.running() ? .64 - pace * .26 : 1;
      const free = cells.filter(cell => !cell.kind && cell.free <= clock);
      if(!free.length) return;
      const cell = free[Math.floor(Math.random() * free.length)], luck = Math.random();
      cell.kind = !api.running() || pace < .05 ? "face" : luck < .12 ? "bonus" : luck < .3 ? "bomb" : "face";
      cell.until = clock + (api.running() ? (1.15 - pace * .4) * (cell.kind === "bonus" ? .75 : 1) : 1.6);
      cell.pop.innerHTML = art[cell.kind].html();
      cell.node.classList.remove("is-hit", "is-shut");
      cell.node.classList.toggle("is-coin", art[cell.kind].builtIn || (cell.kind === "bonus" && art.bonusOnBadge));
      cell.node.dataset.kind = cell.kind;
      cell.node.classList.add("is-up");
    }
    return {
      reset(){ cells.forEach(hide); next = .35; },
      step(delta){
        clock += delta;
        cells.forEach(cell => { if(cell.kind && clock >= cell.until) hide(cell); });
        next -= delta;
        if(next <= 0) show();
      },
      press(x, y, target){
        const node = target.closest?.(".wait-game-cell"), cell = cells.find(item => item.node === node);
        if(!cell?.kind) return false;
        const gain = { face:1, bonus:3, bomb:-2 }[cell.kind];
        const box = node.getBoundingClientRect(), frame = stage.getBoundingClientRect();
        cell.node.classList.add("is-hit");
        hide(cell);
        return () => api.add(gain, box.left - frame.left + box.width / 2, box.top - frame.top + box.height * .16);
      }
    };
  }

  function stack({ canvas, art, api }){
    const { ctx, size } = canvas(), H = 26;
    const FILL = [["#6b3a24", 7], ["#ffc94a", 4], ["#e5484d", 6], ["#f4e6ea", 5]];
    let layers, moving, falling, lift, flash;
    const base = () => Math.min(170, size.w * .46);
    const spawn = () => { const last = layers[layers.length - 1]; moving = { w:last.w, x:0, dir:layers.length % 2 ? 1 : -1, t:0 }; moving.x = moving.dir > 0 ? moving.w / 2 : size.w - moving.w / 2; };
    function reset(){ layers = [{ x:size.w / 2, w:base(), bun:true }]; falling = []; lift = 0; flash = 0; spawn(); }
    function slab(x, y, w, at, bun){
      ctx.fillStyle = bun ? "#e6a24c" : FILL[at % FILL.length][0];
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - H + 2, w, H - 3, bun ? 11 : FILL[at % FILL.length][1]); ctx.fill();
    }
    return {
      reset,
      step(delta){
        const speed = 120 + Math.min(150, (layers.length - 1) * 9);
        moving.x += moving.dir * speed * delta;
        if(moving.x > size.w - moving.w / 2){ moving.x = size.w - moving.w / 2; moving.dir = -1; }
        if(moving.x < moving.w / 2){ moving.x = moving.w / 2; moving.dir = 1; }
        const want = Math.max(0, (layers.length + 1) * H - size.h * .52);
        lift += (want - lift) * Math.min(1, delta * 9);
        flash = Math.max(0, flash - delta * 3);
        falling.forEach(piece => { piece.v += 1500 * delta; piece.y += piece.v * delta; });
        falling = falling.filter(piece => piece.y < size.h + 60);
        const ground = size.h - 12 + lift;
        ctx.fillStyle = PLATE; ctx.strokeStyle = LINE; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(size.w / 2, ground - 2, base() * .72, 10, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        layers.forEach((layer, at) => { const y = ground - at * H; if(y > -H && y < size.h + H) slab(layer.x, y, layer.w, at - 1, layer.bun); });
        falling.forEach(piece => slab(piece.x, piece.y, piece.w, piece.at));
        const top = ground - layers.length * H;
        slab(moving.x, top - 6, moving.w, layers.length - 1);
        art.face.draw(ctx, moving.x, top - H - 23, 40);
        if(flash > 0){ ctx.globalAlpha = flash; ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; const last = layers[layers.length - 1]; ctx.beginPath(); ctx.roundRect(last.x - last.w / 2 - 5, ground - layers.length * H + 1, last.w + 10, H + 2, 12); ctx.stroke(); ctx.globalAlpha = 1; }
      },
      press(){
        const last = layers[layers.length - 1], offset = moving.x - last.x, left = last.w - Math.abs(offset), at = layers.length - 1;
        const y = size.h - 12 + lift - layers.length * H;
        if(left <= 8){
          // A miss drops the piece and hands back a wider one, so the round goes on.
          falling.push({ x:moving.x, y, w:moving.w, v:0, at });
          spawn(); moving.w = Math.min(base(), Math.max(moving.w, base() * .6));
          last.w = Math.max(last.w, moving.w);
          return () => api.add(0, moving.x, y);
        }
        const perfect = Math.abs(offset) < 6;
        const placed = perfect ? { x:last.x, w:Math.min(base(), last.w + 6) } : { x:last.x + offset / 2, w:left };
        if(!perfect) falling.push({ x:offset > 0 ? placed.x + placed.w / 2 + Math.abs(offset) / 2 : placed.x - placed.w / 2 - Math.abs(offset) / 2, y, w:Math.abs(offset), v:0, at });
        else flash = 1;
        layers.push(placed);
        spawn();
        return () => api.add(perfect ? 2 : 1, placed.x, Math.max(30, y - 60));
      }
    };
  }

  function catcher({ canvas, art, api }){
    const { ctx, size } = canvas();
    let items, plate, next;
    const line = () => size.h - 30, width = () => Math.min(104, size.w * .3);
    return {
      reset(){ items = []; plate = size.w / 2; next = .2; },
      step(delta){
        const pace = api.pace();
        next -= delta;
        if(next <= 0){
          const luck = Math.random();
          items.push({ x:between(26, size.w - 26), y:-24, kind:!api.running() || luck < .62 ? "face" : luck < .75 ? "bonus" : "bomb", v:size.h * (api.running() ? between(.5, .62) + pace * .4 : .34) });
          next = api.running() ? .68 - pace * .28 : 1.1;
        }
        plate = Math.max(width() / 2, Math.min(size.w - width() / 2, plate));
        items = items.filter(item => {
          item.y += item.v * delta;
          if(api.running() && !item.past && item.y > line() - 14){
            item.past = true;
            if(Math.abs(item.x - plate) < width() / 2 + 6){ api.add({ face:1, bonus:3, bomb:-2 }[item.kind], item.x, line() - 56); return false; }
          }
          return item.y < size.h + 30;
        });
        items.forEach(item => art[item.kind].draw(ctx, item.x, item.y, 42));
        ctx.fillStyle = "#fff";
        ctx.beginPath(); ctx.ellipse(plate, line(), width() / 2, 11, 0, 0, Math.PI); ctx.lineTo(plate - width() / 2, line()); ctx.fill();
        ctx.fillRect(plate - width() / 2, line() - 3, width(), 4);
        ctx.fillRect(plate - 15, line() + 10, 30, 4);
      },
      move(x){ plate = x; },
      press(x){ plate = x; return () => {}; }
    };
  }

  function timing({ canvas, art, api }){
    const { ctx, size } = canvas();
    let at, dir, zone, lock, glow;
    const place = () => { const wide = .3 - api.pace() * .14, old = zone?.at ?? .5; let where = between(.04, .96 - wide); if(Math.abs(where - old) < .15) where = (where + .4) % (.92 - wide) + .04; zone = { at:where, wide }; };
    return {
      reset(){ at = 0; dir = 1; lock = 0; glow = 0; zone = null; place(); },
      step(delta){
        const inset = 26, long = size.w - inset * 2, y = size.h * .58, tall = 34;
        lock = Math.max(0, lock - delta); glow = Math.max(0, glow - delta * 3.5);
        if(!lock) at += dir * delta / (1.15 - api.pace() * .45);
        if(at > 1){ at = 1; dir = -1; } if(at < 0){ at = 0; dir = 1; }
        ctx.fillStyle = PLATE; ctx.strokeStyle = LINE; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.roundRect(inset, y, long, tall, 17); ctx.fill(); ctx.stroke();
        ctx.save(); ctx.beginPath(); ctx.roundRect(inset + 1, y + 1, long - 2, tall - 2, 16); ctx.clip();
        ctx.fillStyle = RED; ctx.fillRect(inset + zone.at * long, y, zone.wide * long, tall);
        ctx.fillStyle = "#fff"; ctx.fillRect(inset + (zone.at + zone.wide * .36) * long, y, zone.wide * .28 * long, tall);
        ctx.restore();
        const x = inset + at * long;
        ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(x - 3, y - 12, 6, tall + 24, 3); ctx.fill();
        art.face.draw(ctx, x, y - 46, 60 + glow * 14);
      },
      press(){
        if(lock) return false;
        const inside = (at - zone.at) / zone.wide, hit = inside >= 0 && inside <= 1, centre = inside >= .32 && inside <= .68;
        const x = 26 + at * (size.w - 52);
        lock = .22;
        if(hit){ glow = 1; place(); }
        return () => api.add(hit ? centre ? 2 : 1 : 0, x, size.h * .58 - 110);
      }
    };
  }

  function runner({ canvas, art, api }){
    const { ctx, size } = canvas(), left = 26, body = 46, gravity = 2300, jump = 700;
    let y, vy, next, forks, safe;
    function fork(x, ground, height){
      ctx.beginPath();
      ctx.moveTo(x + 6.5, ground); ctx.lineTo(x + 6.5, ground - height + 15);
      ctx.moveTo(x + 1.5, ground - height); ctx.lineTo(x + 1.5, ground - height + 9);
      ctx.quadraticCurveTo(x + 1.5, ground - height + 15, x + 6.5, ground - height + 15);
      ctx.quadraticCurveTo(x + 11.5, ground - height + 15, x + 11.5, ground - height + 9);
      ctx.lineTo(x + 11.5, ground - height);
      ctx.moveTo(x + 6.5, ground - height); ctx.lineTo(x + 6.5, ground - height + 12);
      ctx.stroke();
    }
    return {
      reset(){ y = 0; vy = 0; next = .7; forks = []; safe = 0; },
      step(delta){
        const ground = Math.round(size.h * .72), pace = api.pace();
        if(api.running()){
          y += vy * delta; vy -= gravity * delta;
          if(y <= 0){ y = 0; vy = 0; }
          safe = Math.max(0, safe - delta);
          next -= delta;
          if(next <= 0){ forks.push({ x:size.w + 10, w:pace > .25 && Math.random() < .3 ? 30 : 13, h:between(32, 48) }); next = between(.82, 1.35) - pace * .2; }
          forks.forEach(item => {
            item.x -= (200 + pace * 150) * delta;
            if(!item.done && item.x + item.w < left){ item.done = true; if(!item.hit) api.add(1, left + body / 2, ground - 110); }
            if(!item.hit && !safe && item.x + 4 < left + body - 11 && item.x + item.w - 4 > left + 11 && y < item.h - 7){ item.hit = true; safe = .8; api.add(-2, left + body / 2, ground - 110); }
          });
          forks = forks.filter(item => item.x > -40);
        }
        ctx.strokeStyle = LINE; ctx.lineWidth = 2; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(0, ground); ctx.lineTo(size.w, ground); ctx.stroke();
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 3;
        forks.forEach(item => { fork(item.x, ground, item.h); if(item.w > 20) fork(item.x + 17, ground, item.h - 5); });
        ctx.globalAlpha = safe && Math.floor(safe * 12) % 2 ? .3 : 1;
        art.face.draw(ctx, left + body / 2, ground - body / 2 - y - 1, body);
        ctx.globalAlpha = 1;
      },
      press(){ if(y === 0) vy = jump; return () => {}; }
    };
  }

  const GAMES = { mole, stack, catch:catcher, timing, runner };

  /* ---- the frame around every game ---- */

  function start(host, { kind = "mole", character = "", bonus = "", bomb = "", onScore = null } = {}){
    stop();
    if(!host) return null;
    if(!GAMES[kind]) kind = "mole";
    const screen = host.closest(".takeover-screen,.wait-game-demo") || host;
    const points = screen.querySelector(".wait-game-points");
    host.hidden = false;
    host.dataset.game = kind;
    host.innerHTML = '<div class="wait-game-stage" aria-hidden="true"></div><p class="wait-game-note" aria-hidden="true"><b></b><img alt="" hidden><span></span></p>';
    const stage = host.querySelector(".wait-game-stage"), note = host.querySelector(".wait-game-note span"), now = host.querySelector(".wait-game-note b"), face = host.querySelector(".wait-game-note img");
    face.addEventListener("error", () => { face.hidden = true; });
    const state = { frame:0, last:0, played:0, score:0, best:readBest(kind), running:false, over:false, overAt:0, top:null, sent:0 };
    const surfaces = [];
    const art = { face:asset(character, CROWN), bonus:asset(bonus || character, CROWN, !bonus), bomb:asset(bomb, BOMB), bonusOnBadge:!bonus };

    const isPaused = () => PAUSED.has(screen.dataset.status);

    function canvas(){
      const node = document.createElement("canvas"), ctx = node.getContext("2d"), size = { w:0, h:0 };
      stage.append(node);
      const fit = () => {
        const box = stage.getBoundingClientRect(), ratio = Math.min(3, window.devicePixelRatio || 1);
        if(!box.width || !box.height || (Math.round(box.width) === size.w && Math.round(box.height) === size.h)) return false;
        size.w = Math.round(box.width); size.h = Math.round(box.height);
        node.width = Math.round(size.w * ratio); node.height = Math.round(size.h * ratio);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        return true;
      };
      fit();
      surfaces.push({ ctx, size, fit });
      return { ctx, size };
    }

    function paint(){
      // The score belongs to the game: under it, beside the mark to beat.
      (points || now).textContent = state.running ? `${state.score}점` : "";
      const top = state.top;
      // The store's best stands here; until someone has one, my own.
      const goal = top && state.score <= top.score ? `${top.mine ? "내가 1등" : `1등 ${top.name}`} · ${top.score}점` : top ? "신기록!" : state.best > state.score ? `내 최고 ${state.best}점` : "";
      const chasing = Boolean(top?.avatar) && state.running && !state.over && state.score <= top.score;
      if(chasing && face.getAttribute("src") !== top.avatar) face.src = top.avatar;
      face.hidden = !chasing;
      note.textContent = state.over ? "탭하면 다시" : state.running ? goal : HINTS[kind];
    }

    const api = {
      running:() => state.running && !state.over,
      pace:() => state.running ? Math.min(1, state.played / ROUND) : 0,
      add(gain, x, y){
        if(!state.running || state.over) return;
        state.score = Math.max(0, Math.min(MAX_SCORE, state.score + gain));
        if(state.score > state.best){ state.best = state.score; saveBest(kind, state.best); }
        const mark = document.createElement("b");
        mark.className = `wait-game-gain${gain > 0 ? "" : " is-loss"}`;
        mark.textContent = gain > 0 ? `+${gain}` : gain ? `−${-gain}` : "빗나감";
        mark.style.left = `${Math.round(x)}px`; mark.style.top = `${Math.round(y)}px`;
        mark.addEventListener("animationend", () => mark.remove());
        stage.append(mark);
        paint();
      }
    };
    screen.classList.toggle("is-board", !isPaused());
    const play = GAMES[kind]({ stage, canvas, art, api });

    // Each finished round is reported once, and only when it beats the last one reported.
    function report(){
      if(!onScore || state.score <= state.sent) return;
      state.sent = state.score;
      onScore(state.score);
    }

    function reset(){
      Object.assign(state, { played:0, score:0, over:false });
      play.reset();
      paint();
    }

    const spot = event => { const box = stage.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]; };

    function press(event){
      if(!host.contains(event.target)) return;
      if(event.cancelable) event.preventDefault();
      if(isPaused()) return;
      if(state.over){ if(performance.now() - state.overAt > 600) reset(); return; }
      const result = play.press(...spot(event), event.target);
      if(!result) return;
      if(!state.running){ state.running = true; state.played = 0; screen.classList.add("is-running"); paint(); }
      result();
    }

    function move(event){
      if(play.move && !isPaused() && !state.over) play.move(spot(event)[0]);
    }

    function loop(now){
      const delta = Math.min(.05, (now - (state.last || now)) / 1000), paused = isPaused();
      state.last = now;
      // Away from the store the big number and one line are enough, unless a round is on.
      screen.classList.toggle("is-board", screen.dataset.status !== "cancelled" && (!paused || state.running));
      if(!paused && !state.over){
        if(surfaces.some(surface => surface.fit()) && !state.running) play.reset();
        surfaces.forEach(({ ctx, size }) => ctx.clearRect(0, 0, size.w, size.h));
        if(state.running) state.played += delta;
        play.step(delta);
        if(state.played >= ROUND){
          state.over = true;
          state.overAt = performance.now();
          if(kind === "mole") play.reset();
          paint();
          report();
        }
      }
      state.frame = requestAnimationFrame(loop);
    }

    reset();
    host.addEventListener("pointerdown", press);
    window.addEventListener("pointermove", move);
    state.frame = requestAnimationFrame(loop);
    game = { setTop(top){
      if(!top?.name) return;
      state.top = { name:String(top.name), score:Number(top.score) || 0, mine:top.mine === true, avatar:String(top.avatar_url || "") };
      paint();
    }, end(){
      if(!state.over) report();
      cancelAnimationFrame(state.frame);
      screen.classList.remove("is-board", "is-running");
      host.removeEventListener("pointerdown", press);
      window.removeEventListener("pointermove", move);
      if(points) points.textContent = "";
      host.hidden = true;
      host.innerHTML = "";
    } };
    return game;
  }

  function stop(){
    const running = game;
    game = null;
    running?.end();
  }

  window.BiteBossWaitGame = Object.freeze({ start, stop, pick, LABELS, CROWN, BOMB });
})();
