import { timeoutSignal as S } from "./core/binary.js?v=4";
import {
  defaults as P,
  makeNotebook as E,
  makePage as b,
  localDay as O,
  stableId as k,
  uuid as C,
} from "./core/model.js?v=120";
import { Store as I } from "./storage/db.js?v=130";
import { DriveSync as j } from "./sync/drive.js?v=139";
import { ServerSync as x } from "./sync/server.js?v=135";
import { Library as D } from "./ui/library.js?v=132";
import { esc as L, toast as g } from "./ui/dom.js?v=117";
import { api as u, setCsrf as R } from "../../js/api.js?v=123";
import {
  applyAppearance as w,
  bindDrawOfflineOwner as y,
  drawOfflineOwner as f,
} from "../../js/offline.js?v=119";
import { SyncIndicator as N } from "./ui/sync-indicator.js?v=126";
(function () {
  const h = (e) =>
      e instanceof Element &&
      (e.isContentEditable ||
        !!e.closest(
          "textarea,input:is(:not([type]),[type=text],[type=search],[type=url],[type=email],[type=tel],[type=password],[type=number])",
        )),
    s = (e) => {
      const i = (e.type === "copy" || e.type === "cut") && h(document.activeElement);
      !h(e.target) && !i && e.preventDefault();
    };
  for (const e of ["contextmenu", "selectstart", "copy", "cut", "dragstart"])
    document.addEventListener(e, s, { capture: !0 });
})();
const A = "sp-draw-owner",
  c = new URLSearchParams(location.search),
  m = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
  T = () => {
    const h = c.get("back") ?? "";
    return /^\/(?:schedule|homework|subjects\/[a-f0-9-]{36})(?:[?][^#]*)?$/i.test(h) ? h : "/schedule";
  };
class q {
  media = matchMedia("(prefers-color-scheme: dark)");
  async identify() {
    const s = f(),
      e = () => {
        const t = f();
        if (t) return { owner: t, online: !1 };
        throw new Error(
          "Срок офлайн-доступа истёк или устройство ещё не подключалось. Войдите в StudPulse с интернетом.",
        );
      };
    if (!navigator.onLine) return e();
    const i = new AbortController(),
      r = setTimeout(() => i.abort(), s ? 4500 : 15e3);
    try {
      const t = await u("/session", { signal: i.signal });
      if (!t.user || !m.test(t.user.id))
        throw Object.assign(new Error("Войдите в StudPulse, чтобы открыть блокноты."), { status: 401 });
      return R(t.csrf), y(t.user), { owner: { id: t.user.id, until: t.user.offlineUntil }, online: !0 };
    } catch (t) {
      if (t.status === 401 || t.status === 403) throw (y(null), t);
      if (!navigator.onLine || [0, 502, 503, 504].includes(t.status)) return e();
      throw t;
    } finally {
      clearTimeout(r);
    }
  }
  async start() {
    const { owner: s, online: e } = await this.identify();
    (this.online = e),
      (this.sessionCheckedAt = e ? Date.now() : 0),
      (this.owner = s.id),
      (this.store = await new I().open(this.owner));
    const i = await this.store.get("settings", "app");
    (this.settings = P(i?.value)),
      i &&
        JSON.stringify(i.value) !== JSON.stringify(this.settings) &&
        (await this.store.put("settings", { ...i, value: this.settings }));
    const r = await this.store.get("settings", "studpulse-appearance");
    if (((this.appearance = r?.value), this.appearance)) {
      const { theme: n, accent: o, neon: d, lessonColors: l, menu: p, hiddenMenu: v } = this.appearance;
      (this.appearance = { theme: n, accent: o, neon: d, lessonColors: l, menu: p, hiddenMenu: v }),
        JSON.stringify(r.value) !== JSON.stringify(this.appearance) &&
          (await this.store.put("settings", { ...r, value: this.appearance }));
    }
    const t = e
      ? u("/settings", { timeout: 2200 })
          .then(async (n) => {
            (this.appearance = n.preferences),
              await Promise.all([
                this.pullPens(n.preferences.drawPens),
                this.store.put("settings", { id: "studpulse-appearance", value: this.appearance }),
              ]),
              w(this.appearance);
          })
          .catch(() => {})
      : null;
    w(this.appearance),
      this.media.addEventListener("change", () => w(this.appearance)),
      "BroadcastChannel" in window &&
        new BroadcastChannel("studpulse-auth").addEventListener("message", (n) => {
          n.data?.type === "logout" ? (y(null), this.lock()) : this.verifySession().catch(() => {});
        }),
      addEventListener("storage", ({ key: n }) => {
        n === A && f()?.id !== this.owner && this.lock();
      }),
      (this.server = new x(this.store, {
        isOpen: (n) => n === this.editor?.book.id || n === this.openingId,
        replace: (...n) => this.replaceFromServer(...n),
        flags: () => this.settings.flags,
      })),
      (this.sync = new j(this)),
      (this.syncIndicator = new N(this, this.store)),
      (this.library = new D(this)),
      await Promise.all([e ? this.server.readCatalog({ timeout: 1600 }).catch(() => {}) : null, t]),
      await this.library.refresh();
    for (const n of document.querySelectorAll(".draw-return")) n.href = T();
    (document.querySelector("#draw-loading").hidden = !0),
      (this.library.root.hidden = !1),
      "serviceWorker" in navigator &&
        navigator.serviceWorker
          .register("/service-worker.js", { updateViaCache: "none" })
          .then(() => navigator.serviceWorker.ready)
          .then((n) => n.active?.postMessage("warm-draw"))
          .catch(() => {});
    const a = c.get("book");
    m.test(a ?? "") ? await this.open(a).catch((n) => g(n.message, !0)) : this.context(),
      this.sync.start(),
      e &&
        this.seedSubjects()
          .then(() => {
            if ((this.sync.schedule(), !this.editor)) return this.library.refresh();
          })
          .catch(() => {});
  }
  lock() {
    (document.querySelector("#library").hidden = !0),
      (document.querySelector("#editor").hidden = !0),
      location.replace("/login");
  }
  async verifySession() {
    try {
      const { owner: s, online: e } = await this.identify();
      if (s.id !== this.owner) throw (this.lock(), new Error("Аккаунт StudPulse изменился."));
      return (this.online = e), (this.sessionCheckedAt = e ? Date.now() : 0), e;
    } catch (s) {
      throw ((s.status !== 401 && s.status !== 403) || this.lock(), s);
    }
  }
  async seedSubjects() {
    const { items: s } = await u("/subjects");
    for (const e of s) {
      if (!m.test(e.id)) continue;
      const i = await k(this.owner + ":" + (e.term_id ?? "") + ":" + e.id),
        r = "seed:" + i,
        t = await this.store.get("subjects", e.id);
      if (t?.deleted || t?.seeded) continue;
      const a = await this.store.get("notebooks", i),
        n = { id: e.id, title: t?.title ?? e.title.slice(0, 120), color: t?.color ?? "#dfb875", seeded: !0 };
      if ((await this.store.get("settings", r)) || a || (await this.store.get("sync", i))?.purged) {
        await this.store.saveSubject(n);
        continue;
      }
      const o = E(e.title.slice(0, 120), e.id, "#dfb875");
      o.id = i;
      const d = b(o.id, {});
      d.id = await k(o.id + ":first-page");
      try {
        await this.store.insert(
          { book: { ...o, pageIds: [d.id] }, subject: n, pages: [d] },
          { initialStamp: o.id, queue: !1 },
        );
      } catch (l) {
        if (l.name !== "ConstraintError") throw l;
      }
      t && (await this.store.saveSubject(n)), await this.store.put("settings", { id: r });
    }
  }
  context() {
    const s = c.get("subject"),
      e = this.library.subjects.filter((n) => n.title === (c.get("subjectTitle") || "")),
      i = s || (e.length === 1 ? e[0].id : null);
    if (!c.get("lesson") && !c.get("homework")) return;
    const r = this.library.books.filter((n) => !(n.deleted || (i && n.subjectId !== i))),
      t = (c.get("title") || "Учебная запись").slice(0, 120),
      a = document.createElement("section");
    if (((a.className = "draw-context"), (a.innerHTML = "<strong>" + L(t) + "</strong>"), r.length)) {
      const n = document.createElement("select");
      n.setAttribute("aria-label", "Блокнот");
      for (const d of r) n.add(new Option(d.title, d.id));
      const o = document.createElement("button");
      (o.type = "button"),
        (o.className = "primary"),
        (o.textContent = "Добавить страницу"),
        (o.onclick = async () => {
          o.disabled = !0;
          try {
            await this.appendContext(n.value, t);
          } catch (d) {
            g(d.message, !0);
          } finally {
            o.disabled = !1;
          }
        }),
        a.append(n, o);
    } else {
      const n = document.createElement("p");
      (n.textContent = "Создайте блокнот, затем выберите его для записи."), a.append(n);
    }
    document.querySelector(".draw-context")?.remove(), this.library.view.before(a);
  }
  async appendContext(s, e) {
    const i = await this.store.get("notebooks", s);
    if (!i || i.deleted) throw new Error("Этот блокнот недоступен.");
    const r = await this.store.get("pages", i.pageIds.at(-1)),
      t = b(i.id, r);
    t.studpulse = c.has("homework")
      ? { homeworkId: c.get("homework") }
      : {
          lessonRef: c.get("lesson"),
          date: c.get("date"),
          teacher: c.get("teacher"),
          type: c.get("type"),
          number: c.get("number"),
        };
    const a = [e, c.get("type"), c.get("teacher"), c.get("number") ? "пара " + c.get("number") : null]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 120),
      n = c.get("date"),
      o = /^\d{4}-\d{2}-\d{2}$/.test(n ?? "") && Number.isFinite(Date.parse(n)) ? n : O(),
      d = (c.get("type") || "").toLocaleLowerCase("ru"),
      l = c.has("homework")
        ? "homework"
        : d.includes("лаборатор")
          ? "lab"
          : d.includes("лекц")
            ? "lecture"
            : "practice",
      p = {
        id: C(),
        bookId: i.id,
        pageId: t.id,
        type: "flag",
        created: new Date().toISOString(),
        order: Date.now(),
        category: l,
        title: a,
        date: o + "T12:00:00.000Z",
        x: 24,
        y: 24,
        w: 144,
        h: 34,
      };
    await this.store.apply(
      i.id,
      i.revision,
      c.has("homework") ? "Домашнее задание: " + e : "Занятие: " + e,
      [
        { store: "pages", id: t.id, before: null, after: t },
        { store: "book", id: "pageIds", before: i.pageIds, after: [...i.pageIds, t.id] },
        { store: "objects", id: p.id, before: null, after: p },
      ],
      { pageId: t.id },
    ),
      this.sync.schedule(),
      await this.open(i.id, t.id);
  }
  async pullPens(s) {
    const e = this.settings.pendingPens ?? {},
      i = { ...this.settings.pens, ...s, ...e };
    (this.settings = { ...this.settings, pens: i, pen: i[this.settings.pen.kind] }),
      await this.store.put("settings", { id: "app", value: this.settings }),
      this.editor?.optionsOpen && this.editor.paintOptions();
  }
  async syncPens() {
    let s = await u("/settings", { timeout: 4500 });
    for (let e = 0; e < 2; e++) {
      const i = this.settings.pendingPens ?? {};
      if (!Object.keys(i).length) return void (await this.pullPens(s.preferences.drawPens));
      try {
        const r = await u("/settings", {
            method: "PATCH",
            body: {
              revision: s.revision,
              preferences: { ...s.preferences, drawPens: { ...s.preferences.drawPens, ...i } },
            },
          }),
          t = { ...this.settings.pendingPens };
        for (const [a, n] of Object.entries(i)) t[a] === n && delete t[a];
        return (
          (this.settings = { ...this.settings, pendingPens: t }),
          void (await this.pullPens(r.preferences.drawPens))
        );
      } catch (r) {
        if (r.code !== "VERSION_CONFLICT" || e === 1) throw r;
        s = await u("/settings", { timeout: 4500 });
      }
    }
  }
  async set(s) {
    const e = this.settings,
      i = { ...e.pendingPens };
    for (const [t, a] of Object.entries(s.pens ?? {})) e.pens[t] !== a && (i[t] = a);
    const r = { ...e, ...s, pendingPens: i };
    this.settings = r;
    try {
      await this.store.put("settings", { id: "app", value: r });
    } catch (t) {
      throw (this.settings === r && (this.settings = e), t);
    }
    s.autoSync !== !0 || e.autoSync
      ? s.pens && Object.keys(i).length && this.sync?.schedule()
      : this.sync?.schedule(0, { pull: !0, drive: !0, reconnect: !0 });
  }
  async replaceFromServer(s, e, i) {
    const r = s.book.id,
      t = this.editor;
    if (this.openingId === r) return !1;
    if (t?.book.id !== r) return await this.store.replaceRemote(s, e, i), !0;
    if (t.book.revision !== e || t.busyForSync()) return !1;
    (t.syncingRemote = !0), (t.root.inert = !0);
    try {
      if ((await t.rememberPosition(!0), this.editor !== t || t.busyForSync())) return !1;
      if ((await this.store.replaceRemote(s, e, i), t.destroy(), (this.editor = null), s.book.deleted))
        return await this.library.refresh(), (this.library.root.hidden = !1), !0;
      const a = await this.store.get("notebooks", r);
      this.editor = new t.constructor(this, a, s.attachments);
      try {
        await this.editor.mount();
      } catch (n) {
        throw (await this.close(), n);
      }
      return !0;
    } finally {
      (t.syncingRemote = !1), (t.root.inert = !1);
    }
  }
  async lockDeviceBook(s) {
    return navigator.locks
      ? new Promise((e, i) => {
          navigator.locks
            .request("studpulse:draw-book:" + this.owner + ":" + s, { ifAvailable: !0 }, (r) => {
              if (r) return new Promise((t) => e(t));
              e(null);
            })
            .catch(i);
        })
      : () => {};
  }
  async open(s, e = null) {
    if (this.editor || this.opening) return;
    let i;
    (this.opening = !0), (this.openingId = s);
    try {
      if (((i = await this.lockDeviceBook(s)), !i)) throw new Error("Тетрадь открыта в другой вкладке.");
      const r = await this.store.get("notebooks", s);
      if (this.online && navigator.onLine)
        try {
          await this.server.beforeOpen(s, r ? S(1500) : void 0);
        } catch (d) {
          if (!r || d.code === "DRAW_NOTES_PURGED") throw d;
          g(d.message || "Не удалось проверить версию тетради.", !0);
        }
      const [t, a, { Editor: n }] = await Promise.all([
        this.store.get("notebooks", s),
        this.store.by("attachments", "bookId", s),
        import("./ui/editor.js?v=134"),
      ]);
      if (!t || t.deleted)
        throw new Error("Тетрадь недоступна на устройстве. Проверьте подключение и серверную копию.");
      const o = new n(this, t, a);
      (o.openingHistory = !0),
        (this.editor = o),
        (this.editorRelease = i),
        (i = null),
        (this.library.root.hidden = !0);
      try {
        await o.mount();
        if (e) await o.show(e);
        // Start compaction before accepting edits. IndexedDB orders later writes behind it.
        const history = this.store.opened(s);
        o.openingHistory = false;
        await history.catch((error) => o.report(error));
      } catch (d) {
        throw (await this.close(), d);
      }
    } finally {
      i?.(), (this.opening = !1), (this.openingId = null);
    }
  }
  async close(s = !1) {
    this.editor?.thumbnailObserver?.disconnect(),
      this.editor?.destroy(),
      (this.editor = null),
      this.editorRelease?.(),
      (this.editorRelease = null),
      s && this.library.go("settings"),
      await this.library.refresh(),
      (this.library.root.hidden = !1),
      this.syncIndicator.refresh(),
      this.context(),
      this.sync.deferred && this.sync.schedule(0, { pull: !0, drive: !0, reconnect: !0 });
  }
}
new q().start().catch((h) => {
  const s = document.querySelector("#draw-loading");
  s.textContent = h.message || "Не удалось открыть блокноты.";
  const e = document.createElement("a");
  (e.href = "/login"), (e.textContent = "Войти в StudPulse"), s.append(" ", e);
});
