/* sw.js — dium manager PWA service worker (manager scope only).
   The app is registered with { scope: '/manager' }; the public storefront (/)
   and the public order tracker (/track) are deliberately NOT controlled.
   Static shell: cache-first (revalidated in background).
   Supabase/API calls: never cached (always network, never POST).
   Version the CACHE name on every deploy that changes static files. */
'use strict';

var CACHE = 'dium-v40';
var VAPID_PUBLIC_KEY = 'BFNDjF5teiYudEl2RKonOFcauX0Mv-HJ1h1wREiEmPGuA_IPYC3OOYV8l1kuUvuKiSTttEuTH0J22r1ss3gu-j0';
/* The manager clean URL — never '/manager.html': a 308-redirected response
   must never be served to a navigation (browsers reject redirected results). */
var MANAGER_URL = '/manager';
var SHELL = [
  MANAGER_URL,
  './style.css',
  './calc.js',
  './inventory.js',
  './brands.js',
  './icons.js',
  './ui.js',
  './db.js',
  './postimport.js',
  './screens.js',
  './app.js',
  './parse-customer.js',
  './config.js',
  './manifest.json',
  './assets/logos/dium-tache-icon.svg',
  './assets/logos/dium-tache-stacked.svg',
  './assets/logos/dium-tache-dark.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/fonts/Vazirmatn[wght].woff2'
];

/** The tracker and the storefront are outside this worker's scope. */
function inManagerScope(pathname) {
  return pathname === '/manager' || pathname.indexOf('/manager/') === 0;
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      /* addAll fails as a whole if one entry 404s, so add one by one */
      return Promise.all(SHELL.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* optional */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      /* drop every old dium-* shell; keep only the current cache */
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE && k.indexOf('dium-') === 0) return caches.delete(k);
        return null;
      }));
    }).then(function () {
      /* Legacy installs registered this script at the site root. The manager
         now registers the same script at '/manager'; a root registration must
         unregister itself so it never controls the storefront or tracker. */
      var path = '';
      try { path = new URL(self.registration.scope).pathname; } catch (e) { path = self.registration.scope || ''; }
      if (path === '/') return self.registration.unregister();
      return null;
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;                      /* POST/PUT/DELETE → network only */

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;        /* CDN/fonts → browser default */

  /* respondWith(undefined) throws "Failed to convert value to 'Response'",
     so every path must end in a real Response — even a synthetic 503. */
  function offlineFallback() {
    return new Response('آفلاین هستید؛ اتصال اینترنت را بررسی کنید', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  /* navigations: network first so a new deploy is picked up immediately.
     Only /manager navigations are handled; anything else is left to the
     browser so the storefront and the tracker are never served a cached app. */
  if (req.mode === 'navigate') {
    if (!inManagerScope(url.pathname)) return;
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          return caches.match(MANAGER_URL).then(function (app) {
            return app || offlineFallback();
          });
        });
      })
    );
    return;
  }

  /* static assets: cache first, refresh in background */
  event.respondWith(
    caches.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      }).catch(function () { return hit || offlineFallback(); });
      return hit || net;
    })
  );
});

/* --------------------------------------------------------------- web push */
/* section 9.5: every push MUST show a visible notification */

self.addEventListener('push', function (event) {
  var data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : '' };
  }
  var title = data.title || 'دیوم';
  var options = {
    body: data.body || '',
    tag: data.tag || undefined,
    lang: 'fa',
    dir: 'rtl',
    icon: 'assets/icons/icon-192.png',
    badge: 'assets/icons/icon-192.png',
    data: { url: data.url || MANAGER_URL }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || MANAGER_URL;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        var pathname = '';
        try { pathname = new URL(c.url).pathname; } catch (e) { pathname = c.url || ''; }
        /* ONLY reuse a manager window. A storefront or tracker tab must never
           receive the deep-link postMessage (and must not be navigated away). */
        if (!inManagerScope(pathname)) continue;
        if ('focus' in c) {
          c.focus();
          /* Reuse the open app without a full reload: app.js applies the
             ?view=&order= route from this message. */
          if (c.postMessage) {
            c.postMessage({ type: 'dium:deep-link', url: url });
            return undefined;
          }
          if ('navigate' in c) c.navigate(url);
          return undefined;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })
  );
});

/* best effort: the app re-saves the new subscription on its next start */
self.addEventListener('pushsubscriptionchange', function (event) {
  event.waitUntil(resubscribe());
});

function vapidKey() {
  return Promise.resolve(VAPID_PUBLIC_KEY);
}

function resubscribe() {
  return vapidKey().then(function (key) {
    if (!key || key.indexOf('YOUR_') === 0) return null;
    return self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key)
    });
  }).catch(function () { return null; });
}

function urlBase64ToUint8Array(base64String) {
  var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  var raw = atob(base64);
  var out = new Uint8Array(raw.length);
  for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
