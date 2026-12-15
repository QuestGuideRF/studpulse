import { throwIfAborted as T } from "../core/binary.js?v=4";
import { attachmentHash as z } from "../storage/db.js?v=130";
import {
  CATEGORIES as E,
  PAPER as A,
  TOOLS as I,
  diff as j,
  inverse as D,
  localDay as L,
  makePage as C,
  now as H,
  orderedFlags as P,
  stableId as F,
  uuid as v,
} from "../core/model.js?v=120";
import { bounds as B, box as N, distance as R } from "../engine/geometry.js?v=120";
import { GLYPH_ASSET_TYPE as Y } from "../engine/handwriting.js?v=117";
import { Surface as J } from "../engine/surface.js?v=123";
import { PageStack as X } from "../engine/pages.js?v=126";
import { canvasPage as K } from "../engine/render.js?v=122";
import {
  Media as Z,
  fileName as U,
  fromPDF as G,
  saveFile as V,
  toArchive as W,
} from "../export/files.js?v=133";
import {
  confirmAction as $,
  dialog as f,
  esc as k,
  icon as m,
  pickFile as _,
  toast as g,
} from "./dom.js?v=117";
import { actions as x, check as Q, color as tt, num as b, row as et, select as y } from "./fields.js?v=117";
import { ObjectTools as st } from "./objects.js?v=133";
const M = { ball: "Шариковая", fountain: "Перьевая", dashed: "Пунктирная", dashdot: "Штрихпунктирная" },
  it = {
    line: ["Линия", "M3 12h18"],
    arrow: ["Стрелка", "M3 12h18m-6-5 6 5-6 5"],
    doubleArrow: ["Двойная стрелка", "M21 12H3m6-5-6 5 6 5m6-10 6 5-6 5"],
    circle: ["Круг", "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0"],
    ellipse: ["Эллипс", "M22 12a10 6 0 1 1-20 0 10 6 0 1 1 20 0"],
    square: ["Квадрат", "M4 4h16v16H4z"],
    rectangle: ["Прямоугольник", "M2 6h20v12H2z"],
    triangle: ["Треугольник", "M12 3l10 17H2z"],
    rhombus: ["Ромб", "M12 2l10 10-10 10L2 12z"],
    pentagon: ["Пятиугольник", "M12 2l10 7-4 12H6L2 9z"],
    hexagon: ["Шестиугольник", "M7 3h10l5 9-5 9H7l-5-9z"],
    star: ["Звезда", "M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z"],
    semicircle: ["Полукруг", "M2 17a10 10 0 0 1 20 0z"],
    trapezoid: ["Трапеция", "M7 5h10l5 14H2z"],
  },
  O = {
    pen: "Ручка",
    marker: "Маркер",
    shape: "Фигура",
    image: "Изображение",
    text: "Текст",
    table: "Таблица",
    flag: "Флажок",
  },
  q = new Set(["pen", "marker", "eraser", "lasso", "shape", "ruler"]),
  d = (t, e, s, i = "") =>
    `<button type="button" class="icon-button" data-command="${t}" title="${e}" aria-label="${e}" ${i}>${m(s)}</button>`,
  S = (t) => t.sort((t, e) => t.order - e.order);
