import { attachmentIssue, readRange } from "../core/binary.js?v=6";
import { uuid, now, inverse, localDay } from "../core/model.js?v=121";
import { packInk, packRevision, unpackHistory, unpackInk, checkpointHistory } from "./ink.js?v=119";
export const handwritingId = "00000000-0000-4000-8000-000000000001";

const bookFields = new Set(["pageIds", "title", "subjectId", "cover", "deleted", "color", "paper"]);
const changeStores = new Set(["pages", "objects", "attachments"]);
const writeBackupKey = (bookId) => "pending-ink:" + bookId;
// Составные ключи изолированы от строковых настроек. Удаляем все порции
// вместе с указателем в той же транзакции.
const writeParts = (key) => IDBKeyRange.bound([key, 0], [key, []]);
function removeBackup(settings, key) {
  settings.delete(key);
  settings.delete(writeParts(key));
}
export function attachmentIds(book, pages, objects) {
  const ids = new Set([book.cover]);
  for (const page of pages) ids.add(page.pdf?.attachment);
  for (const object of objects) {
    ids.add(object.attachment);
    ids.add(object.fontAttachment);
  }
  ids.delete(null);
  ids.delete(undefined);
  return ids;
}

// При одновременных запросах одной ревизии выдаём независимые данные.
// Копирование целого массива рукописных точек за один вызов блокирует ввод.
async function copySnapshot({ objects, journal, ...metadata }) {
  const copy = { ...structuredClone(metadata), objects: [], journal: [] };
  let start = performance.now();
  for (const [source, target, step] of [
    [objects, copy.objects, 128],
    [journal, copy.journal, 32],
  ]) {
    for (let offset = 0; offset < source.length; offset += step) {
      target.push(...structuredClone(source.slice(offset, offset + step)));
      if (performance.now() - start > 4) {
        if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
        else await new Promise((resolve) => setTimeout(resolve, 0));
        start = performance.now();
      }
    }
  }
  return copy;
}

const validId = (id) => typeof id === "string" && id.length > 0;

function validBackupChange(change, bookId) {
  if (!validId(change?.id) || (change.before === null && change.after === null)) return false;
  const { store, id, before, after } = change;
  if (store === "book") {
    return (
      !!bookFields.has(id) &&
      [before, after].every(
        id === "pageIds"
          ? (ids) =>
              Array.isArray(ids) && ids.length > 0 && ids.every(validId) && new Set(ids).size === ids.length
          : (value) => value === null || typeof value === "string",
      )
    );
  }
  return (
    changeStores.has(store) &&
    [before, after].every(
      (item) =>
        item === null ||
        (item?.id === id && item.bookId === bookId && (store !== "objects" || validId(item.pageId))),
    )
  );
}

function validWriteBackup(backup, bookId) {
  const { stamp, token, writes } = backup;
  if (!validId(stamp) || !validId(token) || !Array.isArray(writes)) return false;
  const first = writes?.[0]?.revision;
  if (!Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(first + writes.length)) return false;
  const stamps = new Set([stamp]);
  for (const [index, write] of writes.entries()) {
    if (
      write?.revision !== first + index ||
      typeof write.operation !== "string" ||
      !["edit", "undo", "redo"].includes(write.meta?.action) ||
      (write.meta.pageId !== null && !validId(write.meta.pageId)) ||
      !Array.isArray(write.changes) ||
      !write.changes.length
    )
      return false;
    if (backup.owner || write.stamp !== undefined) {
      if (!validId(write.stamp) || stamps.has(write.stamp)) return false;
      stamps.add(write.stamp);
    }
    for (const change of write.changes) if (!validBackupChange(change, bookId)) return false;
  }
  return true;
}

const stores = {
    subjects: [],
    notebooks: [],
    pages: ["bookId"],
    objects: ["pageId", "bookId"],
    attachments: ["bookId", "assetKey"],
    assets: [],
    covers: [],
    settings: [],
    journal: ["bookId"],
    queue: [],
    sync: [],
    styles: ["signature"],
  },
  requestResult = (t) =>
    new Promise((e, s) => {
      t.onsuccess = () => e(t.result);
      t.onerror = () => s(t.error);
    }),
  transactionComplete = (t) =>
    new Promise((e, s) => {
      t.oncomplete = e;
      t.onabort = () => s(t.error ?? new Error("Транзакция прервана"));
      t.onerror = () => s(t.error ?? new Error("Ошибка хранилища"));
    }),
  attachmentHashes = new WeakMap(),
  hexDigest = (t) => Array.from(new Uint8Array(t), (t) => t.toString(16).padStart(2, "0")).join("");
