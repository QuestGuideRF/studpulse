import { icon } from "./icons.js?v=115";
import { empty, esc, heading } from "./ui.js?v=116";
import { preciseScore } from "./time.js?v=112";
import { avatarHtml } from "./profile-photo.js?v=130";
import { renderAbsenceBars, ratingTabs } from "./pages-statistics.js?v=131";
const T = new Intl.NumberFormat("ru", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  L = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 }),
  S = (t) => (null == t ? "—" : T.format(t)),
  v = (t) => (null == t ? "—" : preciseScore(t).replace(".", ",")),
  p = (t) => (null == t ? "—" : "№ " + Number(t)),
  h = (t) => ({ 1: "place-gold", 2: "place-silver", 3: "place-bronze" })[t] ?? "",
  k = (t) => (t >= 1 && t <= 3 ? ' data-podium="' + t + '"' : ""),
  G = /^[a-f0-9-]{36}$/i,
  U = /^[a-f0-9]{64}$/;
function g(t, a) {
  const n = new URLSearchParams({ view: "group" });
  t && n.set("student", t);
  a && n.set("subject", a);
  return "/rating?" + n;
}
function y(t) {
  return `<a class="btn rating-back" href="${esc(g(t))}">${icon("left")}${t ? "К карточке студента" : "К рейтингу группы"}</a>`;
}
async function w(t, a) {
  const n = await t.api(a),
    e = "/rating/group" === a ? n.items?.[0] : a.startsWith("/rating/group/students/") ? n : null,
    s = e && !Object.hasOwn(e, "averageSource");
  return !n.group || (n.reportStatus && !s) ? n : t.api(a, { revalidate: true });
}
const j = {
  pending: "Оценки группы ещё не синхронизированы.",
  auth: "Подключение ответственного требует повторного входа в БАРС.",
  no_source: "БАРС не подтвердил доступ старосты или заместителя к ведомости.",
  format: "Не удалось разобрать ведомость БАРС.",
  unavailable: "БАРС сейчас недоступен. Синхронизация повторится автоматически.",
  partial: "Получена неполная ведомость.",
  stale: "Показана последняя сохранённая ведомость.",
  empty: "В подтверждённой ведомости нет оценок.",
};
function d(t) {
  if (!t) return "";
  const a = [j[t.state]];
  if (
    (t.hasGrades &&
      ["auth", "no_source", "format", "unavailable", "partial"].includes(t.state) &&
      a.push("Доступны сохранённые оценки."),
    t.reportAt)
  ) {
    const n = new Date(t.reportAt);
    Number.isNaN(n.getTime()) || a.push("Последняя ведомость " + n.toLocaleString("ru-RU"));
  }
  return a.filter(Boolean).join(" ");
}
function R(t) {
  return "ready" === t?.state
    ? "В ведомости нет оценок по этому предмету."
    : "partial" === t?.state
      ? "Оценки по этому предмету пока не подтверждены."
      : (j[t?.state] ?? "Оценки ещё не синхронизированы.");
}
const fallbackAverageLabel = (t) =>
  "bars_report" === t
    ? "Средний балл из ведомости БАРС"
    : "bars_current" === t
      ? "Среднее текущих баллов по дисциплинам из БАРС"
      : "";
