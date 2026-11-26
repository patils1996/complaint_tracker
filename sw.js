// Offline shell: pages load fast and open without network; data always comes fresh from the server.
const CACHE = 'rct-v3';
const SHELL = ['./', './index.html', './config.js', './adapter.js', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/hpcl-logo-sm.png', './icons/hpcl-emblem.png', './icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /users\.xlsx|seed-/.test(u.pathname)) return; // never cache logins or data
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request)));
});
