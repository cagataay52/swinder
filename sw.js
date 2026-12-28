// Swinder service worker: network-first for the app shell, so updates show up
// immediately; the cache is only a fallback when offline.
const CACHE_NAME = 'swinder-v33';
const SHELL = ['./', './index.html', './css/app.css', './js/app.js', './js/audio.js', './js/text.js', './js/backend-firebase.js', './js/backend-demo.js', './manifest.json', './icon-192x192.png'];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(SHELL)).catch(() => {}));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase, Cloudinary, fonts, images: straight to network
  event.respondWith(
    fetch(req, { cache: 'no-store' })
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE_NAME).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then((r) => r || caches.match('./index.html')))
  );
});

// ---------- notifications ----------
// They arrive as a push (sent by functions/index.js) or, while the app is open in the
// background, straight from the page. Whichever comes second finds it already shown.
const isSafari = /Safari/.test(self.navigator.userAgent) && !/Chrome|Chromium|Android/.test(self.navigator.userAgent);

async function show(d, fromPush) {
  const tag = d.link || d.id || 'swinder'; // one per chat / post, the newest replaces the last
  const shown = (await self.registration.getNotifications({ tag })).some((n) => n.data && d.id && n.data.id === d.id);
  // Safari cancels the subscription of sites that get a push and show nothing, so there
  // the same one is put up again, silently.
  if (shown && !(fromPush && isSafari)) return;
  await self.registration.showNotification(d.title || 'Swinder', {
    body: d.body || 'Yeni bir bildirimin var',
    icon: 'icon-192x192.png', badge: 'icon-192x192.png',
    tag, renotify: !shown, data: { id: d.id, link: d.link },
  });
}

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data.json().data || {}; } catch (e) { /* show the generic text */ }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // On screen: the app shows it itself.
    if (!isSafari && windows.some((w) => w.visibilityState === 'visible')) return;
    await show(d, true);
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'notify') event.waitUntil(show(event.data.d, false));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = event.notification.data && event.notification.data.link;
  const link = /^#\//.test(raw || '') ? raw : '#/home'; // only ever open our own pages
  event.waitUntil((async () => {
    const [win] = await self.clients.matchAll({ type: 'window' });
    if (win) { await win.focus(); win.postMessage({ type: 'open', link }); } else await self.clients.openWindow('./index.html' + link);
  })());
});