function _(t, a, n) {
  return `<div class="group-rating-personal"><div><p class="muted">Средний балл</p>\n        <strong class="group-rating-number">${esc(S(t))}</strong></div>\n        <div><p class="muted">Место в группе</p><strong class="group-rating-number ${h(a)}">${esc(p(a))}</strong></div>\n        <div><p class="muted">Учебный рейтинг</p><strong class="group-rating-number">${esc(v(n))}</strong></div></div>`;
}
function N(t, a) {
  return t.items.length
    ? t.items
        .map(
          (t) =>
            `<a class="group-rating-student" data-rating-student="${esc(t.id)}"${k(t.position)} href="${esc(g(t.id))}">\n        <span class="group-rating-position ${h(t.position)}">${esc(p(t.position))}</span>\n        <span class="group-rating-student-name"><strong title="${esc(t.name || "—")}">${esc(t.name || "—")}</strong>${t.id === a ? '<span class="muted small">Вы</span>' : ""}</span>\n        <span class="group-rating-student-metrics">\n            <span class="group-rating-study"><span>Учебный рейтинг</span> <strong>${esc(v(t.studyRating))}</strong></span>\n            <span class="group-rating-average"${null != t.average && fallbackAverageLabel(t.averageSource) ? ` title="${fallbackAverageLabel(t.averageSource)}"` : ""}><span class="muted">Средний балл</span> <strong>${esc(S(t.average))}</strong></span>\n        </span>\n        <span class="group-rating-open" aria-hidden="true">${icon("chevron")}</span>\n    </a>`
        )
        .join("")
    : empty(t.group ? "Участников пока нет" : "Группа не подтверждена", "", "rating");
}
function x(t) {
  const a = /^(?:К|зач[её]т|зачтено)$/iu.test(String(t).trim()) ? "К" : String(t).trim(),
    n = "" !== a ? Number(a.replace(",", ".")) : NaN,
    e = Number.isFinite(n),
    s = e
      ? n >= 4.5
        ? "good"
        : n >= 3
          ? "pass"
          : "low"
      : "К" === a
        ? "good"
        : /^не\s*зач[её]т$/i.test(a)
          ? "low"
          : "",
    r = e ? L.format(n) : a;
  return `<span class="grade-score group-rating-mark-small ${s}${r.length > 4 ? " grade-score-text" : ""}">${esc(r)}</span>`;
}
function B(t, a, n) {
  const e = n?.length ? n : null == a ? [t] : [a, t],
    [s, ...r] = e,
    i = r.map((t, a) =>
      null == t
        ? '<span class="muted">Результат пересдачи не указан</span>'
        : `<span>${0 === a ? "пересдана на" : "затем на"}</span> ${x(t)}`
    );
  return `<span class="group-rating-attempts">${null == s ? "" : x(s)} ${i.join(" ")}</span>`;
}
function subjectMarks(t) {
  const a = [
    [
      t.examTitle || (/зач[её]т/i.test(t.exam ?? "") ? "Зачёт" : "Промежуточная аттестация"),
      t.exam,
      t.examRetake,
      t.examAttempts,
    ],
    [t.finalTitle || "Итоговая оценка", t.final, t.finalRetake, t.finalAttempts],
    ...(t.assessments ?? []).map((t) => [t.title, t.mark, t.retake, t.attempts]),
  ].filter(([, t, a, n]) => (null != t && "" !== t) || null != a || n?.length);
  return a.length
    ? `<dl class="group-rating-marks">${a.map(([t, a, n, e]) => `<div><dt>${esc(t)}</dt><dd>${B(a, n, e)}</dd></div>`).join("")}</dl>`
    : "";
}
function D(t) {
  const a = t.id,
    n = t.subjects ?? [],
    e = new Set(n.map((t) => t.ratingId)),
    s = [
      ...n,
      ...(t.subjectLinks ?? []).filter((t) => !e.has(t.id)).map((t) => ({ title: t.title, ratingId: t.id })),
    ];
  return s.length
    ? `<div class="group-rating-subjects">${s
        .map((n) => {
          const e = esc(n.title || "—");
          return `<section class="group-rating-subject"><header class="group-rating-subject-head"><h3>${n.ratingId ? `<a class="text-link" href="${esc(g(a, n.ratingId))}">${e} ${icon("chevron")}</a>` : e}</h3>\n            ${null == n.place ? "" : `<span class="group-rating-subject-place ${h(n.place)}">${esc(p(n.place))}</span>`}</header>\n            ${subjectMarks(n) || (n.current != null ? x(n.current) : `<p class="muted small">${esc(R(t.reportStatus))}</p>`)}</section>`;
        })
        .join("")}</div>`
    : `<p class="muted">${esc(R(t.reportStatus))}</p>`;
}
const M = new Intl.PluralRules("ru"),
  E = new Intl.NumberFormat("ru", { maximumFractionDigits: 1 }),
  O = { one: "пара", few: "пары", many: "пар", other: "пары" };
