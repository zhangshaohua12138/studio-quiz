/* 离线缓存：知识竞答 */
var CACHE = "studio-quiz-20261215c";
var ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./assets/style.css",
  "./assets/tool.css",
  "./assets/tool-quiz.css",
  "./assets/main.js",
  "./assets/store-quiz.js",
  "./assets/studio-store.js",
  "./assets/tool-quiz.js",
  "./assets/quiz-default.js",
  "./assets/app-icon-192.png",
  "./assets/app-icon-512.png"
];

self.addEventListener("install", function(e){
  e.waitUntil(
    caches.open(CACHE).then(function(c){
      return Promise.all(ASSETS.map(function(url){
        return c.add(url).catch(function(){ /* 单个资源失败不影响整体安装 */ });
      }));
    }).then(function(){ return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k !== CACHE; })
        .map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

/* 缓存优先，命中后后台顺手更新；断网回退到首页。
   接口请求（/api/...）一律走网络，绝不缓存，否则会看到旧的成绩。 */
self.addEventListener("fetch", function(e){
  if (e.request.method !== "GET") return;
  var url;
  try { url = new URL(e.request.url); } catch (err) { return; }
  if (url.origin !== location.origin) return;
  if (url.pathname.indexOf("/api/") >= 0) return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(function(hit){
      if (hit) return hit;
      return fetch(e.request).then(function(res){
        if (res && res.status === 200 && res.type === "basic") {
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(e.request, copy); }).catch(function(){});
        }
        return res;
      }).catch(function(){
        return caches.match("./index.html");
      });
    })
  );
});
