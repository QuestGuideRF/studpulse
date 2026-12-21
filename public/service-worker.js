const drawShell = "/assets/draw/shell.html",
  drawCore = [
    drawShell,
    "/assets/js/api.js?v=130",
    "/assets/js/upload-parts.js?v=11",
    "/runtime-config.js",
    "/assets/js/pdf-engine.js?v=5",
    ...[
      "js/core/binary.js?v=6",
      "css/app.css?v=128",
      "vendor/js-sha256-0.11.1/sha256.min.js",
      "js/main.js?v=151",
      "js/core/model.js?v=121",
      "js/engine/geometry.js?v=123",
      "js/engine/render.js?v=125",
      "js/engine/surface.js?v=131",
      "js/engine/pages.js?v=131",
      "js/engine/handwriting.js?v=118",
      "js/engine/writing.js?v=140",
      "js/ui/handwriting.js?v=134",
      "js/export/files.js?v=141",
      "js/export/zip.js?v=121",
      "js/export/raster-pdf.js?v=119",
      "js/storage/db.js?v=134",
      "js/storage/ink.js?v=119",
      "js/sync/drive.js?v=147",
      "js/sync/merge.js?v=135",
      "js/sync/server.js?v=143",
      "js/sync/uploads.js?v=23",
      "js/sync/jobs.js?v=121",
      "js/ui/dom.js?v=118",
      "js/ui/editor.js?v=145",
      "js/ui/fields.js?v=118",
      "js/ui/library.js?v=140",
      "js/ui/sync-indicator.js?v=127",
      "js/ui/objects.js?v=141",
      "js/workers/archive-worker.js?v=141",
      "fonts/caveat-cyrillic.woff2?v=2",
      "fonts/caveat-latin.woff2?v=2",
      "fonts/manrope-cyrillic-400.woff2?v=2",
      "fonts/manrope-cyrillic-700.woff2?v=2",
      "fonts/manrope-latin-400.woff2?v=2",
      "fonts/manrope-latin-700.woff2?v=2",
      "fonts/marck-cyrillic.woff2?v=2",
      "fonts/marck-latin.woff2?v=2",
    ].map((s) => "/assets/draw/" + s),
  ],
  optionalLibraries = new Map([
    ["/assets/vendor/pdfjs-6.5.438/", "studpulse-pdfjs-6.5.438-2"],
    ["/assets/vendor/maplibre-6.18.0/", "studpulse-maplibre-6.18.0"],
  ]),
  shellCache = "studpulse-shell-v129-2",
  icon192 = "/icons/icon-192.png",
  shellAssets = [
    "/offline-shell.html",
    "/assets/js/offline-shell.js?v=125",
    "/assets/css/app.css?v=127",
    "/assets/css/study.css?v=144",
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
async function installResources(s, e) {
  const t = [];
  await Promise.all(
    e.map(async (e) => {
      const a = e.startsWith("/assets/") && /[?]v=\d+$/.test(e) ? await caches.match(e) : null;
      a?.ok && "opaque" !== a.type ? await s.put(e, a) : t.push(new Request(e, { cache: "reload" }));
    })
  );
  t.length && (await s.addAll(t));
}
let warmingDraw;
function warmDraw(s) {
  return (warmingDraw ??= (async () => {
    (await s.match(drawReady)) ||
      (await installResources(s, drawCore), await s.put(drawReady, new Response("ready")));
  })().catch((s) => {
    warmingDraw = null;
    throw s;
  }));
}
async function cachedAsset(s, cacheName, t = false) {
  const a = await caches.open(cacheName);
  if (!t) {
    const e = await a.match(s);
    if (e) return e;
  }
  try {
    const e = await fetch(
      s,
      t ? { cache: "no-cache" } : cacheName === "studpulse-pdfjs-6.5.438-2" ? { cache: "reload" } : {}
    );
    e.ok && (await a.put(s, e.clone()).catch(() => {}));
    return e;
  } catch {
    return (await a.match(s)) || Response.error();
  }
}
async function navigate(s, t) {
  const a = () => caches.match(t ? drawShell : "/offline-shell.html", { cacheName: shellCache });
  if (t && false === self.navigator.onLine) {
    const s = await a();
    if (s) return s;
  }
  const i = new AbortController(),
    n = setTimeout(() => i.abort(), t ? 4e3 : 4500);
  try {
    const e = await fetch(s, { signal: i.signal });
    return ([502, 503, 504].includes(e.status) && (await a())) || e;
  } catch {
    return (await a()) || Response.error();
  } finally {
    clearTimeout(n);
  }
}
self.addEventListener("message", (s) => {
  if ("warm-draw" !== s.data || !s.source?.url) return;
  const t = new URL(s.source.url);
  t.origin === self.location.origin &&
    "/notes" === t.pathname &&
    s.waitUntil(
      caches
        .open(shellCache)
        .then(warmDraw)
        .catch(() => {})
    );
}),
  self.addEventListener("install", (t) =>
    t.waitUntil(
      (async () => {
        const t = await caches.match(drawShell),
          a = await caches.open(shellCache);
        await installResources(a, shellAssets);
        t && (await warmDraw(a));
      })()
    )
  ),
  self.addEventListener("activate", (s) => {
    s.waitUntil(
      caches
        .keys()
        .then((s) =>
          Promise.all(
            s
              .filter((s) =>
                s.startsWith("studpulse-shell-")
                  ? s !== shellCache
                  : (s.startsWith("studpulse-pdfjs-") || s.startsWith("studpulse-maplibre-")) &&
                    ![...optionalLibraries.values()].includes(s)
              )
              .map((s) => caches.delete(s))
          )
        )
        .then(() => self.clients.claim())
    );
  }),
  self.addEventListener("fetch", (s) => {
    const { request: a } = s,
      { origin: i, pathname: n, search: r } = new URL(a.url);
    if (i !== self.location.origin || "GET" !== a.method || /^\/(api|auth|health)\//.test(n)) return;
    for (const [e, t] of optionalLibraries) if (n.startsWith(e)) return s.respondWith(cachedAsset(a, t));
    const o = n + r;
    if (
      n.startsWith("/assets/draw/vendor/") ||
      "/runtime-config.js" === n ||
      (n.startsWith("/assets/draw/") && corePaths.has(o))
    )
      s.respondWith(cachedAsset(a, shellCache));
    else if ("navigate" === a.mode) {
      const t = "/notes" === n;
      t &&
        false !== self.navigator.onLine &&
        s.waitUntil(
          caches
            .open(shellCache)
            .then(warmDraw)
            .catch(() => {})
        );
      s.respondWith(navigate(a, t));
    } else
      o === icon192
        ? s.respondWith(cachedAsset(a, shellCache, true))
        : corePaths.has(o) &&
          s.respondWith(caches.match(a, { cacheName: shellCache }).then((s) => s || fetch(a)));
  }),
  self.addEventListener("push", (s) => {
    let e;
    try {
      e = s.data?.json();
    } catch {}
    const a = "string" == typeof e?.type ? e.type : "",
      i =
        "string" == typeof e?.title && e.title
          ? e.title
          : {
              mpei_mail: "Почта МЭИ",
              bars_grade: "Новая оценка",
              bars_absence: "Новый пропуск",
              push_test: "Проверка уведомлений",
            }[a] || "StudPulse",
      n =
        "string" == typeof e?.body && e.body
          ? e.body
          : {
              mpei_mail: "Новое письмо",
              bars_grade: "Обновлены оценки в БАРС",
              bars_absence: "Обновились данные о пропусках",
              push_test: "Сообщу о новых оценках и пропусках",
            }[a] || "Новое уведомление",
      r = "string" == typeof e?.id && /^[0-9a-f-]{36}$/i.test(e.id) ? e.id : "",
      o = r ? "studpulse-" + r : a ? "studpulse-" + a : "studpulse-update",
      c =
        "mpei_mail" === a && r
          ? self.clients
              .matchAll({ type: "window" })
              .then((s) => {
                for (const e of s)
                  "visible" === e.visibilityState && e.postMessage({ type: "mpei-mail-update", id: r });
              })
              .catch(() => {})
          : void 0;
    s.waitUntil(
      Promise.all([
        c,
        self.registration.showNotification(i, {
          body: n,
          tag: o,
          icon: icon192,
          data: { type: a, id: r, section: e?.section, target: e?.target },
        }),
        Number.isSafeInteger(e?.mailCount) && e.mailCount >= 0
          ? self.navigator?.setAppBadge?.(e.mailCount)?.catch(() => {})
          : void 0,
      ])
    );
  }),
  self.addEventListener("notificationclick", (s) => {
    s.notification.close();
    const { type: e, mail: t, section: a, target: i } = s.notification.data || {},
      n =
        t || "mpei_mail" === e || "studpulse-mail" === s.notification.tag
          ? "/notifications?type=mpei_mail"
          : ["bars_grade", "bars_grade_change", "bars_retake"].includes(e)
            ? "/grades"
            : "bars_absence" === e
              ? "/attendance"
              : "control_reminder" === e
                ? /^\d{4}-\d{2}-\d{2}$/.test(i || "")
                  ? "/schedule?date=" + i
                  : "/schedule"
                : "schedule_change" === e
                  ? "/schedule"
                  : "market" === e
                    ? "marketReports" === a
                      ? "/market/admin?tab=reports"
                      : "marketAdmin" === a
                        ? "/market/admin?tab=orders"
                        : "marketSettings" === a
                          ? "/market?view=settings"
                          : /^[a-f0-9-]{36}$/i.test(i || "")
                            ? "/market?" +
                              ("marketOrder" === a ? "order" : "marketChat" === a ? "chat" : "listing") +
                              "=" +
                              i
                            : "/market"
                    : "material" === e
                      ? /^[a-f0-9-]{36}$/i.test(i || "")
                        ? "/materials/" + i
                        : "/library"
                      : ["homework", "example", "homework_example", "reminder", "deadline"].includes(e) &&
                          /^[a-f0-9-]{36}$/i.test(i || "")
                        ? "/homework/" + i
                        : "announcement" === e
                          ? "/notifications?type=announcement"
                          : "journal" === e
                            ? "/headman?view=past"
                            : String(e).startsWith("bars_") &&
                                [
                                  "thanks",
                                  "orders",
                                  "events",
                                  "rating-discipline",
                                  "attestations",
                                  "scholarships",
                                  "profile",
                                ].includes(a)
                              ? "/bars?section=" + encodeURIComponent(a)
                              : "/notifications",
      r = new URL(n, self.location.origin).href;
    s.waitUntil(
      (async () => {
        const s = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find((s) =>
          s.url.startsWith(self.location.origin + "/")
        );
        return s ? (await s.navigate(r), s.focus()) : self.clients.openWindow(r);
      })()
    );
  }),
  self.addEventListener("sync", (s) => {
    "draw-sync" === s.tag &&
      s.waitUntil(
        self.clients
          .matchAll({ type: "window" })
          .then((s) =>
            s
              .filter((s) => "/notes" === new URL(s.url).pathname)
              .forEach((s) => s.postMessage({ type: "draw-sync" }))
          )
      );
  });
