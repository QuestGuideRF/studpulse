const a = new URL("../vendor/pdfjs-6.5.438/", import.meta.url);
let c;
export function loadPdfEngine() {
  return (c ??= import(new URL("pdf.js", a))
    .then((t) => ((t.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.js", a).href), t))
    .catch((t) => {
      c = null;
      throw t;
    }));
}
export function pdfOptions(t) {
  return {
    ...t,
    cMapUrl: new URL("cmaps/", a).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("standard_fonts/", a).href,
    wasmUrl: new URL("wasm/", a).href,
    useWasm: false,
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
  };
}
export async function validatePdfPages(t, o) {
  if (t.numPages !== o.length) throw new Error("Число страниц PDF не совпадает с тетрадью.");
  const e = document.createElement("canvas");
  try {
    for (const [h, s] of o.entries()) {
      const r = await t.getPage(h + 1);
      try {
        const n = r.getViewport({ scale: 1 });
        if (Math.abs(n.width - s.width) > 0.1 || Math.abs(n.height - s.height) > 0.1)
          throw new Error("Размер страницы " + (h + 1) + " PDF не совпадает с тетрадью.");
        const i = r.getViewport({ scale: Math.min(1, 48 / Math.max(n.width, n.height)) });
        e.width = Math.max(1, Math.ceil(i.width));
        e.height = Math.max(1, Math.ceil(i.height));
        const l = r.render({ canvas: e, canvasContext: e.getContext("2d"), viewport: i });
        await t.waitFor(l.promise);
      } finally {
        r.cleanup();
      }
      await t.cleanup();
    }
  } finally {
    e.width = e.height = 1;
  }
}
