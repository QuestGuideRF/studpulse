import { invalidateCachedData, cacheVersion, readPlanCache, saveSchedule } from "./offline.js?v=124";
import T from "/runtime-config.js";
const pendingGets = new Map(),
  pendingReads = new Map(),
  fallbackStatuses = new Set([0, 429, 500, 502, 503, 504]);
let drawOwner,
  csrfToken = null,
  sessionVersion = 0,
  cacheEpoch = 0;
export function bindDrawRequests(e) {
  if (drawOwner && e && e !== drawOwner) throw new Error("Аккаунт Draw изменился.");
  drawOwner = e;
}
class ApiError extends Error {
  constructor(e, t, a, s, r = {}) {
    super(e);
    Object.assign(this, { code: t, status: a, correlationId: s, details: r });
  }
}
function cancelledRequest() {
  return new ApiError("Запрос отменён.", "NETWORK_ERROR", 0);
}
export function setCsrf(e) {
  if (csrfToken !== e) {
    csrfToken = e;
    sessionVersion++;
    cacheEpoch++;
    for (const e of [pendingGets, pendingReads]) {
      for (const t of e.values()) t.controller.abort();
      e.clear();
    }
  }
}
export function endpoint(e) {
  return (T.apiBase || "") + "/api/v1" + e;
}
function shareRequest(pool, key, start, signal) {
  if (signal?.aborted) return Promise.reject(cancelledRequest());
  let entry = pool.get(key);
  if (!entry || entry.controller.signal.aborted) {
    const controller = new AbortController();
    entry = { controller, subscribers: 0, finished: false };
    entry.promise = Promise.resolve()
      .then(() => start(controller.signal))
      .finally(() => {
        entry.finished = true;
        if (pool.get(key) === entry) pool.delete(key);
      });
    pool.set(key, entry);
  }

  entry.subscribers++;
  return new Promise((resolve, reject) => {
    let subscribed = true;
    function release() {
      if (!subscribed) return false;
      subscribed = false;
      signal?.removeEventListener("abort", abort);
      if (--entry.subscribers === 0 && !entry.finished) entry.controller.abort();
      return true;
    }
    function abort() {
      if (release()) reject(cancelledRequest());
    }
    signal?.addEventListener("abort", abort, { once: true });
    entry.promise.then(
      (response) => {
        if (!release()) return;
        // Только свежий ответ fetch принадлежит этой группе запросов.
        // Последний подписчик забирает оригинал. Кеш имеет отдельную копию.
        if (pool === pendingGets && entry.subscribers) {
          try {
            resolve(structuredClone(response));
          } catch (error) {
            reject(error);
          }
        } else resolve(response);
      },
      (error) => {
        if (release()) reject(error);
      }
    );
  });
}

function requestTimeout(e, t, a) {
  return null != t.timeout
    ? t.timeout
    : e.startsWith("/auth/bars/")
      ? 11e4
      : "POST" !== a ||
          ("/mail/send" !== e &&
            !/^\/(?:mail\/drafts\/[a-f0-9-]{36}|materials\/[a-f0-9-]{36}\/files|widgets\/[a-f0-9-]{36}\/background)$/i.test(
              e
            ))
        ? /^\/(?:grades|bars|attendance|rating|schedule|homework|library|headman|sync\/refresh)(?:[/?]|$)/.test(
            e
          ) ||
          ("GET" !== a &&
            /^\/(?:integrations\/google|materials|files|notifications\/refresh)(?:[/?]|$)/.test(e))
          ? 7e4
          : e.startsWith("/mail/")
            ? 55e3
            : 2e4
        : 18e4;
}
function requestHeaders(e) {
  const t = new Headers(e.headers);
  t.has("Accept") || t.set("Accept", "application/json");
  return t;
}
function fetchGet(e, t) {
  const a = requestHeaders(t),
    s = requestTimeout(e, t, "GET"),
    r = JSON.stringify([cacheEpoch, endpoint(e), [...a], s, true === t.keepalive, !!t.revalidate]);
  return shareRequest(
    pendingGets,
    r,
    (r) => sendRequest(e, { ...t, headers: a, timeout: s, signal: r }, "GET"),
    t.signal
  );
}
export async function api(e, t = {}) {
  const a = (t.method || "GET").toUpperCase(),
    s = sessionVersion,
    r = "GET" === a && void 0 === t.body && !t.onResponse && !t.download;
  if ("GET" === a && t.signal?.aborted) throw cancelledRequest();
  const n = await (r ? fetchGet(e, t) : sendRequest(e, t, a));
  if ("GET" === a && s !== sessionVersion) throw cancelledRequest();
  return n.data;
}
function cacheScope(e) {
  return /^\/(?:schedule|subjects)(?:[/?]|$)/.test(e)
    ? "schedule"
    : /^\/(?:grades|attendance|rating|bars\/(?:section|sections))(?:[/?]|$)/.test(e)
      ? "bars"
      : /^\/(?:library|materials)(?:[/?]|$)/.test(e)
        ? "library"
        : /^\/(?:homework|notifications)(?:[/?]|$)/.test(e)
          ? e.startsWith("/notifications")
            ? "notices"
            : "session"
          : null;
}
const requestPath = (e) => (["/grades", "/rating", "/attendance"].includes(e) ? e + "?view=cards" : e),
  cacheLifetime = { bars: 6e4, schedule: 3e4, library: 15e3, session: 0, notices: 0 };
