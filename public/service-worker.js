const drawShell = "/assets/draw/shell.html",
  drawCore = [
    drawShell,
    "/assets/draw/vendor/pdf-lib.js",
    "/assets/draw/vendor/jszip.js",
    "/assets/js/upload-parts.js?v=13",
    "/assets/js/pdf-engine.js?v=5",
    ...[
      "js/core/binary.js?v=6",
      "css/app.css?v=128",
      "vendor/js-sha256-0.11.1/sha256.min.js",
      "js/main.js?v=155",
      "js/core/model.js?v=121",
      "js/engine/geometry.js?v=123",
      "js/engine/render.js?v=126",
      "js/engine/surface.js?v=134",
      "js/engine/pages.js?v=132",
      "js/engine/handwriting.js?v=118",
      "js/engine/writing.js?v=142",
      "js/ui/handwriting.js?v=136",
      "js/export/files.js?v=143",
      "js/export/zip.js?v=121",
      "js/export/raster-pdf.js?v=119",
      "js/storage/db.js?v=136",
      "js/storage/ink.js?v=119",
      "js/sync/drive.js?v=149",
      "js/sync/merge.js?v=137",
      "js/sync/server.js?v=145",
      "js/sync/uploads.js?v=25",
      "js/sync/jobs.js?v=121",
      "js/ui/dom.js?v=118",
      "js/ui/editor.js?v=149",
      "js/ui/fields.js?v=118",
      "js/ui/library.js?v=142",
      "js/ui/sync-indicator.js?v=127",
      "js/ui/objects.js?v=143",
      "js/workers/archive-worker.js?v=143",
      "fonts/caveat-cyrillic.woff2?v=2",
      "fonts/caveat-latin.woff2?v=2",
      "fonts/manrope-cyrillic-400.woff2?v=2",
      "fonts/manrope-cyrillic-700.woff2?v=2",
      "fonts/manrope-latin-400.woff2?v=2",
      "fonts/manrope-latin-700.woff2?v=2",
      "fonts/marck-cyrillic.woff2?v=2",
      "fonts/marck-latin.woff2?v=2",
    ].map((file) => "/assets/draw/" + file),
  ],
  optionalLibraries = new Map([
    ["/assets/vendor/pdfjs-6.5.438/", "studpulse-pdfjs-6.5.438-2"],
    ["/assets/vendor/maplibre-6.18.0/", "studpulse-maplibre-6.18.0"],
  ]),
  shellCache = "studpulse-shell-v134-4",
  icon192 = "/icons/icon-192.png",
  shellAssets = [
    "/offline-shell.html",
    // Сеть может пропасть между получением HTML и запуском модуля приложения.
    "/runtime-config.js",
    "/assets/js/app.js?v=196",
    "/assets/js/api.js?v=130",
    "/assets/js/pages-account.js?v=143",
    "/assets/js/offline-shell.js?v=125",
    "/assets/css/app.css?v=127",
    "/assets/css/study.css?v=146",
    "/assets/js/ui.js?v=116",
    "/assets/js/schedule-tools.js?v=118",
    "/assets/js/icons.js?v=115",
    "/assets/js/time.js?v=112",
    "/assets/js/lesson-colors.js?v=111",
    "/assets/js/offline.js?v=124",
    "/assets/js/mail-drafts-local.js?v=119",
    "/manifest.webmanifest",
    "/icons/apple-touch-icon.png",
    "/icons/icon-512.png",
    "/icons/icon.svg?v=2",
    icon192,
  ],
  corePaths = new Set([...shellAssets, ...drawCore]),
  drawReady = drawShell + "?offline-ready";
