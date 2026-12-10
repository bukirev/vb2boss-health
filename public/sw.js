/**
 * Service worker: офлайн-оболочка и кэш статики.
 * API всегда идёт в сеть — данные о состоянии нельзя показывать из кэша SW.
 */

const VERSION = "v5";
const APP_URL = new URL(self.registration.scope);
const CACHE_PREFIX = `vb2health-${APP_URL.pathname}-`;
const SHELL_CACHE = `${CACHE_PREFIX}shell-${VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${VERSION}`;

const SHELL = [
  "./",
  "./index.html",
  "./install.html",
  "./app.css",
  "./manifest.webmanifest",
  "./js/theme-init.js",
  "./js/util.js",
  "./js/store.js",
  "./js/api.js",
  "./js/render.js",
  "./js/dialogs.js",
  "./js/app.js",
  "./icons/favicon.svg",
  "./icons/favicon-32.png",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-192.png",
  "./icons/icon-maskable-512.png",
].map((path) => new URL(path, APP_URL).href);

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        SHELL.map(async (url) => {
          try {
            const response = await fetch(new Request(url, { cache: "reload" }));
            if (response.ok) await cache.put(url, response);
          } catch {
            /* Один недоступный файл не должен ломать установку. */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([SHELL_CACHE, RUNTIME_CACHE]);
      for (const key of await caches.keys()) {
        if (key.startsWith(CACHE_PREFIX) && !keep.has(key)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(APP_URL.pathname)) return;
  const path = url.pathname.slice(APP_URL.pathname.length);
  if (path.startsWith("api/") || path === "data/summary.json" || path === "sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(networkFirstAsset(request));
});

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(request, response.clone());
      return response;
    }
    // Прокси или сам сервер могут ответить 502/503, пока приложение
    // перезапускается. Для навигации это не лучше разрыва связи.
    const cached = await cachedShell(request);
    if (cached && response.status >= 500) return cached;
    return response;
  } catch {
    const cached = await cachedShell(request);
    if (cached) return cached;
    return new Response("Офлайн: оболочка приложения не сохранена.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function cachedShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  return (
    (await cache.match(request)) ||
    (await cache.match(new URL("index.html", APP_URL).href)) ||
    (await cache.match(APP_URL.href))
  );
}

/**
 * Статику отдаём из сети, а кэш используем только при отсутствии связи.
 * Монитор обновляется чаще, чем меняется версия оболочки: так правки JS/CSS
 * применяются сразу после перезагрузки, без ожидания фоновой ревалидации.
 */
async function networkFirstAsset(request) {
  const runtime = await caches.open(RUNTIME_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok && response.type === "basic") {
      await runtime.put(request, response.clone());
      return response;
    }
    if (response.status >= 500) {
      const cached = await cachedAsset(request, runtime);
      if (cached) return cached;
    }
    return response;
  } catch {
    const cached = await cachedAsset(request, runtime);
    if (cached) return cached;
    return new Response("Офлайн: файл недоступен.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

async function cachedAsset(request, runtime) {
  const shell = await caches.open(SHELL_CACHE);
  return (await shell.match(request)) || (await runtime.match(request));
}
