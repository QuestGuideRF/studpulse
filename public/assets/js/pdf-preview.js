import { loadPdfEngine, pdfOptions } from "./pdf-engine.js?v=5";
export async function renderPdfFirstPage(e, s, l, i) {
  if (i.aborted || !e.isConnected) return;
  let n, t, m;
  const a = () => (n ? (m ??= n.destroy().catch(() => {})) : void 0);
  i.addEventListener("abort", a, { once: true });
  try {
    const d = await loadPdfEngine();
    i.throwIfAborted();
    n = d.getDocument(pdfOptions({ url: s, withCredentials: true }));
    const w = await n.promise,
      o = await w.getPage(1),
      c = o.getViewport({ scale: 1 }),
      h = Math.min(devicePixelRatio || 1, 2),
      g = Math.min(e.clientWidth || 760, 760) * h,
      r = o.getViewport({ scale: Math.min(g / c.width, (760 * h) / c.height) });
    t = document.createElement("canvas");
    t.width = Math.max(1, Math.ceil(r.width));
    t.height = Math.max(1, Math.ceil(r.height));
    t.className = "file-preview-pdf";
    t.setAttribute("role", "img");
    t.setAttribute("aria-label", "Первая страница PDF · " + l);
    await o.render({ canvas: t, viewport: r, annotationMode: d.AnnotationMode.DISABLE }).promise;
    !i.aborted && e.isConnected && (e.removeAttribute("role"), e.replaceChildren(t));
  } catch {
    !i.aborted &&
      e.isConnected &&
      (e.textContent = "Не удалось показать первую страницу PDF. Оригинал можно скачать.");
  } finally {
    t && !t.isConnected && (t.width = t.height = 1);
    i.removeEventListener("abort", a);
    await a();
  }
}
