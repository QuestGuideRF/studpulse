const drawShell = "/assets/draw/shell.html";
const drawCore = [
    drawShell, "/assets/js/api.js?v=123", "/assets/js/upload-parts.js?v=3", "/runtime-config.js", "/assets/js/pdf-engine.js?v=4",
    ...[
        "js/core/binary.js?v=4", "css/app.css?v=125", "vendor/js-sha256-0.11.1/sha256.min.js",
        "js/main.js?v=140", "js/core/model.js?v=120", "js/engine/geometry.js?v=120",
        "js/engine/render.js?v=122", "js/engine/surface.js?v=124", "js/engine/pages.js?v=127",
        "js/engine/handwriting.js?v=117", "js/engine/writing.js?v=132", "js/ui/handwriting.js?v=130",
        "js/export/files.js?v=133", "js/export/zip.js?v=119", "js/export/raster-pdf.js?v=118",
        "js/storage/db.js?v=130", "js/storage/ink.js?v=117", "js/sync/drive.js?v=139",
        "js/sync/merge.js?v=127", "js/sync/server.js?v=135", "js/sync/uploads.js?v=15",
        "js/sync/jobs.js?v=120", "js/ui/dom.js?v=117", "js/ui/editor.js?v=134",
        "js/ui/fields.js?v=117", "js/ui/library.js?v=132", "js/ui/sync-indicator.js?v=126",
        "js/ui/objects.js?v=133", "js/workers/archive-worker.js?v=133", "fonts/caveat-cyrillic.woff2",
        "fonts/caveat-latin.woff2", "fonts/manrope-cyrillic-400.woff2", "fonts/manrope-cyrillic-700.woff2",
        "fonts/manrope-latin-400.woff2", "fonts/manrope-latin-700.woff2", "fonts/marck-cyrillic.woff2",
        "fonts/marck-latin.woff2"
    ].map(path => "/assets/draw/" + path)
];
const optionalLibraries=new Map([["/assets/vendor/pdfjs-6.5.438/","studpulse-pdfjs-6.5.438"],["/assets/vendor/maplibre-6.18.0/","studpulse-maplibre-6.18.0"]]),e="studpulse-shell-v122.1",t="/icons/icon-192.png",s=["/offline-shell.html","/assets/js/offline-shell.js?v=119","/assets/css/app.css?v=124","/assets/css/study.css?v=136","/assets/js/ui.js?v=113","/assets/js/schedule-tools.js?v=115","/assets/js/icons.js?v=114","/assets/js/time.js?v=110","/assets/js/lesson-colors.js?v=110","/assets/js/offline.js?v=119","/assets/js/mail-drafts-local.js?v=113","/manifest.webmanifest","/icons/apple-touch-icon.png","/icons/icon-512.png","/icons/icon.svg?v=2",t],corePaths=new Set([...s,...drawCore]),drawReady=drawShell+"?offline-ready";let warmingDraw;function warmDraw(n){return warmingDraw??=(async()=>{await n.match(drawReady)||(await n.addAll(drawCore.map(a=>new Request(a,{cache:"reload"}))),await n.put(drawReady,new Response("ready")))})().catch(a=>{throw warmingDraw=null,a})}self.addEventListener("message",n=>{if(n.data!=="warm-draw"||!n.source?.url)return;const a=new URL(n.source.url);a.origin===self.location.origin&&a.pathname==="/notes"&&n.waitUntil(caches.open(e).then(warmDraw).catch(()=>{}))}),self.addEventListener("install",n=>n.waitUntil((async()=>{const a=await caches.match(drawShell),i=await caches.open(e);await i.addAll(s.map(r=>new Request(r,{cache:"reload"}))),a&&await warmDraw(i)})())),self.addEventListener("activate",n=>{n.waitUntil(caches.keys().then(a=>Promise.all(a.filter(i=>i.startsWith("studpulse-shell-")?i!==e:(i.startsWith("studpulse-pdfjs-")||i.startsWith("studpulse-maplibre-"))&&![...optionalLibraries.values()].includes(i)).map(i=>caches.delete(i)))).then(()=>self.clients.claim()))});
async function cachedAsset(request, name, refresh = false) {
    const cache = await caches.open(name);
    if (!refresh) {
        const hit = await cache.match(request);
        if (hit) return hit;
    }
    try {
        const response = await fetch(request, refresh ? {cache:"no-cache"} : {});
        if (response.ok) await cache.put(request, response.clone()).catch(() => {});
        return response;
    } catch {
        return await cache.match(request) || Response.error();
    }
}

async function navigate(request, draw) {
    const fallback = () => caches.match(draw ? drawShell : "/offline-shell.html", {cacheName:e});
    if (draw && self.navigator.onLine === false) {
        const shell = await fallback();
        if (shell) return shell;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), draw ? 4000 : 4500);
    try {
        const response = await fetch(request, {signal:controller.signal});
        if ([502,503,504].includes(response.status)) return await fallback() || response;
        return response;
    } catch {
        return await fallback() || Response.error();
    } finally {
        clearTimeout(timer);
    }
}

