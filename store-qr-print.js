/* 매장 QR 인쇄물. A4와 A6는 비율이 같아 한 장을 그리는 방법이 같다. */
(() => {
  "use strict";
  const RED = "#d72f38", INK = "#111";
  const CROWN = "M4 16.1 2.9 8.2a.6.6 0 0 1 1-.5l4.3 3.2 3.2-5.3a.7.7 0 0 1 1.2 0l3.2 5.3 4.3-3.2a.6.6 0 0 1 1 .5L20 16.1zM4.6 17.9h14.8a.6.6 0 0 1 .6.6v.6a.6.6 0 0 1-.6.6H4.6a.6.6 0 0 1-.6-.6v-.6a.6.6 0 0 1 .6-.6z";
  const PAGE = Object.freeze({ width:2480, height:3508 });
  const $ = id => document.getElementById(id);
  let source = null, kind = "table";

  function qrModel(link){
    const small = window.BiteBossQr?.forLink(link);
    if(small) return small;
    const code = new window.QRCode(document.createElement("div"), { text:link, width:64, height:64, correctLevel:window.QRCode.CorrectLevel.M });
    const model = code._oQRCode;
    if(!model?.getModuleCount) throw new Error("QR_MODEL_UNAVAILABLE");
    return model;
  }

  // Every module gets the same whole number of pixels, so the print stays sharp.
  function drawQr(ctx, model, x, y, size){
    const count = model.getModuleCount(), cell = Math.floor(size / count), start = Math.round((size - cell * count) / 2);
    const left = Math.round(x) + start, top = Math.round(y) + start;
    ctx.fillStyle = "#000";
    for(let row = 0; row < count; row += 1) for(let col = 0; col < count; col += 1){
      if(model.isDark(row, col)) ctx.fillRect(left + col * cell, top + row * cell, cell, cell);
    }
  }

  function drawSheet(ctx, qr, name, x, y, width){
    const u = width / 100, height = width * PAGE.height / PAGE.width;
    const family = getComputedStyle(document.body).fontFamily;
    const text = (value, top, size, weight, color, limit = 84) => {
      let px = size * u;
      ctx.font = `${weight} ${px}px ${family}`;
      const wide = ctx.measureText(value).width;
      if(wide > limit * u){ px *= limit * u / wide; ctx.font = `${weight} ${px}px ${family}`; }
      ctx.fillStyle = color;
      ctx.fillText(value, x + width / 2, y + top * u);
    };
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip();
    ctx.fillStyle = "#fff"; ctx.fillRect(x, y, width, height);
    ctx.fillStyle = RED; ctx.fillRect(x, y, width, 72 * u);
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.save();
    ctx.translate(x + width / 2 - 8 * u, y + 7 * u); ctx.scale(16 * u / 24, 16 * u / 24);
    ctx.fillStyle = "#fff"; ctx.fill(new Path2D(CROWN));
    ctx.restore();
    text("이 매장의 보스는", 34, 8.6, 800, "#fff");
    text("누구일까요?", 45, 8.6, 800, "#fff");
    const card = 60 * u, left = x + (width - card) / 2, top = y + 52 * u, pad = 7 * u;
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "#e4e4e1"; ctx.lineWidth = .3 * u;
    ctx.beginPath(); ctx.roundRect(left, top, card, card, 5 * u); ctx.fill(); ctx.stroke();
    drawQr(ctx, qr, left + pad, top + pad, card - pad * 2);
    text(name, 123, 6, 800, INK);
    text("QR을 찍고 보스에 도전하세요", 130.5, 3.8, 500, "#55555d");
    text("Bite Boss", 137.5, 3, 700, RED);
    ctx.restore();
  }

  async function paint(){
    const image = $("qrPrintImage"), wanted = kind;
    $("qrPrintDialog").dataset.kind = kind;
    document.querySelectorAll("[data-qr-print]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.qrPrint === kind)));
    try{
      await document.fonts?.ready;
      const canvas = document.createElement("canvas"), qr = qrModel(source.link);
      canvas.width = PAGE.width; canvas.height = PAGE.height;
      const ctx = canvas.getContext("2d");
      if(kind === "poster") drawSheet(ctx, qr, source.name, 0, 0, PAGE.width);
      else{
        const half = PAGE.width / 2, tall = PAGE.height / 2;
        [[0, 0], [half, 0], [0, tall], [half, tall]].forEach(([x, y]) => drawSheet(ctx, qr, source.name, x, y, half));
        ctx.strokeStyle = "#bdbdb8"; ctx.lineWidth = 3; ctx.setLineDash([24, 18]);
        ctx.beginPath(); ctx.moveTo(half, 0); ctx.lineTo(half, PAGE.height); ctx.moveTo(0, tall); ctx.lineTo(PAGE.width, tall); ctx.stroke();
      }
      if(wanted !== kind) return;
      image.src = canvas.toDataURL("image/png");
      await image.decode().catch(() => {});
      $("qrPrintStart").disabled = $("qrPrintSave").disabled = false;
      $("qrPrintNote").textContent = kind === "poster" ? "A4 한 장 · 입구나 벽에 붙이기 좋아요" : "A4에 네 장 · 점선을 따라 잘라 테이블에 두세요";
    }catch(error){
      console.warn("BiteBoss QR print:", error);
      $("qrPrintNote").textContent = "인쇄물을 만들지 못했습니다. 잠시 후 다시 열어 주세요.";
    }
  }

  function open({ link, name }){
    if(!link) return false;
    source = { link, name:String(name || "우리 매장").trim() };
    $("qrPrintStart").disabled = $("qrPrintSave").disabled = true;
    $("qrPrintDialog").showModal();
    void paint();
    return true;
  }

  document.querySelectorAll("[data-qr-print]").forEach(button => button.addEventListener("click", () => { kind = button.dataset.qrPrint; void paint(); }));
  $("qrPrintClose")?.addEventListener("click", () => $("qrPrintDialog").close());
  $("qrPrintDialog")?.addEventListener("close", () => $("qrPrintImage").removeAttribute("src"));
  $("qrPrintStart")?.addEventListener("click", () => window.print());
  $("qrPrintSave")?.addEventListener("click", () => {
    const link = document.createElement("a");
    link.href = $("qrPrintImage").src;
    link.download = kind === "poster" ? "BiteBoss-QR-포스터.png" : "BiteBoss-QR-테이블.png";
    link.click();
  });
  window.BiteBossQrPrint = Object.freeze({ open });
})();
