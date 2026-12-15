import { attachmentIssue as L, throwIfAborted as j } from "../core/binary.js?v=4";
import { verifyAttachment as I } from "../storage/db.js?v=130";
import { api as y } from "../../../js/api.js?v=123";
import { stableId as U } from "../core/model.js?v=120";
import {
  checkAttachment as C,
  forkBundle as x,
  fromArchive as q,
  toArchive as T,
  readDrawResponse as B,
} from "../export/files.js?v=133";
import { toast as H } from "../ui/dom.js?v=117";
import { notebookJobs as N } from "./jobs.js?v=120";
import { mergeBundles as W } from "./merge.js?v=127";
import { rememberArchive as F, submitServerArchive as z } from "./uploads.js?v=15";
export const bundleStamp = (w) => w.journal.at(-1)?.id ?? w.book.id;
export function containsVersion(w, t) {
  return bundleStamp(w) === t || w.journal.some((o) => o.id === t || o.mergedFrom?.includes(t));
}
function M(w) {
  const t = new Set([w.book.cover]),
    o = (s) => {
      if (s) for (const e of [s.pdf?.attachment, s.attachment, s.fontAttachment]) e && t.add(e);
    };
  for (const s of [...w.pages, ...w.objects]) o(s);
  for (const s of w.journal)
    for (const e of s.changes)
      o(e.before), o(e.after), e.store === "book" && e.id === "cover" && (t.add(e.before), t.add(e.after));
  return t.delete(null), t.delete(void 0), t;
}
async function E(w) {
  const t = new Map(w.attachments.map((s) => [s.id, s])),
    o = [];
  for (const s of new Set([...M(w), ...t.keys()])) {
    const e = t.get(s);
    try {
      await I(e, w.book.id, s), await C(e);
    } catch (i) {
      o.push(i.code === "DRAW_ATTACHMENT" ? i : L("storage", w.book.id, s, e, i));
    }
  }
  return o;
}
export class ServerSync {
  constructor(
    t,
    {
      isOpen: o = () => !1,
      replace: s = (i, r, n) => t.replaceRemote(i, r, n).then(() => !0),
      flags: e = () => null,
    } = {},
  ) {
    (this.store = t), (this.isOpen = o), (this.replace = s), (this.flags = e);
  }
  async books({ cached: t = !1 } = {}) {
    return t && this.bookList?.until > Date.now()
      ? this.bookList.items
      : (this.bookListRequest ||
          (this.bookListRequest = (async () => {
            const o =
              this.bookList ?? (await this.store.get("settings", "server-books-index").catch(() => null));
            let s = null;
            const e = {
                timeout: 6e3,
                onResponse: (h) => {
                  s = h.headers.get("ETag");
                },
              },
              i = o?.etag && Array.isArray(o.items);
            let r = await y("/draw/books", i ? { ...e, headers: { "If-None-Match": o.etag } } : e);
            r?.notModified && !i && (r = await y("/draw/books", e));
            const n = r?.notModified ? o.items : r?.items;
            if (!Array.isArray(n)) throw new Error("Сервер Draw вернул неполный список тетрадей.");
            return (
              (this.bookList = {
                id: "server-books-index",
                items: n,
                etag: r?.notModified ? o.etag : s,
                until: Date.now() + 12e3,
              }),
              r?.notModified || (await this.store.put("settings", this.bookList).catch(() => {})),
              n
            );
          })().finally(() => {
            this.bookListRequest = null;
          })),
        this.bookListRequest);
  }
  async readCatalog(t) {
    const { items: o } = await y("/draw/catalog", t);
    this.catalogPrefetch = { items: o, until: Date.now() + 4e3 };
    const s = new Map((await this.store.catalogRecords()).map((e) => [e.kind + ":" + e.id, e]));
    for (const e of o) {
      const i = s.get(e.kind + ":" + e.id);
      (!i || (typeof i.stamp == "string" && i.stamp === i.base && i.stamp !== e.stamp)) &&
        (await this.store.writeCatalog({ ...e, base: e.stamp }, i?.stamp ?? null));
    }
  }
  async catalog() {
    const t = (i) => i.kind + ":" + i.id,
      o = this.catalogPrefetch;
    this.catalogPrefetch = null;
    const { items: s } = o && Date.now() < o.until ? o : await y("/draw/catalog"),
      e = new Map(s.map((i) => [t(i), i]));
    for (const i of await this.store.catalogRecords()) {
      const r = e.get(t(i));
      e.delete(t(i));
      const n = i.base ?? "";
      if (r && i.stamp === r.stamp) {
        n !== r.stamp && (await this.store.writeCatalog({ ...r, base: r.stamp }, i.stamp));
        continue;
      }
      if (r && i.stamp && i.stamp === n) {
        await this.store.writeCatalog({ ...r, base: r.stamp }, i.stamp ?? null);
        continue;
      }
      if (!r || r.stamp === n) {
        const m = i.stamp ?? crypto.randomUUID();
        let f = { kind: i.kind, stamp: m, expected: n, data: i.data };
        if (i.kind === "handwriting") {
          f = new FormData();
          for (const [v, u] of Object.entries({
            kind: i.kind,
            stamp: m,
            expected: n,
            profile: JSON.stringify(i.data),
          }))
            f.append(v, u);
        }
        await y("/draw/catalog/" + i.id, { method: "POST", body: f }),
          await this.store.writeCatalog({ ...i, stamp: m, base: m }, i.stamp ?? null);
        continue;
      }
      let h = i.data;
      if (i.kind === "handwriting") {
        const m = Object.entries(h.glyphs).filter(
          ([f, v]) => JSON.stringify(v) !== JSON.stringify(i.baseData?.glyphs?.[f]),
        );
        h = {
          title: h.title === i.baseData?.title ? r.data.title : h.title,
          glyphs: { ...r.data.glyphs, ...Object.fromEntries(m) },
        };
      }
      await this.store.writeCatalog(
        { ...i, data: h, stamp: crypto.randomUUID(), base: r.stamp, baseData: r.data },
        i.stamp,
      ),
        (this.catalogPending = !0);
    }
    for (const i of e.values()) await this.store.writeCatalog({ ...i, base: i.stamp }, null);
    this.catalogPending && ((this.catalogPending = !1), await this.catalog());
  }
  invalidate() {
    this.bookList && (this.bookList.until = 0);
  }
  async verifyCheckpoint(t, o) {
    const s = await y("/draw/books/" + encodeURIComponent(t) + "?verify=1&stamp=" + encodeURIComponent(o), {
      timeout: 18e4,
    });
    if (s?.stamp !== o) throw new Error("StudPulse не подтвердил версию тетради.");
    return s.archiveState;
  }
  async download(t, o) {
    const s = "/api/v1/draw/books/" + encodeURIComponent(t.id) + "?stamp=" + encodeURIComponent(t.stamp),
      e = await B(s, {
        signal: o,
        size: t.archive_bytes,
        sha256: t.sha256,
        onArchive: (i, r, n) =>
          r.book.id === t.id && bundleStamp(r) === t.stamp ? F(this.store, t.id, t.stamp, i, n) : null,
      });
    if (
      e.book.id !== t.id ||
      bundleStamp(e) !== t.stamp ||
      (e.journal.length && e.journal.at(-1).revision !== e.book.revision)
    )
      throw new Error("Архив не соответствует версии StudPulse.");
    return e;
  }
  async recoverAttachments(t, o, s = null) {
    const e = await this.store.bundle(t),
      i = new Map(e.attachments.map((c) => [c.id, c])),
      r = M(e),
      n = new Map();
    for (const c of o) {
      const a = c.attachmentId;
      if (!r.has(a) && !i.has(a)) continue;
      const d = i.get(a);
      try {
        await I(d, t, a, !0), await C(d), d.sha256 || n.set(a, d);
        continue;
      } catch {
        n.set(a, d);
      }
    }
    if (!n.size || !navigator.onLine) return [];
    let h = this.attachmentRepairs?.get(t);
    h ||
      ((h = (async () => {
        const c = s ?? (await this.books()).find((a) => a.id === t);
        return c?.archive_state !== "available" || c.purged ? null : this.download(c);
      })()),
      (this.attachmentRepairs ??= new Map()).set(t, h),
      h.finally(() => this.attachmentRepairs.delete(t)).catch(() => {}));
    const m = await h;
    if (!m) return [];
    const f = containsVersion(e, bundleStamp(m)),
      v = [];
    for (const c of m.attachments) {
      if (!n.has(c.id)) continue;
      await C(c);
      const a = n.get(c.id),
        d = await I(c, t);
      (a?.sha256 ? a.sha256 === d : f) && v.push({ previous: a, source: { ...c, sha256: d } });
    }
    const u = await this.store.restoreAttachments(e.book, v);
    if (u.length || !v.length) return u;
    const k = await this.store.bundle(t);
    if (k.book.stamp === e.book.stamp) return u;
    const R = new Map(k.attachments.map((c) => [c.id, c])),
      _ = M(k),
      P = [];
    for (const { source: c } of v) {
      const a = R.get(c.id);
      if ((a || _.has(c.id)) && (a?.sha256 ? a.sha256 === c.sha256 : containsVersion(k, bundleStamp(m)))) {
        try {
          if ((await I(a, t, c.id, !0), await C(a), a.sha256)) continue;
        } catch {}
        P.push({ previous: a, source: c });
      }
    }
    return this.store.restoreAttachments(k.book, P);
  }
  async verifiedBundle(t, o) {
    const s = await E(t);
    if (!s.length) return t;
    if (!(await this.recoverAttachments(t.book.id, s, o)).length) throw s[0];
    const e = await this.store.bundle(t.book.id);
    if (e.book.stamp !== t.book.stamp) throw new Error("Тетрадь изменилась во время восстановления.");
    const i = await E(e);
    if (i.length) throw i[0];
    return e;
  }
  async confirm(t) {
    const { id: o, revision: s } = t.book,
      e = bundleStamp(t);
    await this.store.confirmServer(o, e, s);
  }
  async save(t, o, { repair: s = !1, signal: e } = {}) {
    if (!s && o?.archive_state === "available" && o.stamp === bundleStamp(t)) {
      await this.confirm(t);
      return;
    }
    if ((await this.store.get("notebooks", t.book.id))?.stamp === bundleStamp(t))
      t = await this.verifiedBundle(t, o);
    else {
      const u = await E(t);
      if (u.length) throw u[0];
    }
    const { id: r } = t.book,
      n = bundleStamp(t),
      h = o?.stamp ?? "";
    if (t.subject) {
      const u = await this.store.get("subjects", t.subject.id);
      !u || (u.stamp && u.base === u.stamp) || (await this.catalog());
    }
    const m = "/draw/books/" + r + (s ? "/repair" : ""),
      f = this.flags(),
      v = f ? { ...t, book: { ...t.book, exportFlags: f } } : t;
    await z(
      {
        store: this.store,
        book: r,
        stamp: n,
        expected: h,
        variant: s ? "repair:v2:" + o.revision : "full:v2",
      },
      () => T(v),
      (u) =>
        y(m, {
          method: "POST",
          body: { stamp: n, expected: h, upload: u, ...(s ? { revision: o.revision } : {}) },
          signal: e,
          timeout: 18e4,
        }),
      e,
    ),
      this.invalidate(),
      await this.confirm(t);
  }
  async repair(t, o, s) {
    if (o.book.id !== t.id || !containsVersion(o, t.stamp))
      throw Object.assign(new Error("Требуется полная копия тетради с подходящей историей."), {
        code: "DRAW_REPAIR_SOURCE",
      });
    await this.save(o, t, { repair: !0, signal: s });
  }
  async restoreArchive(t) {
    const o = await q(t),
      s = (await this.books()).find((e) => e.id === o.book.id);
    if (!s || s.purged || (await this.verifyCheckpoint(s.id, s.stamp)) !== "missing")
      throw new Error("StudPulse не подтвердил потерю или повреждение архива этой тетради.");
    return (
      await this.repair(s, o),
      (await this.store.get("notebooks", s.id)) ||
        (await this.store.insert(o, { queue: !1, preserveRevision: !0, serverRestore: !0 }),
        await this.confirm(o)),
      s.id
    );
  }
  async beforeOpen(t, o) {
    const s = (await this.books({ cached: !0 })).find((n) => n.id === t);
    if (!s) return;
    if ((j(o), s.purged))
      throw Object.assign(new Error("Тетрадь окончательно удалена."), { code: "DRAW_NOTES_PURGED" });
    const e = await this.store.get("notebooks", t);
    if (
      s.archive_state !== "available" ||
      e?.stamp === s.stamp ||
      (e && (await this.store.get("journal", s.stamp))?.bookId === t)
    )
      return;
    const i = await this.download(s, o);
    if ((j(o), !e))
      return (
        await this.store.insert(i, { queue: !1, preserveRevision: !0, serverRestore: !0 }),
        void (await this.confirm(i))
      );
    const r = await this.store.bundle(t);
    containsVersion(i, bundleStamp(r)) &&
      (await this.store.replaceRemote(i, r.book.revision, { server: !0, queue: !1 }), await this.confirm(i));
  }
  async conflictCopy(t, o, s) {
    const e = await U("draw-conflict:" + t.book.id + ":" + s + ":" + o);
    if ((await this.store.get("sync", e))?.purged) return;
    let i = await this.store.get("notebooks", e);
    if (!i) {
      const n = x(t, t.book.title.slice(0, 95) + " · конфликт " + s, { keepHistory: !0, id: e });
      await this.store.insert(n, { preserveRevision: !0 }),
        H("Независимые правки сохранены в отдельной тетради."),
        (i = await this.store.get("notebooks", e));
    }
    const r = await this.store.get("settings", "server-book:" + e);
    (r?.stamp && r.stamp === i.stamp) ||
      (await this.books({ cached: !0 })).find((n) => n.id === e) ||
      (await this.save(await this.store.bundle(e), null));
  }
  async accept(t, o, s) {
    const e = await this.store.get("notebooks", t.book.id);
    return (
      (s === void 0 || (e?.stamp ?? null) === s) &&
      (e
        ? e.stamp === bundleStamp(t) || this.replace(t, e.revision, { server: !0, queue: o })
        : !this.isOpen(t.book.id) &&
          (await this.store.insert(t, { queue: o, preserveRevision: !0, serverRestore: !0 }), !0))
    );
  }
  async run(t, { pull: o = !1, fresh: s = !1, catalogPending, onProgress: e = () => {} } = {}) {
    const i = [];
    if (
      o ||
      (catalogPending ?? (await this.store.catalogRecords()).some((a) => !a.stamp || a.stamp !== a.base))
    )
      try {
        await this.catalog();
      } catch (a) {
        i.push(a);
      }
    const r = this.store,
      [n, h, m] = await Promise.all([r.all("queue"), r.all("sync"), r.all("notebooks")]),
      f = new Map(n.map((a) => [a.id, a])),
      v = new Map(h.map((a) => [a.id, a])),
      u = h.some((a) => a.purged && !a.serverPurged && !a.serverPurgeBlocked);
    if (!o && !f.size && !u) return { errors: i, completed: 0, waiting: 0, deferred: !1 };
    const k = new Map((await this.books({ cached: !s && !f.size && !u })).map((a) => [a.id, a])),
      R = new Map(m.map((a) => [a.id, a])),
      _ = o
        ? new Set([...R.keys(), ...k.keys()])
        : new Set([
            ...f.keys(),
            ...h.filter((a) => a.purged && !a.serverPurged && !a.serverPurgeBlocked).map((a) => a.id),
          ]),
      P = Array.from(_, (a) => ({
        id: a,
        notebookId: a,
        title: R.get(a)?.title ?? k.get(a)?.title ?? "Тетрадь",
      })),
      c = await N(
        P,
        async ({ id: a }) => {
          const d = R.get(a),
            l = k.get(a),
            b = v.get(a),
            S = f.get(a);
          if (t?.book.id === a && t.busyForSync?.() && (S || l?.stamp !== d?.stamp)) return !1;
          if (l?.purged) {
            if (d) {
              if (this.isOpen(a)) return !1;
              const g = await r.get("settings", "server-book:" + a),
                D = await r.bundle(a);
              S && g?.stamp !== d.stamp && (await this.conflictCopy(D, d.stamp, "StudPulse"));
              const A =
                d.deleted ??
                (
                  await r.apply(a, d.revision, "Тетрадь удалена на StudPulse", [
                    { store: "book", id: "deleted", before: null, after: new Date().toISOString() },
                  ])
                ).deleted;
              await r.purge(a, A);
            }
            return (
              (b?.serverPurged && !d) ||
                (await r.put("sync", { ...b, id: a, purged: !0, serverPurged: !0, serverStamp: l.stamp })),
              d ? void 0 : null
            );
          }
          if (b?.purged && !d) {
            if (!l || b.serverPurged) return null;
            if (!l.deleted_at)
              return b.serverPurgeBlocked || (await r.put("sync", { ...b, serverPurgeBlocked: !0 })), null;
            const g = b.serverStamp ?? crypto.randomUUID();
            return (
              b.serverStamp || (await r.put("sync", { ...b, serverStamp: g })),
              await y("/draw/books/" + a, {
                method: "POST",
                body: { stamp: g, expected: l.stamp, purged: "1" },
              }),
              await r.put("sync", { ...b, serverPurged: !0, serverStamp: g }),
              void this.invalidate()
            );
          }
          if (!d) {
            if (!l || b?.localCleared || this.isOpen(a)) return null;
            if (l.archive_state !== "available") throw new Error("Полный архив StudPulse недоступен.");
            const g = await this.download(l);
            return !!(await this.accept(g, !1)) && void (await this.confirm(g));
          }
          if (!l && !S) return null;
          if (l?.archive_state === "unavailable") throw new Error("Хранилище Draw временно недоступно.");
          if (l?.stamp === d.stamp && l.archive_state === "available")
            return (
              S && (await r.confirmServer(a, d.stamp, d.revision)),
              d.deleted &&
                b?.pendingPurge === d.deleted &&
                (await r.purge(a, d.deleted, { confirmedStamp: d.stamp })),
              S ? void 0 : null
            );
          let p = await r.bundle(a);
          if (
            !l &&
            p.subject?.seeded &&
            bundleStamp(p) === a &&
            p.journal.length === 1 &&
            !p.objects.length &&
            !p.attachments.length
          )
            return await r.clearQueue(a, d.revision), null;
          if (l?.archive_state !== "missing") {
            if (l && !containsVersion(p, l.stamp)) {
              p = await this.verifiedBundle(p, l);
              let g;
              try {
                g = await this.download(l);
              } catch (O) {
                if (
                  ![
                    "DRAW_ARCHIVE_HASH_MISMATCH",
                    "DRAW_ARCHIVE_SIZE_MISMATCH",
                    "DRAW_ARCHIVE_FILE_MISSING",
                  ].includes(O.code)
                )
                  throw O;
                return void (await this.repair(l, p));
              }
              const D = await r.get("settings", "server-book:" + a);
              if (containsVersion(g, bundleStamp(p)) || (!S && D?.stamp === bundleStamp(p)))
                return !!(await this.accept(g, !1, bundleStamp(p))) && void (await this.confirm(g));
              const A = await W(p, g);
              if (A) {
                if (!(await this.accept(A, !0, bundleStamp(p)))) return !1;
                p = A;
              } else await this.conflictCopy(g, l.stamp, "StudPulse");
            }
            await this.save(p, l),
              p.book.deleted &&
                b?.pendingPurge === p.book.deleted &&
                (await r.purge(a, p.book.deleted, { confirmedStamp: bundleStamp(p) }));
          } else await this.repair(l, p);
        },
        2,
        e,
      );
    return { ...c, errors: [...i, ...c.errors], deferred: c.waiting > 0 };
  }
}