export class Editor {
  queue = Promise.resolve();
  writes = [];
  dirtyPages = new Map();
  drafts = new Map();
  paperDrafts = new Map();
  undoStack = [];
  redoStack = [];
  pending = 0;
  selection = { mode: "rect", filters: new Set(Object.keys(O)) };
  tool = "pen";
  previous = "pen";
  selectedPages = new Set();
  pendingInputs = new Set();
  optionsOpen = !1;
  constructor(t, e, s) {
    (this.app = t),
      (this.store = t.store),
      (this.book = e),
      (this.media = new Z(s)),
      (this.root = document.querySelector("#editor")),
      (this.objects = new st(this));
  }
  get settings() {
    return this.app.settings;
  }
  get surfaceTool() {
    return "ruler" === this.tool ? "pen" : this.tool;
  }
  async mount() {
    (this.root.hidden = !1),
      (this.root.innerHTML = `<header class="editor-head"><div class="editor-title">\n      ${d("back", "Библиотека", "left")}<div><h1>${k(this.book.title)}</h1><p><span class="editor-subject">${k(this.app.library.subjectLabel(this.book.subjectId))}</span> <span>·</span> <span id="save-status" role="status">Сохранено на устройстве</span></p></div></div>\n      <div class="head-buttons">${d("pages", "Страницы", "grid")}${d("sync", "Синхронизировать", "cloud")}${d("versions", "Версии", "history")}${d("lecture-date", "Дата и номер лекции", "flag")}${d("export", "Экспорт", "download")}${d("full", "Полноэкранный режим", "expand")}${d("editor-settings", "Настройки", "settings")}</div></header>\n      <div class="editor-body">\n        <aside class="page-sidebar" hidden></aside>\n        <div class="toolbelt"><div class="tools-main" role="toolbar" aria-label="Инструменты"></div><div id="tool-options" class="tool-options" hidden></div></div>\n        <div class="page-scroll"><div class="stage-wrap"><div class="page-stage"><canvas class="canvas-paper" aria-hidden="true"></canvas><canvas class="canvas-input" aria-label="Рукописная страница"></canvas></div></div></div>\n        <div class="page-indicators"><span class="page-indicator"><span id="floating-zoom">100%</span>${d("zoom-lock", "Зафиксировать масштаб", "lock", 'aria-pressed="false"')}</span><span class="page-indicator" id="floating-page"></span></div>\n        <div class="page-status"><div class="page-navigation">${d("prev", "Предыдущая страница", "left")}<button type="button" id="page-number" data-command="jump-page" title="Перейти к странице"></button>${d("next", "Следующая страница", "chevron")}${d("new-page", "Добавить страницу", "plus")}</div>\n        <div class="page-navigation">${d("zoom-out", "Уменьшить масштаб", "square")}<button data-command="zoom-reset" id="zoom-label" title="Сбросить масштаб">100%</button>${d("zoom-lock", "Зафиксировать масштаб", "lock", 'aria-pressed="false"')}${d("zoom-in", "Увеличить масштаб", "plus")}${d("paper", "Свойства страницы", "paper")}</div></div>\n        <div id="editor-hint" class="editor-hint" hidden></div>\n      </div>`),
      (this.root.className = "editor"),
      this.root.classList.add("toolbar-" + this.settings.toolbar),
      (this.scroller = this.root.querySelector(".page-scroll")),
      (this.panel = this.root.querySelector(".page-sidebar")),
      (this.engine = new J(this.scroller, {
        settings: () => this.settings,
        blocked: () =>
          this.openingHistory ||
          (this.loading && !this.readyForInk) ||
          this.closing ||
          this.replaying ||
          this.syncingRemote,
        add: (t, e) => this.add(t, e),
        change: (t, e, patches) => this.change(t, e, undefined, patches),
        turn: (t, e) => this.turn(t, e).catch((t) => g(t.message, !0)),
        zoom: () => {
          this.updateZoom(), this.flashIndicators(), this.rememberPosition();
        },
        undo: () => this.undo(),
        redo: () => this.redo(),
        previousTool: () => this.choose(this.previous),
        selection: () => this.selection,
        selectionChanged: () => this.paintOptions(),
        edit: (t) => this.objects.edit(t),
        place: (t) => this.finishPlace(t),
        activate: (t) => this.stack?.activate(t),
        pendingInputs: this.pendingInputs,
        report: (t) => this.report(t),
        rulerAngle: (t) => {
          const e = this.root.querySelector("[data-ruler-angle]");
          e && (e.textContent = Math.round(t) + "°");
        },
      })),
      "continuous" === this.settings.view &&
        ((this.engine.callbacks.pages = this.stack = new X(this)), await this.stack.prepare()),
      (this.onScroll = () => {
        this.flashIndicators(), this.rememberPosition();
      }),
      this.scroller.addEventListener("scroll", this.onScroll, { passive: !0 }),
      (this.onClick = (t) => {
        const e = t.target.closest("button");
        e && this.command(e).catch((t) => g(t.message, !0));
      }),
      (this.onChange = (t) => {
        const e = t.target;
        e.dataset.selectPage
          ? (this.selectedPages[e.checked ? "add" : "delete"](e.dataset.selectPage),
            this.updatePageSelection())
          : this.option(e).catch((t) => g(t.message, !0));
      }),
      (this.onOutside = (t) => {
        this.optionsOpen &&
          !t.target.closest(".tool-options,[data-tool]") &&
          ((this.optionsOpen = !1), this.paintOptions());
      }),
      (this.onKey = (t) => this.key(t)),
      (this.onPaste = (t) => {
        if (this.syncingRemote || document.querySelector("#dialog").open) return;
        const e = [...(t.clipboardData?.files ?? [])].filter((t) => t.type.startsWith("image/"));
        e.length && (t.preventDefault(), this.objects.insertImages(e).catch((t) => g(t.message, !0)));
      }),
      (this.onDragOver = (t) => {
        t.dataTransfer?.types.includes("Files") && t.preventDefault();
      }),
      (this.onDrop = (t) => {
        if (this.syncingRemote) return;
        const e = [...(t.dataTransfer?.files ?? [])];
        e.length && (t.preventDefault(), this.objects.insertImages(e).catch((t) => g(t.message, !0)));
      }),
      this.root.addEventListener("dragover", this.onDragOver),
      this.root.addEventListener("drop", this.onDrop),
      (this.onUnload = (t) => {
        this.engine.endInput();
        (this.pending || this.pendingInputs.size || this.failed) &&
          (t.preventDefault(), (t.returnValue = ""));
      }),
      this.root.addEventListener("click", this.onClick),
      this.root.addEventListener("input", this.onChange),
      document.addEventListener("pointerdown", this.onOutside, !0),
      document.addEventListener("keydown", this.onKey),
      document.addEventListener("paste", this.onPaste),
      window.addEventListener("beforeunload", this.onUnload);
    const t = (await this.store.get("settings", "draw-position:" + this.book.id))?.value;
    Object.hasOwn(I, t?.tool) && (this.tool = t.tool),
      this.paintTools(),
      (this.engine.zoom = t?.zoom ?? 1),
      (this.engine.lockedScale = Number.isFinite(t?.lockedScale) && t.lockedScale > 0 ? t.lockedScale : null),
      await this.show(this.book.pageIds.includes(t?.id) ? t.id : this.book.pageIds[0]),
      this.scroller.scrollBy(t?.x ?? 0, t?.y ?? 0),
      (this.pagePositionReady = !0),
      this.updateZoom(),
      this.status(),
      this.app.sync.updateEditor(this).catch(() => {});
  }
  destroy() {
    this.rememberPosition(!0),
      clearTimeout(this.indicatorTimer),
      this.stack?.destroy(),
      this.scroller?.removeEventListener("scroll", this.onScroll),
      this.engine?.options?.release?.(),
      this.engine?.destroy(),
      this.clearThumbnails(),
      this.media.destroy(),
      clearTimeout(this.thumbnailTimer),
      this.root.removeEventListener("click", this.onClick),
      this.root.removeEventListener("input", this.onChange),
      this.root.removeEventListener("dragover", this.onDragOver),
      this.root.removeEventListener("drop", this.onDrop),
      document.removeEventListener("pointerdown", this.onOutside, !0),
      this.audio?.close().catch(() => {}),
      document.removeEventListener("keydown", this.onKey),
      document.removeEventListener("paste", this.onPaste),
      window.removeEventListener("beforeunload", this.onUnload),
      (this.root.hidden = !0),
      (this.root.innerHTML = "");
  }
  async show(t, e) {
    if (!this.loading && !this.closing && t) {
      this.engine.endInput();
      this.pendingInputs.size && (await Promise.allSettled(this.pendingInputs)),
        (this.readyForInk = !1),
        (this.loading = !0),
        this.hint(""),
        (this.placement = null),
        (this.engine.tool = this.surfaceTool),
        (this.optionsOpen = !1);
      try {
        if (this.stack)
          return (
            await this.stack.show(t, e, !0),
            this.updateZoom(),
            this.paintOptions(),
            this.panel.hidden || this.paintPages(),
            void this.rememberPosition()
          );
        const s = this.paperDrafts.get(t) ?? (await this.store.get("pages", t));
        if (!s) throw new Error("Страница не найдена.");
        const i = this.drafts.get(t) ?? S(await this.store.by("objects", "pageId", t));
        (this.page = s),
          this.engine.set(s, i, { images: new Map(), flags: this.settings.flags }),
          (this.readyForInk = !0),
          this.updateZoom(),
          this.updatePageStatus(),
          e && (this.engine.highlight(e.x, e.y), this.engine.selected.add(e.id));
        const a = await this.pageMedia(s, i);
        this.setPageMedia(a),
          this.engine.redraw(),
          this.paintOptions(),
          this.panel.hidden || this.paintPages(),
          this.rememberPosition();
      } finally {
        this.loading = !1;
      }
    }
  }
  async pageMedia(t, e, s, i) {
    const a = await this.media.page(t, e, s, i, { partial: !0 });
    return a.issues.length && this.handlePageMediaIssues(t.id, a.issues), a;
  }
  handlePageMediaIssues(t, e) {
    const s = e.some((t) => !this.attachmentAttempts?.has(t.attachmentId)),
      i = (s) => {
        if (!this.closing && this.app.editor === this) {
          s.size &&
            setTimeout(() => {
              if (!this.closing && this.app.editor === this)
                if (this.stack)
                  for (const t of this.stack.visible)
                    t.loading
                      ? t.loading.promise
                          .then(() => t.stage && this.stack.load(t, !0))
                          .catch((t) => {
                            "AbortError" !== t.name && this.report(t);
                          })
                      : this.stack.load(t, !0).catch((t) => {
                          "AbortError" !== t.name && this.report(t);
                        });
                else if (this.page.id === t) {
                  const t = this.page,
                    e = this.engine.objects;
                  this.pageMedia(t, e)
                    .then((s) => {
                      if (this.closing || this.page !== t || this.engine.objects !== e) return s.release();
                      this.setPageMedia(s), this.engine.redraw();
                    })
                    .catch((t) => {
                      "AbortError" !== t.name && this.report(t);
                    });
                }
            }, 0),
            (this.reportedAttachments ??= new Set());
          for (const t of e)
            s.has(t.attachmentId) ||
              this.reportedAttachments.has(t.attachmentId) ||
              (this.reportedAttachments.add(t.attachmentId),
              console.warn("Draw attachment", t.details),
              this.report(new Error(this.book.title + " · " + t.message)));
        }
      };
    if (s) this.restorePageMedia(e).then(i);
    else
      for (const t of e)
        this.attachmentAttempts.get(t.attachmentId)?.then((e) => {
          e.has(t.attachmentId) || i(new Set());
        });
  }
  async restorePageMedia(t) {
    if (!navigator.onLine || this.closing) return new Set();
    this.attachmentAttempts ??= new Map();
    const e = t.filter((t) => !this.attachmentAttempts.has(t.attachmentId));
    if (e.length) {
      const t = this.app.server
        .recoverAttachments(this.book.id, e)
        .then((t) => {
          for (const e of t) this.media.attachments.set(e.id, e), this.media.glyphProfiles.delete(e.id);
          return new Set(t.map((t) => t.id));
        })
        .catch(
          (t) => (
            console.warn("Draw attachment recovery", {
              bookId: this.book.id,
              attachmentIds: e.map((t) => t.attachmentId),
              result: "failed",
              errorType: t.name,
              status: t.status,
            }),
            new Set()
          ),
        );
      for (const s of e) this.attachmentAttempts.set(s.attachmentId, t);
    }
    const s = await Promise.all(t.map((t) => this.attachmentAttempts.get(t.attachmentId)));
    return new Set(s.flatMap((t) => [...t]));
  }
  setPageMedia(t) {
    this.engine.options?.release?.(), (this.engine.options = { ...t, flags: this.settings.flags });
  }
  report(t) {
    g(t.message, !0);
  }
  viewport() {
    const t = this.stack?.viewEntry();
    return {
      id: t?.page.id ?? this.page.id,
      zoom: this.engine.zoom,
      lockedScale: this.engine.lockedScale,
      x: this.scroller.scrollLeft,
      y: this.scroller.scrollTop - (t?.top ?? 0),
      tool: this.tool,
    };
  }
  rememberPosition(t = !1) {
    if (!this.pagePositionReady || !this.page) return;
    clearTimeout(this.positionTimer);
    const e = this.viewport(),
      s = () => this.store.put("settings", { id: "draw-position:" + this.book.id, value: e }).catch(() => {});
    if (t) return s();
    this.positionTimer = setTimeout(s, 220);
  }
  busyForSync() {
    return !!(
      this.openingHistory ||
      this.pendingInputs.size ||
      this.pending ||
      this.failed ||
      this.closing ||
      this.loading ||
      this.replaying ||
      this.placement ||
      this.engine?.active ||
      this.engine?.touches.size ||
      this.engine?.rulerPointers?.size ||
      document.querySelector("#dialog")?.open
    );
  }
  status() {
    if (this.app.editor !== this) return;
    const node = this.root.querySelector("#save-status");
    if (!node) return;
    const label = this.failed
      ? "Ошибка сохранения"
      : this.pending
        ? "Сохранение…"
        : this.app.sync.bookStatus(this);
    if (node.textContent !== label) node.textContent = label;
    node.classList.toggle("failed", !!this.failed);
    const offline = !navigator.onLine || !this.app.online;
    if (offline !== this.offline) {
      this.offline = offline;
      for (const button of this.root.querySelectorAll("[data-online-only]")) button.hidden = offline;
    }
  }
  updateZoom() {
    const t = Math.round(100 * this.engine.zoom) + "%",
      e = null != this.engine.lockedScale;
    (this.root.querySelector("#zoom-label").textContent = t),
      (this.root.querySelector("#zoom-label").disabled = e),
      (this.root.querySelector("#floating-zoom").textContent = t);
    for (const t of this.root.querySelectorAll('[data-command="zoom-lock"]')) {
      const s = e ? "Снять фиксацию масштаба" : "Зафиксировать масштаб";
      t.setAttribute("aria-pressed", String(e)), t.setAttribute("aria-label", s), (t.title = s);
    }
  }
  flashIndicators() {
    const t = this.root.querySelector(".page-indicators");
    t.classList.add("visible"),
      clearTimeout(this.indicatorTimer),
      (this.indicatorTimer = setTimeout(() => t.classList.remove("visible"), 1100));
  }
  updatePageStatus() {
    const t = this.book.pageIds.indexOf(this.page.id),
      e = `${t + 1}/${this.book.pageIds.length}`;
    (this.root.querySelector("#page-number").textContent = e),
      this.root
        .querySelector("#page-number")
        .setAttribute("aria-label", `Страница ${t + 1} из ${this.book.pageIds.length}. Перейти к странице`),
      (this.root.querySelector("#floating-page").textContent = e),
      this.flashIndicators(),
      (this.root.querySelector("[data-command=prev]").disabled = t <= 0),
      (this.root.querySelector("[data-command=next]").disabled = t >= this.book.pageIds.length - 1);
  }
  transaction(operation, changes, pageId, record = true) {
    if (!changes.length) return;
    if (record) {
      this.undoStack.push({ operation, changes, pageId });
      this.redoStack.length = 0;
      if (this.undoStack.length > 140) this.undoStack.shift();
    }
    const revision = this.book.revision;
    const at = H();
    this.book = { ...this.book, revision: revision + 1, updated: at };
    for (const change of changes) {
      if (change.store === "book") this.book[change.id] = change.after;
      const id = change.store === "pages" ? change.id : (change.after ?? change.before)?.pageId;
      if (id) this.dirtyPages.set(id, revision + 1);
    }
    if (this.failed) return;
    this.writes.push({ revision, operation, changes, at, meta: { pageId: pageId ?? null } });
    if (++this.pending === 1) {
      this.status();
      // Start immediately. Edits arriving during a write join the next batch.
      this.queue = this.queue.then(() => this.flushWrites());
    }
  }

