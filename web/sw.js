/* يخزّن ملفات التطبيق ليعمل دون إنترنت. غيّر CACHE عند كل إصدار. */
const CACHE = 'ataba-v0.2.0';
const FILES = ['./', 'index.html', 'css/styles.css', 'js/validator.js', 'js/ai.js', 'js/providers.js', 'js/router.js', 'js/bench.js',
  'js/native.js', 'js/keystore.js', 'js/local.js', 'js/engine-ui.js', 'js/app.js',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // طلبات الذكاء الاصطناعي تمر مباشرة
  e.respondWith(
    fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
