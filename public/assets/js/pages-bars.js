import { autoButton, bindExamAuto } from "./grade-auto.js?v=132";
import { icon } from "./icons.js?v=115";
import { empty, esc, freshness, heading, ruzTeacherButton } from "./ui.js?v=116";
import { renderBarsBlocks } from "./bars-blocks.js?v=4";
import { formatDate, time, dayKey } from "./time.js?v=112";
const assessmentTypes = ["Экзамен", "Зачёт с оценкой", "Зачёт без оценки", "Защита КП/КР"],
  assessmentLabel = (e) => (/^зач[её]т\s+без\s+оценки$/iu.test(e) ? "Зачёт по совокупности" : e);
function normalizeScore(value) {
  const text = String(value ?? "").trim();
  if (
    !text ||
    /^(?:[—–−-]+|pending|ungraded|нет оценки|не выставлен[ао]?|не оцен[её]н[ао]?|ожидается)$/iu.test(text)
  )
    return "";
  if (/^(?:К|зач[её]т|зачтено)$/iu.test(text)) return "К";
  const match = /^(-?\d+)(?:[.,](\d+))?$/.exec(text);
  if (!match) return text;
  const fraction = (match[2] || "").replace(/0+$/, "");
  return fraction ? `${match[1]},${fraction}` : match[1];
}
function scoreHtml(value, compact = false, maximum = 5) {
  const label = normalizeScore(value),
    score = label ? Number(label.replace(",", ".")) : NaN;
  if ("К" === label) return credit;
  let tone = "neutral";
  label &&
    Number.isFinite(score) &&
    score >= 0 &&
    score <= 5 &&
    (tone = score >= 4.5 ? "good" : score >= 3 ? "pass" : "low");
  const limit = Number(maximum),
    i =
      /^\d+(?:,\d+)?$/.test(label) && Number.isFinite(limit) && limit > 0 && score <= limit
        ? score / limit
        : null,
    c = null === i ? "unscaled" : scoreTone(i),
    l = null === i ? 0 : Math.round(1e3 * i) / 10,
    d =
      null !== i && label.length <= 5 && globalThis.document?.documentElement.hasAttribute("data-neon")
        ? `<svg class="grade-score-ring" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
        <circle class="grade-score-track" cx="24" cy="24" r="22"></circle>
        ${l > 0 ? `<circle class="grade-score-fill" cx="24" cy="24" r="22" pathLength="100" stroke-dasharray="${l} 100" transform="rotate(-90 24 24)"></circle>` : ""}
      </svg>`
        : "";
  return `<span class="grade-score ${tone}${compact ? " grade-score-large" : ""}${label.length > 4 ? " grade-score-text" : ""}"${label ? ` data-graded="${c}"` : ""} aria-label="${esc(label ? `Балл ${label}` : "Балла пока нет")}">${d}<span>${esc(label || "—")}</span></span>`;
}
function gradeKind(row) {
  const title = (row.assessment_title || "").trim();
  // В старых снимках срезы могли попадать в общий список КМ.
  if (/^(?:Контрольная\s+неделя|КН)(?=\s|№|[-–—:.]|\d|$)/iu.test(title)) return "control_week";
  if (row.kind && row.kind !== "assessment") return row.kind;
  return /^(?:Баллы?\s+текущего|Текущий\s+балл)/iu.test(title)
    ? "current"
    : /^Итоговая оценка/iu.test(title)
      ? "final"
      : /^(Оценка ПА|Промежуточная аттестация)/iu.test(title)
        ? "exam"
        : "assessment";
}
function validDate(value) {
  if (!value) return false;
  const ruDate = /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(value),
    isoDate = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}.*)?$/.exec(value);
  if (!ruDate && !isoDate) return false;
  let year = Number(ruDate ? ruDate[3] : isoDate[1]);
  2 === ruDate?.[3].length && (year += year < 70 ? 2e3 : 1900);
  const month = Number((ruDate || isoDate)[2]),
    day = Number(ruDate ? ruDate[1] : isoDate[3]),
    date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function parseMark(value) {
  const text = String(value ?? "").trim(),
    match =
      /^(-?\d+(?:[.,]\d+)?|К|зач[её]т|зачтено)(?:\s*\(\s*|\s+)(\d{1,2}\.\d{1,2}\.\d{2,4})\s*\)?$/iu.exec(
        text
      );
  return { score: normalizeScore(match?.[1] ?? text), date: validDate(match?.[2]) ? match[2] : null };
}
const parsedScore = Symbol("parsedScore");
function parseScore(row) {
  if (row[parsedScore]) return row[parsedScore];
  if (
    "recorded" === row.grade_state &&
    false !== row.graded &&
    !row.control_event?.cancelled &&
    null == row.source_score &&
    null != row.display_score
  )
    return { ...parseMark(row.display_score), previous: [] };
  const source = String(row.source_score ?? row.display_score ?? row.raw_score ?? ""),
    [latest, ...retakes] = source.split(/\s*(?:пересдан[ао]?|пересдача)\s*:\s*/iu),
    mark = parseMark(retakes.length ? latest : (row.display_score ?? row.raw_score ?? latest)),
    kind = gradeKind(row),
    state = row.grade_state,
    previous = retakes.map(parseMark).filter((e) => e.score),
    emptyScore = { score: "", previous };
  if (false === row.graded || row.control_event?.cancelled || "pending" === state) return emptyScore;
  if ("credit" === state || ("missing" === state && "К" === parseMark(latest).score))
    return { ...mark, score: "К", previous };
  if ("missing" === state) return emptyScore;
  const l = !(
      null == row.source_score ||
      "graded" in row ||
      "assessment" !== kind ||
      row.week ||
      row.week_start ||
      row.week_end ||
      row.control_event?.number
    ),
    d =
      ("assessment" === kind || "control_week" === kind) &&
      /^0+(?:[.,]0+)?$/.test(mark.score) &&
      ("recorded" !== state || l) &&
      !validDate(row.marked_at) &&
      !validDate(row.marked_time) &&
      true !== row.graded &&
      !mark.date &&
      !parseMark(latest).date;
  return "unconfirmed" === state || d ? { ...emptyScore, uncertain: true } : { ...mark, previous };
}
function activePeriod(row, week, today) {
  if (row.control_closed || row.closed || row.control_event?.cancelled || row.control_event?.completed)
    return false;
  const start = row.week_start ?? week?.[0],
    end = row.week_end ?? week?.[1];
  return !!start && !!end && start <= today && today <= end;
}
const weekKey = (e) =>
  JSON.stringify([e.course_id || e.subject_id || e.subject_title, null == e.week ? null : String(e.week)]);
