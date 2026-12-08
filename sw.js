// Offline-skal: appens egne filer caches, så listen åbner uden net i butikken.
const V = 'markedsdag-v2';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/catalog.js', 'js/parser.js', 'js/data.js', 'js/geo.js', 'js/files.js', 'js/config.js', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  const cacheable = u.origin === location.origin || /fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|www\.gstatic\.com\/firebasejs/.test(u.href);
  if (!cacheable) return;
  // Netværk først (så opdateringer slår igennem), cache hvis offline
  e.respondWith(fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(V).then(ca => ca.put(e.request, c)); } return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
