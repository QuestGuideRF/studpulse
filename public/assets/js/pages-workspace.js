import { icon } from "./icons.js?v=115";
import {
  esc,
  nextPage,
  heading,
  empty,
  subjectOptions,
  safeSubjects,
  btn,
  markdown,
  bindReport,
} from "./ui.js?v=116";
import { formatDate, dayKey, dateValue, timeUntilDeadline } from "./time.js?v=112";
import { endpoint } from "./api.js?v=130";
async function materialPicker(e, a, i) {
  const s = new URLSearchParams({ visibility: a, view: "picker" });
  i && s.set("mine", "1");
  const r = () => e.api("/library?" + s),
    l = await r(),
    n = (e) => e.map((e) => '<option value="' + esc(e.id) + '">' + esc(e.title) + "</option>").join("");
  e.actions.moreMaterials = async (t) => {
    const a = t.form.elements.materialId,
      i = t.form.querySelector("[data-material-search]").value.trim();
    i ? s.set("q", i) : s.delete("q");
    const l = t.dataset.cursor && i === t.dataset.term;
    l ? s.set("cursor", t.dataset.cursor) : s.delete("cursor");
    const o = await r();
    t.isConnected &&
      e.isCurrent() &&
      (l || a.replaceChildren(),
      a.insertAdjacentHTML("beforeend", n(o.items)),
      (t.dataset.term = i),
      (t.dataset.cursor = o.nextCursor || ""),
      (t.textContent = o.nextCursor ? "Загрузить ещё" : "Найти"),
      a.options.length || e.toast("Материалы не найдены"));
  };
  const o = l.nextCursor
    ? '<div class="row"><input type="search" maxlength="100" aria-label="Поиск материала" placeholder="Название или описание" data-material-search><button class="btn" type="button" data-action="moreMaterials" data-term="" data-cursor="' +
      esc(l.nextCursor) +
      '">Загрузить ещё</button></div>'
    : "";
  return {
    count: l.items.length,
    html: '<select name="materialId" required>' + n(l.items) + "</select></label>" + o,
  };
}
export async function renderPage(e, a) {
  if ("/homework" === a) {
    const t = new URLSearchParams(location.search),
      a = "bars" === t.get("source") && e.state.user.barsConnected,
      i = t.get("lessonTitle"),
      s =
        e.state.user.barsConnected && !i
          ? `<nav class="tabs study-source-tabs" aria-label="Задания">\n      <a class="tab ${a ? "" : "active"}" href="/homework">Задания</a>\n      <a class="tab ${a ? "active" : ""}" href="/homework?source=bars">БАРС</a>\n    </nav>`
          : "",
      r = heading(i || "Задания", i ? "К паре" : "") + s;
    if (a)
      try {
        const [{ renderBarsBlocks: t }, a] = await Promise.all([
          import("./bars-blocks.js?v=4"),
          e.api("/bars/section?section=assignments"),
        ]);
        return r + t(a, "Задания");
      } catch (e) {
        if (401 === e.status) throw e;
        return r + `<section class="card">${empty("Задания БАРС", e.message, "homework")}</section>`;
      }
    return r + (await W(e));
  }
  return a.startsWith("/homework/")
    ? (async function (e, a) {
        const i = await e.api(`/homework/${a}`);
        Q(e, null, null, i);
        bindReport(e, "homework", a);
        const s = i.author_user_id === e.state.user.id || e.state.user.group?.canManageContent;
        e.actions.completeHomework = async () => {
          await e.api(`/homework/${a}/complete`, { method: "POST", body: { completed: !i.completed } });
          e.toast("Личный статус сохранён");
          await e.refresh();
        };
        e.actions.deleteHomework = () => {
          e.modal(
            "Удалить задание?",
            `<div class="modal-actions">${btn("Отмена", "closeModal")}${btn("Удалить", "confirmDeleteHomework", "trash", "danger")}</div>`
          );
        };
        e.actions.confirmDeleteHomework = async () => {
          await e.api(`/homework/${a}`, { method: "DELETE", body: { revision: Number(i.revision) } });
          e.closeModal();
          e.toast("Задание удалено");
          await e.navigate("/homework");
        };
        e.actions.addExample = async () => {
          const t = await materialPicker(e, "group", true);
          e.isCurrent() &&
            e.modal(
              "Пример выполненного задания",
              t.count
                ? `<div class="notice amber">${icon("info")}<span>Это решение пользователя, не проверенное преподавателем. Не публикуйте чужие работы и персональные данные без прав.</span></div><form data-form="example" class="form-grid"><label class="field">Название<input name="title" required maxlength="180"></label><label class="field">Ваш групповой материал${t.html}<label class="field">Описание<textarea name="description" maxlength="5000"></textarea></label><label><input name="rights" type="checkbox" required>У меня есть право на публикацию этой работы</label><button class="btn primary" type="submit">Опубликовать пример</button></form>`
                : empty(
                    "Сначала добавьте материал",
                    "Загрузите свой файл в библиотеку с видимостью «Для группы», затем прикрепите его как пример.",
                    "upload",
                    '<a class="btn primary" href="/library?section=materials">В библиотеку</a>'
                  )
            );
        };
        e.actions["form:example"] = async (t) => {
          await e.api(`/homework/${a}/examples`, {
            method: "POST",
            body: {
              materialId: t.get("materialId"),
              title: t.get("title"),
              description: t.get("description"),
              rightsConfirmed: "on" === t.get("rights"),
            },
          });
          e.closeModal();
          e.toast("Пример опубликован для группы");
          await e.refresh();
        };
        e.actions.revokeExample = async (t) => {
          await e.api(`/homework/${a}/examples/${t.dataset.value}`, { method: "DELETE", body: {} });
          e.toast("Пример отозван, доступ к его материалу закрыт");
          await e.refresh();
        };
        e.actions.attachHomework = async () => {
          const t = await materialPicker(e, i.group_id ? "group" : "private", false);
          e.isCurrent() &&
            e.modal(
              "Прикрепить материал",
              `<form data-form="attachHomework" class="form-grid"><label class="field">Материал${t.html}<button class="btn primary" type="submit">Прикрепить</button></form>`
            );
        };
        e.actions["form:attachHomework"] = async (t) => {
          await e.api(`/homework/${a}/attachments`, {
            method: "POST",
            body: { materialId: t.get("materialId") },
          });
          e.closeModal();
          e.toast("Материал прикреплён");
          await e.refresh();
        };
        return `${homeworkHeading(i, s ? `<button class="btn" data-action="editHomework">${icon("edit")}Изменить</button><button class="icon-btn" data-action="deleteHomework" aria-label="Удалить задание">${icon("trash")}</button>` : "")}<div class="two-col"><div class="stack"><section class="card card-pad"><div class="row mb"><a class="btn" href="/notes?${esc(new URLSearchParams({ homework: i.id, title: i.title, subject: i.subject_id || "", subjectTitle: i.subject_title || "", back: "/homework/" + i.id }))}">${icon("book")}В блокнот</a></div><span class="badge">${i.group_id ? esc(e.state.user.group?.code) : "Личное"}</span>${i.subject_title ? `<span class="badge">${esc(i.subject_title)}</span>` : ""}<div class="prose mt">${markdown(i.description || "Описание не добавлено")}</div><button class="btn ${i.completed ? "soft" : "primary"} mt" data-action="completeHomework">${icon("check")}${i.completed ? "Выполнено мной · отменить" : "Отметить выполненным"}</button><p class="annotation">Статус виден только вам и не меняет задание для группы.</p></section></form></section></div><div class="stack"><section class="card card-pad"><div class="between"><h2>Примеры выполнения</h2><button class="icon-btn" data-action="addExample" aria-label="Добавить пример">${icon("plus")}</button></div><p class="annotation">Решения пользователей, не проверенные преподавателем.</p>${i.examples.length ? i.examples.map((a) => `<div class="setting-row"><div><h3><a href="/materials/${esc(a.material_id)}">${esc(a.title)}</a></h3><p>${esc(a.author_name)} · Не проверено</p></div>${a.uploader_user_id === e.state.user.id ? `<button class="icon-btn" data-action="revokeExample" data-value="${esc(a.id)}" aria-label="Отозвать пример">${icon("trash")}</button>` : ""}</div>`).join("") : '<p class="annotation">Пока никто не поделился примером.</p>'}<button class="btn soft wide mt" data-action="addExample">${icon("plus")}Поделиться примером</button></section><section class="card card-pad"><div class="between"><h2>Вложения</h2>${s ? `<button class="icon-btn" data-action="attachHomework" aria-label="Прикрепить материал">${icon("plus")}</button>` : ""}</div>${i.attachments.map((e) => `<a class="btn wide mt" href="/materials/${esc(e.id)}">${icon("file")}${esc(e.title)}</a>`).join("") || '<p class="annotation">Вложений пока нет.</p>'}</section><section class="card card-pad"><div class="between"><h2>История изменений</h2><button class="btn text" data-action="reportContent">Сообщить о проблеме</button></div>${i.versions.length ? i.versions.map((e) => `<p class="annotation">${esc(e.editor_name)} · ${esc(formatDate(e.created_at, { hour: "2-digit", minute: "2-digit" }))}</p>`).join("") : '<p class="annotation">После создания задание не менялось.</p>'}</section></div></div>`;
      })(e, a.split("/")[2])
    : "/library" === a
      ? heading("Материалы группы", "", '<a class="btn" href="/library">' + icon("book") + ' НТБ МЭИ</a>') + (await Z(e))
      : a.startsWith("/materials/")
        ? (async function (e, a) {
            let i;
            try {
              i = await e.api(`/materials/${a}`);
            } catch (e) {
              if ("DRIVE_LIBRARY_REQUIRED" !== e.code) throw e;
              return `<section class="card">${empty("Подключите Google Drive", e.message, "cloud", H)}</section>`;
            }
            const s = i.owner_user_id === e.state.user.id,
              r = new Map(i.files.map((e) => [e.id, e])),
              l = new AbortController(),
              n = materialDownload(e, r, l.signal),
              o = async (a) => {
                const i = r.get(a.dataset.filePreview);
                if (!i) return;
                const s = `/files/${i.id}`;
                try {
                  const r = await e.api(`${s}/preview`);
                  if (!a.isConnected) return;
                  if ("pdf" === r.kind) {
                    const { renderPdfFirstPage: e } = await import("./pdf-preview.js?v=122");
                    return void (await e(a, endpoint(s) + "?preview=1", i.original_name, l.signal));
                  }
                  a.removeAttribute("role");
                  a.innerHTML =
                    (function (e, a, i) {
                      const s = esc(a + "?preview=1");
                      switch (e.kind) {
                        case "image":
                          return `<img class="file-preview-image" src="${s}" alt="${esc(i)}">`;
                        case "audio":
                          return `<audio controls preload="metadata" src="${s}"></audio>`;
                        case "video":
                          return `<video controls playsinline preload="metadata" src="${s}"></video>`;
                        case "text":
                          return `<pre class="file-preview-text" tabindex="0"><code>${esc(e.text || "Файл пуст")}</code></pre>`;
                        case "document":
                          return `<p class="muted">Текст документа</p><pre class="file-preview-text prose-preview" tabindex="0">${esc(e.text.trim() || "В документе нет текста для предпросмотра.")}</pre>`;
                        case "slides":
                          return `<p class="muted">Текст первых слайдов</p>${e.slides.map((e, a) => `<section><h3>Слайд ${a + 1}</h3><pre class="file-preview-text prose-preview">${esc(e.trim() || "На слайде нет текста.")}</pre></section>`).join("")}`;
                        case "spreadsheet":
                          return `<p class="muted">Первые строки таблицы</p>${e.sheets.map((e, a) => `<details${0 === a ? " open" : ""}><summary>Лист ${a + 1}</summary><div class="table-wrap" tabindex="0"><table class="data-table"><tbody>${e.map((e) => `<tr>${e.map((e) => `<td>${esc(e)}</td>`).join("")}</tr>`).join("")}</tbody></table>${e.length ? "" : '<p class="muted">Нет данных для просмотра.</p>'}</div></details>`).join("")}`;
                        case "archive":
                          return `<p class="muted">Содержимое ZIP</p><ul class="file-preview-archive">${e.entries.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>`;
                        default:
                          return '<p class="muted">Этот файл можно открыть после скачивания.</p>';
                      }
                    })(r, endpoint(s), i.original_name) +
                    (r.partial ? '<p class="muted mt-sm">Показана часть файла.</p>' : "");
                  a.querySelector("img, audio, video")?.addEventListener(
                    "error",
                    () => {
                      a.textContent = "Браузер не смог открыть этот формат. Можно скачать оригинал.";
                    },
                    { once: true }
                  );
                } catch (e) {
                  a.isConnected && (a.textContent = e.message);
                }
              };
            e.mounted = () => {
              const [t, ...a] = document.querySelectorAll(".material-detail [data-file-preview]");
              if (((e.cleanup = () => l.abort()), t && o(t), !a.length)) return;
              const i = new IntersectionObserver(
                (e) => {
                  for (const { target: t, isIntersecting: a } of e)
                    a && t.isConnected && (i.unobserve(t), o(t));
                },
                { rootMargin: "240px" }
              );
              a.forEach((e) => i.observe(e));
              e.cleanup = () => {
                i.disconnect();
                l.abort();
              };
            };
            e.actions.copyMaterialLink = async () => {
              await navigator.clipboard.writeText(new URL("/materials/" + a, location.origin).href);
              e.toast("Ссылка скопирована");
            };
            const c =
                "group" === i.visibility
                  ? " Файлы связанной библиотеки Drive можно переместить в корзину отдельно в настройках синхронизации."
                  : "",
              d = async (t, i) => {
                if (await G(e, a, t.drive)) {
                  e.closeModal();
                  return i ? e.navigate("/library?section=materials") : e.refresh();
                }
                e.actions.retryCopyDeletion = async () => {
                  const t = await e.api(`/materials/${a}/drive`, { method: "POST", body: { phase: "delete" } });
                  await d({ drive: t }, i);
                };
                e.actions.leaveCopyDeletion = async () => (
                  e.closeModal(), i ? e.navigate("/library?section=materials") : e.refresh()
                );
                e.modal(
                  "Удалено в StudPulse",
                  `<p>Удаление части копий Google Drive не подтверждено.</p><div class="modal-actions">${btn("Закрыть", "leaveCopyDeletion")}${btn("Повторить удаление копий", "retryCopyDeletion", "refresh")}</div>`
                );
              };
            e.actions.editMaterial = () =>
              e.modal(
                "Изменить материал",
                `<form data-form="materialEdit" class="form-grid">\n    <label class="field">Название<input name="title" value="${esc(i.title)}" maxlength="180" required></label>\n    <label class="field">Описание<textarea name="description" maxlength="50000">${esc(i.description || "")}</textarea></label>\n    <label class="field">Категория<select name="category">${O(i.category)}</select></label>\n    <button class="btn primary" type="submit">Сохранить</button></form>`
              );
            e.actions["form:materialEdit"] = async (t) => {
              await e.api(`/materials/${a}`, { method: "PATCH", body: Object.fromEntries(t) });
              e.closeModal();
              await e.refresh();
            };
            e.actions.deleteMaterial = () =>
              e.modal(
                "Удалить материал?",
                `<p>Материал и его файлы исчезнут из библиотеки.${c}</p><div class="modal-actions">${btn("Отмена", "closeModal")}${btn("Удалить", "confirmDeleteMaterial", "trash", "danger")}</div>`
              );
            e.actions.confirmDeleteMaterial = async () => {
              const t = await e.api(`/materials/${a}`, { method: "DELETE", body: {} });
              await d(t, true);
            };
            e.actions.deleteMaterialFile = (a) => {
              const s = i.files.find((e) => e.id === a.dataset.file);
              s &&
                ((e.actions.confirmDeleteMaterialFile = async () => {
                  const t = await e.api(`/files/${s.id}`, { method: "DELETE", body: {} });
                  await d(t, false);
                }),
                e.modal(
                  "Удалить файл?",
                  `<p>«${esc(s.original_name)}» исчезнет из карточки.${c}</p>\n      <div class="modal-actions">${btn("Отмена", "closeModal")}${btn("Удалить", "confirmDeleteMaterialFile", "trash", "danger")}</div>`
                ));
            };
            e.actions.addMaterialFile = () =>
              e.modal(
                "Добавить файлы",
                `<form data-form="version" class="form-grid">\n    <label class="field">Файлы<input name="file" type="file" required multiple></label>\n    <button class="btn primary" type="submit">${icon("plus")}Добавить</button>\n  </form>`
              );
            e.actions.replaceMaterialFile = (a) =>
              e.modal(
                "Загрузить новую версию",
                `<form data-form="version" class="form-grid">\n    <input type="hidden" name="replaces" value="${esc(a.dataset.file)}">\n    <label class="field">Новая версия файла<input name="file" type="file" required></label>\n    <button class="btn primary" type="submit">Загрузить</button></form>`
              );
            e.actions["form:version"] = async (t, i) => {
              const s = z(t);
              if (!s.length) throw new Error("Выберите файлы");
              await K(e, a, s, i, t.get("replaces"));
              e.closeModal();
              await e.refresh();
            };
            e.actions.retryMaterialCopies = async () => {
              const t = await e.api(`/materials/${a}/drive`, { method: "POST", body: { phase: "copy" } });
              await G(e, a, t);
              await e.refresh();
            };
            const m = [
                "private" === i.visibility ? "Личный материал" : i.library_teacher,
                i.subject_title,
                R[i.category],
                i.author_name,
                formatDate(i.created_at),
              ]
                .filter(Boolean)
                .join(" · "),
              u = i.lessons
                .map(
                  (e) =>
                    `<a class="btn" href="/schedule?date=${esc(dayKey(dateValue(e.start_at)))}${"group" === i.visibility ? `&amp;materialLesson=${esc(e.id)}` : ""}">${icon("schedule")}${esc(formatDate(e.start_at, { hour: "2-digit", minute: "2-digit" }))} · ${esc(e.class_type)}</a>`
                )
                .join(""),
              b = i.files
                .map(
                  (e) =>
                    `<article class="material-file"><h3 class="material-file-title">${esc(e.original_name)}${materialSize(e.size_bytes)}</h3>\n    <div class="file-preview" data-file-preview="${esc(e.id)}" role="status">Загружаем предпросмотр…</div>\n    <div class="row material-file-actions">${(function (
                      e
                    ) {
                      const a =
                        e.drive_url && "synced" === e.drive_status
                          ? `<a class="btn" href="${esc(e.drive_url)}" target="_blank" rel="noopener noreferrer">${icon("cloud")}Открыть в Google Drive</a>`
                          : "";
                      return `${n(e)}${a}`;
                    })(
                      e
                    )}\n    ${s ? `<button class="btn" data-action="replaceMaterialFile" data-file="${esc(e.id)}">Новая версия</button>\n        <button class="icon-btn danger" data-action="deleteMaterialFile" data-file="${esc(e.id)}" aria-label="Удалить ${esc(e.original_name)}">${icon("trash")}</button>` : ""}</div></article>`
                )
                .join("");
            return `<div class="material-detail">${heading(i.title, m, copyMaterialLinkButton + (s ? `${btn("Изменить", "editMaterial", "edit")}${"group" === i.visibility && i.files.length ? btn("Синхронизировать копии", "retryMaterialCopies", "refresh") : ""}<button class="btn danger" data-action="deleteMaterial">${icon("trash")}Удалить</button>` : ""))}\n    <section class="card card-pad">\n      ${u ? `<div class="row mb">${u}</div>` : ""}\n      ${i.description ? `<div class="prose mb">${markdown(i.description)}</div>` : ""}\n      <div class="between material-files-head"><h2>Файлы</h2>${s ? btn("Добавить", "addMaterialFile", "plus", "primary") : ""}</div>\n      <div data-material-files>${b || '<p class="annotation">Пока нет файлов</p>'}</div>\n    </section></div>`;
          })(e, a.split("/")[2])
        : `<div class="card">${empty("Раздел не найден", "Выберите пункт в меню.", "book")}</div>`;
}
export async function renderEmbedded(e, t, a) {
  return "homework" === t ? W(e, a) : "materials" === t ? Z(e, a) : "";
}
function V(e = null) {
  const t = new URLSearchParams(location.search);
  t.delete("tab");
  t.delete("lessonTitle");
  e && t.set("subject", e);
  return t;
}
function q(e) {
  e.actions["form:filter"] = (t) => {
    const a = new URL(location.href);
    a.searchParams.delete("cursor");
    for (const [e, i] of t) i ? a.searchParams.set(e, i) : a.searchParams.delete(e);
    e.navigate(a.pathname + a.search);
  };
}
async function W(e, a = null) {
  const i = V(a);
  i.set("view", "cards");
  const s = await e.api("/homework?" + i);
  q(e);
  const r = i.get("lessonId")
    ? { lessonId: i.get("lessonId"), lessonDate: i.get("lessonDate") }
    : i.get("meetingId")
      ? { meetingId: i.get("meetingId") }
      : null;
  Q(e, null, a, null, r);
  e.actions.completeHomework = async (t) => {
    const a = Boolean(document.querySelector("[data-homework-completed]")?.open),
      i = location.href;
    await e.api("/homework/" + t.dataset.value + "/complete", {
      method: "POST",
      body: { completed: "1" !== t.dataset.completed },
    });
    e.toast("Ваш статус выполнения сохранён");
    await e.refresh();
    const s = document.querySelector("[data-homework-completed]");
    s && a && location.href === i && (s.open = true);
  };
  const l = Date.now(),
    n = [],
    o = [];
  for (const e of s.items) (e.completed ? o : n).push(homeworkCard(e, l));
  return `<div class="filter-bar"><form data-form="filter" class="row grow"><label><span class="sr-only">Поиск задания</span><input name="q" type="search" placeholder="Найти задание…" value="${esc(i.get("q") || "")}"></label><label><span class="sr-only">Статус задания</span><select name="status"><option value="">Все задания</option><option value="open" ${"open" === i.get("status") ? "selected" : ""}>Не выполнено</option><option value="completed" ${"completed" === i.get("status") ? "selected" : ""}>Выполнено мной</option></select></label><button class="btn" type="submit">${icon("search")}Найти</button></form><button class="btn primary" data-action="createHomework">${icon("plus")}Добавить задание</button></div>${n.length || !s.items.length ? `<div class="card">${n.join("") || empty("Пока без заданий", "Добавьте общее задание для своей проверенной группы.", "homework", btn("Добавить задание", "createHomework", "plus", "primary"))}</div>` : ""}\n        ${o.length ? `<details class="card homework-completed" data-homework-completed>\n            <summary>Выполненные задания (${o.length})</summary>\n            ${o.join("")}\n        </details>` : ""}\n        ${nextPage(s)}`;
}
function homeworkCard(e, a) {
  return `<article class="list-item"><button class="icon-btn ${e.completed ? "active" : ""}" data-action="completeHomework" data-value="${esc(e.id)}" data-completed="${e.completed ? "1" : "0"}" aria-label="${e.completed ? "Снять отметку выполнения" : "Отметить выполненным"}">${e.completed ? icon("check") : '<span class="check-circle"></span>'}</button><div class="list-item-main"><a href="/homework/${esc(e.id)}"><h3>${esc(e.title)}</h3></a><p>${esc(e.description.slice(0, 180))}</p><div class="meta"><span class="badge accent">${esc(e.subject_title || "Общее задание")}</span><span>${icon("clock")} ${homeworkDeadline(e, a)}</span><span>${esc(e.author_name)}</span>${e.completed ? '<span class="badge green">Выполнено мной</span>' : ""}</div></div><a class="icon-btn" href="/homework/${esc(e.id)}" aria-label="Открыть задание">${icon("chevron")}</a></article>`;
}
function Q(e, a, i = null, s = null, r = null) {
  e.actions[s ? "editHomework" : "createHomework"] = async () => {
    if (((a ??= await safeSubjects(e.api)), !e.isCurrent())) return;
    const l = s,
      n = l?.due_at ? new Date(`${l.due_at.replace(" ", "T")}Z`) : null,
      o = n ? new Date(n.getTime() + 108e5).toISOString().slice(0, 16) : "";
    e.modal(
      l ? "Изменить задание" : "Новое домашнее задание",
      `<form data-form="homeworkEdit" class="form-grid"><label class="field">Название<input name="title" value="${esc(l?.title || "")}" maxlength="180" required placeholder="Что нужно сделать?"></label>${r || l?.ruz_lesson_id ? "" : `<label class="field">Предмет<select name="subjectId">${subjectOptions(a, l?.subject_id || i)}</select></label>`}${!l && e.state.user.group ? '<label class="field">Доступ<select name="visibility"><option value="group">Группе</option><option value="private">Только мне</option></select></label>' : ""}<label class="field">Описание<textarea name="description" rows="5" maxlength="20000" placeholder="Условия, страницы, рекомендации…">${esc(l?.description || "")}</textarea></label><label class="field">Сдать до · московское время<input type="datetime-local" name="dueAt" value="${o}"></label><button class="btn primary" type="submit">${icon("check")}Сохранить</button></form>`
    );
    e.actions["form:homeworkEdit"] = async (t) => {
      const a = {
          title: t.get("title"),
          description: t.get("description"),
          subjectId: t.get("subjectId") || null,
          dueAt: t.get("dueAt") ? `${t.get("dueAt")}:00+03:00` : null,
          ...(r || {}),
          ...(!l && t.has("visibility") ? { visibility: t.get("visibility") } : {}),
          ...(l ? { revision: Number(l.revision) } : {}),
        },
        i = await e.api(l ? `/homework/${l.id}` : "/homework", { method: l ? "PATCH" : "POST", body: a });
      e.closeModal();
      e.toast("Задание сохранено");
      await e.navigate(`/homework/${i.id}`);
    };
  };
}
const R = { examples: "Примеры / ДЗ", materials: "Материалы", lectures: "Лекции" },
  H = '<a class="btn primary" href="/settings#integrations">Подключить Google Drive</a>',
  Y = '<a class="btn" href="/settings#library-group">Настройки подгрупп</a>';
