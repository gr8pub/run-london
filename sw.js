/* Forefoot offline helper v0.13. Same-origin files only; maps, place search and embeds always go to the network. */
const CACHE = 'ff-run-v0.31b';
const SHELL = ['./', 'index.html', 'about.html', 'roles.html', 'config.js', 'brand.css', 'events.json', 'manifest.webmanifest',
  'core/engine.js', 'core/go.js', 'core/i18n.js', 'core/style.css', 'core/about.js', 'core/vendor/leaflet.js', 'core/vendor/leaflet.css', 'core/vendor/supabase.js',
  'logos/icon.svg', 'logos/logo-white.svg', 'logos/icon-180.png', 'logos/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ff-run-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  /* Network first for everything, so updates arrive at once; the cache is only the offline fallback. */
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, {ignoreSearch: true})));
});