export function attachmentHash(t, { force: e = false } = {}) {
  if (!e && attachmentHashes.has(t)) return attachmentHashes.get(t);
  const s = (async () => {
    if (t.size <= 8388608) return hexDigest(await crypto.subtle.digest("SHA-256", await readRange(t)));
    const e = [];
    for (let s = 0; s < t.size; s += 8388608)
      e.push(await crypto.subtle.digest("SHA-256", await readRange(t, s, Math.min(t.size, s + 8388608))));
    return (
      "chunks:" +
      t.size +
      ":" +
      hexDigest(await crypto.subtle.digest("SHA-256", await new Blob(e).arrayBuffer()))
    );
  })().catch((e) => {
    attachmentHashes.delete(t);
    throw e;
  });
  attachmentHashes.set(t, s);
  return s;
}
export async function verifyAttachment(t, e, s = t?.id, a = false) {
  try {
    if (!t?.blob?.size || (void 0 !== t.size && t.size !== t.blob.size))
      throw new Error("Вложение отсутствует или имеет неверный размер.");
    const e = await attachmentHash(t.blob, { force: a });
    if (t.sha256 && e !== t.sha256) throw new Error("Контрольная сумма вложения не совпадает.");
    return e;
  } catch (a) {
    throw attachmentIssue("storage", e, s, t, a, { integrity: "failed", reader: "IndexedDB/Blob" });
  }
}
const partKey = (t, e) => t + ":part:" + e,
  partSize = 4194304;
