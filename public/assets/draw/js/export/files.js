import { archiveTask, hashArchive as wt } from "../../../js/upload-parts.js?v=13";
export { wt as hashArchive };
import { attachmentIssue, readRange, throwIfAborted, timeoutSignal } from "../core/binary.js?v=6";
export async function readDrawResponse(e, { signal: t, size: a, sha256: r, owner, onArchive: n } = {}) {
  for (const o of [false, true]) {
    const i = t ?? timeoutSignal(18e4),
      s = await fetch(e, {
        cache: "no-store",
        signal: i,
        headers: owner ? { "X-Draw-Owner": owner } : undefined,
      });
    if (!s.ok) {
      const e = (await s.json().catch(() => null))?.error;
      throw Object.assign(new Error(e?.message ?? "Сервер не выдал архив тетради."), {
        status: s.status,
        code: e?.code,
      });
    }
    if (!/^application\/(?:zip|octet-stream)(?:\s*;|$)/i.test(s.headers.get("Content-Type") ?? ""))
      throw new Error("Сервер вернул ответ другого формата вместо архива Draw.");
    const c = Number(a ?? 0),
      l = s.headers.get("Content-Length"),
      d = s.headers.get("Content-Encoding") ? 0 : Number(l ?? 0);
    try {
      let e;
      if (o && s.body) {
        const t = s.body.getReader(),
          a = [];
        let r = 0;
        try {
          for (;;) {
            const { done: e, value: n } = await t.read();
            if (e) break;
            if (((r += n.byteLength), r > (c || d || 1 / 0)))
              throw new Error("Получен лишний диапазон архива Draw.");
            a.push(new Blob([n]));
          }
        } finally {
          await t.cancel().catch(() => {});
          t.releaseLock();
        }
        e = new Blob(a, { type: "application/zip" });
      } else e = await s.blob();
      if (!e.size || (c && e.size !== c) || (d && e.size !== d))
        throw new Error("Скачанный архив Draw имеет неверный размер.");
      if (r && (await wt(e, i)) !== r)
        throw new Error("Контрольная сумма скачанного архива Draw не совпадает.");
      const t = await fromArchive(e, i);
      await n?.(e, t, i);
      return t;
    } catch (e) {
      if ((throwIfAborted(i), o)) throw e;
    }
  }
}
import { loadPdfEngine, pdfOptions, validatePdfPages } from "../../../js/pdf-engine.js?v=5";
import { makeNotebook, makePage, now, orderedFlags, uuid } from "../core/model.js?v=121";
import { canvasPage, renderIdlePage } from "../engine/render.js?v=126";
import { bounds } from "../engine/geometry.js?v=123";
import { attachmentIds } from "../storage/db.js?v=136";
import { GLYPH_ASSET_TYPE, HANDWRITING_FONTS, loadHandwritingFont } from "../engine/handwriting.js?v=118";
import { openZip, writeZip, writeZipEntries } from "./zip.js?v=121";
const X = 1024 * Math.floor(Math.min(512, 48 * (globalThis.navigator?.deviceMemory ?? 4))) * 1024,
  uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
  mediaPattern = /^(image\/(png|jpeg|webp|gif|avif)|application\/pdf|font\/(woff2?|ttf|otf))$/,
  supportedMedia = (e) => e === GLYPH_ASSET_TYPE || mediaPattern.test(e),
  et = new Map(),
  xt = (e, t) =>
    globalThis[t]
      ? Promise.resolve(globalThis[t])
      : typeof document > "u" && "function" == typeof importScripts
        ? (importScripts(new URL("../../vendor/" + e, import.meta.url).href), Promise.resolve(globalThis[t]))
        : (et.has(t) ||
            et.set(
              t,
              new Promise((a, r) => {
                const n = document.createElement("script");
                n.src = new URL("../../vendor/" + e, import.meta.url);
                n.onload = () => a(globalThis[t]);
                n.onerror = () => {
                  et.delete(t);
                  r(new Error("Не удалось загрузить библиотеку " + t));
                };
                document.head.append(n);
              }),
            ),
          et.get(t)),
  loadJSZip = () => xt("jszip.js", "JSZip"),
  loadPdfLib = () => xt("pdf-lib.js", "PDFLib"),
  at = new Map();
export function checkFile(e) {
  if (!e.size) throw new Error("Выбран пустой файл.");
}
export function saveFile(e, t) {
  const a = URL.createObjectURL(e),
    r = document.createElement("a");
  r.href = a;
  r.download = t;
  document.body.append(r);
  r.click();
  r.remove();
  setTimeout(() => URL.revokeObjectURL(a), 3e4);
}
export const fileName = (e) => e.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 100) || "Конспект";
function canvasBlob(e, t = "image/png", a) {
  return new Promise((r, n) =>
    e.toBlob((e) => (e ? r(e) : n(new Error("Не удалось сохранить изображение"))), t, a),
  );
}
const ct = /^image\/(png|jpeg|webp|gif|avif)$/,
  kt = /^image\/(?:png|jpeg|webp|gif|avif|svg\+xml|heic|heif|bmp|x-ms-bmp|tiff|x-icon)$/,
  Pt = {
    png: "png",
    jpg: "jpeg",
    jpeg: "jpeg",
    webp: "webp",
    gif: "gif",
    avif: "avif",
    svg: "svg+xml",
    heic: "heic",
    heif: "heif",
    bmp: "bmp",
    tiff: "tiff",
    tif: "tiff",
    ico: "x-icon",
  },
  Kt = new Set(
    "svg g defs title desc path rect circle ellipse line polyline polygon text tspan linearGradient radialGradient stop clipPath mask pattern use symbol".split(
      " ",
    ),
  );
