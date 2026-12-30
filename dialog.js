/* Shared dialogs for the app, admin and store admin (replaces browser alert/confirm/prompt). */
(() => {
  "use strict";
  let queue = Promise.resolve();

  // Server/library messages in English are never shown to people as they are.
  function readable(message, { showCode = false } = {}){
    const text = String(message ?? "").trim();
    if(/[가-힣]/.test(text)) return text;
    if(text) console.warn("BiteBoss:", text);
    const code = showCode && text ? `\n(오류 내용: ${text.slice(0, 120)})` : "";
    return `처리하지 못했습니다. 잠시 후 다시 시도해 주세요.${code}`;
  }

  function open({ message, okText, cancelText = "", input = null, danger = false }){
    return new Promise(resolve => {
      const previous = document.activeElement;
      const layer = document.createElement("div");
      layer.className = "bb-dialog";
      layer.innerHTML = `<div class="bb-dialog-card" role="alertdialog" aria-modal="true" aria-labelledby="bbDialogMessage">
        <p id="bbDialogMessage" class="bb-dialog-message"></p>
        <textarea class="bb-dialog-input" rows="2" hidden></textarea>
        <div class="bb-dialog-actions"><button type="button" class="bb-dialog-cancel" hidden></button><button type="button" class="bb-dialog-ok"></button></div>
      </div>`;
      const field = layer.querySelector("textarea");
      const ok = layer.querySelector(".bb-dialog-ok");
      const cancel = layer.querySelector(".bb-dialog-cancel");
      layer.querySelector("p").textContent = message;
      ok.textContent = okText;
      ok.classList.toggle("is-danger", danger);
      if(cancelText){ cancel.hidden = false; cancel.textContent = cancelText; }
      if(input !== null){ field.hidden = false; field.value = input; field.setAttribute("aria-label", message.split("\n")[0]); }

      const accepted = () => input !== null ? field.value : true;
      const rejected = input !== null ? null : !cancelText;
      const close = value => {
        document.removeEventListener("keydown", onKey, true);
        layer.remove();
        try{ previous?.focus?.({ preventScroll:true }); }catch{}
        resolve(value);
      };
      const onKey = event => {
        if(event.key === "Escape"){ event.preventDefault(); event.stopPropagation(); close(rejected); return; }
        if(event.key === "Enter" && !event.isComposing && document.activeElement === field && !event.shiftKey){ event.preventDefault(); close(accepted()); return; }
        if(event.key !== "Tab") return;
        const items = [field, cancel, ok].filter(node => !node.hidden);
        const index = items.indexOf(document.activeElement);
        event.preventDefault();
        items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus();
      };
      ok.addEventListener("click", () => close(accepted()));
      cancel.addEventListener("click", () => close(rejected));
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(layer);
      (input !== null ? field : ok).focus({ preventScroll:true });
    });
  }

  const enqueue = options => {
    const result = queue.then(() => open(options));
    queue = result.catch(() => {});
    return result;
  };
  const isDanger = message => /삭제|초기화|해제|무효|취소할까요|DELETE|RELEASE/.test(message);

  window.BiteBossDialog = Object.freeze({
    alert:(message, options) => enqueue({ message:readable(message, options), okText:"확인" }),
    confirm:message => enqueue({ message:String(message), okText:"계속", cancelText:"취소", danger:isDanger(String(message)) }),
    prompt:(message, value = "") => enqueue({ message:String(message), okText:"확인", cancelText:"취소", input:String(value ?? ""), danger:isDanger(String(message)) })
  });
})();