async function deleteAsset(t, e) {
  const s = await requestResult(t.get(e));
  for (let a = 0; a < (s?.partCount ?? 0); a++) t.delete(partKey(e, a));
  t.delete(e);
}
async function writeAttachment(t, e, s = false, a) {
  const { blob: o, sha256: n, assetKey: r, segmented: c, ...d } = e,
    l = t("attachments"),
    u = t("assets"),
    b = s ? null : await requestResult(l.get(e.id));
  if (!a?.has(n)) {
    const e = await requestResult(u.get(n)),
      s = c ? Math.ceil(o.size / partSize) : 0;
    for (let e = 0; e < s; e++) {
      const s = e * partSize,
        a = await readRange(o, s, Math.min(s + partSize, o.size));
      await t.inTransaction(() => requestResult(u.put({ id: partKey(n, e), bytes: a })));
    }
    await requestResult(u.put(s ? { id: n, partCount: s, type: o.type } : { id: n, blob: o }));
    for (let t = s; t < (e?.partCount ?? 0); t++) u.delete(partKey(n, t));
    a?.add(n);
  }
  const p = { ...d, assetKey: n, mime: o.type, sha256: n };
  await requestResult(s ? l.add(p) : l.put(p));
  b?.assetKey && b.assetKey !== n && (await releaseAssets(t, [b.assetKey]));
}
async function readAsset(t, e) {
  const s = await requestResult(t.get(e));
  if (!s?.partCount) return s?.blob;
  const a = [];
  for (let o = 0; o < s.partCount; o++) {
    const s = (await requestResult(t.get(partKey(e, o))))?.bytes;
    if (!(s instanceof ArrayBuffer)) return null;
    a.push(new Blob([s]));
  }
  return new Blob(a, { type: s.type });
}
async function readAttachments(t, e) {
  const s = new Set(e.map((t) => t.assetKey).filter(Boolean)),
    a = t("assets"),
    o = new Map();
  for (const t of s) o.set(t, await readAsset(a, t));
  return e.map(({ assetKey: t, mime: e, ...s }) => {
    if (!t) return s;
    const a = o.get(t),
      n = a instanceof Blob && a.type !== e && e ? a.slice(0, a.size, e) : a;
    return { ...s, blob: n ?? null, mime: e, sha256: t };
  });
}
async function releaseAssets(t, e) {
  for (const s of new Set(e.filter(Boolean)))
    (await requestResult(t("attachments").index("assetKey").count(s))) || (await deleteAsset(t("assets"), s));
}
export class Store {
  async open(t, e = false) {
    this.owner = t;
    const s = indexedDB.open("studpulse-draw-v1:" + t, 3);
    s.onupgradeneeded = () => {
      if (e) return s.transaction.abort();
      for (const [t, e] of Object.entries(stores)) {
        if (s.result.objectStoreNames.contains(t)) {
          if ("attachments" === t) {
            const e = s.transaction.objectStore(t);
            e.indexNames.contains("assetKey") || e.createIndex("assetKey", "assetKey");
          }
          continue;
        }
        const a = s.result.createObjectStore(t, { keyPath: "id", autoIncrement: "styles" === t });
        for (const t of e) a.createIndex(t, t, { unique: "signature" === t });
        "objects" === t && a.createIndex("bookType", ["bookId", "type"]);
      }
    };
    this.db = await requestResult(s);
    this.db.onversionchange = () => this.db.close();
    return this;
  }
  async canStoreBlob() {
    const t = "studpulse-draw-blob-probe:" + uuid(),
      e = indexedDB.open(t, 1);
    e.onupgradeneeded = () => e.result.createObjectStore("probe");
    let s,
      a,
      o = false;
    const n = new Promise((t, e) => {
        a = setTimeout(
          () => e(new DOMException("Проверка Blob заняла слишком много времени.", "TimeoutError")),
          3500,
        );
      }),
      r = requestResult(e).then(async (t) => {
        if (o) return t.close(), false;
        s = t;
        const e = s.transaction("probe", "readwrite"),
          a = transactionComplete(e);
        a.catch(() => {});
        e.objectStore("probe").put(new Blob([Uint8Array.of(42)]), "blob");
        await a;
        const n = s.transaction("probe", "readonly"),
          r = await requestResult(n.objectStore("probe").get("blob"));
        return 1 === r?.size && 42 === new Uint8Array(await readRange(r))[0];
      });
    try {
      return await Promise.race([r, n]);
    } catch (t) {
      if ("QuotaExceededError" === t.name) throw t;
      return (
        console.warn("Draw IndexedDB Blob fallback", { stage: "storage-probe", errorType: t.name }), false
      );
    } finally {
      o = true;
      clearTimeout(a);
      s?.close();
      indexedDB.deleteDatabase(t);
    }
  }
  async prepareAsset(t) {
    const e = await verifyAttachment(t, t?.bookId);
    this.blobSupport ??= this.canStoreBlob();
    try {
      return { ...t, sha256: e, size: t.blob.size, segmented: !(await this.blobSupport) };
    } catch (t) {
      this.blobSupport = null;
      throw "QuotaExceededError" === t?.name ? await this.quotaError(t) : t;
    }
  }
  async quotaError(t) {
    const e = this.db;
    try {
      const t = e.transaction("settings", "readwrite"),
        s = transactionComplete(t);
      t.objectStore("settings").delete(IDBKeyRange.bound("server-blocks:", "server-blocks:￿"));
      await s;
    } catch {}
    const s = new Error("Хранилище заполнено. Освободите место или экспортируйте тетрадь перед закрытием.", {
      cause: t,
    });
    try {
      const t = await navigator.storage?.estimate?.();
      Number.isFinite(t?.quota) &&
        Number.isFinite(t?.usage) &&
        (s.availableBytesEstimate = Math.max(0, t.quota - t.usage));
    } catch {}
    return s;
  }
  async transaction(t, e, s, a = "readwrite" === e && t.includes("assets")) {
    if (e === "readwrite") this.reading?.clear();
    let o;
    try {
      o = this.db.transaction(t, e, "readwrite" === e ? { durability: "strict" } : void 0);
    } catch {
      o = this.db.transaction(t, e);
    }
    const n = transactionComplete(o);
    n.catch(() => {});
    const r = (t) => o.objectStore(t);
    let i,
      c = true;
    r.inTransaction = (t) =>
      new Promise((e, s) => {
        i = () => {
          try {
            e(t());
          } catch (t) {
            s(t);
          }
        };
        n.catch(s);
      });
    const d = r(t[0]),
      l = () => {
        const t = i;
        i = null;
        t?.();
        c && (d.getKey("__studpulse_transaction__").onsuccess = l);
      };
    try {
      a && l();
      const t = await s(r);
      c = false;
      await n;
      return t;
    } catch (t) {
      c = false;
      try {
        o.abort();
      } catch {}
      throw "QuotaExceededError" === t?.name ? (await n.catch(() => {}), await this.quotaError(t)) : t;
    }
  }
  get(t, e) {
    return this.transaction(
      "objects" === t ? [t, "styles"] : "attachments" === t ? [t, "assets"] : [t],
      "readonly",
      async (s) => {
        const a = await requestResult(s(t).get(e));
        return a && "objects" === t
          ? (await this.readObjects([a], s("styles")))[0]
          : a && "attachments" === t
            ? (await readAttachments(s, [a]))[0]
            : a;
      },
    );
  }
  all(t) {
    return this.readRecords(t, (t) => t.getAll());
  }
  by(t, e, s) {
    return this.readRecords(t, (t) => t.index(e).getAll(s));
  }
  readRecords(t, e) {
    return this.transaction(
      "objects" === t ? [t, "styles"] : "attachments" === t ? [t, "assets"] : [t],
      "readonly",
      async (s) => {
        const a = await requestResult(e(s(t)));
        return "objects" === t
          ? this.readObjects(a, s("styles"))
          : "attachments" === t
            ? readAttachments(s, a)
            : a;
      },
    );
  }
  async put(t, e) {
    if ("attachments" === t) {
      const t = await this.prepareAsset(e);
      return this.transaction(["attachments", "assets"], "readwrite", (e) => writeAttachment(e, t));
    }
    return this.transaction([t], "readwrite", (s) => requestResult(s(t).put(e)));
  }
  remove(t, e) {
    return "attachments" === t
      ? this.transaction(["attachments", "assets"], "readwrite", async (t) => {
          const s = await requestResult(t("attachments").get(e));
          t("attachments").delete(e);
          await releaseAssets(t, [s?.assetKey]);
        })
      : this.transaction([t], "readwrite", (s) => requestResult(s(t).delete(e)));
  }
  writeObject(styles, object, styleIds) {
    const packed = packInk(object);
    if (!packed.ink) return packed;
    const { style, ...record } = packed;
    const signature = JSON.stringify(style);
    if (styleIds.has(signature)) {
      record.styleId = styleIds.get(signature);
      return record;
    }
    return this.resolveStyle(styles, record, signature, style, styleIds);
  }

  async resolveStyle(styles, record, signature, style, styleIds) {
    const existing = await requestResult(styles.index("signature").getKey(signature));
    record.styleId = existing ?? (await requestResult(styles.add({ signature, style })));
    styleIds.set(signature, record.styleId);
    return record;
  }

