/* سكينة — service worker
   Shell: cache-first.  Quran audio: IndexedDB (app side).
   Podcast audio: Cache API, including opaque responses from hosts
   that don't send CORS headers (downloaded on request only). */
const SHELL = 'sakina-shell-v5';
const AUDIO = 'sakina-audio-v1';

const SHELL_FILES = [
  './',
  'index.html',
  'css/styles.css',
  'js/app.js',
  'js/prayer.js',
  'data/azkar.json',
  'manifest.webmanifest',
  'data/quran.json',
  'data/reciters.json',
  'data/sizes.json',
  'data/podcasts.json',
  'fonts/cairo-arabic.woff2',
  'fonts/cairo-latin.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'icons/podcasts/murtada.jpg',
  'icons/podcasts/alfajr.jpg',
  'icons/podcasts/socrates.jpg',
  'icons/podcasts/finjan.jpg',
  'icons/podcasts/hewrat.jpg',
  'icons/podcasts/thrones.jpg'
];

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SHELL);
    await Promise.all(SHELL_FILES.map(f => c.add(new Request(f, { cache: 'reload' })).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== SHELL && k !== AUDIO).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

const isAudio = url =>
  /\.mp3(\?|$)/i.test(url.pathname) ||
  /\/episodeAudioFile\//.test(url.pathname) ||
  /\/podcast\/play\//.test(url.pathname) ||
  /simplecastaudio|ausha\.co|buzzsprout|megaphone|anchor\.fm/i.test(url.hostname);

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (isAudio(url)) {
    e.respondWith((async () => {
      const c = await caches.open(AUDIO);
      const hit = await c.match(url.href, { ignoreVary: true, ignoreSearch: false });
      if (hit) return hit;
      return fetch(req);
    })());
    return;
  }

  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(SHELL);
      return (await c.match('index.html')) || fetch(req).catch(() => Response.error());
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(SHELL);
    const hit = await c.match(req, { ignoreVary: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') c.put(req, res.clone());
      return res;
    } catch (err) {
      return Response.error();
    }
  })());
});

self.addEventListener('message', e => {
  const data = e.data || {};
  const port = e.ports && e.ports[0];

  if (data.type === 'cache-audio' && data.url) {
    (async () => {
      try {
        const res = await fetch(data.url, { mode: 'no-cors', cache: 'reload', credentials: 'omit' });
        if (!res) throw new Error('no response');
        if (res.type === 'opaque' || res.ok) {
          const c = await caches.open(AUDIO);
          await c.put(data.url, res);
          port && port.postMessage({ ok: true, opaque: res.type === 'opaque' });
        } else {
          port && port.postMessage({ ok: false, status: res.status });
        }
      } catch (err) {
        port && port.postMessage({ ok: false, error: String(err) });
      }
    })();
    return;
  }

  if (data.type === 'delete-audio' && data.url) {
    caches.open(AUDIO).then(c => c.delete(data.url)).then(ok => port && port.postMessage({ ok })).catch(() => port && port.postMessage({ ok: false }));
    return;
  }

  if (data.type === 'skip-waiting') self.skipWaiting();
});
