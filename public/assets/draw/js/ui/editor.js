import { throwIfAborted } from "../core/binary.js?v=6";
import { attachmentHash } from "../storage/db.js?v=136";
import {
  CATEGORIES,
  PAPER,
  TOOLS,
  diff,
  inverse,
  localDay,
  makePage,
  now,
  orderedFlags,
  stableId,
  uuid,
} from "../core/model.js?v=121";
import { bounds, box, distance } from "../engine/geometry.js?v=123";
import { GLYPH_ASSET_TYPE } from "../engine/handwriting.js?v=118";
import { Surface } from "../engine/surface.js?v=134";
import { PageStack } from "../engine/pages.js?v=132";
import { renderIdlePage } from "../engine/render.js?v=126";
import { Media, fileName, fromPDF, saveFile, toArchive } from "../export/files.js?v=143";
import { confirmAction, dialog, esc, icon, pickFile, toast } from "./dom.js?v=118";
import { actions, check, color, num, row, select } from "./fields.js?v=118";
import { ObjectTools } from "./objects.js?v=143";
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
  canvasTools = new Set(["pen", "marker", "eraser", "lasso", "shape", "ruler"]),
  d = (t, e, s, i = "") =>
    `<button type="button" class="icon-button" data-command="${t}" title="${e}" aria-label="${e}" ${i}>${icon(s)}</button>`,
  sortByOrder = (t) => t.sort((t, e) => t.order - e.order);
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
  optionsOpen = false;
  constructor(t, e, s) {
    this.app = t;
    this.store = t.store;
    this.book = e;
    this.media = new Media(s);
    this.root = document.querySelector("#editor");
    this.objects = new ObjectTools(this);
  }
  get settings() {
    return this.app.settings;
  }
  get surfaceTool() {
    return "ruler" === this.tool ? "pen" : this.tool;
  }
  async mount() {
    this.root.hidden = false;
    this.root.innerHTML = `<header class="editor-head"><div class="editor-title">\n      ${d("back", "Библиотека", "left")}<div><h1>${esc(this.book.title)}</h1><p><span class="editor-subject">${esc(this.app.library.subjectLabel(this.book.subjectId))}</span> <span>·</span> <span id="save-status" role="status">Сохранено на устройстве</span></p></div></div>\n      <div class="head-buttons">${d("pages", "Страницы", "grid")}${d("sync", "Синхронизировать", "cloud")}${d("versions", "Версии", "history")}${d("lecture-date", "Дата и номер лекции", "flag")}${d("export", "Экспорт", "download")}${d("full", "Полноэкранный режим", "expand")}${d("editor-settings", "Настройки", "settings")}</div></header>\n      <div class="editor-body">\n        <aside class="page-sidebar" hidden></aside>\n        <div class="toolbelt"><div class="tools-main" role="toolbar" aria-label="Инструменты"></div><div id="tool-options" class="tool-options" hidden></div></div>\n        <div class="page-scroll"><div class="stage-wrap"><div class="page-stage"><canvas class="canvas-paper" aria-hidden="true"></canvas><canvas class="canvas-input" aria-label="Рукописная страница"></canvas></div></div></div>\n        <div class="page-indicators"><span class="page-indicator"><span id="floating-zoom">100%</span>${d("zoom-lock", "Зафиксировать масштаб", "lock", 'aria-pressed="false"')}</span><span class="page-indicator" id="floating-page"></span></div>\n        <div class="page-status"><div class="page-navigation">${d("prev", "Предыдущая страница", "left")}<button type="button" id="page-number" data-command="jump-page" title="Перейти к странице"></button>${d("next", "Следующая страница", "chevron")}${d("new-page", "Добавить страницу", "plus")}</div>\n        <div class="page-navigation">${d("zoom-out", "Уменьшить масштаб", "square")}<button data-command="zoom-reset" id="zoom-label" title="Сбросить масштаб">100%</button>${d("zoom-lock", "Зафиксировать масштаб", "lock", 'aria-pressed="false"')}${d("zoom-in", "Увеличить масштаб", "plus")}${d("paper", "Свойства страницы", "paper")}</div></div>\n        <div id="editor-hint" class="editor-hint" hidden></div>\n      </div>`;
    this.root.className = "editor";
    this.root.classList.add("toolbar-" + this.settings.toolbar);
    this.scroller = this.root.querySelector(".page-scroll");
    this.panel = this.root.querySelector(".page-sidebar");
    this.engine = new Surface(this.scroller, {
      settings: () => this.settings,
      inkStarted: () => this.pauseThumbnails(),
      blocked: () =>
        this.openingHistory ||
        (this.loading && !this.readyForInk) ||
        this.closing ||
        this.replaying ||
        this.syncingRemote,
      inputReady: (target) => {
        if (this.openingHistory || this.closing || this.syncingRemote) return;
        if (this.replaying) return this.replaying;
        if (this.stack) {
          const switching = this.stack.switching;
          if (switching?.stage === target.parentElement) return switching.loading?.content ?? this.pageReady;
          if (this.stack.entries.has(target.parentElement?.dataset.page)) return this.pageReady;
        } else if (this.page?.id === this.loadingId) return this.pageReady;
      },
      add: (t, e, s) => this.add(t, e, s),
      change: (t, e, s) => this.change(t, e, void 0, s),
      turn: (t, e) => this.turn(t, e).catch((t) => toast(t.message, true)),
      zoom: () => {
        this.updateZoom();
        this.flashIndicators();
        this.rememberPosition();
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
    });
    "continuous" === this.settings.view &&
      ((this.engine.callbacks.pages = this.stack = new PageStack(this)), await this.stack.prepare());
    this.onScroll = () => {
      this.flashIndicators();
      this.rememberPosition();
    };
    this.scroller.addEventListener("scroll", this.onScroll, { passive: true });
    this.onClick = (t) => {
      const e = t.target.closest("button");
      e && this.command(e).catch((t) => toast(t.message, true));
    };
    this.onChange = (t) => {
      const e = t.target;
      e.dataset.selectPage
        ? (this.selectedPages[e.checked ? "add" : "delete"](e.dataset.selectPage), this.updatePageSelection())
        : this.option(e).catch((t) => toast(t.message, true));
    };
    this.onOutside = (t) => {
      this.optionsOpen &&
        !t.target.closest(".tool-options,[data-tool]") &&
        ((this.optionsOpen = false), this.paintOptions());
    };
    this.onKey = (t) => this.key(t);
    this.onPaste = (t) => {
      if (this.syncingRemote || document.querySelector("#dialog").open) return;
      const e = [...(t.clipboardData?.files ?? [])].filter((t) => t.type.startsWith("image/"));
      e.length && (t.preventDefault(), this.objects.insertImages(e).catch((t) => toast(t.message, true)));
    };
    this.onDragOver = (t) => {
      t.dataTransfer?.types.includes("Files") && t.preventDefault();
    };
    this.onDrop = (t) => {
      if (this.syncingRemote) return;
      const e = [...(t.dataTransfer?.files ?? [])];
      e.length && (t.preventDefault(), this.objects.insertImages(e).catch((t) => toast(t.message, true)));
    };
    this.root.addEventListener("dragover", this.onDragOver);
    this.root.addEventListener("drop", this.onDrop);
    this.onUnload = (t) => {
      this.engine.endInput();
      (this.pending || this.pendingInputs.size || this.failed) && (t.preventDefault(), (t.returnValue = ""));
    };
    this.onPageHide = () => this.backupWrites();
    this.root.addEventListener("click", this.onClick);
    this.root.addEventListener("input", this.onChange);
    document.addEventListener("pointerdown", this.onOutside, true);
    document.addEventListener("keydown", this.onKey);
    document.addEventListener("paste", this.onPaste);
    window.addEventListener("beforeunload", this.onUnload);
    window.addEventListener("pagehide", this.onPageHide);
    const t = (await this.store.get("settings", "draw-position:" + this.book.id))?.value;
    Object.hasOwn(TOOLS, t?.tool) && (this.tool = t.tool);
    this.paintTools();
    this.engine.zoom = t?.zoom ?? 1;
    this.engine.lockedScale = Number.isFinite(t?.lockedScale) && t.lockedScale > 0 ? t.lockedScale : null;
    await this.show(this.book.pageIds.includes(t?.id) ? t.id : this.book.pageIds[0]);
    this.scroller.scrollBy(t?.x ?? 0, t?.y ?? 0);
    this.pagePositionReady = true;
    this.updateZoom();
    this.status();
    this.app.sync.updateEditor(this).catch(() => {});
  }
  destroy() {
    this.destroyed = true;
    clearTimeout(this.savingTimer);
    clearTimeout(this.backupTimer);
    this.rememberPosition(true);
    clearTimeout(this.indicatorTimer);
    const activeOptions = this.stack?.active?.options;
    this.stack?.destroy();
    this.scroller?.removeEventListener("scroll", this.onScroll);
    if (this.engine?.options !== activeOptions) this.engine?.options?.release?.();
    this.engine?.destroy();
    this.clearThumbnails();
    this.media.destroy();
    clearTimeout(this.thumbnailTimer);
    this.root.removeEventListener("click", this.onClick);
    this.root.removeEventListener("input", this.onChange);
    this.root.removeEventListener("dragover", this.onDragOver);
    this.root.removeEventListener("drop", this.onDrop);
    document.removeEventListener("pointerdown", this.onOutside, true);
    this.audio?.close().catch(() => {});
    document.removeEventListener("keydown", this.onKey);
    document.removeEventListener("paste", this.onPaste);
    window.removeEventListener("beforeunload", this.onUnload);
    window.removeEventListener("pagehide", this.onPageHide);
    this.root.hidden = true;
    this.root.innerHTML = "";
  }
  async show(t, e, s = false) {
    if (!this.loading && !this.closing && t) {
      // При отмене новые штрихи ждут окончания replay. Не ждём их здесь повторно.
      if (!this.replaying) {
        this.engine.endInput();
        if (this.pendingInputs.size) await Promise.allSettled(this.pendingInputs);
      }
      let releasePage;
      this.loadingId = t;
      this.pageReady = new Promise((resolve) => {
        releasePage = resolve;
      });
      this.readyForInk = false;
      this.loading = true;
      !this.failed && this.hint("");
      this.placement = null;
      this.engine.tool = this.surfaceTool;
      this.optionsOpen = false;
      try {
        if (this.stack) {
          await this.stack.show(t, e, s);
          this.updateZoom();
          this.paintOptions();
          this.panel.hidden || this.paintPages();
          return void this.rememberPosition();
        }
        const i = this.paperDrafts.get(t) ?? (await this.store.get("pages", t));
        if (!i) throw new Error("Страница не найдена.");
        const a = this.drafts.get(t) ?? sortByOrder(await this.store.by("objects", "pageId", t));
        this.page = i;
        this.engine.set(i, a, { images: new Map(), flags: this.settings.flags });
        this.readyForInk = true;
        releasePage();
        this.updateZoom();
        this.updatePageStatus();
        e && (this.engine.highlight(e.x, e.y), this.engine.selected.add(e.id));
        const o = await this.pageMedia(i, a);
        this.setPageMedia(o);
        this.engine.redraw();
        this.paintOptions();
        this.panel.hidden || this.paintPages();
        this.rememberPosition();
      } finally {
        this.loading = false;
        this.loadingId = null;
        this.pageReady = null;
        releasePage();
      }
    }
  }
  async pageMedia(t, e, s, i) {
    const a = await this.media.page(t, e, s, i, { partial: true });
    a.issues.length && this.handlePageMediaIssues(t.id, a.issues);
    return a;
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
                          .then(() => t.stage && this.stack.load(t, true))
                          .catch((t) => {
                            "AbortError" !== t.name && this.report(t);
                          })
                      : this.stack.load(t, true).catch((t) => {
                          "AbortError" !== t.name && this.report(t);
                        });
                else if (this.page.id === t) {
                  const t = this.page,
                    e = this.engine.objects;
                  this.pageMedia(t, e)
                    .then((s) => {
                      if (this.closing || this.page !== t || this.engine.objects !== e) return s.release();
                      this.setPageMedia(s);
                      this.engine.redraw();
                    })
                    .catch((t) => {
                      "AbortError" !== t.name && this.report(t);
                    });
                }
            }, 0);
          this.reportedAttachments ??= new Set();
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
          for (const e of t) {
            this.media.attachments.set(e.id, e);
            this.media.glyphProfiles.delete(e.id);
          }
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
    this.engine.options?.release?.();
    this.engine.options = { ...t, flags: this.settings.flags };
  }
  report(t) {
    toast(t.message, true);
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
  rememberPosition(t = false) {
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
    const t = (this.saveStatus ??= this.root.querySelector("#save-status"));
    if (!t) return;
    const e = this.failed
      ? "Ошибка сохранения"
      : this.pending
        ? "Сохранение…"
        : this.app.sync.bookStatus(this);
    t.textContent !== e && (t.textContent = e);
    t.classList.toggle("failed", !!this.failed);
    const s = !navigator.onLine || !this.app.online;
    if (s !== this.offline) {
      this.offline = s;
      for (const t of this.root.querySelectorAll("[data-online-only]")) t.hidden = s;
    }
  }
  updateZoom() {
    const t = Math.round(100 * this.engine.zoom) + "%",
      e = null != this.engine.lockedScale;
    this.root.querySelector("#zoom-label").textContent = t;
    this.root.querySelector("#zoom-label").disabled = e;
    this.root.querySelector("#floating-zoom").textContent = t;
    for (const t of this.root.querySelectorAll('[data-command="zoom-lock"]')) {
      const s = e ? "Снять фиксацию масштаба" : "Зафиксировать масштаб";
      t.setAttribute("aria-pressed", String(e));
      t.setAttribute("aria-label", s);
      t.title = s;
    }
  }
  flashIndicators() {
    const t = this.root.querySelector(".page-indicators");
    t.classList.add("visible");
    clearTimeout(this.indicatorTimer);
    this.indicatorTimer = setTimeout(() => t.classList.remove("visible"), 1100);
  }
  updatePageStatus() {
    const t = this.book.pageIds.indexOf(this.page.id),
      e = `${t + 1}/${this.book.pageIds.length}`;
    this.root.querySelector("#page-number").textContent = e;
    this.root
      .querySelector("#page-number")
      .setAttribute("aria-label", `Страница ${t + 1} из ${this.book.pageIds.length}. Перейти к странице`);
    this.root.querySelector("#floating-page").textContent = e;
    this.flashIndicators();
    this.root.querySelector("[data-command=prev]").disabled = t <= 0;
    this.root.querySelector("[data-command=next]").disabled = t >= this.book.pageIds.length - 1;
  }
  restoreActions(t) {
    for (const { action: e, operation: s, changes: i, pageId: a } of t)
      "edit" === e
        ? (this.undoStack.push({ operation: s, changes: i, pageId: a }), (this.redoStack.length = 0))
        : "undo" === e
          ? (this.undoStack.pop(),
            this.redoStack.push({ operation: s.replace(/^Отмена: /, ""), changes: inverse(i), pageId: a }))
          : "redo" === e &&
            (this.redoStack.pop(),
            this.undoStack.push({ operation: s.replace(/^Повтор: /, ""), changes: i, pageId: a }));
  }
  transaction(operation, changes, pageId, action = "edit", ink = false) {
    if (!changes.length) return;
    if (action === "edit") {
      this.undoStack.push({ operation, changes, pageId });
      this.redoStack.length = 0;
      if (this.undoStack.length > 140) this.undoStack.shift();
    }
    const revision = this.book.revision;
    const at = now();
    this.book = { ...this.book, revision: revision + 1, updated: at };
    for (const change of changes) {
      if (change.store === "book") this.book[change.id] = change.after;
      const page = change.store === "pages" ? change.id : (change.after ?? change.before)?.pageId;
      if (page) this.dirtyPages.set(page, revision + 1);
    }
    this.writes.push({ revision, operation, changes, at, meta: { pageId: pageId ?? null, action } });
    if (this.failed || ++this.pending !== 1) {
      if (this.failed || this.backupOwner) this.scheduleWriteBackup();
      return;
    }
    this.confirmedStamp = this.book.stamp;

    // Микрозадача запускает запись после обработчика ввода, без таймера.
    // Пока транзакция выполняется, новые операции накапливаются в том же списке.
    this.queue = this.queue.then(() => this.flushWrites(ink));
  }

  nextWriteBatch() {
    // Собираем короткие штрихи вместе, но не удерживаем главный поток
    // упаковкой большого количества длинных линий за один проход.
    let count = 0;
    let points = 0;
    for (const { changes } of this.writes) {
      const stroke = changes.length === 1 && changes[0].before === null && changes[0].after;
      if (!stroke || stroke.type !== "stroke") {
        if (!count) count = Math.min(64, this.writes.length);
        break;
      }
      points += stroke.points.length;
      if (count && points > 4096) break;
      if (++count === 128) break;
    }
    return this.writes.slice(0, count);
  }

  scheduleWriteBackup() {
    if (this.destroyed || this.backupTimer || !this.writes.length) return;
    this.backupTimer = setTimeout(() => {
      this.backupTimer = null;
      this.backupWrites();
    }, this.backupWait ?? 40);
  }

  async backupWrites() {
    if (!this.writes.length || !this.confirmedStamp) return;
    const owner = (this.backupOwner ??= uuid());
    if (this.backupSaving) {
      await this.backupSaving;
      if (this.backupOwner === owner) return this.backupWrites();
      return;
    }
    const first = this.writes[0].revision;
    const previous = this.backedUntil >= first ? this.backupToken : null;
    const writes = this.writes.slice(previous ? this.backedUntil - first : 0);
    if (!writes.length) return;
    for (const write of writes) write.stamp ??= uuid();
    const token = uuid();
    this.backupSaving = this.store
      .saveWriteBackup(this.book.id, {
        stamp: this.confirmedStamp,
        owner,
        token,
        writes,
        previous,
      })
      .then(() => {
        if (this.backupOwner !== owner) return;
        this.backedUntil = writes.at(-1).revision + 1;
        this.backupToken = token;
        this.backupWait = 40;
      })
      .catch((error) => {
        if (this.backupOwner !== owner) return;
        // Прерванная транзакция не меняет указатель. Повторяем только недостающую часть.
        if (error.name === "InvalidStateError") this.backupToken = null;
        this.backupWait = Math.min(5000, (this.backupWait ?? 40) * 2);
        if (this.backupWait <= 640) this.scheduleWriteBackup();
      })
      .finally(() => {
        this.backupSaving = null;
      });
    await this.backupSaving;
  }

  async clearWriteBackup() {
    clearTimeout(this.backupTimer);
    this.backupTimer = null;
    if (!this.backupOwner) return;
    const owner = this.backupOwner;
    this.backupOwner = null;
    this.backupToken = null;
    this.backedUntil = 0;
    await this.store.clearWriteBackup(this.book.id, { owner });
  }

  async saveBatch(batch) {
    const { id } = this.book;
    const { revision } = batch[0];
    try {
      return await this.store.applyBatch(id, revision, batch);
    } catch (error) {
      // AbortError отменяет транзакцию целиком. Одна повторная попытка
      // с той же ревизией не может затереть изменения другой вкладки.
      if (error?.name !== "AbortError") throw error;
      return this.store.applyBatch(id, revision, batch);
    }
  }

  async flushWrites(ink = false) {
    if (ink && !document.hidden) {
      this.savingTimer = setTimeout(() => this.status(), 120);
    } else {
      this.status();
    }
    try {
      while (this.writes.length) {
        // В журнале у каждого штриха остаются своя ревизия и своя отмена.
        const batch = this.nextWriteBatch();
        this.scheduleWriteBackup();
        const saved = await this.saveBatch(batch);
        // Следующий пакет получает собственный срок. Длинная очередь быстрых
        // транзакций не требует резервной записи каждые 40 мс.
        clearTimeout(this.backupTimer);
        this.backupTimer = null;
        this.confirmedStamp = saved.stamp;
        this.writes.splice(0, batch.length);
        this.pending -= batch.length;
        if (this.book.revision === saved.revision) this.book.stamp = saved.stamp;
        this.syncRecord = { queued: true, confirmed: false };
        for (const [pageId, revision] of this.dirtyPages) {
          if (revision > saved.revision) continue;
          const entry = this.stack?.entries.get(pageId);
          if (entry?.pendingInk && !entry.loading) delete entry.pendingInk;
          this.dirtyPages.delete(pageId);
          this.drafts.delete(pageId);
          this.paperDrafts.delete(pageId);
        }
      }
    } catch (error) {
      clearTimeout(this.backupTimer);
      this.backupTimer = null;
      this.failed = error;
      this.pending = 0;
      this.report(error);
      this.hint("Запись прервана. Повторите синхронизацию или сохраните копию.", "rescue", "Скачать .draw");
      this.undoButtons();
      await this.backupWrites();
    }
    if (!this.failed && this.backupOwner) {
      // Сбой очистки не отменяет уже подтверждённую запись. При открытии
      // устаревший снимок отсекается проверкой ревизии и stamp.
      this.clearWriteBackup().catch(() => {});
    }
    clearTimeout(this.savingTimer);
    this.status();
    if (!this.failed) this.app.sync?.schedule(document.hidden ? 0 : undefined);
  }
  async retryWrites() {
    if (!this.failed || !this.writes.length) return;
    this.failed = null;
    this.pending = this.writes.length;
    this.queue = this.queue.then(() => this.flushWrites());
    await this.queue;
    if (!this.failed) {
      this.hint("");
      this.undoButtons();
    }
  }
  async storedBook() {
    await Promise.allSettled(this.pendingInputs);
    await this.queue;
    return this.failed || this.writes.length ? null : this.book;
  }
  async bundle(options) {
    const saved = await this.storedBook();
    const t = await this.store.bundle(this.book.id, saved ? options : undefined);
    if (!this.failed) return t;
    const e = new Map(t.pages.map((t) => [t.id, t]));
    for (const [t, s] of this.paperDrafts) e.set(t, s);
    const s = new Set(this.book.pageIds),
      i = t.objects.filter((t) => s.has(t.pageId) && !this.drafts.has(t.pageId));
    for (const [t, e] of this.drafts) s.has(t) && i.push(...e);
    const a = new Set(i.map((t) => t.id));
    for (const t of s) for (const e of this.stack?.entries.get(t)?.pendingInk ?? []) a.has(e.id) || i.push(e);
    return { ...t, book: this.book, pages: this.book.pageIds.map((t) => e.get(t)), objects: i, journal: [] };
  }
  add(object, label, input) {
    this.lastInk = performance.now();
    if (!this.page) return;
    const attached = this.engine.attach(object, input?.finished && input.object === object);
    const objects = this.engine.objects;
    objects.push(attached);
    if (!input?.finished) return this.change(objects, label, [attached]);

    // Объект уже находится в массиве текущей страницы. Для истории
    // достаточно одной операции, сравнение всего документа не требуется.
    this.drafts.set(this.page.id, objects);
    if (this.stack?.active && this.stack.active.objects !== objects) this.stack.active.objects = objects;
    this.engine.queueStroke(attached, input);
    this.transaction(
      label,
      [{ store: "objects", id: attached.id, before: null, after: attached }],
      this.page.id,
      "edit",
      true,
    );
    if (this.undoStack.length === 1 || this.buttonState !== 1) this.undoButtons();
    if (!this.panel.hidden) this.scheduleThumbnail();
  }
  addSpanning(t, e) {
    this.lastInk = performance.now();
    const s = uuid(),
      i = [],
      a = [],
      o = new Set();
    for (const { entry: n, points: r } of e) {
      const e = n.page.id,
        h = e === this.page.id ? this.engine.objects : (this.drafts.get(e) ?? n.objects),
        d = h ?? (n.pendingInk ??= []),
        l = Math.max(Date.now(), (d.at(-1)?.order ?? 0) + 1),
        c = { ...t, id: uuid(), bookId: this.book.id, pageId: e, linked: s, points: r, order: l };
      d.push(c);
      i.push({ store: "objects", id: c.id, before: null, after: c });
      h && ((n.objects = h), this.drafts.set(e, h), e === this.page.id ? a.push(c) : o.add(n));
    }
    a.length && this.engine.setObjects(this.engine.objects, a);
    for (const t of o) this.stack.paint(t, true);
    this.transaction("marker" === t.tool ? "Выделение маркером" : "Рукописный штрих", i, this.page.id);
    this.paintOptions(true);
  }
  replace(t, e) {
    this.change(
      this.engine.objects.map((e) => (e.id === t.id ? t : e)),
      e,
    );
  }
  change(objects, label, added, applied) {
    const changes =
      applied ??
      (added
        ? added.map((after) => ({ store: "objects", id: after.id, before: null, after }))
        : diff("objects", this.engine.objects, objects));
    if (!changes.length) return;
    this.drafts.set(this.page.id, objects);
    this.engine.setObjects(objects, added, !!applied);
    if (this.stack?.active) this.stack.active.objects = objects;
    this.transaction(label, changes, this.page.id);
    this.paintOptions(true);
    if (!this.panel.hidden) this.scheduleThumbnail();
  }

  pauseThumbnails() {
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = null;
    for (const [thumb, job] of this.thumbnailJobs ?? []) {
      job.abort.abort();
      this.thumbnailJobs.delete(thumb);
      (this.deferredThumbs ??= new Set()).add(thumb);
    }
    if (this.deferredThumbs?.size) this.scheduleThumbnail();
  }
  scheduleThumbnail(thumb = this.panel.querySelector(".thumb.active")) {
    if (thumb) (this.deferredThumbs ??= new Set()).add(thumb);
    clearTimeout(this.thumbnailTimer);
    this.thumbnailTimer = setTimeout(() => {
      if (this.engine.active || this.engine.touches.size) return this.scheduleThumbnail(null);
      const next = this.deferredThumbs?.values().next().value;
      if (!next) return;
      this.deferredThumbs.delete(next);
      this.thumbnail(next).catch(() => {});
      if (this.deferredThumbs.size) this.scheduleThumbnail(null);
    }, 320);
  }
  replayLocal(t, e, s) {
    // У одиночного штриха одна страница и одна операция. Не строим карту
    // страниц для обычной отмены и повтора в текущей тетради.
    if (e.length === 1 && e[0].store === "objects") {
      const { before, after } = e[0];
      const stroke = after ?? before;
      if (
        (before === null || after === null) &&
        stroke?.type === "stroke" &&
        stroke.pageId === this.page.id &&
        !stroke.attachment &&
        !stroke.fontAttachment &&
        this.engine.replayTail(e)
      ) {
        const objects = this.engine.objects;
        this.drafts.set(this.page.id, objects);
        if (this.stack?.active) this.stack.active.objects = objects;
        return this.finishReplay(t, e, s);
      }
    }
    const i = new Map();
    for (const { store: t, before: s, after: a } of e) {
      const e = a ?? s;
      if ("objects" !== t || s?.attachment || a?.attachment || s?.fontAttachment || a?.fontAttachment)
        return false;
      const o = e.pageId,
        n =
          o === this.page.id
            ? this.engine.objects
            : (this.drafts.get(o) ?? this.stack?.entries.get(o)?.objects);
      if (!n) return false;
      i.has(o) || i.set(o, { objects: n, changes: [] });
      i.get(o).changes.push({ id: e.id, before: s, after: a });
    }
    for (const [t, e] of i) {
      const s = this.stack?.entries.get(t);
      let i = e.objects;
      if (t === this.page.id && this.engine.replayTail(e.changes)) i = this.engine.objects;
      else {
        const s = new Map(i.map((t) => [t.id, t]));
        for (const t of e.changes) t.after ? s.set(t.id, t.after) : s.delete(t.id);
        i = sortByOrder([...s.values()]);
        t === this.page.id && this.engine.setObjects(i);
      }
      s && ((s.objects = i), t !== this.page.id && this.stack.paint(s, true));
      this.drafts.set(t, i);
    }
    return this.finishReplay(t, e, s);
  }

  finishReplay(entry, changes, action) {
    const prefix = action === "undo" ? "Отмена: " : "Повтор: ";
    this.transaction(prefix + entry.operation, changes, entry.pageId, action);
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
          );
        t.after ? i.get(e).set(t.id, t.after) : i.get(e).delete(t.id);
      }
    for (const [t, e] of i) this.drafts.set(t, sortByOrder([...e.values()]));
    if (this.stack)
      for (const [t] of i) {
        const e = this.stack.entries.get(t);
        e && ((e.objects = this.drafts.get(t)), this.stack.paint(e, true));
      }
    this.transaction(("undo" === s ? "Отмена: " : "Повтор: ") + t.operation, e, t.pageId, s);
    const a = this.viewport(),
      o = this.book.pageIds.includes(a.id) ? a.id : this.book.pageIds[0];
    if (e.some((t) => "objects" !== t.store)) {
      await this.show(o, null, true);
      this.scroller.scrollBy(a.x, a.y);
    } else {
      if (!this.stack && i.has(this.page.id)) {
        const t = this.drafts.get(this.page.id);
        this.setPageMedia(await this.pageMedia(this.page, t));
        this.engine.setObjects(t);
      }
      if (this.stack)
        for (const [t] of i) {
          const e = this.stack.entries.get(t);
          e?.stage &&
            (e === this.stack.active && this.engine.setObjects(e.objects), await this.stack.load(e, true));
        }
    }
    this.updatePageStatus();
    this.updateNotebookHeading();
    this.paintOptions(true);
  }
  undo() {
    return this.historyStep(false);
  }
  redo() {
    return this.historyStep(true);
  }
  historyStep(t) {
    if (this.replaying || this.failed || this.closing || this.loading || this.syncingRemote) return;
    if ((this.engine.endInput(), this.pendingInputs.size))
      return Promise.allSettled(this.pendingInputs).then(() => this.historyStep(t));
    const e = t ? this.redoStack : this.undoStack,
      s = t ? this.undoStack : this.redoStack,
      i = e.pop();
    if (!i) return;
    s.push(i);
    const a = t ? "redo" : "undo",
      o = t ? i.changes : inverse(i.changes);
    if (this.replayLocal(i, o, a)) return;
    this.replaying = this.replay(i, o, a)
      .catch((error) => this.report(error))
      .finally(() => {
        this.replaying = null;
        this.undoButtons();
      });
    this.undoButtons();
    return this.replaying;
  }
  async asset(t, e) {
    const s = await attachmentHash(t),
      i = t.type === GLYPH_ASSET_TYPE ? await stableId(this.book.id + ":glyphs:" + s) : uuid(),
      a = [...this.media.attachments.values()].find(
        (e) => e.id === i || (e.sha256 === s && (e.blob?.type ?? e.mime) === t.type),
      ),
      o = { id: a?.id ?? i, bookId: this.book.id, blob: t, name: e.slice(0, 255), sha256: s };
    await this.store.put("attachments", o);
    this.media.attachments.set(o.id, o);
    return o;
  }
  async turn(t, e = true) {
    if (this.loading || !this.page) return;
    const s = this.book.pageIds.indexOf(this.page.id),
      i = this.book.pageIds[s + t];
    if (i) {
      this.edgeIntent = null;
      return void (await this.show(i));
    }
    t > 0 &&
      !e &&
      performance.now() - (this.addedAt ?? -5e3) > 1400 &&
      ((this.addedAt = performance.now()), await this.newPage());
  }
  async newPage(t = true) {
    const e = this.page,
      s = makePage(this.book.id, { paper: this.book.paper ?? e.paper });
    this.paperDrafts.set(s.id, s);
    const i = [...this.book.pageIds, s.id];
    this.transaction(
      "Добавление страницы",
      [
        { store: "pages", id: s.id, before: null, after: s },
        { store: "book", id: "pageIds", before: this.book.pageIds, after: i },
      ],
      s.id,
    );
    this.stack && (await this.stack.get(s.id), this.stack.layout(this.engine.zoom), this.updatePageStatus());
    t && (await this.show(s.id));
  }
  async pageMenu() {
    const t = this.page,
      e = dialog(
        "Страница " + (this.book.pageIds.indexOf(t.id) + 1),
        actions([
          ["props", "Тип бумаги", icon("paper")],
          ["duplicate", "Копировать страницу", icon("copy")],
          ["move", "Переместить страницу", icon("move")],
          ["pdf", "Добавить страницы из PDF", icon("upload")],
          ["delete", "Удалить страницу", icon("trash"), "remove"],
        ]),
      );
    e.querySelectorAll("[data-action]").forEach(
      (s) =>
        (s.onclick = () => {
          e.close();
          this.pageAction(s.dataset.action, t).catch((t) => toast(t.message, true));
        }),
    );
  }
  async pageAction(t, e) {
    if ("props" === t)
      dialog(
        "Свойства бумаги",
        `<p>${e.width} × ${e.height} пкс${e.pdf ? " · оригинальная страница PDF" : ""}</p>` +
          select("Тип бумаги", "paper", PAPER, e.paper),
        (t) => {
          if (e.pdf) throw new Error("Фон этой страницы — оригинальный PDF.");
          const s = { ...e, paper: t.get("paper") };
          this.paperDrafts.set(e.id, s);
          this.page = s;
          this.engine.page = s;
          this.engine.redraw();
          this.stack?.active && (this.stack.active.page = s);
          this.transaction("Настройки бумаги", [{ store: "pages", id: e.id, before: e, after: s }], e.id);
        },
      );
    else if ("pdf" === t)
      pickFile(".pdf,application/pdf", async (t) => {
        const e = await fromPDF(t),
          s = this.book.pageIds;
        for (const t of e.attachments) {
          const e = { ...t, bookId: this.book.id };
          await this.store.put("attachments", e);
          this.media.attachments.set(e.id, e);
        }
        const i = e.pages.map((t) => ({ ...t, bookId: this.book.id })),
          a = i.map(
            (t) => (this.paperDrafts.set(t.id, t), { store: "pages", id: t.id, before: null, after: t }),
          );
        a.push({ store: "book", id: "pageIds", before: s, after: [...s, ...i.map((t) => t.id)] });
        this.transaction("Импорт страниц PDF", a, i[0].id);
        await this.show(i[0].id);
      });
    else if ("duplicate" === t) {
      const t = { ...e, id: uuid() },
        s = this.engine.objects.map((e) => ({ ...e, id: uuid(), pageId: t.id })),
        i = [...this.book.pageIds],
        a = i.indexOf(e.id);
      i.splice(a + 1, 0, t.id);
      this.drafts.set(t.id, s);
      this.paperDrafts.set(t.id, t);
      this.transaction(
        "Копирование страницы",
        [
          { store: "pages", id: t.id, before: null, after: t },
          ...diff("objects", [], s),
          { store: "book", id: "pageIds", before: this.book.pageIds, after: i },
        ],
        t.id,
      );
      await this.show(t.id);
    } else if ("move" === t)
      dialog(
        "Переместить страницу",
        num("Новый номер", "index", this.book.pageIds.indexOf(e.id) + 1, 1, this.book.pageIds.length),
        (t) => {
          const s = this.book.pageIds.filter((t) => t !== e.id);
          s.splice(+t.get("index") - 1, 0, e.id);
          this.transaction(
            "Перемещение страницы",
            [{ store: "book", id: "pageIds", before: this.book.pageIds, after: s }],
            e.id,
          );
          this.updatePageStatus();
          this.panel.hidden || this.paintPages();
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
      confirmAction(
        "Удалить выбранные страницы?",
        `Будет удалено страниц: ${s.length - i.length}. Действие можно отменить.`,
        async () => {
          if ((await Promise.allSettled(this.pendingInputs), await this.queue, this.failed))
            throw this.failed;
          const t = [];
          for (const i of s.filter((t) => e.has(t))) {
            const e = await this.store.get("pages", i),
              s = await this.store.by("objects", "pageId", i);
            t.push(...diff("objects", s, []), { store: "pages", id: i, before: e, after: null });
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
    this.panel.querySelector('[data-command="delete-pages"]').disabled =
      0 === t || t === this.book.pageIds.length;
    this.panel.querySelector('[data-command="export-pages"]').disabled = 0 === t;
  }
  paintPages() {
    this.clearThumbnails();
    this.panel.innerHTML = `<div class="pages-head"><strong>Страницы</strong>${d("new-page", "Добавить страницу", "plus")}</div><div class="page-thumbs">${this.book.pageIds.map((t, e) => `<div class="thumb-selection"><button type="button" data-jump="${t}" class="thumb ${this.page.id === t ? "active" : ""}"><span class="thumb-preview" aria-hidden="true"></span><span>${e + 1}</span></button><input type="checkbox" data-select-page="${t}" aria-label="Выбрать страницу ${e + 1}" ${this.selectedPages.has(t) ? "checked" : ""}></div>`).join("")}</div><footer class="pages-actions">${d("delete-pages", "Удалить выбранные страницы", "trash")}${d("export-pages", "Экспортировать выбранные страницы", "download")}</footer>`;
    this.updatePageSelection();
    this.panel.querySelector(".thumb.active")?.scrollIntoView({ block: "nearest" });
    const t = new IntersectionObserver(
      (t) => {
        for (const e of t) {
          const t = e.target;
          t.dataset.visible = String(e.isIntersecting);
          e.isIntersecting ? this.thumbnail(t).catch(() => {}) : this.hideThumbnail(t);
        }
      },
      { root: this.panel.querySelector(".page-thumbs"), rootMargin: "60px" },
    );
    this.thumbnailObserver = t;
    this.panel.querySelectorAll(".thumb").forEach((e) => t.observe(e));
  }
  clearThumbnails() {
    clearTimeout(this.thumbnailTimer);
    this.deferredThumbs?.clear();
    this.thumbnailObserver?.disconnect();
    this.thumbnailObserver = null;
    for (const thumb of this.thumbnailJobs?.keys() ?? []) this.hideThumbnail(thumb);
    for (const t of this.panel?.querySelectorAll(".thumb-preview canvas") ?? []) {
      t.width = t.height = 1;
      t.remove();
    }
  }
  hideThumbnail(t) {
    this.deferredThumbs?.delete(t);
    this.thumbnailJobs?.get(t)?.abort.abort();
    this.thumbnailJobs?.delete(t);
    const e = t.querySelector("canvas");
    e && ((e.width = e.height = 1), e.remove());
  }
  async thumbnail(t) {
    if (!t.isConnected || "true" !== t.dataset.visible || this.panel.hidden) return;
    if (((this.thumbnailJobs ??= new Map()), this.thumbnailJobs.has(t)))
      return this.thumbnailJobs.get(t).promise;
    if (
      this.engine.active ||
      this.engine.touches.size ||
      performance.now() - (this.lastInk ?? -Infinity) < 280
    )
      return this.scheduleThumbnail(t);
    const revision = this.book.revision;
    const e = new AbortController(),
      s = { abort: e };
    this.thumbnailJobs.set(t, s);
    s.promise = (async () => {
      const { signal: s } = e,
        i = t.dataset.jump,
        a = this.paperDrafts.get(i) ?? (await this.store.get("pages", i));
      if (!a) return;
      const o = i === this.page.id,
        n = o
          ? this.engine.objects
          : (this.drafts.get(i) ?? sortByOrder(await this.store.by("objects", "pageId", i)));
      throwIfAborted(s);
      const r = o ? null : await this.pageMedia(a, n, 220, s);
      try {
        const e = o ? this.engine.options : { ...r, flags: this.settings.flags };
        if (s.aborted || !t.isConnected || "true" !== t.dataset.visible || this.panel.hidden) return;
        if (
          this.engine.active ||
          this.engine.touches.size ||
          this.book.revision !== revision ||
          o !== (i === this.page.id)
        )
          return this.scheduleThumbnail(t);
        const preview = t.querySelector(".thumb-preview");
        const canvas = document.createElement("canvas");
        const scale = Math.min(96 / a.width, 102 / a.height);
        canvas.width = Math.max(1, Math.round(a.width * scale));
        canvas.height = Math.max(1, Math.round(a.height * scale));
        try {
          const context = canvas.getContext("2d");
          if (o && this.engine.paper?.width > 1) {
            this.engine.flushInk();
            context.drawImage(this.engine.paper, 0, 0, canvas.width, canvas.height);
          } else {
            context.scale(scale, scale);
            await renderIdlePage(context, a, n, e, () => throwIfAborted(s));
          }
          if (s.aborted || !t.isConnected || t.dataset.visible !== "true" || this.panel.hidden) return;
          if (this.book.revision !== revision || o !== (i === this.page.id)) return this.scheduleThumbnail(t);
          const old = preview.querySelector("canvas");
          if (old) old.width = old.height = 1;
          preview.replaceChildren(canvas);
        } finally {
          if (!canvas.isConnected) canvas.width = canvas.height = 1;
        }
      } finally {
        r?.release();
      }
    })().finally(() => {
      this.thumbnailJobs.get(t) === s && this.thumbnailJobs.delete(t);
    });
    return s.promise;
  }
  async flags() {
    await this.queue;
    return this.failed
      ? orderedFlags(
          this.book.pageIds,
          (await this.bundle()).objects.filter((t) => "flag" === t.type),
        )
      : orderedFlags(this.book.pageIds, await this.store.by("objects", "bookType", [this.book.id, "flag"]));
  }
  paintTools() {
    this.buttonState = null;
    const t = this.root.querySelector(".tools-main"),
      e = t.contains(document.activeElement) ? document.activeElement.dataset.tool : null;
    t.innerHTML =
      this.settings.toolOrder
        .map((t) => {
          const e = this.tool === t,
            s = canvasTools.has(t)
              ? `aria-controls="tool-options" aria-expanded="${e && this.optionsOpen}"`
              : 'aria-haspopup="dialog"',
            i = TOOLS[t] + (e ? " · настройки" : "");
          return `<button type="button" class="tool ${e ? "active" : ""}" data-tool="${t}" title="${esc(i)}" aria-label="${esc(TOOLS[t])}" aria-pressed="${e}" ${s}>${icon(t)}</button>`;
        })
        .join("") +
      `<span class="tool-separator"></span>${d("undo", "Отменить", "undo")}${d("redo", "Повторить", "redo")}`;
    this.undoButton = t.querySelector('[data-command="undo"]');
    this.redoButton = t.querySelector('[data-command="redo"]');
    e && t.querySelector(`[data-tool="${e}"]`)?.focus({ preventScroll: true });
    this.paintOptions();
  }
  undoButtons() {
    const state =
      this.replaying || this.failed ? 0 : (this.undoStack.length ? 1 : 0) | (this.redoStack.length ? 2 : 0);
    if (state === this.buttonState) return;
    this.buttonState = state;
    if (this.undoButton) this.undoButton.disabled = !(state & 1);
    if (this.redoButton) this.redoButton.disabled = !(state & 2);
  }
  paintOptions(t = false) {
    if ((this.undoButtons(), t && "lasso" !== this.tool)) return;
    const e = this.root.querySelector(".tool-options");
    if (!e) return;
    const s = this.settings,
      i = this.tool;
    if (
      (canvasTools.has(i) &&
        this.root
          .querySelector(`[data-tool="${i}"]`)
          ?.setAttribute("aria-expanded", String(this.optionsOpen)),
      !this.optionsOpen)
    ) {
      e.hidden = true;
      return void e.replaceChildren();
    }
    let a = "";
    if (["pen", "marker", "shape"].includes(i)) a = this.inkSettings();
    else if ("eraser" === i)
      a =
        select("Режим", "eraser.kind", { object: "Объектный", partial: "Частичный" }, s.eraser.kind) +
        `<label class="quick-setting">Размер <input aria-label="Размер ластика" type="range" name="eraser.width" min="4" max="150" value="${s.eraser.width}"></label>`;
    else if ("lasso" === i) {
      const t = this.engine.selected.size;
      a =
        select(
          "Выделение",
          "lasso-mode",
          { rect: "Прямоугольное", free: "Произвольное" },
          this.selection.mode,
        ) +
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
    e.innerHTML = a;
    e.hidden = !a;
  }
  choose(t) {
    if (
      (this.engine.endInput(),
      (this.placement = null),
      (this.optionsOpen = false),
      this.hint(""),
      this.tool !== t)
    ) {
      this.previous = this.tool;
      this.tool = t;
      try {
        navigator.vibrate?.(8);
      } catch {}
    }
    this.engine.tool = this.surfaceTool;
    this.engine.selected.clear();
    this.engine.invalidate();
    this.paintTools();
    this.rememberPosition();
  }
  hint(t, e, s) {
    const i = this.root.querySelector("#editor-hint");
    i &&
      ((i.hidden = !t),
      (i.innerHTML = t
        ? `<span>${esc(t)}</span>${e ? `<button type="button" class="secondary compact" data-command="${e}">${esc(s)}</button>` : ""}`
        : ""));
  }
  placeNext(t, e = "Коснитесь страницы, чтобы расположить объект") {
    this.placement = t;
    this.engine.tool = "place";
    this.hint(e, "cancel-place", "Отмена");
  }
  finishPlace(t) {
    const e = this.placement;
    this.placement = null;
    this.engine.tool = this.surfaceTool;
    this.hint("");
    e && Promise.resolve(e(t)).catch((t) => toast(t.message, true));
  }
  inkSettings() {
    const t = this.tool,
      e = this.settings[t],
      s =
        "pen" === t
          ? select("Тип пера", "pen.kind", M, e.kind)
          : "marker" === t
            ? select("Режим", "marker.kind", { vector: "Векторный", realistic: "Реалистичный" }, e.kind)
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
      `<div class="ink-fields">${s}${color("Цвет", t + ".color", e.color)}\n      ${num("Толщина", t + ".width", e.width, 1, "marker" === t ? 100 : 40)}\n      ${num("Непрозрачность, %", t + ".opacity", Math.round(100 * e.opacity), 5, 100)}\n      ${select("Стабилизация", t + ".stabilize", { 0: "Базовая", 1: "Мягкая", 2: "Средняя", 3: "Высокая" }, e.stabilize)}</div>` +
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
    ("kind" === s || ("color" === s && "color" !== t.type)) && this.paintOptions();
    await o;
  }
  copy() {
    const t = this.engine.objects.filter((t) => this.engine.selected.has(t.id));
    if (!t.length) return;
    const e = new Set(t.flatMap((t) => [t.attachment, t.fontAttachment]).filter(Boolean));
    this.app.clipboard = {
      objects: structuredClone(t),
      assets: [...e].map((t) => this.media.attachments.get(t)).filter(Boolean),
      bookId: this.book.id,
    };
    this.paintOptions();
    toast("Выделение скопировано.");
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
        const a = box(
            t.objects.flatMap((t) => {
              const e = bounds(t);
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
            const a = { ...t, id: uuid(), bookId: this.book.id, pageId: s, order: r + e };
            t.attachment && (a.attachment = i.get(t.attachment) ?? t.attachment);
            t.fontAttachment && (a.fontAttachment = i.get(t.fontAttachment) ?? t.fontAttachment);
            "flag" === t.type
              ? ((a.x += o), (a.y += n))
              : ((a.matrix = [...(t.matrix ?? [1, 0, 0, 1, 0, 0])]), (a.matrix[4] += o), (a.matrix[5] += n));
            return a;
          }),
          d = await this.pageMedia(this.page, [...this.engine.objects, ...h]);
        this.setPageMedia(d);
        this.stack?.active && (this.stack.active.options = this.engine.options);
        this.change([...this.engine.objects, ...h], "Вставка выделения", h);
      }, "Выберите место для вставки");
  }
  deleteSelection() {
    if (!this.engine.selected.size) return;
    const t = this.engine.objects.filter((t) => !this.engine.selected.has(t.id));
    this.engine.selected.clear();
    this.change(t, "Удаление выделения");
  }
  filters() {
    dialog(
      "Фильтры выделения",
      Object.entries(O)
        .map(([t, e]) => check(e, t, this.selection.filters.has(t)))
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
        validity: { valid: true },
      }));
    if (e.shape) {
      await this.app.set({ shape: { ...this.settings.shape, kind: e.shape } });
      return void this.paintOptions();
    }
    if (e.tool) {
      const t = e.tool;
      if ("flag" === t) {
        if (t !== this.tool) return void this.choose(t);
        const e = dialog(
          "Флажки",
          `<p>Перетащите флажок на страницу или выберите категорию.</p><div class="action-list">${Object.entries(
            CATEGORIES,
          )
            .map(
              ([t, e]) =>
                `<button type="button" data-flag-choice="${t}"><span style="color:${this.settings.flags[t]}">${icon("flag")}</span>${e.label}</button>`,
            )
            .join(
              "",
            )}</div><button type="button" class="secondary" id="custom-flag">Флажок с названием и датой</button>`,
        );
        e.querySelector("#custom-flag").onclick = () => this.objects.flag();
        return void e.querySelectorAll("[data-flag-choice]").forEach((t) => {
          const s = (e) =>
            this.add(
              {
                type: "flag",
                category: t.dataset.flagChoice,
                title: "",
                date: localDay() + "T12:00:00.000Z",
                x: e[0],
                y: e[1],
                w: 144,
                h: 34,
              },
              "Новый раздел",
            );
          t.onclick = () => {
            e.close();
            this.placeNext(s);
          };
          t.onpointerdown = (i) => {
            const a = [i.clientX, i.clientY];
            t.setPointerCapture(i.pointerId);
            t.onpointerup = (i) => {
              t.onpointerup = null;
              const o = this.engine.overlay.getBoundingClientRect();
              distance(a, [i.clientX, i.clientY]) > 9 &&
                i.clientX >= o.left &&
                i.clientX <= o.right &&
                i.clientY >= o.top &&
                i.clientY <= o.bottom &&
                (e.close(), s(this.engine.point(i)));
            };
          };
        });
      }
      if ("image" === t || "text" === t) {
        if (t !== this.tool) return void this.choose(t);
        if ("image" === t) await this.objects.image();
        else {
          const t = dialog(
            "Вставить",
            actions([
              ["text", "Рукописный текст", icon("text")],
              ["table", "Таблица", icon("table")],
            ]),
          );
          t.querySelectorAll("[data-action]").forEach(
            (e) =>
              (e.onclick = () => {
                t.close();
                this.objects[e.dataset.action]().catch((t) => toast(t.message, true));
              }),
          );
        }
        return;
      }
      return t === this.tool
        ? ((this.optionsOpen = !this.optionsOpen), void this.paintOptions())
        : (this.choose(t),
          void (
            "ruler" === t &&
            ((this.engine.ruler.visible = true), this.engine.invalidate(), this.paintOptions())
          ));
    }
    const s = e.command;
    if ("jump-page" === s) return this.jumpPage();
    if ("zoom-lock" === s) {
      this.engine.toggleZoomLock();
      return this.rememberPosition(true);
    }
    if ("editor-settings" === s) return this.editNotebook();
    if ("delete-pages" === s) return this.deletePages([...this.selectedPages]);
    if ("export-pages" === s)
      return this.app.library.exportDialog(
        this.book,
        this.page.id,
        await this.flags(),
        this,
        new Set(this.selectedPages),
        "selected",
      );
    if ("sync" !== s) {
      if (s)
        if ("back" !== s)
          if ("prev" !== s && "next" !== s)
            if ("new-page" !== s) {
              if ("pages" === s) {
                this.panel.hidden = !this.panel.hidden;
                return void (this.panel.hidden ? this.clearThumbnails() : this.paintPages());
              }
              if ("paper" !== s)
                if ("lecture-date" !== s)
                  if ("export" !== s)
                    if ("rescue" !== s) {
                      if ("versions" === s) {
                        await this.queue;
                        return void (await this.app.library.versions(this.book.id, async () => {
                          this.book = await this.store.get("notebooks", this.book.id);
                          this.undoStack = [];
                          this.redoStack = [];
                          this.drafts.clear();
                          this.paperDrafts.clear();
                          await this.stack?.resetPages();
                          await this.show(
                            this.book.pageIds.includes(this.page.id) ? this.page.id : this.book.pageIds[0],
                          );
                          this.updatePageStatus();
                        }));
                      }
                      if ("undo" !== s && "redo" !== s && "copy" !== s && "paste" !== s && "filters" !== s)
                        if ("delete-selection" !== s) {
                          if ("edit-selection" === s) {
                            const t = this.engine.objects.find((t) => this.engine.selected.has(t.id));
                            return void (t && this.objects.edit(t));
                          }
                          if ("transform" !== s) {
                            if ("toggle-ruler" === s) {
                              this.engine.ruler.visible = !this.engine.ruler.visible;
                              this.engine.invalidate();
                              return void this.paintOptions();
                            }
                            if ("cancel-place" === s) {
                              this.placement = null;
                              this.engine.tool = this.surfaceTool;
                              return void this.hint("");
                            }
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
                            dialog(
                              "Преобразование",
                              row(
                                num("Масштаб, %", "zoom", 100, 10, 400),
                                num("Поворот, °", "rotation", 0, -360, 360),
                                num("По X, пкс", "x", 0, -4e3, 4e3),
                                num("По Y, пкс", "y", 0, -4e3, 4e3),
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
                    } else
                      saveFile(
                        await toArchive(await this.bundle()),
                        fileName(this.book.title) + "-копия.draw",
                      );
                  else
                    this.app.library.exportDialog(
                      this.book,
                      this.page.id,
                      await this.flags(),
                      this,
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
      if (
        (this.pendingInputs.size && (await Promise.allSettled(this.pendingInputs)),
        this.engine.endInput(),
        (this.closing = true),
        await this.queue,
        this.failed)
      ) {
        this.closing = false;
        return confirmAction(
          "Закрыть рабочую копию?",
          "В хранилище осталась последняя сохранённая версия. Текущие изменения можно сохранить кнопкой «Скачать .draw».",
          async () => {
            await this.clearWriteBackup();
            await this.app.close();
          },
          "Закрыть без сохранения",
        );
      }
      await this.rememberPosition(true);
      await this.app.close();
    }
  }
  jumpPage() {
    dialog(
      "Перейти к странице",
      num("Номер страницы", "page", this.book.pageIds.indexOf(this.page.id) + 1, 1, this.book.pageIds.length),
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
      await this.show(s.id, null, true);
      this.scroller.scrollBy(s.x, s.y);
      this.updateNotebookHeading();
    });
  }
  updateNotebookHeading() {
    this.root.querySelector(".editor-title h1").textContent = this.book.title;
    this.root.querySelector(".editor-subject").textContent = this.app.library.subjectLabel(
      this.book.subjectId,
    );
  }
  key(t) {
    if (
      this.syncingRemote ||
      document.querySelector("#dialog").open ||
      t.target.closest?.("input,textarea,select")
    )
      return;
    if ("Escape" === t.key && this.placement) {
      this.placement = null;
      this.engine.tool = this.surfaceTool;
      return void this.hint("");
    }
    if ("Escape" === t.key && this.optionsOpen) {
      this.optionsOpen = false;
      return void this.paintOptions();
    }
    const e = t.ctrlKey || t.metaKey,
      s = t.key.toLowerCase();
    e && "z" === s && (t.preventDefault(), t.shiftKey ? this.redo() : this.undo());
    e && "y" === s && (t.preventDefault(), this.redo());
    e && "c" === s && this.engine.selected.size && (t.preventDefault(), this.copy());
    e && "v" === s && this.app.clipboard && (t.preventDefault(), this.paste());
    "delete" === s && this.deleteSelection();
    ("pageup" !== s && "pagedown" !== s) ||
      (t.preventDefault(), this.turn("pagedown" === s ? 1 : -1).catch((t) => toast(t.message, true)));
  }
}