  async flushWrites() {
    try {
      while (this.writes.length) {
        const batch = this.writes.splice(0, 64);
        const saved = await this.store.applyBatch(this.book.id, batch[0].revision, batch);
        this.pending -= batch.length;
        if (this.book.revision === saved.revision) this.book.stamp = saved.stamp;
        this.syncRecord = { queued: true, confirmed: false };
        for (const [id, revision] of this.dirtyPages) {
          if (revision > saved.revision) continue;
          const entry = this.stack?.entries.get(id);
          if (entry?.pendingInk && !entry.loading) delete entry.pendingInk;
          this.dirtyPages.delete(id);
          this.drafts.delete(id);
          this.paperDrafts.delete(id);
        }
      }
    } catch (error) {
      this.failed = error;
      this.pending = 0;
      this.writes.length = 0;
      this.report(error);
      this.hint("Сохранение прервано. Экспортируйте рабочую копию.", "rescue", "Скачать .draw");
      this.undoButtons();
    }
    this.status();
    if (!this.failed) this.app.sync?.schedule();
  }
  async bundle() {
    await Promise.allSettled(this.pendingInputs), await this.queue;
    const t = await this.store.bundle(this.book.id);
    if (!this.failed) return t;
    const e = new Map(t.pages.map((t) => [t.id, t]));
    for (const [t, s] of this.paperDrafts) e.set(t, s);
    const s = new Set(this.book.pageIds),
      i = t.objects.filter((t) => s.has(t.pageId) && !this.drafts.has(t.pageId));
    for (const [t, e] of this.drafts) s.has(t) && i.push(...e);
    const known = new Set(i.map((object) => object.id));
    for (const id of s)
      for (const object of this.stack?.entries.get(id)?.pendingInk ?? [])
        if (!known.has(object.id)) i.push(object);
    return { ...t, book: this.book, pages: this.book.pageIds.map((t) => e.get(t)), objects: i, journal: [] };
  }
  add(t, e) {
    if (!this.page) return;
    const object = this.engine.attach(t);
    const objects = this.engine.objects;
    objects.push(object);
    this.change(objects, e, [object]);
  }
  addSpanning(stroke, fragments) {
    // Reserve the whole gesture in history now, including pages outside
    // the viewport. Never wait for page reads before assigning its revision.
    const linked = v(),
      changes = [],
      active = [];
    const repaint = new Set();
    for (const { entry, points } of fragments) {
      const pageId = entry.page.id;
      const objects =
        pageId === this.page.id ? this.engine.objects : (this.drafts.get(pageId) ?? entry.objects);
      const target = objects ?? (entry.pendingInk ??= []);
      const order = Math.max(Date.now(), (target.at(-1)?.order ?? 0) + 1);
      const after = { ...stroke, id: v(), bookId: this.book.id, pageId, linked, points, order };
      target.push(after);
      changes.push({ store: "objects", id: after.id, before: null, after });
      if (!objects) continue;
      entry.objects = objects;
      this.drafts.set(pageId, objects);
      if (pageId === this.page.id) active.push(after);
      else repaint.add(entry);
    }
    if (active.length) this.engine.setObjects(this.engine.objects, active);
    for (const entry of repaint) this.stack.paint(entry, true);
    this.transaction(
      stroke.tool === "marker" ? "Выделение маркером" : "Рукописный штрих",
      changes,
      this.page.id,
    );
    this.paintOptions(true);
  }
  replace(t, e) {
    this.change(
      this.engine.objects.map((e) => (e.id === t.id ? t : e)),
      e,
    );
  }
  change(t, e, s, patches) {
    const i =
      patches ??
      (s
        ? s.map((t) => ({ store: "objects", id: t.id, before: null, after: t }))
        : j("objects", this.engine.objects, t));
    i.length &&
      (this.drafts.set(this.page.id, t),
      this.engine.setObjects(t, s, !!patches),
      this.stack?.active && (this.stack.active.objects = t),
      this.transaction(e, i, this.page.id),
      this.paintOptions(!0),
      this.panel.hidden ||
        (clearTimeout(this.thumbnailTimer),
        (this.thumbnailTimer = setTimeout(() => {
          const t = this.panel.querySelector(".thumb.active");
          t && this.thumbnail(t).catch(() => {});
        }, 200))));
  }
  // Replay edits on resident pages immediately. Loading media or a missing
  // page still uses the full replay path below.
  replayLocal(action, changes, label) {
    const pages = new Map();
    for (const { store, before, after } of changes) {
      const object = after ?? before;
      if (
        store !== "objects" ||
        before?.attachment ||
        after?.attachment ||
        before?.fontAttachment ||
        after?.fontAttachment
      )
        return false;
      const id = object.pageId;
      const objects =
        id === this.page.id
          ? this.engine.objects
          : (this.drafts.get(id) ?? this.stack?.entries.get(id)?.objects);
      if (!objects) return false;
      if (!pages.has(id)) pages.set(id, { objects, changes: [] });
      pages.get(id).changes.push({ id: object.id, before, after });
    }
    for (const [id, part] of pages) {
      const entry = this.stack?.entries.get(id);
      let objects = part.objects;
      if (id === this.page.id && this.engine.replayTail(part.changes)) {
        objects = this.engine.objects;
      } else {
        const byId = new Map(objects.map((obj) => [obj.id, obj]));
        for (const change of part.changes) {
          if (change.after) byId.set(change.id, change.after);
          else byId.delete(change.id);
        }
        objects = S([...byId.values()]);
        if (id === this.page.id) this.engine.setObjects(objects);
      }
      if (entry) {
        entry.objects = objects;
        if (id !== this.page.id) this.stack.paint(entry, true);
      }
      this.drafts.set(id, objects);
    }
    this.transaction(label + action.operation, changes, action.pageId, false);
    this.engine.selected.clear();
    this.paintOptions(true);
    return true;
  }
  async replay(t, e, s) {
    if ((await this.queue, this.failed)) return;
    const i = new Map();
    for (const t of e)
      if (("pages" === t.store && t.after && this.paperDrafts.set(t.id, t.after), "objects" === t.store)) {
        const e = (t.after ?? t.before).pageId;
        i.has(e) ||
          i.set(
            e,
            new Map(
              (e === this.page.id ? this.engine.objects : await this.store.by("objects", "pageId", e)).map(
                (t) => [t.id, t],
              ),
            ),
          ),
          t.after ? i.get(e).set(t.id, t.after) : i.get(e).delete(t.id);
      }
    for (const [t, e] of i) this.drafts.set(t, S([...e.values()]));
    if (this.stack)
      for (const [t] of i) {
        const e = this.stack.entries.get(t);
        e && ((e.objects = this.drafts.get(t)), this.stack.paint(e, !0));
      }
    this.transaction(s + t.operation, e, t.pageId, !1);
    const a = this.viewport(),
      o = this.book.pageIds.includes(a.id) ? a.id : this.book.pageIds[0];
    if (e.some((t) => "objects" !== t.store)) await this.show(o), this.scroller.scrollBy(a.x, a.y);
    else {
      if (!this.stack && i.has(this.page.id)) {
        const t = this.drafts.get(this.page.id);
        this.setPageMedia(await this.pageMedia(this.page, t)), this.engine.setObjects(t);
      }
      if (this.stack)
        for (const [t] of i) {
          const e = this.stack.entries.get(t);
          if (e?.stage) {
            if (e === this.stack.active) this.engine.setObjects(e.objects);
            await this.stack.load(e, true);
          }
        }
    }
    this.updatePageStatus(), this.updateNotebookHeading(), this.paintOptions(!0);
  }
  undo() {
    return this.historyStep(false);
  }
  redo() {
    return this.historyStep(true);
  }

