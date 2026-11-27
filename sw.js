/* sw.js — service worker for dium manager PWA (AGENTS.md §8 offline shell). */

/* The app uses classic `<script src="…">` (no `type="module"`), so the service
   worker runs on the fetch event only. It stays simple — cache the essential
   assets, stay offline for the shell, and let the app's `app.js` handle the
   realtime/Telegram logic when online. */

const CACHE_NAME = 'dium-v1';
const ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/calc.js',
  '/ui.js',
  '/manifest.json',
  '/assets/icons/icon.svg',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png',
  '/assets/icons/icon-maskable-192.png',
  '/assets/icons/icon-maskable-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS))
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  if (!event.request.url.startsWith(self.location.origin)) return;

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(network => {
        // Cache-as-first-strategy for index.html and shell assets
        if (event.request.url.endsWith('/index.html') ||
            event.request.url.endsWith('/')) {
          event.waitUntil(
            caches.open(CACHE_NAME).then(cache => cache.add(event.request))
          );
        }
        return network;
      }).catch(() => cached);
    })
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))
      );
    })
  );
});