  async readStyles(records, styles) {
    const byId = new Map();
    for (const object of records) {
      if (object.styleId) byId.set(object.styleId, null);
    }
    await Promise.all(
      Array.from(byId.keys(), async (id) => {
        byId.set(id, (await requestResult(styles.get(id)))?.style);
      }),
    );
    return byId;
  }

  unpackObjects(records, styles) {
    return records.map((record) => {
      if (!record.styleId) return unpackInk(record);
      const { styleId, ...object } = record;
      object.style = styles.get(styleId);
      return unpackInk(object);
    });
  }

  async readObjects(records, styles) {
    return this.unpackObjects(records, await this.readStyles(records, styles));
  }

  async catalogRecords() {
    const [t, e] = await Promise.all([this.all("subjects"), this.get("settings", "glyph-profile")]);
    return [
      ...t.map(({ id: t, stamp: e, base: s, title: a, color: o, deleted: n, seeded: r }) => ({
        kind: "subject",
        id: t,
        stamp: e,
        base: s,
        data: { title: a, color: o, deleted: n, seeded: r },
      })),
      ...(e
        ? [
            {
              kind: "handwriting",
              id: handwritingId,
              stamp: e.stamp,
              base: e.base,
              baseData: e.baseData,
              data: { title: e.title ?? "Мой почерк", glyphs: e.glyphs ?? {} },
            },
          ]
        : []),
    ];
  }
  async writeCatalog(t, e) {
    const s = "subject" === t.kind,
      a = s ? "subjects" : "settings",
      o = s ? t.id : "glyph-profile";
    return this.transaction([a], "readwrite", async (n) => {
      const r = n(a),
        c = await requestResult(r.get(o));
      if (void 0 !== e && (c?.stamp ?? null) !== e) return false;
      const d = t.stamp ?? uuid(),
        l = t.base ?? c?.base ?? "",
        u = s ? {} : { baseData: l === d ? t.data : (t.baseData ?? c?.baseData) };
      return await requestResult(r.put({ id: o, ...t.data, ...u, stamp: d, base: l })), true;
    });
  }
  saveSubject({ id: t, title: e, color: s, deleted: a, seeded: o }) {
    return this.writeCatalog({ kind: "subject", id: t, data: { title: e, color: s, deleted: a, seeded: o } });
  }
  // Совпадающие чтения в одном такте используют одну транзакцию. Перед
  // выдачей результатов каждому потребителю даём собственные изменяемые данные.
  bundle(id, options = {}) {
    if (Object.keys(options).length || typeof structuredClone !== "function")
      return this.readBundle(id, options);
    const existing = this.reading?.get(id);
    if (existing) {
      existing.copies.push(null);
      return existing.result.then(() => existing.copies.pop());
    }
    const batch = { copies: [] };
    batch.result = this.readBundle(id, options).then(async (snapshot) => {
      // Копируем до вызова первого потребителя. Объекты редактора изменяемы.
      for (let index = 0; index < batch.copies.length; index++)
        batch.copies[index] = await copySnapshot(snapshot);
      return snapshot;
    });
    (this.reading ??= new Map()).set(id, batch);
    queueMicrotask(() => {
      if (this.reading.get(id) === batch) this.reading.delete(id);
    });
    return batch.result;
  }

  async readBundle(id, { expected, unchangedSince, historyOnly = false, includeJournal = true, pageIds }) {
    const stores = ["notebooks", "objects", "styles"];
    if (includeJournal) stores.push("journal");
    if (!historyOnly) stores.push("subjects", "pages", "attachments", "assets");
    // Одна ревизия для всех таблиц. Распаковка точек не задерживает следующую запись.
    const snapshot = await this.transaction(stores, "readonly", async (store) => {
      const book = await requestResult(store("notebooks").get(id));
      if (!book) throw new Error("Тетрадь не найдена");
      if ((expected && expected !== book.stamp) || (unchangedSince && unchangedSince === book.stamp))
        return null;
      const records = (name) => requestResult(store(name).index("bookId").getAll(id));
      // Для небольшого выбранного диапазона читаем штрихи по индексу страницы.
      const selected = !includeJournal && pageIds && book.pageIds.filter((pageId) => pageIds.has(pageId));
      const objectRecords =
        selected && selected.length * 2 < book.pageIds.length
          ? Promise.all(
              selected.map((pageId) => requestResult(store("objects").index("pageId").getAll(pageId))),
            ).then((groups) => groups.flat().filter((object) => object.bookId === id))
          : records("objects").then((items) =>
              selected ? items.filter((item) => pageIds.has(item.pageId)) : items,
            );
      const [journal, objects, subject, pages, attachments] = await Promise.all([
        includeJournal ? records("journal") : [],
        objectRecords.then(async (items) => ({
          items,
          styles: await this.readStyles(items, store("styles")),
        })),
        !historyOnly && book.subjectId ? requestResult(store("subjects").get(book.subjectId)) : null,
        historyOnly ? [] : records("pages"),
        historyOnly
          ? []
          : records("attachments").then((items) => (selected ? items : readAttachments(store, items))),
      ]);
      if (selected) {
        const scope = pages.filter((page) => pageIds.has(page.id));
        const needed = attachmentIds(book, scope, objects.items);
        const files = await readAttachments(
          store,
          attachments.filter((item) => needed.has(item.id)),
        );
        return { book, subject, pages: scope, attachments: files, objects, journal };
      }
      return { book, subject, pages, attachments, objects, journal };
    });
    if (!snapshot) return null;
    const { items, styles } = snapshot.objects;
    snapshot.objects = this.unpackObjects(items, styles);
    if (includeJournal) snapshot.journal = unpackHistory(snapshot.journal, snapshot.objects);
    return snapshot;
  }

