import { attachmentIssue, throwIfAborted } from "../core/binary.js?v=6";
import { archiveTask } from "../../../js/upload-parts.js?v=13";
import { attachmentIds, verifyAttachment } from "../storage/db.js?v=136";
import { api } from "../../../js/api.js?v=130";
import { stableId } from "../core/model.js?v=121";
import {
  checkAttachment,
  forkBundle,
  fromArchive,
  toArchive,
  readDrawResponse,
} from "../export/files.js?v=143";
import { toast } from "../ui/dom.js?v=118";
import { notebookJobs } from "./jobs.js?v=121";
import { mergeBundles } from "./merge.js?v=137";
import { rememberArchive, submitServerArchive } from "./uploads.js?v=25";
export const bundleStamp = (t) => t.journal.at(-1)?.id ?? t.book.id;
export function containsVersion(t, e) {
  return bundleStamp(t) === e || t.journal.some((t) => t.id === e || t.mergedFrom?.includes(e));
}
function M(t) {
  const e = attachmentIds(t.book, t.pages, t.objects),
    a = (t) => {
      if (t) for (const a of [t.pdf?.attachment, t.attachment, t.fontAttachment]) a && e.add(a);
    };
  for (const s of t.journal)
    for (const t of s.changes) {
      a(t.before);
      a(t.after);
      "book" === t.store && "cover" === t.id && (e.add(t.before), e.add(t.after));
    }
  e.delete(null);
  e.delete(void 0);
  return e;
}
export async function attachmentErrors(t) {
  const e = new Map(t.attachments.map((t) => [t.id, t])),
    a = [];
  for (const s of new Set([...M(t), ...e.keys()])) {
    const i = e.get(s);
    try {
      await verifyAttachment(i, t.book.id, s);
      await checkAttachment(i);
    } catch (e) {
      a.push("DRAW_ATTACHMENT" === e.code ? e : attachmentIssue("storage", t.book.id, s, i, e));
    }
  }
  return a;
}
export class ServerSync {
  constructor(
    t,
    {
      lockBook: e = async () => () => {},
      isOpen: a = () => false,
      replace: s = (e, a, s) => t.replaceRemote(e, a, s).then(() => true),
      flags: i = () => null,
    } = {},
  ) {
    this.lockBook = e;
    this.store = t;
    this.isOpen = a;
    this.replace = s;
    this.flags = i;
  }
  async books({ cached: t = false } = {}) {
    return t && this.bookList?.until > Date.now()
      ? this.bookList.items
      : (this.bookListRequest ||
          (this.bookListRequest = (async () => {
            const t =
              this.bookList ?? (await this.store.get("settings", "server-books-index").catch(() => null));
            let e = null;
            const a = {
                timeout: 6e3,
                onResponse: (t) => {
                  e = t.headers.get("ETag");
                },
              },
              s = t?.etag && Array.isArray(t.items);
            let i = await api("/draw/books", s ? { ...a, headers: { "If-None-Match": t.etag } } : a);
            i?.notModified && !s && (i = await api("/draw/books", a));
            const o = i?.notModified ? t.items : i?.items;
            if (!Array.isArray(o)) throw new Error("Сервер Draw вернул неполный список тетрадей.");
            this.bookList = {
              id: "server-books-index",
              items: o,
              etag: i?.notModified ? t.etag : e,
              until: Date.now() + 12e3,
            };
            i?.notModified || (await this.store.put("settings", this.bookList).catch(() => {}));
            return o;
          })().finally(() => {
            this.bookListRequest = null;
          })),
        this.bookListRequest);
  }
  async readCatalog(t) {
    const { items: e } = await api("/draw/catalog", t);
    this.catalogPrefetch = { items: e, until: Date.now() + 4e3 };
    const a = new Map((await this.store.catalogRecords()).map((t) => [t.kind + ":" + t.id, t]));
    for (const t of e) {
      const e = a.get(t.kind + ":" + t.id);
      (!e || ("string" == typeof e.stamp && e.stamp === e.base && e.stamp !== t.stamp)) &&
        (await this.store.writeCatalog({ ...t, base: t.stamp }, e?.stamp ?? null));
    }
  }
  async catalog(t = true) {
    let e = false;
    const a = (t) => t.kind + ":" + t.id,
      s = this.catalogPrefetch;
    this.catalogPrefetch = null;
    const { items: i } = s && Date.now() < s.until ? s : await api("/draw/catalog"),
      o = new Map(i.map((t) => [a(t), t]));
    for (const t of await this.store.catalogRecords()) {
      const s = o.get(a(t));
      o.delete(a(t));
      const i = t.base ?? "";
      if (s && t.stamp === s.stamp) {
        i !== s.stamp && (await this.store.writeCatalog({ ...s, base: s.stamp }, t.stamp));
        continue;
      }
      if (s && t.stamp && t.stamp === i) {
        await this.store.writeCatalog({ ...s, base: s.stamp }, t.stamp ?? null);
        continue;
      }
      if (!s || s.stamp === i) {
        const e = t.stamp ?? crypto.randomUUID();
        let a = { kind: t.kind, stamp: e, expected: i, data: t.data };
        if ("handwriting" === t.kind) {
          a = new FormData();
          for (const [s, o] of Object.entries({
            kind: t.kind,
            stamp: e,
            expected: i,
            profile: JSON.stringify(t.data),
          }))
            a.append(s, o);
        }
        await api("/draw/catalog/" + t.id, { method: "POST", body: a });
        await this.store.writeCatalog({ ...t, stamp: e, base: e }, t.stamp ?? null);
        continue;
      }
      let r = t.data;
      if ("handwriting" === t.kind) {
        const e = Object.entries(r.glyphs).filter(
          ([e, a]) => JSON.stringify(a) !== JSON.stringify(t.baseData?.glyphs?.[e]),
        );
        r = {
          title: r.title === t.baseData?.title ? s.data.title : r.title,
          glyphs: { ...s.data.glyphs, ...Object.fromEntries(e) },
        };
      }
      await this.store.writeCatalog(
        { ...t, data: r, stamp: crypto.randomUUID(), base: s.stamp, baseData: s.data },
        t.stamp,
      );
      e = true;
    }
    for (const t of o.values()) await this.store.writeCatalog({ ...t, base: t.stamp }, null);
    if (e) {
      if (t) return this.catalog(false);
      throw Object.assign(new Error("Каталог изменился во время синхронизации."), { status: 409 });
    }
  }
  invalidate() {
    this.bookList && (this.bookList.until = 0);
  }
  async verifyCheckpoint(t, e) {
    const a = await api("/draw/books/" + encodeURIComponent(t) + "?verify=1&stamp=" + encodeURIComponent(e), {
      timeout: 18e4,
    });
    if (a?.stamp !== e) throw new Error("StudPulse не подтвердил версию тетради.");
    return a.archiveState;
  }
  async download(t, e) {
    const a = "/api/v1/draw/books/" + encodeURIComponent(t.id) + "?stamp=" + encodeURIComponent(t.stamp),
      s = await readDrawResponse(a, {
        signal: e,
        owner: this.store.owner,
        size: t.archive_bytes,
        sha256: t.sha256,
        onArchive: (e, a, s) =>
          a.book.id === t.id && bundleStamp(a) === t.stamp
            ? rememberArchive(this.store, t.id, t.stamp, e, s)
            : null,
      });
    if (
      s.book.id !== t.id ||
      bundleStamp(s) !== t.stamp ||
      (s.journal.length && s.journal.at(-1).revision !== s.book.revision)
    )
      throw new Error("Архив не соответствует версии StudPulse.");
    return s;
  }
  async recoverAttachments(t, e, a = null) {
    const s = await this.store.bundle(t),
      i = new Map(s.attachments.map((t) => [t.id, t])),
      o = M(s),
      r = new Map();
    for (const a of e) {
      const e = a.attachmentId;
      if (!o.has(e) && !i.has(e)) continue;
      const s = i.get(e);
      try {
        await verifyAttachment(s, t, e, true);
        await checkAttachment(s);
        s.sha256 || r.set(e, s);
        continue;
      } catch {
        r.set(e, s);
      }
    }
    if (!r.size || !navigator.onLine) return [];
    let n = this.attachmentRepairs?.get(t);
    n ||
      ((n = (async () => {
        const e = a ?? (await this.books()).find((e) => e.id === t);
        return "available" !== e?.archive_state || e.purged ? null : this.download(e);
      })()),
      (this.attachmentRepairs ??= new Map()).set(t, n),
      n.finally(() => this.attachmentRepairs.delete(t)).catch(() => {}));
    const c = await n;
    if (!c) return [];
    const d = containsVersion(s, bundleStamp(c)),
      l = [];
    for (const e of c.attachments) {
      if (!r.has(e.id)) continue;
      await checkAttachment(e);
      const a = r.get(e.id),
        s = await verifyAttachment(e, t);
      (a?.sha256 ? a.sha256 === s : d) && l.push({ previous: a, source: { ...e, sha256: s } });
    }
    const p = await this.store.restoreAttachments(s.book, l);
    if (p.length || !l.length) return p;
    const u = await this.store.bundle(t, { unchangedSince: s.book.stamp });
    if (!u) return p;
    const h = new Map(u.attachments.map((t) => [t.id, t])),
      m = M(u),
      w = [];
    for (const { source: e } of l) {
      const a = h.get(e.id);
      if ((a || m.has(e.id)) && (a?.sha256 ? a.sha256 === e.sha256 : containsVersion(u, bundleStamp(c)))) {
        try {
          if ((await verifyAttachment(a, t, e.id, true), await checkAttachment(a), a.sha256)) continue;
        } catch {}
        w.push({ previous: a, source: e });
      }
    }
    return this.store.restoreAttachments(u.book, w);
  }
  async verifiedBundle(t, e) {
    const a = await attachmentErrors(t);
    if (!a.length) return t;
    if (!(await this.recoverAttachments(t.book.id, a, e)).length) throw a[0];
    const s = await this.store.bundle(t.book.id);
    if (s.book.stamp !== t.book.stamp) throw new Error("Тетрадь изменилась во время восстановления.");
    const i = await attachmentErrors(s);
    if (i.length) throw i[0];
    return s;
  }
  async confirm(t) {
    const { id: e, revision: a } = t.book,
      s = bundleStamp(t);
    await this.store.confirmServer(e, s, a);
  }
  async save(t, e, { repair: a = false, signal: s } = {}) {
    if (!a && "available" === e?.archive_state && e.stamp === bundleStamp(t))
      return void (await this.confirm(t));
    if ((await this.store.get("notebooks", t.book.id))?.stamp === bundleStamp(t))
      t = await this.verifiedBundle(t, e);
    else {
      const e = await attachmentErrors(t);
      if (e.length) throw e[0];
    }
    const o = bundleStamp(t),
      r = e?.stamp ?? "",
      n = this.flags(),
      c = n ? { ...t, book: { ...t.book, exportFlags: n } } : t;
    await this.transmit(t.book, o, r, () => toArchive(c), s, a ? e.revision : null);
  }
  async transmit(t, e, a, s, i, o = null) {
    const r = t.id,
      n = null !== o;
    if (t.subjectId) {
      const e = await this.store.get("subjects", t.subjectId);
      !e || (e.stamp && e.base === e.stamp) || (await this.catalog());
    }
    const c = "/draw/books/" + r + (n ? "/repair" : "");
    await submitServerArchive(
      { store: this.store, book: r, stamp: e, expected: a, variant: n ? "repair:v2:" + o : "full:v2" },
      s,
      (t) =>
        api(c, {
          method: "POST",
          body: { stamp: e, expected: a, upload: t, ...(n ? { revision: o } : {}) },
          signal: i,
          timeout: 18e4,
        }),
      i,
    );
    this.invalidate();
    await this.store.confirmServer(r, e, t.revision);
  }
  async uploadQueued(t, e) {
    if (!this.store.owner || t.deleted || t.stamp === t.id) return false;
    const a = e?.stamp ?? "",
      s = await this.store.get("settings", "server-upload:" + t.id);
    if (s?.stamp === t.stamp && s.expected === a && "full:v2" === s.variant)
      return (
        await this.transmit(t, t.stamp, a, async () => {
          const a = await this.store.bundle(t.id, { expected: t.stamp });
          if (!a || bundleStamp(a) !== t.stamp)
            throw Object.assign(new Error("Тетрадь обновилась во время повтора."), { status: 409 });
          const s = await this.verifiedBundle(a, e);
          return toArchive({ ...s, book: { ...s.book, exportFlags: this.flags() } });
        }),
        true
      );
    const i = await archiveTask(
      "snapshot",
      { owner: this.store.owner, id: t.id, stamp: t.stamp, expected: a, flags: this.flags() },
      void 0,
      () => null,
    );
    return !!i && (await this.transmit(i.book, i.book.stamp, a, () => i), true);
  }
  async repair(t, e, a) {
    if (e.book.id !== t.id || !containsVersion(e, t.stamp))
      throw Object.assign(new Error("Требуется полная копия тетради с подходящей историей."), {
        code: "DRAW_REPAIR_SOURCE",
      });
    await this.save(e, t, { repair: true, signal: a });
  }
  async restoreArchive(t) {
    const e = await fromArchive(t),
      a = (await this.books()).find((t) => t.id === e.book.id);
    if (!a || a.purged || "missing" !== (await this.verifyCheckpoint(a.id, a.stamp)))
      throw new Error("StudPulse не подтвердил потерю или повреждение архива этой тетради.");
    await this.repair(a, e);
    (await this.store.get("notebooks", a.id)) ||
      (await this.store.insert(e, { queue: false, preserveRevision: true, serverRestore: true }),
      await this.confirm(e));
    return a.id;
  }
  async beforeOpen(t, e) {
    const a = (await this.books({ cached: true })).find((e) => e.id === t);
    if (!a) return;
    if ((throwIfAborted(e), a.purged))
      throw Object.assign(new Error("Тетрадь окончательно удалена."), { code: "DRAW_NOTES_PURGED" });
    const s = await this.store.get("notebooks", t);
    if (
      "available" !== a.archive_state ||
      s?.stamp === a.stamp ||
      (s && (await this.store.get("journal", a.stamp))?.bookId === t)
    )
      return;
    const i = await this.download(a, e);
    if ((throwIfAborted(e), !s)) {
      await this.store.insert(i, { queue: false, preserveRevision: true, serverRestore: true });
      return void (await this.confirm(i));
    }
    const o = await this.store.bundle(t);
    containsVersion(i, bundleStamp(o)) &&
      (await this.store.replaceRemote(i, o.book.revision, { server: true, queue: false }),
      await this.confirm(i));
  }
  async conflictCopy(t, e, a) {
    const s = await stableId("draw-conflict:" + t.book.id + ":" + a + ":" + e);
    if ((await this.store.get("sync", s))?.purged) return;
    let i = await this.store.get("notebooks", s);
    if (!i) {
      const e = forkBundle(t, t.book.title.slice(0, 95) + " · конфликт " + a, { keepHistory: true, id: s });
      await this.store.insert(e, { preserveRevision: true });
      toast("Независимые правки сохранены в отдельной тетради.");
      i = await this.store.get("notebooks", s);
    }
    const o = await this.store.get("settings", "server-book:" + s);
    (o?.stamp && o.stamp === i.stamp) ||
      (await this.books({ cached: true })).find((t) => t.id === s) ||
      (await this.save(await this.store.bundle(s), null));
  }
  async accept(t, e, a) {
    const s = await this.store.get("notebooks", t.book.id);
    return (
      (void 0 === a || (s?.stamp ?? null) === a) &&
      (s
        ? s.stamp === bundleStamp(t) || this.replace(t, s.revision, { server: true, queue: e })
        : !this.isOpen(t.book.id) &&
          (await this.store.insert(t, { queue: e, preserveRevision: true, serverRestore: true }), true))
    );
  }
  async run(t, { pull: e = false, fresh: a = false, catalogPending: s, onProgress: i = () => {} } = {}) {
    const o = [];
    if (e || (s ?? (await this.store.catalogRecords()).some((t) => !t.stamp || t.stamp !== t.base)))
      try {
        await this.catalog();
      } catch (t) {
        o.push(t);
      }
    const r = this.store,
      [n, c, d] = await Promise.all([r.all("queue"), r.all("sync"), r.all("notebooks")]),
      l = new Map(n.map((t) => [t.id, t])),
      p = new Map(c.map((t) => [t.id, t])),
      u = c.some((t) => t.purged && !t.serverPurged && !t.serverPurgeBlocked);
    if (!e && !l.size && !u) return { errors: o, completed: 0, waiting: 0, deferred: false };
    const h = new Map((await this.books({ cached: !a && !l.size && !u })).map((t) => [t.id, t])),
      m = new Map(d.map((t) => [t.id, t])),
      w = e
        ? new Set([...m.keys(), ...h.keys()])
        : new Set([
            ...l.keys(),
            ...c.filter((t) => t.purged && !t.serverPurged && !t.serverPurgeBlocked).map((t) => t.id),
          ]),
      f = Array.from(w, (t) => ({
        id: t,
        notebookId: t,
        title: m.get(t)?.title ?? h.get(t)?.title ?? "Тетрадь",
      })),
      b = await notebookJobs(
        f,
        async ({ id: e }) => {
          const a = m.get(e),
            s = h.get(e),
            i = p.get(e),
            o = l.get(e),
            n = t?.book.id === e && t.busyForSync?.();
          if (
            n &&
            (o || s?.stamp !== a?.stamp) &&
            (!o || s?.purged || a?.deleted || t.failed || t.syncingRemote)
          )
            return false;
          if (s?.purged) {
            if (a) {
              if (this.isOpen(e)) return false;
              const t = await this.lockBook(e);
              if (!t) return false;
              try {
                const t = await r.bundle(e, { expected: a.stamp });
                if (!t) return false;
                const s = await r.get("settings", "server-book:" + e);
                o && s?.stamp !== a.stamp && (await this.conflictCopy(t, a.stamp, "StudPulse"));
                const i = a.deleted
                  ? a
                  : await r.apply(e, a.revision, "Тетрадь удалена на StudPulse", [
                      { store: "book", id: "deleted", before: null, after: new Date().toISOString() },
                    ]);
                if (!(await r.purge(e, i.deleted, { confirmedStamp: i.stamp }))) return false;
              } finally {
                t();
              }
            }
            (i?.serverPurged && !a) ||
              (await r.put("sync", { ...i, id: e, purged: true, serverPurged: true, serverStamp: s.stamp }));
            return a ? void 0 : null;
          }
          if (i?.purged && !a) {
            if (!s || i.serverPurged) return null;
            if (!s.deleted_at)
              return i.serverPurgeBlocked || (await r.put("sync", { ...i, serverPurgeBlocked: true })), null;
            const t = i.serverStamp ?? crypto.randomUUID();
            i.serverStamp || (await r.put("sync", { ...i, serverStamp: t }));
            await api("/draw/books/" + e, {
              method: "POST",
              body: { stamp: t, expected: s.stamp, purged: "1" },
            });
            await r.put("sync", { ...i, serverPurged: true, serverStamp: t });
            return void this.invalidate();
          }
          if (!a) {
            if (!s || i?.localCleared || this.isOpen(e)) return null;
            if ("available" !== s.archive_state) throw new Error("Полный архив StudPulse недоступен.");
            const t = await this.download(s);
            return !!(await this.accept(t, false)) && void (await this.confirm(t));
          }
          if (!s && !o) return null;
          if ("unavailable" === s?.archive_state) throw new Error("Хранилище Draw временно недоступно.");
          if (s?.stamp === a.stamp && "available" === s.archive_state) {
            o && (await r.confirmServer(e, a.stamp, a.revision));
            a.deleted &&
              i?.pendingPurge === a.deleted &&
              (await r.purge(e, a.deleted, { confirmedStamp: a.stamp }));
            return o ? void 0 : null;
          }
          if (o && (!s || "available" === s.archive_state) && (await this.uploadQueued(a, s))) return;
          if (n) return false;
          let c = await r.bundle(e);
          if (
            !s &&
            c.subject?.seeded &&
            bundleStamp(c) === e &&
            1 === c.journal.length &&
            !c.objects.length &&
            !c.attachments.length
          )
            return await r.clearQueue(e, a.revision), null;
          if ("missing" !== s?.archive_state) {
            if (s && !containsVersion(c, s.stamp)) {
              let t;
              c = await this.verifiedBundle(c, s);
              try {
                t = await this.download(s);
              } catch (t) {
                if (
                  ![
                    "DRAW_ARCHIVE_HASH_MISMATCH",
                    "DRAW_ARCHIVE_SIZE_MISMATCH",
                    "DRAW_ARCHIVE_FILE_MISSING",
                  ].includes(t.code)
                )
                  throw t;
                return void (await this.repair(s, c));
              }
              const a = await r.get("settings", "server-book:" + e);
              if (containsVersion(t, bundleStamp(c)) || (!o && a?.stamp === bundleStamp(c)))
                return !!(await this.accept(t, false, bundleStamp(c))) && void (await this.confirm(t));
              const i = await mergeBundles(c, t);
              if (i) {
                if (!(await this.accept(i, true, bundleStamp(c)))) return false;
                c = i;
              } else await this.conflictCopy(t, s.stamp, "StudPulse");
            }
            await this.save(c, s);
            c.book.deleted &&
              i?.pendingPurge === c.book.deleted &&
              (await r.purge(e, c.book.deleted, { confirmedStamp: bundleStamp(c) }));
          } else await this.repair(s, c);
        },
        2,
        i,
      );
    return { ...b, errors: [...o, ...b.errors], deferred: b.waiting > 0 };
  }
}
