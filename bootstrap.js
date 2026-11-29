(() => {
  "use strict";

  const ASSET_VERSION = document.querySelector('meta[name="biteboss-build"]')?.content || "1.0.0";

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
    return `${base}${clean}?v=${encodeURIComponent(ASSET_VERSION)}`;
  };

  const CDN = Object.freeze({
    leafletCss:{ url:"https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", integrity:"sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H" },
    supabase:{ url:"https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js", integrity:"sha384-A97u3Qnt9GZHURO9YJZRe7VQgGUeFzcv6I1oIGnUTxQrCxnpQMwR0/G8F2zt9abZ" },
    scanner:{ url:"https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js", integrity:"sha384-c9d8RFSL+u3exBOJ4Yp3HUJXS4znl9f+z66d1y54ig+ea249SpqR+w1wyvXz/lk+" },
    qrcode:{ url:"https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js", integrity:"sha384-3zSEDfvllQohrq0PHL1fOXJuC/jSOO34H46t6UQfobFOmxE5BpjjaIJY5F2/bMnU" },
    leaflet:{ url:"https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", integrity:"sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH" }
  });

  const applyIntegrity = (element, dep) => {
    if(dep?.integrity){
      element.integrity = dep.integrity;
      element.crossOrigin = "anonymous";
      element.referrerPolicy = "no-referrer";
    }
  };

  const loadScript = dep => new Promise((resolve, reject) => {
    const src = typeof dep === "string" ? dep : dep.url;
    const script = document.createElement("script");
    script.src = src;
    script.async = false;
    applyIntegrity(script, typeof dep === "string" ? null : dep);
    script.onload = () => resolve(src);
    script.onerror = () => {
      script.remove();
      reject(new Error(`SCRIPT_LOAD_FAILED:${src}`));
    };
    document.head.appendChild(script);
  });

  const loadCss = dep => new Promise((resolve, reject) => {
    const href = dep.url;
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

  const fatal = error => {
    console.error("BiteBoss bootstrap:", error);
    const banner = document.getElementById("offlineBanner");
    if(banner){
      banner.textContent = "앱 구성 요소를 불러오지 못했습니다. 네트워크 연결 후 다시 실행해 주세요.";
      banner.classList.remove("hidden");
    }
  };

  (async () => {
    // Web builds load exact, integrity-checked CDN versions. The hashes match the
    // npm tarballs pinned in package.json / package-lock.json (see
    // scripts/vendor.mjs for the native copies).
    const deps = isNative ? {
      leafletCss:{ url:"./vendor/leaflet.css" },
      supabase:{ url:"./vendor/supabase.js" },
      scanner:{ url:"./vendor/html5-qrcode.min.js" },
      qrcode:{ url:"./vendor/qrcode.min.js" },
      leaflet:{ url:"./vendor/leaflet.js" }
    } : CDN;

    await loadCss(deps.leafletCss);

    await loadScript(localAsset("./app-config.js"));
    await loadScript(deps.supabase);
    await loadScript(deps.scanner);
    await loadScript(deps.qrcode);
    await loadScript(deps.leaflet);
    await loadScript(localAsset("./supabase.js"));
    await loadScript(localAsset("./core-utils.js"));
    await loadScript(localAsset("./runtime-api.js"));
    await loadScript(localAsset("./auth-session.js"));
    await loadScript(localAsset("./store-discovery.js"));
    await loadScript(localAsset("./store-maps.js"));
    await loadScript(localAsset("./game-capture.js"));
    await loadScript(localAsset("./ranking.js"));
    await loadScript(localAsset("./ads.js"));
    await loadScript(localAsset("./app.js"));
  })().catch(fatal);
})();