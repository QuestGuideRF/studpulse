import { btn, esc } from "./ui.js?v=116";
import { icon } from "./icons.js?v=115";
import { dateValue, formatDate } from "./time.js?v=112";
const D = "/integrations/google/sync",
  H = {
    pending: "Ожидает планировщика",
    running: "Выполняется",
    retry: "Ожидает повтора",
    paused: "Продолжится на следующем проходе",
    done: "Завершено",
    failed: "Ошибка",
    cancelled: "Остановлено",
  },
  N = {
    start: "Подготовка",
    plan: "Подготовка обхода",
    repair: "Проверка и восстановление файлов",
    recover_pending: "Проверка незавершённых связей",
    scan: "Обход папок",
    changes: "Чтение изменений Drive",
    linked: "Сверка связанных файлов",
    export: "Отправка файлов",
    backup: "Резервирование заметок",
    copies: "Копирование участникам группы",
    done: "Готово",
  },
  z = {
    both: "Оба направления",
    pull: "С Google Drive",
    push: "На Google Drive",
    check: "Проверка",
    manual: "Вручную",
    recover: "Восстановление связей",
    schedule: "По расписанию",
    connection: "При подключении",
  },
  K = {
    conflict: "Конфликт",
    remote_missing: "Файл недоступен в Drive",
    local_missing: "Файл удалён на сайте",
    blocked: "Импорт заблокирован",
  },
  U = {
    DRIVE_REPAIR_SOURCE: "У этой версии нет связанной копии в общей папке",
    DRIVE_REPAIR_UNAVAILABLE: "Исходник или историческая версия недоступны в Google Drive",
    DRIVE_REPAIR_VERSION: "Скачанная версия не совпадает с сохранённой",
    DRIVE_DELETE_UNCONFIRMED: "Drive не подтвердил удаление или доступ к файлу",
    DRIVE_DELETE_ACCESS: "Подключённый аккаунт не владеет файлом или потерял доступ",
    DRIVE_DELETE_MOVED: "Файл перемещён или папка недоступна",
    DRIVE_PERMISSION: "Google Drive отказал в доступе",
    DRIVE_NETWORK: "Google Drive недоступен",
    STORAGE: "Не удалось записать восстановленный файл",
    DRIVE_SUBGROUP_FOLDER: "Файл находится в папке подгруппы",
    DRIVE_FILE_TYPE: "Для этого объекта Google Workspace не настроен экспорт",
    DRIVE_DOWNLOAD_BLOCKED: "Google запретил скачивание",
  },
  W = {
    checked: "Проверено",
    duplicate: "Без изменений",
    new_remote: "Новые в Drive",
    updated_remote: "Изменённые в Drive",
    imported_new: "Импортировано новых",
    imported_update: "Импортировано изменений",
    new_local: "Новые на сайте",
    updated_local: "Изменённые на сайте",
    sent_new: "Отправлено новых",
    sent_update: "Отправлено обновлений",
    conflict: "Конфликты",
    blocked: "Заблокировано",
    remote_missing: "Отсутствуют в Drive",
    local_missing: "Удалены на сайте",
    backed_up: "Создана копия заметок",
    restored_local: "Восстановлен на сайте",
    restored_remote: "Восстановлен в Drive",
    trashed_remote: "Перемещён в корзину Drive",
    deleted_both: "Локальная копия удалена после подтверждения Drive",
    delete_failed: "Удаление отложено",
    resolution_unavailable: "Действие недоступно",
    copied_to_members: "Копии участников",
    copy_failed: "Ошибки копирования",
    repaired: "Файл восстановлен",
    repair_failed: "Не удалось восстановить файл",
  },
  q = (e) => (e ? formatDate(e, { hour: "2-digit", minute: "2-digit" }) : "—"),
  x = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
  Q = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }),
  _ = (e, t, n, o) =>
    `<button type="button" class="btn" data-action="${t}" data-${n}="${esc(o)}">${e}</button>`;