export function gradeRows(items, controlWeeks = {}, today = dayKey()) {
  const a = new Map();
  for (const s of items) {
    if ("control_week" !== gradeKind(s) || !s.week || !(s.week_start || s.week_end || s.control_closed))
      continue;
    const e = weekKey(s),
      t = s.control_closed ? null : [s.week_start, s.week_end],
      r = a.get(e);
    a.has(e) ? (r && t && r[0] === t[0] && r[1] === t[1]) || a.set(e, null) : a.set(e, t);
  }
  return items.map((e) => {
    const r = weekKey(e),
      n = a.has(r) ? a.get(r) : controlWeeks[e.week],
      o = ["assessment", "control_week"].includes(gradeKind(e));
    return { ...e, pendingControl: o && activePeriod(e, n, today) };
  });
}
const credit = '<span class="grade-score good" role="img" title="Зачёт" aria-label="Зачёт">К</span>';
const controlMarker = '<span class="grade-score grade-control-active" role="img" title="Идёт контрольная неделя" aria-label="Идёт контрольная неделя">К</span>';
export function assessmentScore(row, parsed = parseScore(row)) {
  if (row.pendingControl && !parsed.score) return controlMarker;
  const html = scoreHtml(parsed.score, false, row.max_score ?? 5);
  return parsed.uncertain
    ? '<span title="Ноль без подтверждения БАРС не учтён">' + html + "</span>"
    : html;
}
const scoreValue = (e) => parseScore(e).score,
  poorScore = (e) => /^(?:0|2)$/.test(normalizeScore(e));
