import { blobStream, readRange, throwIfAborted } from "../draw/js/core/binary.js?v=6";
let i;
function f() {
  return globalThis.sha256
    ? Promise.resolve(globalThis.sha256)
    : (i ||
        (i = new Promise((e, t) => {
          const r = document.createElement("script");
          r.src = new URL("../draw/vendor/js-sha256-0.11.1/sha256.min.js", import.meta.url);
          const o = () => {
            i = null;
            r.remove();
            t(new Error("Не удалось загрузить библиотеку SHA-256."));
          };
          r.onload = () => (globalThis.sha256 ? e(globalThis.sha256) : o());
          r.onerror = o;
          document.head.append(r);
        })),
      i);
}
export async function archiveTask(e, t, r, o) {
  if ((throwIfAborted(r), typeof Worker != "function")) return o();
  try {
    return await new Promise((n, c) => {
      const s = new Worker(new URL("../draw/js/workers/archive-worker.js?v=141", import.meta.url)),
        u = (a, d) => {
          r?.removeEventListener("abort", w);
          s.terminate();
          a ? c(a) : n(d);
        },
        h = () => u(Object.assign(new Error("Обработчик архива недоступен."), { workerUnavailable: true })),
        w = () => u(r.reason ?? new DOMException("Операция отменена.", "AbortError"));
      r?.addEventListener("abort", w, { once: true });
      s.onmessage = ({ data: a }) => (a.unavailable ? h() : u(a.error ? new Error(a.error) : null, a.value));
      s.onerror = s.onmessageerror = h;
      try {
        s.postMessage({ kind: e, value: t });
      } catch {
        h();
      }
    });
  } catch (n) {
    if ((throwIfAborted(r), !n.workerUnavailable && !["SecurityError", "NotSupportedError"].includes(n.name)))
      throw n;
    return o();
  }
}
export function hashArchive(e, t) {
  return archiveTask("sha256", e, t, async () => {
    const r = (await f()).create(),
      o = blobStream(e).getReader();
    try {
      for (;;) {
        throwIfAborted(t);
        const { done: n, value: c } = await o.read();
        if (n) return r.hex();
        r.update(c);
      }
    } finally {
      await o.cancel();
      o.releaseLock();
    }
  });
}
export async function sha256(e) {
  const t = await crypto.subtle.digest("SHA-256", e);
  return Array.from(new Uint8Array(t), (r) => r.toString(16).padStart(2, "0")).join("");
}
export async function filePart(e, t, r, o) {
  const n = e.slice(t, r);
  return {
    body: n,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Range": "bytes " + t + "-" + (r - 1) + "/" + e.size,
      "X-Chunk-SHA256": o ?? (await sha256(await readRange(n))),
    },
  };
}
