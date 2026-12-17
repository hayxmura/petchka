// 画面を端末に覚えさせて、圏外でもアプリが開けるようにする。
// 記録の溜め込み（IndexedDB）は段階1でやるので、ここでは何も溜めない。

const CACHE = 'petchka-v1';
const SCOPE = new URL(self.registration.scope);
const START = SCOPE.pathname; // 例 /petchka/

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([START, START + 'manifest.webmanifest', START + 'icon-192.png']))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // よそ（Apps Script など）への行き来には一切さわらない。
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(START)) return;

  // 画面を開くとき：まずネットワーク、だめなら覚えてある画面。
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(START, copy));
          return res;
        })
        .catch(() => caches.match(START).then((hit) => hit || Response.error())),
    );
    return;
  }

  // 部品（JS・CSS・アイコン）：まず覚えてあるもの、裏で新しくする。
  event.respondWith(
    caches.match(req).then((hit) => {
      const fresh = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => hit || Response.error());
      return hit || fresh;
    }),
  );
});
