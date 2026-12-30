/* Mantle Library — service worker (offline-first).
   ⚠ Bump CACHE_VERSION after ANY change to any file before deploying — users
   will otherwise see stale files. */
const CACHE_VERSION = 'mantle-v152';

// Saved recordings live in their own cache, which updates never delete, so
// bumping CACHE_VERSION no longer wipes audio people have saved for offline.
// If a recording is replaced, give it a new file name (or ?v=) so saved copies
// of the old one are not served. Bump this name only to clear everyone's audio.
const AUDIO_CACHE = 'mantle-audio-v1';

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

// Move any audio saved in an older app-shell cache into AUDIO_CACHE before
// that cache is deleted (one-off for people updating from v143 or earlier).
function rescueAudio(oldName) {
  return caches.open(oldName).then(function (oldCache) {
    return oldCache.keys().then(function (requests) {
      var audioReqs = requests.filter(function (req) {
        return new URL(req.url).pathname.indexOf('/audio/') !== -1;
      });
      if (!audioReqs.length) return undefined;
      return caches.open(AUDIO_CACHE).then(function (audioCache) {
        return Promise.all(audioReqs.map(function (req) {
          return audioCache.match(req).then(function (have) {
            if (have) return undefined;
            return oldCache.match(req).then(function (res) {
              // Only whole files are useful offline; skip partial (206) copies.
              if (res && res.status === 200) return audioCache.put(req, res);
              return undefined;
            });
          });
        }));
      });
    });
  }).catch(function () { return undefined; });
}

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (names) {
        return Promise.all(names.map(function (name) {
          if (name === CACHE_VERSION || name === AUDIO_CACHE) return undefined;
          return rescueAudio(name).then(function () { return caches.delete(name); });
        }));
      })
      // A clean-up failure must never block activation: if activate throws, the
      // new worker is discarded and people stay stuck on the old version
      // (JustQuran hit exactly this in its v126).
      .catch(function () { return undefined; })
      .then(function () { return self.clients.claim(); })
  );
});

// Whole-file downloads already under way, so seeking while a recording is
// still being saved doesn't start the same download again.
var savingNow = {};

// Serve a byte range from a saved whole file, so seeking works offline in
// browsers (Safari in particular) that ask for audio in ranges.
function rangeResponse(request, full) {
  var range = request.headers.get('range');
  if (!range) return Promise.resolve(full);
  var m = /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return Promise.resolve(full);
  return full.arrayBuffer().then(function (buf) {
    var size = buf.byteLength;
    var start = m[1] === '' ? Math.max(0, size - Number(m[2])) : Number(m[1]);
    var end = (m[1] !== '' && m[2] !== '') ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': full.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
        'Content-Length': String(end - start + 1),
        'Accept-Ranges': 'bytes'
      }
    });
  });
}

self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;

  var url = new URL(event.request.url);

  // Only handle same-origin requests; this app makes no external requests.
  if (url.origin !== self.location.origin) return;

  // Downloads (e.g. the printable sample PDF) go straight to the network
  // so a one-off file doesn't take up space in the offline cache.
  if (url.pathname.indexOf('/downloads/') !== -1) return;

  // Audio: saved on first play. Serve the saved copy when there is one;
  // otherwise play straight from the network and, in the background, save a
  // whole copy (a ranged 206 reply can't be stored) for next time and offline.
  if (url.pathname.indexOf('/audio/') !== -1) {
    var key = url.origin + url.pathname + url.search;
    event.respondWith(
      caches.open(AUDIO_CACHE).then(function (cache) {
        return cache.match(key).then(function (cached) {
          if (cached) return rangeResponse(event.request, cached);
          // 'no-store' skips the browser's HTTP cache, which would otherwise make
          // a retry wait behind an earlier download that got stuck.
          var saving = Promise.resolve();
          var network = fetch(event.request, { cache: 'no-store' }).then(function (response) {
            if (response && response.status === 200) {
              saving = cache.put(key, response.clone());   // copy before the player reads it
            } else if (response && response.status === 206) {
              // Ranged reply: fetch the whole file once and save that instead.
              saving = savingNow[key] || (savingNow[key] = fetch(key, { cache: 'no-store' }).then(function (whole) {
                if (whole && whole.status === 200) return cache.put(key, whole);
                return undefined;
              }).finally(function () { delete savingNow[key]; }));
            }
            event.waitUntil(saving.catch(function () { return undefined; }));
            return response;
          });
          return network;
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
