/* A short runner for the wait. It stands ready with the countdown; the first tap starts it. It never touches the capture itself. */
(function(){
  "use strict";
  const BEST_KEY = "biteboss-wait-best";
  const CROWN = "M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1z";
  let game = null;

  const readBest = () => { try{ return Number(localStorage.getItem(BEST_KEY)) || 0; }catch{ return 0; } };
  const saveBest = value => { try{ localStorage.setItem(BEST_KEY, String(value)); }catch{} };

  function start(host, { character = "" } = {}){
    stop();
    if(!host) return null;
    host.hidden = false;
    host.innerHTML = '<p class="wait-game-score"><b>0</b><span></span></p><canvas aria-label="화면을 눌러 포크를 뛰어넘는 게임"></canvas><p class="wait-game-hint">화면을 누르면 뛰어요</p>';
    const canvas = host.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const score = host.querySelector("b");
    const best = host.querySelector(".wait-game-score span");
    const hint = host.querySelector(".wait-game-hint");
    const crown = new Path2D(CROWN);
    const state = { frame:0, last:0, w:0, h:0, y:0, vy:0, time:0, next:0, forks:[], score:0, best:readBest(), over:false, overAt:0, running:false };
    // The operator picks who runs: an uploaded picture, an emoji, or the crown.
    const isPicture = /^https:\/\//.test(character);
    const picture = isPicture ? new Image() : null;
    if(picture){ picture.decoding = "async"; picture.src = character; }
    const emoji = isPicture ? "" : character;
    const size = character ? 46 : 38, left = 30, gravity = 2300, jump = 760;

    function fit(){
      const box = canvas.getBoundingClientRect();
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      state.w = box.width; state.h = box.height;
      canvas.width = Math.round(box.width * ratio); canvas.height = Math.round(box.height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }

    function paintScore(){
      score.textContent = String(state.score);
      best.textContent = state.best ? `최고 ${state.best}` : "";
    }

    function reset(){
      Object.assign(state, { y:0, vy:0, time:0, next:.75, forks:[], score:0, over:false });
      hint.textContent = state.running ? "" : "화면을 누르면 시작해요";
      paintScore();
    }

    function press(event){
      if(event?.target?.closest?.("button,a")) return;
      if(event?.cancelable) event.preventDefault();
      if(state.over){ if(performance.now() - state.overAt > 350) reset(); return; }
      if(!state.running){ state.running = true; hint.textContent = ""; }
      if(state.y === 0) state.vy = jump;
    }

    function key(event){
      if(event.code !== "Space" && event.code !== "ArrowUp") return;
      if(event.target?.closest?.("button,a")) return;
      press(event);
    }

    function step(delta){
      state.time += delta;
      const speed = Math.min(330, 185 + state.time * 5.5);
      state.y += state.vy * delta;
      state.vy -= gravity * delta;
      if(state.y <= 0){ state.y = 0; state.vy = 0; }
      state.next -= delta;
      if(state.next <= 0){
        const pair = state.time > 7 && Math.random() < .3;
        state.forks.push({ x:state.w + 10, w:pair ? 30 : 13, h:32 + Math.random() * 16, done:false });
        state.next = .95 + Math.random() * .75;
      }
      state.forks.forEach(fork => {
        fork.x -= speed * delta;
        if(!fork.done && fork.x + fork.w < left){
          fork.done = true;
          state.score += 1;
          if(state.score > state.best){ state.best = state.score; saveBest(state.best); }
          paintScore();
        }
        // A little forgiving at the edges: a graze is not a hit.
        if(fork.x + 4 < left + size - 8 && fork.x + fork.w - 4 > left + 8 && state.y < fork.h - 7){
          state.over = true;
          state.overAt = performance.now();
          hint.textContent = "다시 하려면 화면을 눌러요";
        }
      });
      state.forks = state.forks.filter(fork => fork.x > -40);
    }

    function drawFork(x, ground, height){
      ctx.beginPath();
      ctx.moveTo(x + 6.5, ground); ctx.lineTo(x + 6.5, ground - height + 15);
      ctx.moveTo(x + 1.5, ground - height); ctx.lineTo(x + 1.5, ground - height + 9);
      ctx.quadraticCurveTo(x + 1.5, ground - height + 15, x + 6.5, ground - height + 15);
      ctx.quadraticCurveTo(x + 11.5, ground - height + 15, x + 11.5, ground - height + 9);
      ctx.lineTo(x + 11.5, ground - height);
      ctx.moveTo(x + 6.5, ground - height); ctx.lineTo(x + 6.5, ground - height + 12);
      ctx.stroke();
    }

    function draw(){
      const ground = state.h - 6;
      ctx.clearRect(0, 0, state.w, state.h);
      ctx.strokeStyle = "rgba(255,255,255,.4)"; ctx.lineWidth = 1.5; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(0, ground); ctx.lineTo(state.w, ground); ctx.stroke();
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 3;
      state.forks.forEach(fork => { drawFork(fork.x, ground, fork.h); if(fork.w > 20) drawFork(fork.x + 17, ground, fork.h - 5); });

      const foot = ground - state.y, still = !state.running || state.y > 0 || state.over;
      ctx.save();
      ctx.globalAlpha = state.over ? .55 : 1;
      if(picture ? picture.naturalWidth : emoji) drawCharacter(foot, still);
      else drawCrown(foot, still);
      ctx.restore();
    }

    function drawCharacter(foot, still){
      const bounce = still ? 0 : Math.abs(Math.sin(state.time * 14)) * 4;
      if(picture){
        const scale = Math.min(size / picture.naturalWidth, size / picture.naturalHeight);
        const width = picture.naturalWidth * scale, height = picture.naturalHeight * scale;
        ctx.drawImage(picture, left + (size - width) / 2, foot - height - bounce, width, height);
        return;
      }
      ctx.fillStyle = "#fff";
      ctx.font = `${size - 6}px system-ui, "Apple Color Emoji", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(emoji, left + size / 2, foot - 5 - bounce);
    }

    function drawCrown(foot, still){
      const stride = still ? 0 : Math.sin(state.time * 22) * 4;
      ctx.beginPath();
      ctx.moveTo(left + 13, foot - 9); ctx.lineTo(left + 12 + stride, foot - 1);
      ctx.moveTo(left + 25, foot - 9); ctx.lineTo(left + 26 - stride, foot - 1);
      ctx.stroke();
      ctx.translate(left, foot - size + 4);
      ctx.scale(size / 18.3, size / 18.3);
      ctx.translate(-2.85, -5.2);
      ctx.fillStyle = "#fff";
      ctx.fill(crown);
    }

    function loop(now){
      const delta = Math.min(.034, (now - (state.last || now)) / 1000);
      state.last = now;
      if(state.running && !state.over) step(delta);
      draw();
      state.frame = requestAnimationFrame(loop);
    }

    const screen = host.closest(".takeover-screen") || host;
    screen.classList.add("is-playing");
    fit(); reset();
    screen.addEventListener("pointerdown", press);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", fit);
    state.frame = requestAnimationFrame(loop);
    game = { state, press, end(){
      cancelAnimationFrame(state.frame);
      screen.classList.remove("is-playing");
      screen.removeEventListener("pointerdown", press);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", fit);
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
