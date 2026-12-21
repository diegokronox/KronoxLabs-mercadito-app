// Subir el número de versión en cada despliegue que cambie archivos de /public
const CACHE = 'mercaito-pwa-v8';
const CORE  = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

const guardar = (req, res) => {
  if (res && res.ok) { const copia = res.clone(); caches.open(CACHE).then(c => c.put(req, copia)); }
  return res;
};

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;                 // los POST a n8n nunca pasan por la caché
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;       // webhooks y otros orígenes: directo a red

  // Archivos con hash (Vite los nombra index-AbC123.js): inmutables → caché primero
  if (url.pathname.includes('/assets/')) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => guardar(req, res))));
    return;
  }

  // HTML, manifest, iconos…: RED primero (así cada despliegue llega solo); sin red → caché
  e.respondWith(
    fetch(req).then(res => guardar(req, res))
      .catch(() => caches.match(req).then(hit => hit || caches.match('./index.html')))
  );
});
