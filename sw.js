/**
 * =========================================================================
 * ⚡ Service Worker لمتجر ولوحة تحكم بَيَان ستور (PWA Offline + Instant Speed)
 * =========================================================================
 */
const CACHE_NAME = 'bayan-store-pwa-v5.7.19';
const CORE_SHELL_URLS = [
  './',
  './index.html',
  './admin.html',
  './manifest.json',
  './admin-manifest.json',
  './fonts/cairo.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/admin-192.png',
  './icons/admin-512.png',
  './js/firebase_config.js?v=5.7.19',
  './js/pwa_install.js?v=5.7.19',
  './js/storefront.js?v=5.7.19',
  './js/storefront_drawer.js?v=5.7.19',
  './js/abandoned_cart_tracker.js?v=5.7.19',
  './js/admin_categories.js?v=5.7.19',
  './js/admin_media_tools.js?v=5.7.19',
  './js/admin_bulk_media.js?v=5.7.19',
  './js/admin_visibility.js?v=5.7.19',
  './js/admin_crm_abandoned.js?v=5.7.19'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        CORE_SHELL_URLS.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => null))
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  // استثناء طلبات فايربيس والشبكات الخارجية من الكاش لضمان البيانات الحية دائماً
  if (url.origin !== self.location.origin) {
    return;
  }

  if (url.pathname.endsWith('/version.json')) return; // فحص الإصدار دايماً من الشبكة
  const isStaticAsset =
    (url.pathname.includes('/icons/') || url.pathname.includes('/fonts/')) &&
    !url.pathname.endsWith('.css');

  if (isStaticAsset) {
    // Cache-first مع تحديث بالخلفية للأيقونات والخطوط
    event.respondWith(
      caches.match(req).then((cached) => {
        const netFetch = fetch(req)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => { });
            }
            return res;
          })
          .catch(() => cached);
        return cached || netFetch;
      })
    );
    return;
  }

  // Network-first لصفحات HTML وملفات JS/CSS مع تجاوز كاش HTTP لضمان أحدث إصدار فور النشر، مع دعم الأوفلاين
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => { });
        }
        return res;
      })
      .catch(async () => {
        const exact = await caches.match(req);
        if (exact) return exact;
        // احتياطي مهم لتشغيل الروابط ذات ?shop=SHOP_... أثناء الأوفلاين
        const byPath = await caches.match(url.pathname);
        if (byPath) return byPath;
        if (req.mode === 'navigate') {
          const page = url.pathname.includes('admin') ? './admin.html' : './index.html';
          return (await caches.match(page)) || (await caches.match('./index.html')) || Response.error();
        }
        return Response.error();
      })
  );
});
