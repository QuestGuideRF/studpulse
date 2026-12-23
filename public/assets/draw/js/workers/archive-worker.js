async function hash(e) {
  importScripts("../../vendor/js-sha256-0.11.1/sha256.min.js");
  const { blobStream: a } = await import("../core/binary.js?v=6"),
    s = self.sha256.create(),
    t = a(e).getReader();
  try {
    for (;;) {
      const { done: e, value: a } = await t.read();
      if (e) return s.hex();
      s.update(a);
    }
  } finally {
    t.releaseLock();
  }
}
async function storedBundle({ owner, id, stamp, mode = "all", selection }) {
  const { Store } = await import("../storage/db.js?v=136");
  const store = await new Store().open(owner, true);
  try {
    return await store.bundle(id, {
      expected: stamp,
      includeJournal: mode === "all",
      pageIds: mode === "selected" ? selection : mode === "page" ? new Set([selection]) : undefined,
    });
  } finally {
    store.db.close();
  }
}

async function storedDraw(request) {
  const { drawSelection, encodeArchive } = await import("../export/files.js?v=143");
  // При смене ревизии или недоступности IndexedDB в Worker редактор соберёт
  // свежую копию сам, включая ещё не записанные операции при сбое хранилища.
  const bundle = await storedBundle(request).catch(() => null);
  if (!bundle) return null;
  return encodeArchive(drawSelection(bundle, request.mode, request.selection));
}

async function snapshot(request) {
  const { id: a, expected: s, flags: t } = request;
  const [
    h,
    { containsVersion: o, bundleStamp: n, attachmentErrors: i },
    { encodeArchive: l },
    { archiveBlocks: c },
  ] = await Promise.all([
    storedBundle(request),
    import("../sync/server.js?v=145"),
    import("../export/files.js?v=143"),
    import("../sync/uploads.js?v=25"),
  ]);
  if (!h || h.book.deleted) return null;
  const { book: d } = h;
  if (d.id !== a || d.stamp !== n(h) || (s && !o(h, s))) return null;
  if ((await i(h)).length) return null;
  t && (d.exportFlags = t);
  h.objects.sort((e, a) => e.order - a.order);
  const m = await l(h);
  return { book: d, blob: m, blocks: await c(m).catch(() => []), sha256: await hash(m) };
}
// Память Worker ограничена текущей страницей и уже сжатыми изображениями.
// За следующей порцией обращаемся только после завершения предыдущей.
let receiveInk;
async function inkPdf({ pages, backup, raster }) {
  const { canvasPage } = await import("../engine/render.js?v=126");
  let pageIndex = 0;
  async function render({ page, top, bottom, count, key, cached }) {
    const index = pageIndex++;
    if (cached) return cached;
    const objects = [];
    do {
      const part = await new Promise((resolve) => {
        receiveInk = resolve;
        self.postMessage({ page: index, offset: objects.length });
      });
      if (!part.length && objects.length < count) throw new Error("Список объектов страницы неполон.");
      objects.push(...part);
    } while (objects.length < count);
    const scale = Math.min(1.65, (raster ? 1600 : 2300) / Math.max(page.width, bottom - top));
    const canvas = new OffscreenCanvas(Math.ceil(page.width * scale), Math.ceil((bottom - top) * scale));
    try {
      const context = canvas.getContext("2d");
      context.scale(scale, scale);
      context.translate(0, -top);
      canvasPage(context, page, objects);
      const image = raster
        ? {
            blob: await canvas.convertToBlob({ type: "image/jpeg", quality: 0.94 }),
            width: canvas.width,
            height: canvas.height,
          }
        : await canvas.convertToBlob({ type: "image/png" });
      if (key) self.postMessage({ key, raster: image });
      return image;
    } finally {
      canvas.width = canvas.height = 1;
    }
  }
  if (raster) {
    const { rasterPDF } = await import("../export/raster-pdf.js?v=119");
    return rasterPDF(pages, render, backup);
  }
  async function* images() {
    for (const page of pages)
      yield { width: page.page.width, height: page.bottom - page.top, image: await render(page) };
  }
  const { buildPagePdf } = await import("../export/files.js?v=143");
  return buildPagePdf({ pages: images(), backup });
}

let incoming;
self.onmessage = async ({ data: { kind: e, value: a } }) => {
  try {
    let s;
    if (e === "ink-part") {
      const resolve = receiveInk;
      receiveInk = null;
      resolve(a);
      return;
    }
    if (e === "archive-start" || e === "archive-part") {
      if (e === "archive-start") incoming = a;
      else for (const record of a.records) incoming.value[a.store].push(record);
      self.postMessage({ next: true });
      return;
    }
    if (e === "archive-end") {
      e = incoming.task;
      a = incoming.value;
      incoming = null;
    }
    if (e === "stored-draw") s = await storedDraw(a);
    else if (e === "ink-pdf") s = await inkPdf(a);
    else if (e === "pdf") {
      const { buildPagePdf } = await import("../export/files.js?v=143");
      s = await buildPagePdf(a);
    } else if ("sha256" === e) s = await hash(a);
    else if ("snapshot" === e) s = await snapshot(a);
    else {
      const { encodeArchive: e } = await import("../export/files.js?v=143");
      s = await e(a);
    }
    self.postMessage({ value: s });
  } catch (a) {
    self.postMessage({
      error: a.message || "Архив не обработан.",
      unavailable:
        e === "ink-pdf" ||
        ((e === "pdf" || e === "stored-draw" || "snapshot" === e) &&
          ("SecurityError" === a.name || "NotSupportedError" === a.name || "TypeError" === a.name)),
    });
  }
};
