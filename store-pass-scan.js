/* 매장 관리자: 손님의 혜택 QR을 카메라로 읽는다. 카메라를 쓸 수 없으면 코드 입력으로 넘긴다. */
(() => {
  "use strict";
  const LIBRARY = { src:"/vendor/html5-qrcode.min.js?v=1.0.68", integrity:"sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+" };
  const codeOf = text => (String(text || "").trim().toUpperCase().match(/^(?:BITEBOSS:PASS:)?([A-F0-9]{8})$/) || [])[1] || "";
  let loading = null, current = null;

  function library(){
    if(window.Html5Qrcode) return Promise.resolve();
    loading ||= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = LIBRARY.src; script.integrity = LIBRARY.integrity; script.crossOrigin = "anonymous";
      script.onload = () => window.Html5Qrcode ? resolve() : reject(new Error("SCANNER_MISSING"));
      script.onerror = () => { loading = null; script.remove(); reject(new Error("SCANNER_LOAD_FAILED")); };
      document.head.append(script);
    });
    return loading;
  }

  async function open({ onCode, onManual }){
    if(current) return;
    const dialog = document.createElement("dialog");
    dialog.className = "pass-scan";
    dialog.setAttribute("aria-label", "혜택 QR 스캔");
    dialog.innerHTML = `<div class="pass-scan-head"><strong>혜택 QR 스캔</strong><button type="button" data-scan-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><div class="pass-scan-view"><div id="passScanReader"></div><span class="pass-scan-frame" aria-hidden="true"></span></div><p role="status">카메라를 여는 중…</p><button class="secondary-btn" type="button" data-scan-manual>코드 직접 입력</button>`;
    document.body.append(dialog);
    const note = dialog.querySelector("p"), session = current = { closed:false, scanner:null };
    const stop = async () => {
      const scanner = session.scanner;
      session.scanner = null;
      if(!scanner) return;
      try{ await scanner.stop(); }catch{}
      try{ scanner.clear(); }catch{}
    };
    const close = async then => {
      if(session.closed) return;
      session.closed = true;
      document.removeEventListener("visibilitychange", away);
      await stop();
      if(dialog.open) dialog.close();
      dialog.remove();
      current = null;
      then?.();
    };
    const away = () => { if(document.hidden) void close(); };
    dialog.addEventListener("cancel", event => { event.preventDefault(); void close(); });
    dialog.querySelector("[data-scan-close]").addEventListener("click", () => void close());
    dialog.querySelector("[data-scan-manual]").addEventListener("click", () => void close(onManual));
    document.addEventListener("visibilitychange", away);
    dialog.showModal();
    dialog.focus({ preventScroll:true });

    try{
      await library();
      if(session.closed) return;
      const scanner = new window.Html5Qrcode("passScanReader");
      await scanner.start({ facingMode:"environment" }, { fps:10 }, text => {
        if(session.closed) return;
        const code = codeOf(text);
        if(!code){ note.textContent = "혜택 QR이 아닙니다."; return; }
        void close(() => onCode(code));
      });
      session.scanner = scanner;
      // 카메라가 켜지는 사이에 닫았으면 바로 끈다.
      if(session.closed) return void stop();
      dialog.classList.add("is-live");
      note.textContent = "손님 화면의 QR을 비춰 주세요.";
    }catch(error){
      console.warn("BiteBoss pass scan:", error);
      if(!session.closed) note.textContent = "카메라를 열 수 없습니다. 카메라를 허용하거나 코드를 입력해 주세요.";
    }
  }

  window.BiteBossPassScan = Object.freeze({ open, codeOf });
})();
