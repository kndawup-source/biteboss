/* Games for the wait. Every game is one 30-second round played with taps, shares one frame (seconds, points, one line)
   and never touches the capture itself. The operator picks the game, for everyone or for a single store. */
(function(){
  "use strict";
  const ROUND = 30, MAX_SCORE = 100;
  const PAUSED = new Set(["hold", "outside", "low_accuracy", "cancelled"]);
  const LABELS = Object.freeze({ mole:"두더지 잡기", stack:"높이 쌓기", catch:"음식 받기", timing:"타이밍 맞추기", runner:"장애물 넘기" });
  const HINTS = { mole:"열리면 탭하세요", stack:"탭해서 쌓으세요", catch:"접시를 움직여 받으세요", timing:"빨간 칸에서 탭하세요", runner:"탭하면 점프" };
  const RED = "#d72f38";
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

  // What can be changed in each game: [key, name, where it shows, shape]. Every game keeps a set of its own.
  const SLOTS = Object.freeze({
    mole:[["character", "캐릭터", "1점"], ["bonus", "보너스", "3점"], ["bomb", "폭탄", "피할 것"]],
    stack:[["character", "캐릭터", "재료 위"], ["bun", "바닥", "맨 아래", "wide"], ["layer1", "재료 1", "첫 번째", "wide"], ["layer2", "재료 2", "두 번째", "wide"], ["layer3", "재료 3", "세 번째", "wide"], ["layer4", "재료 4", "네 번째", "wide"]],
    catch:[["character", "음식", "1점"], ["bonus", "보너스", "3점"], ["bomb", "폭탄", "피할 것"], ["plate", "접시", "받는 그릇", "bowl"]],
    timing:[["character", "가운데", "다이얼 중앙"]],
    runner:[["character", "캐릭터", "달리는 쪽"], ["obstacle", "장애물", "넘을 것", "free"], ["back", "배경", "뒤쪽 소품", "free"]]
  });
  const TIPS = Object.freeze({
    mole:"배경이 투명한 PNG가 좋습니다. 일반 사진은 동그랗게 잘립니다.",
    stack:"바닥과 재료는 가로로 긴 그림이 좋습니다. 일반 사진은 가운데만 띠처럼 나옵니다.",
    catch:"접시는 옆에서 본 그릇 그림이 좋습니다. 배경이 투명한 PNG를 권합니다.",
    timing:"매장 로고나 대표 메뉴가 잘 어울립니다.",
    runner:"장애물은 세로로 긴 그림이 좋습니다. 배경이 투명한 PNG를 권합니다."
  });
  const parsed = value => { if(typeof value === "string"){ try{ value = JSON.parse(value); }catch{ value = null; } } return value && typeof value === "object" && !Array.isArray(value) ? value : {}; };
  const sharedKind = config => LABELS[config?.wait_game_kind] ? config.wait_game_kind : "mole";

  // Sets saved before every game had its own belong to the game that was played with them.
  function sets(row, home){
    const own = parsed(row?.art), out = {};
    for(const kind of Object.keys(SLOTS)){
      const from = own[kind] || (!row?.art && kind === home ? row : null);
      const set = Object.fromEntries(SLOTS[kind].map(([name]) => [name, String(from?.[name] || "").trim()]).filter(([, value]) => value));
      if(Object.keys(set).length) out[kind] = set;
    }
    return out;
  }
  const sharedArt = config => sets({ art:config?.wait_game_art || null, character:config?.wait_game_character, bonus:config?.wait_game_bonus, bomb:config?.wait_game_bomb }, sharedKind(config));
  function storeArt(config, storeId){
    const row = parsed(config?.wait_game_stores)[String(storeId || "")];
    return sets(row, LABELS[row?.game] ? row.game : sharedKind(config));
  }
  // The pictures a store plays this game with: its own first, then everyone's. Empty ones fall back to the built-in drawings.
  const art = (config, storeId, kind = pick(config, storeId)) => ({ ...sharedArt(config)[kind], ...storeArt(config, storeId)[kind] });

  // A picture, an emoji or the built-in drawing: as markup for plates and as a drawing for the canvas games.
  function asset(source, builtIn, look){
    const value = String(source || "").trim(), isPicture = /^(https:|blob:)/.test(value), emoji = value && !isPicture ? value : "";
    const picture = new Image();
    picture.decoding = "async";
    picture.src = isPicture ? value : `data:image/svg+xml,${encodeURIComponent(builtIn)}`;
    const ready = () => picture.complete && picture.naturalWidth > 0;
    return {
      builtIn:!value,
      picture:() => isPicture && ready() ? picture : null,
      ratio:() => picture.naturalWidth / picture.naturalHeight || 1,
      html(){
        if(emoji){ const span = document.createElement("span"); span.className = "wait-game-emoji"; span.textContent = emoji; return span.outerHTML; }
        return isPicture && ready() ? `<img src="${value.replace(/"/g, "%22")}" alt="" draggable="false">` : builtIn;
      },
      // The same coin as on the plates: white for a point, red for the bonus. Own pictures stand without one.
      draw(ctx, x, y, size, { turn = 0 } = {}){
        const coin = look === "bonus" || (look === "face" && !value);
        ctx.save(); ctx.translate(x, y); if(turn) ctx.rotate(turn);
        if(coin){
          ctx.fillStyle = look === "bonus" ? RED : "#fff"; oval(ctx, 0, 0, size / 2, size / 2); ctx.fill();
          ctx.strokeStyle = look === "bonus" ? "rgba(255,255,255,.45)" : "#dcdcd8"; ctx.lineWidth = 1.2; oval(ctx, 0, 0, size / 2 - 3.2, size / 2 - 3.2); ctx.stroke();
          size *= .62;
        }
        if(emoji){
          ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.font = `${size * .84}px system-ui, "Apple Color Emoji", sans-serif`;
          ctx.fillText(emoji, 0, size * .04);
        }else if(coin && !value){
          ctx.scale(size / 20, size / 20); ctx.translate(-12, -12);
          ctx.fillStyle = look === "bonus" ? "#fff" : "#111"; ctx.fill(CROWN_SHAPE);
        }else if(ready()){
          const scale = Math.min(size / picture.naturalWidth, size / picture.naturalHeight), w = picture.naturalWidth * scale, h = picture.naturalHeight * scale;
          ctx.drawImage(picture, -w / 2, -h / 2, w, h);
        }
        ctx.restore();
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

  /* ---- one set of materials for the drawn games: the covered plates of the first game ---- */

  const CROWN_SHAPE = new Path2D(CROWN_PATH);
  const shade = (ctx, x0, y0, x1, y1, ...colors) => { const fill = ctx.createLinearGradient(x0, y0, x1, y1); colors.forEach((color, at) => fill.addColorStop(at / (colors.length - 1), color)); return fill; };
  const STEEL = ["#5b5b66", "#34343c", "#25252b"], SILVER = ["#f6f6f8", "#b9b9c2", "#6e6e79"];

  function oval(ctx, x, y, rx, ry){ ctx.beginPath(); ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), 0, 0, Math.PI * 2); }
  function drawPlate(ctx, x, y, rx, ry){
    ctx.lineWidth = 1.5;
    oval(ctx, x, y, rx, ry); ctx.fillStyle = "#1a1a1f"; ctx.fill(); ctx.strokeStyle = "#3a3a43"; ctx.stroke();
    oval(ctx, x, y - ry * .12, rx * .73, ry * .6); ctx.fillStyle = "#111114"; ctx.fill(); ctx.strokeStyle = "#2a2a31"; ctx.stroke();
  }
  function drawLid(ctx, x, y, w){
    const h = w * .5;
    ctx.fillStyle = shade(ctx, x - w / 2, y - h, x + w / 2, y, ...STEEL);
    oval(ctx, x, y - h - w * .03, w * .05, w * .05); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x, y - w * .05, w * .46, h * .92, 0, Math.PI, Math.PI * 2); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.roundRect(x - w / 2, y - w * .06, w, w * .06, w * .03); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.3)"; ctx.lineWidth = w * .025; ctx.lineCap = "round";
    ctx.beginPath(); ctx.ellipse(x, y - w * .05, w * .35, h * .7, 0, Math.PI * 1.1, Math.PI * 1.33); ctx.stroke();
  }

  // What runs off the stage fades out instead of being cut.
  function fade(ctx, x0, y0, x1, y1){
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = shade(ctx, x0 === x1 ? 0 : x0, y0 === y1 ? 0 : y0, x0 === x1 ? 0 : x1, y0 === y1 ? 0 : y1, "#000", "rgba(0,0,0,0)");
    ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) || ctx.canvas.width, Math.abs(y1 - y0) || ctx.canvas.height);
    ctx.globalCompositeOperation = "source-over";
  }

  // Rings and crumbs: what a touch leaves behind.
  function effects(ctx){
    let rings = [], bits = [];
    return {
      clear(){ rings = []; bits = []; },
      ring(x, y, rx, ry, color = "#fff"){ rings.push({ x, y, rx, ry, color, t:0 }); },
      crumbs(x, y, color, count = 7){ for(let i = 0; i < count; i += 1) bits.push({ x:x + between(-16, 16), y, vx:between(-130, 130), vy:between(-250, -90), r:between(1.5, 3.2), color, t:0 }); },
      draw(delta){
        rings = rings.filter(ring => (ring.t += delta / .4) < 1);
        rings.forEach(ring => { const grow = .7 + .6 * (1 - (1 - ring.t) ** 2); ctx.globalAlpha = 1 - ring.t; ctx.strokeStyle = ring.color; ctx.lineWidth = 2.5; oval(ctx, ring.x, ring.y, ring.rx * grow, ring.ry * grow); ctx.stroke(); });
        bits = bits.filter(bit => (bit.t += delta / .55) < 1);
        bits.forEach(bit => { bit.vy += 900 * delta; bit.x += bit.vx * delta; bit.y += bit.vy * delta; ctx.globalAlpha = 1 - bit.t; ctx.fillStyle = bit.color; oval(ctx, bit.x, bit.y, bit.r, bit.r); ctx.fill(); });
        ctx.globalAlpha = 1;
      }
    };
  }

  function stack({ canvas, art, api }){
    const { ctx, size } = canvas(), H = 26, fx = effects(ctx);
    const FOOD = [["#8a5238", "#4a2617"], ["#ffdc7c", "#eda92f"], ["#f2686b", "#bb2a32"], ["#f3bd70", "#bf752c"]];
    let layers, moving, falling, lift, land, bounce;
    const base = () => Math.min(170, size.w * .46);
    const spawn = () => { const last = layers[layers.length - 1]; moving = { w:last.w, x:0, dir:layers.length % 2 ? 1 : -1 }; moving.x = moving.dir > 0 ? moving.w / 2 : size.w - moving.w / 2; };
    function reset(){ layers = [{ x:size.w / 2, w:base(), bun:true }]; falling = []; lift = 0; land = 0; bounce = 0; fx.clear(); spawn(); }
    function slab(x, y, w, at, bun, turn = 0){
      const kind = bun ? -1 : at % FOOD.length, h = H - 1.5, left = -w / 2, top = -h, own = art[bun ? "bun" : `layer${kind + 1}`].picture();
      ctx.save(); ctx.translate(x, y - 1); if(turn) ctx.rotate(turn);
      // An own picture is cut to the width that is left, like the food itself.
      if(own){ const part = Math.min(1, w / base()); ctx.drawImage(own, own.naturalWidth * (1 - part) / 2, 0, own.naturalWidth * part, own.naturalHeight, left, top, w, h); ctx.restore(); return; }
      ctx.fillStyle = shade(ctx, 0, top, 0, 0, ...(bun ? ["#f3bd70", "#bf752c"] : FOOD[kind]));
      ctx.beginPath(); ctx.roundRect(left, top, w, h, bun ? [6, 6, 13, 13] : [11, 5, 9, 7][kind]); ctx.fill();
      // Cheese melts over whatever lies under it.
      if(kind === 1 && w > 34) [[.2, 7, 8], [.52, 9, 5], [.8, 7, 9]].forEach(([place, wide, drop]) => { const px = left + w * place, half = wide * Math.min(1, w / 90); ctx.beginPath(); ctx.moveTo(px - half * 1.5, -1); ctx.quadraticCurveTo(px - half, drop + 3, px, drop); ctx.quadraticCurveTo(px + half, drop - 3, px + half * 1.5, -1); ctx.fill(); });
      ctx.lineCap = "round"; ctx.lineWidth = 2;
      if(w > 26){
        ctx.strokeStyle = "rgba(255,255,255,.34)"; ctx.beginPath(); ctx.moveTo(left + 10, top + 4.5); ctx.lineTo(left + Math.max(14, w * .42), top + 4.5); ctx.stroke();
      }
      ctx.restore();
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
        land = Math.max(0, land - delta / .12); bounce = Math.max(0, bounce - delta / .3);
        falling.forEach(piece => { piece.v += 1500 * delta; piece.y += piece.v * delta; piece.turn += piece.spin * delta; });
        falling = falling.filter(piece => piece.y < size.h + 60);
        const ground = size.h - 18 + lift, top = ground - layers.length * H, last = layers[layers.length - 1];
        // A spot of light falls on the place to hit.
        ctx.fillStyle = shade(ctx, 0, 0, 0, Math.max(1, top + H), "rgba(255,255,255,0)", "rgba(255,255,255,.07)");
        ctx.fillRect(last.x - last.w / 2, 0, last.w, Math.max(0, top + H));
        drawPlate(ctx, size.w / 2, ground + 1, base() * .78, 15);
        layers.forEach((layer, at) => { const y = ground - at * H - (at === layers.length - 1 ? land * 7 : 0) + Math.sin(bounce * Math.PI) * 2.5 * Math.min(1, at / 4); if(y > -H && y < size.h + H) slab(layer.x, y, layer.w, at - 1, layer.bun); });
        if(lift > 4) fade(ctx, 0, size.h, 0, size.h - 70);
        falling.forEach(piece => slab(piece.x, piece.y, piece.w, piece.at, false, piece.turn));
        slab(moving.x, top - 8, moving.w, layers.length - 1);
        art.face.draw(ctx, moving.x, top - H - 29, 44, { turn:moving.dir * .1 });
        fx.draw(delta);
      },
      press(){
        const last = layers[layers.length - 1], offset = moving.x - last.x, left = last.w - Math.abs(offset), at = layers.length - 1;
        const y = size.h - 18 + lift - layers.length * H;
        if(left <= 8){
          // A miss drops the piece and hands back a wider one, so the round goes on.
          falling.push({ x:moving.x, y, w:moving.w, v:0, at, turn:0, spin:moving.dir * 2.4 });
          spawn(); moving.w = Math.min(base(), Math.max(moving.w, base() * .6));
          last.w = Math.max(last.w, moving.w);
          return () => api.add(0, moving.x, y);
        }
        const perfect = Math.abs(offset) < 6;
        const placed = perfect ? { x:last.x, w:Math.min(base(), last.w + 6) } : { x:last.x + offset / 2, w:left };
        if(!perfect) falling.push({ x:offset > 0 ? placed.x + placed.w / 2 + Math.abs(offset) / 2 : placed.x - placed.w / 2 - Math.abs(offset) / 2, y, w:Math.abs(offset), v:0, at, turn:0, spin:Math.sign(offset) * 5 });
        layers.push(placed);
        land = 1; bounce = 1;
        if(perfect) fx.ring(placed.x, y, placed.w * .62, 17);
        fx.crumbs(placed.x, y, art[`layer${at % FOOD.length + 1}`].picture() ? "#d9d9de" : FOOD[at % FOOD.length][0], perfect ? 10 : 5);
        spawn();
        return () => api.add(perfect ? 2 : 1, placed.x, Math.max(30, y - 60));
      }
    };
  }

  function catcher({ canvas, art, api }){
    const { ctx, size } = canvas(), fx = effects(ctx);
    let items, plate, next, shown, tilt, dip;
    const line = () => size.h - 40, width = () => Math.min(108, size.w * .31);
    // The dish is drawn in two halves, so what lands drops in behind its front edge.
    function dish(front){
      const half = width() / 2, own = art.plate.picture();
      ctx.save(); ctx.translate(shown, line() + dip * 7); ctx.rotate(tilt);
      if(own){ if(front) ctx.drawImage(own, -half, -7, half * 2, half * .8); ctx.restore(); return; }
      if(!front){ oval(ctx, 0, 0, half, 9); ctx.fillStyle = "#1a1a1f"; ctx.fill(); }
      else{
        ctx.fillStyle = shade(ctx, -half, 0, half, 18, ...SILVER);
        ctx.beginPath(); ctx.ellipse(0, 0, half, 9, 0, 0, Math.PI); ctx.bezierCurveTo(-half * .9, 20, -half * .45, 26, 0, 26); ctx.bezierCurveTo(half * .45, 26, half * .9, 20, half, 0); ctx.fill();
        ctx.beginPath(); ctx.roundRect(-half * .32, 25, half * .64, 5, 2.5); ctx.fill();
        ctx.strokeStyle = "#fff"; ctx.lineWidth = 2; oval(ctx, 0, 0, half, 9); ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 2.5; ctx.lineCap = "round"; ctx.beginPath(); ctx.ellipse(0, 5, half * .78, 14, 0, Math.PI * .68, Math.PI * .86); ctx.stroke();
      }
      ctx.restore();
    }
    return {
      reset(){ items = []; plate = shown = size.w / 2; next = .2; tilt = 0; dip = 0; fx.clear(); },
      step(delta){
        const pace = api.pace();
        next -= delta;
        if(next <= 0){
          const luck = Math.random();
          items.push({ x:between(26, size.w - 26), y:-24, turn:between(0, 6), kind:!api.running() || luck < .62 ? "face" : luck < .75 ? "bonus" : "bomb", v:size.h * (api.running() ? between(.5, .62) + pace * .4 : .34) });
          next = api.running() ? .68 - pace * .28 : 1.1;
        }
        plate = Math.max(width() / 2, Math.min(size.w - width() / 2, plate));
        const before = shown;
        shown += (plate - shown) * Math.min(1, delta * 34);
        tilt += (Math.max(-.2, Math.min(.2, (shown - before) * .02)) - tilt) * Math.min(1, delta * 12);
        dip = Math.max(0, dip - delta * 5);
        items = items.filter(item => {
          item.y += item.v * delta; item.turn += delta * 5;
          if(api.running() && !item.past && item.y > line() - 14){
            item.past = true;
            if(Math.abs(item.x - plate) < width() / 2 + 6){
              item.caught = true; dip = 1;
              fx.ring(shown, line(), width() * .6, 13, item.kind === "face" ? "#fff" : "#ff4d57");
              api.add({ face:1, bonus:3, bomb:-2 }[item.kind], item.x, line() - 66);
            }
          }
          if(item.caught) item.x += (shown - item.x) * Math.min(1, delta * 20);
          return item.y < (item.caught ? line() + 16 : size.h + 30);
        });
        drawPlate(ctx, size.w / 2, size.h - 7, size.w * .46, 6);
        const put = item => {
          ctx.globalAlpha = Math.max(0, Math.min(1, (item.y + 24) / 44, item.past && !item.caught ? 1 - (item.y - line()) / 34 : 1));
          if(!item.past){
            ctx.fillStyle = shade(ctx, 0, item.y - 74, 0, item.y, "rgba(255,255,255,0)", item.kind === "bonus" ? "rgba(255,77,87,.3)" : "rgba(255,255,255,.13)");
            ctx.beginPath(); ctx.roundRect(item.x - 13, item.y - 74, 26, 74, 13); ctx.fill();
          }
          art[item.kind].draw(ctx, item.x, item.y, item.kind === "bomb" ? 46 : 44, { turn:item.kind === "bomb" ? Math.sin(item.turn) * .25 : Math.sin(item.turn * .6) * .22 });
          ctx.globalAlpha = 1;
        };
        items.filter(item => !item.caught).forEach(put);
        dish(false); items.filter(item => item.caught).forEach(put); dish(true);
        fx.draw(delta);
      },
      move(x){ plate = x; },
      press(x){ plate = x; return () => {}; }
    };
  }

  function timing({ canvas, art, api }){
    const { ctx, size } = canvas(), fx = effects(ctx), FROM = Math.PI * 5 / 6, LONG = Math.PI * 4 / 3;
    let at, dir, zone, lock, glow, miss;
    const place = () => { const wide = .3 - api.pace() * .14, old = zone?.at ?? .5; let where = between(.04, .96 - wide); if(Math.abs(where - old) < .15) where = (where + .4) % (.92 - wide) + .04; zone = { at:where, wide }; };
    const dial = () => { return { r:Math.max(40, Math.min(size.w / 2 - 34, (size.h / 2 - 15) / 1.09, 142)), x:size.w / 2, y:size.h / 2 }; };
    return {
      reset(){ at = 0; dir = 1; lock = 0; glow = 0; miss = 0; zone = null; fx.clear(); place(); },
      step(delta){
        const { r, x, y } = dial(), thick = Math.max(16, r * .17), turn = value => FROM + value * LONG;
        lock = Math.max(0, lock - delta); glow = Math.max(0, glow - delta * 3.5); miss = Math.max(0, miss - delta * 4);
        if(!lock) at += dir * delta / (1.15 - api.pace() * .45);
        if(at > 1){ at = 1; dir = -1; } if(at < 0){ at = 0; dir = 1; }
        const arc = (from, to, width, color, cap = "butt") => { ctx.lineCap = cap; ctx.lineWidth = width; ctx.strokeStyle = color; ctx.beginPath(); ctx.arc(x, y, r, turn(from), turn(to)); ctx.stroke(); };
        oval(ctx, x, y, r + thick * .5 + 13, r + thick * .5 + 13); ctx.fillStyle = shade(ctx, x - r, y - r, x + r, y + r, ...STEEL); ctx.fill();
        oval(ctx, x, y, r + thick * .5 + 8, r + thick * .5 + 8); ctx.fillStyle = "#17171b"; ctx.fill();
        arc(0, 1, thick + 3, "#3a3a43", "round"); arc(0, 1, thick, "#0e0e11", "round");
        arc(zone.at, zone.at + zone.wide, thick, RED);
        arc(zone.at + zone.wide * .36, zone.at + zone.wide * .64, thick, "#fff");
        for(let i = 0; i <= 24; i += 1){
          const a = turn(i / 24), inner = r - thick / 2 - (i % 6 ? 9 : 13), outer = r - thick / 2 - 5;
          ctx.strokeStyle = i % 6 ? "#3d3d46" : "#8b8b95"; ctx.lineWidth = 2; ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * inner, y + Math.sin(a) * inner); ctx.lineTo(x + Math.cos(a) * outer, y + Math.sin(a) * outer); ctx.stroke();
        }
        // The hand, and the coin it turns on.
        ctx.save(); ctx.translate(x, y); ctx.rotate(turn(at) + Math.sin(miss * 18) * miss * .05);
        ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(r + thick * .5 + 1, -2); ctx.arc(r + thick * .5 + 1, 0, 2, -Math.PI / 2, Math.PI / 2); ctx.lineTo(0, 6); ctx.closePath();
        ctx.lineWidth = 5; ctx.lineJoin = "round"; ctx.strokeStyle = "#0e0e11"; ctx.stroke(); ctx.fillStyle = shade(ctx, 0, -6, 0, 6, ...SILVER.slice(0, 2)); ctx.fill();
        ctx.restore();
        oval(ctx, x, y, r * .36, r * .36); ctx.fillStyle = "#0e0e11"; ctx.fill();
        ctx.save(); ctx.clip(); art.face.draw(ctx, x, y, r * (.62 + glow * .1)); ctx.restore();
        fx.draw(delta);
      },
      press(){
        if(lock) return false;
        const inside = (at - zone.at) / zone.wide, hit = inside >= 0 && inside <= 1, centre = inside >= .32 && inside <= .68;
        const { r, x, y } = dial(), a = FROM + at * LONG, px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
        lock = .22;
        if(hit){ glow = 1; fx.ring(px, py, 22, 22); fx.crumbs(px, py, centre ? "#fff" : "#ff4d57", centre ? 12 : 6); if(centre) fx.ring(x, y, r * .5, r * .5); place(); }
        else miss = 1;
        return () => api.add(hit ? centre ? 2 : 1 : 0, x, y - r * .74);
      }
    };
  }

  function runner({ canvas, art, api }){
    const { ctx, size } = canvas(), fx = effects(ctx), left = 30, body = 50, gravity = 2300, jump = 700;
    let y, vy, next, forks, safe, road, squash, air;
    // A table fork standing on its handle.
    function fork(x, ground, height){
      const w = 15, neck = ground - height + 19;
      ctx.fillStyle = shade(ctx, x, 0, x + w, 0, ...SILVER);
      ctx.beginPath();
      for(const tine of [0, 5.8, 11.6]) ctx.roundRect(x + tine, ground - height, 3.4, 16, 1.7);
      ctx.roundRect(x, ground - height + 11, w, 9, [1, 1, 7, 7]);
      ctx.roundRect(x + w / 2 - 2.2, neck - 1, 4.4, ground - neck + 1, 2);
      ctx.fill();
    }
    return {
      reset(){ y = 0; vy = 0; next = .7; forks = []; safe = 0; road = 0; squash = 0; air = false; fx.clear(); },
      step(delta){
        const ground = Math.round(size.h * .74), pace = api.pace(), speed = api.running() ? 200 + pace * 150 : 70, middle = left + body / 2;
        road += speed * delta;
        squash = Math.max(0, squash - delta / .18);
        if(api.running()){
          y += vy * delta; vy -= gravity * delta;
          if(y <= 0){ y = 0; vy = 0; if(air){ air = false; squash = 1; fx.crumbs(middle, ground - 1, "#8b8b95", 4); } }
          safe = Math.max(0, safe - delta);
          next -= delta;
          if(next <= 0){ forks.push({ x:size.w + 10, w:pace > .25 && Math.random() < .3 ? 30 : 13, h:between(32, 48) }); next = between(.82, 1.35) - pace * .2;
            const item = forks[forks.length - 1];
            if(art.obstacle.picture()){ item.one = Math.max(12, Math.min(44, item.h * art.obstacle.ratio())); item.two = item.w > 20 && item.one < 24; item.w = item.two ? item.one * 2 + 3 : item.one; } }
          forks.forEach(item => {
            item.x -= speed * delta;
            if(!item.done && item.x + item.w < left){ item.done = true; if(!item.hit) api.add(1, middle, ground - 124); }
            if(!item.hit && !safe && item.x + 4 < left + body - 13 && item.x + item.w - 4 > left + 13 && y < item.h - 7){ item.hit = true; safe = .8; fx.ring(middle, ground - body / 2 - y, 32, 32, "#ff4d57"); api.add(-2, middle, ground - 124); }
          });
          forks = forks.filter(item => item.x > -40);
        }
        // Covered plates stand further back on the same table and pass more slowly.
        const step = 168, shift = road * .28 % (step * 2);
        ctx.globalAlpha = .42;
        for(let i = -1; i * step - shift < size.w + step; i += 1){ const x = i * step - shift + 90, big = i % 2 ? 96 : 74; drawPlate(ctx, x, ground - 15, big * .6, 8);
          const own = art.back.picture(); if(!own){ drawLid(ctx, x, ground - 17, big); continue; }
          const scale = Math.min(big * .9 / own.naturalWidth, big * .7 / own.naturalHeight), w = own.naturalWidth * scale, h = own.naturalHeight * scale; ctx.drawImage(own, x - w / 2, ground - 14 - h, w, h); }
        ctx.globalAlpha = 1;
        ctx.fillStyle = shade(ctx, 0, ground - 4, 0, size.h, "#26262c", "#0b0b0d"); ctx.fillRect(0, ground - 4, size.w, size.h - ground + 4);
        ctx.fillStyle = "#4a4a54"; ctx.fillRect(0, ground - 4, size.w, 1.5);
        ctx.fillStyle = "rgba(255,255,255,.07)";
        for(let x = -(road % 92); x < size.w; x += 92){ ctx.beginPath(); ctx.roundRect(x, ground + 15, 40, 3, 1.5); ctx.fill(); }
        forks.forEach(item => { ctx.globalAlpha = item.hit ? .35 : 1;
          const own = item.one && art.obstacle.picture();
          if(own){ ctx.drawImage(own, item.x, ground - item.h, item.one, item.h); if(item.two) ctx.drawImage(own, item.x + item.one + 3, ground - item.h + 5, item.one, item.h - 5); return; }
          fork(item.x, ground, item.h); if(item.w > 20) fork(item.x + 18, ground, item.h - 5); });
        ctx.globalAlpha = 1;
        fade(ctx, 0, 0, 26, 0); fade(ctx, size.w, 0, size.w - 34, 0);
        ctx.fillStyle = "rgba(0,0,0,.5)"; oval(ctx, middle, ground + 2, body * .42 * (1 - Math.min(.6, y / 180)), 4); ctx.fill();
        const press = Math.sin(squash * Math.PI) * .14, stretch = Math.min(.08, Math.abs(vy) / 9000), high = 1 - press + stretch;
        ctx.globalAlpha = safe && Math.floor(safe * 12) % 2 ? .3 : 1;
        ctx.save(); ctx.translate(middle, ground - y); ctx.scale(2 - high, high);
        art.face.draw(ctx, 0, -body / 2, body, { turn:art.face.builtIn ? road / (body / 2) : Math.max(-.25, Math.min(.25, -vy / 2600)) });
        ctx.restore(); ctx.globalAlpha = 1;
        fx.draw(delta);
      },
      press(){ if(y === 0){ vy = jump; air = true; } return () => {}; }
    };
  }

  const GAMES = { mole, stack, catch:catcher, timing, runner };

  /* ---- the frame around every game ---- */

  function start(host, { kind = "mole", pictures = {}, onScore = null } = {}){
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
    const { character = "", bonus = "", bomb = "" } = pictures || {};
    const art = { face:asset(character, CROWN, "face"), bonus:asset(bonus || character, CROWN, bonus ? "" : "bonus"), bomb:asset(bomb, BOMB), bonusOnBadge:!bonus };
    SLOTS[kind].forEach(([name, , , shape]) => { if(shape) art[name] = asset(pictures?.[name], CROWN); });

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

  window.BiteBossWaitGame = Object.freeze({ start, stop, pick, art, sharedArt, storeArt, sharedKind, SLOTS, LABELS, TIPS, CROWN, BOMB });
})();
