import { autoButton, bindExamAuto } from "./grade-auto.js?v=129";
import { icon } from "./icons.js?v=115";
import { empty, esc, freshness, heading, ruzTeacherButton } from "./ui.js?v=116";
import { renderBarsBlocks } from "./bars-blocks.js?v=4";
import { formatDate, time, dayKey } from "./time.js?v=112";
const j = ["Экзамен", "Зачёт с оценкой", "Зачёт без оценки", "Защита КП/КР"],
  C = (e) => (/^зач[её]т\s+без\s+оценки$/iu.test(e) ? "Зачёт по совокупности" : e);
function y(e) {
  const s = String(e ?? "").trim();
  if (!s || /^(?:[—–−-]+|pending|ungraded|нет оценки|не выставлен[ао]?|не оцен[её]н[ао]?|ожидается)$/iu.test(s))
    return "";
  if (/^(?:К|зач[её]т|зачтено)$/iu.test(s)) return "К";
  const t = /^(-?\d+)(?:[.,](\d+))?$/.exec(s);
  if (!t) return s;
  const a = (t[2] || "").replace(/0+$/, "");
  return a ? `${t[1]},${a}` : t[1];
}
function w(e, s = false, t = 5) {
  const a = y(e),
    r = a ? Number(a.replace(",", ".")) : NaN;
  if ("К" === a) return credit;
  let n = "neutral";
  a && Number.isFinite(r) && r >= 0 && r <= 5 && (n = r >= 4.5 ? "good" : r >= 3 ? "pass" : "low");
  const o = Number(t),
    i = /^\d+(?:,\d+)?$/.test(a) && Number.isFinite(o) && o > 0 && r <= o ? r / o : null,
    c = null === i ? "unscaled" : U(i),
    l = null === i ? 0 : Math.round(1e3 * i) / 10,
    d =
      null !== i && a.length <= 5 && globalThis.document?.documentElement.hasAttribute("data-neon")
        ? `<svg class="grade-score-ring" viewBox="0 0 48 48" aria-hidden="true" focusable="false">\n        <circle class="grade-score-track" cx="24" cy="24" r="22"></circle>\n        ${l > 0 ? `<circle class="grade-score-fill" cx="24" cy="24" r="22" pathLength="100" stroke-dasharray="${l} 100" transform="rotate(-90 24 24)"></circle>` : ""}\n      </svg>`
        : "";
  return `<span class="grade-score ${n}${s ? " grade-score-large" : ""}${a.length > 4 ? " grade-score-text" : ""}"${a ? ` data-graded="${c}"` : ""} aria-label="${esc(a ? `Балл ${a}` : "Балла пока нет")}">${d}<span>${esc(a || "—")}</span></span>`;
}
function k(e) {
  if (e.kind) return e.kind;
  const s = e.assessment_title || "";
  return /^(?:Баллы?\s+текущего|Текущий\s+балл)/iu.test(s)
    ? "current"
    : /^Итоговая оценка/iu.test(s)
      ? "final"
      : /^(Оценка ПА|Промежуточная аттестация)/iu.test(s)
        ? "exam"
        : /^Контрольная неделя(?:\s|$)/iu.test(s)
          ? "control_week"
          : "assessment";
}
function validDate(e) {
  if (!e) return false;
  const s = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(e),
    t = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}.*)?$/.exec(e);
  if (!s && !t) return false;
  let a = Number(s ? s[3] : t[1]);
  2 === s?.[3].length && (a += a < 70 ? 2e3 : 1900);
  const r = Number((s || t)[2]),
    n = Number(s ? s[1] : t[3]),
    o = new Date(Date.UTC(a, r - 1, n));
  return o.getUTCFullYear() === a && o.getUTCMonth() === r - 1 && o.getUTCDate() === n;
}
function B(e) {
  const s = String(e ?? "").trim(),
    t = /^(-?\d+(?:[.,]\d+)?|К|зач[её]т|зачтено)(?:\s*\(\s*|\s+)(\d{1,2}\.\d{1,2}\.\d{2,4})\s*\)?$/iu.exec(s);
  return { score: y(t?.[1] ?? s), date: validDate(t?.[2]) ? t[2] : null };
}
const parsedScore = Symbol("parsedScore");
function O(e) {
  if (e[parsedScore]) return e[parsedScore];
  if (
    "recorded" === e.grade_state &&
    false !== e.graded &&
    !e.control_event?.cancelled &&
    null == e.source_score &&
    null != e.display_score
  )
    return { score: y(e.display_score), previous: [] };
  const s = String(e.source_score ?? e.display_score ?? e.raw_score ?? ""),
    [t, ...a] = s.split(/\s*(?:пересдан[ао]?|пересдача)\s*:\s*/iu),
    r = B(a.length ? t : (e.display_score ?? e.raw_score ?? t)),
    n = k(e),
    o = e.grade_state,
    i = a.map(B).filter((e) => e.score),
    c = { score: "", previous: i };
  if (false === e.graded || e.control_event?.cancelled || "pending" === o) return c;
  if ("credit" === o || ("missing" === o && "К" === B(t).score)) return { ...r, score: "К", previous: i };
  if ("missing" === o) return c;
  const l = !(
      null == e.source_score ||
      "graded" in e ||
      "assessment" !== n ||
      e.week ||
      e.week_start ||
      e.week_end ||
      e.control_event?.number
    ),
    d =
      ("assessment" === n || "control_week" === n) &&
      /^0+(?:[.,]0+)?$/.test(r.score) &&
      ("recorded" !== o || l) &&
      !validDate(e.marked_at) &&
      !validDate(e.marked_time) &&
      true !== e.graded &&
      !r.date &&
      !B(t).date;
  return "unconfirmed" === o || d ? { ...c, uncertain: true } : { ...r, previous: i };
}
function activePeriod(e, s, t) {
  if (e.control_closed || e.closed || e.control_event?.cancelled || e.control_event?.completed) return false;
  const a = e.week_start ?? s?.[0],
    r = e.week_end ?? s?.[1];
  return !!a && !!r && a <= t && t <= r;
}
const weekKey = (e) =>
  JSON.stringify([e.course_id || e.subject_id || e.subject_title, null == e.week ? null : String(e.week)]);
