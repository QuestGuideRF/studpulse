import { attachmentIssue as P, readRange as A } from "../core/binary.js?v=4";
import { uuid as I, now as S, inverse as R, localDay as z } from "../core/model.js?v=120";
import {
  packInk as T,
  packRevision as K,
  unpackHistory as H,
  unpackInk as N,
  checkpointHistory as _,
} from "./ink.js?v=117";
export const handwritingId = "00000000-0000-4000-8000-000000000001";
const O = {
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
  i = (u) =>
    new Promise((e, a) => {
      (u.onsuccess = () => e(u.result)), (u.onerror = () => a(u.error));
    }),
  B = (u) =>
    new Promise((e, a) => {
      (u.oncomplete = e),
        (u.onabort = () => a(u.error ?? new Error("Транзакция прервана"))),
        (u.onerror = () => a(u.error ?? new Error("Ошибка хранилища")));
    }),
  q = new WeakMap(),
  C = (u) => Array.from(new Uint8Array(u), (e) => e.toString(16).padStart(2, "0")).join("");
export function attachmentHash(u, { force: e = !1 } = {}) {
  if (!e && q.has(u)) return q.get(u);
  const a = (async () => {
    if (u.size <= 8388608) return C(await crypto.subtle.digest("SHA-256", await A(u)));
    const t = [];
    for (let s = 0; s < u.size; s += 8388608)
      t.push(await crypto.subtle.digest("SHA-256", await A(u, s, Math.min(u.size, s + 8388608))));
    return (
      "chunks:" + u.size + ":" + C(await crypto.subtle.digest("SHA-256", await new Blob(t).arrayBuffer()))
    );
  })().catch((t) => {
    throw (q.delete(u), t);
  });
  return q.set(u, a), a;
}
export async function verifyAttachment(u, e, a = u?.id, t = !1) {
  try {
    if (!u?.blob?.size || (u.size !== void 0 && u.size !== u.blob.size))
      throw new Error("Вложение отсутствует или имеет неверный размер.");
    const s = await attachmentHash(u.blob, { force: t });
    if (u.sha256 && s !== u.sha256) throw new Error("Контрольная сумма вложения не совпадает.");
    return s;
  } catch (s) {
    throw P("storage", e, a, u, s, { integrity: "failed", reader: "IndexedDB/Blob" });
  }
}
const E = (u, e) => u + ":part:" + e,
  D = 4194304;
async function Q(u, e) {
  const a = await i(u.get(e));
  for (let t = 0; t < (a?.partCount ?? 0); t++) u.delete(E(e, t));
  u.delete(e);
}
async function x(u, e, a = !1, t) {
  const { blob: s, sha256: o, assetKey: r, segmented: n, ...l } = e,
    d = u("attachments"),
    b = u("assets"),
    c = a ? null : await i(d.get(e.id));
  if (!t?.has(o)) {
    const w = await i(b.get(o)),
      g = n ? Math.ceil(s.size / D) : 0;
    for (let p = 0; p < g; p++) {
      const m = p * D,
        h = await A(s, m, Math.min(m + D, s.size));
      await u.inTransaction(() => i(b.put({ id: E(o, p), bytes: h })));
    }
    await i(b.put(g ? { id: o, partCount: g, type: s.type } : { id: o, blob: s }));
    for (let p = g; p < (w?.partCount ?? 0); p++) b.delete(E(o, p));
    t?.add(o);
  }
  const y = { ...l, assetKey: o, mime: s.type, sha256: o };
  await i(a ? d.add(y) : d.put(y)), c?.assetKey && c.assetKey !== o && (await k(u, [c.assetKey]));
}
async function U(u, e) {
  const a = await i(u.get(e));
  if (!a?.partCount) return a?.blob;
  const t = [];
  for (let s = 0; s < a.partCount; s++) {
    const o = (await i(u.get(E(e, s))))?.bytes;
    if (!(o instanceof ArrayBuffer)) return null;
    t.push(new Blob([o]));
  }
  return new Blob(t, { type: a.type });
}
async function M(u, e) {
  const a = new Set(e.map((o) => o.assetKey).filter(Boolean)),
    t = u("assets"),
    s = new Map();
  for (const o of a) s.set(o, await U(t, o));
  return e.map(({ assetKey: o, mime: r, ...n }) => {
    if (!o) return n;
    const l = s.get(o),
      d = l instanceof Blob && l.type !== r && r ? l.slice(0, l.size, r) : l;
    return { ...n, blob: d ?? null, mime: r, sha256: o };
  });
}
async function k(u, e) {
  for (const a of new Set(e.filter(Boolean)))
    (await i(u("attachments").index("assetKey").count(a))) || (await Q(u("assets"), a));
}
export class Store {
  async open(e) {
    const a = indexedDB.open("studpulse-draw-v1:" + e, 3);
    return (
      (a.onupgradeneeded = () => {
        for (const [t, s] of Object.entries(O)) {
          if (a.result.objectStoreNames.contains(t)) {
            if (t === "attachments") {
              const r = a.transaction.objectStore(t);
              r.indexNames.contains("assetKey") || r.createIndex("assetKey", "assetKey");
            }
            continue;
          }
          const o = a.result.createObjectStore(t, { keyPath: "id", autoIncrement: t === "styles" });
          for (const r of s) o.createIndex(r, r, { unique: r === "signature" });
          t === "objects" && o.createIndex("bookType", ["bookId", "type"]);
        }
      }),
      (this.db = await i(a)),
      (this.db.onversionchange = () => this.db.close()),
      this
    );
  }
  async canStoreBlob() {
    const e = "studpulse-draw-blob-probe:" + I(),
      a = indexedDB.open(e, 1);
    a.onupgradeneeded = () => a.result.createObjectStore("probe");
    let t,
      s,
      o = !1;
    const r = new Promise((l, d) => {
        s = setTimeout(
          () => d(new DOMException("Проверка Blob заняла слишком много времени.", "TimeoutError")),
          3500,
        );
      }),
      n = i(a).then(async (l) => {
        if (o) return l.close(), !1;
        t = l;
        const d = t.transaction("probe", "readwrite"),
          b = B(d);
        b.catch(() => {}), d.objectStore("probe").put(new Blob([Uint8Array.of(42)]), "blob"), await b;
        const c = t.transaction("probe", "readonly"),
          y = await i(c.objectStore("probe").get("blob"));
        return y?.size === 1 && new Uint8Array(await A(y))[0] === 42;
      });
    try {
      return await Promise.race([n, r]);
    } catch (l) {
      if (l.name === "QuotaExceededError") throw l;
      return console.warn("Draw IndexedDB Blob fallback", { stage: "storage-probe", errorType: l.name }), !1;
    } finally {
      (o = !0), clearTimeout(s), t?.close(), indexedDB.deleteDatabase(e);
    }
  }
  async prepareAsset(e) {
    const a = await verifyAttachment(e, e?.bookId);
    this.blobSupport ??= this.canStoreBlob();
    try {
      return { ...e, sha256: a, size: e.blob.size, segmented: !(await this.blobSupport) };
    } catch (t) {
      throw ((this.blobSupport = null), t?.name === "QuotaExceededError" ? await this.quotaError(t) : t);
    }
  }
  async quotaError(e) {
    const a = this.db;
    try {
      const s = a.transaction("settings", "readwrite"),
        o = B(s);
      s.objectStore("settings").delete(IDBKeyRange.bound("server-blocks:", "server-blocks:￿")), await o;
    } catch {}
    const t = new Error("Хранилище заполнено. Освободите место или экспортируйте тетрадь перед закрытием.", {
      cause: e,
    });
    try {
      const s = await navigator.storage?.estimate?.();
      Number.isFinite(s?.quota) &&
        Number.isFinite(s?.usage) &&
        (t.availableBytesEstimate = Math.max(0, s.quota - s.usage));
    } catch {}
    return t;
  }
  async transaction(e, a, t, keepAlive = a === "readwrite" && e.includes("assets")) {
    let s;
    try {
      s = this.db.transaction(e, a, a === "readwrite" ? { durability: "strict" } : void 0);
    } catch {
      s = this.db.transaction(e, a);
    }
    const o = B(s);
    o.catch(() => {});
    const r = (c) => s.objectStore(c);
    let n = !0,
      l;
    r.inTransaction = (c) =>
      new Promise((y, w) => {
        (l = () => {
          try {
            y(c());
          } catch (g) {
            w(g);
          }
        }),
          o.catch(w);
      });
    const d = r(e[0]),
      b = () => {
        const c = l;
        (l = null), c?.(), n && (d.getKey("__studpulse_transaction__").onsuccess = b);
      };
    try {
      if (keepAlive) b();
      const c = await t(r);
      return (n = !1), await o, c;
    } catch (c) {
      n = !1;
      try {
        s.abort();
      } catch {}
      throw c?.name === "QuotaExceededError" ? (await o.catch(() => {}), await this.quotaError(c)) : c;
    }
  }
  get(e, a) {
    return this.transaction(
      e === "objects" ? [e, "styles"] : e === "attachments" ? [e, "assets"] : [e],
      "readonly",
      async (t) => {
        const s = await i(t(e).get(a));
        return s && e === "objects"
          ? (await this.readObjects([s], t("styles")))[0]
          : s && e === "attachments"
            ? (await M(t, [s]))[0]
            : s;
      },
    );
  }
  all(e) {
    return this.readRecords(e, (a) => a.getAll());
  }
  by(e, a, t) {
    return this.readRecords(e, (s) => s.index(a).getAll(t));
  }
  readRecords(e, a) {
    return this.transaction(
      e === "objects" ? [e, "styles"] : e === "attachments" ? [e, "assets"] : [e],
      "readonly",
      async (t) => {
        const s = await i(a(t(e)));
        return e === "objects" ? this.readObjects(s, t("styles")) : e === "attachments" ? M(t, s) : s;
      },
    );
  }
  async put(e, a) {
    if (e === "attachments") {
      const t = await this.prepareAsset(a);
      return this.transaction(["attachments", "assets"], "readwrite", (s) => x(s, t));
    }
    return this.transaction([e], "readwrite", (t) => i(t(e).put(a)));
  }
  remove(e, a) {
    return e === "attachments"
      ? this.transaction(["attachments", "assets"], "readwrite", async (t) => {
          const s = await i(t("attachments").get(a));
          t("attachments").delete(a), await k(t, [s?.assetKey]);
        })
      : this.transaction([e], "readwrite", (t) => i(t(e).delete(a)));
  }
  async writeObject(e, a, t) {
    const s = T(a);
    if (!s.ink) return s;
    const { style: o, ...r } = s,
      n = JSON.stringify(o);
    if (!t.has(n)) {
      const l = await i(e.index("signature").get(n));
      t.set(n, l?.id ?? (await i(e.add({ signature: n, style: o }))));
    }
    return { ...r, styleId: t.get(n) };
  }
  async readObjects(e, a) {
    const t = [...new Set(e.flatMap((o) => (o.styleId ? [o.styleId] : [])))],
      s = new Map(await Promise.all(t.map(async (o) => [o, (await i(a.get(o)))?.style])));
    return e.map((o) => {
      const { styleId: r, ...n } = o;
      return N(r ? { ...n, style: s.get(r) } : n);
    });
  }
  async catalogRecords() {
    const [e, a] = await Promise.all([this.all("subjects"), this.get("settings", "glyph-profile")]);
    return [
      ...e.map(({ id: t, stamp: s, base: o, title: r, color: n, deleted: l, seeded: d }) => ({
        kind: "subject",
        id: t,
        stamp: s,
        base: o,
        data: { title: r, color: n, deleted: l, seeded: d },
      })),
      ...(a
        ? [
            {
              kind: "handwriting",
              id: handwritingId,
              stamp: a.stamp,
              base: a.base,
              baseData: a.baseData,
              data: { title: a.title ?? "Мой почерк", glyphs: a.glyphs ?? {} },
            },
          ]
        : []),
    ];
  }
  async writeCatalog(e, a) {
    const t = e.kind === "subject",
      s = t ? "subjects" : "settings",
      o = t ? e.id : "glyph-profile";
    return this.transaction([s], "readwrite", async (r) => {
      const n = r(s),
        l = await i(n.get(o));
      if (a !== void 0 && (l?.stamp ?? null) !== a) return !1;
      const d = e.stamp ?? I(),
        b = e.base ?? l?.base ?? "",
        c = t ? {} : { baseData: b === d ? e.data : (e.baseData ?? l?.baseData) };
      return await i(n.put({ id: o, ...e.data, ...c, stamp: d, base: b })), !0;
    });
  }
  saveSubject({ id: e, title: a, color: t, deleted: s, seeded: o }) {
    return this.writeCatalog({ kind: "subject", id: e, data: { title: a, color: t, deleted: s, seeded: o } });
  }
  async bundle(e) {
    return this.transaction(
      ["notebooks", "subjects", "pages", "objects", "attachments", "assets", "journal", "styles"],
      "readonly",
      async (a) => {
        const t = await i(a("notebooks").get(e));
        if (!t) throw new Error("Тетрадь не найдена");
        const s = (c) => i(a(c).index("bookId").getAll(e)),
          [o, r, n, l, d] = await Promise.all([
            t.subjectId ? i(a("subjects").get(t.subjectId)) : null,
            s("pages"),
            s("objects"),
            s("attachments"),
            s("journal"),
          ]),
          b = await this.readObjects(n, a("styles"));
        return { book: t, subject: o, pages: r, objects: b, attachments: await M(a, l), journal: H(d, b) };
      },
    );
  }
  async restoreAttachments(e, a) {
    const t = [];
    for (const { previous: s, source: o } of a) t.push({ previous: s, source: await this.prepareAsset(o) });
    return this.transaction(["notebooks", "attachments", "assets"], "readwrite", async (s) => {
      if ((await i(s("notebooks").get(e.id)))?.stamp !== e.stamp) return [];
      const o = [];
      for (const { previous: r, source: n } of t) {
        const l = await i(s("attachments").get(n.id));
        if ((l && l.bookId !== e.id) || !!l != !!r || (l?.assetKey ?? l?.sha256) !== r?.sha256) continue;
        await x(s, n);
        const { segmented: d, ...b } = n;
        o.push(b);
      }
      return o;
    });
  }
  async insert(
    e,
    { queue: a = !0, preserveRevision: t = !1, initialStamp: s = null, serverRestore: o = !1 } = {},
  ) {
    const { book: r, subject: n, pages: l, objects: d = [], attachments: b = [], journal: c = [] } = e,
      y = [];
    for (const w of b) y.push(await this.prepareAsset(w));
    return this.transaction(Object.keys(O), "readwrite", async (w) => {
      const g = t ? (c.at(-1)?.id ?? r.id) : (s ?? I()),
        p = await i(w("sync").get(r.id));
      if (p?.purged) throw new Error("Тетрадь окончательно удалена.");
      o && p?.localCleared && w("sync").put({ ...p, localCleared: !1 }),
        await i(w("notebooks").add({ ...r, stamp: g, revision: t ? r.revision : 1 })),
        n &&
          !(await i(w("subjects").get(n.id))) &&
          (await i(w("subjects").add({ ...n, stamp: I(), base: "" })));
      const m = new Map();
      for (const [f, v] of Object.entries({ pages: l, objects: d, journal: c }))
        for (const j of v)
          w(f).add(f === "objects" ? await this.writeObject(w("styles"), j, m) : f === "journal" ? K(j) : j);
      const h = new Set();
      for (const f of y) await x(w, f, !0, h);
      if (!t) {
        const f = r.subjectId ? await i(w("subjects").get(r.subjectId)) : null;
        w("journal").add({
          id: g,
          bookId: r.id,
          revision: 1,
          at: S(),
          day: z(),
          notebook: r.title,
          subject: f?.title ?? "Без предмета",
          operation: "Создание тетради",
          changes: [],
        });
      }
      a && w("queue").put({ id: r.id, revision: t ? r.revision : 1 });
    });
  }
  apply(bookId, revision, operation, changes, meta = {}) {
    return this.applyBatch(bookId, revision, [{ operation, changes, meta }]);
  }

  // One durable transaction, but each action keeps its own stamp and undo history.
  async applyBatch(bookId, revision, actions) {
    const prepared = new Map();
    const stores = new Set(["notebooks", "subjects", "journal", "queue"]);
    for (const { changes } of actions) {
      for (const change of changes) {
        if (change.store === "book") continue;
        if (!["pages", "objects", "attachments"].includes(change.store))
          throw new Error("Недопустимая операция хранилища.");
        stores.add(change.store);
        if (change.store === "objects") {
          stores.add("pages");
          stores.add("styles");
        }
        if (change.store === "attachments") {
          stores.add("assets");
          if (change.after) prepared.set(change, await this.prepareAsset(change.after));
        }
      }
    }
    return this.transaction(
      [...stores],
      "readwrite",
      async (store) => {
        let book = await i(store("notebooks").get(bookId));
        if (!book || book.revision !== revision)
          throw new Error(
            "Тетрадь изменилась в другом окне. Сохраните рабочую копию или откройте её заново.",
          );
        const styles = new Map(),
          pages = new Set(),
          subjects = new Map();
        for (const { operation, changes, meta, at } of actions) {
          for (const change of changes) {
            const { store: name, id, before, after } = change;
            if (name === "book") {
              if (!["pageIds", "title", "subjectId", "cover", "deleted", "color", "paper"].includes(id))
                throw new Error("Недопустимое поле тетради.");
              book[id] = after;
              continue;
            }
            const table = store(name);
            // add() rejects collisions, including IDs belonging to another notebook.
            const insert = name === "objects" && before === null && after;
            const previous = insert ? null : await i(table.get(id));
            if (
              (previous && previous.bookId !== bookId) ||
              (after && (after.bookId !== bookId || after.id !== id))
            )
              throw new Error("Конфликт идентификаторов тетради.");
            if (name === "pages") pages.delete(id);
            if (after && name === "objects" && !pages.has(after.pageId)) {
              if ((await i(store("pages").get(after.pageId)))?.bookId !== bookId)
                throw new Error("Объект ссылается на чужую или отсутствующую страницу.");
              pages.add(after.pageId);
            }
            if (!after) {
              table.delete(id);
              if (name === "attachments") await k(store, [previous?.assetKey]);
            } else if (name === "attachments") await x(store, prepared.get(change));
            else if (name === "objects") {
              const row = await this.writeObject(store("styles"), after, styles);
              if (insert) table.add(row);
              else table.put(row);
            } else table.put(after);
          }
          book.updated = at ?? S();
          book.revision++;
          book.stamp = I();
          if (book.subjectId && !subjects.has(book.subjectId))
            subjects.set(book.subjectId, (await i(store("subjects").get(book.subjectId)))?.title);
          store("journal").add(
            K({
              ...meta,
              id: book.stamp,
              bookId,
              revision: book.revision,
              at: book.updated,
              day: z(book.updated),
              notebook: book.title,
              subject: subjects.get(book.subjectId) ?? "Без предмета",
              operation,
              changes,
            }),
          );
        }
        store("notebooks").put(book);
        store("queue").put({ id: bookId, revision: book.revision });
        return book;
      },
      prepared.size > 0,
    );
  }
  async restore(e, a) {
    const { book: t, journal: s } = await this.bundle(e);
    if (a === t.revision) return t;
    if (!s.some((r) => r.revision === a && !r.checkpoint))
      throw new Error("Эта версия больше не доступна в истории.");
    const o = s
      .filter((r) => r.revision > a)
      .reverse()
      .flatMap((r) => R(r.changes));
    return o.length ? this.apply(e, t.revision, "Восстановление версии " + a, o) : t;
  }
  async opened(e) {
    return this.transaction(["notebooks", "journal", "settings"], "readwrite", async (a) => {
      const t = a("notebooks"),
        s = a("journal"),
        [o, r, n, l, d] = await Promise.all([
          i(t.get(e)),
          i(s.index("bookId").getAll(e)),
          i(a("settings").get("server-book:" + e)),
          i(a("settings").get("drive-checkpoint:" + e)),
          i(a("settings").get("server-upload:" + e)),
        ]);
      if (!o) return;
      const b = _(r, new Set([n?.stamp, l?.stamp, d?.stamp]));
      const retained = new Set(b.map((entry) => entry.id));
      for (const c of r) if (!retained.has(c.id)) s.delete(c.id);
      for (const c of b) s.put(c);
      t.put({ ...o, opened: S() });
    });
  }
  async localInventory() {
    return this.transaction(
      ["notebooks", "pages", "attachments", "assets", "queue", "settings"],
      "readonly",
      async (e) => {
        const a = IDBKeyRange.bound("server-book:", "server-book:￿"),
          [t, s, o, r] = await Promise.all([
            i(e("notebooks").getAll()),
            i(e("attachments").getAll()),
            i(e("queue").getAll()),
            i(e("settings").getAll(a)),
          ]),
          n = new Map(o.map((c) => [c.id, c])),
          l = new Map(r.map((c) => [c.id, c])),
          d = new Map();
        for (const c of s) {
          let y = d.get(c.bookId);
          y || d.set(c.bookId, (y = new Map()));
          const w = c.assetKey ?? c.id;
          if (y.has(w)) continue;
          let g = c.size ?? c.blob?.size;
          g === void 0 && c.assetKey && (g = (await i(e("assets").get(c.assetKey)))?.blob?.size),
            y.set(w, g ?? 0);
        }
        const b = e("pages").index("bookId");
        return Promise.all(
          t.map(async (c) => ({
            ...c,
            pageCount: await i(b.count(c.id)),
            attachmentBytes: [...(d.get(c.id)?.values() ?? [])].reduce((y, w) => y + w, 0),
            queueState: n.get(c.id) ?? null,
            serverState: l.get("server-book:" + c.id) ?? null,
          })),
        );
      },
    );
  }
  async removeDeviceCopy(e, a) {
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
      async (t) => {
        const s = await i(t("notebooks").get(e));
        if (!s || s.deleted || s.stamp !== a)
          throw new Error("Блокнот изменился. Обновите список перед удалением.");
        if (await i(t("queue").get(e)))
          throw new Error("Дождитесь сохранения изменений и резервной копии блокнота.");
        if ((await i(t("settings").get("server-book:" + e)))?.stamp !== a)
          throw new Error("Последняя версия блокнота ещё не подтверждена сервером.");
        const o = await i(t("attachments").index("bookId").getAll(e));
        for (const n of ["pages", "objects", "attachments", "journal"]) {
          const l = t(n);
          for (const d of await i(l.index("bookId").getAllKeys(e))) l.delete(d);
        }
        await k(
          t,
          o.map((n) => n.assetKey),
        ),
          t("covers").delete(e),
          t("notebooks").delete(e),
          t("queue").delete(e),
          t("settings").delete("server-blocks:" + e);
        const r = await i(t("sync").get(e));
        return (
          t("sync").put({
            ...r,
            id: e,
            localCleared: !0,
            localClearedStamp: a,
            localCreated: s.created,
            localClearedAt: S(),
          }),
          !0
        );
      },
    );
  }
  async purge(e, a, { afterServer: t = !1, confirmedStamp: s = null } = {}) {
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
        const r = await i(o("notebooks").get(e));
        if (!r?.deleted || r.deleted !== a || (s && r.stamp !== s)) return !1;
        const n = await i(o("sync").get(e));
        if (t && (await i(o("settings").get("server-book:" + e)))?.stamp !== r.stamp)
          return (
            o("sync").put({ ...n, id: e, pendingPurge: a }),
            o("queue").put({ id: e, revision: r.revision }),
            !0
          );
        const l = (await i(o("attachments").index("bookId").getAll(e))).map((d) => d.assetKey);
        o("covers").delete(e);
        for (const d of ["pages", "objects", "attachments", "journal"]) {
          const b = o(d),
            c = await i(b.index("bookId").getAllKeys(e));
          for (const y of c) b.delete(y);
        }
        await k(o, l), o("settings").delete("server-blocks:" + e);
        for (const d of ["notebooks", "queue"]) o(d).delete(e);
        return o("sync").put({ ...n, id: e, pendingPurge: null, purged: !0, purgedAt: S() }), !0;
      },
    );
  }
  async clearQueue(e, a) {
    return this.transaction(["queue"], "readwrite", async (t) => {
      const s = t("queue");
      (await i(s.get(e)))?.revision === a && s.delete(e);
    });
  }
  async confirmServer(bookId, stamp, revision) {
    return this.transaction(["settings", "queue", "notebooks", "journal"], "readwrite", async (store) => {
      const settings = store("settings");
      const upload = "server-upload:" + bookId;
      const [pending, book] = await Promise.all([i(settings.get(upload)), i(store("notebooks").get(bookId))]);
      if (pending?.stamp === stamp) settings.delete(upload);
      const key = "server-book:" + bookId;
      if (book && book.stamp !== stamp) {
        // A newer edit arrived during upload. Pin its confirmed ancestor for
        // compaction, without acknowledging the newer local revision.
        if (book.revision <= revision) return;
        const prior = await i(settings.get(key));
        if (prior?.revision >= revision || prior?.stamp === book.stamp) return;
        const ancestor = await i(store("journal").get(stamp));
        if (ancestor?.bookId !== bookId || ancestor.revision !== revision) return;
      } else if ((await i(store("queue").get(bookId)))?.revision === revision) {
        store("queue").delete(bookId);
      }
      settings.put({ id: key, stamp, revision });
    });
  }
  async completeServerUpload(e, a, t, s) {
    return this.transaction(["settings"], "readwrite", async (o) => {
      const r = o("settings"),
        n = "server-upload:" + e,
        l = await i(r.get(n));
      l?.upload !== a ||
        l.stamp !== t ||
        (s?.length && r.put({ id: "server-blocks:" + e, stamp: t, blocks: s }), r.delete(n));
    });
  }
  async claimSync(e, a) {
    return this.transaction(["settings"], "readwrite", async (t) => {
      const s = t("settings"),
        o = await i(s.get("draw-sync-lease"));
      return !(
        (o && o.token !== e && o.expire > Date.now()) ||
        (s.put({ id: "draw-sync-lease", token: e, expire: a }), 0)
      );
    });
  }
  async releaseSync(e) {
    return this.transaction(["settings"], "readwrite", async (a) => {
      const t = a("settings");
      (await i(t.get("draw-sync-lease")))?.token === e && t.delete("draw-sync-lease");
    });
  }
  async replaceRemote(e, a, { server: t = !1, queue: s = t } = {}) {
    const o = e.book.id,
      r = [];
    for (const n of e.attachments) r.push(await this.prepareAsset(n));
    return this.transaction(
      ["notebooks", "subjects", "pages", "objects", "attachments", "assets", "journal", "queue", "styles"],
      "readwrite",
      async (n) => {
        const l = await i(n("notebooks").get(o));
        if (l?.revision !== a || (!t && (await i(n("queue").get(o)))))
          throw new Error("Есть несохранённые в облаке изменения");
        const { book: d, subject: b, pages: c, objects: y, journal: w } = e,
          g = new Map(),
          p = await i(n("attachments").index("bookId").getAll(o));
        for (const h of p) n("attachments").delete(h.id);
        const m = new Set();
        for (const h of r) await x(n, h, !0, m);
        await k(
          n,
          p.map((h) => h.assetKey),
        );
        for (const [h, f] of Object.entries({ pages: c, objects: y, journal: w })) {
          const v = n(h);
          for (const j of await i(v.index("bookId").getAllKeys(o))) v.delete(j);
          for (const j of f)
            v.add(h === "objects" ? await this.writeObject(n("styles"), j, g) : h === "journal" ? K(j) : j);
        }
        b && !(await i(n("subjects").get(b.id))) && n("subjects").put(b),
          n("notebooks").put({ ...d, stamp: w.at(-1)?.id ?? d.id, opened: l?.opened ?? d.opened }),
          s ? n("queue").put({ id: o, revision: d.revision }) : t && n("queue").delete(o);
      },
    );
  }
}