export async function finishDriveCopies(e, t, n, o = {}) {
  if (!n) return null;
  let a,
    i = n,
    r = 0,
    d = 0;
  const s = location.pathname;
  for (;;) {
    if (((r += i.completed), (d += i.failed), (a = i.errorCode || a), !i.next))
      return { completed: r, failed: d, errorCode: a };
    if (location.pathname !== s) return { completed: r, failed: d, errorCode: a, interrupted: true };
    try {
      i = await e.api(t, { method: "POST", body: { ...o, ...i.next } });
    } catch (e) {
      return { completed: r, failed: d, errorCode: e.code, interrupted: true };
    }
  }
}
export function bindDriveSync(e) {
  let t, n, o, i;
  const r = (e) => ["pending", "running", "retry", "paused"].includes(e.status),
    d = (e) =>
      "done" === e.status
        ? ({ success: "Успешно", partial: "Частично завершено", errors: "Завершено с ошибками" }[e.outcome] ??
          "Завершено")
        : `${esc(H[e.status] || e.status)} · ${esc(N[e.stage] || e.stage)}${e.error_code ? " · " + esc(e.error_code) : ""}`,
    s = {
      ...N,
      prepare: "Конфигурация PHP и состояние запуска",
      actor: "Права инициатора",
      owner: "Права владельца папки",
      connection: "Подключение Google Drive",
      oauth: "Токен Google",
      folder: "Доступ к общей папке",
      cursor: "Получение курсора Google Drive",
      finalize: "Сохранение итогов синхронизации",
      scanner: "Прежняя проверка импорта",
    },
    c = (t, n = {}) => e.api(D + t, { method: "POST", body: n });
  let l = 0,
    u = null;
  async function v(o = false) {
    if (n?.isConnected && !document.hidden)
      try {
        const o = await (u ??= e.api(D).finally(() => {
          u = null;
        }));
        if (((l = Date.now()), !n?.isConnected)) return;
        t = o;
        (function () {
          if (!n?.isConnected || !t?.available) return;
          n.hidden = false;
          const e = t.runs.find(r),
            o = `<h3>Синхронизация библиотеки</h3>\n      <p>${t.folder ? `Общая папка <b>${esc(t.folder.name)}</b> · последняя синхронизация ${esc(q(t.folder.lastSuccessAt))}` : "Выберите папку с материалами учебной группы."}</p>\n      <div class="row mt">\n        ${t.folder ? "" : btn("Выбрать папку", "driveSyncFolder", "folder")}\n        ${t.folder && t.scopeGranted ? `<button type="button" class="btn" data-action="driveSyncRun" ${e ? "disabled" : ""}>Синхронизировать всё</button>` : ""}\n        ${t.folder && !t.scopeGranted && t.canAuthorize ? btn("Подтвердить доступ", "driveSyncConsent", "cloud") : ""}\n        ${t.folder ? btn("Лог", "driveSyncLog", "info") : ""}\n      </div>\n      ${!t.folder || t.scopeGranted || t.canAuthorize ? "" : "<p>Владелец папки должен подтвердить доступ Google Drive.</p>"}\n      ${e ? `<p role="status">${d(e)}</p>` : ""}`;
          n.dataset.snapshot !== o && ((n.dataset.snapshot = o), (n.innerHTML = o));
        })();
        for (const e of document.querySelectorAll("[data-sync-run-status]")) {
          const n = t.runs.find((t) => t.id === e.dataset.syncRunStatus);
          if (!n) continue;
          const o = d(n);
          e.innerHTML !== o && (e.innerHTML = o);
        }
        for (const e of document.querySelectorAll('[data-action="driveSyncStop"]')) {
          const n = t.runs.find((t) => t.id === e.dataset.run);
          n && !r(n) && (e.hidden = true);
        }
      } catch (e) {
        o && !t && n?.isConnected && ((n.hidden = false), (n.textContent = e.message));
      }
  }
  async function m(t = "root", n = "") {
    const o = await e.api(D + "/folders?" + new URLSearchParams({ parent: t, pageToken: n }));
    e.modal(
      "Папка библиотеки",
      `<p>Файлы этой папки будут доступны участникам вашей учебной группы.</p>\n      ${"root" !== t ? _("К списку папок", "driveSyncBrowse", "parent", "root") : ""}\n      ${
        o.items
          .filter((e) => "draw" !== e.name.trim().toLowerCase())
          .map(
            (e) =>
              `<div class="setting-row"><span>${esc(e.name)}</span>${_("Открыть", "driveSyncBrowse", "parent", e.id)} ${_("Выбрать", "driveSyncPick", "folder", e.id)}</div>`
          )
          .join("") || "<p>Вложенных папок нет.</p>"
      }\n      ${o.nextPageToken ? `<button type="button" class="btn" data-action="driveSyncBrowse" data-parent="${esc(t)}" data-page="${esc(o.nextPageToken)}">Следующая страница</button>` : ""}\n      ${"root" !== t ? _("Выбрать текущую папку", "driveSyncPick", "folder", t) : ""}`
    );
  }
  e.actions.driveSyncConsent = async () => {
    const t = await e.api("/integrations/google/connect", { method: "POST", body: { syncAccess: true } });
    location.assign(t.url);
  };
  e.actions.driveSyncFolder = () => (t.scopeGranted ? m() : e.actions.driveSyncConsent());
  e.actions.driveSyncBrowse = (e) => m(e.dataset.parent, e.dataset.page);
  e.actions.driveSyncPick = (t) => {
    e.modal(
      "Подключить папку",
      `<form class="form-grid" data-form="driveSyncConnect">\n      <input type="hidden" name="folder" value="${esc(t.dataset.folder)}">\n      <label><input type="checkbox" name="confirm" required> Разрешить публикацию подходящих файлов в моей учебной группе</label>\n      <button type="submit" class="btn primary">Подключить и синхронизировать</button></form>`
    );
  };
  e.actions["form:driveSyncConnect"] = async (t) => {
    await c("/folder", { folderId: t.get("folder"), confirmGroupImport: t.has("confirm") });
    e.closeModal();
    await v();
  };
  e.actions.driveSyncRun = async () => {
    const t = await c("");
    e.toast(t.existing ? "Синхронизация уже запрошена" : "Синхронизация запланирована на ближайший проход");
    await v();
  };
  e.actions.driveSyncLog = async () => {
    await v();
    const n = t.runs
      .map(
        (e) =>
          `<div class="setting-row"><div><b>${esc(q(e.created_at))} · ${esc(z[e.initiator])}</b><p data-sync-run-status="${esc(e.id)}">${d(e)}</p></div>\n      <div class="row">${_("Подробнее", "driveSyncDetails", "run", e.id)}${r(e) ? _("Остановить", "driveSyncStop", "run", e.id) : `<button type="button" class="icon-btn muted" data-action="driveSyncDeleteLog" data-run="${esc(e.id)}" aria-label="Удалить запись из лога" title="Удалить запись из лога">${icon("trash")}</button>`}</div></div>`
      )
      .join("");
    e.modal(
      "Лог синхронизации",
      `<div class="row">${btn("Обновить", "driveSyncLog", "refresh")}\n      ${t.issues.length ? btn("Конфликты и удалённые файлы", "driveSyncIssues", "info") : ""}</div>${n || "<p>Запусков пока нет.</p>"}`
    );
    document.querySelector("#modal").classList.add("drive-log-dialog");
  };
  e.actions.driveSyncDetails = async (n) => {
    const o = n.dataset.run,
      { run: c, items: l } = await e.api(D + "/runs/" + encodeURIComponent(o)),
      u = (...e) => e.reduce((e, t) => e + (Number(c.progress[t]) || 0), 0),
      v = u("imported_new", "imported_update", "sent_new", "sent_update", "repaired"),
      m =
        u("blocked", "copy_failed", "conflict", "resolution_unavailable", "repair_failed", "delete_failed") +
        +!!c.error_code,
      y = (e, t, n) => `<div class="drive-log-stat ${n}"><strong>${t}</strong><span>${e}</span></div>`,
      f = c.error,
      g = f
        ? `<p>Шаг: ${esc(s[f.step] || f.step)}</p><p>${esc(f.message)}</p>\n      ${f.upstreamStatus ? `<p>Ответ внешнего сервиса: HTTP ${Number(f.upstreamStatus)}</p>` : ""}\n      ${f.curlCode ? `<p>Код cURL: ${Number(f.curlCode)}</p>` : ""}\n      ${f.mysqlCode ? `<p>Код MySQL: ${Number(f.mysqlCode)}</p>` : ""}`
        : c.error_code
          ? "<p>Старый запуск содержит только код ошибки. Запустите синхронизацию ещё раз для подробной диагностики.</p>"
          : "",
      $ =
        t?.canAuthorize &&
        [
          "GOOGLE_TOKEN_UNREADABLE",
          "GOOGLE_REAUTH_REQUIRED",
          "GOOGLE_INVALID_GRANT",
          "DRIVE_PERMISSION",
        ].includes(c.error_code),
      S = (e) => (e ? esc(Q.format(dateValue(e))) : "—");
    e.modal(
      "События запуска",
      `<section class="drive-log stack">\n      <div class="drive-log-clock"><span>Местное время</span><time data-drive-clock>${x.format(new Date())}</time></div>\n      <dl class="drive-log-timing"><div><dt>Начало</dt><dd>${S(c.started_at)}</dd></div><div><dt>Окончание</dt><dd>${S(c.finished_at)}</dd></div></dl>\n      <p data-sync-run-status="${esc(c.id)}">${d(c)}</p>\n      <div class="row">${btn("Назад", "driveSyncLog", "left")}${_("Обновить", "driveSyncDetails", "run", o)}\n      ${r(c) ? _("Остановить", "driveSyncStop", "run", o) : ""}${$ ? btn("Подтвердить доступ Google", "driveSyncConsent", "cloud") : ""}</div>\n      <div class="drive-log-stats">${y("Загружено", v, "success")}${y("Ошибки", m, "failure")}${y("Проверено", u("checked"), "")}</div>\n      ${g ? `<div class="notice amber drive-log-error">${g}</div>` : ""}\n      ${l.map((e) => `<div class="drive-log-event"><div><strong>${esc(W[e.event] || e.event)}</strong>${e.name ? `<p>${esc(e.name)}</p>` : ""}${e.error_code ? `<p>${esc(U[e.error_code] || e.error_code)}</p>` : ""}</div><time>${S(e.created_at)}</time></div>`).join("") || "<p>Событий пока нет.</p>"}\n      <details><summary>Идентификатор запуска</summary><code>${esc(c.id)}</code></details></section>`
    );
    const b = document.querySelector("#modal");
    b.classList.add("drive-log-dialog");
    clearInterval(i);
    const h = b.querySelector("[data-drive-clock]");
    i = setInterval(() => {
      h.isConnected && b.open ? (h.textContent = x.format(new Date())) : clearInterval(i);
    }, 1e3);
  };
  e.actions.driveSyncStop = async (t) => {
    const n = await c("/runs/" + encodeURIComponent(t.dataset.run) + "/stop");
    e.toast(n.cancelled ? "Остановка запрошена" : "Этот запуск уже завершён");
    await e.actions.driveSyncLog();
  };
  e.actions.driveSyncDeleteLog = async (t) => {
    await e.api(D + "/runs/" + encodeURIComponent(t.dataset.run), { method: "DELETE", body: {} });
    await e.actions.driveSyncLog();
  };
  const y = {
      conflict: [
        ["choose", "Восстановить"],
        ["delete_both", "Удалить"],
      ],
      remote_missing: [
        ["restore_both", "Восстановить"],
        ["delete_both", "Удалить"],
      ],
      local_missing: [
        ["restore_both", "Восстановить"],
        ["delete_both", "Удалить"],
      ],
      blocked: [["retry", "Повторить импорт"]],
    },
    f = (e) => !e.resolution && y[e.state]?.some(([e]) => "delete_both" === e),
    g = (t) => {
      if (!t.length) return;
      const n = t.map((e) => e.id);
      e.actions.confirmDriveTrash = async () => {
        const t = await c("/conflicts", { ids: n, confirmed: true });
        e.toast("Файлов в очереди — " + t.queued);
        await e.actions.driveSyncLog();
      };
      e.modal(
        1 === n.length ? "Удалить файл из обоих хранилищ?" : "Удалить выбранные файлы?",
        `<p>Файлы исчезнут из библиотеки после подтверждения корзины Google Drive.</p>\n      <ul>${t.map((e) => `<li>${esc(e.name)}</li>`).join("")}</ul>\n      <div class="row">${btn("Назад", "driveSyncIssues", "left")}${btn("Удалить", "confirmDriveTrash", "trash", "danger")}</div>`
      );
    },
    $ = (e) => ["DRIVE_DELETE_UNCONFIRMED", "DRIVE_DELETE_ACCESS", "DRIVE_DELETE_MOVED"].includes(e.error_code),
    S = (t) => {
      t.length &&
        ((e.actions.confirmDriveDetach = async () => {
          const n = await c("/conflicts", {
            ids: t.map((e) => e.id),
            choice: "detach_delete",
            confirmed: true,
          });
          e.toast("Локальных копий удалено — " + n.deleted);
          await e.actions.driveSyncIssues();
        }),
        e.modal(
          "Удалить локальные копии и отвязать файлы?",
          "<p>Копии исчезнут из библиотеки StudPulse. Файлы Google Drive останутся в прежнем состоянии.</p><ul>" +
            t.map((e) => "<li>" + esc(e.name) + "</li>").join("") +
            '</ul><div class="row">' +
            btn("Назад", "driveSyncIssues", "left") +
            btn("Удалить и отвязать", "confirmDriveDetach", "trash", "danger") +
            "</div>"
        ));
    };
  (e.actions.driveSyncDetachAll = () => S(t.issues.filter($))),
    (e.actions.driveSyncDetachOne = (e) => S(t.issues.filter((t) => t.id === e.dataset.entry && $(t)))),
    (e.actions.driveSyncIssues = async () => {
      await v();
      const n = t.issues,
        o = n.some(f);
      e.modal(
        "Конфликты и удалённые файлы",
        `<div class="row">${btn("Назад к логу", "driveSyncLog")}${n.some($) ? btn("Отвязать все неподтверждённые", "driveSyncDetachAll", "trash", "danger") : ""}</div>\n    <div data-drive-selection>\n      ${o ? '<div class="row mt"><label><input type="checkbox" data-drive-select-all> Выбрать все</label>\n      <button class="btn danger" type="button" data-action="driveSyncDeleteSelected" disabled>Удалить выбранные</button></div>' : ""}\n      ${n.map((e) => `<section class="card card-pad mt">\n        ${f(e) ? `<label><input type="checkbox" data-drive-file value="${esc(e.id)}"> <b>${esc(e.name)}</b></label>` : `<b>${esc(e.name)}</b>`}\n        <p>${esc(K[e.state])}${e.error_code ? " · " + esc(U[e.error_code] || e.error_code) : ""}</p>\n        <div class="row mt">${e.material_id ? `<a class="btn" href="/materials/${esc(e.material_id)}">Материал и версии на сайте</a>` : ""}\n        <a class="btn" href="https://drive.google.com/open?id=${esc(e.remote_id)}" target="_blank" rel="noreferrer">Файл в Drive</a>\n        ${$(e) ? `<button type="button" class="btn danger" data-action="driveSyncDetachOne" data-entry="${esc(e.id)}">Удалить локальную копию и отвязать</button>` : ""}${e.resolution ? '<p class="muted">Действие в очереди</p>' : (y[e.state] ?? []).map(([t, n]) => `<button type="button" class="btn" data-action="driveSyncResolve" data-entry="${esc(e.id)}" data-choice="${t}">${n}</button>`).join("")}</div></section>`).join("") || "<p>Конфликтов нет.</p>"}\n    </div>`
      );
      const i = document.querySelector("#modal [data-drive-selection]"),
        r = i.querySelector("[data-drive-select-all]");
      if (!r) return;
      const d = [...i.querySelectorAll("[data-drive-file]")],
        s = i.querySelector('[data-action="driveSyncDeleteSelected"]');
      i.addEventListener("change", (e) => {
        if (e.target === r) for (const e of d) e.checked = r.checked;
        const t = d.filter((e) => e.checked).length;
        r.checked = t === d.length;
        r.indeterminate = t > 0 && t < d.length;
        s.disabled = 0 === t;
        s.textContent = t ? "Удалить выбранные (" + t + ")" : "Удалить выбранные";
      });
      e.actions.driveSyncDeleteSelected = () => {
        const e = new Set(d.filter((e) => e.checked).map((e) => e.value));
        g(n.filter((t) => e.has(t.id)));
      };
    });
  const b = async (t, n) => {
    await c("/conflicts/" + encodeURIComponent(t), { choice: n });
    await e.actions.driveSyncLog();
  };
  e.actions.driveSyncResolve = (n) => {
    const { entry: o, choice: a } = n.dataset;
    return "delete_both" === a
      ? g(t.issues.filter((e) => e.id === o && f(e)))
      : "choose" !== a
        ? b(o, a)
        : ((e.actions.driveRestoreLocal = () => b(o, "local")),
          (e.actions.driveRestoreRemote = () => b(o, "remote")),
          e.modal(
            "Какую версию восстановить?",
            `<p>Выбранная версия станет основной. Другая сохранится в истории версий или отдельным файлом в Drive.</p><div class="row">${btn("Версия StudPulse", "driveRestoreLocal")}${btn("Версия Google Drive", "driveRestoreRemote")}</div>`
          ));
  };
  return {
    mount() {
      n = document.querySelector("#drive-sync");
      n &&
        (v(true),
        (o = setInterval(() => {
          t?.folder && !document.hidden && navigator.onLine && (t.runs.some(r) || Date.now() - l >= 6e4) && v();
        }, 1e4)));
    },
    stop() {
      clearInterval(o);
      clearInterval(i);
      n = null;
    },
  };
}