async function Qt(e) {
  const t = await e.text();
  if (/<!DOCTYPE|<!ENTITY/i.test(t)) throw new Error("SVG с внешними определениями не поддерживается.");
  const a = new DOMParser().parseFromString(t, "image/svg+xml").documentElement;
  if ("svg" !== a.localName || "http://www.w3.org/2000/svg" !== a.namespaceURI)
    throw new Error("Не удалось прочитать SVG.");
  for (const e of [a, ...a.querySelectorAll("*")])
    if (e.namespaceURI === a.namespaceURI && Kt.has(e.localName))
      for (const t of Array.from(e.attributes)) {
        const a = t.localName.toLowerCase(),
          r = t.value.trim(),
          n = /^#[\w.:-]+$/.test(r),
          o = /^url\(\s*#[\w.:-]+\s*\)$/.test(r);
        (a.startsWith("on") ||
          ["style", "src", "base", "cursor", "filter"].includes(a) ||
          ("href" === a && !n) ||
          ("xmlns" !== a && r.includes("\\")) ||
          (/url\(/i.test(r) && !o)) &&
          e.removeAttributeNode(t);
      }
    else e.remove();
  return new Blob([new XMLSerializer().serializeToString(a)], { type: "image/svg+xml" });
}
const lt = new WeakMap();
export function releaseImage(e) {
  const t = lt.get(e);
  t && (lt.delete(e), URL.revokeObjectURL(t));
}
export async function decodeImage(e) {
  if (!kt.test(e.type)) throw new Error("Формат изображения не поддерживается этим браузером.");
  await checkAttachment({ blob: e });
  const t = new Image(),
    a = URL.createObjectURL(e);
  try {
    if (
      (await new Promise((r, n) => {
        t.onload = r;
        t.onerror = () => n(new Error("Браузер не смог декодировать изображение (" + e.type + ")."));
        t.src = a;
      }),
      !t.naturalWidth || !t.naturalHeight || t.naturalWidth * t.naturalHeight > 55e6)
    )
      throw new Error("Размер изображения слишком большой.");
    lt.set(t, a);
    return t;
  } catch (e) {
    URL.revokeObjectURL(a);
    throw e;
  } finally {
    t.onload = t.onerror = null;
  }
}
export async function prepareImage(e) {
  checkFile(e);
  const t = Pt[e.name?.split(".").at(-1).toLowerCase()],
    a = e.name || "Изображение",
    r = kt.test(e.type) ? e.type : t ? "image/" + t : "";
  if (!r) throw new Error("Формат изображения не поддерживается.");
  const n = e.type === r ? e : e.slice(0, e.size, r),
    o = await decodeImage("image/svg+xml" === r ? await Qt(n) : n);
  let i;
  try {
    const e = Math.min(1, 2600 / Math.max(o.naturalWidth, o.naturalHeight));
    if (ct.test(n.type) && 1 === e)
      return { blob: n, name: a, width: o.naturalWidth, height: o.naturalHeight };
    i = document.createElement("canvas");
    i.width = Math.max(1, Math.round(o.naturalWidth * e));
    i.height = Math.max(1, Math.round(o.naturalHeight * e));
    i.getContext("2d").drawImage(o, 0, 0, i.width, i.height);
    const t = "image/jpeg" === n.type;
    let r = await canvasBlob(i, t ? "image/jpeg" : "image/png", 0.93);
    if (t) {
      const e = await canvasBlob(i, "image/webp", 0.94);
      "image/webp" === e.type && e.size < 0.9 * r.size && (r = e);
    }
    const s = "image/webp" === r.type ? ".webp" : t ? ".jpg" : ".png";
    return { blob: r, name: a.replace(/\.[^.]+$/, "") + s, width: i.width, height: i.height };
  } finally {
    i && (i.width = i.height = 1);
    releaseImage(o);
  }
}
export async function notebookCover(e, t, a) {
  const r = await e.get("covers", t);
  if (r?.version === a && r.blob?.size) return r.blob;
  const n = await e.get("attachments", a);
  let o;
  if (n?.bookId === t && ct.test(n.blob?.type)) {
    const e = await decodeImage(n.blob),
      t = document.createElement("canvas"),
      a = Math.min(1, 320 / Math.max(e.naturalWidth, e.naturalHeight));
    t.width = Math.max(1, Math.round(e.naturalWidth * a));
    t.height = Math.max(1, Math.round(e.naturalHeight * a));
    try {
      t.getContext("2d").drawImage(e, 0, 0, t.width, t.height);
      const a = await canvasBlob(t),
        r = await canvasBlob(t, "image/webp", 0.91);
      o = "image/webp" === r.type && r.size < a.size ? r : a;
    } finally {
      t.width = t.height = 1;
      releaseImage(e);
    }
  }
  return !o?.size || o.size > 262144
    ? null
    : (await e.transaction(
        ["covers", "notebooks"],
        "readwrite",
        (e) =>
          new Promise((r, n) => {
            const i = e("notebooks").get(t);
            i.onerror = () => n(i.error);
            i.onsuccess = () => {
              i.result?.cover === a && e("covers").put({ id: t, version: a, blob: o });
              r();
            };
          }),
      ),
      o);
}
async function te(e) {
  return e && e.blob?.type.startsWith("font/")
    ? (at.has(e.id) ||
        at.set(
          e.id,
          (async () => {
            const t = "DrawFont_" + e.id.replaceAll("-", ""),
              a = new FontFace(t, await e.blob.arrayBuffer());
            await a.load();
            document.fonts.add(a);
            return t;
          })().catch((t) => {
            at.delete(e.id);
            throw t;
          }),
        ),
      at.get(e.id))
    : "Caveat";
}
export async function checkAttachment({ blob: e }, t = e?.type) {
  if (!(e instanceof Blob && e.size)) throw new Error("Вложение отсутствует или пусто.");
  if (!ct.test(t ?? "") && "application/pdf" !== t) return;
  const a = new Uint8Array(
      await readRange(e, 0, Math.min(e.size, "application/pdf" === t || "image/avif" === t ? 1024 : 32)),
    ),
    r = new TextDecoder("latin1").decode(a);
  if (
    !{
      "image/png": 137 === a[0] && "PNG\r\n\n" === r.slice(1, 8),
      "image/jpeg": 255 === a[0] && 216 === a[1] && 255 === a[2],
      "image/webp": r.startsWith("RIFF") && "WEBP" === r.slice(8, 12),
      "image/gif": /^GIF8[79]a/.test(r),
      "image/avif": "ftyp" === r.slice(4, 8) && /avif|avis/.test(r.slice(8)),
      "application/pdf": /%PDF-\d\.\d/.test(r),
    }[t]
  )
    throw new Error("Заголовок вложения не соответствует формату " + t + ".");
}
async function rt(e, { strict: t = false, beforePage } = {}) {
  await checkAttachment({ blob: e });
  const a = await loadPdfEngine(),
    r = e.size > 16777216 ? 1048576 : 65536,
    n = new Uint8Array(await readRange(e, 0, Math.min(r, e.size))),
    o = new a.PDFDataRangeTransport(e.size, n, true);
  let i,
    s,
    c,
    l,
    d = false;
  const h = new Promise((e, t) => {
    s = t;
  });
  let p;
  async function getPage(index) {
    if (beforePage) await beforePage();
    return p.getPage(index);
  }
  h.catch(() => {});
  o.abort = () => {
    d = true;
  };
  o.requestDataRange = (t, a) => {
    d ||
      readRange(e, t, a)
        .then((e) => {
          d || o.onDataRange(t, new Uint8Array(e));
        })
        .catch((e) => {
          d || ((c = e), (d = true), s(e), (l = i.destroy().catch(() => {})));
        });
  };
  i = a.getDocument(pdfOptions({ range: o, length: e.size, rangeChunkSize: r, stopAtErrors: t }));
  try {
    p = await Promise.race([i.promise, h]);
  } catch (r) {
    if (
      (await (l ?? i.destroy().catch(() => {})),
      e.size > 33554432 || (!c && "InvalidPDFException" !== r.name))
    )
      throw r;
    i = a.getDocument(pdfOptions({ data: new Uint8Array(await readRange(e)), stopAtErrors: t }));
    try {
      p = await i.promise;
    } catch (e) {
      await i.destroy().catch(() => {});
      throw e;
    }
    return {
      numPages: p.numPages,
      getPage,
      waitFor: (e) => e,
      cleanup: () => p.cleanup(),
      destroy: () => i.destroy(),
    };
  }
  return {
    numPages: p.numPages,
    getPage: (index) => Promise.race([getPage(index), h]),
    waitFor: (e) => Promise.race([e, h]),
    cleanup: () => Promise.race([p.cleanup(), h]),
    destroy: () => l ?? i.destroy(),
  };
}
export class Media {
  constructor(e) {
    this.attachments = new Map(e.map((e) => [e.id, e]));
    this.images = new Map();
    this.pdfs = new Map();
    this.glyphProfiles = new Map();
  }
  async glyphProfile(e) {
    if (!this.glyphProfiles.has(e)) {
      const t = this.attachments.get(e)?.blob,
        a = async () => {
          I(t?.type === GLYPH_ASSET_TYPE && t.size <= X, "В тетради отсутствует сохранённый почерк.");
          const e = JSON.parse(await t.text());
          I(e && S(e.title, 120) && e.glyphs && pt(e.glyphs), "Повреждены данные почерка.");
          return e;
        };
      this.glyphProfiles.set(e, a());
    }
    return this.glyphProfiles.get(e);
  }
  acquireImage(e) {
    const t = this.attachments.get(e);
    let a = this.images.get(e);
    (a && a.attachment === t) ||
      ((a = {
        attachment: t,
        users: 0,
        loading: t?.blob ? decodeImage(t.blob) : Promise.reject(new Error("Изображение отсутствует.")),
      }),
      this.images.set(e, a));
    a.users++;
    return {
      loading: a.loading,
      release: () => {
        --a.users ||
          (this.images.get(e) === a && this.images.delete(e), a.loading.then(releaseImage, () => {}));
      },
    };
  }
  async page(e, t, a, r, { onIssues: n, partial: o = false } = {}) {
    const i = new Map(),
      s = new Map(),
      c = [];
    let l,
      d = false;
    const h = () => {
      if (!d) {
        d = true;
        r?.removeEventListener("abort", h);
        for (const e of c) e.release();
        i.clear();
        l && (l.width = l.height = 1);
      }
    };
    r?.addEventListener("abort", h, { once: true });
    const p = new Set(t.filter((e) => "image" === e.type).map((e) => e.attachment)),
      g = [],
      f = async (t, a, n) => {
        throwIfAborted(r);
        try {
          await n();
        } catch (o) {
          throwIfAborted(r);
          g.push({
            error: attachmentIssue(t, e.bookId, a, this.attachments.get(a), o, {
              reader: "pdf" === t ? "Blob/PDF.js" : "Blob/IndexedDB",
            }),
            stage: t,
            id: a,
            action: n,
          });
        }
      },
      m = async (e) => {
        const t = this.acquireImage(e);
        c.push(t);
        try {
          const a = await t.loading;
          throwIfAborted(r);
          i.set(e, a);
        } catch (e) {
          d || (c.splice(c.indexOf(t), 1), t.release());
          throw e;
        }
      };
    try {
      for (const e of p) await f("image", e, () => m(e));
      const c = new Set(["Caveat"]);
      for (const e of t) {
        if (1 === e.layout)
          if ("custom" !== e.font || s.has(e.fontAttachment)) "custom" !== e.font && c.add(e.font);
          else {
            const t = e.fontAttachment;
            g.some((e) => "font" === e.stage && e.id === t) ||
              (await f("font", t, async () => s.set(t, await this.glyphProfile(t))));
          }
        "text" === e.type &&
          1 !== e.layout &&
          (e.fontAttachment
            ? await f("font", e.fontAttachment, async () => {
                const t = this.attachments.get(e.fontAttachment);
                if (!t?.blob) throw new Error("Шрифт отсутствует.");
                e.font = await te(t);
              })
            : "Marck Script" === e.font && c.add(e.font));
      }
      if (
        (await Promise.all([...c].map(loadHandwritingFont)),
        e.pdf &&
          (await f("pdf", e.pdf.attachment, async () => {
            l = await this.background(e, a, r);
          })),
        g.length && n)
      ) {
        const e = g.splice(0),
          t = await n(e.map(({ error: e }) => e));
        for (const a of e) t?.has(a.id) ? await f(a.stage, a.id, a.action) : g.push(a);
      }
      if ((throwIfAborted(r), this.closed)) throw new DOMException("Тетрадь закрыта.", "AbortError");
      if (g.length && !o) throw g[0].error;
      return { images: i, glyphs: s, pdfImage: l, release: h, issues: g.map(({ error: e }) => e) };
    } catch (e) {
      h();
      throw e;
    }
  }
  async background(e, t = 2600, a) {
    if (!e.pdf) return null;
    const { attachment: r, index: n } = e.pdf,
      o = this.attachments.get(r);
    if (!o?.blob) throw new Error("Оригинал PDF отсутствует.");
    let i,
      s,
      c = this.pdfs.get(r);
    c && (this.pdfs.delete(r), this.pdfs.set(r, c));
    c || ((c = { users: 0, loading: rt(o.blob) }), this.pdfs.set(r, c));
    c.users++;
    try {
      const r = await c.loading;
      throwIfAborted(a);
      i = await r.getPage(n + 1);
      throwIfAborted(a);
      const o = i.getViewport({ scale: 1 }),
        l = Math.min(2, ((devicePixelRatio || 1) * e.width) / o.width, t / Math.max(o.width, o.height)),
        d = i.getViewport({ scale: l });
      s = document.createElement("canvas");
      s.width = Math.ceil(d.width);
      s.height = Math.ceil(d.height);
      const h = i.render({ canvas: s, viewport: d }),
        p = () => h.cancel();
      a?.addEventListener("abort", p, { once: true });
      try {
        await h.promise;
        throwIfAborted(a);
      } finally {
        a?.removeEventListener("abort", p);
      }
      return s;
    } catch (e) {
      s && (s.width = s.height = 1);
      throw a?.aborted
        ? a.reason
        : (i ||
            this.pdfs.get(r) !== c ||
            (this.pdfs.delete(r), c.loading.then((e) => e.destroy()).catch(() => {})),
          e);
    } finally {
      i?.cleanup();
      c.users--;
      for (const [e, t] of this.pdfs) {
        if (this.pdfs.size <= 2) break;
        t.users || e === r || (this.pdfs.delete(e), t.loading.then((e) => e.destroy()).catch(() => {}));
      }
    }
  }
  destroy() {
    this.closed = true;
    for (const e of this.pdfs.values()) e.loading.then((e) => e.destroy()).catch(() => {});
    this.pdfs.clear();
    for (const e of this.images.values()) e.loading.then(releaseImage, () => {});
    this.images.clear();
    this.glyphProfiles.clear();
  }
}
export async function fromPDF(e, t = null) {
  checkFile(e);
  const a = "application/pdf" === e.type ? e : new Blob([e], { type: "application/pdf" });
  let r;
  try {
    r = await rt(a);
  } catch (t) {
    throw attachmentIssue("pdf", null, null, { name: e.name, blob: a }, t, { reader: "PDF.js/Blob" });
  }
  try {
    const n = makeNotebook(e.name?.replace(/\.pdf$/i, "") || "Документ PDF", t, "#a5aec7"),
      o = { id: uuid(), bookId: n.id, name: e.name || "Документ.pdf", blob: a },
      i = [];
    for (let e = 0; e < r.numPages; e++) {
      const t = await r.getPage(e + 1),
        { width: a, height: s } = t.getViewport({ scale: 1 }),
        c = Math.min(1, 4e3 / Math.max(a, s)),
        l = { ...makePage(n.id, { paper: "blank" }), width: a, height: s };
      l.width = Math.max(1, a * c);
      l.height = Math.max(1, s * c);
      l.pdf = { attachment: o.id, index: e };
      i.push(l);
      t.cleanup();
    }
    n.pageIds = i.map((e) => e.id);
    return { book: n, pages: i, attachments: [o], objects: [], journal: [] };
  } finally {
    await r.destroy();
  }
}
function I(e, t = "Структура архива Draw повреждена.") {
  if (!e) throw new Error(t);
}
const x = (e, t, a) => "number" == typeof e && Number.isFinite(e) && e >= t && e <= a,
  S = (e, t) => "string" == typeof e && e.length <= t,
  $ = (e) => "string" == typeof e && /^#[\da-f]{6}$/i.test(e),
  j = (e) => "string" == typeof e && uuidPattern.test(e),
  _ = (e) => "string" == typeof e && e.length <= 35 && Number.isFinite(Date.parse(e)),
  ee = (e) =>
    Array.isArray(e) &&
    e.length >= 2 &&
    e.length <= 6 &&
    e.every((e) => x(e, -1e9, 1e12)) &&
    e.slice(0, 2).every((e) => x(e, -2e4, 2e4)),
  dt = (e) =>
    Array.isArray(e) &&
    e.every(
      (e) => e && S(e.text, 1e4) && [e.bold, e.underline].every((e) => void 0 === e || "boolean" == typeof e),
    ),
  It = (e) =>
    e &&
    x(e.advance, 0.05, 4) &&
    Array.isArray(e.paths) &&
    e.paths.length <= 40 &&
    e.paths.every(
      (e) =>
        Array.isArray(e) &&
        e.length <= 1500 &&
        e.every((e) => Array.isArray(e) && 2 === e.length && e.every((e) => x(e, -1, 4))),
    );
function pt(e) {
  if (!e) return true;
  if ("object" != typeof e || Array.isArray(e)) return false;
  const t = Object.entries(e);
  return (
    t.length <= 300 &&
    t.every(
      ([e, t]) =>
        1 === Array.from(e).length &&
        It(t) &&
        (!t.variants || (Array.isArray(t.variants) && t.variants.length <= 6 && t.variants.every(It))),
    )
  );
}
function Mt(e) {
  return (
    1 === e.layout &&
    $(e.color) &&
    x(e.size, 0.01, 1500) &&
    x(e.capSize, 0.01, 1500) &&
    x(e.step, 0.01, 4e3) &&
    x(e.baseline, 0, e.h) &&
    ("custom" === e.font ? j(e.fontAttachment) : HANDWRITING_FONTS.includes(e.font) && !e.fontAttachment)
  );
}
function jt(e) {
  if (
    !(e && j(e.id) && j(e.pageId) && j(e.bookId) && _(e.created) && x(e.order, 0, 1e15)) ||
    (e.matrix &&
      (!Array.isArray(e.matrix) || 6 !== e.matrix.length || !e.matrix.every((e) => x(e, -1e5, 1e5))))
  )
    return false;
  if ("stroke" === e.type || "shape" === e.type) {
    if (!Array.isArray(e.points) || !e.points.length || e.points.length > 1e5 || !e.points.every(ee))
      return false;
    const { style: t } = e;
    return (
      !!(t && $(t.color) && x(t.opacity, 0, 1) && x(t.width, 0.1, 300)) &&
      ("stroke" === e.type
        ? ["pen", "marker", "pencil", "brush"].includes(e.tool)
        : e.points.length >= 2 &&
          ["rectangle", "ellipse", "curve", "line", "arrow", "doubleArrow", "semicircle", "polygon"].includes(
            e.kind,
          ) &&
          (!Object.hasOwn(e, "bend") || x(e.bend, -2, 2)))
    );
  }
  if (![e.x, e.y].every((e) => x(e, -1e5, 1e5)) || ![e.w, e.h].every((e) => x(e, 0, 12e3))) return false;
  if ("flag" === e.type)
    return ["lecture", "practice", "lab", "homework"].includes(e.category) && S(e.title, 120) && _(e.date);
  if ("image" === e.type)
    return (
      j(e.attachment) &&
      (!e.crop ||
        (Array.isArray(e.crop) &&
          4 === e.crop.length &&
          e.crop.every((e) => x(e, 0, 1)) &&
          e.crop[2] > 0 &&
          e.crop[3] > 0 &&
          e.crop[0] + e.crop[2] <= 1.00001 &&
          e.crop[1] + e.crop[3] <= 1.00001))
    );
  if ("table" === e.type) {
    if (
      !(
        Array.isArray(e.cells) &&
        e.cells.length &&
        Array.isArray(e.cells[0]) &&
        e.cells[0].length &&
        e.cells.every((t) => Array.isArray(t) && t.length === e.cells[0].length && t.every((e) => S(e, 1e4)))
      ) ||
      (1 === e.layout && !x(e.cellPad, 0, e.w / e.cells[0].length / 2))
    )
      return false;
    const t = 1 === e.layout ? Mt(e) : x(e.step, 8, 100) && x(e.size, 6, 200) && $(e.color) && pt(e.glyphs);
    return (
      (!e.rows && 1 !== e.layout) ||
      (t &&
        Array.isArray(e.rows) &&
        e.rows.length === e.cells.length &&
        e.rows.every(
          (t) =>
            t &&
            x(t.height, 1 === e.layout ? 0.01 : e.step, 12e3) &&
            Array.isArray(t.lines) &&
            t.lines.length === e.cells[0].length &&
            t.lines.every((e) => Array.isArray(e) && e.every(dt)),
        ))
    );
  }
  return "graph" === e.type
    ? ["function", "table"].includes(e.sourceKind) &&
        S(e.source, 1e4) &&
        Array.isArray(e.series) &&
        e.series.length <= 4096 &&
        e.series.every(
          (e) => null === e || (Array.isArray(e) && 2 === e.length && e.every((e) => x(e, -1e15, 1e15))),
        ) &&
        [e.xmin, e.xmax, e.ymin, e.ymax].every((e) => x(e, -1e8, 1e8)) &&
        e.xmin < e.xmax &&
        e.ymin < e.ymax &&
        $(e.color) &&
        x(e.lineWidth, 0, 15) &&
        x(e.pointSize, 0, 15) &&
        [e.xLabel, e.yLabel, e.legend].every((e) => S(e, 100))
    : "text" === e.type && 1 === e.layout
      ? S(e.text, 1e4) && Mt(e) && Array.isArray(e.lines) && e.lines.length > 0 && e.lines.every(dt)
      : !(
          !(
            "text" === e.type &&
            S(e.text, 1e4) &&
            $(e.color) &&
            x(e.size, 6, 200) &&
            x(e.lineHeight, 0.8, 4) &&
            x(e.spacing, -8, 40)
          ) ||
          (e.fontAttachment && !j(e.fontAttachment))
        ) &&
        !(void 0 !== e.font && !/^(?:Caveat|Marck Script|DrawFont_[a-f0-9]{32})$/i.test(e.font)) &&
        pt(e.glyphs) &&
        (!e.lines || (x(e.step, 8, 200) && Array.isArray(e.lines) && e.lines.every(dt)));
}
function zt(e, t) {
  return (
    e &&
    j(e.id) &&
    e.bookId === t &&
    x(e.width, 1, 4e3) &&
    x(e.height, 1, 4e3) &&
    x(e.spacing, 8, 100) &&
    ["grid", "lines", "blank"].includes(e.paper) &&
    (!e.pdf || (j(e.pdf.attachment) && e.pdf.index >= 0 && Number.isSafeInteger(e.pdf.index)))
  );
}
function St(e) {
  I("draw" === e?.format && 1 === e.version, "Версия архива Draw не поддерживается.");
  const { book: t, subject: a, pages: r, objects: n, attachments: o, journal: i = [] } = e;
  I(
    t &&
      j(t.id) &&
      S(t.title, 120) &&
      $(t.color) &&
      _(t.created) &&
      _(t.updated) &&
      (!t.opened || _(t.opened)) &&
      (!t.deleted || _(t.deleted)) &&
      Number.isSafeInteger(t.revision) &&
      t.revision >= 0 &&
      (!t.subjectId || j(t.subjectId)),
  );
  a && I(j(a.id) && t.subjectId === a.id && S(a.title, 120) && $(a.color));
  I(Array.isArray(r) && r.length > 0 && r.every((e) => zt(e, t.id)));
  const s = new Set(r.map((e) => e.id));
  I(
    Array.isArray(t.pageIds) &&
      t.pageIds.length === r.length &&
      s.size === r.length &&
      new Set(t.pageIds).size === r.length &&
      t.pageIds.every((e) => s.has(e)),
  );
  I(
    Array.isArray(o) &&
      o.every(
        (e) =>
          e &&
          j(e.id) &&
          S(e.name, 255) &&
          supportedMedia(e.type) &&
          Number.isSafeInteger(e.size) &&
          e.size > 0,
      ),
  );
  const c = new Map(o.map((e) => [e.id, e.type])),
    l = (e) =>
      (!e.attachment || c.has(e.attachment)) &&
      (!e.fontAttachment ||
        (1 === e.layout ? c.get(e.fontAttachment) === GLYPH_ASSET_TYPE : c.has(e.fontAttachment)));
  I(c.size === o.length && (!t.cover || c.has(t.cover)) && r.every((e) => !e.pdf || c.has(e.pdf.attachment)));
  I(Array.isArray(n) && n.every((e) => jt(e) && e.bookId === t.id && s.has(e.pageId) && l(e)));
  I(new Set(n.map((e) => e.id)).size === n.length);
  I(
    Array.isArray(i) &&
      i.every(
        (e) =>
          e &&
          j(e.id) &&
          e.bookId === t.id &&
          _(e.at) &&
          S(e.operation, 150) &&
          (void 0 === e.notebook || S(e.notebook, 120)) &&
          (void 0 === e.subject || S(e.subject, 120)) &&
          (null == e.pageId || j(e.pageId)) &&
          x(e.revision, 0, t.revision) &&
          Array.isArray(e.changes) &&
          e.changes.every(
            (e) =>
              !!e &&
              ("objects" === e.store
                ? j(e.id) &&
                  [e.before, e.after].every(
                    (a) => null === a || (jt(a) && a.id === e.id && a.bookId === t.id && l(a)),
                  )
                : "pages" === e.store
                  ? j(e.id) &&
                    [e.before, e.after].every(
                      (a) =>
                        null === a || (zt(a, t.id) && a.id === e.id && (!a.pdf || c.has(a.pdf.attachment))),
                    )
                  : "book" === e.store &&
                    [e.before, e.after].every((t) =>
                      "pageIds" === e.id
                        ? Array.isArray(t) && t.length > 0 && new Set(t).size === t.length && t.every(j)
                        : "title" === e.id
                          ? S(t, 120)
                          : "color" === e.id
                            ? $(t)
                            : "deleted" === e.id
                              ? null === t || _(t)
                              : "subjectId" === e.id
                                ? null === t || j(t)
                                : "cover" === e.id
                                  ? null === t || c.has(t)
                                  : "paper" === e.id &&
                                    (null === t || ["grid", "lines", "blank"].includes(t)),
                    )),
          ),
      ),
  );
  I(new Set(i.map((e) => e.id)).size === i.length);
  const d = new Map(r.map((e) => [e.id, e]));
  let h = t.pageIds;
  for (const e of [...i].sort((e, t) => t.revision - e.revision)) {
    let t = false;
    for (const a of [...e.changes].reverse()) {
      "pages" === a.store && ((t = true), a.before ? d.set(a.id, a.before) : d.delete(a.id));
      "book" === a.store && "pageIds" === a.id && ((t = true), (h = a.before));
    }
    t && I(h.length === d.size && h.every((e) => d.has(e)));
  }
  return e;
}
export const toArchive = (e) => archiveTask("encode", e, void 0, () => encodeArchive(e));
export async function fromArchive(e, t) {
  throwIfAborted(t);
  const a = await ne(e, t);
  throwIfAborted(t);
  return a;
}
function ae(e) {
  return e.map(({ id: e, name: t, blob: a }) => ({ id: e, name: t, type: a.type, size: a.size }));
}
export async function encodeArchive(e) {
  for (const t of e.attachments) await checkAttachment(t);
  const t = ae(e.attachments),
    a = {
      format: "draw",
      version: 1,
      book: e.book,
      subject: e.subject,
      pages: e.pages,
      objects: e.objects,
      attachments: t,
      journal: e.journal ?? [],
    };
  St(a);
  return re("notebook.json", a, e.attachments);
}
async function re(e, t, a) {
  return writeZip(e, t, a);
}
async function ne(e, t) {
  const a = await oe(e, "notebook.json", St, t);
  for (const e of a.attachments) {
    throwIfAborted(t);
    try {
      await checkAttachment(e);
    } catch (t) {
      throw attachmentIssue("archive", a.book.id, e.id, e, t, {
        reader: "ZIP/Blob",
        integrity: "invalid-header",
      });
    }
  }
  return { ...a, journal: a.journal ?? [] };
}
async function oe(e, t, a, r) {
  checkFile(e);
  const n = await openZip(e, {
      allowed: (e) => e === t || "assets/" === e || (e.startsWith("assets/") && j(e.slice(7))),
      maxMetadata: X,
    }),
    o = await n.get(t, true);
  if (o) {
    const e = a(JSON.parse(await o.text()));
    I(n.entries.size - 1 - Number(n.entries.has("assets/")) === e.attachments.length);
    const t = [];
    let i = true;
    for (const a of e.attachments) {
      throwIfAborted(r);
      const o = "assets/" + a.id;
      I(n.entries.get(o)?.lengthOut === a.size);
      const s = await n.get(o, false, a.type);
      if (!s) {
        i = false;
        break;
      }
      t.push({ id: a.id, bookId: e.book.id, name: a.name, blob: s });
    }
    if (i) return { ...e, attachments: t };
  }
  I(e.size <= X, "Для этого архива требуется браузер с потоковой распаковкой ZIP.");
  const i = await loadJSZip(),
    s = await i.loadAsync(await e.arrayBuffer()),
    c = Object.values(s.files);
  I(
    c.filter((e) => e.dir).every((e) => "assets/" === e.name) &&
      c
        .filter((e) => !e.dir)
        .every(
          (e) =>
            e.unsafeOriginalName === e.name &&
            (e.name === t || (e.name.startsWith("assets/") && j(e.name.slice(7)))) &&
            x(e._data.uncompressedSize, 1, X),
        ),
    "Архив содержит неожиданные или небезопасные пути.",
  );
  I(
    c.reduce((e, t) => e + (t.dir ? 0 : t._data.uncompressedSize), 0) <= X,
    "Слишком большой распакованный архив.",
  );
  const l = s.file(t);
  I(l, "В архиве нет " + t + ".");
  const d = a(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await ht(l))));
  I(c.filter((e) => !e.dir && e.name !== t).length === d.attachments.length);
  const h = [];
  for (const e of d.attachments) {
    throwIfAborted(r);
    const t = s.file("assets/" + e.id);
    I(t && t._data.uncompressedSize === e.size);
    h.push({ id: e.id, bookId: d.book.id, name: e.name, blob: new Blob([await ht(t)], { type: e.type }) });
  }
  return { ...d, attachments: h };
}
const ie = Uint32Array.from({ length: 256 }, (e, t) => {
  for (let e = 0; e < 8; e++) t = 1 & t ? (t >>> 1) ^ 3988292384 : t >>> 1;
  return t >>> 0;
});
function ht(e) {
  const t = e._data.uncompressedSize,
    a = new Uint8Array(t),
    r = e.internalStream("uint8array");
  return new Promise((n, o) => {
    let i = 0,
      s = 4294967295;
    r.on("data", (e) => {
      if (i + e.length > t) {
        r.pause();
        return void o(new Error("Распакованный файл превышает заявленный размер."));
      }
      a.set(e, i);
      i += e.length;
      for (const t of e) s = (s >>> 8) ^ ie[255 & (s ^ t)];
    })
      .on("error", o)
      .on("end", () => {
        i !== t || (4294967295 ^ s) >>> 0 != e._data.crc32 >>> 0
          ? o(new Error("Проверка целостности архива .draw не пройдена."))
          : n(a);
      })
      .resume();
  });
}
export async function readWritingDocument(e) {
  if ((checkFile(e), /\.txt$/i.test(e.name))) {
    if (e.size > 33554432)
      throw new Error("Текст слишком велик для вставки за один раз. Разделите его на несколько файлов.");
    const t = await e.arrayBuffer();
    let a;
    if ("255,254" === new Uint8Array(t, 0, Math.min(2, t.byteLength)).join(","))
      a = new TextDecoder("utf-16le").decode(t);
    else if ("254,255" === new Uint8Array(t, 0, Math.min(2, t.byteLength)).join(","))
      a = new TextDecoder("utf-16be").decode(t);
    else
      try {
        a = new TextDecoder("utf-8", { fatal: true }).decode(t);
      } catch {
        a = new TextDecoder("windows-1251").decode(t);
      }
    return {
      blocks: a
        .replaceAll("\r\n", "\n")
        .replaceAll("\r", "\n")
        .split("\n")
        .map((e) => ({ type: "paragraph", runs: [{ text: e }] })),
      warnings: [],
    };
  }
  if (!/\.docx$/i.test(e.name)) throw new Error("Выберите файл DOCX или TXT.");
  const t = await loadJSZip(),
    a = await t.loadAsync(await e.arrayBuffer()),
    r = new Map();
  let n = 0;
  const o = async (e, t, o = false) => {
      if (r.has(e)) return r.get(e);
      const i = a.file(e);
      if (o && !i) return null;
      I(
        i && i.unsafeOriginalName === e && x(i._data.uncompressedSize, 1, t),
        "Документ Word повреждён или превышает доступный объём распаковки.",
      );
      n += i._data.uncompressedSize;
      I(n <= 100663296, "Документ Word содержит слишком много данных для распаковки в браузере.");
      const s = await ht(i);
      r.set(e, s);
      return s;
    },
    i = async (e, t = false) => {
      const a = await o(e, 16777216, t);
      if (!a) return null;
      const r = new TextDecoder("utf-8", { fatal: true }).decode(a);
      I(!/<!(?:DOCTYPE|ENTITY)\b/i.test(r), "Этот XML использует неподдерживаемые объявления.");
      const n = new DOMParser().parseFromString(r, "application/xml");
      I(!n.querySelector("parsererror"), "Повреждена структура документа Word.");
      return n;
    },
    s = (e, t) => [...(e?.children ?? [])].filter((e) => e.localName === t),
    c = (e, t) => [...(e?.getElementsByTagNameNS("*", t) ?? [])],
    l = (e, t) => [...(e?.attributes ?? [])].find((e) => e.localName === t)?.value,
    [d, h, p, g] = await Promise.all([
      i("word/document.xml"),
      i("word/_rels/document.xml.rels", true),
      i("word/numbering.xml", true),
      i("word/styles.xml", true),
    ]),
    f = (e, t) => s(e, t)[0],
    m = new Map(c(g, "style").map((e) => [l(e, "styleId"), e])),
    u = (e, t) => {
      const a = (t, a) => {
        const r = f(e, t);
        return r ? !["0", "false", "off", "none"].includes(l(r, "val")) : a;
      };
      return { bold: a("b", a("bCs", t.bold)), underline: a("u", t.underline) };
    },
    w = u(c(g, "rPrDefault").map((e) => f(e, "rPr"))[0], { bold: false, underline: false }),
    y = (e, t, a = new Set()) => {
      const r = m.get(e);
      return !r || a.has(e) || a.size >= 32
        ? t
        : (a.add(e), u(f(r, "rPr"), y(l(f(r, "basedOn"), "val"), t, a)));
    },
    b = new Map(
      c(h, "Relationship")
        .filter((e) => "External" !== l(e, "TargetMode"))
        .map((e) => [l(e, "Id"), l(e, "Target")]),
    ),
    v = new Map(c(p, "num").map((e) => [l(e, "numId"), l(f(e, "abstractNumId"), "val")])),
    A = new Map(
      c(p, "abstractNum").map((e) => [
        l(e, "abstractNumId"),
        new Map(s(e, "lvl").map((e) => [l(e, "ilvl"), l(f(e, "numFmt"), "val")])),
      ]),
    ),
    k = new Map(),
    j = [],
    P = [],
    M = new Map(),
    S = new Set(["hyperlink", "smartTag", "sdt", "sdtContent", "customXml", "ins", "moveTo", "fldSimple"]);
  function* E(e, t) {
    for (const a of e?.children ?? [])
      t.includes(a.localName)
        ? yield a
        : S.has(a.localName)
          ? yield* E(a, t)
          : "AlternateContent" === a.localName && (yield* E(f(a, "Choice") ?? f(a, "Fallback"), t));
  }
  const z = async (e) => {
      const t = b.get(l(e, "embed") ?? l(e, "id"));
      if (!t || !/^\/?(?:word\/)?media\/[\w .-]+$/i.test(t))
        return j.push("В документе есть изображение, которое нужно вставить отдельно."), null;
      const a = t.startsWith("media/") ? "word/" + t : t.replace(/^\//, "");
      if (!M.has(a)) {
        const e = a.split("/").at(-1),
          t = Pt[e.split(".").at(-1).toLowerCase()];
        try {
          if (!t) throw new Error();
          M.set(a, new File([await o(a, 50331648)], e, { type: "image/" + t }));
        } catch {
          return j.push("Вставьте изображение " + e + " отдельно."), null;
        }
      }
      return { type: "image", file: M.get(a) };
    },
    D = async (e) => {
      const t = f(e, "pPr"),
        a = l(f(t, "pStyle"), "val") ?? "",
        r = m.get(a),
        n = l(f(r, "name"), "val") ?? a,
        o =
          /^(?:heading|title|заголовок)\s*\d*$/i.test(n) ||
          !!(f(t, "outlineLvl") ?? f(f(r, "pPr"), "outlineLvl")),
        i = u(f(t, "rPr"), y(a, { ...w, bold: w.bold || o })),
        s = f(t, "numPr"),
        d = l(f(s, "numId"), "val"),
        h = l(f(s, "ilvl"), "val") ?? "0";
      let p = [];
      const g = [];
      if (d && "0" !== d) {
        const e = d + ":" + h,
          t = (k.get(e) ?? 0) + 1;
        k.set(e, t);
        p.push({
          text:
            "  ".repeat(Math.max(0, Math.min(8, Number(h) || 0))) +
            ("bullet" === A.get(v.get(d))?.get(h) ? "• " : t + ". "),
        });
      }
      const b = () => {
        p.length && (g.push({ type: "paragraph", runs: p, heading: o }), (p = []));
      };
      for (const t of E(e, ["r"])) {
        const e = f(t, "rPr"),
          a = u(e, y(l(f(e, "rStyle"), "val"), i));
        let r = "";
        const n = () => {
          r && (p.push({ text: r, ...a }), (r = ""));
        };
        for (const e of E(t, ["t", "br", "cr", "tab", "noBreakHyphen", "drawing", "pict", "object"]))
          if ("t" === e.localName) r += e.textContent;
          else if ("br" === e.localName || "cr" === e.localName) r += "\n";
          else if ("tab" === e.localName) r += "\t";
          else if ("noBreakHyphen" === e.localName) r += "‑";
          else
            for (const t of [...c(e, "blip"), ...c(e, "imagedata")]) {
              const e = await z(t);
              e && (n(), b(), g.push(e));
            }
        n();
      }
      b();
      return g.length ? g : [{ type: "paragraph", runs: [], heading: o }];
    },
    N = async (e, t = 0) => {
      if (t > 12) throw new Error("Документ Word содержит слишком глубоко вложенные таблицы.");
      const a = [];
      let r = [];
      const n = [...E(e, ["tr"])];
      let o = s(f(e, "tblGrid"), "gridCol").length;
      for (const e of n) {
        let t = 0;
        for (const a of E(e, ["tc"])) {
          const e = Number(l(f(f(a, "tcPr"), "gridSpan"), "val")) || 1;
          t += Math.min(100, Math.max(1, e));
        }
        o = Math.max(o, t);
      }
      if (!o) return a;
      const i = !!f(f(n[0], "trPr"), "tblHeader"),
        c = () => {
          r.length && a.push({ type: "table", rows: r, repeatHeader: i });
          r = [];
        };
      for (const e of n) {
        const n = [],
          i = [];
        for (const a of E(e, ["tc"])) {
          const e = [];
          let r = false;
          for (const n of E(a, ["p", "tbl"]))
            if ("tbl" !== n.localName) {
              r && e.push({ text: "\n" });
              r = true;
              for (const t of await D(n)) "paragraph" === t.type ? e.push(...t.runs) : i.push(t);
            } else i.push(...(await N(n, t + 1)));
          n.push(e);
          const o = Number(l(f(f(a, "tcPr"), "gridSpan"), "val")) || 1;
          for (let e = 1; e < Math.min(100, o); e++) n.push([]);
        }
        for (; n.length < o; ) n.push([]);
        r.push(n);
        i.length && (c(), a.push(...i));
      }
      c();
      return a;
    };
  for (const e of E(c(d, "body")[0], ["p", "tbl"])) {
    const t = "p" === e.localName ? await D(e) : await N(e);
    for (const e of t) P.push(e);
  }
  return { blocks: P, warnings: [...new Set(j)] };
}
export function forkBundle(e, t, { keepHistory: a = false, id: r } = {}) {
  const n = new Map(r ? [[e.book.id, r]] : []),
    o = (e) => (n.has(e) || n.set(e, uuid()), n.get(e)),
    i = {
      ...e.book,
      id: o(e.book.id),
      title: t,
      deleted: null,
      opened: null,
      created: now(),
      updated: now(),
      pageIds: e.book.pageIds.map(o),
      cover: e.book.cover ? o(e.book.cover) : null,
    },
    s = (e) => ({
      ...e,
      id: o(e.id),
      bookId: i.id,
      pdf: e.pdf ? { ...e.pdf, attachment: o(e.pdf.attachment) } : null,
    }),
    c = (e) => ({
      ...e,
      id: o(e.id),
      bookId: i.id,
      pageId: o(e.pageId),
      attachment: e.attachment ? o(e.attachment) : void 0,
      fontAttachment: e.fontAttachment ? o(e.fontAttachment) : void 0,
      font: e.fontAttachment && 1 !== e.layout ? "Caveat" : e.font,
    }),
    l = (e, t) =>
      null === e
        ? null
        : "pages" === t.store
          ? s(e)
          : "objects" === t.store
            ? c(e)
            : "pageIds" === t.id
              ? e.map(o)
              : "cover" === t.id
                ? o(e)
                : e;
  return {
    book: i,
    subject: e.subject,
    pages: e.pages.map(s),
    objects: e.objects.map(c),
    attachments: e.attachments.map((e) => ({ ...e, id: o(e.id), bookId: i.id })),
    journal: a
      ? e.journal.map((e) => ({
          ...e,
          id: o(e.id),
          bookId: i.id,
          pageId: e.pageId ? o(e.pageId) : null,
          ...(e.mergedFrom ? { mergedFrom: e.mergedFrom.map(o) } : {}),
          changes: e.changes.map((e) => ({
            ...e,
            id: "book" === e.store ? e.id : o(e.id),
            before: l(e.before, e),
            after: l(e.after, e),
          })),
        }))
      : [],
  };
}
function exportPages(bundle, mode = "all", selection) {
  const ids = bundle.book.pageIds;
  const pages = new Map(bundle.pages.map((page) => [page.id, page]));
  const byPage = new Map();
  const flags = [];
  for (const object of bundle.objects) {
    if (mode === "section" && object.type === "flag") flags.push(object);
    if (mode === "page" && selection !== object.pageId) continue;
    if (mode === "selected" && !selection.has(object.pageId)) continue;
    if (!byPage.has(object.pageId)) byPage.set(object.pageId, []);
    byPage.get(object.pageId).push(object);
  }

  let start,
    end,
    first = 0,
    last = ids.length - 1;
  if (mode === "section") {
    const ordered = orderedFlags(ids, flags);
    const index = ordered.findIndex((flag) => flag.id === selection);
    if (index < 0) throw new Error("Раздел не найден.");
    start = ordered[index];
    end = ordered[index + 1];
    first = ids.indexOf(start.pageId);
    if (end) last = ids.indexOf(end.pageId);
  }
  const result = [];
  for (let index = first; index <= last; index++) {
    const id = ids[index];
    if ((mode === "selected" && !selection.has(id)) || (mode === "page" && selection !== id)) continue;
    const page = pages.get(id);
    const top = start?.pageId === id ? Math.max(0, Math.min(page.height - 1, start.y)) : 0;
    const bottom = end?.pageId === id ? Math.max(0, Math.min(page.height, end.y)) : page.height;
    if (bottom <= top) continue;
    const objects = (byPage.get(id) ?? []).filter((object) => {
      if (object.type === "flag" && end && object.id === end.id) return false;
      const area = bounds(object);
      return area.maxY >= top && area.minY <= bottom;
    });
    objects.sort((left, right) => left.order - right.order);
    result.push({ page, objects, index, top, bottom });
  }
  return result;
}
async function renderPageCanvas(e, t, a, r = false, n = 2300, idle) {
  const { page: o, objects: i, top: s, bottom: c } = e,
    l = Math.min(1.65, n / Math.max(o.width, c - s)),
    d = document.createElement("canvas"),
    h = await t.page(r ? { ...o, pdf: null } : o, i);
  try {
    d.width = Math.ceil(o.width * l);
    d.height = Math.ceil((c - s) * l);
    const e = d.getContext("2d");
    e.scale(l, l);
    e.translate(0, -s);
    const t = { ...h, flags: a };
    if (r) {
      const { drawObject: a } = await import("../engine/render.js?v=126");
      for (const r of i) a(e, r, t);
    } else if (idle) {
      await idle();
      await renderIdlePage(e, o, i, t, idle);
    } else canvasPage(e, o, i, t);
    return d;
  } catch (e) {
    d.width = d.height = 1;
    throw e;
  } finally {
    h.release();
  }
}
async function exportSignature(e, t, pages) {
  const n = new TextEncoder(),
    o = async (e) => {
      const t = await crypto.subtle.digest("SHA-256", n.encode(JSON.stringify(e)));
      return Array.from(new Uint8Array(t), (e) => e.toString(16).padStart(2, "0")).join("");
    },
    i = new Map(e.attachments.map((e) => [e.id, e.sha256 ?? e.id])),
    s = Object.entries(t ?? {}).sort(([e], [t]) => e.localeCompare(t)),
    c = new Map();
  for (const { page: t, objects: n, top: l, bottom: d } of pages) {
    const a = [t.pdf?.attachment, ...n.flatMap((e) => [e.attachment, e.fontAttachment])],
      r = await o([t, n, l, d, s, a.map((e) => i.get(e))]);
    c.set(t.id, e.book.id + ":" + t.id + ":" + r);
  }
  return { signature: await o([...c.values()]), key: (e) => c.get(e.id) };
}
function cacheRaster(e, t, a) {
  if (!e) return;
  e.set(t, a);
  const r = (e) => (e.blob ?? e).size;
  let n = [...e.values()].reduce((e, t) => e + r(t), 0);
  for (const [t, a] of e) {
    if (n <= 25165824 && e.size <= 64) break;
    e.delete(t);
    n -= r(a);
  }
}
// Изображения уже сжаты браузером. Blob передаётся в Worker без копирования
// массивов точек. Метки привязывают PDF к исходной версии архива.
export async function buildPagePdf({ pages, backup }) {
  const { PDFDocument, PDFName, PDFString } = await loadPdfLib();
  const pdf = await PDFDocument.create();
  if (backup) {
    pdf.catalog.set(PDFName.of("SPDrawStamp"), PDFString.of(backup.stamp));
    pdf.catalog.set(PDFName.of("SPDrawArchive"), PDFString.of(backup.sha256));
  }
  for await (const { width, height, image } of pages) {
    const page = pdf.addPage([width, height]);
    page.drawImage(await pdf.embedPng(await image.arrayBuffer()), { x: 0, y: 0, width, height });
  }
  return new Blob([await pdf.save(backup ? { useObjectStreams: false } : undefined)], {
    type: "application/pdf",
  });
}

export async function exportBackupPdf(e, t, { stamp: a, sha256: r }, idle) {
  I(
    e.book.stamp === a && /^[a-f0-9-]{36}$/.test(a) && /^[a-f0-9]{64}$/.test(r),
    "Версия PDF не соответствует архиву Draw.",
  );
  await idle?.();
  const { blob: n } = await exportFiles(e, "pdf", "all", null, t, { backup: { stamp: a, sha256: r }, idle });
  await idle?.();
  const o = new Map(e.pages.map((e) => [e.id, e])),
    i = await rt(n, { strict: true, beforePage: idle });
  try {
    await idle?.();
    await validatePdfPages(
      i,
      e.book.pageIds.map((e) => o.get(e)),
    );
  } finally {
    await i.destroy();
  }
  return n;
}
export function drawSelection(bundle, mode, selection) {
  if (mode === "all") {
    if (!bundle.book.pageIds.length) throw new Error("В тетради нет страниц.");
    return bundle;
  }
  const items = exportPages(bundle, mode, selection);
  if (!items.length) throw new Error("В выбранном диапазоне нет страниц.");
  const pages = items.map((item) => item.page);
  const objects = items.flatMap((item) => item.objects);
  const book = { ...bundle.book, pageIds: pages.map((page) => page.id) };
  const used = attachmentIds(book, pages, objects);
  const attachments = bundle.attachments.filter((file) => used.has(file.id));
  return { ...bundle, book, pages, objects, attachments, journal: [] };
}

export async function exportStoredDraw(owner, book, mode, selection) {
  if (!owner || !book?.stamp) return null;
  const blob = await archiveTask(
    "stored-draw",
    {
      owner,
      id: book.id,
      stamp: book.stamp,
      mode,
      selection,
    },
    undefined,
    () => null,
  );
  return blob ? { blob, ext: "draw" } : null;
}

export async function exportFiles(e, t, a, r, n, o = {}) {
  if (t === "draw") return { blob: await toArchive(drawSelection(e, a, r)), ext: "draw" };
  const pages = exportPages(e, a, r);
  if (t === "pdf" && o.documents) {
    const i = await exportSignature(e, n, pages),
      s = o.documents.get(i.signature);
    if (s) return s;
    const c = await renderExport(e, t, pages, n, { cache: o.cache, key: i.key });
    c.blob.size <= 10485760 && (o.documents.clear(), o.documents.set(i.signature, c));
    return c;
  }
  return renderExport(e, t, pages, n, o);
}

async function renderExport(e, t, i, n, o) {
  if (!i.length) throw new Error("В выбранном диапазоне нет страниц.");
  const s = new Media(e.attachments);
  try {
    if ("png" === t && 1 === i.length) {
      const e = await renderPageCanvas(i[0], s, n);
      try {
        return { blob: await canvasBlob(e), ext: "png" };
      } finally {
        e.width = e.height = 1;
      }
    }
    if ("png" === t)
      return {
        blob: await writeZipEntries(
          (async function* () {
            for (const e of i) {
              const t = await renderPageCanvas(e, s, n);
              try {
                yield ["Страница_" + (e.index + 1) + ".png", await canvasBlob(t)];
              } finally {
                t.width = t.height = 1;
              }
            }
          })(),
        ),
        ext: "zip",
      };
    const a = i[0].page.pdf?.attachment;
    if (
      !o.backup &&
      a &&
      i.length === e.pages.length &&
      i.every(
        (e, t) =>
          e.page.pdf?.attachment === a &&
          e.page.pdf.index === t &&
          !e.objects.length &&
          0 === e.top &&
          e.bottom === e.page.height,
      )
    ) {
      const e = s.attachments.get(a)?.blob;
      if (e) {
        let t;
        try {
          t = await rt(e);
        } catch (e) {
          throw attachmentIssue("pdf", s.attachments.get(a)?.bookId, a, s.attachments.get(a), e, {
            reader: "PDF.js/Blob",
          });
        }
        try {
          if (t.numPages === i.length) return { blob: e, ext: "pdf" };
        } finally {
          await t.destroy();
        }
      }
    }
    const raster =
      4 *
        i.reduce((size, { page, top, bottom }) => {
          const height = bottom - top;
          const scale = Math.min(1.65, 2300 / Math.max(page.width, height));
          return size + page.width * height * scale * scale;
        }, 0) >
      (o.backup ? 100663296 : X);
    const rasterKey = ({ page, top, bottom }) =>
      o.key && o.key(page) + ":" + top + ":" + bottom + (raster ? ":jpeg:1600" : ":png:2300:false");
    // У рукописных листов нет зависимости от шрифтов документа или PDF.js.
    // Держим в Worker только текущую страницу, даже у больших тетрадей.
    if (
      typeof OffscreenCanvas === "function" &&
      typeof OffscreenCanvas.prototype.convertToBlob === "function" &&
      i.every(
        ({ page, objects }) =>
          !page.pdf && objects.every((item) => item.type === "stroke" || item.type === "shape"),
      )
    ) {
      await o.idle?.();
      const pages = i.map((item) => {
        const { page, top, bottom, objects } = item;
        const key = rasterKey(item);
        return { page, top, bottom, count: objects.length, key, cached: key && o.cache?.get(key) };
      });
      const blob = await archiveTask("ink-pdf", { pages, backup: o.backup, raster }, undefined, () => null, {
        idle: o.idle,
        pageObjects: (index) => i[index].objects,
        onRaster: (key, image) => cacheRaster(o.cache, key, image),
      });
      if (blob) return { blob, ext: "pdf" };
    }
    if (raster) {
      const { rasterPDF: e } = await import("./raster-pdf.js?v=119");
      return {
        blob: await e(
          i,
          async (e) => {
            await o.idle?.();
            const t = rasterKey(e),
              a = o.cache?.get(t);
            if (a) return a;
            const r = await renderPageCanvas(e, s, n, false, 1600, o.idle);
            try {
              const e = { blob: await canvasBlob(r, "image/jpeg", 0.94), width: r.width, height: r.height };
              cacheRaster(o.cache, t, e);
              return e;
            } finally {
              r.width = r.height = 1;
            }
          },
          o.backup,
        ),
        ext: "pdf",
      };
    }
    if (o.backup || !i.some((item) => item.page.pdf)) {
      const pages = [];
      for (const item of i) {
        await o.idle?.();
        const key = rasterKey(item);
        let image = o.cache?.get(key);
        if (!image) {
          const canvas = await renderPageCanvas(item, s, n, false, 2300, o.idle);
          try {
            image = await canvasBlob(canvas);
            cacheRaster(o.cache, key, image);
          } finally {
            canvas.width = canvas.height = 1;
          }
        }
        pages.push({ width: item.page.width, height: item.bottom - item.top, image });
      }
      const payload = { pages, backup: o.backup };
      await o.idle?.();
      const blob = await archiveTask("pdf", payload, undefined, async () => {
        await o.idle?.();
        return buildPagePdf(payload);
      });
      return { blob, ext: "pdf" };
    }
    const { PDFDocument: r } = await loadPdfLib(),
      d = await r.create(),
      h = new Map();
    for (const e of i) {
      const { page: t, top: a, bottom: i } = e;
      let c;
      if (!o.backup && t.pdf && 0 === a && i === t.height) {
        const { attachment: e, index: a } = t.pdf;
        if (!h.has(e)) {
          h.clear();
          try {
            const t = s.attachments.get(e)?.blob;
            h.set(e, t?.size <= 33554432 ? await r.load(await readRange(t)) : null);
          } catch {
            h.set(e, null);
          }
        }
        const n = h.get(e);
        n && 0 === n.getPage(a).getRotation().angle && (([c] = await d.copyPages(n, [a])), d.addPage(c));
      }
      const l = o.key?.(t) + ":" + a + ":" + i + ":png:2300:" + !!c;
      let p = o.cache?.get(l);
      if (!p) {
        const t = await renderPageCanvas(e, s, n, !!c);
        try {
          p = await canvasBlob(t);
        } finally {
          t.width = t.height = 1;
        }
        cacheRaster(o.cache, l, p);
      }
      c || (c = d.addPage([t.width, i - a]));
      const { width: g, height: f } = c.getSize(),
        m = await d.embedPng(await p.arrayBuffer());
      c.drawImage(m, { x: 0, y: 0, width: g, height: f });
    }
    return {
      blob: new Blob([await d.save()], {
        type: "application/pdf",
      }),
      ext: "pdf",
    };
  } finally {
    s.destroy();
  }
}