  // Списку версий нужны только заголовки операций. Не загружаем страницы и вложения.
  async versions(id) {
    return this.transaction(["notebooks", "journal"], "readonly", async (store) => {
      const [book, journal] = await Promise.all([
        requestResult(store("notebooks").get(id)),
        requestResult(store("journal").index("bookId").getAll(id)),
      ]);
      if (!book) throw new Error("Тетрадь не найдена");
      return {
        book,
        journal: journal
          .filter((entry) => !entry.checkpoint)
          .map(({ revision, operation, at }) => ({ revision, operation, at }))
          .sort((a, b) => b.revision - a.revision),
      };
    });
  }

  async restoreAttachments(t, e) {
    const s = [];
    for (const { previous: t, source: a } of e) s.push({ previous: t, source: await this.prepareAsset(a) });
    return this.transaction(["notebooks", "attachments", "assets"], "readwrite", async (e) => {
      if ((await requestResult(e("notebooks").get(t.id)))?.stamp !== t.stamp) return [];
      const a = [];
      for (const { previous: o, source: n } of s) {
        const s = await requestResult(e("attachments").get(n.id));
        if ((s && s.bookId !== t.id) || !!s != !!o || (s?.assetKey ?? s?.sha256) !== o?.sha256) continue;
        await writeAttachment(e, n);
        const { segmented: r, ...c } = n;
        a.push(c);
      }
      return a;
    });
  }
  async insert(
    t,
    { queue: e = true, preserveRevision: s = false, initialStamp: a = null, serverRestore: o = false } = {},
  ) {
    const { book: n, subject: r, pages: c, objects: d = [], attachments: l = [], journal: u = [] } = t,
      b = [];
    for (const t of l) b.push(await this.prepareAsset(t));
    return this.transaction(Object.keys(stores), "readwrite", async (t) => {
      const l = s ? (u.at(-1)?.id ?? n.id) : (a ?? uuid()),
        p = await requestResult(t("sync").get(n.id));
      if (p?.purged) throw new Error("Тетрадь окончательно удалена.");
      o && p?.localCleared && t("sync").put({ ...p, localCleared: false });
      await requestResult(t("notebooks").add({ ...n, stamp: l, revision: s ? n.revision : 1 }));
      r &&
        !(await requestResult(t("subjects").get(r.id))) &&
        (await requestResult(t("subjects").add({ ...r, stamp: uuid(), base: "" })));
      const w = new Map();
      for (const [e, s] of Object.entries({ pages: c, objects: d, journal: u }))
        for (const a of s)
          t(e).add(
            "objects" === e
              ? await this.writeObject(t("styles"), a, w)
              : "journal" === e
                ? packRevision(a)
                : a,
          );
      const h = new Set();
      for (const e of b) await writeAttachment(t, e, true, h);
      if (!s) {
        const e = n.subjectId ? await requestResult(t("subjects").get(n.subjectId)) : null;
        t("journal").add({
          id: l,
          bookId: n.id,
          revision: 1,
          at: now(),
          day: localDay(),
          notebook: n.title,
          subject: e?.title ?? "Без предмета",
          operation: "Создание тетради",
          changes: [],
        });
      }
      e && t("queue").put({ id: n.id, revision: s ? n.revision : 1 });
    });
  }
  apply(t, e, s, a, o = {}) {
    return this.applyBatch(t, e, [{ operation: s, changes: a, meta: o }]);
  }
  // Запасная запись нужна только при долгой или прерванной транзакции.
  // settings не входит в обычную транзакцию штрихов и доступна отдельно.
  saveWriteBackup(bookId, { owner, token, stamp, writes, previous }) {
    const key = writeBackupKey(bookId);
    return this.transaction(["settings"], "readwrite", async (store) => {
      const settings = store("settings");
      const old = await requestResult(settings.get(key));
      const first = writes[0].revision;
      if (old && old.owner !== owner) throw new Error("У другой вкладки есть несохранённые изменения.");
      if (previous && (old?.token !== previous || old.end !== first))
        throw new DOMException("Изменилась резервная очередь.", "InvalidStateError");
      if (!previous) settings.delete(writeParts(key));
      settings.put({ id: [key, first], writes });
      settings.put({
        id: key,
        owner,
        token,
        stamp: previous ? old.stamp : stamp,
        first: previous ? old.first : first,
        end: first + writes.length,
      });
    });
  }

  async clearWriteBackup(bookId, { owner, token }) {
    const key = writeBackupKey(bookId);
    return this.transaction(["settings"], "readwrite", async (store) => {
      const settings = store("settings");
      const backup = await requestResult(settings.get(key));
      if ((owner && backup?.owner === owner) || (token && backup?.token === token))
        removeBackup(settings, key);
    });
  }

