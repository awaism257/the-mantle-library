/* Mantle Library — service worker (offline-first).
   ⚠ Bump CACHE_VERSION after ANY change to any file before deploying — users
   will otherwise see stale files. */
const CACHE_VERSION = 'mantle-v142';

// App shell: everything needed to render the library fully offline.
// Audio and album art are runtime-cached on first request so installs stay instant.
const PRECACHE_URLS = [
  './',
  'index.html',
  'support.html',
  'privacy.html',
  'css/styles.css',
  'js/app.js',
  'js/settings.js',
  'content/works.json',
  'fonts/DigitalKhattIndoPak.otf',
  'fonts/DigitalKhattV2.ttf',
  'fonts/honorifics.ttf',
  'manifest.webmanifest',
  'icons/favicon.ico',
  'icons/favicon-64.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-192.png',
  'icons/icon-maskable-512.png',
  'icons/justquran-icon.png',
  'icons/munajaat-icon.png',
  'icons/books/book-odes.jpg',
  'icons/books/book-garden-vol1.jpg',
  'icons/books/book-garden-vol2.jpg',
  'icons/books/book-garden-vol3.jpg',
  'icons/books/book-garden-vol4.jpg',
  'icons/books/book-signs-of-the-hour.jpg',
  'icons/books/book-noble-prophet.jpg',
  'icons/books/book-noble-companions.jpg',
  'icons/books/book-manners.jpg',
  'icons/books/book-softening-of-hearts.jpg',
  'icons/books/book-shield-vol1.jpg',
  'icons/books/book-seerah-colouring.jpg',
  'icons/books/book-prophets-colouring.jpg',
  'icons/books/book-sahabah-colouring.jpg',
  'icons/books/rf-5-star-seal.png',
  'icons/bg-tile-dark.jpg',
  'icons/bg-tile-light.jpg'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(function (cache) { return cache.addAll(PRECACHE_URLS); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (names) {
        return Promise.all(names.map(function (name) {
          if (name !== CACHE_VERSION) return caches.delete(name);
          return undefined;
        }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;

  var url = new URL(event.request.url);

  // Only handle same-origin requests; this app makes no external requests.
  if (url.origin !== self.location.origin) return;

  // Downloads (e.g. the printable sample PDF) go straight to the network
  // so a one-off file doesn't take up space in the offline cache.
  if (url.pathname.indexOf('/downloads/') !== -1) return;

  // Audio: cache-on-first-play (runtime caching). Serve from cache when
  // present; otherwise fetch from network and store a copy for offline use.
  if (url.pathname.indexOf('/audio/') !== -1) {
    event.respondWith(
      caches.open(CACHE_VERSION).then(function (cache) {
        return cache.match(event.request).then(function (cached) {
          if (cached) return cached;
          // 'no-store' skips the browser's HTTP cache, which would otherwise make
          // a retry wait behind an earlier download that got stuck. The offline
          // copy still goes into this service-worker cache below.
          return fetch(event.request, { cache: 'no-store' }).then(function (response) {
            if (response && response.ok) {
              cache.put(event.request, response.clone());
            }
            return response;
          });
        });
      })
    );
    return;
  }

  // App shell: cache-first, with network fallback that populates the cache.
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(function (cached) {
      if (cached) return cached;
      return fetch(event.request).then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();
          caches.open(CACHE_VERSION).then(function (cache) {
            cache.put(event.request, copy);
          });
        }
        return response;
      }).catch(function () {
        // Offline and not cached: fall back to the app shell for navigations.
        if (event.request.mode === 'navigate') {
          return caches.match('index.html');
        }
        throw new Error('Offline and resource not cached: ' + url.pathname);
      });
    })
  );
});