export async function networkFirst(
  e,
  t = {},
  { owner: a, load: s, save: r, onFallback: n, refreshHomework: o }
) {
  if ("GET" !== (t.method ?? "GET").toUpperCase()) {
    const s = sessionVersion,
      n = await api(e, t),
      i =
        "/settings" === e && Array.isArray(n?.invalidate)
          ? n.invalidate
          : "/sync/refresh" === e
            ? "connected" === n?.status
              ? ["bars", "schedule"]
              : []
            : /^\/(?:materials|files|library|integrations\/google)(?:[/?]|$)/.test(e)
              ? ["library", "schedule"]
              : /^\/(?:settings|profile|sync)(?:[/?]|$)/.test(e)
                ? ["schedule", "library", "bars", "session", "notices"]
                : /^\/(?:rating|attendance|bars)(?:[/?]|$)/.test(e)
                  ? ["bars"]
                  : /^\/(?:homework|notifications)(?:[/?]|$)/.test(e)
                    ? e.startsWith("/notifications")
                      ? ["notices"]
                      : ["session"]
                    : [];
    if (a && i.length && s === sessionVersion)
      if (
        (++cacheEpoch,
        "/sync/refresh" === e && "connected" === n?.status && n.grades && !n.grades.details?.stale)
      ) {
        const e = await r(a, "/grades", n.grades, {
          scope: "bars",
          isCurrent: () => s === sessionVersion,
          invalidate: i,
        });
        e?.data && (n.grades = e.data);
      } else {
        const t = /^\/homework(?:\/[^/?]+(?:\/complete)?)?$/.test(e);
        await invalidateCachedData(a, i, t, "/settings" === e && i.includes("schedule"));
        t && o?.(a);
      }
    return n;
  }
  const i = cacheScope(e);
  if (!a || !i || t.headers || t.onResponse || void 0 !== t.body) return api(requestPath(e), t);
  const c = new URL(e, location.origin);
  if (/^\/(rating|attendance)\?fresh=1$/.test(e)) {
    const s = sessionVersion,
      n = await api(e + "&view=cards", t);
    if (s !== sessionVersion) throw cancelledRequest();
    if (!n.details?.stale) {
      ++cacheEpoch;
      const e = await r(a, c.pathname, n, { scope: i, isCurrent: () => s === sessionVersion, invalidate: [i] });
      return e?.data ?? n;
    }
    return n;
  }
  if (
    ["fresh", "force", "journal"].some((e) => c.searchParams.has(e)) ||
    [...c.searchParams.keys()].some((e) => !/^[a-zA-Z0-9_-]+$/.test(e))
  )
    return api(e, t);
  c.searchParams.sort();
  if (
    c.pathname === "/schedule" &&
    c.searchParams.has("from") &&
    [...c.searchParams.keys()].every((key) => ["from", "to"].includes(key))
  ) {
    return requestSchedule(a, c, t, n);
  }
  const d = c.pathname + c.search,
    l = cacheEpoch,
    u = sessionVersion,
    f = JSON.stringify([a, l, d, !!t.revalidate, t.timeout ?? null, true === t.keepalive]),
    h = await shareRequest(
      pendingReads,
      f,
      async (n) => {
        const h = async () => (await s(a, d)) ?? (e !== d ? await s(a, e) : null),
          w = cacheLifetime[i] ? await h() : null,
          g = Date.now() - Date.parse(w?.savedAt);
        if (!t.revalidate && navigator.onLine && w?.scope === i && g < cacheLifetime[i] && l === cacheEpoch)
          return { data: w.data };
        try {
          if (n.aborted) throw cancelledRequest();
          if (!navigator.onLine) throw new ApiError("Нет соединения с сервером.", "NETWORK_ERROR", 0);
          const e = await cacheVersion(a, i);
          if (n.aborted) throw cancelledRequest();
          const s = await fetchGet(requestPath(d), {
              timeout: w ? 6500 : "bars" === i ? 7e4 : 2e4,
              ...t,
              headers: w?.etag ? { "If-None-Match": w.etag } : void 0,
              signal: n,
            }),
            c = s.data?.notModified && w,
            l = c ? w.data : s.data,
            h = () => u === sessionVersion && !n.aborted;
          if (!h()) throw cancelledRequest();
          if (e && !l?.details?.stale) {
            const o = await r(a, d, l, {
              etag: c ? w.etag : s.etag,
              scope: i,
              unchanged: !!c,
              isCurrent: h,
              version: e,
            });
            if (o?.data) return { data: o.data };
            if (false === o && !n.aborted)
              return { data: (await fetchGet(requestPath(d), { ...t, signal: n })).data };
          }
          return { data: l };
        } catch (e) {
          if (n.aborted || !fallbackStatuses.has(e.status) || l !== cacheEpoch) throw e;
          const t = await h();
          if (!t || n.aborted || l !== cacheEpoch) throw e;
          return { data: t.data, fallback: true };
        }
      },
      t.signal
    );
  if (u !== sessionVersion) throw cancelledRequest();
  h.fallback && (t.onCachedFallback ?? n)?.();
  return structuredClone(h.data);
}