  historyStep(redo) {
    if (this.replaying || this.failed || this.closing || this.loading || this.syncingRemote) return;
    this.engine.endInput();
    if (this.pendingInputs.size)
      return Promise.allSettled(this.pendingInputs).then(() => this.historyStep(redo));
    const from = redo ? this.redoStack : this.undoStack;
    const to = redo ? this.undoStack : this.redoStack;
    const action = from.pop();
    if (!action) return;
    to.push(action);
    const label = redo ? "Повтор: " : "Отмена: ";
    const changes = redo ? action.changes : D(action.changes);
    if (this.replayLocal(action, changes, label)) return;
    this.replaying = true;
    this.undoButtons();
    return this.replay(action, changes, label)
      .catch((error) => this.report(error))
      .finally(() => {
        this.replaying = false;
        this.undoButtons();
      });
  }
  async asset(t, e) {
    const s = await z(t),
      i = t.type === Y ? await F(this.book.id + ":glyphs:" + s) : v(),
      a = [...this.media.attachments.values()].find(
        (e) => e.id === i || (e.sha256 === s && (e.blob?.type ?? e.mime) === t.type),
      ),
      o = { id: a?.id ?? i, bookId: this.book.id, blob: t, name: e.slice(0, 255), sha256: s };
    return await this.store.put("attachments", o), this.media.attachments.set(o.id, o), o;
  }
  async turn(t, e = !0) {
    if (this.loading || !this.page) return;
    const s = this.book.pageIds.indexOf(this.page.id),
      i = this.book.pageIds[s + t];
    if (i) return (this.edgeIntent = null), void (await this.show(i));
    t > 0 &&
      !e &&
      performance.now() - (this.addedAt ?? -5e3) > 1400 &&
      ((this.addedAt = performance.now()), await this.newPage());
  }
  async newPage(t = !0) {
    const e = this.page,
      s = C(this.book.id, { paper: this.book.paper ?? e.paper });
    this.paperDrafts.set(s.id, s);
    const i = [...this.book.pageIds, s.id];
    this.transaction(
      "Добавление страницы",
      [
        { store: "pages", id: s.id, before: null, after: s },
        { store: "book", id: "pageIds", before: this.book.pageIds, after: i },
      ],
      s.id,
    ),
      this.stack &&
        (await this.stack.get(s.id), this.stack.layout(this.engine.zoom), this.updatePageStatus()),
      t && (await this.show(s.id));
  }
  async pageMenu() {
    const t = this.page,
      e = f(
        "Страница " + (this.book.pageIds.indexOf(t.id) + 1),
        x([
          ["props", "Тип бумаги", m("paper")],
          ["duplicate", "Копировать страницу", m("copy")],
          ["move", "Переместить страницу", m("move")],
          ["pdf", "Добавить страницы из PDF", m("upload")],
          ["delete", "Удалить страницу", m("trash"), "remove"],
        ]),
      );
    e.querySelectorAll("[data-action]").forEach(
      (s) =>
        (s.onclick = () => {
          e.close(), this.pageAction(s.dataset.action, t).catch((t) => g(t.message, !0));
        }),
    );
  }
  async pageAction(t, e) {
    if ("props" === t)
      f(
        "Свойства бумаги",
        `<p>${e.width} × ${e.height} пкс${e.pdf ? " · оригинальная страница PDF" : ""}</p>` +
          y("Тип бумаги", "paper", A, e.paper),
        (t) => {
          if (e.pdf) throw new Error("Фон этой страницы — оригинальный PDF.");
          const s = { ...e, paper: t.get("paper") };
          this.paperDrafts.set(e.id, s),
            (this.page = s),
            (this.engine.page = s),
            this.engine.redraw(),
            this.stack?.active && (this.stack.active.page = s),
            this.transaction("Настройки бумаги", [{ store: "pages", id: e.id, before: e, after: s }], e.id);
        },
      );
    else if ("pdf" === t)
      _(".pdf,application/pdf", async (t) => {
        const e = await G(t),
          s = this.book.pageIds;
        for (const t of e.attachments) {
          const e = { ...t, bookId: this.book.id };
          await this.store.put("attachments", e), this.media.attachments.set(e.id, e);
        }
        const i = e.pages.map((t) => ({ ...t, bookId: this.book.id })),
          a = i.map(
            (t) => (this.paperDrafts.set(t.id, t), { store: "pages", id: t.id, before: null, after: t }),
          );
        a.push({ store: "book", id: "pageIds", before: s, after: [...s, ...i.map((t) => t.id)] }),
          this.transaction("Импорт страниц PDF", a, i[0].id),
          await this.show(i[0].id);
      });
    else if ("duplicate" === t) {
      const t = { ...e, id: v() },
        s = this.engine.objects.map((e) => ({ ...e, id: v(), pageId: t.id })),
        i = [...this.book.pageIds],
        a = i.indexOf(e.id);
      i.splice(a + 1, 0, t.id),
        this.drafts.set(t.id, s),
        this.paperDrafts.set(t.id, t),
        this.transaction(
          "Копирование страницы",
          [
            { store: "pages", id: t.id, before: null, after: t },
            ...j("objects", [], s),
            { store: "book", id: "pageIds", before: this.book.pageIds, after: i },
          ],
          t.id,
        ),
        await this.show(t.id);
    } else if ("move" === t)
      f(
        "Переместить страницу",
        b("Новый номер", "index", this.book.pageIds.indexOf(e.id) + 1, 1, this.book.pageIds.length),
        (t) => {
          const s = this.book.pageIds.filter((t) => t !== e.id);
          s.splice(+t.get("index") - 1, 0, e.id),
            this.transaction(
              "Перемещение страницы",
              [{ store: "book", id: "pageIds", before: this.book.pageIds, after: s }],
              e.id,
            ),
            this.updatePageStatus(),
            this.panel.hidden || this.paintPages(),
            this.stack?.layout(this.engine.zoom);
        },
        "Переместить",
      );
    else if ("delete" === t) return this.deletePages([e.id]);
  }
  deletePages(t) {
    const e = new Set(t),
      s = this.book.pageIds,
      i = s.filter((t) => !e.has(t));
    if (i.length !== s.length) {
      if (!i.length) throw new Error("В тетради должна остаться хотя бы одна страница.");
      $(
        "Удалить выбранные страницы?",
        `Будет удалено страниц: ${s.length - i.length}. Действие можно отменить.`,
        async () => {
          if ((await Promise.allSettled(this.pendingInputs), await this.queue, this.failed))
            throw this.failed;
          const t = [];
          for (const i of s.filter((t) => e.has(t))) {
            const e = await this.store.get("pages", i),
              s = await this.store.by("objects", "pageId", i);
            t.push(...j("objects", s, []), { store: "pages", id: i, before: e, after: null });
          }
          t.push({ store: "book", id: "pageIds", before: s, after: i });
          const a = this.page.id;
          if ((this.transaction("Удаление страниц", t, a), await this.queue, this.failed)) throw this.failed;
          for (const t of e) this.selectedPages.delete(t);
          await this.show(i.includes(a) ? a : i[Math.min(s.indexOf(a), i.length - 1)]);
        },
        "Удалить",
      );
    }
  }
  updatePageSelection() {
    const t = this.book.pageIds.filter((t) => this.selectedPages.has(t)).length;
    (this.panel.querySelector('[data-command="delete-pages"]').disabled =
      0 === t || t === this.book.pageIds.length),
      (this.panel.querySelector('[data-command="export-pages"]').disabled = 0 === t);
  }
  paintPages() {
    this.clearThumbnails(),
      (this.panel.innerHTML = `<div class="pages-head"><strong>Страницы</strong>${d("new-page", "Добавить страницу", "plus")}</div><div class="page-thumbs">${this.book.pageIds.map((t, e) => `<div class="thumb-selection"><button type="button" data-jump="${t}" class="thumb ${this.page.id === t ? "active" : ""}"><span class="thumb-preview" aria-hidden="true"></span><span>${e + 1}</span></button><input type="checkbox" data-select-page="${t}" aria-label="Выбрать страницу ${e + 1}" ${this.selectedPages.has(t) ? "checked" : ""}></div>`).join("")}</div><footer class="pages-actions">${d("delete-pages", "Удалить выбранные страницы", "trash")}${d("export-pages", "Экспортировать выбранные страницы", "download")}</footer>`),
      this.updatePageSelection(),
      this.panel.querySelector(".thumb.active")?.scrollIntoView({ block: "nearest" });
    const t = new IntersectionObserver(
      (t) => {
        for (const e of t) {
          const t = e.target;
          (t.dataset.visible = String(e.isIntersecting)),
            e.isIntersecting ? this.thumbnail(t).catch(() => {}) : this.hideThumbnail(t);
        }
      },
      { root: this.panel.querySelector(".page-thumbs"), rootMargin: "60px" },
    );
    (this.thumbnailObserver = t), this.panel.querySelectorAll(".thumb").forEach((e) => t.observe(e));
  }
  clearThumbnails() {
    this.thumbnailObserver?.disconnect();
    for (const [t, e] of this.thumbnailJobs ?? []) e.abort.abort(), this.hideThumbnail(t);
    for (const t of this.panel?.querySelectorAll(".thumb-preview canvas") ?? [])
      (t.width = t.height = 1), t.remove();
  }
  hideThumbnail(t) {
    this.thumbnailJobs?.get(t)?.abort.abort(), this.thumbnailJobs?.delete(t);
    const e = t.querySelector("canvas");
    e && ((e.width = e.height = 1), e.remove());
  }
  async thumbnail(t) {
    if (!t.isConnected || "true" !== t.dataset.visible || this.panel.hidden) return;
    if (((this.thumbnailJobs ??= new Map()), this.thumbnailJobs.has(t)))
      return this.thumbnailJobs.get(t).promise;
    const e = new AbortController(),
      s = { abort: e };
    return (
      this.thumbnailJobs.set(t, s),
      (s.promise = (async () => {
        const { signal: s } = e,
          i = t.dataset.jump,
          a = this.paperDrafts.get(i) ?? (await this.store.get("pages", i));
        if (!a) return;
        const o = i === this.page.id,
          n = o
            ? this.engine.objects
            : (this.drafts.get(i) ?? S(await this.store.by("objects", "pageId", i)));
        T(s);
        const r = o ? null : await this.pageMedia(a, n, 220, s);
        try {
          const e = o ? this.engine.options : { ...r, flags: this.settings.flags };
          if (s.aborted || !t.isConnected || "true" !== t.dataset.visible || this.panel.hidden) return;
          const i =
              t.querySelector("canvas") ??
              t.querySelector(".thumb-preview").appendChild(document.createElement("canvas")),
            h = Math.min(96 / a.width, 102 / a.height);
          (i.width = Math.max(1, Math.round(a.width * h))),
            (i.height = Math.max(1, Math.round(a.height * h)));
          const l = i.getContext("2d");
          l.scale(h, h), K(l, a, n, e);
        } finally {
          r?.release();
        }
      })().finally(() => {
        this.thumbnailJobs.get(t) === s && this.thumbnailJobs.delete(t);
      })),
      s.promise
    );
  }
  async flags() {
    return (
      await this.queue,
      this.failed
        ? P(
            this.book.pageIds,
            (await this.bundle()).objects.filter((t) => "flag" === t.type),
          )
        : P(this.book.pageIds, await this.store.by("objects", "bookType", [this.book.id, "flag"]))
    );
  }
  paintTools() {
    const t = this.root.querySelector(".tools-main"),
      e = t.contains(document.activeElement) ? document.activeElement.dataset.tool : null;
    (t.innerHTML =
      this.settings.toolOrder
        .map((t) => {
          const e = this.tool === t,
            s = q.has(t)
              ? `aria-controls="tool-options" aria-expanded="${e && this.optionsOpen}"`
              : 'aria-haspopup="dialog"',
            i = I[t] + (e ? " · настройки" : "");
          return `<button type="button" class="tool ${e ? "active" : ""}" data-tool="${t}" title="${k(i)}" aria-label="${k(I[t])}" aria-pressed="${e}" ${s}>${m(t)}</button>`;
        })
        .join("") +
      `<span class="tool-separator"></span>${d("undo", "Отменить", "undo")}${d("redo", "Повторить", "redo")}`),
      e && t.querySelector(`[data-tool="${e}"]`)?.focus({ preventScroll: !0 }),
      this.paintOptions();
  }
  undoButtons() {
    for (const [t, e] of [
      ["undo", this.undoStack],
      ["redo", this.redoStack],
    ]) {
      const s = this.root.querySelector("[data-command=" + t + "]");
      const disabled = !e.length || !!this.replaying || !!this.failed;
      if (s && s.disabled !== disabled) s.disabled = disabled;
    }
  }
  paintOptions(t = !1) {
    if ((this.undoButtons(), t && "lasso" !== this.tool)) return;
    const e = this.root.querySelector(".tool-options");
    if (!e) return;
    const s = this.settings,
      i = this.tool;
    if (
      (q.has(i) &&
        this.root
          .querySelector(`[data-tool="${i}"]`)
          ?.setAttribute("aria-expanded", String(this.optionsOpen)),
      !this.optionsOpen)
    )
      return (e.hidden = !0), void e.replaceChildren();
    let a = "";
    if (["pen", "marker", "shape"].includes(i)) a = this.inkSettings();
    else if ("eraser" === i)
      a =
        y("Режим", "eraser.kind", { object: "Объектный", partial: "Частичный" }, s.eraser.kind) +
        `<label class="quick-setting">Размер <input aria-label="Размер ластика" type="range" name="eraser.width" min="4" max="150" value="${s.eraser.width}"></label>`;
    else if ("lasso" === i) {
      const t = this.engine.selected.size;
      a =
        y("Выделение", "lasso-mode", { rect: "Прямоугольное", free: "Произвольное" }, this.selection.mode) +
        '<button type="button" class="secondary compact" data-command="filters">Фильтры</button>' +
        (t ? `<span class="ribbon-label">Выбрано: ${t}</span>` : "") +
        d("copy", "Копировать", "copy", t ? "" : "disabled") +
        d("paste", "Вставить", "paper", this.app.clipboard ? "" : "disabled") +
        d("transform", "Размер и поворот", "move", t ? "" : "disabled") +
        d("delete-selection", "Удалить выделенное", "trash", t ? "" : "disabled");
      const e = this.engine.objects.filter((t) => this.engine.selected.has(t.id));
      1 !== e.length ||
        ["stroke", "shape"].includes(e[0].type) ||
        (a += d("edit-selection", "Редактировать объект", "settings"));
    } else
      "ruler" === i &&
        (a = `<label class="quick-setting">Угол <input type="range" min="0" max="360" value="${this.engine.ruler.angle}" name="ruler-angle"></label><span class="ribbon-label" data-ruler-angle>${Math.round(this.engine.ruler.angle)}°</span>\n        <button class="secondary compact" type="button" data-command="toggle-ruler">${this.engine.ruler.visible ? "Скрыть" : "Показать"} линейку</button>`);
    (e.innerHTML = a), (e.hidden = !a);
  }
  choose(t) {
    this.engine.endInput();
    if (((this.placement = null), (this.optionsOpen = !1), this.hint(""), this.tool !== t)) {
      (this.previous = this.tool), (this.tool = t);
      try {
        navigator.vibrate?.(8);
      } catch {}
    }
    (this.engine.tool = this.surfaceTool),
      this.engine.selected.clear(),
      this.engine.invalidate(),
      this.paintTools(),
      this.rememberPosition();
  }
  hint(t, e, s) {
    const i = this.root.querySelector("#editor-hint");
    i &&
      ((i.hidden = !t),
      (i.innerHTML = t
        ? `<span>${k(t)}</span>${e ? `<button type="button" class="secondary compact" data-command="${e}">${k(s)}</button>` : ""}`
        : ""));
  }
  placeNext(t, e = "Коснитесь страницы, чтобы расположить объект") {
    (this.placement = t), (this.engine.tool = "place"), this.hint(e, "cancel-place", "Отмена");
  }
  finishPlace(t) {
    const e = this.placement;
    (this.placement = null),
      (this.engine.tool = this.surfaceTool),
      this.hint(""),
      e && Promise.resolve(e(t)).catch((t) => g(t.message, !0));
  }
  inkSettings() {
    const t = this.tool,
      e = this.settings[t],
      s =
        "pen" === t
          ? y("Тип пера", "pen.kind", M, e.kind)
          : "marker" === t
            ? y("Режим", "marker.kind", { vector: "Векторный", realistic: "Реалистичный" }, e.kind)
            : "",
      i =
        "shape" === t
          ? '<div class="shape-palette" role="group" aria-label="Фигуры">' +
            Object.entries(it)
              .map(
                ([t, [s, i]]) =>
                  `<button type="button" class="icon-button" data-shape="${t}" title="${s}" aria-label="${s}" aria-pressed="${t === e.kind}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${i}"/></svg></button>`,
              )
              .join("") +
            "</div>"
          : "",
      a = this.settings.recentColors
        .map(
          (t) =>
            '<button type="button" class="color-swatch" data-ink-color="' +
            t +
            '" aria-label="Цвет ' +
            t +
            '" style="--sample:' +
            t +
            '"></button>',
        )
        .join(""),
      o = a ? '<div class="recent-ink" role="group" aria-label="Недавние цвета">' + a + "</div>" : "";
    return (
      i +
      `<div class="ink-fields">${s}${tt("Цвет", t + ".color", e.color)}\n      ${b("Толщина", t + ".width", e.width, 1, "marker" === t ? 100 : 40)}\n      ${b("Непрозрачность, %", t + ".opacity", Math.round(100 * e.opacity), 5, 100)}\n      ${y("Стабилизация", t + ".stabilize", { 0: "Базовая", 1: "Мягкая", 2: "Средняя", 3: "Высокая" }, e.stabilize)}</div>` +
      o
    );
  }
  async option(t) {
    if (!t.name || this.loading) return;
    if ("lasso-mode" === t.name) return void (this.selection.mode = t.value);
    if ("ruler-angle" === t.name) return void this.engine.rotateRuler(+t.value);
    const [e, s] = t.name.split(".");
    if (!s || !t.validity.valid) return;
    const i = "opacity" === s ? +t.value / 100 : ["width", "stabilize"].includes(s) ? +t.value : t.value,
      a = { [e]: { ...this.settings[e], [s]: i } };
    if ("pen" === e) {
      if ("kind" === s) {
        if (!Object.hasOwn(M, i)) return;
        a.pen = { ...this.settings.pens[i] };
      }
      a.pens = { ...this.settings.pens, [a.pen.kind]: a.pen };
    }
    "color" === s &&
      /^#[0-9a-f]{6}$/i.test(i) &&
      (a.recentColors = [...new Set([i.toLowerCase(), ...this.settings.recentColors])].slice(0, 8));
    const o = this.app.set(a);
    ("kind" === s || ("color" === s && "color" !== t.type)) && this.paintOptions(), await o;
  }
  copy() {
    const t = this.engine.objects.filter((t) => this.engine.selected.has(t.id));
    if (!t.length) return;
    const e = new Set(t.flatMap((t) => [t.attachment, t.fontAttachment]).filter(Boolean));
    (this.app.clipboard = {
      objects: structuredClone(t),
      assets: [...e].map((t) => this.media.attachments.get(t)).filter(Boolean),
      bookId: this.book.id,
    }),
      this.paintOptions(),
      g("Выделение скопировано.");
  }
  paste() {
    const t = this.app.clipboard;
    t &&
      this.placeNext(async (e) => {
        const s = this.page.id,
          i = new Map();
        for (const e of t.assets) {
          const s = t.bookId === this.book.id ? e : await this.asset(e.blob, e.name);
          i.set(e.id, s.id);
        }
        if (this.page?.id !== s) return;
        const a = N(
            t.objects.flatMap((t) => {
              const e = B(t);
              return [
                [e.minX, e.minY],
                [e.maxX, e.maxY],
              ];
            }),
          ),
          o = e[0] - a.minX,
          n = e[1] - a.minY,
          r = Math.max(Date.now(), (this.engine.objects.at(-1)?.order ?? 0) + 1),
          h = t.objects.map((t, e) => {
            const a = { ...t, id: v(), bookId: this.book.id, pageId: s, order: r + e };
            return (
              t.attachment && (a.attachment = i.get(t.attachment) ?? t.attachment),
              t.fontAttachment && (a.fontAttachment = i.get(t.fontAttachment) ?? t.fontAttachment),
              "flag" === t.type
                ? ((a.x += o), (a.y += n))
                : ((a.matrix = [...(t.matrix ?? [1, 0, 0, 1, 0, 0])]),
                  (a.matrix[4] += o),
                  (a.matrix[5] += n)),
              a
            );
          }),
          l = await this.pageMedia(this.page, [...this.engine.objects, ...h]);
        this.setPageMedia(l),
          this.stack?.active && (this.stack.active.options = this.engine.options),
          this.change([...this.engine.objects, ...h], "Вставка выделения", h);
      }, "Выберите место для вставки");
  }
  deleteSelection() {
    if (!this.engine.selected.size) return;
    const t = this.engine.objects.filter((t) => !this.engine.selected.has(t.id));
    this.engine.selected.clear(), this.change(t, "Удаление выделения");
  }
  filters() {
    f(
      "Фильтры выделения",
      Object.entries(O)
        .map(([t, e]) => Q(e, t, this.selection.filters.has(t)))
        .join(""),
      (t) => {
        this.selection.filters = new Set([...t.keys()]);
      },
      "Применить",
    );
  }
  async command(t) {
    if (this.openingHistory || this.closing) return;
    if (t.dataset.jump) return void (await this.show(t.dataset.jump));
    if ((this.loading || this.replaying) && "back" !== t.dataset.command) return;
    const e = t.dataset;
    if (e.inkColor)
      return void (await this.option({
        name: this.tool + ".color",
        value: e.inkColor,
        validity: { valid: !0 },
      }));
    if (e.shape)
      return (
        await this.app.set({ shape: { ...this.settings.shape, kind: e.shape } }), void this.paintOptions()
      );
    if (e.tool) {
      const t = e.tool;
      if ("flag" === t) {
        if (t !== this.tool) return void this.choose(t);
        const e = f(
          "Флажки",
          `<p>Перетащите флажок на страницу или выберите категорию.</p><div class="action-list">${Object.entries(
            E,
          )
            .map(
              ([t, e]) =>
                `<button type="button" data-flag-choice="${t}"><span style="color:${this.settings.flags[t]}">${m("flag")}</span>${e.label}</button>`,
            )
            .join(
              "",
            )}</div><button type="button" class="secondary" id="custom-flag">Флажок с названием и датой</button>`,
        );
        return (
          (e.querySelector("#custom-flag").onclick = () => this.objects.flag()),
          void e.querySelectorAll("[data-flag-choice]").forEach((t) => {
            const s = (e) =>
              this.add(
                {
                  type: "flag",
                  category: t.dataset.flagChoice,
                  title: "",
                  date: L() + "T12:00:00.000Z",
                  x: e[0],
                  y: e[1],
                  w: 144,
                  h: 34,
                },
                "Новый раздел",
              );
            (t.onclick = () => {
              e.close(), this.placeNext(s);
            }),
              (t.onpointerdown = (i) => {
                const a = [i.clientX, i.clientY];
                t.setPointerCapture(i.pointerId),
                  (t.onpointerup = (i) => {
                    t.onpointerup = null;
                    const o = this.engine.overlay.getBoundingClientRect();
                    R(a, [i.clientX, i.clientY]) > 9 &&
                      i.clientX >= o.left &&
                      i.clientX <= o.right &&
                      i.clientY >= o.top &&
                      i.clientY <= o.bottom &&
                      (e.close(), s(this.engine.point(i)));
                  });
              });
          })
        );
      }
      if ("image" === t || "text" === t) {
        if (t !== this.tool) return void this.choose(t);
        if ("image" === t) await this.objects.image();
        else {
          const t = f(
            "Вставить",
            x([
              ["text", "Рукописный текст", m("text")],
              ["table", "Таблица", m("table")],
            ]),
          );
          t.querySelectorAll("[data-action]").forEach(
            (e) =>
              (e.onclick = () => {
                t.close(), this.objects[e.dataset.action]().catch((t) => g(t.message, !0));
              }),
          );
        }
        return;
      }
      return t === this.tool
        ? ((this.optionsOpen = !this.optionsOpen), void this.paintOptions())
        : (this.choose(t),
          void (
            "ruler" === t && ((this.engine.ruler.visible = !0), this.engine.invalidate(), this.paintOptions())
          ));
    }
    const s = e.command;
    if ("jump-page" === s) return this.jumpPage();
    if ("zoom-lock" === s) return this.engine.toggleZoomLock(), this.rememberPosition(!0);
    if ("editor-settings" === s) return this.editNotebook();
    if ("delete-pages" === s) return this.deletePages([...this.selectedPages]);
    if ("export-pages" === s)
      return this.app.library.exportDialog(
        this.book,
        this.page.id,
        await this.flags(),
        () => this.bundle(),
        new Set(this.selectedPages),
        "selected",
      );
    if ("sync" !== s) {
      if (s)
        if ("back" !== s)
          if ("prev" !== s && "next" !== s)
            if ("new-page" !== s) {
              if ("pages" === s)
                return (
                  (this.panel.hidden = !this.panel.hidden),
                  void (this.panel.hidden ? this.clearThumbnails() : this.paintPages())
                );
              if ("paper" !== s)
                if ("lecture-date" !== s)
                  if ("export" !== s)
                    if ("rescue" !== s) {
                      if ("versions" === s)
                        return (
                          await this.queue,
                          void (await this.app.library.versions(this.book.id, async () => {
                            (this.book = await this.store.get("notebooks", this.book.id)),
                              (this.undoStack = []),
                              (this.redoStack = []),
                              this.drafts.clear(),
                              this.paperDrafts.clear(),
                              await this.show(
                                this.book.pageIds.includes(this.page.id)
                                  ? this.page.id
                                  : this.book.pageIds[0],
                              ),
                              this.updatePageStatus();
                          }))
                        );
                      if ("undo" !== s && "redo" !== s && "copy" !== s && "paste" !== s && "filters" !== s)
                        if ("delete-selection" !== s) {
                          if ("edit-selection" === s) {
                            const t = this.engine.objects.find((t) => this.engine.selected.has(t.id));
                            return void (t && this.objects.edit(t));
                          }
                          if ("transform" !== s) {
                            if ("toggle-ruler" === s)
                              return (
                                (this.engine.ruler.visible = !this.engine.ruler.visible),
                                this.engine.invalidate(),
                                void this.paintOptions()
                              );
                            if ("cancel-place" === s)
                              return (
                                (this.placement = null),
                                (this.engine.tool = this.surfaceTool),
                                void this.hint("")
                              );
                            if (s.startsWith("zoom-")) {
                              const t = this.scroller.getBoundingClientRect(),
                                e =
                                  "zoom-reset" === s ? 1 / this.engine.zoom : "zoom-in" === s ? 1.2 : 1 / 1.2;
                              return void this.engine.zoomAt(
                                e,
                                t.left + t.width / 2,
                                t.top + t.height / 2,
                                "zoom-reset" !== s,
                              );
                            }
                            if ("full" === s) {
                              if (document.fullscreenElement) return void (await document.exitFullscreen());
                              if ("browser" === this.settings.fullscreen && this.root.requestFullscreen)
                                try {
                                  return void (await this.root.requestFullscreen());
                                } catch {}
                              this.root.classList.toggle("focus-mode");
                            }
                          } else
                            f(
                              "Преобразование",
                              et(
                                b("Масштаб, %", "zoom", 100, 10, 400),
                                b("Поворот, °", "rotation", 0, -360, 360),
                                b("По X, пкс", "x", 0, -4e3, 4e3),
                                b("По Y, пкс", "y", 0, -4e3, 4e3),
                              ),
                              (t) => {
                                this.engine.transformSelection(
                                  +t.get("zoom") / 100,
                                  +t.get("rotation"),
                                  +t.get("x"),
                                  +t.get("y"),
                                );
                              },
                              "Применить",
                            );
                        } else this.deleteSelection();
                      else this[s]();
                    } else V(await W(await this.bundle()), U(this.book.title) + "-копия.draw");
                  else
                    this.app.library.exportDialog(
                      this.book,
                      this.page.id,
                      await this.flags(),
                      () => this.bundle(),
                      this.exportPages,
                    );
                else await this.objects.lectureDate();
              else await this.pageMenu();
            } else await this.newPage();
          else await this.turn("next" === s ? 1 : -1);
        else await this.leave();
    } else await this.app.sync.syncNow();
  }
  async leave() {
    if (!this.closing) {
      if (this.pendingInputs.size) await Promise.allSettled(this.pendingInputs);
      this.engine.endInput();
      if (((this.closing = !0), await this.queue, this.failed))
        return (
          (this.closing = !1),
          $(
            "Закрыть рабочую копию?",
            "В хранилище осталась последняя сохранённая версия. Текущие изменения можно сохранить кнопкой «Скачать .draw».",
            () => this.app.close(),
            "Закрыть без сохранения",
          )
        );
      await this.rememberPosition(!0), await this.app.close();
    }
  }
  jumpPage() {
    f(
      "Перейти к странице",
      b("Номер страницы", "page", this.book.pageIds.indexOf(this.page.id) + 1, 1, this.book.pageIds.length),
      async (t) => {
        const e = Number(t.get("page"));
        if (!Number.isInteger(e) || e < 1 || e > this.book.pageIds.length)
          throw new Error("Укажите номер существующей страницы.");
        await this.show(this.book.pageIds[e - 1]);
      },
      "Перейти",
    );
  }
  async editNotebook() {
    if ((await Promise.allSettled(this.pendingInputs), await this.queue, this.failed)) throw this.failed;
    this.app.library.notebookForm(this.book, async (t, e) => {
      if ((e && this.media.attachments.set(e.id, e), !t.length)) return;
      const s = this.viewport();
      for (const e of t) {
        if ("pages" !== e.store) continue;
        this.paperDrafts.set(e.id, e.after);
        const t = this.stack?.entries.get(e.id);
        t && (t.page = e.after);
      }
      if ((this.transaction("Настройки тетради", t, this.page.id), await this.queue, this.failed))
        throw this.failed;
      await this.show(s.id), this.scroller.scrollBy(s.x, s.y), this.updateNotebookHeading();
    });
  }
  updateNotebookHeading() {
    (this.root.querySelector(".editor-title h1").textContent = this.book.title),
      (this.root.querySelector(".editor-subject").textContent = this.app.library.subjectLabel(
        this.book.subjectId,
      ));
  }
  key(t) {
    if (
      this.syncingRemote ||
      document.querySelector("#dialog").open ||
      t.target.closest?.("input,textarea,select")
    )
      return;
    if ("Escape" === t.key && this.placement)
      return (this.placement = null), (this.engine.tool = this.surfaceTool), void this.hint("");
    if ("Escape" === t.key && this.optionsOpen) return (this.optionsOpen = !1), void this.paintOptions();
    const e = t.ctrlKey || t.metaKey,
      s = t.key.toLowerCase();
    e && "z" === s && (t.preventDefault(), t.shiftKey ? this.redo() : this.undo()),
      e && "y" === s && (t.preventDefault(), this.redo()),
      e && "c" === s && this.engine.selected.size && (t.preventDefault(), this.copy()),
      e && "v" === s && this.app.clipboard && (t.preventDefault(), this.paste()),
      "delete" === s && this.deleteSelection(),
      ("pageup" !== s && "pagedown" !== s) ||
        (t.preventDefault(), this.turn("pagedown" === s ? 1 : -1).catch((t) => g(t.message, !0)));
  }
}
