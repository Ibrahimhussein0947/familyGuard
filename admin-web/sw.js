'use strict';
// Makes the panel installable and lets its empty shell open without a network.
// Only the panel's own static files are cached. API answers hold family data and are never stored.
const CACHE = 'fg-admin-shell-v1';
const SHELL = ['./', 'index.html', 'app.js', 'dataset.js', 'config.js', 'style.css', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png']
  .map((path) => new URL(path, self.location).href);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

// network first, so a new version of the panel shows at once; the cache is only for being offline
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !SHELL.includes(request.url)) return;
  event.respondWith(fetch(request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
    }
    return response;
  }).catch(() => caches.match(request).then((cached) => cached || Response.error())));
});
