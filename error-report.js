(() => {
  "use strict";

  // Collects uncaught screen errors for the operator admin ("확인할 일").
  // No user, location or input values are sent; the server also masks
  // addresses, e-mails and long numbers.
  const MAX_PER_VISIT = 5;
  const IGNORE = /^Script error\.?$|ResizeObserver loop|Failed to fetch|Load failed|NetworkError|AbortError|The operation was aborted|NotAllowedError|The play\(\) request/i;
  const queue = [], seen = new Set();
  let send = null;

  function page(){
    const path = String(location.pathname || "/");
    return path.startsWith("/store/") ? "/store/" : path.startsWith("/news/") ? "/news/" : path.slice(0, 40);
  }
  function device(){
    const ua = navigator.userAgent || "";
    const os = /iPhone|iPad/.test(ua) ? "iPhone·iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "기타";
    const browser = /KAKAOTALK/i.test(ua) ? "카카오톡" : /NAVER/i.test(ua) ? "네이버" : /SamsungBrowser/.test(ua) ? "삼성 인터넷" : /Edg\//.test(ua) ? "Edge" : /CriOS|Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "앱";
    return `${os} ${browser}`;
  }
  function record(message, source){
    const text = String(message || "").trim().slice(0, 300);
    if(!text || IGNORE.test(text) || seen.size >= MAX_PER_VISIT) return;
    if(/^(chrome|moz|safari-web)-extension:/.test(source)) return;
    const key = `${text}|${source}`;
    if(seen.has(key)) return;
    seen.add(key);
    queue.push({ page:page(), message:text, source });
    flush();
  }
  function flush(){
    while(send && queue.length){
      const item = queue.shift();
      Promise.resolve(send({ ...item, device:device() })).catch(() => undefined);
    }
  }
  function place(url, line){
    const file = String(url || "").split("?")[0].split("/").pop();
    return file ? `${file}${line ? `:${line}` : ""}` : "";
  }
  window.addEventListener("error", event => {
    if(!event.message) return;
    if(/-extension:/.test(event.filename || "")) return;
    record(event.message, place(event.filename, event.lineno));
  });
  window.addEventListener("unhandledrejection", event => {
    const reason = event.reason;
    const frame = String(reason?.stack || "").match(/([\w.-]+\.js)(?:\?[^:\s)]*)?:(\d+)/);
    record(reason?.message || (typeof reason === "string" ? reason : ""), frame ? `${frame[1]}:${frame[2]}` : "");
  });

  window.BiteBossErrors = Object.freeze({
    attach(client, build){
      send = async item => {
        // Only an existing session is used: an error must never create an account.
        for(let attempt = 0; attempt < 3; attempt += 1){
          const { data } = await client.auth.getSession();
          if(data?.session) break;
          if(attempt === 2) return;
          await new Promise(resolve => setTimeout(resolve, 5000));
        }
        await client.rpc("biteboss_client_error_v109", { p_build:build, p_page:item.page, p_message:item.message, p_source:item.source, p_device:item.device });
      };
      flush();
    }
  });
})();
