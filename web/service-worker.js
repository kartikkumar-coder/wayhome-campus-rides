const CACHE_NAME = 'wayhome-shell-v6';
const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js?v=6',
  './manifest.webmanifest',
  './wayhome-icon.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('wayhome-shell-') && key !== CACHE_NAME)
      .map((key) => caches.delete(key)),
  )));
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('./index.html')));
    return;
  }

  const assetUrl = new URL(request.url);
  const isShellAsset = SHELL_ASSETS.some((asset) => new URL(asset, self.registration.scope).pathname === assetUrl.pathname);
  if (!isShellAsset) return;
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
});
