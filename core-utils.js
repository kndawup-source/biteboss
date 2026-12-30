(() => {
  "use strict";

  function stableHash(value = ""){
    let hash = 2166136261;
    for(const char of String(value)){
      hash ^= char.codePointAt(0) || 0;
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function rpcRow(data){
    return Array.isArray(data) ? (data[0] || null) : (data || null);
  }

  function configBoolean(value, fallback=false){
    if(typeof value === "boolean") return value;
    if(typeof value === "number") return value !== 0;
    const normalized = String(value ?? "").trim().toLowerCase();
    if(["true","1","yes","on"].includes(normalized)) return true;
    if(["false","0","no","off",""].includes(normalized)) return false;
    return fallback;
  }

  function categoryLabel(category){
    return ({
      cafe:"카페",
      restaurant:"음식점",
      dessert:"디저트",
      bakery:"베이커리",
      fastfood:"패스트푸드",
      pub:"펍"
    })[category] || category || "매장";
  }

  function getOwnStoreReclaimRemainingSeconds(value){
    const availableAtMs = new Date(value).getTime();
    if(!Number.isFinite(availableAtMs)) return null;
    return Math.max(0, Math.ceil((availableAtMs - Date.now()) / 1000));
  }

  function formatOwnStoreReclaim(value){
    const totalSeconds = getOwnStoreReclaimRemainingSeconds(value);
    if(totalSeconds === null) return "확인 불가";
    if(totalSeconds <= 0) return "재점령 가능";

    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const two = number => String(number).padStart(2, "0");

    return hours > 0
      ? `${two(hours)}:${two(minutes)}:${two(seconds)}`
      : `${two(minutes)}:${two(seconds)}`;
  }

  function formatRemaining(value){
    const diff = new Date(value).getTime() - Date.now();
    if(!Number.isFinite(diff) || diff <= 0) return "종료";
    const minutes = Math.ceil(diff / 60000);
    if(minutes < 60) return `${minutes}분`;
    const hours = Math.floor(minutes / 60);
    const restMinutes = minutes % 60;
    if(hours < 24) return `${hours}시간${restMinutes ? ` ${restMinutes}분` : ""}`;
    const days = Math.floor(hours / 24);
    const restHours = hours % 24;
    return `${days}일${restHours ? ` ${restHours}시간` : ""}`;
  }

  function formatDistance(value){
    // Number(null) is 0: an unknown distance must not be shown as "0m".
    if(value === null || value === undefined || value === "") return "";
    const meters = Number(value);
    if(!Number.isFinite(meters)) return "";
    if(meters < 1000) return `${Math.round(meters)}m`;
    return `${(meters / 1000).toFixed(meters < 10000 ? 1 : 0)}km`;
  }

  function formatDate(value){
    if(!value) return "-";
    try{
      return new Intl.DateTimeFormat("ko-KR", {
        month:"short",
        day:"numeric",
        hour:"2-digit",
        minute:"2-digit"
      }).format(new Date(value));
    }catch{
      return "-";
    }
  }

  function escapeHtml(value){
    return String(value ?? "").replace(/[&<>"']/g, char => ({
      "&":"&amp;",
      "<":"&lt;",
      ">":"&gt;",
      '"':"&quot;",
      "'":"&#039;"
    }[char]));
  }

  function escapeAttr(value){
    return escapeHtml(value).replace(/`/g, "&#096;");
  }

  window.BiteBossCore = Object.freeze({
    stableHash,
    rpcRow,
    configBoolean,
    categoryLabel,
    getOwnStoreReclaimRemainingSeconds,
    formatOwnStoreReclaim,
    formatRemaining,
    formatDistance,
    formatDate,
    escapeHtml,
    escapeAttr
  });
})();
