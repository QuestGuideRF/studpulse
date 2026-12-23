import { timeoutSignal } from "./core/binary.js?v=6";
import { defaults, makeNotebook, makePage, localDay, stableId, uuid } from "./core/model.js?v=121";
import { Store } from "./storage/db.js?v=136";
import { DriveSync } from "./sync/drive.js?v=149";
import { ServerSync } from "./sync/server.js?v=145";
import { Library } from "./ui/library.js?v=142";
import { esc, toast } from "./ui/dom.js?v=118";
import { api, setCsrf, bindDrawRequests } from "../../js/api.js?v=130";
import { applyAppearance, bindDrawOfflineOwner, drawOfflineOwner } from "../../js/offline.js?v=124";
import { SyncIndicator } from "./ui/sync-indicator.js?v=127";
!(function () {
  const e = (e) =>
      e instanceof Element &&
      (e.isContentEditable ||
        !!e.closest(
          "textarea,input:is(:not([type]),[type=text],[type=search],[type=url],[type=email],[type=tel],[type=password],[type=number])",
        )),
    t = (t) => {
      const s = ("copy" === t.type || "cut" === t.type) && e(document.activeElement);
      !e(t.target) && !s && t.preventDefault();
    };
  for (const e of ["contextmenu", "selectstart", "copy", "cut", "dragstart"])
    document.addEventListener(e, t, { capture: true });
})();
const A = "sp-draw-owner",
  queryParams = new URLSearchParams(location.search),
  uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
  T = () => {
    const e = queryParams.get("back") ?? "";
    return /^\/(?:schedule|homework|subjects\/[a-f0-9-]{36})(?:[?][^#]*)?$/i.test(e) ? e : "/schedule";
  };
class DrawApp {
  media = matchMedia("(prefers-color-scheme: dark)");
  async identify() {
    const e = drawOfflineOwner(),
      t = () => {
        const e = drawOfflineOwner();
        if (e) return { owner: e, online: false };
        throw new Error(
          "Срок офлайн-доступа истёк или устройство ещё не подключалось. Войдите в StudPulse с интернетом.",
        );
      };
    if (!navigator.onLine) return t();
    const s = new AbortController(),
      i = setTimeout(() => s.abort(), e ? 4500 : 15e3);
    try {
      const e = await api("/session", { signal: s.signal });
      if (!e.user || !uuidPattern.test(e.user.id))
        throw Object.assign(new Error("Войдите в StudPulse, чтобы открыть блокноты."), { status: 401 });
      if (this.locked || (this.owner && this.owner !== e.user.id)) {
        this.lock();
        throw new Error("Аккаунт StudPulse изменился.");
      }
      setCsrf(e.csrf);
      bindDrawOfflineOwner(e.user);
      return { owner: { id: e.user.id, until: e.user.offlineUntil }, online: true };
    } catch (e) {
      if (401 === e.status || 403 === e.status) {
        bindDrawOfflineOwner(null);
        throw e;
      }
      if (!navigator.onLine || [0, 502, 503, 504].includes(e.status)) return t();
      throw e;
    } finally {
      clearTimeout(i);
    }
  }
  async start() {
    const { owner: e, online: t } = await this.identify();
    bindDrawRequests(e.id);
    this.online = t;
    this.sessionCheckedAt = t ? Date.now() : 0;
    this.owner = e.id;
    this.store = await new Store().open(this.owner);
    const s = await this.store.get("settings", "app");
    this.settings = defaults(s?.value);
    s &&
      JSON.stringify(s.value) !== JSON.stringify(this.settings) &&
      (await this.store.put("settings", { ...s, value: this.settings }));
    const i = await this.store.get("settings", "studpulse-appearance");
    if (((this.appearance = i?.value), this.appearance)) {
      const { theme: e, accent: t, neon: s, lessonColors: n, menu: r, hiddenMenu: o } = this.appearance;
      this.appearance = { theme: e, accent: t, neon: s, lessonColors: n, menu: r, hiddenMenu: o };
      JSON.stringify(i.value) !== JSON.stringify(this.appearance) &&
        (await this.store.put("settings", { ...i, value: this.appearance }));
    }
    const n = t
      ? api("/settings", { timeout: 2200 })
          .then(async (e) => {
            this.appearance = e.preferences;
            await Promise.all([
              this.pullPens(e.preferences.drawPens),
              this.store.put("settings", { id: "studpulse-appearance", value: this.appearance }),
            ]);
            applyAppearance(this.appearance);
          })
          .catch(() => {})
      : null;
    applyAppearance(this.appearance);
    this.media.addEventListener("change", () => applyAppearance(this.appearance));
    "BroadcastChannel" in window &&
      new BroadcastChannel("studpulse-auth").addEventListener("message", (e) => {
        "logout" !== e.data?.type
          ? this.verifySession().catch(() => {})
          : (e.data.owner && e.data.owner !== this.owner) ||
            (drawOfflineOwner()?.id === this.owner && bindDrawOfflineOwner(null), this.lock());
      });
    addEventListener("storage", ({ key: e }) => {
      e === A && drawOfflineOwner()?.id !== this.owner && this.lock();
    });
    this.server = new ServerSync(this.store, {
      lockBook: (e) => this.lockDeviceBook(e),
      isOpen: (e) => e === this.editor?.book.id || e === this.openingId,
      replace: (...e) => this.replaceFromServer(...e),
      flags: () => this.settings.flags,
    });
    this.sync = new DriveSync(this);
    this.syncIndicator = new SyncIndicator(this, this.store);
    this.library = new Library(this);
    await Promise.all([t ? this.server.readCatalog({ timeout: 1600 }).catch(() => {}) : null, n]);
    await this.library.refresh();
    for (const e of document.querySelectorAll(".draw-return")) e.href = T();
    document.querySelector("#draw-loading").hidden = true;
    this.library.root.hidden = false;
    "serviceWorker" in navigator &&
      navigator.serviceWorker
        .register("/service-worker.js", { updateViaCache: "none" })
        .then(() => navigator.serviceWorker.ready)
        .then((e) => e.active?.postMessage("warm-draw"))
        .catch(() => {});
    const r = queryParams.get("book");
    uuidPattern.test(r ?? "") ? await this.open(r).catch((e) => toast(e.message, true)) : this.context();
    this.sync.start();
    t &&
      this.seedSubjects()
        .then(() => {
          if ((this.sync.schedule(), !this.editor)) return this.library.refresh();
        })
        .catch(() => {});
  }
  async lock() {
    if (this.locked) return;
    this.locked = true;
    bindDrawRequests(null);
    setCsrf(null);
    clearTimeout(this.sync?.timer);
    clearTimeout(this.sync?.backupTimer);
    document.querySelector("#library").hidden = true;
    document.querySelector("#editor").hidden = true;
    document.querySelector("#dialog")?.close();
    const e = this.editor;
    e?.engine && (e.engine.endInput(), await Promise.allSettled(e.pendingInputs), await e.queue);
    this.store?.db.close();
    location.replace("/login");
  }
  async verifySession() {
    try {
      const { owner: e, online: t } = await this.identify();
      if (e.id !== this.owner || this.locked) {
        this.lock();
        throw new Error("Аккаунт StudPulse изменился.");
      }
      this.online = t;
      this.sessionCheckedAt = t ? Date.now() : 0;
      return t;
    } catch (e) {
      (401 !== e.status && 403 !== e.status) || this.lock();
      throw e;
    }
  }
  async seedSubjects() {
    const { items: e } = await api("/subjects");
    for (const t of e) {
      if (!uuidPattern.test(t.id)) continue;
      const s = await stableId(this.owner + ":" + (t.term_id ?? "") + ":" + t.id),
        i = "seed:" + s,
        n = await this.store.get("subjects", t.id);
      if (n?.deleted || n?.seeded) continue;
      const r = await this.store.get("notebooks", s),
        o = {
          id: t.id,
          title: n?.title ?? t.title.slice(0, 120),
          color: n?.color ?? "#dfb875",
          seeded: true,
        };
      if ((await this.store.get("settings", i)) || r || (await this.store.get("sync", s))?.purged) {
        await this.store.saveSubject(o);
        continue;
      }
      const a = makeNotebook(t.title.slice(0, 120), t.id, "#dfb875");
      a.id = s;
      const c = makePage(a.id, {});
      c.id = await stableId(a.id + ":first-page");
      try {
        await this.store.insert(
          { book: { ...a, pageIds: [c.id] }, subject: o, pages: [c] },
          { initialStamp: a.id, queue: false },
        );
      } catch (e) {
        if ("ConstraintError" !== e.name) throw e;
      }
      n && (await this.store.saveSubject(o));
      await this.store.put("settings", { id: i });
    }
  }
  context() {
    const e = queryParams.get("subject"),
      t = this.library.subjects.filter((e) => e.title === (queryParams.get("subjectTitle") || "")),
      s = e || (1 === t.length ? t[0].id : null);
    if (!queryParams.get("lesson") && !queryParams.get("homework")) return;
    const i = this.library.books.filter((e) => !(e.deleted || (s && e.subjectId !== s))),
      n = (queryParams.get("title") || "Учебная запись").slice(0, 120),
      r = document.createElement("section");
    if (((r.className = "draw-context"), (r.innerHTML = "<strong>" + esc(n) + "</strong>"), i.length)) {
      const e = document.createElement("select");
      e.setAttribute("aria-label", "Блокнот");
      for (const t of i) e.add(new Option(t.title, t.id));
      const t = document.createElement("button");
      t.type = "button";
      t.className = "primary";
      t.textContent = "Добавить страницу";
      t.onclick = async () => {
        t.disabled = true;
        try {
          await this.appendContext(e.value, n);
        } catch (e) {
          toast(e.message, true);
        } finally {
          t.disabled = false;
        }
      };
      r.append(e, t);
    } else {
      const e = document.createElement("p");
      e.textContent = "Создайте блокнот, затем выберите его для записи.";
      r.append(e);
    }
    document.querySelector(".draw-context")?.remove();
    this.library.view.before(r);
  }
  async appendContext(e, t) {
    const s = await this.store.get("notebooks", e);
    if (!s || s.deleted) throw new Error("Этот блокнот недоступен.");
    const i = await this.store.get("pages", s.pageIds.at(-1)),
      n = makePage(s.id, i);
    n.studpulse = queryParams.has("homework")
      ? { homeworkId: queryParams.get("homework") }
      : {
          lessonRef: queryParams.get("lesson"),
          date: queryParams.get("date"),
          teacher: queryParams.get("teacher"),
          type: queryParams.get("type"),
          number: queryParams.get("number"),
        };
    const r = [
        t,
        queryParams.get("type"),
        queryParams.get("teacher"),
        queryParams.get("number") ? "пара " + queryParams.get("number") : null,
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 120),
      o = queryParams.get("date"),
      a = /^\d{4}-\d{2}-\d{2}$/.test(o ?? "") && Number.isFinite(Date.parse(o)) ? o : localDay(),
      d = (queryParams.get("type") || "").toLocaleLowerCase("ru"),
      l = queryParams.has("homework")
        ? "homework"
        : d.includes("лаборатор")
          ? "lab"
          : d.includes("лекц")
            ? "lecture"
            : "practice",
      h = {
        id: uuid(),
        bookId: s.id,
        pageId: n.id,
        type: "flag",
        created: new Date().toISOString(),
        order: Date.now(),
        category: l,
        title: r,
        date: a + "T12:00:00.000Z",
        x: 24,
        y: 24,
        w: 144,
        h: 34,
      };
    await this.store.apply(
      s.id,
      s.revision,
      queryParams.has("homework") ? "Домашнее задание: " + t : "Занятие: " + t,
      [
        { store: "pages", id: n.id, before: null, after: n },
        { store: "book", id: "pageIds", before: s.pageIds, after: [...s.pageIds, n.id] },
        { store: "objects", id: h.id, before: null, after: h },
      ],
      { pageId: n.id },
    );
    this.sync.schedule();
    await this.open(s.id, n.id);
  }
  async pullPens(e) {
    const t = this.settings.pendingPens ?? {},
      s = { ...this.settings.pens, ...e, ...t };
    this.settings = { ...this.settings, pens: s, pen: s[this.settings.pen.kind] };
    await this.store.put("settings", { id: "app", value: this.settings });
    this.editor?.optionsOpen && this.editor.paintOptions();
  }
  async syncPens() {
    let e = await api("/settings", { timeout: 4500 });
    for (let t = 0; t < 2; t++) {
      const s = this.settings.pendingPens ?? {};
      if (!Object.keys(s).length) return void (await this.pullPens(e.preferences.drawPens));
      try {
        const t = await api("/settings", {
            method: "PATCH",
            body: {
              revision: e.revision,
              preferences: { ...e.preferences, drawPens: { ...e.preferences.drawPens, ...s } },
            },
          }),
          i = { ...this.settings.pendingPens };
        for (const [e, t] of Object.entries(s)) i[e] === t && delete i[e];
        this.settings = { ...this.settings, pendingPens: i };
        return void (await this.pullPens(t.preferences.drawPens));
      } catch (s) {
        if ("VERSION_CONFLICT" !== s.code || 1 === t) throw s;
        e = await api("/settings", { timeout: 4500 });
      }
    }
  }
  async set(e) {
    const t = this.settings,
      s = { ...t.pendingPens };
    for (const [i, n] of Object.entries(e.pens ?? {})) t.pens[i] !== n && (s[i] = n);
    const i = { ...t, ...e, pendingPens: s };
    this.settings = i;
    try {
      await this.store.put("settings", { id: "app", value: i });
    } catch (e) {
      this.settings === i && (this.settings = t);
      throw e;
    }
    true !== e.autoSync || t.autoSync
      ? e.pens && Object.keys(s).length && this.sync?.schedule()
      : this.sync?.schedule(0, { pull: true, drive: true, reconnect: true });
  }
  async replaceFromServer(e, t, s) {
    const i = e.book.id,
      n = this.editor;
    if (this.openingId === i) return false;
    if (n?.book.id !== i) {
      const n = await this.lockDeviceBook(i);
      if (!n) return false;
      try {
        return await this.store.replaceRemote(e, t, s), true;
      } finally {
        n();
      }
    }
    // Не подменяем открытый документ в короткой паузе между штрихами.
    // Запись положения страницы тоже может занять время. Ввод остаётся
    // доступен до самой замены, после ожидания повторно проверяем ревизию.
    const canReplace = () =>
      this.editor === n && n.book.revision === t && !n.syncingRemote &&
      !n.busyForSync() && performance.now() - (n.lastInk ?? -Infinity) >= 1000;
    if (!canReplace()) return false;
    await n.rememberPosition(true);
    if (!canReplace()) return false;
    n.syncingRemote = true;
    n.root.inert = true;
    try {
      if ((await this.store.replaceRemote(e, t, s), n.destroy(), (this.editor = null), e.book.deleted))
        return (
          this.editorRelease?.(),
          (this.editorRelease = null),
          await this.library.refresh(),
          (this.library.root.hidden = true === this.locked),
          true
        );
      const r = await this.store.get("notebooks", i);
      this.editor = new n.constructor(this, r, e.attachments);
      try {
        const e = await this.store.opened(i);
        if (this.locked) return false;
        this.editor.restoreActions(e);
        await this.editor.mount();
      } catch (e) {
        await this.close();
        throw e;
      }
      return true;
    } finally {
      n.syncingRemote = false;
      n.root.inert = false;
    }
  }
  async lockDeviceBook(e) {
    return navigator.locks
      ? new Promise((t, s) => {
          navigator.locks
            .request("studpulse:draw-book:" + this.owner + ":" + e, { ifAvailable: true }, (e) => {
              if (e) return new Promise((e) => t(e));
              t(null);
            })
            .catch(s);
        })
      : () => {};
  }
  async open(e, t = null) {
    if (this.locked || this.editor || this.opening) return;
    let s;
    this.opening = true;
    this.openingId = e;
    try {
      if (((s = await this.lockDeviceBook(e)), !s)) throw new Error("Тетрадь открыта в другой вкладке.");
      // Под блокировкой тетради и до получения серверной версии.
      const i = await this.store.recoverWrites(e);
      if (this.online && navigator.onLine && (!i || !(await this.store.get("queue", e))))
        try {
          await this.server.beforeOpen(e, i ? timeoutSignal(1500) : void 0);
        } catch (e) {
          if (!i || "DRAW_NOTES_PURGED" === e.code) throw e;
          toast(e.message || "Не удалось проверить версию тетради.", true);
        }
      const [n, r, { Editor: o }] = await Promise.all([
        this.store.get("notebooks", e),
        this.store.by("attachments", "bookId", e),
        import("./ui/editor.js?v=149"),
      ]);
      if (!n || n.deleted)
        throw new Error("Тетрадь недоступна на устройстве. Проверьте подключение и серверную копию.");
      if (this.locked) return;
      const a = new o(this, n, r);
      a.openingHistory = true;
      this.editor = a;
      this.editorRelease = s;
      s = null;
      this.library.root.hidden = true;
      try {
        const s = await this.store.opened(e);
        if (this.locked) return;
        a.restoreActions(s);
        a.openingHistory = false;
        await a.mount();
        t && (await a.show(t));
      } catch (e) {
        await this.close();
        throw e;
      }
    } finally {
      s?.();
      this.opening = false;
      this.openingId = null;
    }
  }
  async close(e = false) {
    this.locked ||
      (this.editor?.destroy(),
      (this.editor = null),
      this.editorRelease?.(),
      (this.editorRelease = null),
      e && this.library.go("settings"),
      await this.library.refresh(),
      (this.library.root.hidden = false),
      this.syncIndicator.refresh(),
      this.context(),
      this.sync.deferred && this.sync.schedule(0, { pull: true, drive: true, reconnect: true }));
  }
}
new DrawApp().start().catch((e) => {
  const t = document.querySelector("#draw-loading");
  t.textContent = e.message || "Не удалось открыть блокноты.";
  const s = document.createElement("a");
  s.href = "/login";
  s.textContent = "Войти в StudPulse";
  t.append(" ", s);
});