  async recoverWrites(bookId) {
    const [book, backup] = await this.transaction(["notebooks", "settings"], "readonly", (store) =>
      Promise.all([
        requestResult(store("notebooks").get(bookId)),
        (async () => {
          const key = writeBackupKey(bookId),
            settings = store("settings");
          const head = await requestResult(settings.get(key));
          if (!head || head.writes) return head; // очередь v132
          const parts = await requestResult(settings.getAll(writeParts(key)));
          const writes = parts.flatMap((part) => part.writes);
          if (!writes.length || writes[0].revision !== head.first || head.end !== head.first + writes.length)
            throw new Error("Резервная очередь неполна.");
          return { ...head, writes };
        })(),
      ]),
    );
    if (!backup) return book;
    if (!validWriteBackup(backup, bookId)) throw new Error("Не удалось проверить резервную очередь тетради.");
    const { stamp, token, writes } = backup;
    const committed = (book?.revision ?? -1) - writes[0].revision;
    const expected = committed === 0 ? stamp : writes[committed - 1]?.stamp;
    if (
      !book ||
      book.deleted ||
      committed < 0 ||
      committed >= writes.length ||
      !expected ||
      book.stamp !== expected
    ) {
      await this.clearWriteBackup(bookId, { token });
      return book;
    }
    return this.applyBatch(bookId, book.revision, writes.slice(committed), { stamp: expected, token });
  }