self.addEventListener("fetch", event => {
    const {request} = event;
    const {origin, pathname, search} = new URL(request.url);
    if (origin !== self.location.origin || request.method !== "GET" || /^\/(api|auth|health)\//.test(pathname)) return;

    for (const [prefix, name] of optionalLibraries) {
        if (pathname.startsWith(prefix)) return event.respondWith(cachedAsset(request, name));
    }
    const key = pathname + search;
    if (pathname.startsWith("/assets/draw/vendor/") || pathname === "/runtime-config.js"
        || pathname.startsWith("/assets/draw/") && corePaths.has(key)) {
        event.respondWith(cachedAsset(request, e));
    } else if (request.mode === "navigate") {
        const draw = pathname === "/notes";
        if (draw && self.navigator.onLine !== false) event.waitUntil(caches.open(e).then(warmDraw).catch(() => {}));
        event.respondWith(navigate(request, draw));
    } else if (key === t) {
        event.respondWith(cachedAsset(request, e, true));
    } else if (corePaths.has(key)) {
        event.respondWith(caches.match(request, {cacheName:e}).then(hit => hit || fetch(request)));
    }
});
self.addEventListener("push",n=>{let a;try{a=n.data?.json()}catch{}const i=typeof a?.type=="string"?a.type:"",r=typeof a?.title=="string"&&a.title?a.title:{mpei_mail:"Почта МЭИ",bars_grade:"Новая оценка",bars_absence:"Новый пропуск",push_test:"Проверка уведомлений"}[i]||"StudPulse",o=typeof a?.body=="string"&&a.body?a.body:{mpei_mail:"Новое письмо",bars_grade:"Обновлены оценки в БАРС",bars_absence:"Обновились данные о пропусках",push_test:"Сообщу о новых оценках и пропусках"}[i]||"Новое уведомление",c=typeof a?.id=="string"&&/^[0-9a-f-]{36}$/i.test(a.id)?a.id:"",d=c?"studpulse-"+c:i?"studpulse-"+i:"studpulse-update",l=i==="mpei_mail"&&c?self.clients.matchAll({type:"window"}).then(h=>{for(const w of h)w.visibilityState==="visible"&&w.postMessage({type:"mpei-mail-update",id:c})}).catch(()=>{}):void 0;n.waitUntil(Promise.all([l,self.registration.showNotification(r,{body:o,tag:d,icon:t,data:{type:i,id:c,section:a?.section,target:a?.target}}),Number.isSafeInteger(a?.mailCount)&&a.mailCount>=0?self.navigator?.setAppBadge?.(a.mailCount)?.catch(()=>{}):void 0]))}),self.addEventListener("notificationclick",n=>{n.notification.close();const{type:a,mail:i,section:r,target:o}=n.notification.data||{},c=i||a==="mpei_mail"||n.notification.tag==="studpulse-mail"?"/notifications?type=mpei_mail":["bars_grade","bars_grade_change","bars_retake"].includes(a)?"/grades":a==="bars_absence"?"/attendance":a==="control_reminder"?/^\d{4}-\d{2}-\d{2}$/.test(o||"")?"/schedule?date="+o:"/schedule":a==="schedule_change"?"/schedule":a==="market"?r==="marketReports"?"/market/admin?tab=reports":r==="marketAdmin"?"/market/admin?tab=orders":r==="marketSettings"?"/market?view=settings":/^[a-f0-9-]{36}$/i.test(o||"")?"/market?"+(r==="marketOrder"?"order":r==="marketChat"?"chat":"listing")+"="+o:"/market":a==="material"?/^[a-f0-9-]{36}$/i.test(o||"")?"/materials/"+o:"/library":["homework","example","homework_example","reminder","deadline"].includes(a)&&/^[a-f0-9-]{36}$/i.test(o||"")?"/homework/"+o:a==="announcement"?"/notifications?type=announcement":a==="journal"?"/headman?view=past":String(a).startsWith("bars_")&&["thanks","orders","events","rating-discipline","attestations","scholarships","profile"].includes(r)?"/bars?section="+encodeURIComponent(r):"/notifications",d=new URL(c,self.location.origin).href;n.waitUntil((async()=>{const l=(await self.clients.matchAll({type:"window",includeUncontrolled:!0})).find(h=>h.url.startsWith(self.location.origin+"/"));return l?(await l.navigate(d),l.focus()):self.clients.openWindow(d)})())}),self.addEventListener("sync",n=>{n.tag==="draw-sync"&&n.waitUntil(self.clients.matchAll({type:"window"}).then(a=>a.filter(i=>new URL(i.url).pathname==="/notes").forEach(i=>i.postMessage({type:"draw-sync"}))))});
