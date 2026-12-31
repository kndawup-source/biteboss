/* Agreement to use the phone's location. Nothing asks the phone where it is before the person has agreed here. */
(() => {
  "use strict";
  const KEY = "biteboss-location-consent-v1", VERSION = "2027-01-01";

  function create({ sb, isMember, termsHref, onAgree, onWithdraw }){
    let memory = null, asking = null, declined = false, savedFor = "";
    try{ memory = JSON.parse(localStorage.getItem(KEY) || "null"); }catch{}
    const has = () => memory?.version === VERSION;
    const keep = value => {
      memory = value;
      try{ if(value) localStorage.setItem(KEY, JSON.stringify(value)); else localStorage.removeItem(KEY); }catch{ /* Kept for this visit only. */ }
    };

    // A member's agreement is also kept with the account, with its date.
    async function save(memberId, agree = true){
      if(!memberId || (agree && (!has() || savedFor === memberId))) return true;
      try{
        const { data, error } = await sb.rpc("biteboss_location_consent_v1088", { p_agree:agree, p_version:VERSION });
        if(error || !data?.ok) throw error || new Error(data?.error || "CONSENT_FAILED");
        savedFor = agree ? memberId : "";
        return true;
      }catch(error){ console.warn("BiteBoss location consent:", error); return false; }
    }

    function sheet(){
      return new Promise(resolve => {
        const previous = document.activeElement, layer = document.createElement("div");
        layer.className = "bb-dialog location-consent";
        layer.innerHTML = `<div class="bb-dialog-card" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="locationConsentTitle">
          <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.500"/></svg></i>
          <h2 id="locationConsentTitle">위치 정보 이용 동의</h2>
          <p>주변 매장 찾기와 점령 확인에 사용합니다.</p>
          <a target="_blank" rel="noopener">위치기반서비스 이용약관</a>
          <div class="bb-dialog-actions"><button type="button" class="bb-dialog-cancel">나중에</button><button type="button" class="bb-dialog-ok">동의</button></div>
        </div>`;
        layer.querySelector("a").href = termsHref();
        const items = [...layer.querySelectorAll("a,button")], [, cancel, ok] = items;
        const close = value => { document.removeEventListener("keydown", onKey, true); layer.remove(); try{ previous?.focus?.({ preventScroll:true }); }catch{} resolve(value); };
        const onKey = event => {
          if(event.key === "Escape"){ event.preventDefault(); event.stopPropagation(); close(false); return; }
          if(event.key !== "Tab") return;
          event.preventDefault();
          items[(items.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus();
        };
        cancel.addEventListener("click", () => close(false));
        ok.addEventListener("click", () => close(true));
        document.addEventListener("keydown", onKey, true);
        document.body.append(layer);
        layer.firstElementChild.focus({ preventScroll:true });
      });
    }

    // Resolves true once agreed. Unless the person asked for something that needs it, "나중에" holds for this visit.
    function ask({ again = false } = {}){
      if(has()) return Promise.resolve(true);
      if(asking) return asking;
      if(declined && !again) return Promise.resolve(false);
      asking = sheet().then(agreed => {
        asking = null; declined = !agreed;
        if(agreed){ keep({ version:VERSION, at:new Date().toISOString() }); void save(isMember()); onAgree(); }
        return agreed;
      });
      return asking;
    }

    async function withdraw(){
      const memberId = isMember();
      if(memberId && !await save(memberId, false)) return false;
      keep(null); declined = true; savedFor = "";
      onWithdraw();
      return true;
    }

    // Agreed on the sign-up form, so the sheet does not ask the same again.
    function accept(){
      if(has()) return;
      declined = false; keep({ version:VERSION, at:new Date().toISOString() });
      onAgree();
    }

    return Object.freeze({ has, ask, accept, withdraw, sync:() => void save(isMember()) });
  }

  window.BiteBossLocationConsent = Object.freeze({ create });
})();