export function gradeRows(e, s = {}, t = dayKey()) {
  const a = new Map();
  for (const s of e) {
    if ("control_week" !== k(s) || !s.week || !(s.week_start || s.week_end || s.control_closed)) continue;
    const e = weekKey(s),
      t = s.control_closed ? null : [s.week_start, s.week_end],
      r = a.get(e);
    a.has(e) ? (r && t && r[0] === t[0] && r[1] === t[1]) || a.set(e, null) : a.set(e, t);
  }
  return e.map((e) => {
    const r = weekKey(e),
      n = a.has(r) ? a.get(r) : s[e.week],
      o = ["assessment", "control_week"].includes(k(e));
    return { ...e, pendingControl: o && activePeriod(e, n, t) };
  });
}
const credit = '<span class="grade-score good" role="img" title="Зачёт" aria-label="Зачёт">К</span>';
export function assessmentScore(e, s = O(e)) {
  const t = w(s.score, false, e.max_score ?? 5);
  return s.uncertain
    ? '<span title="Ноль без подтверждения БАРС не учтён">' + t + "</span>"
    : !s.score && e.pendingControl
      ? '<span title="Оценка ожидается">' + t + "</span>"
      : t;
}
export function assessmentMean(e) {
  const s = [];
  for (const t of e) {
    if ("assessment" !== k(t)) continue;
    const e = _(t);
    if (!/^\d+(?:,\d+)?$/.test(e)) continue;
    const a = Number(e.replace(",", "."));
    Number.isFinite(a) && s.push(a);
  }
  return s.length ? s.sort((e, s) => e - s).reduce((e, s) => e + s, 0) / s.length : null;
}
const _ = (e) => O(e).score,
  P = (e) => /^(?:0|2)$/.test(y(e));
