const SCOPE = new URL(self.registration.scope);
const PREFIX = "mi-nutricion-shell-";
const CACHE = PREFIX + "v2";
const assets = [
  "index.html", "app.js", "manifest.json", "privacy.html",
  "icon-192.png", "icon-512.png", "icon-maskable-512.png",
  "apple-touch-icon.png"
];
const staticUrls = new Set(assets.map((path) => new URL(path, SCOPE).href));
const home = new URL("index.html", SCOPE).href;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(assets.map((path) => new Request(new URL(path, SCOPE), {cache:"reload"})))
  ));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((keys) => Promise.all(keys
      .filter((key) => key.startsWith(PREFIX) && key !== CACHE)
      .map((key) => caches.delete(key)))),
    self.clients.claim()
  ]));
});

self.addEventListener("fetch", (event) => {
  const request=event.request;
  const url=new URL(request.url);
  if (request.method!=="GET" || url.origin!==SCOPE.origin || url.search ||
      request.headers.has("Authorization")) return;
  if (request.mode==="navigate" && (url.href===SCOPE.href||url.href===home)) {
    event.respondWith(fetch(request).catch(async()=>{
      const response=await caches.match(home,{cacheName:CACHE});
      return response || Response.error();
    }));
    return;
  }
  if (staticUrls.has(url.href)) {
    event.respondWith(fetch(request).catch(async()=>{
      const response=await caches.match(request,{cacheName:CACHE});
      return response || Response.error();
    }));
  }
});
