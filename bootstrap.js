(() => {
  "use strict";

  // Server-rendered store text for crawlers (api/store-seo.js); the app shows
  // the same information itself.
  try{ document.getElementById("storeSeoContent")?.remove(); }catch{}

  const ASSET_VERSION = document.querySelector('meta[name="biteboss-build"]')?.content || "1.0.16";

  const isNative = (() => {
    try{
      return Boolean(window.Capacitor?.isNativePlatform?.()) ||
        (typeof window.Capacitor?.getPlatform === "function" && window.Capacitor.getPlatform() !== "web");
    }catch{
      return false;
    }
  })();

  const localAsset = path => {
    const clean=String(path || "").replace(/^\.\//,"");
    const base=isNative ? "./" : "/";
    return { url:`${base}${clean}?v=${encodeURIComponent(ASSET_VERSION)}` };
  };

  const CDN = Object.freeze({
    leafletCss:{ url:"https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", integrity:"sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H" },
    supabase:{ url:"https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js", integrity:"sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ" },
    scanner:{ url:"https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js", integrity:"sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+" },
    qrcode:{ url:"https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js", integrity:"sha384-3zSEDfvllQohrq0PHL1fOXJuC/jSOO34H46t6UQfobFOmxE5BpjjaIJY5F2/bMnU" },
    leaflet:{ url:"https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", integrity:"sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH" }
  });

  const LOCAL_LEAFLET_SRI = "sha384-UV1dV9B4/e+1ZINPaI5wznTZFEghDs7qCG2V79gjvQvme8lhVEKs/iDYkwpe7xIR";

  const applyIntegrity = (element, dep) => {
    if(dep?.integrity){
      element.integrity = dep.integrity;
      element.crossOrigin = "anonymous";
      element.referrerPolicy = "no-referrer";
    }
  };

  // Download starts for every script at once; execution order is kept below.
  // A preload with the same URL, integrity and CORS mode is reused by the
  // matching <script>, so nothing is fetched twice.
  const preloadScript = dep => {
    try{
      const link = document.createElement("link");
      link.rel = "preload";
      link.as = "script";
      link.href = dep.url;
      applyIntegrity(link, dep);
      document.head.appendChild(link);
    }catch{}
  };

  // Same-origin copies first; the pinned CDN file (original upstream SRI hash) is the
  // fallback when a copy cannot be loaded.
  const loadScriptFrom = (src, dep) => new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    applyIntegrity(script, dep);
    script.onload = () => resolve(src);
    script.onerror = () => {
      script.remove();
      reject(new Error(`SCRIPT_LOAD_FAILED:${src}`));
    };
    document.head.appendChild(script);
  });
  const loadScript = dep => loadScriptFrom(dep.url, dep)
    .catch(error => dep.fallback ? loadScriptFrom(dep.fallback, { integrity:dep.fallbackIntegrity || dep.integrity }) : Promise.reject(error));

  const loadCssFrom = (href, dep) => new Promise((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    applyIntegrity(link, dep);
    link.onload = () => resolve(href);
    link.onerror = () => {
      link.remove();
      reject(new Error(`CSS_LOAD_FAILED:${href}`));
    };
    document.head.appendChild(link);
  });
  const loadCss = dep => loadCssFrom(dep.url, dep)
    .catch(error => dep.fallback ? loadCssFrom(dep.fallback, dep) : Promise.reject(error));

  const fatal = error => {
    console.error("BiteBoss bootstrap:", error);
    const banner = document.getElementById("offlineBanner");
    if(banner){
      banner.textContent = "앱 구성 요소를 불러오지 못했습니다. 네트워크 연결 후 다시 실행해 주세요.";
      banner.classList.remove("hidden");
    }
  };

  // Web builds load the same-origin copies in /vendor (committed, produced by
  // scripts/vendor.mjs from the npm tarballs pinned in package-lock.json) with
  // the SRI hashes above; the CDN URL is only a fallback. Native builds use the
  // bundled ./vendor copies.
  const sameOrigin = (file, dep) => ({
    url:`/vendor/${file}?v=${encodeURIComponent(ASSET_VERSION)}`,
    integrity:file === "leaflet.js" ? LOCAL_LEAFLET_SRI : dep.integrity,
    fallback:dep.url,
    fallbackIntegrity:dep.integrity
  });
  const deps = isNative ? {
    leafletCss:{ url:"./vendor/leaflet.css" },
    supabase:{ url:"./vendor/supabase.js" },
    scanner:{ url:"./vendor/html5-qrcode.min.js" },
    qrcode:{ url:"./vendor/qrcode.min.js" },
    leaflet:{ url:"./vendor/leaflet.js" }
  } : {
    leafletCss:sameOrigin("leaflet.css", CDN.leafletCss),
    supabase:sameOrigin("supabase.js", CDN.supabase),
    scanner:sameOrigin("html5-qrcode.min.js", CDN.scanner),
    qrcode:sameOrigin("qrcode.min.js", CDN.qrcode),
    leaflet:sameOrigin("leaflet.js", CDN.leaflet)
  };

  // Execution order (dependencies):
  //   app-config.js            -> read by supabase.js
  //   supabase-js, html5-qrcode, qrcodejs, leaflet (independent libraries)
  //   supabase.js              -> needs app-config + supabase-js
  //   core-utils.js            -> shared helpers for every module below
  //   runtime-api.js           -> needs supabase.js + core-utils
  //   auth-session.js          -> needs runtime-api
  //   store-discovery.js, store-maps.js (leaflet), game-capture.js (html5-qrcode),
  //   ranking.js, ads.js       -> register on the shared bridge
  //   app.js                   -> wires everything; must run last
  const ORDER = Object.freeze([
    localAsset("./app-config.js"),
    deps.supabase,
    deps.scanner,
    deps.qrcode,
    deps.leaflet,
    localAsset("./supabase.js"),
    localAsset("./core-utils.js"),
    localAsset("./runtime-api.js"),
    localAsset("./auth-session.js"),
    localAsset("./store-discovery.js"),
    localAsset("./store-maps.js"),
    localAsset("./game-capture.js"),
    localAsset("./ranking.js"),
    localAsset("./ads.js"),
    localAsset("./app.js")
  ]);

  (async () => {
    const css = loadCss(deps.leafletCss);
    css.catch(() => {});
    ORDER.forEach(preloadScript);
    // Scripts run one after another in ORDER. A failed script stops the chain,
    // so app.js never starts with a missing dependency.
    for(let i = 0; i < ORDER.length - 1; i += 1) await loadScript(ORDER[i]);
    await css;
    await loadScript(ORDER[ORDER.length - 1]);
  })().catch(fatal);
})();