const scoreFormat = new Intl.NumberFormat("ru", { maximumFractionDigits: 2 });
function markNumber(value) {
  const text = normalizeScore(value);
  return /^\d+(?:,\d+)?$/.test(text) ? Number(text.replace(",", ".")) : null;
}
function courseAssessments(rows) {
  return rows
    .filter((row) => gradeKind(row) === "assessment" && !row.control_event?.cancelled && !row.cancelled)
    .map((row) => ({
      title: row.assessment_title,
      score: scoreValue(row) || null,
      weight: markNumber(String(row.weight ?? row.source_weight ?? "").replace(/\s*%$/, "")),
      maximum: row.max_score,
    }));
}
// Пока ведомость неполная, нормируем веса только по выставленным КМ.
// После закрытия КМ БАРС учитывает собственные правила пересдач и округления.
function courseScore(assessments, current) {
  const marks = assessments.filter((item) => item.score !== "К" && item.weight !== 0);
  const recorded = marks.filter((item) => markNumber(item.score) !== null);
  if (!recorded.length) return null;
  if (recorded.length === marks.length && markNumber(current) !== null) return normalizeScore(current);
  const weighted = recorded.every((item) => item.weight > 0);
  let total = 0;
  let weights = 0;
  for (const item of recorded) {
    const weight = weighted ? item.weight : 1;
    total += markNumber(item.score) * weight;
    weights += weight;
  }
  return scoreFormat.format(total / weights);
}
function courseKind(course) {
  return (
    ["exam", "graded", "credit", "coursework"][assessmentTypes.indexOf(course.assessment_type)] || "other"
  );
}
function assessmentItem(row) {
  const mark = parseScore(row);
  const details = [];
  const shortDate = (date) => `${date.slice(8, 10)}.${date.slice(5, 7)}`;
  if (row.week) {
    details.push(`${row.week}-я неделя`);
    if (row.week_start && row.week_end) details.push(`${shortDate(row.week_start)}–${shortDate(row.week_end)}`);
  } else if (row.source_maximum && row.max_score == null) {
    const period = /^(\d+)\s*\((\d\d\.\d\d)\.\d{2,4}\s*[-–—]\s*(\d\d\.\d\d)\.\d{2,4}\)$/.exec(row.source_maximum);
    if (period) details.push(`${period[1]}-я неделя`, `${period[2]}–${period[3]}`);
    else details.push(row.source_maximum);
  }
  if (mark.uncertain) details.push("Ноль без подтверждения БАРС не учтён");
  const weight = row.source_weight || row.weight;
  if (weight != null && String(weight).trim()) details.push(`вес ${weight}${String(weight).includes("%") ? "" : "%"}`);
  if (row.max_score != null) details.push(`максимум ${normalizeScore(row.max_score)}`);
  const date = mark.date || (row.marked_at && formatDate(row.marked_at, { day: "2-digit", month: "2-digit" }));
  if (date) details.push(`выставлено ${date}`);
  const active = row.pendingControl && !mark.score;
  const retakes = mark.previous.map(({ score, date }) =>
    `<small>Пересдана: ${esc(score)}${date ? " · " + esc(date) : ""}</small>`
  ).join("");
  return `<li class="grade-assessment">
    <div><strong>${esc(row.assessment_title)}</strong>
      ${details.length ? "<p>" + esc(details.join(" · ")) + "</p>" : ""}
      ${active ? '<p class="grade-control-label">Идёт контрольная неделя</p>' : ""}
    </div>
    <div class="grade-assessment-score">${assessmentScore(row, mark)}${retakes}</div>
  </li>`;
}
function courseDetails(course, ctx, grades) {
  const metadata = [
    course.due_date &&
      `сдать до ${formatDate(course.due_date, { day: "2-digit", month: "2-digit", year: "numeric" })}`,
    course.credits && `${course.credits} з.е.`,
  ].filter(Boolean);
  const rows = course.rows.filter((row) => gradeKind(row) === "assessment").map(assessmentItem).join("");
  const weeks = course.rows.filter((row) => gradeKind(row) === "control_week").map(assessmentItem).join("");
  const totals = [
    ["Оценка ПА", course.exam_score],
    ["Итоговая оценка", course.final_score],
  ];
  return `<div class="grade-detail grade-type-${courseKind(course)}">
    <div class="grade-detail-overview">
      <div>
        ${course.assessment_type ? `<span class="grade-type-label">${esc(assessmentLabel(course.assessment_type))}</span>` : ""}
        ${course.teacher ? `<div class="mt-sm">${ruzTeacherButton(course.teacher, "")}</div>` : ""}
        ${metadata.length ? `<p class="muted">${esc(metadata.join(" · "))}</p>` : ""}
      </div>
      <div class="grade-detail-score" title="Балл по КМ">${scoreHtml(course.score, true)}</div>
    </div>
    ${"coursework" !== courseKind(course) ? autoButton(course, ctx, grades) : ""}
    <h3>Контрольные мероприятия</h3>
    ${rows ? `<ul class="grade-assessments">${rows}</ul>` : '<p class="muted">БАРС пока не прислал мероприятия по этому предмету.</p>'}
    ${weeks ? `<section class="grade-checkpoints"><h3>Контрольные недели</h3><p class="muted small">Промежуточные результаты не входят в балл по КМ.</p><ul class="grade-assessments">${weeks}</ul></section>` : ""}
    ${totals.map(([e, s]) => `<div class="grade-assessment"><strong>${esc(e)}</strong>${scoreHtml(s)}</div>`).join("")}
  </div>`;
}
export function renderGradeBook(ctx, grades, title = "Оценки", subjectId = null) {
  const subjects = (function (data) {
      const byCourse = new Map(
          (data.details?.subjects || []).map((e) => [
            e.id || e.title,
            { ...e, id: e.id || e.title, rows: [] },
          ])
        ),
        items = data.items || [],
        uniqueRows = items.some((e) => e.assessment_id)
          ? new Map(items.map((e, s) => [e.assessment_id || s, e])).values()
          : items,
        included = subjectId ? new Set([subjectId]) : null;
      if (included) {
        for (const e of byCourse.values()) e.subject_id === subjectId && included.add(e.id);
        for (const e of items) e.subject_id === subjectId && included.add(e.course_id || e.subject_id);
      }
      for (const e of uniqueRows) {
        const t = e.course_id || e.subject_id || e.subject_title;
        if (included && !included.has(t)) continue;
        byCourse.has(t) || byCourse.set(t, { id: t, title: e.subject_title, rows: [] });
        const a = byCourse.get(t),
          r = gradeKind(e);
        if (e.subject_id) a.subject_id = e.subject_id;
        if (r === "assessment" || r === "control_week")
          a.rows.push({ ...e, [parsedScore]: parseScore(e) });
        else {
          const s = scoreValue(e);
          if (r === "current") a.current_score = s || (a.current_score ?? null);
          else if (r === "exam" || r === "final") a[r + "_score"] = s || null;
        }
      }
      if (included) for (const e of byCourse.keys()) included.has(e) || byCourse.delete(e);
      for (const course of byCourse.values()) {
        course.assessments = courseAssessments(course.rows);
        course.score = courseScore(course.assessments, course.current_score);
      }
      return [...byCourse.values()].sort((e, s) => {
        const t = (e) => {
          const s = assessmentTypes.indexOf(e.assessment_type);
          return -1 === s ? assessmentTypes.length : s;
        };
        return t(e) - t(s) || e.title.localeCompare(s.title, "ru");
      });
    })(grades).filter((e) => !subjectId || e.id === subjectId || e.subject_id === subjectId),
    courses = new Map(subjects.map((e) => [e.id, e])),
    controlWeeks = grades.details?.controlWeeks;
  bindExamAuto(ctx, grades, courses);
  let attendance;
  if (
    ((ctx.actions.openGradeCourse = (button) => {
      const t = courses.get(button.dataset.value);
      t && ctx.modal(t.title, courseDetails({ ...t, rows: gradeRows(t.rows, controlWeeks) }, ctx, grades));
    }),
    (ctx.actions.gradeAuto = async (button) => {
      const course = courses.get(button.dataset.value);
      if (!course) return;
      ctx.modal("А что с автоматом?", '<p class="muted" data-grade-plan>Загрузка пропусков…</p>');
      const placeholder = document.querySelector("[data-grade-plan]"),
        [{ renderGradePlan }, attendanceData] = await Promise.all([
          import("./grade-plan.js?v=120"),
          attendance ||
            ctx
              .api("/attendance")
              .then((e) => e.details?.attendance)
              .catch(() => null),
        ]);
      attendance = attendanceData;
      placeholder?.isConnected &&
        placeholder.closest("dialog")?.open &&
        ctx.modal("А что с автоматом?", renderGradePlan(course, course.assessments, attendance));
    }),
    (ctx.actions.refreshGrades = async () => {
      const owner = ctx.state?.cacheOwner,
        userId = ctx.state?.user?.id,
        sameUser = () =>
          owner === ctx.state?.cacheOwner && userId === ctx.state?.user?.id && false !== ctx.isCurrent?.(),
        result = await ctx.api("/sync/refresh", { method: "POST", body: { view: "cards" } });
      if (!sameUser()) return;
      if ("connected" !== result.status) return ctx.toast(result.message);
      const snapshot =
        result.grades ??
        (await ctx.api("/grades", {
          revalidate: true,
          onCachedFallback: () => {
            throw new Error("Не удалось получить обновлённую ведомость. Повторите загрузку страницы.");
          },
        }));
      if (sameUser()) {
        if (snapshot.details?.stale) return ctx.toast("БАРС вернул сохранённую копию ведомости.");
        await ctx.refresh({ statistics: { resource: "grades", data: snapshot } });
        ctx.toast(result.message);
      }
    }),
    subjectId)
  )
    return subjects.length
      ? subjects
          .map((course) =>
            courseDetails({ ...course, rows: gradeRows(course.rows, controlWeeks) }, ctx, grades)
          )
          .join("")
      : empty("Оценок пока нет", "Отсутствие балла не означает ноль.", "grades");
  const semester = grades.details?.semester || "",
    l = [
      grades.details?.stale ? "Сохранённая ведомость" : "",
      grades.observedAt
        ? formatDate(grades.observedAt, { day: "2-digit", month: "2-digit" }) +
          " в " +
          time(grades.observedAt)
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
    header = heading(
      title,
      [semester, l].filter(Boolean).join(" · "),
      `<button class="icon-btn" data-action="refreshGrades" aria-label="Обновить оценки">${icon("refresh")}</button>`
    );
  if (!subjects.length)
    return header + `<section class="card">${empty("Оценок пока нет", "", "grades")}</section>`;
  const u = subjects
    .flatMap((e) => {
      const s = e.rows
        .filter((e) => "assessment" === gradeKind(e) && poorScore(scoreValue(e)))
        .map((e) => ({ title: e.assessment_title, score: scoreValue(e) }));
      poorScore(e.final_score) && s.push({ title: "Итоговая оценка", score: e.final_score });
      !normalizeScore(e.final_score) &&
        poorScore(e.exam_score) &&
        s.push({ title: "Оценка ПА", score: e.exam_score });
      return s.map(
        ({ title: s, score: t }) =>
          `<button type="button" class="grade-retake-link" data-action="openGradeCourse" data-value="${esc(e.id)}">${scoreHtml(t)}<span><strong>${esc(e.title)}</strong><small>${esc(s)}</small></span>${icon("chevron")}</button>`
      );
    })
    .join("");
  return `${header}${u ? `<section class="card card-pad grade-retakes mb"><h2>Нужно пересдать</h2>${u}</section>` : ""}<section class="grade-book" aria-label="Оценки по предметам">${subjects
    .map((e) => {
      const t =
          assessmentLabel(e.assessment_type) ||
          `${e.rows.filter((e) => "assessment" === gradeKind(e)).length} КМ`;
      return `<button class="grade-subject grade-type-${courseKind(e)}" data-action="openGradeCourse" data-value="${esc(e.id)}">
      <span class="grade-subject-text"><strong>${esc(e.title)}</strong><span class="grade-type-label">${esc(t)}</span></span>
      ${scoreHtml(e.score)}
      ${icon("chevron")}
    </button>`;
    })
    .join("")}</section>`;
}
const sectionIcons = {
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
function scoreTone(ratio) {
  return ratio >= 0.9 ? "good" : ratio >= 0.7 ? "mid" : ratio >= 0.6 ? "pass" : "low";
}
const shortNames = new Map([
  ["введение в профессиональную деятельность", "ВПД"],
  ["высшая математика", "ВМ"],
  ["инженерная и компьютерная графика", "ИКГ"],
  ["физическая культура и спорт", "Физическая культура"],
  ["основы российской государственности", "ОРГ"],
  ["основы фундаментальных знаний", "ОФЗ"],
]);
function summaryTitle(title) {
  return title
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
function shortTitle(title) {
  const s = shortNames.get(title.toLocaleLowerCase("ru")) ?? title;
  return s === title
    ? esc(title)
    : '<span class="summary-name-full">' +
        esc(title) +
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
    { score: l } = parseScore({ kind: "assessment", display_score: c, graded: o, marked_at: e.marked_at });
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
  return m > 0 && u <= m ? scoreTone(u / m) : "neutral";
}
function summaryTable(rows, s = {}) {
  const today = dayKey(),
    a = [];
  let r = 0;
  const n = rows.map((e, s) => {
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
    for (const s of n[e])
      s.header && e + s.rowspan - 1 > o && (o = Math.min(n.length - 1, e + s.rowspan - 1));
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
          c = a || r || e.header || 1 !== e.colspan || !o ? "" : summaryMark(e, i[e.column], s, today),
          l = a ? (e.colspan > 1 ? "colgroup" : "col") : r ? "row" : "";
        return `<${n} ${[l && `scope="${l}"`, r && 'class="summary-subject"', r && !a && `title="${esc(summaryTitle(e.text))}"`, c && `class="summary-grade ${c}"`].filter(Boolean).join(" ")} colspan="${e.colspan}" rowspan="${e.rowspan}">${"pending" === c ? controlMarker : "good" === c && "К" === normalizeScore(e.text) ? credit : "empty" === c ? '<span aria-label="Оценка отсутствует">—</span>' : r && !a ? shortTitle(summaryTitle(e.text)) : esc(e.text)}</${n}>`;
      })
      .join("")}</tr>`;
  return `<div class="table-wrap summary-scroll summary-scroll--grades" tabindex="0" role="region" aria-label="Оценки по неделям">
    <table class="data-table bars-table summary-table" data-summary-columns="${r - 1}">
      <colgroup><col class="summary-subject-col"><col span="${r - 1}"></colgroup>
      <thead>${n
        .slice(0, o + 1)
        .map((e) => c(e, true))
        .join("")}</thead>
      <tbody>${n
        .slice(o + 1)
        .map((e) => c(e, false))
        .join("")}</tbody>
    </table></div>`;
}
export async function barsCabinet(ctx, sections) {
  const section = new URLSearchParams(location.search).get("section"),
    loadSection = (t) => sections[t](ctx, `/bars?section=${encodeURIComponent(t)}`),
    r = ctx.state.user.barsNavigationReady && Object.hasOwn(sections, section),
    [n, o] = await Promise.all([
      ctx.api("/bars/sections"),
      r
        ? loadSection(section).then(
            (e) => ({ html: e }),
            (e) => ({ error: e })
          )
        : null,
    ]),
    i = n.items.find((e) => e.id === section) || n.items[0],
    c = new Map();
  for (const e of n.items) {
    c.has(e.group) || c.set(e.group, []);
    c.get(e.group).push(e);
  }
  const l = [...c]
    .map(
      ([e, t]) =>
        `
    <div class="bars-tab-group"><div class="eyebrow">${esc(e)}</div><div class="bars-tab-list">
      ${t
        .map((e) => {
          const t = `${icon(sectionIcons[e.id] || "file")}<span>${esc(e.title)}</span>`;
          return e.available || Object.hasOwn(sections, e.id)
            ? `<a class="bars-tab${e.id === i.id ? " active" : ""}" href="/bars?section=${encodeURIComponent(e.id)}" ${e.id === i.id ? 'aria-current="page"' : ""}>${t}</a>`
            : `<span class="bars-tab pending" aria-disabled="true">${t}</span>`;
        })
        .join("")}
    </div></div>`
    )
    .join("");
  let d;
  if (i.available || Object.hasOwn(sections, i.id))
    try {
      if (o && section === i.id) {
        if (o.error) throw o.error;
        d = o.html;
      } else if (Object.hasOwn(sections, i.id)) d = await loadSection(i.id);
      else {
        const s = await ctx.api(`/bars/section?section=${encodeURIComponent(i.id)}`);
        if ("surveys" === i.id && s.details?.externalUrl)
          d = `<section class="card card-pad"><a class="btn" href="${esc(s.details.externalUrl)}" target="_blank" rel="noreferrer">Открыть анкеты в БАРС ${icon("external")}</a></section>`;
        else if ("events" === i.id && s.details?.sections) {
          const e = s.details.sections
            .map(
              (e) =>
                `<a class="bars-tab" href="/bars?section=${encodeURIComponent(e.id)}">${icon(sectionIcons[e.id] || "file")}${esc(e.title)}</a>`
            )
            .join("");
          d = `<section class="card card-pad"><h2>События</h2>${e ? `<div class="bars-tab-list mt">${e}</div>` : '<p class="muted">Для этого профиля нет доступных событий.</p>'}</section>`;
        } else
          d =
            "profile" === i.id
              ? await (async function (ctx, profile) {
                  const { avatarHtml: t, bindProfilePhoto: a } = await import("./profile-photo.js?v=130"),
                    r = profile.items[0] || {},
                    n = r.name || ctx.state.user.displayName || "Профиль",
                    o = profile.details?.avatarVersion;
                  a(ctx, o);
                  const i = [
                    ["Группа", r.group || ctx.state.user.group?.code],
                    ["Почта МЭИ", r.email],
                    ["Зачётная книжка", r.recordBook],
                    ["Институт", r.institute],
                    ["Кафедра", r.department],
                    ["Уровень образования", r.education],
                    ["Форма обучения", r.studyMode],
                    ["Организация", r.organization],
                  ];
                  return `<section class="card card-pad bars-profile-card">
    <div class="bars-profile-photo">${t(ctx.state.user.id, n, o, "large")}
      <button class="btn" type="button" data-action="editProfilePhoto">${o ? "Изменить фото" : "Загрузить фото"}</button>
    </div>
    <div class="bars-profile-info"><h2>${esc(n)}</h2>
      <div class="row"><a class="btn bars-profile-mail" href="/mail" aria-label="Почта МЭИ">Почта МЭИ <span class="nav-unread-count" data-unread="mail" hidden></span></a></div>
      <dl class="bars-profile">${i.map(([e, s]) => `<div><dt>${esc(e)}</dt><dd>${esc(s || "—")}</dd></div>`).join("")}</dl>
      ${freshness(profile)}
    </div>
  </section>`;
                })(ctx, s)
              : renderBarsBlocks(
                  s,
                  i.title,
                  "summary" === i.id ? (e) => summaryTable(e, s.details?.controlWeeks) : void 0
                );
      }
    } catch (e) {
      if (401 === e.status) throw e;
      d = `<section class="card">${empty(i.title, e.message, "file")}</section>`;
    }
  else
    d = `<section class="card">${empty(i.title, "Раздел недоступен для этого профиля.", "file")}</section>`;
  if ("summary" === i.id) {
    const s = ctx.mounted;
    ctx.mounted = () => {
      s?.();
      for (const e of document.querySelectorAll(".bars-cabinet [data-summary-columns]"))
        e.style.setProperty("--summary-grades-width", 2.85 * Number(e.dataset.summaryColumns) + "rem");
    };
  }
  const u = ctx.state.user.universityProfile?.group || ctx.state.user.group?.code,
    p =
      false === n.details?.navigationReady
        ? '<p class="notice">БАРС пока не ответил. Доступность вкладок уточнится при следующем открытии.</p>'
        : "",
    g = `<nav class="bars-tabs" aria-label="Вкладки БАРС">${l}</nav>`;
  return `<div class="bars-cabinet">${heading("Кабинет БАРС", "profile" === i.id ? "" : u || "Учебные данные", `<a class="btn" href="/schedule">${icon("schedule")}Расписание</a>`)}
    ${p}${"profile" === i.id ? d + g : g + d}</div>`;
}