function N(e) {
  return ["exam", "graded", "credit", "coursework"][j.indexOf(e.assessment_type)] || "other";
}
const meanFormat = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
function formattedAssessmentMean(e) {
  return null === e.mean ? null : meanFormat.format(e.mean);
}
function K(e, ctx, grades) {
  const s = formattedAssessmentMean(e),
    t = [
      e.due_date && `сдать до ${formatDate(e.due_date, { day: "2-digit", month: "2-digit", year: "numeric" })}`,
      e.credits && `${e.credits} з.е.`,
    ].filter(Boolean),
    a = e.rows
      .map((e) => {
        const s = O(e);
        return `\n    <li class="grade-assessment">\n      <div><strong>${esc(e.assessment_title)}</strong><p>${esc(
          (function (e, s) {
            const t = [];
            if (e.week) {
              if ((t.push(`${e.week}-я неделя`), e.week_start && e.week_end)) {
                const s = (e) => `${e.slice(8, 10)}.${e.slice(5, 7)}`;
                t.push(`${s(e.week_start)}–${s(e.week_end)}`);
              }
            } else if (e.source_maximum && null == e.max_score) {
              const s = /^(\d+)\s*\((\d\d\.\d\d)\.\d{2,4}\s*[-–—]\s*(\d\d\.\d\d)\.\d{2,4}\)$/.exec(
                e.source_maximum
              );
              s ? t.push(`${s[1]}-я неделя`, `${s[2]}–${s[3]}`) : t.push(e.source_maximum);
            }
            s.uncertain && t.push("Ноль без подтверждения БАРС не учтён");
            const a = e.source_weight || e.weight;
            null != a && "" !== String(a).trim() && t.push(`вес ${a}${String(a).includes("%") ? "" : "%"}`);
            null != e.max_score && t.push(`максимум ${y(e.max_score)}`);
            const r = s.date || (e.marked_at && formatDate(e.marked_at, { day: "2-digit", month: "2-digit" }));
            r && t.push(`выставлено ${r}`);
            return t.join(" · ");
          })(e, s)
        )}</p></div>\n      <div class="grade-assessment-score">${assessmentScore(e, s)}${s.previous.map(({ score: e, date: s }) => `<small>Пересдана: ${esc(e)}${s ? ` · ${esc(s)}` : ""}</small>`).join("")}</div>\n    </li>`;
      })
      .join(""),
    r = [
      ["Текущий балл БАРС", e.current_score],
      ["Оценка ПА", e.exam_score],
      ["Итоговая оценка", e.final_score],
    ];
  return `<div class="grade-detail grade-type-${N(e)}">\n    <div class="grade-detail-overview">\n      <div>\n        ${e.assessment_type ? `<span class="grade-type-label">${esc(C(e.assessment_type))}</span>` : ""}\n        ${e.teacher ? `<div class="mt-sm">${ruzTeacherButton(e.teacher, "")}</div>` : ""}\n        ${t.length ? `<p class="muted">${esc(t.join(" · "))}</p>` : ""}\n      </div>\n      <div class="grade-detail-score">${w(s, true)}</div>\n    </div>\n    ${"coursework" !== N(e) ? autoButton(e, ctx, grades) : ""}\n    <h3>Контрольные мероприятия</h3>\n    ${a ? `<ul class="grade-assessments">${a}</ul>` : '<p class="muted">БАРС пока не прислал мероприятия по этому предмету.</p>'}\n    ${r.map(([e, s]) => `<div class="grade-assessment"><strong>${esc(e)}</strong>${w(s)}</div>`).join("")}\n  </div>`;
}
export function renderGradeBook(e, s, t = "Оценки", a = null) {
  const r = (function (e) {
      const s = new Map(
          (e.details?.subjects || []).map((e) => [e.id || e.title, { ...e, id: e.id || e.title, rows: [] }])
        ),
        t = e.items || [],
        r = t.some((e) => e.assessment_id) ? new Map(t.map((e, s) => [e.assessment_id || s, e])).values() : t,
        n = a ? new Set([a]) : null;
      if (n) {
        for (const e of s.values()) e.subject_id === a && n.add(e.id);
        for (const e of t) e.subject_id === a && n.add(e.course_id || e.subject_id);
      }
      for (const e of r) {
        const t = e.course_id || e.subject_id || e.subject_title;
        if (n && !n.has(t)) continue;
        s.has(t) || s.set(t, { id: t, title: e.subject_title, rows: [] });
        const a = s.get(t),
          r = k(e);
        if ((e.subject_id && (a.subject_id = e.subject_id), "assessment" === r || "control_week" === r))
          a.rows.push({ ...e, [parsedScore]: O(e) });
        else {
          const s = _(e);
          ["current", "exam", "final"].includes(r) && (a[r + "_score"] = s || null);
        }
      }
      if (n) for (const e of s.keys()) n.has(e) || s.delete(e);
      for (const e of s.values()) e.mean = assessmentMean(e.rows);
      return [...s.values()].sort((e, s) => {
        const t = (e) => {
          const s = j.indexOf(e.assessment_type);
          return -1 === s ? j.length : s;
        };
        return t(e) - t(s) || e.title.localeCompare(s.title, "ru");
      });
    })(s).filter((e) => !a || e.id === a || e.subject_id === a),
    n = new Map(r.map((e) => [e.id, e])),
    o = s.details?.controlWeeks;
  bindExamAuto(e, s, n);
  let i;
  if (
    ((e.actions.openGradeCourse = (button) => {
      const t = n.get(button.dataset.value);
      t && e.modal(t.title, K({ ...t, rows: gradeRows(t.rows, o) }, e, s));
    }),
    (e.actions.gradeAuto = async (s) => {
      const t = n.get(s.dataset.value);
      if (!t) return;
      const a = t.rows
        .filter((e) => "assessment" === k(e))
        .map((e) => ({
          title: e.assessment_title,
          weight:
            e.weight ??
            String(e.source_weight ?? "")
              .replace(/%$/, "")
              .replace(",", "."),
          score: _(e) || null,
          maximum: e.max_score,
        }));
      e.modal("А что с автоматом?", '<p class="muted" data-grade-plan>Загрузка пропусков…</p>');
      const r = document.querySelector("[data-grade-plan]"),
        [{ renderGradePlan: o }, c] = await Promise.all([
          import("./grade-plan.js?v=118"),
          i ||
            e
              .api("/attendance")
              .then((e) => e.details?.attendance)
              .catch(() => null),
        ]);
      i = c;
      r?.isConnected && r.closest("dialog")?.open && e.modal("А что с автоматом?", o(t, a, i));
    }),
    (e.actions.refreshGrades = async () => {
      const s = e.state?.cacheOwner,
        t = e.state?.user?.id,
        a = () => s === e.state?.cacheOwner && t === e.state?.user?.id && false !== e.isCurrent?.(),
        r = await e.api("/sync/refresh", { method: "POST", body: { view: "cards" } });
      if (!a()) return;
      if ("connected" !== r.status) return e.toast(r.message);
      const n =
        r.grades ??
        (await e.api("/grades", {
          revalidate: true,
          onCachedFallback: () => {
            throw new Error("Не удалось получить обновлённую ведомость. Повторите загрузку страницы.");
          },
        }));
      if (a()) {
        if (n.details?.stale) return e.toast("БАРС вернул сохранённую копию ведомости.");
        await e.refresh({ statistics: { resource: "grades", data: n } });
        e.toast(r.message);
      }
    }),
    a)
  )
    return r.length
      ? r.map((course) => K({ ...course, rows: gradeRows(course.rows, o) }, e, s)).join("")
      : empty("Оценок пока нет", "Отсутствие балла не означает ноль.", "grades");
  const c = s.details?.semester || "",
    l = [
      s.details?.stale ? "Сохранённая ведомость" : "",
      s.observedAt
        ? formatDate(s.observedAt, { day: "2-digit", month: "2-digit" }) + " в " + time(s.observedAt)
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
    d = heading(
      t,
      [c, l].filter(Boolean).join(" · "),
      `<button class="icon-btn" data-action="refreshGrades" aria-label="Обновить оценки">${icon("refresh")}</button>`
    );
  if (!r.length) return d + `<section class="card">${empty("Оценок пока нет", "", "grades")}</section>`;
  const u = r
    .flatMap((e) => {
      const s = e.rows
        .filter((e) => "assessment" === k(e) && P(_(e)))
        .map((e) => ({ title: e.assessment_title, score: _(e) }));
      P(e.final_score) && s.push({ title: "Итоговая оценка", score: e.final_score });
      !y(e.final_score) && P(e.exam_score) && s.push({ title: "Оценка ПА", score: e.exam_score });
      return s.map(
        ({ title: s, score: t }) =>
          `<button type="button" class="grade-retake-link" data-action="openGradeCourse" data-value="${esc(e.id)}">${w(t)}<span><strong>${esc(e.title)}</strong><small>${esc(s)}</small></span>${icon("chevron")}</button>`
      );
    })
    .join("");
  return `${d}${u ? `<section class="card card-pad grade-retakes mb"><h2>Нужно пересдать</h2>${u}</section>` : ""}<section class="grade-book" aria-label="Оценки по предметам">${r
    .map((e) => {
      const s = formattedAssessmentMean(e),
        t = C(e.assessment_type) || `${e.rows.filter((e) => "assessment" === k(e)).length} КМ`;
      return `<button class="grade-subject grade-type-${N(e)}" data-action="openGradeCourse" data-value="${esc(e.id)}">\n      <span class="grade-subject-text"><strong>${esc(e.title)}</strong><span class="grade-type-label">${esc(t)}</span></span>\n      ${w(s)}\n      ${icon("chevron")}\n    </button>`;
    })
    .join("")}</section>`;
}
const R = {
  profile: "person",
  grades: "grades",
  summary: "grid",
  statements: "file",
  attendance: "attendance",
  assignments: "homework",
  reports: "file",
  attestations: "check",
  gia: "shield",
  diploma: "grades",
  "record-book": "book",
  events: "schedule",
  orders: "file",
  scholarships: "heart",
  thanks: "heart",
  additional: "library",
  surveys: "notes",
  "rating-study": "grades",
  "rating-research": "search",
  "rating-public": "person",
  "rating-culture": "heart",
  "rating-sports": "bolt",
  "rating-discipline": "shield",
  "rating-calculation": "grid",
};
function U(e) {
  return e >= 0.9 ? "good" : e >= 0.7 ? "mid" : e >= 0.6 ? "pass" : "low";
}
const E = new Map([
  ["введение в профессиональную деятельность", "ВПД"],
  ["высшая математика", "ВМ"],
  ["инженерная и компьютерная графика", "ИКГ"],
  ["физическая культура и спорт", "Физическая культура"],
  ["основы российской государственности", "ОРГ"],
  ["основы фундаментальных знаний", "ОФЗ"],
]);
function A(e) {
  return e
    .replace(/получить\s+оценку\s+ПА/giu, "")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(
      /(?:\s*[-–—,:;]\s*|\s+)(?:\(?\s*(?:дифференцированный\s+зач[её]т|диф{1,2}\.?\s*зач[её]т|зач[её]т\s+с\s+оценкой|зач[её]т|экзамен|промежуточная\s+аттестация|курсовая\s+работа|курсовой\s+проект|ПА)\s*\)?)\s*$/iu,
      ""
    )
    .replace(/\s*\(\s*(?:зач[её]т|экзамен|диф{1,2}\.?\s*зач[её]т|зач[её]т\s+с\s+оценкой|ПА)\s*\)\s*$/iu, "")
    .trim();
}
function J(e) {
  const s = E.get(e.toLocaleLowerCase("ru")) ?? e;
  return s === e
    ? esc(e)
    : '<span class="summary-name-full">' +
        esc(e) +
        '</span><span class="summary-name-short">' +
        esc(s) +
        "</span>";
}
function summaryMark(e, s, t, a) {
  const r = e.text.trim().split(/\s*(?:пересдан[ао]?|пересдача)\s*:\s*/iu)[0],
    n = e.gradeHint || "",
    o = e.graded ?? (/^(?:выставлен[оа]?|оцен[её]н[оа]?|проставлен[оа]?)(?:\s|$)/iu.test(n) || void 0),
    i = /^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)(.*)$/u.exec(r),
    c = i ? i[1] + i[3] : r,
    { score: l } = O({ kind: "assessment", display_score: c, graded: o, marked_at: e.marked_at });
  if (!l) {
    const r = s.period ?? t[s.week];
    return (e.kmMarkers?.length || e.kmNumber || e.week_start) && activePeriod(e, r, a) ? "pending" : "empty";
  }
  if ("К" === l) return "good";
  if (/^не\s*зач[её]т/iu.test(l)) return "low";
  const d =
    /^(?:н\/?а|н\/?я|неявка|не\s+(?:сдан[оа]?|выполнен[оа]?|оцен[её]н[оа]?|аттестован[оа]?)|ожидается)(?:\s|$)/iu;
  if (d.test(l) || d.test(n)) return "neutral";
  if (!/^\d+(?:,\d+)?$/u.test(l)) return "";
  const u = Number(l.replace(",", ".")),
    m = Number(i?.[2].replace(",", ".") ?? e.maximum ?? s.maximum ?? 5);
  return m > 0 && u <= m ? U(u / m) : "neutral";
}
function Q(e, s = {}) {
  const t = dayKey(),
    a = [];
  let r = 0;
  const n = e.map((e, s) => {
    let t = 0;
    return e.map((e) => {
      const n = Math.max(1, Math.min(40, Number(e.colspan) || 1)),
        o = Math.max(1, Math.min(100, Number(e.rowspan) || 1));
      for (; a[t] > s; ) t++;
      const i = t;
      for (; t < i + n; t++) a[t] = s + o;
      r = Math.max(r, t);
      return { ...e, column: i, colspan: n, rowspan: o };
    });
  });
  let o = n.findIndex((e) => {
    const s = e.filter((e) => e.column > 0 && 1 === e.colspan && /^\d{1,2}$/.test(e.text));
    return s.length >= 6 && e.every((e) => e.header || s.includes(e));
  });
  if (o < 0 || r < 8) return "";
  for (let e = 0; e <= o; e++)
    for (const s of n[e]) s.header && e + s.rowspan - 1 > o && (o = Math.min(n.length - 1, e + s.rowspan - 1));
  const i = Array.from({ length: r }, () => ({ grade: false }));
  for (let e = 0; e <= o; e++) {
    const s = n[e].filter((e) => e.column && 1 === e.colspan && /^\d{1,2}$/.test(e.text)).length >= 6;
    for (const t of n[e]) {
      const e = t.text,
        a = /балл|оценк|контрольн.*меропри|\b[КK][МM]\s*[-№]?\s*\d|зач[её]т|экзамен|аттестаци/iu.test(e),
        r =
          /^(?:макс(?:имум|имальн\w*)?\.?|дата|вес|номер|количество|пропуск|(?:учебная\s+)?неделя|з\.?\s*е\.?)(?:\s|$)/iu.test(
            e
          );
      for (let n = t.column; n < t.column + t.colspan; n++) {
        if (!n) continue;
        const o = i[n];
        if (
          (s && /^\d{1,2}$/.test(e) && (o.week = Number(e)),
          t.week_start && t.week_end && (o.period = [t.week_start, t.week_end]),
          r && 1 === t.colspan ? (o.grade = false) : (a || (s && /^\d{1,2}$/.test(e))) && (o.grade = true),
          t.maximum)
        )
          o.maximum = t.maximum;
        else if (!r) {
          const s = /(?:из|макс(?:имум)?\.?)\s*(\d+(?:[.,]\d+)?)/iu.exec(e)?.[1];
          s && (o.maximum = Number(s.replace(",", ".")));
        }
      }
    }
  }
  const c = (e, a) =>
    `<tr>${e
      .map((e) => {
        const r = 0 === e.column && 1 === e.colspan,
          n = a || r || e.header ? "th" : "td",
          { grade: o } = i[e.column],
          c = a || r || e.header || 1 !== e.colspan || !o ? "" : summaryMark(e, i[e.column], s, t),
          l = a ? (e.colspan > 1 ? "colgroup" : "col") : r ? "row" : "";
        return `<${n} ${[l && `scope="${l}"`, r && 'class="summary-subject"', r && !a && `title="${esc(A(e.text))}"`, c && `class="summary-grade ${c}"`].filter(Boolean).join(" ")} colspan="${e.colspan}" rowspan="${e.rowspan}">${"pending" === c ? '<span title="Оценка ожидается">—</span>' : "good" === c && "К" === y(e.text) ? credit : "empty" === c ? '<span aria-label="Оценка отсутствует">—</span>' : r && !a ? J(A(e.text)) : esc(e.text)}</${n}>`;
      })
      .join("")}</tr>`;
  return `<div class="table-wrap summary-scroll summary-scroll--grades" tabindex="0" role="region" aria-label="Оценки по неделям">\n    <table class="data-table bars-table summary-table" data-summary-columns="${r - 1}">\n      <colgroup><col class="summary-subject-col"><col span="${r - 1}"></colgroup>\n      <thead>${n
    .slice(0, o + 1)
    .map((e) => c(e, true))
    .join("")}</thead>\n      <tbody>${n
    .slice(o + 1)
    .map((e) => c(e, false))
    .join("")}</tbody>\n    </table></div>`;
}
export async function barsCabinet(e, s) {
  const t = new URLSearchParams(location.search).get("section"),
    a = (t) => s[t](e, `/bars?section=${encodeURIComponent(t)}`),
    r = e.state.user.barsNavigationReady && Object.hasOwn(s, t),
    [n, o] = await Promise.all([
      e.api("/bars/sections"),
      r
        ? a(t).then(
            (e) => ({ html: e }),
            (e) => ({ error: e })
          )
        : null,
    ]),
    i = n.items.find((e) => e.id === t) || n.items[0],
    c = new Map();
  for (const e of n.items) {
    c.has(e.group) || c.set(e.group, []);
    c.get(e.group).push(e);
  }
  const l = [...c]
    .map(
      ([e, t]) =>
        `\n    <div class="bars-tab-group"><div class="eyebrow">${esc(e)}</div><div class="bars-tab-list">\n      ${t
          .map((e) => {
            const t = `${icon(R[e.id] || "file")}<span>${esc(e.title)}</span>`;
            return e.available || Object.hasOwn(s, e.id)
              ? `<a class="bars-tab${e.id === i.id ? " active" : ""}" href="/bars?section=${encodeURIComponent(e.id)}" ${e.id === i.id ? 'aria-current="page"' : ""}>${t}</a>`
              : `<span class="bars-tab pending" aria-disabled="true">${t}</span>`;
          })
          .join("")}\n    </div></div>`
    )
    .join("");
  let d;
  if (i.available || Object.hasOwn(s, i.id))
    try {
      if (o && t === i.id) {
        if (o.error) throw o.error;
        d = o.html;
      } else if (Object.hasOwn(s, i.id)) d = await a(i.id);
      else {
        const s = await e.api(`/bars/section?section=${encodeURIComponent(i.id)}`);
        if ("surveys" === i.id && s.details?.externalUrl)
          d = `<section class="card card-pad"><a class="btn" href="${esc(s.details.externalUrl)}" target="_blank" rel="noreferrer">Открыть анкеты в БАРС ${icon("external")}</a></section>`;
        else if ("events" === i.id && s.details?.sections) {
          const e = s.details.sections
            .map(
              (e) =>
                `<a class="bars-tab" href="/bars?section=${encodeURIComponent(e.id)}">${icon(R[e.id] || "file")}${esc(e.title)}</a>`
            )
            .join("");
          d = `<section class="card card-pad"><h2>События</h2>${e ? `<div class="bars-tab-list mt">${e}</div>` : '<p class="muted">Для этого профиля нет доступных событий.</p>'}</section>`;
        } else
          d =
            "profile" === i.id
              ? await (async function (e, s) {
                  const { avatarHtml: t, bindProfilePhoto: a } = await import("./profile-photo.js?v=130"),
                    r = s.items[0] || {},
                    n = r.name || e.state.user.displayName || "Профиль",
                    o = s.details?.avatarVersion;
                  a(e, o);
                  const i = [
                    ["Группа", r.group || e.state.user.group?.code],
                    ["Почта МЭИ", r.email],
                    ["Зачётная книжка", r.recordBook],
                    ["Институт", r.institute],
                    ["Кафедра", r.department],
                    ["Уровень образования", r.education],
                    ["Форма обучения", r.studyMode],
                    ["Организация", r.organization],
                  ];
                  return `<section class="card card-pad bars-profile-card">\n    <div class="bars-profile-photo">${t(e.state.user.id, n, o, "large")}\n      <button class="btn" type="button" data-action="editProfilePhoto">${o ? "Изменить фото" : "Загрузить фото"}</button>\n    </div>\n    <div class="bars-profile-info"><h2>${esc(n)}</h2>\n      <div class="row"><a class="btn bars-profile-mail" href="/mail" aria-label="Почта МЭИ">Почта МЭИ <span class="nav-unread-count" data-unread="mail" hidden></span></a></div>\n      <dl class="bars-profile">${i.map(([e, s]) => `<div><dt>${esc(e)}</dt><dd>${esc(s || "—")}</dd></div>`).join("")}</dl>\n      ${freshness(s)}\n    </div>\n  </section>`;
                })(e, s)
              : renderBarsBlocks(
                  s,
                  i.title,
                  "summary" === i.id ? (e) => Q(e, s.details?.controlWeeks) : void 0
                );
      }
    } catch (e) {
      if (401 === e.status) throw e;
      d = `<section class="card">${empty(i.title, e.message, "file")}</section>`;
    }
  else d = `<section class="card">${empty(i.title, "Раздел недоступен для этого профиля.", "file")}</section>`;
  if ("summary" === i.id) {
    const s = e.mounted;
    e.mounted = () => {
      s?.();
      for (const e of document.querySelectorAll(".bars-cabinet [data-summary-columns]"))
        e.style.setProperty("--summary-grades-width", 2.85 * Number(e.dataset.summaryColumns) + "rem");
    };
  }
  const u = e.state.user.universityProfile?.group || e.state.user.group?.code,
    p =
      false === n.details?.navigationReady
        ? '<p class="notice">БАРС пока не ответил. Доступность вкладок уточнится при следующем открытии.</p>'
        : "",
    g = `<nav class="bars-tabs" aria-label="Вкладки БАРС">${l}</nav>`;
  return `<div class="bars-cabinet">${heading("Кабинет БАРС", "profile" === i.id ? "" : u || "Учебные данные", `<a class="btn" href="/schedule">${icon("schedule")}Расписание</a>`)}\n    ${p}${"profile" === i.id ? d + g : g + d}</div>`;
}
