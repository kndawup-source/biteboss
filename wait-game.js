/* A 30-second game for the wait: crowns pop out of nine plates, tap them before they hide. It never touches the capture itself. */
(function(){
  "use strict";
  const BEST_KEY = "biteboss-tap-best";
  const ROUND = 30;
  const PAUSED = new Set(["hold", "outside", "low_accuracy", "cancelled"]);
  const POINTS = Object.freeze({ crown:1, gold:3, bomb:-2 });
  const CROWN = '<svg viewBox="2 4 20 17"><path d="M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z"/></svg>';
  const BOMB = '<svg viewBox="0 0 24 24"><circle cx="11" cy="14.5" r="7.5" fill="#8b8b95"/><path d="M8 11.5a4 4 0 0 1 2.4-1.6" fill="none" stroke="#fff" stroke-width="1.4" stroke-linecap="round"/><path d="m15.6 8.6 1.5-1.7q1.2-1.2 2.6-.4" fill="none" stroke="#c9c9d0" stroke-width="1.6" stroke-linecap="round"/><path d="m20.6 3.4.5 2 1.9.6-1.9.7-.5 2-.7-2-1.9-.7 1.9-.6z" fill="#ff5a63"/></svg>';
  let game = null;

  const readBest = () => { try{ return Number(localStorage.getItem(BEST_KEY)) || 0; }catch{ return 0; } };
  const saveBest = value => { try{ localStorage.setItem(BEST_KEY, String(value)); }catch{} };

  function start(host, { character = "", onScore = null } = {}){
    stop();
    if(!host) return null;
    const screen = host.closest(".takeover-screen") || host;
    const points = screen.querySelector(".wait-game-points");
    host.hidden = false;
    host.innerHTML = `<div class="wait-game-board" aria-hidden="true">${'<div class="wait-game-cell"><i class="wait-game-plate"></i><div class="wait-game-mask"><span class="wait-game-pop"></span></div></div>'.repeat(9)}</div><p class="wait-game-note" aria-hidden="true"></p>`;
    const board = host.querySelector(".wait-game-board"), note = host.querySelector(".wait-game-note");
    const cells = [...host.querySelectorAll(".wait-game-cell")].map(node => ({ node, pop:node.querySelector(".wait-game-pop"), kind:"", until:0, free:0 }));
    const state = { frame:0, last:0, clock:0, played:0, next:.25, score:0, best:readBest(), running:false, over:false, top:null, sent:0 };

    // The operator picks who pops up: an uploaded picture, an emoji, or the crown.
    let face = CROWN;
    if(/^https:\/\//.test(character)){
      const picture = new Image();
      picture.onload = () => { face = `<img src="${picture.src.replace(/"/g, "%22")}" alt="" draggable="false">`; };
      picture.src = character;
    }else if(character){
      const span = document.createElement("span");
      span.className = "wait-game-emoji";
      span.textContent = character;
      face = span.outerHTML;
    }

    const isPaused = () => PAUSED.has(screen.dataset.status);

    function paint(){
      if(points) points.textContent = state.running ? `${state.score}점` : "";
      const top = state.top;
      // The store's best stands here; until someone has one, my own.
      const goal = top && state.score <= top.score ? `${top.mine ? "내가 1등" : `1등 ${top.name}`} · ${top.score}점` : top ? "신기록!" : state.best > state.score ? `내 최고 ${state.best}점` : "";
      note.textContent = state.over ? "탭하면 다시" : state.running ? goal : "튀어나오면 탭하세요";
    }

    // Each finished round is reported once, and only when it beats the last one reported.
    function report(){
      if(!onScore || state.score <= state.sent) return;
      state.sent = state.score;
      onScore(state.score);
    }

    function hide(cell){
      cell.kind = "";
      cell.free = state.clock + .3;
      cell.node.classList.remove("is-up");
    }

    function show(){
      const free = cells.filter(cell => !cell.kind && cell.free <= state.clock);
      const pace = Math.min(1, state.played / ROUND);
      state.next = state.running ? .64 - pace * .26 : 1;
      if(!free.length) return;
      const cell = free[Math.floor(Math.random() * free.length)], luck = Math.random();
      cell.kind = !state.running || state.played < 1.5 ? "crown" : luck < .12 ? "gold" : luck < .3 ? "bomb" : "crown";
      cell.until = state.clock + (state.running ? (1.15 - pace * .4) * (cell.kind === "gold" ? .75 : 1) : 1.6);
      cell.pop.innerHTML = cell.kind === "bomb" ? BOMB : face;
      cell.node.classList.remove("is-hit");
      cell.node.dataset.kind = cell.kind;
      cell.node.classList.add("is-up");
    }

    function reset(){
      cells.forEach(hide);
      Object.assign(state, { played:0, next:.35, score:0, over:false });
      paint();
    }

    function press(event){
      if(event.target?.closest?.("button,a") || !host.contains(event.target)) return;
      if(event.cancelable) event.preventDefault();
      if(isPaused()) return;
      if(state.over){ if(performance.now() - state.overAt > 600) reset(); return; }
      const node = event.target.closest(".wait-game-cell"), cell = cells.find(item => item.node === node);
      if(!cell?.kind) return;
      if(!state.running){ state.running = true; state.played = 0; screen.classList.add("is-running"); }
      const gain = POINTS[cell.kind];
      state.score = Math.max(0, state.score + gain);
      if(state.score > state.best){ state.best = state.score; saveBest(state.best); }
      const mark = document.createElement("b");
      mark.className = `wait-game-gain${gain < 0 ? " is-loss" : ""}`;
      mark.textContent = gain > 0 ? `+${gain}` : `−${-gain}`;
      mark.addEventListener("animationend", () => mark.remove());
      cell.node.append(mark);
      cell.node.classList.add("is-hit");
      hide(cell);
      paint();
    }

    function loop(now){
      const delta = Math.min(.05, (now - (state.last || now)) / 1000);
      state.last = now;
      const paused = isPaused();
      // Away from the store the big number and one line are enough, unless a round is on.
      screen.classList.toggle("is-board", screen.dataset.status !== "cancelled" && (!paused || state.running));
      if(!paused && !state.over){
        state.clock += delta;
        if(state.running) state.played += delta;
        cells.forEach(cell => { if(cell.kind && state.clock >= cell.until) hide(cell); });
        state.next -= delta;
        if(state.next <= 0) show();
        if(state.played >= ROUND){
          state.over = true;
          state.overAt = performance.now();
          cells.forEach(hide);
          paint();
          report();
        }
      }
      state.frame = requestAnimationFrame(loop);
    }

    reset();
    screen.classList.toggle("is-board", !isPaused());
    screen.addEventListener("pointerdown", press);
    state.frame = requestAnimationFrame(loop);
    game = { setTop(top){
      if(!top?.name) return;
      state.top = { name:String(top.name), score:Number(top.score) || 0, mine:top.mine === true };
      paint();
    }, end(){
      if(!state.over) report();
      cancelAnimationFrame(state.frame);
      screen.classList.remove("is-board", "is-running");
      screen.removeEventListener("pointerdown", press);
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

  window.BiteBossWaitGame = Object.freeze({ start, stop });
})();
