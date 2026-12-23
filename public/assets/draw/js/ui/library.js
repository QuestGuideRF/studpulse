import {
  CATEGORIES,
  DEFAULTS,
  PAPER,
  TOOLS,
  makeNotebook,
  makePage,
  now,
  uuid,
} from "../core/model.js?v=121";
import {
  checkFile,
  decodeImage,
  releaseImage,
  notebookCover,
  exportFiles,
  exportStoredDraw,
  fileName,
  forkBundle,
  fromArchive,
  fromPDF,
  saveFile,
} from "../export/files.js?v=143";
import { actions, check, color, field, input, num, readColor, row, select } from "./fields.js?v=118";
import { confirmAction, date, dialog, esc, icon, icons, time, toast } from "./dom.js?v=118";
export class Library {
  books = [];
  subjects = [];
  covers = new Map();
  pdfRasters = new Map();
  pdfDocuments = new Map();
  route = "home";
  filter = "";
  constructor(e) {
    this.app = e;
    this.store = e.store;
    this.root = document.querySelector("#library");
    this.view = this.root.querySelector("#view");
    this.sidebar = this.root.querySelector("#sidebar");
    this.menu = this.root.querySelector("#mobile-menu");
    this.backdrop = this.root.querySelector("#sidebar-backdrop");
    this.options = this.root.querySelector("#library-options");
    icons();
    this.root.addEventListener("click", (e) => this.click(e).catch((e) => toast(e.message, true)));
    this.root.addEventListener("keydown", (e) => {
      "Escape" === e.key &&
        this.sidebar.classList.contains("open") &&
        (this.setMenu(false), this.menu.focus());
    });
    const t = document.querySelector("#file-import");
    t.onchange = async () => {
      const e = t.files[0];
      if (((t.value = ""), e))
        try {
          await this.import(e);
        } catch (e) {
          toast(e.message, true);
        }
    };
  }
  async refresh() {
    const [e, t, s, o] = await Promise.all([
        this.store.all("notebooks"),
        this.store.all("subjects"),
        this.store.all("sync"),
        this.store.get("settings", "server-books-index"),
      ]),
      i = new Map(s.filter((e) => e.pendingPurge).map((e) => [e.id, e.pendingPurge])),
      r = new Map(s.filter((e) => e.localCleared && !e.purged).map((e) => [e.id, e])),
      a = new Set(e.map((e) => e.id));
    this.books = e.filter((e) => !e.deleted || e.deleted !== i.get(e.id));
    for (const e of o?.items ?? []) {
      const t = r.get(e.id);
      !t ||
        a.has(e.id) ||
        e.deleted_at ||
        e.purged ||
        this.books.push({
          id: e.id,
          title: e.title,
          subjectId: e.subject_id,
          color: "#a5aec7",
          pageIds: [],
          created: t.localCreated ?? t.localClearedAt,
          updated: e.updated_at,
          remoteOnly: true,
        });
    }
    this.subjects = t.filter((e) => !e.deleted).sort((e, t) => e.title.localeCompare(t.title, "ru"));
    this.filter && !this.subject(this.filter) && (this.filter = "");
    this.render();
  }
  go(e, t = "") {
    this.route = e;
    this.filter = t;
    this.setMenu(false);
    this.render();
  }
  setMenu(e) {
    this.sidebar.classList.toggle("open", e);
    this.menu.setAttribute("aria-expanded", String(e));
    this.backdrop.hidden = !e;
  }
  subject(e) {
    return this.subjects.find((t) => t.id === e);
  }
  subjectLabel(e) {
    return this.subject(e)?.title ?? "Без предмета";
  }
  render() {
    const e = {
      home: this.subject(this.filter)?.title ?? "Мои блокноты",
      history: "История",
      trash: "Корзина",
      settings: "Настройки",
    };
    this.root.querySelector("#library-title").textContent = e[this.route];
    this.options.replaceChildren();
    this.root.querySelector("#create-book").hidden = "home" !== this.route;
    this.root.querySelector("#import-top").hidden = "home" !== this.route;
    this.root.querySelectorAll("[data-route]").forEach((e) => {
      const t = e.dataset.route === this.route && !("home" === this.route && this.filter);
      e.classList.toggle("active", t);
      t ? e.setAttribute("aria-current", "page") : e.removeAttribute("aria-current");
    });
    const t = this.books.filter((e) => e.deleted).length,
      s = this.root.querySelector("#trash-count");
    s.hidden = !t;
    s.textContent = t;
    this.root.querySelector("#subject-list").innerHTML = this.subjects
      .map(
        (e) =>
          `<button class="subject ${e.id === this.filter ? "active" : ""}" data-subject="${esc(e.id)}"${e.id === this.filter ? ' aria-current="page"' : ""}><span class="subject-dot" style="--subject:${esc(e.color)}"></span><span>${esc(e.title)}</span></button>`,
      )
      .join("");
    "home" === this.route && this.home();
    "history" === this.route && this.history();
    "trash" === this.route && this.trash();
    "settings" === this.route && this.settings();
    this.paintCovers();
  }
  home() {
    const e = this.books
      .filter((e) => !(e.deleted || (this.filter && e.subjectId !== this.filter)))
      .sort((e, t) => (t.created ?? "").localeCompare(e.created ?? "") || e.id.localeCompare(t.id));
    this.filter &&
      this.options.insertAdjacentHTML(
        "beforeend",
        '<button type="button" class="icon-button" data-subject-settings aria-label="Настройки предмета">' +
          icon("settings") +
          "</button>",
      );
    this.view.innerHTML = e.length ? this.cards(e) : '<p class="empty-library">Нет тетрадей</p>';
  }
  cards(e, t = "home") {
    return `<div class="notebook-grid">${e
      .map((e) => {
        const s =
          "trash" === t
            ? "Удалено " + date(e.deleted)
            : "history" === t
              ? date(e.opened ?? e.updated)
              : this.subjectLabel(e.subjectId) +
                (e.remoteOnly ? " · на StudPulse" : " · " + e.pageIds.length + " стр.");
        return `<article class="notebook-card"><button class="notebook-open" ${"trash" === t ? "data-book-menu" : "data-book"}="${esc(e.id)}"><span class="cover" style="--cover:${esc(e.color)}" ${e.cover ? `data-cover="${esc(e.cover)}" data-cover-book="${esc(e.id)}"` : ""} aria-hidden="true"></span><span class="card-meta"><strong>${esc(e.title)}</strong><small>${esc(s)}</small></span></button>${e.remoteOnly ? "" : `<button class="icon-button card-menu" data-book-menu="${esc(e.id)}" title="Действия с тетрадью" aria-label="Действия с тетрадью">${icon("more")}</button>`}</article>`;
      })
      .join("")}</div>`;
  }
  paintCovers() {
    this.coverObserver?.disconnect();
    const e = [...this.view.querySelectorAll("[data-cover]")],
      t = new Set(e.map((e) => e.dataset.cover));
    for (const [e, s] of this.covers) t.has(e) || (URL.revokeObjectURL(s), this.covers.delete(e));
    this.coverLoads ??= new Map();
    this.coverObserver = new IntersectionObserver(
      (e) => {
        for (const t of e)
          t.isIntersecting &&
            (this.coverObserver.unobserve(t.target), this.showCover(t.target).catch(() => {}));
      },
      { rootMargin: "100px" },
    );
    for (const t of e) this.coverObserver.observe(t);
  }
  async showCover(e) {
    const { cover: t, coverBook: s } = e.dataset;
    let o = this.covers.get(t);
    if (!o) {
      const i = s + ":" + t;
      this.coverLoads.has(i) ||
        this.coverLoads.set(
          i,
          notebookCover(this.store, s, t).finally(() => this.coverLoads.delete(i)),
        );
      const r = await this.coverLoads.get(i);
      if (!e.isConnected || !r) return;
      o = this.covers.get(t);
      o || ((o = URL.createObjectURL(r)), this.covers.set(t, o));
    }
    const i = new Image();
    for (i.alt = "", i.src = o, e.replaceChildren(i); this.covers.size > 32; ) {
      const [e, t] = this.covers.entries().next().value;
      this.covers.delete(e);
      URL.revokeObjectURL(t);
    }
  }
  history() {
    const e = this.books
      .filter((e) => !e.deleted)
      .sort((e, t) => (t.opened ?? t.updated).localeCompare(e.opened ?? e.updated));
    this.view.innerHTML = e.length ? this.cards(e, "history") : '<p class="empty-library">История пуста</p>';
  }
  trash() {
    const e = this.books.filter((e) => e.deleted).sort((e, t) => t.deleted.localeCompare(e.deleted));
    this.view.innerHTML = e.length ? this.cards(e, "trash") : '<p class="empty-library">Корзина пуста</p>';
  }
  settings() {
    const e = this.app.settings,
      t = (e, t, s) =>
        `<section class="setting-card"><h2><span class="setting-icon">${icon(t)}</span>${e}</h2>${s}</section>`,
      s = Object.entries(CATEGORIES)
        .map(([t, s]) =>
          row(
            color(s.label, "flag_" + t, e.flags[t]),
            input("HEX или RGB", "hex_" + t, e.flags[t], 'maxlength="32"'),
          ),
        )
        .join(""),
      o = e.toolOrder
        .map(
          (t, s) =>
            `<div class="tool-order">${icon(t)}<span>${esc(TOOLS[t])}</span><button type="button" class="icon-button" data-order="${t}" data-delta="-1" ${0 === s ? "disabled" : ""} aria-label="Выше">↑</button><button type="button" class="icon-button" data-order="${t}" data-delta="1" ${s === e.toolOrder.length - 1 ? "disabled" : ""} aria-label="Ниже">↓</button></div>`,
        )
        .join("");
    this.view.innerHTML = `<div class="setting-grid">\n      ${t("Стилус и жесты", "pen", check("Рисование пальцем", "finger", e.finger) + check("Учитывать нажим стилуса", "pressure", e.pressure) + check("Учитывать наклон стилуса", "tilt", e.tilt) + check("Привязка к клеткам", "snap", e.snap) + check("Зачеркнуть, чтобы стереть", "scratch", e.scratch) + check("Возврат к инструменту после ластика", "autoPen", e.autoPen))}\n      ${t("Документ", "paper", select("Положение панели", "toolbar", { top: "Сверху", bottom: "Снизу", left: "Слева", right: "Справа" }, e.toolbar) + select("Режим просмотра", "view", { continuous: "Непрерывная прокрутка", paged: "Перелистывание страниц" }, e.view) + ("paged" === e.view ? select("Перелистывание", "direction", { vertical: "Вертикальное", horizontal: "Горизонтальное" }, e.direction) : "") + select("Полноэкранный режим", "fullscreen", { workspace: "Рабочая область", browser: "Полноэкранный режим браузера" }, e.fullscreen))}\n      ${t("Цвета флажков", "flag", s + '<button class="secondary" data-reset-flags>Сбросить цвета</button>')}\n      ${t("Google Диск", "cloud", '<p id="drive-settings-status">Проверяем доступность Google Диска…</p>' + check("Синхронизировать автоматически", "autoSync", e.autoSync) + '<div class="form-row" id="drive-settings-actions"></div>')}\n      ${t("Хранилище", "lock", '<p id="storage-estimate">Данные сохраняются в браузере.</p><button class="secondary" data-persist>Запросить постоянное хранение</button><button class="secondary" data-import>Импортировать .draw или PDF</button>')}\n      ${t("Порядок инструментов", "move", o)}\n      </div>`;
    this.view.querySelectorAll("input,select").forEach(
      (t) =>
        (t.onchange = async () => {
          try {
            const { name: s } = t,
              o = "checkbox" === t.type ? t.checked : t.value;
            if (s.startsWith("flag_") || s.startsWith("hex_")) {
              const t = s.slice(s.indexOf("_") + 1);
              await this.app.set({
                flags: { ...e.flags, [t]: s.startsWith("flag_") ? o : readColor(o, e.flags[t]) },
              });
            } else await this.app.set({ [s]: o });
            this.render();
          } catch (e) {
            toast(e.message, true);
          }
        }),
    );
    navigator.storage
      ?.estimate?.()
      .then(({ usage: e, quota: t }) => {
        const s = this.view.querySelector("#storage-estimate");
        s &&
          Number.isFinite(e) &&
          Number.isFinite(t) &&
          (s.textContent = `Использовано ${(e / 1048576).toFixed(1)} МБ из ${(t / 1048576).toFixed(0)} МБ доступного пространства.`);
      })
      .catch(() => {});
    this.app.sync?.populateSettings(this.view).catch((e) => {
      const t = this.view.querySelector("#drive-settings-status");
      t && (t.textContent = e.message);
    });
  }
  async click(e) {
    const t = e.target.closest("button");
    if (!t) return;
    const s = t.dataset;
    if (s.route) this.go(s.route);
    else if (Object.hasOwn(s, "subject")) this.go("home", s.subject);
    else if ("mobile-menu" !== t.id) {
      if ("sidebar-backdrop" === t.id) {
        this.setMenu(false);
        return void this.menu.focus();
      }
      if ("library-sync" !== t.id)
        if ("add-subject" !== t.id)
          if (Object.hasOwn(s, "subjectSettings")) this.addSubject(this.subject(this.filter));
          else if ("create-book" !== t.id)
            if ("import-top" === t.id || Object.hasOwn(s, "import"))
              document.querySelector("#file-import").click();
            else if (s.book) await this.app.open(s.book);
            else if (s.bookMenu) this.bookMenu(this.books.find((e) => e.id === s.bookMenu));
            else {
              if (
                (Object.hasOwn(s, "resetFlags") &&
                  (await this.app.set({ flags: structuredClone(DEFAULTS.flags) }), this.render()),
                Object.hasOwn(s, "persist"))
              ) {
                const e = await navigator.storage?.persist?.();
                toast(
                  e ? "Постоянное хранение включено." : "Браузер оставил стандартный режим хранения.",
                  !e,
                );
              }
              if (s.order) {
                const e = [...this.app.settings.toolOrder],
                  t = e.indexOf(s.order),
                  o = t + Number(s.delta);
                [e[t], e[o]] = [e[o], e[t]];
                await this.app.set({ toolOrder: e });
                this.render();
              }
            }
          else this.notebookForm();
        else this.addSubject();
      else await this.app.sync.syncNow();
    } else this.setMenu(!this.sidebar.classList.contains("open"));
  }
  addSubject(e) {
    const t = dialog(
      e ? "Настройки предмета" : "Новый предмет",
      input("Название", "title", e?.title ?? "", 'required maxlength="120" autofocus') +
        color("Цвет", "color", e?.color ?? "#8fb2a5"),
      async (t) => {
        const s = String(t.get("title")).trim();
        if (!s) throw new Error("Введите название предмета.");
        if (
          this.subjects.some(
            (t) => t.id !== e?.id && t.title.toLocaleLowerCase("ru") === s.toLocaleLowerCase("ru"),
          )
        )
          throw new Error("Предмет с таким названием уже есть.");
        const o = { ...e, id: e?.id ?? uuid(), title: s, color: t.get("color") };
        await this.store.saveSubject(o);
        this.app.sync.schedule();
        await this.refresh();
        this.go("home", o.id);
      },
      e ? "Сохранить" : "Добавить",
      e ? '<button type="button" class="danger" data-delete-subject>Удалить предмет</button>' : "",
    );
    e &&
      (t.querySelector("[data-delete-subject]").onclick = () => {
        t.close();
        confirmAction("Удалить предмет?", "Тетради останутся в общей библиотеке.", async () => {
          await this.store.saveSubject({ ...e, deleted: !0 });
          await this.refresh();
          this.app.sync.schedule();
        });
      });
  }
  notebookForm(e, t) {
    const s = {
        "": "Без предмета",
        ...Object.fromEntries(this.subjects.map((e) => [e.id, e.title])),
        new: "Создать предмет…",
      },
      o = dialog(
        e ? "Настройки тетради" : "Новая тетрадь",
        input(
          "Название",
          "title",
          e?.title ?? "",
          'required maxlength="120" autofocus placeholder="Например, конспект лекций"',
        ) +
          row(
            select("Предмет", "subject", s, e?.subjectId ?? this.filter),
            color("Цвет обложки", "color", e?.color ?? "#8fb2a5"),
          ) +
          `<div id="new-subject-field" hidden>${input("Название нового предмета", "newSubject", "", 'maxlength="120"')}</div>` +
          field(
            "Изображение обложки",
            '<input name="cover" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif">',
          ) +
          (e?.cover ? check("Убрать изображение с обложки", "removeCover", false) : "") +
          select("Тип бумаги", "paper", PAPER, e?.paper ?? "grid"),
        async (s) => {
          const o = String(s.get("title")).trim();
          if (!o) throw new Error("Введите название тетради.");
          let i,
            r = s.get("subject") || null;
          if ("new" === r) {
            const e = String(s.get("newSubject")).trim();
            if (!e) throw new Error("Введите название нового предмета.");
            i = this.subjects.find((t) => t.title.toLocaleLowerCase("ru") === e.toLocaleLowerCase("ru")) ?? {
              id: uuid(),
              title: e,
              color: s.get("color"),
            };
            r = i.id;
          }
          const a = e ?? makeNotebook(o, r, s.get("color")),
            n = s.get("cover");
          let c = null;
          n?.size &&
            (checkFile(n),
            releaseImage(await decodeImage(n)),
            (c = { id: uuid(), bookId: a.id, name: n.name, blob: n }));
          const l = c?.id ?? (s.get("removeCover") ? null : (a.cover ?? null));
          if (e) {
            i && !this.subject(i.id) && (await this.store.saveSubject(i), t && (await this.refresh()));
            c && (await this.store.put("attachments", c));
            const a = { title: o, subjectId: r, color: s.get("color"), cover: l, paper: s.get("paper") },
              n = Object.entries(a)
                .filter(([t, s]) => (e[t] ?? null) !== s)
                .map(([t, s]) => ({ store: "book", id: t, before: e[t] ?? null, after: s }));
            if (e.paper !== a.paper)
              for (const t of await this.store.by("pages", "bookId", e.id))
                t.pdf ||
                  t.paper === a.paper ||
                  n.push({ store: "pages", id: t.id, before: t, after: { ...t, paper: a.paper } });
            t
              ? await t(n, c)
              : n.length && (await this.store.apply(e.id, e.revision, "Настройки тетради", n));
          } else {
            const e = makePage(a.id, { paper: s.get("paper") });
            a.paper = e.paper;
            await this.store.insert({
              book: { ...a, cover: l, pageIds: [e.id] },
              subject: i,
              pages: [e],
              attachments: c ? [c] : [],
            });
            document.querySelector("#dialog").close();
            await this.app.open(a.id);
          }
          await this.refresh();
          this.app.sync?.schedule();
        },
        e ? "Сохранить" : "Создать",
      );
    o.querySelector("[name=subject]").onchange = (e) => {
      o.querySelector("#new-subject-field").hidden = "new" !== e.target.value;
    };
  }
  async import(e) {
    toast("Открываем файл…");
    let t = /\.pdf$/i.test(e.name) ? await fromPDF(e, this.filter || null) : await fromArchive(e);
    const s = await this.store.get("notebooks", t.book.id),
      o = await this.store.get("sync", t.book.id);
    (s || o?.purged) && (t = forkBundle(t, t.book.title.slice(0, 109) + " · импорт", { keepHistory: true }));
    t.book.deleted = null;
    await this.store.insert(t, { preserveRevision: t.journal.length > 0 });
    await this.refresh();
    this.app.sync?.schedule();
    await this.app.open(t.book.id);
  }
  bookMenu(e) {
    if (!e) return;
    const t = e.deleted
        ? [
            ["restore", "Восстановить", "history"],
            ["purge", "Удалить окончательно", "trash", "remove"],
          ]
        : [
            ["edit", "Название, предмет и обложка", "settings"],
            ["duplicate", "Дублировать", "copy"],
            ["versions", "Версии и изменения", "history"],
            ["export", "Экспорт", "download"],
            ["delete", "В корзину", "trash", "remove"],
          ],
      s = dialog(e.title, actions(t.map(([e, t, s, o]) => [e, t, icon(s), o])));
    s.querySelectorAll("[data-action]").forEach(
      (t) =>
        (t.onclick = () => {
          s.close();
          (async () => {
            const s = t.dataset.action;
            if ("edit" !== s)
              if ("versions" !== s) {
                if ("export" !== s)
                  return "duplicate" === s
                    ? (await this.store.insert(
                        forkBundle(await this.store.bundle(e.id), e.title.slice(0, 109) + " · копия"),
                      ),
                      await this.refresh(),
                      this.app.sync?.schedule(),
                      void toast("Тетрадь продублирована."))
                    : void ("purge" !== s
                        ? (await this.store.apply(
                            e.id,
                            e.revision,
                            "restore" === s ? "Восстановление из корзины" : "Перемещение в корзину",
                            [
                              {
                                store: "book",
                                id: "deleted",
                                before: e.deleted,
                                after: "restore" === s ? null : now(),
                              },
                            ],
                          ),
                          await this.refresh(),
                          this.app.sync?.schedule())
                        : confirmAction(
                            "Удалить тетрадь?",
                            `«${e.title}» будет окончательно удалена из этой библиотеки.`,
                            async () => {
                              if (!(await this.store.purge(e.id, e.deleted, { afterServer: true })))
                                throw new Error("Состояние тетради изменилось. Откройте корзину снова.");
                              await this.refresh();
                              this.app.sync?.schedule();
                            },
                          ));
                this.exportDialog(e);
              } else await this.versions(e.id);
            else this.notebookForm(e);
          })().catch((e) => toast(e.message, true));
        }),
    );
  }
  async versions(e, t) {
    const { book: s, journal: o } = await this.store.versions(e),
      i = o
        .map(
          (e) =>
            `<button type="button" class="result-item" data-version="${e.revision}" ${e.revision === s.revision ? "disabled" : ""}><span>${esc(e.operation)}<br><small>${esc(time(e.at))} · версия ${e.revision}${e.revision === s.revision ? " · текущая" : ""}</small></span></button>`,
        )
        .join("");
    dialog("История · " + s.title, i || "<p>Пока нет сохранённых изменений.</p>")
      .querySelectorAll("[data-version]")
      .forEach(
        (s) =>
          (s.onclick = () => {
            confirmAction(
              "Восстановить версию?",
              `Текущее состояние останется в истории. Активной станет версия ${s.dataset.version}.`,
              async () => {
                await this.store.restore(e, +s.dataset.version);
                this.app.sync?.schedule();
                t ? await t() : await this.refresh();
              },
              "Восстановить",
            );
          }),
      );
  }
  exportDialog(e, t, s = [], editor, i = new Set(), r = "all") {
    const a = {
        all: "Вся тетрадь",
        ...(t ? { page: "Текущая страница" } : {}),
        range: "Диапазон страниц",
        ...(i.size ? { selected: "Выбранные в миниатюрах страницы" } : {}),
        ...Object.fromEntries(s.map((e) => [e.id, e.title || CATEGORIES[e.category].label])),
      },
      n = dialog(
        "Экспорт тетради",
        select(
          "Формат",
          "format",
          { draw: "Draw · редактируемая тетрадь", pdf: "PDF", png: "PNG · ZIP при нескольких страницах" },
          "draw",
        ) +
          select("Диапазон", "scope", a, r) +
          "<div data-page-range hidden>" +
          row(
            num("С", "from", 1, 1, e.pageIds.length),
            num("По", "through", e.pageIds.length, 1, e.pageIds.length),
          ) +
          "</div>",
        async (s) => {
          const scope = s.get("scope");
          const format = s.get("format");
          const from = Number(s.get("from"));
          const through = Number(s.get("through"));
          if (
            scope === "range" &&
            (!Number.isInteger(from) ||
              !Number.isInteger(through) ||
              from < 1 ||
              through < from ||
              through > e.pageIds.length)
          )
            throw new Error("Проверьте диапазон страниц.");
          const mode = ["all", "page"].includes(scope)
            ? scope
            : ["range", "selected"].includes(scope)
              ? "selected"
              : "section";
          const selection =
            scope === "range"
              ? new Set(e.pageIds.slice(from - 1, through))
              : mode === "selected"
                ? i
                : mode === "page"
                  ? t
                  : scope;
          let result;
          if (format === "draw") {
            const book = editor ? await editor.storedBook() : e;
            result = await exportStoredDraw(this.store.owner, book, mode, selection);
          }
          if (!result) {
            const options = {
              includeJournal: format === "draw" && mode === "all",
              pageIds: mode === "selected" ? selection : mode === "page" ? new Set([selection]) : undefined,
            };
            const bundle = editor ? await editor.bundle(options) : await this.store.bundle(e.id, options);
            result = await exportFiles(bundle, format, mode, selection, this.app.settings.flags, {
              documents: this.pdfDocuments,
              cache: this.pdfRasters,
            });
          }
          saveFile(result.blob, fileName(e.title) + "." + result.ext);
          toast("Экспорт готов.");
        },
        "Экспортировать",
      );
    n.querySelector("[name=scope]").onchange = (e) => {
      n.querySelector("[data-page-range]").hidden = "range" !== e.target.value;
    };
  }
}