async function installResources(cache, urls) {
  const requests = [];
  await Promise.all(
    urls.map(async (url) => {
      const existing = url.startsWith("/assets/") && /[?]v=\d+$/.test(url) ? await caches.match(url) : null;
      existing?.ok && "opaque" !== existing.type
        ? await cache.put(url, existing)
        : requests.push(new Request(url, { cache: "reload" }));
    }),
  );
  requests.length && (await cache.addAll(requests));
}
// Во время открытия Draw браузер и фоновая подготовка могут одновременно
// запросить один модуль. Ждём только нужный файл, а не весь комплект.
const preparing = new Map();
async function prepareAssets(cache, urls) {
  await Promise.all(urls.map((url) => {
    if (preparing.has(url)) return preparing.get(url);
    const task = (async () => {
      if (await cache.match(url)) return;
      await installResources(cache, [url]);
    })().finally(() => preparing.delete(url));
    preparing.set(url, task);
    return task;
  }));
}
let warmingDraw;
function warmDraw(cache) {
  return (warmingDraw ??= (async () => {
    const pdfCache = await caches.open(optionalLibraries.get("/assets/vendor/pdfjs-6.5.438/"));
    const pdfScripts = ["/assets/vendor/pdfjs-6.5.438/pdf.js", "/assets/vendor/pdfjs-6.5.438/pdf.worker.js"];
    if (await cache.match(drawReady)) {
      const libraries = await Promise.all([
        cache.match("/assets/draw/vendor/pdf-lib.js"),
        cache.match("/assets/draw/vendor/jszip.js"),
        ...pdfScripts.map((file) => pdfCache.match(file)),
      ]);
      if (libraries.every((response) => response?.ok)) return;
      await cache.delete(drawReady);
    }
    await prepareAssets(cache, drawCore);
    await prepareAssets(pdfCache, pdfScripts);
    await cache.put(drawReady, new Response("ready"));
  })().finally(() => {
    warmingDraw = null;
  }));
}
async function cachedAsset(request, cacheName, refresh = false) {
  const cache = await caches.open(cacheName);
  if (!refresh) {
    const url = new URL(request.url);
    const pending = preparing.get(url.pathname + url.search);
    if (pending) await pending.catch(() => {});
    const e = await cache.match(request);
    if (e) return e;
  }
  try {
    const e = await fetch(
      request,
      refresh ? { cache: "no-cache" } : cacheName === "studpulse-pdfjs-6.5.438-2" ? { cache: "reload" } : {},
    );
    if (e.ok && !e.redirected && !/\b(?:private|no-store)\b/i.test(e.headers.get("Cache-Control") || "")) {
      await cache.put(request, e.clone()).catch(() => {});
    }
    return e;
  } catch {
    return (await cache.match(request)) || Response.error();
  }
}
async function navigate(request, isDraw) {
  const offline = () => caches.match(isDraw ? drawShell : "/offline-shell.html", { cacheName: shellCache });
  if (isDraw && false === self.navigator.onLine) {
    const s = await offline();
    if (s) return s;
  }
  const controller = new AbortController(),
    timeout = setTimeout(() => controller.abort(), isDraw ? 4e3 : 4500);
  try {
    const e = await fetch(request, { signal: controller.signal });
    if (!isDraw && e.headers.get("X-StudPulse-Shell") === "1") return e;
    return ([502, 503, 504].includes(e.status) && (await offline())) || e;
  } catch {
    return (await offline()) || Response.error();
  } finally {
    clearTimeout(timeout);
  }
}
self.addEventListener("message", (event) => {
  if ("warm-draw" !== event.data || !event.source?.url) return;
  const source = new URL(event.source.url);
  source.origin === self.location.origin &&
    "/notes" === source.pathname &&
    event.waitUntil(
      caches
        .open(shellCache)
        .then(warmDraw)
        .catch(() => {}),
    );
});
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const previousDraw = await caches.match(drawShell),
        cache = await caches.open(shellCache);
      await installResources(cache, shellAssets);
      previousDraw && (await warmDraw(cache));
    })(),
  ),
);
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) =>
              key.startsWith("studpulse-shell-")
                ? key !== shellCache
                : (key.startsWith("studpulse-pdfjs-") || key.startsWith("studpulse-maplibre-")) &&
                  ![...optionalLibraries.values()].includes(key),
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const { request } = event,
    { origin, pathname, search } = new URL(request.url);
  if (origin !== self.location.origin || "GET" !== request.method || /^\/(api|auth|health)\//.test(pathname))
    return;
  for (const [e, t] of optionalLibraries)
    if (pathname.startsWith(e)) return event.respondWith(cachedAsset(request, t));
  const path = pathname + search;
  if (
    pathname.startsWith("/assets/draw/vendor/") ||
    "/runtime-config.js" === pathname ||
    (pathname.startsWith("/assets/") && corePaths.has(path)) ||
    (["script", "style"].includes(request.destination) &&
      /^\/assets\/(?:js\/[\w-]+\.js|css\/[\w-]+\.css)$/.test(pathname) && /^\?v=\d+$/.test(search))
  )
    event.respondWith(cachedAsset(request, shellCache));
  else if ("navigate" === request.mode) {
    const t = "/notes" === pathname;
    t &&
      false !== self.navigator.onLine &&
      event.waitUntil(
        caches
          .open(shellCache)
          .then(warmDraw)
          .catch(() => {}),
      );
    event.respondWith(navigate(request, t));
  } else
    path === icon192
      ? event.respondWith(cachedAsset(request, shellCache, true))
      : corePaths.has(path) &&
        event.respondWith(caches.match(request, { cacheName: shellCache }).then((s) => s || fetch(request)));
});
self.addEventListener("push", (event) => {
  let notice;
  try {
    notice = event.data?.json();
  } catch {}
  // Обновление бейджа и показ одного события выполняются последовательно,
  // даже если два push-сообщения поступили в один момент.
  deliveryQueue = deliveryQueue.catch(() => {}).then(() => showNotice(notice || {}));
  event.waitUntil(deliveryQueue);
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const fallback =
    data.type === "mpei_mail" || data.mail ? "/notifications?type=mpei_mail" : "/notifications";
  const destination = new URL(data.url || fallback, self.location.origin);
  const url =
    destination.origin === self.location.origin ? destination.href : self.location.origin + fallback;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const client = windows.find((item) => item.url.startsWith(self.location.origin + "/"));
      if (!client) return self.clients.openWindow(url);
      await client.navigate(url);
      return client.focus();
    })(),
  );
});
self.addEventListener("sync", (event) => {
  "draw-sync" === event.tag &&
    event.waitUntil(
      self.clients
        .matchAll({ type: "window" })
        .then((windows) =>
          windows
            .filter((client) => "/notes" === new URL(client.url).pathname)
            .forEach((client) => client.postMessage({ type: "draw-sync" })),
        ),
    );
});
let deliveryQueue = Promise.resolve();
async function showNotice(notice) {
  const id = /^[0-9a-f-]{36}$/i.test(notice.id || "") ? notice.id : "";
  const type = notice.type || "";
  const tag = id ? "studpulse-" + id : "studpulse-update";
  const now = Date.now();
  // Сохраняем только ID и время показа. Квитанции переживают перезапуск SW.
  const key = "/.studpulse/push-receipts";
  let cache;
  let receipts = [];
  if (id) {
    try {
      cache = await caches.open("studpulse-push");
      const response = await cache.match(key);
      if (response) receipts = (await response.json()).filter((row) => row.at > now - 2 * 86400000);
      if (receipts.some((row) => row.id === id)) return;
    } catch {}
  }
  await self.registration.showNotification(notice.title || "StudPulse", {
    body: notice.body || "Новое уведомление",
    tag,
    renotify: false,
    icon: icon192,
    data: { id, type, url: notice.url },
  });
  if (id && cache) {
    receipts.push({ id, at: now });
    await cache.put(key, new Response(JSON.stringify(receipts.slice(-512)))).catch(() => {});
  }
  if (Number.isSafeInteger(notice.mailCount) && notice.mailCount >= 0) {
    await self.navigator?.setAppBadge?.(notice.mailCount)?.catch(() => {});
  }
  if (id) {
    for (const client of await self.clients.matchAll({ type: "window" })) {
      if (client.visibilityState === "visible") {
        client.postMessage({ type: type === "mpei_mail" ? "mpei-mail-update" : "notice-delivered", id });
      }
    }
  }
}
