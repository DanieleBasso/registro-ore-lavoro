const CACHE='registro-ore-cache-v1-5';
const FILES=['./','./index.html','./app.js?v=1.5','./drive-backup.js?v=1.5','./manifest.webmanifest','./icon-192.png','./icon-512.png','./xlsx.full.min.js'];
self.addEventListener('install',e=>e.waitUntil((async()=>{const c=await caches.open(CACHE);await c.addAll(FILES.map(path=>new Request(path,{cache:'reload'})));await self.skipWaiting()})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k!==CACHE&&k.startsWith('registro-ore-cache-'))await caches.delete(k);await self.clients.claim()})()));
self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;e.respondWith((async()=>{const c=await caches.open(CACHE);return (await c.match(e.request))||fetch(e.request)})())});
