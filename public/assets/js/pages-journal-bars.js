import { icon } from "./icons.js?v=115";
import { empty, esc, heading } from "./ui.js?v=116";
import { dayKey, formatDate, time } from "./time.js?v=112";
import { bindJournalDeletion } from "./journal-delete.js?v=111";
import { bindJournalPeriods, retryJournalWrite } from "./journal-period.js?v=116";
// Сопоставление выполняется на сервере для всей группы и одной даты.
// Не угадываем пропуски и не предлагаем повторное создание в конфликтном слоте.
function unrecordedLessons(records, plan) {
  const linked = new Set(records.map((row) => row.scheduledId).filter(Boolean));
  const uncertain = records.filter((row) => !row.scheduledId);
  return plan.filter(
    (row) =>
      !linked.has(row.id) &&
      !uncertain.some((record) => record.start < time(row.end_at) && record.end > time(row.start_at))
  );
}
function confirmedPrevious(records, plan, before) {
  const previous = plan.filter((row) => time(row.start_at) < before);
  const last = previous
    .map((row) => time(row.start_at))
    .sort()
    .at(-1);
  return last
    ? records.length === 1 &&
        records[0].start === last &&
        previous.filter((row) => time(row.start_at) === last).length === 1 &&
        previous.some((row) => row.id === records[0].scheduledId)
    : !records.length;
}
const z = (e, t) =>
    Object.entries(e)
      .map(([e, a]) => `<option value="${esc(e)}" ${e === t ? "selected" : ""}>${esc(a)}</option>`)
      .join(""),
  fe = new Map([
    ["", "Все пары"],
    ["agreed", "Согласованные пары"],
    ["pending", "На согласовании"],
  ]);