function b(t, a, n = "") {
  const e = a ? t / 2 : t;
  return `${t}${n} (${E.format(e)} ${O[M.select(e)]})`;
}
function q(t) {
  if (null == t?.total) return '<p class="muted">Пропуски пока не загружены из БАРС.</p>';
  if (0 === t.total) return `<p class="group-rating-no-absences">${icon("check")} Пропусков нет</p>`;
  const a = "hours" === t.unit,
    n = a ? " ч" : "",
    e = `<p class="row group-rating-absence-total">${a ? "Пропущено часов" : "Всего пропусков"} <strong>${esc(b(t.total, a))}</strong></p>`;
  if (!Number.isInteger(t.excused)) return `${e}<p class="muted">БАРС пока не указал причины пропусков.</p>`;
  const s =
      t.excused > 0 ? `<p class="muted small">По уважительной причине — ${esc(b(t.excused, a, n))}</p>` : "",
    r = t.unclassified || 0,
    o = Math.max(0, t.total - t.excused - r);
  if (0 === o)
    return (
      e +
      s +
      (r
        ? '<p class="muted">Пропуски без уважительной причины пока не подтверждены.</p>'
        : `<p class="group-rating-no-absences">${icon("check")} Пропусков без уважительной причины нет</p>`)
    );
  const c = renderAbsenceBars(t.subjects || [], "unexcused", (t) => b(t, a, n));
  return `${e}${s}<p class="row group-rating-absence-total">Без уважительной причины <strong>${esc(b(o, a, n))}</strong></p>${c || '<p class="muted small">Разбивка по предметам пока недоступна.</p>'}`;
}
async function H(t, a) {
  const n = y();
  try {
    const e = await w(t, "/rating/group/students/" + encodeURIComponent(a)),
      s = 1 === e.position ? icon("podiumWings", "podium-symbol") : "";
    return `${ratingTabs("group")}<div class="stack group-rating-layout"><div>${n}</div>\n            <section class="card card-pad stack group-rating-profile"${k(e.position)}>\n                <div class="group-rating-portrait">${s}${avatarHtml(e.id || a, e.name, e.avatarVersion, "large")}</div>\n                <h1>${esc(e.name || "—")}</h1>${_(e.average, e.position, e.studyRating)}\n                ${fallbackAverageLabel(e.averageSource) ? `<p class="muted small">${fallbackAverageLabel(e.averageSource)}</p>` : ""}\n            </section>\n            <section class="card card-pad stack group-rating-attendance"><h2>Пропуски</h2>${q(e.attendance)}</section>\n            <section class="card card-pad stack"><h2>Предметы и оценки</h2>\n                <p class="muted small">${esc(d(e.reportStatus))}</p>${D(e)}</section>\n        </div>`;
  } catch (t) {
    if ("GROUP_RATING_CARD" !== t.code) throw t;
    return (
      ratingTabs("group") +
      heading("Рейтинг группы", "", n) +
      `<section class="card">${empty("Карточка недоступна", "", "rating")}</section>`
    );
  }
}
function J(t, a, n) {
  const e = (t.grades ?? []).map(subjectMarks).join("");
  return `<li class="group-rating-subject-row ${a ? "is-selected" : ""}" ${a ? 'aria-current="true"' : ""}>\n        <div class="group-rating-subject-summary">\n            <span class="group-rating-position ${h(t.position)}">${esc(p(t.position))}</span>\n            <strong>${esc(t.name || "—")}</strong>\n            <strong class="group-rating-current" title="Балл по дисциплине">${esc(v(t.score))}</strong>\n        </div>\n        ${e ? `<details ${a ? "open" : ""}><summary>Оценки</summary>${e}</details>` : t.score == null ? `<p class="muted small">${esc(R(n))}</p>` : ""}\n    </li>`;
}
async function W(t, a, n) {
  try {
    const e = await w(t, "/rating/group/subject?" + new URLSearchParams({ subject: a })),
      s = e.items.find((t) => t.id === n),
      r = y(s?.id),
      o = e.subjects ?? [];
    o.length > 1 &&
      (t.onChange = (a) => {
        if ("rating-subject" === a.target.id && U.test(a.target.value))
          return t.navigate(g(s?.id, a.target.value));
      });
    const c = s ? `${s.name} · ${null == s.position ? "Место пока не определено" : p(s.position)}` : "";
    return (
      ratingTabs("group") +
      heading(e.subject.title, e.group, r) +
      `\n            <div class="stack group-rating-layout"><section class="card card-pad stack">\n            ${o.length > 1 ? `<div class="field"><label for="rating-subject">Предмет</label><select id="rating-subject">${o.map((t) => `<option value="${esc(t.id)}" ${t.id === a ? "selected" : ""}>${esc(t.title)}</option>`).join("")}</select></div>` : ""}\n            ${c ? `<p class="group-rating-selected-context">${esc(c)}</p>` : ""}\n            <p class="muted small">${esc(d(e.reportStatus))}</p>\n            ${e.items.length ? `<ol class="group-rating-subject-rows" aria-label="Рейтинг группы по предмету">${e.items.map((t) => J(t, t.id === s?.id, e.reportStatus)).join("")}</ol>` : empty("Участников пока нет", "", "rating")}\n            </section></div>`
    );
  } catch (t) {
    if (!["GROUP_RATING_SUBJECT", "GROUP_RATING_SUBJECT_ID"].includes(t.code)) throw t;
    return (
      ratingTabs("group") +
      heading("Рейтинг по предмету", "", y(n)) +
      `<section class="card">${empty("Рейтинг по предмету недоступен", "", "rating")}</section>`
    );
  }
}
function z(t, a, n) {
  const e = document.createElement("template");
  e.innerHTML = N(a, n);
  const s = new Map(Array.from(t.children, (t) => [t.dataset.ratingStudent ?? "", t])),
    r = Array.from(e.content.children, (t) => {
      const a = s.get(t.dataset.ratingStudent ?? "");
      return a?.isEqualNode(t) ? a : t;
    });
  for (
    r.forEach((a, n) => {
      t.children[n] !== a && t.insertBefore(a, t.children[n] ?? null);
    });
    t.children.length > r.length;

  )
    t.lastElementChild.remove();
}
export async function renderGroupRating(t, a) {
  const n = G.test(a.get("student") ?? "") ? a.get("student") : null,
    e = a.get("subject");
  if (null !== e) return W(t, e, n);
  if (n) return H(t, n);
  let s = await w(t, "/rating/group");
  const r = t.state.user,
    o = s.items.find((t) => t.id === r.id),
    c = s.group && ["headman", "deputy"].includes(r.journal?.role);
  t.actions.refreshRatingReport = async () => {
    const a = document.querySelector("[data-rating-report-status]");
    a.textContent = "Получаем ведомость из БАРС…";
    try {
      const n = await t.api("/rating/group/report", { method: "POST", body: { force: true }, timeout: 55e3 });
      if (!a.isConnected) return;
      s = n.board;
      z(document.querySelector("[data-rating-board]"), s, r.id);
      a.textContent = [d(s.reportStatus), n.warning].filter(Boolean).join(" ");
    } catch (t) {
      a.isConnected && (a.textContent = [t.message, d(s.reportStatus)].filter(Boolean).join(" "));
    }
  };
  return (
    ratingTabs("group") +
    heading("Рейтинг группы", s.group ?? "") +
    `<div class="stack group-rating-layout">\n        ${o ? `<div><a class="btn" href="${esc(g(o.id))}">Моя карточка</a></div>` : ""}\n        ${s.group ? `<section class="card card-pad group-rating-own-card">\n            ${c ? `<button class="btn" type="button" data-action="refreshRatingReport" data-online-only>${icon("refresh")} Обновить ведомость</button>` : ""}\n            <p class="muted small" data-rating-report-status role="status">${esc(d(s.reportStatus))}</p>\n        </section>` : ""}\n        <section class="card card-pad stack"><h2>Участники группы</h2><div class="stack" data-rating-board>${N(s, r.id)}</div></section>\n    </div>`
  );
}