function O(e) {
  return Object.entries(R)
    .map(([t, a]) => `<option value="${t}" ${e === t ? "selected" : ""}>${a}</option>`)
    .join("");
}
function z(e) {
  return e.getAll("file").filter((e) => e.name);
}
const A = new WeakMap();
async function K(e, t, a, i, s = null) {
  const r = i.elements.namedItem("file").files;
  let l = A.get(i);
  for (
    l?.selection !== r && ((l = { selection: r, offset: 0, key: crypto.randomUUID() }), A.set(i, l));
    l.offset < a.length;

  ) {
    const i = a.slice(l.offset, l.offset + 20),
      r = new FormData();
    for (const e of i) r.append("files[]", e);
    s && r.set("replaces", s);
    const n = await e.api(`/materials/${t}/files`, { method: "POST", body: r, idempotencyKey: l.key });
    await G(
      e,
      t,
      n.drive,
      n.files.map((e) => e.id)
    );
    l.offset += i.length;
    l.key = crypto.randomUUID();
  }
  A.delete(i);
}
function F(e, t) {
  e.actions["form:material"] = async (a, i) => {
    const s = z(a);
    let r = i.dataset.createdId;
    r ||
      ((r = (
        await e.api("/materials", {
          method: "POST",
          body: {
            title: a.get("title"),
            description: a.get("description"),
            category: a.get("category"),
            ...t(a),
          },
        })
      ).id),
      (i.dataset.createdId = r));
    s.length && (await K(e, r, s, i));
    e.closeModal();
    await e.navigate(`/materials/${r}`);
  };
}
export async function openLessonMaterials(e, a) {
  if (!a)
    return void e.modal(
      "Материалы занятия",
      '<p>Обновите расписание, чтобы получить ссылку на материалы этой пары.</p><a class="btn" href="/library?section=materials">Открыть библиотеку</a>'
    );
  let i;
  try {
    i = await e.api(`/library/lesson?ref=${encodeURIComponent(a)}`);
  } catch (a) {
    if (!["DRIVE_LIBRARY_REQUIRED", "LESSON_SUBGROUP", "GROUP_UNVERIFIED"].includes(a.code)) throw a;
    return void e.modal(
      "Материалы занятия",
      `<p>${esc(a.message)}</p>${"DRIVE_LIBRARY_REQUIRED" === a.code ? H : ""}`
    );
  }
  const { lesson: s, items: r, canPublish: l } = i;
  e.actions.attachLessonMaterial = () =>
    e.modal(
      "Прикрепить материал",
      `\n    <p class="muted">${esc(s.subject_title)} · ${esc(formatDate(s.start_at))}</p>\n    <form data-form="material" class="form-grid">\n      <label class="field">Название<input name="title" required maxlength="180"></label>\n      <label class="field">Описание<textarea name="description" rows="4" maxlength="50000"></textarea></label>\n      <label class="field">Категория<select name="category">${O("lectures")}</select></label>\n      <label class="field">Файлы<input name="file" type="file" multiple required></label>\n      <button class="btn primary" type="submit">Сохранить</button>\n    </form>`
    );
  F(e, () => ({ visibility: "group", lessonRef: a }));
  e.modal(
    s.subject_title,
    `<p class="muted">${esc(formatDate(s.start_at, { hour: "2-digit", minute: "2-digit" }))}</p>\n    <div class="card">${r.map((e) => `<a class="list-item" href="/materials/${esc(e.id)}"><div class="list-item-main"><h3>${esc(e.title)}</h3><p>${esc([R[e.category], e.author_name, formatDate(e.created_at)].filter(Boolean).join(" · "))}</p></div>${icon("chevron")}</a>`).join("") || empty("Материалов к паре пока нет", "", "folder")}</div>\n    <div class="modal-actions">${l ? btn("Прикрепить материал", "attachLessonMaterial", "plus", "primary") : Y}</div>`
  );
}
function L(e, a) {
  return `<a class="folder-tile" href="/library?${esc(new URLSearchParams(a))}">${icon("folder")}<span>${esc(e)}</span>${icon("chevron")}</a>`;
}
async function Z(e, a = null) {
  const i = V(a);
  i.delete("visibility");
  i.delete("section");
  const s = !(
      !a && !["subject", "course", "category", "teacher", "unfiled", "all", "legacy"].some((e) => i.has(e))
    ),
    r =
      s && i.has("all") && !i.has("teacher")
        ? e
            .api("/library?" + new URLSearchParams([...i, ["visibility", "group"], ["view", "cards"]]))
            .catch((e) => ({ error: e }))
        : null,
    l = await e.api(s ? "/library/subjects" : "/library/subjects?tree=1");
  if (!s && l.tree)
    return (async function (e, a, i) {
      const s = a.get("directory") || i.id,
        r = new URLSearchParams({ directory: s, view: "directory" });
      for (const e of ["q", "cursor"]) a.has(e) && r.set(e, a.get(e));
      let l;
      try {
        l = await e.api(`/library?${r}`);
      } catch (e) {
        if ("DRIVE_FOLDER_MISSING" !== e.code) throw e;
        return `<div class="card">${empty("Папка недоступна", e.message, "folder", '<a class="btn" href="/library?section=materials">К общей папке</a>')}</div>`;
      }
      const { path: n, items: o } = l.directory,
        c = n
          .map((e, a) =>
            a === n.length - 1
              ? `<strong aria-current="page">${esc(e.name)}</strong>`
              : `<a class="text-link" href="${esc(((e) => "/library?" + new URLSearchParams({ directory: e }))(e.id))}">${esc(e.name)}</a>`
          )
          .join('<span aria-hidden="true">/</span>');
      e.actions.createMaterial = () => {
        e.modal(
          "Добавить материал",
          `<form data-form="material" class="form-grid">\n      <p class="muted library-path">${esc(n.map((e) => e.name).join(" / "))}</p>\n      <label class="field">Название<input name="title" maxlength="180" required></label>\n      <label class="field">Текст<textarea name="description" maxlength="50000" rows="4"></textarea></label>\n      <label class="field">Файлы<input name="file" type="file" multiple required></label>\n      <button class="btn primary" type="submit">Загрузить</button></form>`
        );
      };
      F(e, () => ({ visibility: "group", directory: s }));
      q(e);
      return `<div class="between mb"><nav class="row library-path" aria-label="Путь папки">${c}</nav>${btn("Добавить", "createMaterial", "plus", "primary")}</div>\n    ${i.ready ? "" : '<p class="notice neutral mb">Папки появятся после первого обхода Google Drive.</p>'}\n    <div class="row mb"><a class="btn" href="/library?legacy=1">По предметам</a><a class="btn" href="/library?all=1">Все материалы</a></div>\n    <form data-form="filter" class="row mb"><label class="grow"><span class="sr-only">Поиск</span><input name="q" type="search" placeholder="Найти в папке…" value="${esc(a.get("q") || "")}"></label><button class="icon-btn" type="submit" aria-label="Найти">${icon("search")}</button></form>\n    ${o.length ? `<div class="folder-grid mb">${o.map((e) => L(e.name, { directory: e.id })).join("")}</div>` : ""}\n    ${l.items.length ? `<div class="card">${l.items.map((e) => `<a class="list-item" href="/materials/${esc(e.id)}">\n      <div class="icon-box">${icon("file")}</div><div class="list-item-main"><h3>${esc(e.title)}</h3><p>${esc(e.author_name)}</p></div>${icon("chevron")}</a>`).join("")}</div>` : o.length ? "" : `<div class="card">${empty("В папке пока нет материалов", "", "folder")}</div>`}${nextPage(l)}`;
    })(e, i, l.tree);
  if (!l.groupAvailable)
    return `<div class="card">${empty("Подключите Google Drive", "Подключите Google Drive, чтобы открыть групповые материалы.", "cloud", H)}</div>`;
  const n = l.groupItems,
    o = i.get("subject") || i.get("course") || "",
    c = Object.hasOwn(R, i.get("category")) ? i.get("category") : null,
    d = n.find((e) => (e.id || e.title) === o),
    m = i.get("subject") ? { subject: i.get("subject") } : o ? { course: o } : {},
    u = o ? (l.teacherFolders || []).filter((e) => (e.subject_id || e.course_title) === o) : [],
    b = u.find((e) => e.library_variant === i.get("teacher")),
    f = (e) => e.teacher || "Материалы подгруппы",
    h = l.selectedGroupId ? btn("Добавить", "createMaterial", "plus", "primary") : Y;
  if (
    (q(e),
    (e.actions.createMaterial = () => {
      const a = l.publishItems
          .map(
            (e) =>
              `<option value="${esc(e.id ? `id:${e.id}` : `course:${e.title}`)}" ${(e.id || e.title) === o ? "selected" : ""}>${esc(e.title)}</option>`
          )
          .join(""),
        s = O(c || "materials");
      e.modal(
        "Добавить материал",
        `<form data-form="material" class="form-grid">\n      <label class="field">Название<input name="title" maxlength="180" required></label>\n      <label class="field">Предмет<select name="folder"><option value="">Указать название вручную</option>${a}</select></label>\n      <label class="field">Название, если предмета нет в списке<input name="courseTitle" maxlength="240" value="${esc(i.get("course") || "")}"></label>\n      <label class="field">Папка<select name="category">${s}</select></label>\n      <label class="field">Текст<textarea name="description" maxlength="50000" rows="5"></textarea></label>\n      <label class="field">Файлы<input name="file" type="file" multiple></label>\n      <button class="btn primary" type="submit">Сохранить</button>\n    </form>`
      );
    }),
    F(e, (e) => {
      const t = e.get("folder"),
        a = t.startsWith("course:") ? t.slice(7) : t ? null : e.get("courseTitle"),
        i = t.startsWith("id:") ? t.slice(3) : null;
      return {
        visibility: "group",
        subjectId: i,
        courseTitle: a,
        libraryVariant: b && (i || a) === o ? b.library_variant : null,
      };
    }),
    !(o || i.has("all") || i.has("unfiled") || i.has("q")))
  )
    return `<div class="between mb"><h2>Предметы</h2>${h}</div><div class="folder-grid">\n      ${n.map((e) => L(!l.selectedGroupId && e.id && e.group_code ? `${e.title} · ${e.group_code}` : e.title, e.id ? { subject: e.id } : { course: e.title })).join("")}\n      ${L("Без предмета", { unfiled: "1" })}${L("Все материалы", { all: "1" })}\n    </div>`;
  i.set("visibility", "group");
  i.set("view", "cards");
  const v = await (r ?? e.api(`/library?${i}`));
  if (v.error) throw v.error;
  const $ = v.items
      .map(
        (e) =>
          `<a class="list-item" href="/materials/${esc(e.id)}">\n    <div class="icon-box">${icon(e.file_count > 0 ? "file" : "notes")}</div>\n    <div class="list-item-main"><h3>${esc(e.title)}</h3><p>${esc([e.subject_title, e.library_teacher, R[e.category], e.author_name, formatDate(e.created_at), e.lesson_start ? `Пара ${formatDate(e.lesson_start)}` : ""].filter(Boolean).join(" · "))}</p></div>${icon("chevron")}\n  </a>`
      )
      .join(""),
    g = c ? R[c] : i.has("unfiled") ? "Без предмета" : "Все материалы";
  return `<div class="between mb"><div>${o ? `<a class="text-link" href="/library?${esc(new URLSearchParams({ ...m, ...(b ? { teacher: b.library_variant } : {}) }))}">${esc(b ? f(b) : d?.title || o)}</a>` : '<a class="text-link" href="/library?section=materials">Все предметы</a>'}<h2>${g}</h2></div>${h}</div>\n    ${o && !b && u.length ? `<div class="folder-grid mb">${u.map((e) => L(f(e), { ...m, teacher: e.library_variant })).join("")}</div>` : ""}\n    <form data-form="filter" class="row mb"><label class="grow"><span class="sr-only">Поиск</span><input name="q" type="search" placeholder="Найти материал…" value="${esc(i.get("q") || "")}"></label><button class="icon-btn" type="submit" aria-label="Найти">${icon("search")}</button></form>\n    <div class="card">${$ || empty("Папка пуста", "", "folder")}</div>${nextPage(v)}`;
}
async function G(e, t, a, i = []) {
  const { finishDriveCopies: s } = await import("./drive-sync.js?v=128"),
    r = await s(e, `/materials/${t}/drive`, a, { files: i });
  return (
    (!r?.failed && !r?.interrupted) ||
    (e.toast(
      `Изменения сохранены в StudPulse. Часть операций в Google Drive нужно повторить${r.errorCode ? " · " + r.errorCode : ""}.`
    ),
    false)
  );
}
function homeworkDeadline(e, a, i = false) {
  if (!e.due_at) return i ? "Без срока сдачи" : "Без срока";
  const s = dateValue(e.due_at),
    r = esc(formatDate(e.due_at, { hour: "2-digit", minute: "2-digit" }));
  if (!Number.isFinite(s?.getTime())) return r;
  const l = e.completed ? null : timeUntilDeadline(e.due_at, a);
  return `<time datetime="${s.toISOString()}">${i ? "Сдать до " : ""}${r}</time>${l ? ` <span class="homework-remaining${l.tone ? " " + l.tone : ""}">${esc(l.text)}</span>` : ""}`;
}
function homeworkHeading(e, a) {
  return `<div class="page-heading">\n        <div><h1>${esc(e.title)}</h1><p>${homeworkDeadline(e, Date.now(), true)} · Версия ${esc(e.revision)}</p></div>\n        ${a ? `<div class="page-actions">${a}</div>` : ""}\n    </div>`;
}
const sizeFormat = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }),
  sizeUnits = ["Б", "КБ", "МБ", "ГБ"];