async function requestSchedule(owner, url, options, onFallback) {
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to") ?? from;
  const range = from + ":" + to;
  const path = url.pathname + url.search;
  const session = sessionVersion;
  const epoch = cacheEpoch;
  const key = JSON.stringify([owner, epoch, path, !!options.revalidate, options.timeout]);
  const result = await shareRequest(
    pendingReads,
    key,
    async (signal) => {
      const current = () => session === sessionVersion && !signal.aborted;
      const [version, cached] = await Promise.all([
        cacheVersion(owner, "schedule"),
        readPlanCache(owner, range),
      ]);
      if (!current()) throw cancelledRequest();
      if (
        !options.revalidate &&
        navigator.onLine &&
        cached &&
        epoch === cacheEpoch &&
        Date.now() - Date.parse(cached.savedAt) < cacheLifetime.schedule &&
        Date.now() - Date.parse(cached.data.observedAt) < 300000
      )
        return cached;
      try {
        if (!navigator.onLine) throw cancelledRequest();
        const started = performance.timeOrigin + performance.now();
        const response = await fetchGet(path, {
          timeout: cached ? 6500 : 20000,
          ...options,
          signal,
          revalidate: false,
          headers: cached?.etag ? { "If-None-Match": cached.etag } : undefined,
        });
        if (!current()) throw cancelledRequest();
        const plan = response.data?.notModified ? cached.data : response.data;
        const data = await saveSchedule(owner, range, plan, {
          version,
          started,
          current,
          etag: response.data?.notModified ? cached.etag : response.etag,
        });
        if (!current()) throw cancelledRequest();
        if (data) return { data };
        if (data === false) return { offlineOnly: true };
        // Пока шёл запрос, изменились права, группа или выбор подгруппы.
        // Повторно читаем с новой версией кеша, старый ответ не показываем.
        return { retry: true };
      } catch (error) {
        if (!current() || !fallbackStatuses.has(error.status) || epoch !== cacheEpoch) throw error;
        const latest = await readPlanCache(owner, range);
        if (!latest || !current() || epoch !== cacheEpoch) throw error;
        return { data: latest.data, fallback: true };
      }
    },
    options.signal
  );
  if (session !== sessionVersion) throw cancelledRequest();
  if (result.offlineOnly) throw cancelledRequest();
  if (result.retry) {
    if (options.scheduleRetried) throw cancelledRequest();
    return requestSchedule(owner, url, { ...options, revalidate: true, scheduleRetried: true }, onFallback);
  }
  if (result.fallback) (options.onCachedFallback ?? onFallback)?.();
  return structuredClone(result.data);
}
async function sendRequest(e, t, a) {
  if (T.staticOnly && !T.apiBase)
    throw new ApiError("Для аккаунтов и данных нужен работающий PHP API.", "BACKEND_NOT_CONFIGURED", 503);
  const s = requestHeaders(t);
  if (null === drawOwner) throw cancelledRequest();
  drawOwner && "/session" !== e && s.set("X-Draw-Owner", drawOwner);
  "GET" !== a &&
    (s.set("X-CSRF-Token", csrfToken || ""), s.set("Idempotency-Key", t.idempotencyKey || crypto.randomUUID()));
  const r = t.body;
  let n;
  r instanceof FormData || r instanceof Blob || r instanceof ArrayBuffer || ArrayBuffer.isView(r)
    ? (n = r)
    : void 0 !== r && (s.set("Content-Type", "application/json"), (n = JSON.stringify(r)));
  const o = new AbortController(),
    i = () => o.abort(t.signal?.reason);
  t.signal?.aborted ? i() : t.signal?.addEventListener("abort", i, { once: true });
  const c = setTimeout(() => o.abort(), requestTimeout(e, t, a));
  try {
    const r = await fetch(endpoint(e), {
      method: a,
      headers: s,
      body: n,
      credentials: "include",
      signal: o.signal,
      keepalive: true === t.keepalive,
      cache: "/campus/buildings" === e && "GET" === a ? "default" : "no-store",
    });
    if (
      (t.onResponse?.(r),
      t.download && r.ok && /^attachment\b/i.test(r.headers.get("Content-Disposition") ?? ""))
    )
      return { data: await r.blob() };
    const i = r.headers.get("ETag");
    if (304 === r.status && s.has("If-None-Match")) return { data: { notModified: true }, etag: i };
    const c = await r.json().catch((e) => {
      if (o.signal.aborted) throw e;
      return null;
    });
    if (!c || "object" != typeof c || !Object.hasOwn(c, "data") || !Object.hasOwn(c, "error")) {
      const e = [502, 503, 504].includes(r.status)
        ? "Сервер временно недоступен"
        : "Сервер вернул ответ в неожиданном формате";
      throw new ApiError(
        e + " (HTTP " + r.status + ").",
        "INVALID_RESPONSE",
        r.status,
        r.headers.get("X-Request-ID")
      );
    }
    if (!r.ok || c.error) {
      const e = c.error,
        t = r.headers.get("Retry-After"),
        a = t && /^\d+$/.test(t) ? 1e3 * Number(t) : Date.parse(t || "") - Date.now();
      throw new ApiError(
        e?.message || "Сервер вернул некорректный ответ",
        e?.code || "HTTP_ERROR",
        r.status,
        e?.correlationId,
        { ...e, ...(a > 0 ? { retryAfterMs: a } : {}) }
      );
    }
    return { data: c.data, etag: i };
  } catch (e) {
    throw e instanceof ApiError
      ? e
      : t.signal?.aborted
        ? cancelledRequest()
        : new ApiError(
            o.signal.aborted
              ? "Сервер отвечает слишком долго. Попробуйте ещё раз."
              : "Нет соединения с сервером. Изменения не отправлены.",
            "NETWORK_ERROR",
            0
          );
  } finally {
    clearTimeout(c);
    t.signal?.removeEventListener("abort", i);
  }
}
export { T as runtime };