  async applyBatch(t, e, s, backup = null) {
    const a = new Map(),
      o = new Set(["notebooks", "subjects", "journal", "queue"]);
    if (backup) o.add("settings");
    for (const { changes: t } of s)
      for (const e of t)
        if ("book" !== e.store) {
          if (!changeStores.has(e.store)) throw new Error("Недопустимая операция хранилища.");
          o.add(e.store);
          "objects" === e.store && (o.add("pages"), o.add("styles"));
          "attachments" === e.store &&
            (o.add("assets"), e.after && a.set(e, await this.prepareAsset(e.after)));
        }
    return this.transaction(
      [...o],
      "readwrite",
      async (o) => {
        let n = await requestResult(o("notebooks").get(t));
        if (!n || n.revision !== e)
          throw new Error(
            "Тетрадь изменилась в другом окне. Сохраните рабочую копию или откройте её заново.",
          );
        if (backup) {
          const key = writeBackupKey(t);
          const settings = o("settings");
          if (
            n.deleted ||
            n.stamp !== backup.stamp ||
            (await requestResult(settings.get(key)))?.token !== backup.token
          )
            throw new Error("Версия тетради изменилась. Откройте её заново.");
          // Восстановление и удаление резервной записи фиксируются вместе.
          removeBackup(settings, key);
        }
        const r = new Map(),
          c = new Set(),
          d = new Map();
        for (const write of s) {
          const { operation: e, changes: l, meta: u, at: b } = write;
          for (const e of l) {
            const { store: s, id: d, before: l, after: u } = e;
            if ("book" === s) {
              if (!bookFields.has(d)) throw new Error("Недопустимое поле тетради.");
              n[d] = u;
              continue;
            }
            const b = o(s),
              p = "objects" === s && null === l && u,
              w = p ? null : await requestResult(b.get(d));
            if ((w && w.bookId !== t) || (u && (u.bookId !== t || u.id !== d)))
              throw new Error("Конфликт идентификаторов тетради.");
            if (backup && !p && Boolean(w) !== (l !== null))
              throw new Error("Резервная операция не соответствует сохранённому объекту.");
            if (("pages" === s && c.delete(d), u && "objects" === s && !c.has(u.pageId))) {
              if ((await requestResult(o("pages").get(u.pageId)))?.bookId !== t)
                throw new Error("Объект ссылается на чужую или отсутствующую страницу.");
              c.add(u.pageId);
            }
            if (u)
              if ("attachments" === s) await writeAttachment(o, a.get(e));
              else if ("objects" === s) {
                // Для повторного стиля внутри транзакции нет запроса и ожидания Promise.
                const encoded = this.writeObject(o("styles"), u, r);
                const record = encoded instanceof Promise ? await encoded : encoded;
                if (p) b.add(record);
                else b.put(record);
              } else b.put(u);
            else {
              b.delete(d);
              "attachments" === s && (await releaseAssets(o, [w?.assetKey]));
            }
          }
          n.updated = b ?? now();
          n.revision++;
          n.stamp = write.stamp ??= uuid();
          n.subjectId &&
            !d.has(n.subjectId) &&
            d.set(n.subjectId, (await requestResult(o("subjects").get(n.subjectId)))?.title);
          o("journal").add(
            packRevision({
              ...u,
              id: n.stamp,
              bookId: t,
              revision: n.revision,
              at: n.updated,
              day: localDay(n.updated),
              notebook: n.title,
              subject: d.get(n.subjectId) ?? "Без предмета",
              operation: e,
              changes: l,
            }),
          );
        }
        o("notebooks").put(n);
        o("queue").put({ id: t, revision: n.revision });
        return n;
      },
      a.size > 0,
    );
  }
  async restore(t, e) {
    const { book: s, journal: a } = await this.readBundle(t, { historyOnly: true });
    if (e === s.revision) return s;
    if (!a.some((t) => t.revision === e && !t.checkpoint))
      throw new Error("Эта версия больше не доступна в истории.");
    const o = a
      .filter((t) => t.revision > e)
      .reverse()
      .flatMap((t) => inverse(t.changes));
    return o.length ? this.apply(t, s.revision, "Восстановление версии " + e, o) : s;
  }
  async opened(t) {
    return this.transaction(
      ["notebooks", "journal", "settings", "objects", "styles"],
      "readwrite",
      async (e) => {
        const s = e("notebooks"),
          a = e("journal"),
          [o, n, ...r] = await Promise.all([
            requestResult(s.get(t)),
            requestResult(a.index("bookId").getAll(t)),
            ...["server-book:", "drive-checkpoint:", "server-upload:"].map((s) =>
              requestResult(e("settings").get(s + t)),
            ),
          ]);
        if (!o) return [];
        n.sort((t, e) => t.revision - e.revision);
        let c = n.length;
        for (let t = o.revision; c && n.length - c < 140; t--) {
          const e = n[c - 1];
          if (e.checkpoint || e.revision !== t || !["edit", "undo", "redo"].includes(e.action)) break;
          c--;
        }
        const d = n.splice(c);
        if (n.some((t) => !t.checkpoint)) {
          const t = checkpointHistory(n, new Set(r.map((t) => t?.stamp))),
            e = new Set(t.map((t) => t.id));
          for (const t of n) e.has(t.id) || a.delete(t.id);
          for (const e of t) a.put(e);
        }
        s.put({ ...o, opened: now() });
        const l = new Set();
        for (const t of d)
          for (const e of t.changes) "objects" === e.store && true === e.after && l.add(e.id);
        const u = await Promise.all([...l].map((t) => requestResult(e("objects").get(t)))),
          b = await this.readObjects(
            u.filter((e) => e?.bookId === t),
            e("styles"),
          );
        return unpackHistory(d, b);
      },
    );
  }
  async localInventory() {
    return this.transaction(
      ["notebooks", "pages", "attachments", "assets", "queue", "settings"],
      "readonly",
      async (t) => {
        const e = IDBKeyRange.bound("server-book:", "server-book:￿"),
          [s, a, o, n] = await Promise.all([
            requestResult(t("notebooks").getAll()),
            requestResult(t("attachments").getAll()),
            requestResult(t("queue").getAll()),
            requestResult(t("settings").getAll(e)),
          ]),
          r = new Map(o.map((t) => [t.id, t])),
          c = new Map(n.map((t) => [t.id, t])),
          d = new Map();
        for (const e of a) {
          let s = d.get(e.bookId);
          s || d.set(e.bookId, (s = new Map()));
          const a = e.assetKey ?? e.id;
          if (s.has(a)) continue;
          let o = e.size ?? e.blob?.size;
          void 0 === o && e.assetKey && (o = (await requestResult(t("assets").get(e.assetKey)))?.blob?.size);
          s.set(a, o ?? 0);
        }
        const l = t("pages").index("bookId");
        return Promise.all(
          s.map(async (t) => ({
            ...t,
            pageCount: await requestResult(l.count(t.id)),
            attachmentBytes: [...(d.get(t.id)?.values() ?? [])].reduce((t, e) => t + e, 0),
            queueState: r.get(t.id) ?? null,
            serverState: c.get("server-book:" + t.id) ?? null,
          })),
        );
      },
    );
  }
  async removeDeviceCopy(t, e) {
    return this.transaction(
      [
        "notebooks",
        "pages",
        "objects",
        "attachments",
        "assets",
        "covers",
        "journal",
        "queue",
        "sync",
        "settings",
      ],
      "readwrite",
      async (s) => {
        const a = await requestResult(s("notebooks").get(t));
        if (!a || a.deleted || a.stamp !== e)
          throw new Error("Блокнот изменился. Обновите список перед удалением.");
        if (await requestResult(s("queue").get(t)))
          throw new Error("Дождитесь сохранения изменений и резервной копии блокнота.");
        if ((await requestResult(s("settings").get("server-book:" + t)))?.stamp !== e)
          throw new Error("Последняя версия блокнота ещё не подтверждена сервером.");
        const o = await requestResult(s("attachments").index("bookId").getAll(t));
        for (const e of ["pages", "objects", "attachments", "journal"]) {
          const a = s(e);
          for (const e of await requestResult(a.index("bookId").getAllKeys(t))) a.delete(e);
        }
        await releaseAssets(
          s,
          o.map((t) => t.assetKey),
        );
        s("covers").delete(t);
        s("notebooks").delete(t);
        s("queue").delete(t);
        s("settings").delete("server-blocks:" + t);
        removeBackup(s("settings"), writeBackupKey(t));
        const n = await requestResult(s("sync").get(t));
        return (
          s("sync").put({
            ...n,
            id: t,
            localCleared: true,
            localClearedStamp: e,
            localCreated: a.created,
            localClearedAt: now(),
          }),
          true
        );
      },
    );
  }
  async purge(t, e, { afterServer: s = false, confirmedStamp: a = null } = {}) {
    return this.transaction(
      [
        "notebooks",
        "pages",
        "objects",
        "attachments",
        "assets",
        "covers",
        "journal",
        "queue",
        "sync",
        "settings",
      ],
      "readwrite",
      async (o) => {
        const n = await requestResult(o("notebooks").get(t));
        if (!n?.deleted || n.deleted !== e || (a && n.stamp !== a)) return false;
        const r = await requestResult(o("sync").get(t));
        if (s && (await requestResult(o("settings").get("server-book:" + t)))?.stamp !== n.stamp)
          return (
            o("sync").put({ ...r, id: t, pendingPurge: e }),
            o("queue").put({ id: t, revision: n.revision }),
            true
          );
        const c = (await requestResult(o("attachments").index("bookId").getAll(t))).map((t) => t.assetKey);
        o("covers").delete(t);
        for (const e of ["pages", "objects", "attachments", "journal"]) {
          const s = o(e),
            a = await requestResult(s.index("bookId").getAllKeys(t));
          for (const t of a) s.delete(t);
        }
        await releaseAssets(o, c);
        o("settings").delete("server-blocks:" + t);
        removeBackup(o("settings"), writeBackupKey(t));
        for (const e of ["notebooks", "queue"]) o(e).delete(t);
        return o("sync").put({ ...r, id: t, pendingPurge: null, purged: true, purgedAt: now() }), true;
      },
    );
  }
  async clearQueue(t, e) {
    return this.transaction(["queue"], "readwrite", async (s) => {
      const a = s("queue");
      (await requestResult(a.get(t)))?.revision === e && a.delete(t);
    });
  }
  async confirmServer(t, e, s) {
    return this.transaction(["settings", "queue", "notebooks", "journal"], "readwrite", async (a) => {
      const o = a("settings"),
        n = "server-upload:" + t,
        [r, c] = await Promise.all([requestResult(o.get(n)), requestResult(a("notebooks").get(t))]);
      r?.stamp === e && o.delete(n);
      const d = "server-book:" + t;
      if (c && c.stamp !== e) {
        if (c.revision <= s) return;
        const n = await requestResult(o.get(d));
        if (n?.revision >= s || n?.stamp === c.stamp) return;
        const r = await requestResult(a("journal").get(e));
        if (r?.bookId !== t || r.revision !== s) return;
      } else (await requestResult(a("queue").get(t)))?.revision === s && a("queue").delete(t);
      o.put({ id: d, stamp: e, revision: s });
    });
  }
  async completeServerUpload(t, e, s, a) {
    return this.transaction(["settings"], "readwrite", async (o) => {
      const n = o("settings"),
        r = "server-upload:" + t,
        c = await requestResult(n.get(r));
      c?.upload !== e ||
        c.stamp !== s ||
        (a?.length && n.put({ id: "server-blocks:" + t, stamp: s, blocks: a }), n.delete(r));
    });
  }
  async claimSync(t, e) {
    return this.transaction(["settings"], "readwrite", async (s) => {
      const a = s("settings"),
        o = await requestResult(a.get("draw-sync-lease"));
      return !(
        (o && o.token !== t && o.expire > Date.now()) ||
        (a.put({ id: "draw-sync-lease", token: t, expire: e }), 0)
      );
    });
  }
  async releaseSync(t) {
    return this.transaction(["settings"], "readwrite", async (e) => {
      const s = e("settings");
      (await requestResult(s.get("draw-sync-lease")))?.token === t && s.delete("draw-sync-lease");
    });
  }
  async replaceRemote(t, e, { server: s = false, queue: a = s } = {}) {
    const o = t.book.id,
      n = [];
    for (const e of t.attachments) n.push(await this.prepareAsset(e));
    return this.transaction(
      ["notebooks", "subjects", "pages", "objects", "attachments", "assets", "journal", "queue", "styles"],
      "readwrite",
      async (r) => {
        const c = await requestResult(r("notebooks").get(o));
        if (c?.revision !== e || (!s && (await requestResult(r("queue").get(o)))))
          throw new Error("Есть несохранённые в облаке изменения");
        const { book: d, subject: l, pages: u, objects: b, journal: p } = t,
          w = new Map(),
          h = await requestResult(r("attachments").index("bookId").getAll(o));
        for (const t of h) r("attachments").delete(t.id);
        const y = new Set();
        for (const t of n) await writeAttachment(r, t, true, y);
        await releaseAssets(
          r,
          h.map((t) => t.assetKey),
        );
        for (const [t, e] of Object.entries({ pages: u, objects: b, journal: p })) {
          const s = r(t);
          for (const t of await requestResult(s.index("bookId").getAllKeys(o))) s.delete(t);
          for (const a of e)
            s.add(
              "objects" === t
                ? await this.writeObject(r("styles"), a, w)
                : "journal" === t
                  ? packRevision(a)
                  : a,
            );
        }
        l && !(await requestResult(r("subjects").get(l.id))) && r("subjects").put(l);
        r("notebooks").put({ ...d, stamp: p.at(-1)?.id ?? d.id, opened: c?.opened ?? d.opened });
        a ? r("queue").put({ id: o, revision: d.revision }) : s && r("queue").delete(o);
      },
    );
  }
}
