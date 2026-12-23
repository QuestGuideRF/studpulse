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
// Ограничение на число точек важнее числа записей у длинных штрихов.
function partEnd(records, start, history = false) {
  const end = Math.min(records.length, start + (history ? 64 : 512));
  let points = 0;
  for (let index = start; index < end; index++) {
    const record = records[index];
    if (history) {
      for (const change of record.changes ?? []) {
        points += (change.before?.points?.length ?? 0) + (change.after?.points?.length ?? 0);
        if (points >= 16384) break;
      }
    } else points += record.points?.length ?? 0;
    if (points >= 16384) return index + 1;
  }
  return end;
}

export async function archiveTask(kind, value, signal, fallback, { idle, pageObjects, onRaster } = {}) {
  throwIfAborted(signal);
  if (typeof Worker !== "function") return fallback();
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(new URL("../draw/js/workers/archive-worker.js?v=143", import.meta.url));
      let finished = false;
      function finish(error, result) {
        if (finished) return;
        finished = true;
        signal?.removeEventListener("abort", abort);
        worker.terminate();
        error ? reject(error) : resolve(result);
      }
      const unavailable = () =>
        finish(Object.assign(new Error("Обработчик архива недоступен."), { workerUnavailable: true }));
      const abort = () => finish(signal.reason ?? new DOMException("Операция отменена.", "AbortError"));
      signal?.addEventListener("abort", abort, { once: true });
      // Один пакет в полёте. Исходные данные остаются у редактора для истории и повторной попытки.
      let index = 0,
        store = "objects";
      function sendNext() {
        if (store === "objects" && index >= value.objects.length) {
          store = "journal";
          index = 0;
        }
        const items = value[store];
        if (index >= (items?.length ?? 0)) return worker.postMessage({ kind: "archive-end" });
        const end = partEnd(items, index, store === "journal");
        const records = items.slice(index, end);
        index = end;
        worker.postMessage({ kind: "archive-part", value: { store, records } });
      }
      worker.onmessage = async ({ data }) => {
        try {
          if (data.next) return sendNext();
          if (data.page !== undefined) {
            if (idle) {
              try {
                await idle();
              } catch (error) {
                return finish(error);
              }
            }
            if (finished) return;
            const objects = pageObjects(data.page);
            const end = partEnd(objects, data.offset);
            worker.postMessage({ kind: "ink-part", value: objects.slice(data.offset, end) });
            return;
          }
          if (data.raster) return onRaster?.(data.key, data.raster);
          if (data.unavailable) return unavailable();
          finish(data.error ? new Error(data.error) : null, data.value);
        } catch {
          unavailable();
        }
      };
      worker.onerror = worker.onmessageerror = unavailable;
      try {
        if (
          kind === "encode" &&
          (value.objects.length + (value.journal?.length ?? 0) > 512 ||
            partEnd(value.objects, 0) < value.objects.length ||
            (value.journal && partEnd(value.journal, 0, true) < value.journal.length))
        ) {
          worker.postMessage({
            kind: "archive-start",
            value: { task: kind, value: { ...value, objects: [], journal: [] } },
          });
        } else worker.postMessage({ kind, value });
      } catch {
        unavailable();
      }
    });
  } catch (error) {
    throwIfAborted(signal);
    if (!error.workerUnavailable && !["SecurityError", "NotSupportedError"].includes(error.name)) throw error;
    return fallback();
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