function materialSize(e) {
  if (null == e || "" === e) return "";
  let t = Number(e);
  if (!Number.isFinite(t) || t < 0) return "";
  let a = 0;
  for (; t >= 1024 && a < sizeUnits.length - 1; ) {
    t /= 1024;
    a++;
  }
  return ` <span class="material-file-size">· ${sizeFormat.format(t)} ${sizeUnits[a]}</span>`;
}
const copyMaterialLinkButton =
  '<button class="icon-btn" type="button" data-action="copyMaterialLink"\n    aria-label="Скопировать ссылку на материал" title="Скопировать ссылку"><svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"\n        stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\n        <path d="m10 13 4-4m-5 7-1.5 1.5a3.5 3.5 0 0 1-5-5L7 8a3.5 3.5 0 0 1 5 0m0 8a3.5 3.5 0 0 0 5 0l4.5-4.5a3.5 3.5 0 0 0-5-5L15 8"/>\n    </svg></button>';
function materialDownload(e, a, i) {
  const s =
      (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
        ("MacIntel" === navigator.platform && navigator.maxTouchPoints > 1)) &&
      (true === navigator.standalone || matchMedia("(display-mode: standalone)").matches),
    r = s && "function" == typeof navigator.share && "function" == typeof navigator.canShare,
    l = 16777216;
  let n,
    o = false;
  function c(t) {
    n = null;
    delete t.dataset.action;
    t.innerHTML = `${icon("download")}Скачать`;
    navigator.userActivation?.isActive ? t.click() : e.toast("Нажмите «Скачать», чтобы сохранить файл.");
  }
  async function d(e) {
    const t = n.file;
    try {
      await navigator.share({ files: [t] });
      n = null;
      e.innerHTML = `${icon("download")}Скачать`;
    } catch (t) {
      if ("AbortError" === t.name) return;
      if ("NotAllowedError" === t.name && false === navigator.userActivation?.isActive && !n.waited) {
        n.waited = true;
        return void (e.innerHTML = `${icon("download")}Сохранить в «Файлы»`);
      }
      c(e);
    }
  }
  r &&
    ((e.actions.downloadMaterial = async (e) => {
      if (!o) {
        o = true;
        e.setAttribute("aria-busy", "true");
        try {
          if (n?.link === e) return await d(e);
          n?.link.isConnected && (n.link.innerHTML = `${icon("download")}Скачать`);
          n = null;
          const t = a.get(e.dataset.file),
            s = new URL(e.href);
          s.searchParams.set("share", "1");
          const r = await fetch(s, { signal: i, credentials: "same-origin", cache: "no-store" });
          if (!r.ok || r.redirected)
            throw (r.body?.cancel().catch(() => {}), new Error("Не удалось скачать файл."));
          const o = r.headers.get("Content-Length");
          if (!/^\d+$/.test(o ?? "") || Number(o) > l || Number(o) !== Number(t.size_bytes))
            return r.body?.cancel().catch(() => {}), c(e);
          const m = await r.blob(),
            u = new File([m], t.original_name, { type: m.type || t.mime_type || "" });
          if (i.aborted) return;
          if (!navigator.canShare({ files: [u] })) return c(e);
          n = { link: e, file: u, waited: false };
          navigator.userActivation?.isActive
            ? await d(e)
            : ((n.waited = true), (e.innerHTML = `${icon("download")}Сохранить в «Файлы»`));
        } catch (e) {
          if (!i.aborted) throw e;
        } finally {
          o = false;
          e.removeAttribute("aria-busy");
        }
      }
    }),
    i.addEventListener(
      "abort",
      () => {
        n = null;
      },
      { once: true }
    ));
  return (e) => {
    const a = Number(e.size_bytes),
      i = r && null != e.size_bytes && a >= 0 && a <= l;
    return `<a class="btn" href="${esc(endpoint(`/files/${e.id}`))}" download="${esc(e.original_name)}"${s ? ' target="_blank" rel="noopener"' : ""}${i ? ` data-action="downloadMaterial" data-file="${esc(e.id)}"` : ""}>${icon("download")}Скачать</a>`;
  };
}
