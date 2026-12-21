import { icon } from "./icons.js?v=115";
import { lessonColorType } from "./lesson-colors.js?v=111";
import { formatDate, time, lessonState, dayKey, weekDays, dateValue } from "./time.js?v=112";
export function esc(e = "") {
  return String(e ?? "").replace(
    /[&<>"']/g,
    (e) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[e]
  );
}
export function nextPage({ nextCursor: e }) {
  if (!e) return "";
  const t = new URL(location.href);
  t.searchParams.set("cursor", e);
  return (
    '<div class="row mt"><a class="btn" href="' +
    esc(t.pathname + t.search) +
    '">Следующая страница ' +
    icon("chevron") +
    "</a></div>"
  );
}
export function markdown(e = "") {
  return esc(e)
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
    .replace(/_([^_\n]+)_/g, "<em>$1</em>");
}
export function bindReport(e, t, s) {
  e.actions.reportContent = () =>
    e.modal(
      "Сообщить о материале",
      '<form data-form="contentReport" class="form-grid"><label class="field">Что нужно проверить?<textarea name="reason" required maxlength="500" placeholder="Например, работа опубликована без разрешения автора"></textarea></label><button class="btn primary" type="submit">Отправить оператору</button></form>'
    );
  e.actions["form:contentReport"] = async (a) => {
    const o = await e.api("/reports", {
      method: "POST",
      body: { targetType: t, targetId: s, reason: a.get("reason") },
    });
    e.closeModal();
    e.toast(o.message);
  };
}
export const btn = (e, t, s = "", a = "") =>
  `<button class="btn ${a}" data-action="${esc(t)}">${s ? icon(s) : ""}${e}</button>`;
export function empty(e, t, s = "book", a = "", n = "") {
  return `<div class="empty ${n}"><div class="icon-box">${icon(s)}</div><h3>${esc(e)}</h3>${t ? `<p>${esc(t)}</p>` : ""}${a}</div>`;
}
export function blocked(e = "Данные БАРС") {
  return empty(
    `${e} пока не подключены`,
    "Этот раздел ещё не подключён.",
    "shield",
    '<a class="btn" href="https://bars.mpei.ru/BARS_Web" target="_blank" rel="noreferrer">Открыть БАРС ' +
      icon("external") +
      "</a>"
  );
}
export function heading(e, t = "", s = "") {
  return `<div class="page-heading"><div><h1>${esc(e)}</h1>${t ? `<p>${esc(t)}</p>` : ""}</div>${s ? `<div class="page-actions">${s}</div>` : ""}</div>`;
}
export function freshness(e, t = false) {
  return `<div class="source-note">${icon(t ? "wifi" : "refresh")}<span>${t ? "Офлайн · " : ""}${e?.details?.stale ? "Последняя сохранённая версия · " : ""}${esc(e?.source || "Источник не подключён")}${e?.observedAt ? ` · Получено ${esc(formatDate(e.observedAt, { hour: "2-digit", minute: "2-digit" }))}` : ""}</span></div>`;
}
export function weekStrip(e, t = "day") {
  return `<div class="week-strip">${weekDays(e)
    .map(
      (s) =>
        `<button class="day-btn ${s === e ? "active" : ""} ${s === dayKey() ? "today" : ""}" data-action="${t}" data-value="${s}" aria-label="${esc(formatDate(s, { weekday: "long" }))}" ${s === e ? 'aria-current="date"' : ""}><span>${esc(formatDate(s, { day: void 0, month: void 0, weekday: "short" }))}</span><strong>${s.slice(-2).replace(/^0/, "")}</strong></button>`
    )
    .join("")}</div>`;
}
export function ruzTeacherButton(e, t) {
  return `<button type="button" class="lesson-chip" data-action="ruzTeacher" data-value="${esc(e)}" data-date="${esc(t)}">${icon("person")}<span>${esc(e)}</span>${icon("chevron")}</button>`;
}
export function ruzRoomLink(e) {
  return `<a class="lesson-chip room-chip" href="/map?room=${encodeURIComponent(e)}" title="${esc(e)}">${icon("pin")}<span>${esc(e)}</span>${icon("chevron")}</a>`;
}
export function lessonMaterialsButton(e) {
  const t = e.libraryRef || (/^[a-f0-9-]{36}$/i.test(e.id) ? e.id : "");
  return "cancelled" !== e.status && t
    ? `<button class="lesson-chip" type="button" data-action="lessonMaterials" data-value="${esc(t)}">${icon("library")}Материалы</button>`
    : "";
}
export function lessonTeacherButton(e) {
  return e.teacher_name
    ? `<button type="button" class="lesson-chip" data-action="lessonTeacherDetails" data-value="${esc(e.id)}">${icon("person")}<span>${esc(e.teacher_name)}</span>${icon("chevron")}</button>`
    : "";
}
function j(e) {
  return `<progress class="lesson-progress" max="100" value="0" aria-label="Сколько времени занятия прошло" ${"current" === lessonState(e) ? "" : "hidden"}></progress>`;
}
function k(e) {
  let t;
  return e.map((e) => {
    if ("cancelled" === e.status) return "";
    const s = dateValue(e.start_at);
    let a = "";
    if (t && s > t && dayKey(t) === dayKey(s)) {
      const s = time(t.toISOString()),
        o = time(e.start_at);
      a = `<div class="lesson-break">${"12:45" === s && "13:45" === o ? "Обед" : "Перерыв"} · ${s}–${o}</div>`;
    }
    const o = dateValue(e.end_at);
    (!t || o > t) && (t = o);
    return a;
  });
}
export function lessonsHtml(e, t = "", s = true, a = false) {
  if (!e.length) return empty("Пар нет", "", "sun");
  const n = k(e);
  return `<div class="lesson-list">${e
    .map((e, t) => {
      const r = lessonState(e),
        c =
          s && e.subject_id
            ? `<a class="lesson-title" href="/subjects/${esc(e.subject_id)}">${esc(e.subject_title)}</a>`
            : `<h3 class="lesson-title">${esc(e.subject_title)}</h3>`,
        u =
          s && e.teacher_id
            ? `<a href="/teachers/${esc(e.teacher_id)}">${icon("person")}${esc(e.teacher_name)}</a>`
            : e.teacher_name
              ? s && "ruz" === e.source
                ? ruzTeacherButton(e.teacher_name, dayKey(dateValue(e.start_at)))
                : `<span>${icon("person")}${esc(e.teacher_name)}</span>`
              : "",
        p =
          s && e.room_id
            ? `<a class="room-chip" href="/rooms/${esc(e.room_id)}" title="${esc(e.official_room_code)}">${icon("pin")}<span>${esc(e.official_room_code)}</span></a>`
            : e.official_room_code
              ? s && "ruz" === e.source
                ? ruzRoomLink(e.official_room_code)
                : `<span class="room-chip" title="${esc(e.official_room_code)}">${icon("pin")}<span>${esc(e.official_room_code)}</span></span>`
              : "",
        $ = e.subgroup_name || (e.subgroup_id ? "Подгруппа" : ""),
        m =
          "ruz" === e.source
            ? { lessonId: e.id, lessonDate: dayKey(dateValue(e.start_at)) }
            : { meetingId: e.id },
        b = new URLSearchParams({ ...m, lessonTitle: e.subject_title }),
        h =
          "current" === r
            ? '<span class="badge accent"><span class="status-dot"></span>Сейчас идёт</span>'
            : "past" === r
              ? `<span class="badge">${icon("check")}Завершено</span>`
              : "cancelled" === r
                ? '<span class="badge amber">Отменено источником</span>'
                : "";
      return `${n[t]}<article class="lesson ${r}" data-lesson-color="${lessonColorType(e.class_type)}" data-lesson="${esc(e.id)}" ${a ? `data-lesson-card="${esc(e.id)}"` : ""}>\n        <div class="lesson-time">${esc(time(e.start_at))}<span>${esc(time(e.end_at))}</span></div>\n        <div class="lesson-content">\n          ${a ? j(e) : ""}\n          <div class="lesson-top"><span class="lesson-label ${"Лабораторная" === e.class_type ? "lab" : ""}">${esc(e.class_type || "Занятие")}${$ ? ` · ${esc($)}` : ""}</span>${a && "cancelled" !== r ? "" : h}</div>\n          ${a ? `<div class="lesson-title-row"><button class="lesson-title" type="button" data-action="lessonDetails" data-value="${esc(e.id)}">${esc(e.subject_title)}</button>${p}</div><div class="lesson-meta">${s ? lessonTeacherButton(e) + lessonMaterialsButton(e) : u}</div>` : `${c}<div class="lesson-meta">${p}${u}${s ? `<a href="/homework?${esc(b)}">${icon("homework")}ДЗ</a>${drawLessonLink(e)}` : ""}</div>`}\n        </div>\n      </article>`;
    })
    .join("")}</div>`;
}
export function subjectOptions(e, t = "") {
  return `<option value="">Без предмета</option>${t && !e.some((e) => e.id === t) ? `<option selected value="${esc(t)}">Архивный предмет</option>` : ""}${e.map((e) => `<option value="${esc(e.id)}" ${e.id === t ? "selected" : ""}>${esc(e.title)}</option>`).join("")}`;
}
export function formError(e, t) {
  let s = e.querySelector(".error-inline");
  s ||
    ((s = document.createElement("p")),
    (s.className = "error-inline"),
    s.setAttribute("role", "alert"),
    e.append(s));
  s.textContent = t.message + (t.correlationId ? ` · Код: ${t.correlationId}` : "");
}
export async function safeSubjects(e) {
  try {
    return (await e("/subjects")).items;
  } catch (e) {
    if (403 === e.status || "BLOCKED_EXTERNAL" === e.code) return [];
    throw e;
  }
}
export function drawLessonLink(e) {
  const t = new URLSearchParams({
    lesson: e.libraryRef || e.id,
    title: e.subject_title,
    subjectTitle: e.subject_title,
    date: dayKey(dateValue(e.start_at)),
    type: e.class_type || "",
    teacher: e.teacher_name || "",
    back: location.pathname + location.search,
  });
  e.subject_id && t.set("subject", e.subject_id);
  const s =
    e.slot ??
    e.lesson_number ??
    ["09:20", "11:10", "13:45", "15:35", "17:20", "18:55", "20:30"].indexOf(time(e.start_at)) + 1;
  Number(s) > 0 && t.set("number", s);
  return `<a class="btn" href="/notes?${esc(t)}">${icon("book")}В блокнот</a>`;
}
