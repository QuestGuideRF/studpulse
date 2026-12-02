import runtime from "/runtime-config.js";

let csrf = null;
const pending = new Map();
const cacheable = /^\/(?:subjects|grades|attendance|rating|bars\/sections|bars\/section|library|homework|notifications)(?:[/?]|$)/;
const temporary = new Set([0, 429, 500, 502, 503, 504]);

export class ApiError extends Error {
  constructor(message, code, status, correlationId, details = {}) {
    super(message);
    Object.assign(this, {code, status, correlationId, details});
  }
}

export function setCsrf(token) {
  if (csrf !== token) pending.clear();
  csrf = token;
}

export function endpoint(path) {
  return (runtime.apiBase || "") + "/api/v1" + path;
}

// Only share identical requests without a caller-owned cancellation signal.
export function api(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  if (method !== "GET" || options.signal || options.headers || options.body !== undefined) {
    return request(path, options, method);
  }
  const key = path + "\n" + (options.timeout ?? "");
  const existing = pending.get(key);
  if (existing) return existing.then(value => structuredClone(value));
  const promise = request(path, options, method).finally(() => {
    if (pending.get(key) === promise) pending.delete(key);
  });
  pending.set(key, promise);
  return promise.then(value => structuredClone(value));
}

export async function networkFirst(path, options, {owner, load, save, onFallback}) {
  if (!owner || !cacheable.test(path) || (options?.method || "GET") !== "GET") return api(path, options);
  const cached = await load(owner, path);
  try {
    if (!navigator.onLine) throw new ApiError("Нет соединения с сервером.", "NETWORK_ERROR", 0);
    const data = await api(path, {timeout: cached ? 4500 : 15000, ...options});
    if (!data?.details?.stale) void save(owner, path, data);
    return data;
  } catch (error) {
    if (!temporary.has(error.status)) throw error;
    if (!cached || (await load(owner,path))===null) throw error;
    onFallback?.();
    return cached.data;
  }
}

async function request(path, options, method) {
  if (runtime.staticOnly && !runtime.apiBase) {
    throw new ApiError("Для аккаунтов и данных нужен работающий PHP API.", "BACKEND_NOT_CONFIGURED", 503);
  }
  const headers = {Accept: "application/json", ...options.headers};
  if (method !== "GET") {
    headers["X-CSRF-Token"] = csrf || "";
    headers["Idempotency-Key"] = options.idempotencyKey || crypto.randomUUID();
  }
  let body;
  if (options.body instanceof FormData) body = options.body;
  else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const slow = /^\/(?:grades|bars|attendance|rating|schedule|homework|library|headman|sync\/refresh)(?:[/?]|$)/.test(path)
    || method !== "GET" && /^\/(?:integrations\/google|materials|files|notifications\/refresh)(?:[/?]|$)/.test(path);
  const upload = method === "POST" && (path === "/mail/send" || /^\/(?:mail\/drafts\/[a-f0-9-]{36}|materials\/[a-f0-9-]{36}\/files|widgets\/[a-f0-9-]{36}\/background)$/i.test(path));
  const timeout = options.timeout ?? (path.startsWith("/auth/bars/") ? 110000 : upload ? 180000 : slow ? 70000 : path.startsWith("/mail/") ? 55000 : 20000);
  const controller = new AbortController();
  const abort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abort();
  else options.signal?.addEventListener("abort", abort, {once: true});
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(endpoint(path), {
      method, headers, body, credentials: "include", signal: controller.signal,
      keepalive: options.keepalive === true, cache: "no-store"
    });
    const envelope = await response.json().catch(error => {
      if (controller.signal.aborted) throw error;
      return null;
    });
    if (!envelope || typeof envelope !== "object" || !Object.hasOwn(envelope, "data") || !Object.hasOwn(envelope, "error")) {
      const message = [502, 503, 504].includes(response.status)
        ? "Сервер временно недоступен (HTTP " + response.status + ")."
        : "Сервер вернул ответ в неожиданном формате (HTTP " + response.status + ").";
      throw new ApiError(message, "INVALID_RESPONSE", response.status, response.headers.get("X-Request-ID"));
    }
    if (!response.ok || envelope.error) {
      const error = envelope.error;
      const retryAfter=response.headers.get("Retry-After");
      const delay=retryAfter&&/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter||"")-Date.now();
      throw new ApiError(error?.message || "Сервер вернул некорректный ответ", error?.code || "HTTP_ERROR", response.status, error?.correlationId,
        {...error,...(delay>0?{retryAfterMs:delay}:{})});
    }
    return envelope.data;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(controller.signal.aborted ? "Сервер отвечает слишком долго. Попробуйте ещё раз." : "Нет соединения с сервером. Изменения не отправлены.", "NETWORK_ERROR", 0);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}

export {runtime};
