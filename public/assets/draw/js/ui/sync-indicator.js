import { dialog, esc, toast } from "./dom.js?v=118";
function w(g) {
  if (!g) return "Ещё не синхронизировалось";
  const t = new Date(g);
  return Number.isNaN(t.getTime())
    ? "Время неизвестно"
    : new Intl.DateTimeFormat("ru-RU", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Europe/Moscow",
      }).format(t);
}
function S(g) {
  if (!Number.isFinite(g) || g < 0) return "—";
  if (g < 1024) return `${g} Б`;
  const t = ["КБ", "МБ", "ГБ", "ТБ"];
  let a = g / 1024,
    s = 0;
  for (; a >= 1024 && s < t.length - 1; ) {
    a /= 1024;
    s++;
  }
  return `${new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(a)} ${t[s]}`;
}
export class SyncIndicator {
  constructor(t, a) {
    this.app = t;
    this.store = a;
    this.button = document.querySelector("#library-sync");
    this.label = document.querySelector("#draw-sync-label");
    this.rendering = null;
    this.refreshPending = false;
    this.record = null;
    this.button?.addEventListener("click", (s) => {
      s.stopPropagation();
      this.open();
    });
    addEventListener("online", () => this.refresh());
    addEventListener("offline", () => this.refresh());
    this.refresh();
  }
  refresh() {
    return this.rendering
      ? ((this.refreshPending = true), this.rendering)
      : ((this.rendering = (async () => {
          do {
            this.refreshPending = false;
            await this.render();
          } while (this.refreshPending);
        })()
          .catch(() => {})
          .finally(() => {
            this.rendering = null;
            this.refreshPending && ((this.refreshPending = false), this.refresh());
          })),
        this.rendering);
  }
  async render() {
    if (!this.button?.isConnected) return;
    const t = this.app.sync;
    if (!t) return;
    const [a, s] = await Promise.all([t.pending().catch(() => null), t.syncStatusRecord().catch(() => null)]);
    this.record = s;
    const l = t.progress,
      u = t.running,
      d = s?.driveConnected === false ? null : s?.driveResult,
      i = !!(a?.drive && (this.app.settings.autoSync || d?.waiting) && s?.driveConnected !== false),
      o = !!(a?.server || a?.catalog || a?.pens),
      n = !!s?.serverResult?.failed,
      c = n ? s.serverResult : d?.failed ? d : null;
    let e, r;
    navigator.onLine
      ? u
        ? ((e = "syncing"),
          (r = "Синхронизация…" + (l?.total ? " " + (l.processed ?? 0) + " / " + l.total : "")))
        : a && s
          ? c || t.lastError
            ? ((e = c?.completed ? "partial" : "error"),
              (r =
                n || (!d?.failed && t.lastErrorPhase !== "drive")
                  ? e === "partial"
                    ? "Частичная синхронизация"
                    : "Ошибка синхронизации"
                  : "Ошибка резервного копирования"))
            : o
              ? ((e = "local"), (r = "Сохранено на устройстве"))
              : i || d?.waiting
                ? ((e = "waiting"),
                  (r = d?.retrying
                    ? "Резервное копирование ожидает повторной попытки"
                    : "Резервная копия ожидает"))
                : s.serverAt
                  ? ((e = "synced"), (r = "Синхронизировано"))
                  : ((e = "waiting"), (r = "Ожидание синхронизации"))
          : ((e = "unknown"), (r = "Не удалось определить состояние"))
      : ((e = "offline"), (r = "Офлайн"));
    this.button.dataset.syncState = e;
    this.button.setAttribute("aria-busy", String(e === "syncing"));
    this.label.textContent = r;
    this.button.title = r;
    this.button.setAttribute("aria-label", r + ". Открыть состояние сохранения и синхронизации.");
    this.renderDialog({
      state: e,
      label: r,
      pending: a,
      record: s ?? {},
      progress: l,
      busy: u,
      serverPending: o,
      drivePending: i,
    });
  }
  statusFor(t, { state: a, pending: s, record: l, progress: u, serverPending: d, drivePending: i }) {
    const o = this.app.sync,
      n = t === "drive",
      c = l[t + "Result"];
    return a === "offline"
      ? ["waiting", "Офлайн"]
      : s && a !== "unknown"
        ? o.running && (u?.phase ?? o.stage) === t
          ? ["busy", n ? "Резервное копирование…" : "Синхронизация…"]
          : n && l.driveConnected === false
            ? ["waiting", "Google Диск не подключён"]
            : c?.failed || (o.lastError && o.lastErrorPhase === t)
              ? n
                ? ["error", "Ошибка резервного копирования"]
                : ["error", c?.completed ? "Частичная синхронизация" : "Ошибка синхронизации"]
              : n && l.driveConnected !== true
                ? ["waiting", "Статус уточняется при синхронизации"]
                : n && (i || c?.waiting)
                  ? ["waiting", c?.retrying ? "Ожидает повторной попытки" : "Ожидает резервного копирования"]
                  : !n && d
                    ? ["waiting", "Ожидает отправки"]
                    : n
                      ? l.driveAt
                        ? ["saved", "Резервная копия подтверждена"]
                        : ["waiting", "Ожидание резервной копии"]
                      : l.serverAt
                        ? ["saved", "Синхронизировано"]
                        : ["waiting", "Ожидание синхронизации"]
        : ["waiting", "Состояние неизвестно"];
  }
  renderDialog(t) {
    const a = document.querySelector("#dialog");
    if (!a?.open || a.dataset.drawSyncDetails !== "true") return;
    const s = (i, o, n) => {
        const c = a.querySelector("[data-sync-" + i + "]");
        c.dataset.kind = o;
        c.title = n;
        c.setAttribute("aria-label", n);
        c.textContent = { saved: "✓", error: "×", waiting: "…", busy: "" }[o];
      },
      l = this.app.editor;
    l?.failed
      ? s("local", "error", "Ошибка локального сохранения")
      : l?.pending
        ? s("local", "busy", "Сохраняется на устройстве…")
        : t.pending
          ? s("local", "saved", "Сохранено на устройстве")
          : s("local", "waiting", "Состояние неизвестно");
    const u = ["server", "drive"].map((i) => {
        const [o, n] = this.statusFor(i, t);
        s(i, o, n);
        const c = i === "server" ? t.record.serverAt : t.record.driveAt;
        a.querySelector("[data-sync-" + i + "-time]").textContent = "Последнее сохранение: " + w(c);
        return t.busy
          ? t.progress?.phase === i
            ? t.progress
            : this.app.sync.runReport?.[i]
          : t.record.lastRunPhases?.includes(i)
            ? t.record[i + "Result"]
            : null;
      }),
      d = a.querySelector("[data-sync-issues]");
    d.replaceChildren(
      ...u
        .flatMap((i) => (i?.issues?.length ? i.issues : i?.message ? [{ message: i.message }] : []))
        .map(({ name: i, message: o }) => {
          const n = document.createElement("li");
          n.textContent = i ? i + " — " + o : o;
          return n;
        })
    );
    d.hidden = !d.childElementCount;
  }
  async renderLocalBooks() {
    const t = document.querySelector("#dialog"),
      a = t?.querySelector("[data-local-books]"),
      s = t?.querySelector("[data-local-removed]");
    if (!(t?.open && a && s)) return;
    a.innerHTML = "<li>Читаем локальную базу…</li>";
    const l = (await this.store.get("settings", "server-books-index").catch(() => null))?.items ?? [],
      u = new Map(l.map((e) => [e.id, e])),
      [d, i] = await Promise.all([this.store.localInventory(), this.store.all("sync")]),
      o = this.app.editor?.book.id ?? this.app.openingId,
      n = d.map((e) => {
        const r = u.get(e.id),
          h = !!e.queueState,
          p = r?.stamp === e.stamp && r.archive_state === "available" && e.serverState?.stamp === e.stamp,
          y = !!(navigator.onLine && p && !h && !e.deleted && o !== e.id),
          v = e.deleted
            ? "Сначала восстановите блокнот из корзины."
            : h
              ? "Сначала синхронизируйте изменения."
              : navigator.onLine
                ? p
                  ? o === e.id
                    ? "Закройте открытый блокнот перед удалением."
                    : "Удалить только локальную копию"
                  : "Удаление доступно после подтверждения полной копии на StudPulse."
                : "Подключитесь к интернету для проверки серверной копии.",
          f = `${e.pageCount} стр. (${S(e.attachmentBytes)}) · изменён ${w(e.updated)}`;
        return `<li class="draw-local-book" data-local-book data-book-id="${esc(e.id)}" data-stamp="${esc(e.stamp)}"><div class="draw-local-book-info"><strong>${esc(e.title)}</strong><small>${esc(f)}</small></div><div class="draw-local-book-actions"><button type="button" class="secondary" data-local-action="ask-delete" title="${esc(v)}" ${y ? "" : "disabled"}>Удалить с устройства</button></div><div class="draw-local-confirm" data-local-confirm hidden><span>Удалить локальные страницы и вложения? Копия на StudPulse сохранится.</span><button type="button" class="primary" data-local-action="delete">Удалить копию</button><button type="button" class="secondary" data-local-action="cancel-delete">Отмена</button></div></li>`;
      });
    a.innerHTML = n.length ? n.join("") : '<li class="draw-local-empty">Локальных блокнотов нет.</li>';
    const c = i.filter((e) => e.localCleared);
    s.innerHTML = c
      .map((e) => {
        const r = u.get(e.id),
          h = !!(navigator.onLine && r && !r.purged && r.archive_state === "available");
        return `<li class="draw-local-book draw-local-removed" data-local-book data-book-id="${esc(e.id)}"><div class="draw-local-book-info"><strong>${esc(r?.title ?? "Блокнот")}</strong><small>Локальная копия удалена · на StudPulse ${h ? "доступна" : "не подтверждена"}</small></div><button type="button" class="secondary" data-local-action="restore" ${h ? "" : "disabled"}>Скачать на устройство</button></li>`;
      })
      .join("");
    s.hidden = !c.length;
    t.dataset.localActionsBound ||
      ((t.dataset.localActionsBound = "true"),
      t.addEventListener("click", async (e) => {
        const r = e.target.closest("[data-local-action]");
        if (!r || r.disabled) return;
        const h = r.closest("[data-local-book]"),
          p = h?.dataset.bookId;
        if (p) {
          if (r.dataset.localAction === "ask-delete") {
            r.hidden = true;
            return void (h.querySelector("[data-local-confirm]").hidden = false);
          }
          if (r.dataset.localAction === "cancel-delete") {
            h.querySelector("[data-local-confirm]").hidden = true;
            return void (h.querySelector('[data-local-action="ask-delete"]').hidden = false);
          }
          r.disabled = true;
          try {
            if (r.dataset.localAction === "delete") {
              if (!navigator.onLine || this.app.editor?.book.id === p || this.app.openingId === p)
                throw new Error("Закройте тетрадь и проверьте подключение к StudPulse.");
              const y = await this.app.lockDeviceBook(p);
              if (!y) throw new Error("Тетрадь открыта в другой вкладке.");
              try {
                if ((await this.app.server.verifyCheckpoint(p, h.dataset.stamp)) !== "available")
                  throw new Error(
                    "Полную серверную копию тетради не удалось подтвердить. Локальная копия сохранена."
                  );
                await this.store.removeDeviceCopy(p, h.dataset.stamp);
              } finally {
                y();
              }
              await this.app.library.refresh();
              toast("Локальная копия удалена. Серверный архив сохранён.");
            } else if (r.dataset.localAction === "restore") {
              const y = await this.app.lockDeviceBook(p);
              if (!y) throw new Error("Тетрадь открыта в другой вкладке.");
              try {
                if ((await this.app.server.beforeOpen(p), !(await this.store.get("notebooks", p))))
                  throw new Error("Полный блокнот не удалось скачать.");
                await this.app.library.refresh();
              } finally {
                y();
              }
            }
            await this.renderLocalBooks();
            await this.refresh();
          } catch (y) {
            r.disabled = !1;
            toast(y.message || "Операция с локальной копией не выполнена.", !0);
          }
        }
      }));
  }
  open() {
    const t = dialog(
      "Синхронизация блокнотов",
      '<div class="draw-sync-details"><section><strong>Хранилище устройства</strong><span class="draw-sync-status" data-sync-local role="img" tabindex="0" data-kind="waiting" title="Проверяем состояние" aria-label="Проверяем состояние">…</span></section><section><strong>StudPulse</strong><span class="draw-sync-status" data-sync-server role="img" tabindex="0" data-kind="waiting" title="Проверяем состояние" aria-label="Проверяем состояние">…</span><small data-sync-server-time>Последнее сохранение: —</small></section><section><strong>Google Диск</strong><span class="draw-sync-status" data-sync-drive role="img" tabindex="0" data-kind="waiting" title="Проверяем состояние" aria-label="Проверяем состояние">…</span><small data-sync-drive-time>Последнее сохранение: —</small></section></div><ul data-sync-issues hidden></ul><details class="draw-local-storage" open><summary>Блокноты на этом устройстве</summary><ul class="draw-local-book-list" data-local-books></ul><ul class="draw-local-book-list draw-local-removed-list" data-local-removed hidden></ul></details><p><label>Восстановить с оригинала .draw <input type="file" accept=".draw" data-sync-restore></label></p>',
      async () => {
        try {
          await this.app.sync.syncNow();
        } finally {
          await this.refresh();
          await this.renderLocalBooks();
        }
        return false;
      },
      "Синхронизировать"
    );
    t.dataset.drawSyncDetails = "true";
    const a = t.querySelector("[data-sync-restore]");
    a?.addEventListener("change", async () => {
      const s = a.files?.[0];
      if (s) {
        a.disabled = true;
        try {
          await this.app.server.restoreArchive(s);
          await this.app.library.refresh();
          await this.app.sync.syncNow();
        } catch (l) {
          const u = t.querySelector("[data-sync-issues]"),
            d = document.createElement("li");
          d.textContent = l.message;
          u.replaceChildren(d);
          u.hidden = !1;
        } finally {
          a.value = "";
          a.disabled = !1;
        }
      }
    });
    this.refresh();
    this.renderLocalBooks();
  }
}
