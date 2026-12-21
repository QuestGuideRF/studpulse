export async function readRange(e, r = 0, t = e.size) {
  if (!Number.isSafeInteger(r) || !Number.isSafeInteger(t) || r < 0 || t < r || t > e.size)
    throw new RangeError("Некорректный диапазон файла.");
  const o = r === 0 && t === e.size ? e : e.slice(r, t),
    n = (a) => {
      if (a.byteLength !== t - r) throw new Error("Прочитан неполный диапазон файла.");
      return a;
    };
  try {
    return n(await o.arrayBuffer());
  } catch (a) {
    if (typeof FileReader != "function") throw a;
    return n(
      await new Promise((s, u) => {
        const i = new FileReader();
        i.onload = () => s(i.result);
        i.onerror = () => u(i.error);
        i.onabort = () => u(new DOMException("Чтение файла прервано.", "AbortError"));
        i.readAsArrayBuffer(o);
      })
    );
  }
}
export function blobStream(e) {
  let r = 0;
  return new ReadableStream({
    async pull(t) {
      if (r >= e.size) return t.close();
      const o = Math.min(r + 1048576, e.size),
        n = await readRange(e, r, o);
      r = o;
      t.enqueue(new Uint8Array(n));
    },
  });
}
export function throwIfAborted(e) {
  if (e?.aborted) throw e.reason ?? new DOMException("Операция отменена.", "AbortError");
}
export function timeoutSignal(e) {
  if (typeof AbortSignal.timeout == "function") return AbortSignal.timeout(e);
  const r = new AbortController();
  setTimeout(() => r.abort(new DOMException("Истекло время ожидания.", "TimeoutError")), e);
  return r.signal;
}
export function attachmentIssue(e, r, t, o, n, a = {}) {
  const s =
    e === "pdf"
      ? "Не удалось прочитать вложенный PDF"
      : e === "image"
        ? "Не удалось декодировать изображение"
        : e === "font"
          ? "Не удалось прочитать сохранённый шрифт"
          : "Локальное вложение недоступно или повреждено";
  return Object.assign(new Error(s + (o?.name ? " «" + o.name + "»." : "."), { cause: n }), {
    code: "DRAW_ATTACHMENT",
    attachmentId: t,
    details: {
      stage: e,
      bookId: r,
      attachmentId: t,
      mime: o?.blob?.type ?? o?.mime,
      actualBytes: o?.blob?.size,
      expectedBytes: o?.size,
      browser: globalThis.navigator?.userAgent,
      errorType: n?.name,
      ...a,
    },
  });
}