function se(e, t) {
  const a = new URLSearchParams({ date: e });
  t && a.set("agreement", t);
  return "/headman?" + a;
}
function Se(e, t) {
  return `<nav class="tabs journal-agreement-tabs" aria-label="Статус согласования">\n        ${Array.from(fe, ([a, s]) => `<a class="tab ${a === t ? "active" : ""}"\n            href="${esc(se(e, a))}" ${a === t ? 'aria-current="page"' : ""}>${s}</a>`).join("")}\n    </nav>`;
}
export async function barsJournal(e, { period: t, journalUrl: a }, s) {
  const [n, r] = t.academic_year.split("-"),
    l = `${n}-09-01`,
    c = `${r}-08-31`,
    i = (e) => (e < l ? l : e > c ? c : e),
    d = i(dayKey()),
    u = new URLSearchParams(location.search),
    m = u.get("date") || "",
    h = new Date(`${m}T12:00:00+03:00`),
    p = /^\d{4}-\d{2}-\d{2}$/.test(m) && !Number.isNaN(h.getTime()) && dayKey(h) === m ? i(m) : d,
    f = fe.has(u.get("agreement")) ? u.get("agreement") : "",
    b = (t) => e.navigate(se(i(t), f)),
    y = "/headman/bars",
    v = (t = {}) => e.api(`${y}/form?${new URLSearchParams({ date: p, ...t })}`),
    [$, g] = await (async () => {
      const t = e.api(`${y}/day?date=${p}`),
        a = () => e.api(`/schedule?journal=1&from=${p}&to=${p}`);
      return Promise.allSettled([
        t,
        t.then(
          (e) =>
            Array.isArray(e.schedule)
              ? {
                  items: e.schedule.map((e) => ({
                    id: e.id,
                    start_at: new Date(e.date + "T" + e.start + ":00+03:00").toISOString(),
                    end_at: new Date(e.date + "T" + e.end + ":00+03:00").toISOString(),
                    subject_title: e.title,
                    class_type: e.type,
                    teacher_name: e.teacher,
                    teacher_full_name: e.teacherFullName,
                    official_room_code: e.room,
                  })),
                }
              : { items: [] },
          a
        ),
      ]);
    })(),
    j = $.value?.items || [],
    w = (g.value?.items || []).filter((e) => "cancelled" !== e.status),
    S = unrecordedLessons(j, w),
    k = new Map(j.map((e) => [e.id, e]));
  e.actions.journalToday = () => b(d);
  e.actions.refreshJournal = () => e.refresh();
  bindJournalDeletion(e, k, p);
  e.mounted = async () => {
    const t = document.querySelector("[data-journal-date]");
    t.addEventListener("click", () => {
      try {
        t.showPicker?.();
      } catch {}
    });
    const a = u.get("fill");
    (a || u.has("check")) && history.replaceState(history.state, "", se(p, f));
    bindJournalPeriods(e, p, l, c);
    (a || u.has("check")) &&
      (a
        ? "fulfilled" === $.status && S.some((e) => e.id === a)
          ? await R({ scheduledId: a, fromCheck: !0 })
          : e.toast("Пара больше не отображается среди недостающих. Проверьте журнал за этот день.", !0)
        : await e.actions.journalCheck());
  };
  let C = null,
    q = 0;
  const _ = (e) =>
    new Map(Object.entries(e.teachers).map(([t, a]) => [t, { id: t, label: a, q: e.teacherQueries?.[t] }]));
  function L() {
    const e = document.querySelector("[data-journal-teachers]");
    e &&
      C &&
      (e.innerHTML =
        [...C.teachers.values()]
          .map(
            ({ id: e, label: t }) =>
              `<button type="button" class="btn journal-teacher" data-action="journalRemoveTeacher" data-value="${esc(e)}" aria-label="Убрать ${esc(t)}">${esc(t)}${icon("close")}</button>`
          )
          .join("") || '<span class="muted">Выберите преподавателя</span>');
  }
  function T(e, t = new Set(e.students.filter((e) => e.absent).map((e) => e.id))) {
    return `<fieldset class="journal-marks"><legend>Посещаемость</legend><p class="muted" data-journal-count aria-live="polite"></p><div class="journal-students">${e.students.map((e) => `<label class="journal-student"><input type="checkbox" name="absent" value="${esc(e.id)}" ${t.has(e.id) ? "checked" : ""}><span>${esc(e.name)}</span><span class="journal-present">Есть</span><span class="journal-absent">Нет</span></label>`).join("")}</div></fieldset>`;
  }
  function x(e) {
    const t = e.querySelectorAll('[name="absent"]'),
      a = e.querySelectorAll('[name="absent"]:checked').length;
    e.querySelector("[data-journal-count]").textContent = `Присутствуют ${t.length - a} · Отсутствуют ${a}`;
  }
  function E(e, t) {
    const a = e.elements.attendanceReviewed;
    a.closest("label").classList.toggle("hidden", !t);
    a.disabled = !t;
    a.required = t;
    a.checked = false;
  }
  function M(e) {
    C.autoFillPending &&
      e.elements.sheet.value &&
      e.elements.type.value &&
      e.elements.time.value &&
      !e.querySelector("[type=submit]").disabled &&
      ((C.autoFillPending = false), e.querySelector('[data-action="journalPreviousMarks"]').click());
  }
  async function R({ lessonId: t = "", scheduledId: a = "", openKey: s = "", fromCheck: n = false } = {}) {
    const r = ++q,
      l = w.find((e) => e.id === a)?.subject_title;
    e.modal(
      t ? "Отметить посещаемость" : l || "Новая пара",
      '<p class="muted" data-journal-loading>Загружаем форму БАРС…</p>'
    );
    const c = document.querySelector("[data-journal-loading]");
    try {
      const l = await v(t ? { lessonId: t, openKey: s } : a ? { scheduledId: a } : {}),
        i = l.suggested;
      r === q &&
        c.isConnected &&
        c.closest("dialog").open &&
        (function (
          t,
          {
            lessonId: a = "",
            timeId: s = t.time,
            titleMissing: n = false,
            typeMissing: r = false,
            fromCheck: l = false,
          } = {}
        ) {
          C = { form: t, lessonId: a, teachers: _(t), results: new Map(), fromCheck: l, autoFillPending: l };
          e.modal(
            a ? "Отметить посещаемость" : t.scheduled ? t.scheduled.title : "Новая пара",
            `<form class="form-grid" data-form="journalBarsSave">\n      <p class="muted">${esc(formatDate(p, { weekday: "long" }))}</p>\n      ${t.scheduled ? `<p class="muted">${esc([t.scheduled.start + "–" + t.scheduled.end, t.scheduled.teacher].filter(Boolean).join(" · "))}</p>` : ""}\n      ${k.get(a)?.teacherMismatch ? `<p class="notice amber">В расписании: ${esc(k.get(a).scheduledTeacher)}. Проверьте преподавателя перед сохранением в БАРС.</p>` : ""}\n      ${t.teacherSuggestion ? `<button class="btn" type="button" data-action="useScheduledJournalTeacher">${icon("check")}Выбрать ${esc(t.teacherSuggestion.label)}</button>` : ""}\n      <label class="field">Предмет<select name="sheet" required ${a ? "disabled" : ""}>${n ? '<option value="" selected>Выберите предмет</option>' : ""}${z(t.sheets, n ? "" : t.sheet)}</select></label>\n      <div class="form-two journal-form-fields"><label class="field">Время<select name="time" required><option value="" ${s ? "" : "selected"}>Выберите время</option>${z(t.times, s)}</select></label>\n      <label class="field">Тип занятия<select name="type" required>${r ? '<option value="" selected>Выберите тип</option>' : ""}${z(t.types, r ? "" : t.type)}</select></label></div>\n      <div class="field"><span>Преподаватели</span><div class="journal-teachers" data-journal-teachers></div>\n        <div class="journal-teacher-search"><input name="teacherQuery" placeholder="Фамилия или ФИО" aria-label="Фамилия или ФИО преподавателя" type="search" autocomplete="off" maxlength="80"><button class="btn" type="button" data-action="journalFindTeacher">Найти</button></div>\n        <div class="journal-teachers" data-journal-results aria-live="polite"></div>\n      </div>\n      <label class="field">Тема <span class="muted">необязательно</span><input name="theme" value="${esc(t.theme)}" maxlength="200"></label>\n      ${a && Object.keys(t.statuses).length ? `<label class="field">Статус согласования<select name="status">${z(t.statuses, t.reviewStatus || t.status)}</select></label>` : ""}\n      <button class="btn" type="button" data-action="journalPreviousMarks">${icon("attendance")}По предыдущей паре</button>\n      <div data-journal-roster>${T(t)}</div>\n      <p class="muted" data-journal-form-status role="status"></p>\n      <label class="hidden"><input type="checkbox" name="attendanceReviewed" disabled>Я проверил(а) отметки посещаемости</label>\n      <button class="btn primary" type="submit">Сохранить в БАРС</button>\n    </form>`
          );
          const c = document.querySelector('[data-form="journalBarsSave"]');
          c.elements.teacherQuery.addEventListener("keydown", (e) => {
            "Enter" === e.key &&
              (e.preventDefault(), c.querySelector('[data-action="journalFindTeacher"]').click());
          });
          L();
          x(c);
          c.querySelector("[type=submit]").disabled = !t.version;
          M(c);
        })(l, {
          lessonId: t,
          fromCheck: n,
          ...(i ? { timeId: i.time, titleMissing: !i.sheet, typeMissing: !i.type } : {}),
        });
    } catch (e) {
      c.isConnected && (c.textContent = e.message);
    }
  }
  e.actions.journalNew = () => R();
  e.actions.journalEdit = (t) => {
    const a = k.get(t.dataset.value);
    return a?.editable
      ? R({ lessonId: a.id, openKey: a.openKey })
      : a?.agreement
        ? (function (t) {
            const a = t.attendanceCount,
              s = t.absences,
              n = s?.items || [];
            e.modal(
              t.title,
              `<div class="stack"><p><span class="tag">${esc("agreed" === t.agreement ? "Согласовано" : t.status)}</span></p>${a ? `<p>Присутствовало: <strong>${esc(a.present)}</strong><br>Отсутствовало: <strong>${esc(a.absent ?? a.total - a.present)}</strong></p>` : ""}${n.length ? `<div><strong>Отсутствовали</strong><ul>${n.map((e) => `<li>${esc(e.name)}${e.status ? " · " + esc(e.status) : ""}</li>`).join("")}</ul></div>` : ""}${s?.complete ? (n.length ? "" : "<p>Все присутствовали</p>") : '<p class="muted">БАРС не передал полный список отсутствовавших.</p>'}</div>`
            );
          })(a)
        : void 0;
  };
  e.actions.journalScheduleLesson = (e) => R({ scheduledId: e.dataset.value });
  e.actions.journalPreviousMarks = async (t) => {
    const a = t.closest("form"),
      s = C,
      n = s.form.version,
      o = a.elements.time.value,
      r = s.form.times[o]?.match(/\d{2}:\d{2}/)?.[0];
    if (!r) throw new Error("Выберите время пары.");
    const l = a.querySelector("[type=submit]");
    if (l.disabled || a.dataset.previousLoading) return;
    const c = [...a.querySelectorAll('[name="absent"]')],
      i = c.map((e) => e.checked),
      d = a.querySelector("[data-journal-form-status]"),
      u = (e) => e.trim().replace(/\s+/g, " ").toLowerCase().replaceAll("ё", "е"),
      m = new Map();
    for (const e of s.form.students) {
      const t = u(e.name);
      m.set(t, (m.get(t) || 0) + 1);
    }
    const h = () => a.isConnected && a.closest("dialog").open && C === s && C.form.version === n,
      f = async (e) => {
        const t = e
            .filter((e) => e.id !== s.lessonId && e.start < r)
            .sort((e, t) => t.start.localeCompare(e.start)),
          a = t.filter((e) => e.start === t[0]?.start);
        if (!Array.isArray($.value?.schedule) || !confirmedPrevious(a, w, r))
          throw new Error("Предыдущая пара по расписанию не подтверждена в журнале.");
        const n = new Set(),
          o = new Set();
        for (const e of a)
          if (e.absences?.complete)
            for (const t of e.absences.items) t.personKey ? n.add(t.personKey) : o.add(u(t.name));
          else {
            if (!e.editable) throw new Error("БАРС не передал все отметки предыдущей пары.");
            {
              const t = await v({ lessonId: e.id, openKey: e.openKey || "" });
              for (const e of t.students.filter((e) => e.absent))
                e.personKey ? n.add(e.personKey) : o.add(u(e.name));
            }
          }
        if ([...o].some((e) => 1 !== m.get(e)))
          throw new Error("Имена из БАРС не удалось сопоставить со списком пары.");
        return {
          absent: new Set(
            s.form.students.filter((e) => n.has(e.personKey) || o.has(u(e.name))).map((e) => e.id)
          ),
          message: a.length
            ? `Отметки перенесены с пары в ${a[0].start}`
            : "Предыдущей пары нет. Все присутствуют.",
        };
      };
    a.dataset.previousLoading = "1";
    d.textContent = "Загружаем отметки предыдущей пары…";
    try {
      let t;
      try {
        if ("fulfilled" !== $.status) throw $.reason;
        t = await f(j);
      } catch {
        if (!h()) return;
        d.textContent = "Проверяем пропуски ещё раз…";
        try {
          const { items: a } = await e.api(`${y}/day?${new URLSearchParams({ date: p })}`);
          t = await f(a);
        } catch {}
      }
      if (!h()) return;
      if (!t) {
        E(a, true);
        return void (d.textContent =
          "Отметки предыдущей пары не подтверждены. Проверьте текущие отметки перед сохранением.");
      }
      if (l.disabled || a.elements.time.value !== o || c.some((e, t) => !e.isConnected || e.checked !== i[t])) {
        E(a, true);
        return void (d.textContent =
          "Отметки изменились во время загрузки. Проверьте текущие отметки перед сохранением.");
      }
      for (const e of c) e.checked = t.absent.has(e.value);
      x(a);
      E(a, !1);
      d.textContent = t.message;
    } finally {
      delete a.dataset.previousLoading;
    }
  };
  e.actions.journalRemoveTeacher = (e) => {
    C.teachers.delete(e.dataset.value);
    L();
  };
  e.actions.useScheduledJournalTeacher = (e) => {
    const t = C?.form.teacherSuggestion;
    t && ((C.teachers = new Map([[t.id, t]])), L(), (e.hidden = true));
  };
  e.actions.journalFindTeacher = async (t) => {
    const a = C,
      s = t.closest("form"),
      n = s.querySelector("[data-journal-results]"),
      r = s.elements.teacherQuery.value.trim();
    if (((n.textContent = r.length < 2 ? "Введите хотя бы две буквы фамилии." : "Ищем в БАРС…"), r.length < 2))
      return;
    t.disabled = true;
    const l = (e) =>
        e
          .toLocaleLowerCase("ru")
          .replaceAll("ё", "е")
          .match(/[\p{L}\p{N}_-]+/gu) || [],
      c = l(r),
      i = Object.fromEntries(
        Object.entries(a.form.teacherOptions || {}).filter(
          ([, e]) => c.length && c.every((t) => l(e).some((e) => e.startsWith(t)))
        )
      ),
      d = (e, t, l = "Преподаватели не найдены.") => {
        if (C === a && s.isConnected && s.elements.teacherQuery.value.trim() === r) {
          a.results.clear();
          for (const [s, n] of Object.entries({ ...i, ...e }))
            a.teachers.has(s) || a.results.set(s, { id: s, label: n, q: s in i ? void 0 : t });
          n.innerHTML =
            [...a.results.values()]
              .map(
                ({ id: e, label: t }) =>
                  `<button type="button" class="btn" data-action="journalAddTeacher" data-value="${esc(e)}">${icon("plus")}${esc(t)}</button>`
              )
              .join("") || esc(l);
        }
      };
    Object.keys(i).length && d({}, r, "Совпавшие преподаватели уже выбраны. Ищем в БАРС…");
    try {
      const { items: t } = await e.api(`${y}/teachers?${new URLSearchParams({ q: r, date: p })}`);
      d(t, r);
    } catch (e) {
      d({}, r, e.message);
    } finally {
      t.disabled = false;
    }
  };
  e.actions.journalAddTeacher = (e) => {
    const t = C.results.get(e.dataset.value);
    t && C.teachers.set(t.id, t);
    L();
  };
  e.onChange = async (e) => {
    const t = e.target;
    if (t.matches("[data-journal-date]") && t.value) return void b(t.value);
    const a = t.closest('[data-form="journalBarsSave"]');
    if (
      !a ||
      !C ||
      ("absent" === t.name && x(a),
      ["absent", "time", "sheet", "type"].includes(t.name) && (a.elements.attendanceReviewed.checked = false),
      "time" === t.name && M(a),
      !["sheet", "type"].includes(t.name))
    )
      return;
    const { lessonId: s } = C,
      n = a.elements.sheet.value,
      o = a.elements.type.value;
    if (!n || !o) return;
    const r = new Set(Array.from(a.querySelectorAll('[name="absent"]:checked'), (e) => e.value)),
      l = n === C.form.sheet,
      c = ++q,
      i = a.querySelector("[type=submit]"),
      d = a.querySelector("[data-journal-form-status]"),
      u = a.querySelector("[data-journal-roster]");
    u.querySelector("fieldset").disabled = !0;
    i.disabled = !0;
    d.textContent = "Обновляем список и преподавателей…";
    try {
      const e = await v({
        sheet: n,
        type: o,
        ...(s ? { lessonId: s, openKey: k.get(s)?.openKey || "" } : {}),
      });
      if (c !== q || !a.isConnected) return;
      const t = C.form.scheduled;
      (s && o === C.form.type) ||
        ((C.teachers = _(e)), !t || (n === C.form.sheet && o === C.form.type) || C.teachers.clear());
      t && (e.scheduled = t);
      C.form = e;
      u.innerHTML = T(e, l ? r : void 0);
      x(a);
      L();
      d.textContent = a.elements.attendanceReviewed.disabled
        ? ""
        : "Проверьте текущие отметки перед сохранением.";
      i.disabled = !1;
      M(a);
    } catch (e) {
      if (c !== q || !a.isConnected) return;
      d.textContent = e.message;
      a.elements.sheet.value = C.form.sheet;
      a.elements.type.value = C.form.type;
      u.querySelector("fieldset").disabled = !1;
      i.disabled = !C.form.version;
    }
  };
  e.actions["form:journalBarsSave"] = async (t, a) => {
    if (a.dataset.previousLoading) throw new Error("Дождитесь загрузки отметок предыдущей пары.");
    if (!a.elements.attendanceReviewed.disabled && !a.elements.attendanceReviewed.checked)
      throw new Error("Проверьте и подтвердите отметки посещаемости.");
    const s = C;
    if (!C.teachers.size) throw new Error("Выберите преподавателя.");
    if (a.elements.sheet.value !== C.form.sheet || a.elements.type.value !== C.form.type)
      throw new Error("Дождитесь загрузки формы БАРС.");
    const n = {
        date: p,
        sheet: s.form.sheet,
        type: s.form.type,
        version: s.form.version,
        lessonId: C.lessonId,
        time: t.get("time"),
        theme: t.get("theme"),
        status: t.get("status"),
        teachers: [...C.teachers.values()].map(({ id: e, q: t }) => ({ id: e, q: t })),
        absent: t.getAll("absent"),
      },
      o = crypto.randomUUID(),
      r = a.querySelector("[data-journal-form-status]");
    let l = false,
      c = "Сохранено в БАРС";
    try {
      if (
        true !==
        (
          await retryJournalWrite(
            () => e.api(`${y}/save`, { method: "POST", idempotencyKey: o, body: n }),
            () => a.isConnected && a.closest("dialog").open,
            (e, t) => {
              r.textContent = e;
              l = "BARS_WRITE_UNCONFIRMED" === t.code;
            }
          )
        ).saved
      )
        throw new Error("БАРС не подтвердил сохранение. Обновите журнал.");
    } catch (e) {
      if (!l || "BARS_LESSON_EXISTS" !== e.code) throw e;
      c = "Пара появилась в БАРС. Проверьте отметки.";
    }
    const i = s.fromCheck && a.isConnected && a.closest("dialog").open;
    a.isConnected && e.closeModal();
    e.toast(c);
    i ? await e.navigate(`/headman?date=${p}&check=1`, !0) : await e.refresh();
  };
  const A = [
      ...j.map((e) => ({
        ...e,
        plannedTeacher: e.teacherMismatch ? e.scheduledTeacher : "",
        unmatched: Array.isArray($.value?.schedule) && !e.scheduledId,
        action: e.editable || e.agreement ? "journalEdit" : "",
      })),
      ...S.map((e) => ({
        id: e.id,
        start: time(e.start_at),
        end: time(e.end_at),
        title: e.subject_title,
        type: e.class_type,
        teacher: e.teacher_name,
        room: e.official_room_code,
        status: "fulfilled" === $.status && p < dayKey() ? "Журнал не заполнен" : "Из расписания",
        action: "fulfilled" === $.status ? "journalScheduleLesson" : "",
      })),
    ].sort((e, t) => e.start.localeCompare(t.start)),
    K = f ? A.filter((e) => e.agreement === f) : A,
    P = K.map(
      ({
        id: e,
        title: t,
        start: a,
        end: s,
        type: n,
        teacher: r,
        room: l,
        plannedTeacher: c,
        unmatched: uncertain,
        status: i,
        action: d,
        deletable: u,
        attendanceCount: m,
      }) => {
        const h = m
            ? `<span class="tag" title="Присутствовали / всего" aria-label="Присутствовали ${esc(m.present)} из ${esc(m.total)}">${esc(m.present)}/${esc(m.total)}</span>`
            : "",
          p = `<div class="journal-time"><strong>${esc(a)}</strong><span>${esc(s)}</span></div><div><strong>${esc(t)}</strong><p>${esc([n, r, l].filter(Boolean).join(" · "))}</p>${uncertain ? '<p class="muted small">Нет однозначного совпадения в РУЗ</p>' : c ? `<p class="muted small">По РУЗ — ${esc(c)}</p>` : ""}<span class="tag">${esc(i)}</span> ${h}</div>${d ? icon("chevron") : ""}`;
        return `<div class="journal-row">${d ? `<button class="journal-lesson journal-bars-lesson" data-action="${d}" data-value="${esc(e)}">${p}</button>` : `<div class="journal-lesson journal-bars-lesson">${p}</div>`}${u ? `<button class="icon-btn journal-delete" type="button" data-action="journalDelete" data-value="${esc(e)}" aria-label="Удалить ${esc(t)}">${icon("trash")}</button>` : ""}</div>`;
      }
    ).join(""),
    O = [$, g]
      .filter(({ status: e }) => "rejected" === e)
      .map(
        ({ reason: e }) =>
          `<div class="card card-pad"><p class="error-inline">${esc(e.message)}</p>${"BARS_LOGIN_REQUIRED" === e.code ? '<button class="btn" data-action="reconnectBars">Войти в БАРС</button>' : ""}</div>`
      )
      .join("");
  return `<div class="journal-overview stack">\n    ${heading("Журнал", `${n}/${r} · ${p >= r + "-02-01" ? "Весенний" : "Осенний"} семестр`, `<a class="btn" href="${esc(a)}" target="_blank" rel="noreferrer">БАРС ${icon("external")}</a><button class="icon-btn" data-action="refreshJournal" aria-label="Обновить">${icon("refresh")}</button>`)}\n    <div class="journal-date">\n      <label class="journal-date-label" title="Выбрать дату"><input id="journal-date" aria-label="Выбрать дату" data-journal-date type="date" value="${p}" min="${l}" max="${c}"></label>\n      ${p !== d ? '<button class="btn" data-action="journalToday">Сегодня</button>' : ""}\n      ${"fulfilled" === $.status ? `<button class="btn primary" data-action="journalNew">${icon("plus")}Новая пара</button>` : ""}\n    </div>\n    <div class="page-actions journal-toolbar"><button class="btn" data-action="journalSync">${icon("refresh")}Синхронизировать</button><button class="btn" data-action="journalCheck">${icon("check")}Проверить</button></div>\n    ${Se(p, f)}\n    <h2 class="journal-day-heading">${esc(formatDate(p, { weekday: "long" }))}</h2>\n    ${O}
    ${$.value?.schedule === null ? '<p class="notice neutral">РУЗ недоступен. Показаны записи БАРС без сверки с расписанием.</p>' : ""}
    ${K.length ? `<section class="card">${P}</section>` : "rejected" === $.status || (!f && O) ? "" : empty("agreed" === f ? "Согласованных пар нет" : "pending" === f ? "Пар на согласовании нет" : "Пар нет", "", "schedule")}\n    ${s}\n  </div>`;
}
