const BUILD = "1.1.12";
const CACHE_PREFIX = "biteboss-";
const CACHE_NAME = `${CACHE_PREFIX}v${BUILD}`;
const versioned = path => `${path}?v=${BUILD}`;
const OFFLINE_INDEX = versioned("./index.html");
const SHELL = [
  "./",
  versioned("./index.html"),
  versioned("./styles.css"),
  "./font-ui-1.woff2",
  versioned("./error-report.js"),
  versioned("./dialog.js"),
  versioned("./store-promo.js"),
  versioned("./wait-game.js"),
  versioned("./sheriff.js"),
  versioned("./store-passes.js"),
  versioned("./hero-banners.js"),
  versioned("./location-consent.js"),
  versioned("./store-profile.js"),
  versioned("./map-engine.js"),
  versioned("./store-map-view.js"),
  versioned("./bootstrap.js"),
  versioned("./core-utils.js"),
  versioned("./runtime-api.js"),
  versioned("./auth-session.js"),
  versioned("./store-discovery.js"),
  versioned("./store-maps.js"),
  versioned("./game-capture.js"),
  versioned("./ranking.js"),
  versioned("./ads.js"),
  versioned("./app.js"),
  versioned("./app-config.js"),
  versioned("./supabase.js"),
  versioned("./manifest.webmanifest"),
  versioned("./privacy-policy.html"),
  versioned("./support.html"),
  versioned("./terms.html"),
  versioned("./location-terms.html"),
  versioned("./partners.html"),
  versioned("./legal-page.js"),
  versioned("./partner-page.js"),
  versioned("./partners.css"),
  versioned("./vendor/supabase.js"),
  versioned("./vendor/html5-qrcode.min.js"),
  versioned("./vendor/qrcode.min.js"),
  versioned("./vendor/leaflet.js"),
  versioned("./vendor/leaflet.css")
];
// Admin and store-admin pages are not pre-cached for players; they are
// fetched from the network (network-first for documents) when opened.

// Install is all-or-nothing. If any shell file fails to download, the new
// cache is discarded and installation fails, so the previously installed
// worker and its complete cache stay in control.
self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try{
      await cache.addAll(SHELL.map(url => new Request(url, { cache:"reload" })));
    }catch(error){
      await caches.delete(CACHE_NAME);
      throw error;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    // Only drop older caches once the new one is confirmed complete.
    const current = await caches.open(CACHE_NAME);
    const ready = await current.match(OFFLINE_INDEX);
    if(ready){
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      );
    }
    await self.clients.claim();
  })());
});

function expectedKind(request, url){
  const destination = request.destination || "";
  if(destination === "script" || /\.m?js$/i.test(url.pathname)) return "script";
  if(destination === "style" || /\.css$/i.test(url.pathname)) return "style";
  if(destination === "manifest" || /\.webmanifest$/i.test(url.pathname)) return "manifest";
  if(/\.html?$/i.test(url.pathname)) return "document";
  return "";
}

// A JS/CSS/manifest request must never be answered with an HTML page
// (e.g. a rewrite/fallback). Such a response is treated as a failure.
// "default" only occurs for locally constructed responses (tests); real
// same-origin network responses are "basic".
function isSameOrigin(response){
  return Boolean(response) && (response.type === "basic" || response.type === "default");
}

function isAcceptable(response, kind){
  if(!response || !response.ok || !isSameOrigin(response)) return false;
  const type = String(response.headers.get("content-type") || "").toLowerCase();
  if((kind === "script" || kind === "style" || kind === "manifest") && type.includes("text/html")) return false;
  return true;
}

async function putInCache(request, response){
  try{
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response);
  }catch{}
}

async function cachedExact(request){
  return caches.match(request, { cacheName:CACHE_NAME })
    .then(hit => hit || caches.match(request));
}

async function networkFirstNavigation(request){
  try{
    const response = await fetch(request, { cache:"no-store" });
    if(response.ok && isSameOrigin(response)){
      void putInCache(request, response.clone());
    }
    return response;
  }catch{
    const hit = await cachedExact(request);
    if(hit) return hit;
    const index = await caches.match(OFFLINE_INDEX);
    if(index) return index;
    const root = await caches.match("./");
    if(root) return root;
    return Response.error();
  }
}

async function networkFirstAsset(request, kind){
  try{
    const response = await fetch(request, { cache:"no-cache" });
    if(isAcceptable(response, kind)){
      void putInCache(request, response.clone());
      return response;
    }
    const hit = await cachedExact(request);
    if(hit) return hit;
    // An HTML body for a script/style request is never passed through.
    return response.ok ? Response.error() : response;
  }catch{
    // Same URL (including ?v=BUILD) only. Never substitute index.html.
    const hit = await cachedExact(request);
    return hit || Response.error();
  }
}

async function staleWhileRevalidate(request){
  const hit = await cachedExact(request);
  const network = fetch(request)
    .then(response => {
      if(response.ok && isSameOrigin(response)) void putInCache(request, response.clone());
      return response;
    })
    .catch(() => hit || Response.error());
  return hit || network;
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if(request.method !== "GET") return;

  const url = new URL(request.url);
  if(url.origin !== self.location.origin) return;

  // Serverless/API responses are live data and are never served from cache.
  if(url.pathname.startsWith("/api/") || url.pathname.startsWith("/brand/") || url.pathname === "/sitemap.xml" || url.pathname === "/discover") return;

  if(request.mode === "navigate"){
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  const kind = expectedKind(request, url);
  if(kind){
    event.respondWith(networkFirstAsset(request, kind));
    return;
  }

  event.respondWith(staleWhileRevalidate(request));
});
