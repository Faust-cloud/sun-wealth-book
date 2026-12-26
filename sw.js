// 离线阅读：第一次打开时把页面和全部文字稿存进缓存，之后没网也能读
// 每次打开都先用缓存里的版本，同时在后台取新版本；你更新了仓库，读者下一次打开就能看到
const CACHE="sunbook-v5";
const FILES=["./","./index.html","./data.js","./manifest.webmanifest","./icon.svg","./icon-180.png"];
self.addEventListener("install",e=>{
e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(u=>new Request(u,{cache:"reload"})))).then(()=>self.skipWaiting()));
});
// 换了缓存名（比如改成 sunbook-v2）时，清掉旧缓存
self.addEventListener("activate",e=>{
e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith("sunbook-v")&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
self.addEventListener("fetch",e=>{
const r=e.request;
if(r.method!=="GET"||new URL(r.url).origin!==location.origin) return;
const hit=caches.open(CACHE).then(c=>c.match(r,{ignoreSearch:true}).then(res=>({c,res})));
const net=hit.then(({c})=>fetch(r.url,{cache:"no-cache",credentials:"same-origin"}).then(async res=>{if(res.ok) await c.put(r,res.clone()).catch(()=>{}); return res}));
e.respondWith(hit.then(({res})=>res||net));
e.waitUntil(net.catch(()=>{}));
});
