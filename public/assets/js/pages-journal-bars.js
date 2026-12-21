import { icon } from "./icons.js?v=115";
import { empty, esc, heading } from "./ui.js?v=116";
import { dayKey, formatDate, time } from "./time.js?v=112";
import { bindJournalDeletion } from "./journal-delete.js?v=111";
import { bindJournalPeriods, journalTitle, retryJournalWrite } from "./journal-period.js?v=117";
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
    : false;
}
const renderOptions = (e, t) =>
    Object.entries(e)
      .map(([e, a]) => `<option value="${esc(e)}" ${e === t ? "selected" : ""}>${esc(a)}</option>`)
      .join(""),
  agreementFilters = new Map([
    ["", "Все пары"],
    ["agreed", "Согласованные пары"],
    ["pending", "На согласовании"],
  ]);
function dayUrl(date, agreement) {
  const params = new URLSearchParams({ date });
  agreement && params.set("agreement", agreement);
  return "/headman?" + params;
}
function agreementTabs(date, agreement) {
  return `<nav class="tabs journal-agreement-tabs" aria-label="Статус согласования">
        ${Array.from(
          agreementFilters,
          ([a, s]) => `<a class="tab ${a === agreement ? "active" : ""}"
            href="${esc(dayUrl(date, a))}" ${a === agreement ? 'aria-current="page"' : ""}>${s}</a>`
        ).join("")}
    </nav>`;
}
export async function barsJournal(ctx, { period, journalUrl }, announcementsHtml) {
  const [startYear, endYear] = period.academic_year.split("-"),
    firstDay = `${startYear}-09-01`,
    lastDay = `${endYear}-08-31`,
    clampDate = (e) => (e < firstDay ? firstDay : e > lastDay ? lastDay : e),
    today = clampDate(dayKey()),
    query = new URLSearchParams(location.search),
    dateParam = query.get("date") || "",
    requestedDate = new Date(`${dateParam}T12:00:00+03:00`),
    date =
      /^\d{4}-\d{2}-\d{2}$/.test(dateParam) &&
      !Number.isNaN(requestedDate.getTime()) &&
      dayKey(requestedDate) === dateParam
        ? clampDate(dateParam)
        : today,
    agreement = agreementFilters.has(query.get("agreement")) ? query.get("agreement") : "",
    openDate = (t) => ctx.navigate(dayUrl(clampDate(t), agreement)),
    basePath = "/headman/bars",
    loadForm = (t = {}) => ctx.api(`${basePath}/form?${new URLSearchParams({ date, ...t })}`),
    [dayResult, scheduleResult] = await (async () => {
      const t = ctx.api(`${basePath}/day?date=${date}`),
        a = () => ctx.api(`/schedule?journal=1&from=${date}&to=${date}`);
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
                    subject_title: journalTitle(e),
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
    records = dayResult.value?.items || [],
    plan = (scheduleResult.value?.items || []).filter((e) => "cancelled" !== e.status),
    missingIds = new Set(dayResult.value?.missingIds || []),
    missing = dayResult.status === "fulfilled" ? plan.filter((lesson) => missingIds.has(lesson.id)) : plan,
    recordsById = new Map(records.map((e) => [e.id, e]));
  ctx.actions.journalToday = () => openDate(today);
  ctx.actions.refreshJournal = () => ctx.refresh();
  bindJournalDeletion(ctx, recordsById, date);
  ctx.mounted = async () => {
    const t = document.querySelector("[data-journal-date]");
    t.addEventListener("click", () => {
      try {
        t.showPicker?.();
      } catch {}
    });
    const a = query.get("fill");
    (a || query.has("check")) && history.replaceState(history.state, "", dayUrl(date, agreement));
    bindJournalPeriods(ctx, date, firstDay, lastDay);
    (a || query.has("check")) &&
      (a
        ? "fulfilled" === dayResult.status && missing.some((e) => e.id === a)
          ? await openJournalForm({ scheduledId: a, fromCheck: true })
          : ctx.toast("Пара больше не отображается среди недостающих. Проверьте журнал за этот день.", true)
        : await ctx.actions.journalCheck());
  };
  let editState = null,
    formSequence = 0;
  const teacherMap = (e) =>
    new Map(Object.entries(e.teachers).map(([t, a]) => [t, { id: t, label: a, q: e.teacherQueries?.[t] }]));
  function renderTeachers() {
    const container = document.querySelector("[data-journal-teachers]");
    container &&
      editState &&
      (container.innerHTML =
        [...editState.teachers.values()]
          .map(
            ({ id: e, label: t }) =>
              `<button type="button" class="btn journal-teacher" data-action="journalRemoveTeacher" data-value="${esc(e)}" aria-label="Убрать ${esc(t)}">${esc(t)}${icon("close")}</button>`
          )
          .join("") || '<span class="muted">Выберите преподавателя</span>');
  }
  function renderRoster(
    formData,
    absentIds = new Set(formData.students.filter((e) => e.absent).map((e) => e.id))
  ) {
    return `<fieldset class="journal-marks"><legend>Посещаемость</legend><p class="muted" data-journal-count aria-live="polite"></p><div class="journal-students">${formData.students.map((e) => `<label class="journal-student"><input type="checkbox" name="absent" value="${esc(e.id)}" ${absentIds.has(e.id) ? "checked" : ""}><span>${esc(e.name)}</span><span class="journal-present">Есть</span><span class="journal-absent">Нет</span></label>`).join("")}</div></fieldset>`;
  }
  function updateCounters(form) {
    const students = form.querySelectorAll('[name="absent"]'),
      absent = form.querySelectorAll('[name="absent"]:checked').length;
    form.querySelector("[data-journal-count]").textContent =
      `Присутствуют ${students.length - absent} · Отсутствуют ${absent}`;
  }
  function requireReview(form, required) {
    const review = form.elements.attendanceReviewed;
    review.closest("label").classList.toggle("hidden", !required);
    review.disabled = !required;
    review.required = required;
    review.checked = false;
  }
  async function openJournalForm({ lessonId = "", scheduledId = "", openKey = "", fromCheck = false } = {}) {
    const sequence = ++formSequence,
      lessonTitle = plan.find((e) => e.id === scheduledId)?.subject_title;
    ctx.modal(
      lessonId ? "Отметить посещаемость" : lessonTitle || "Новая пара",
      '<p class="muted" data-journal-loading>Загружаем форму БАРС…</p>'
    );
    const loadingElement = document.querySelector("[data-journal-loading]");
    try {
      const data = await loadForm(lessonId ? { lessonId, openKey } : scheduledId ? { scheduledId } : {}),
        suggested = data.suggested;
      if (sequence !== formSequence || !loadingElement.isConnected || !loadingElement.closest("dialog").open)
        return;
      const timeId = suggested?.time ?? data.time;
      const titleMissing = suggested && !suggested.sheet;
      const typeMissing = suggested && !suggested.type;
      editState = { form: data, lessonId, teachers: teacherMap(data), results: new Map(), fromCheck };
      ctx.modal(
        lessonId ? "Отметить посещаемость" : data.scheduled ? journalTitle(data.scheduled) : "Новая пара",
        `<form class="form-grid" data-form="journalBarsSave">
      <p class="muted">${esc(formatDate(date, { weekday: "long" }))}</p>
      ${data.scheduled ? `<p class="muted">${esc([data.scheduled.start + "–" + data.scheduled.end, data.scheduled.teacher].filter(Boolean).join(" · "))}</p>` : ""}
      ${recordsById.get(lessonId)?.teacherMismatch ? `<p class="notice amber">В расписании: ${esc(recordsById.get(lessonId).scheduledTeacher)}. Проверьте преподавателя перед сохранением в БАРС.</p>` : ""}
      ${data.teacherSuggestion ? `<button class="btn" type="button" data-action="useScheduledJournalTeacher">${icon("check")}Выбрать ${esc(data.teacherSuggestion.label)}</button>` : ""}
      <label class="field">Предмет<select name="sheet" required ${lessonId ? "disabled" : ""}>${titleMissing ? '<option value="" selected>Выберите предмет</option>' : ""}${renderOptions(data.sheets, titleMissing ? "" : data.sheet)}</select></label>
      <div class="form-two journal-form-fields"><label class="field">Время<select name="time" required><option value="" ${timeId ? "" : "selected"}>Выберите время</option>${renderOptions(data.times, timeId)}</select></label>
      <label class="field">Тип занятия<select name="type" required>${typeMissing ? '<option value="" selected>Выберите тип</option>' : ""}${renderOptions(data.types, typeMissing ? "" : data.type)}</select></label></div>
      ${data.scheduled && !editState.teachers.size ? '<p class="notice amber">Выберите преподавателя или нескольких преподавателей по справочнику БАРС.</p>' : ""}
      <div class="field"><span>Преподаватели</span><div class="journal-teachers" data-journal-teachers></div>
        <div class="journal-teacher-search"><input name="teacherQuery" placeholder="Фамилия или ФИО" aria-label="Фамилия или ФИО преподавателя" type="search" autocomplete="off" maxlength="80"><button class="btn" type="button" data-action="journalFindTeacher">Найти</button></div>
        <div class="journal-teachers" data-journal-results aria-live="polite"></div>
      </div>
      <label class="field">Тема <span class="muted">необязательно</span><input name="theme" value="${esc(data.theme)}" maxlength="200"></label>
      ${lessonId && Object.keys(data.statuses).length ? `<label class="field">Статус согласования<select name="status">${renderOptions(data.statuses, data.reviewStatus || data.status)}</select></label>` : ""}
      <button class="btn" type="button" data-action="journalPreviousMarks">${icon("attendance")}По предыдущей паре</button>
      <div data-journal-roster>${renderRoster(data)}</div>
      <p class="muted" data-journal-form-status role="status"></p>
      <label class="hidden"><input type="checkbox" name="attendanceReviewed" disabled>Я проверил(а) отметки посещаемости</label>
      <button class="btn primary" type="submit">Сохранить в БАРС</button>
    </form>`
      );
      const form = document.querySelector('[data-form="journalBarsSave"]');
      form.elements.teacherQuery.addEventListener("keydown", (e) => {
        "Enter" === e.key &&
          (e.preventDefault(), form.querySelector('[data-action="journalFindTeacher"]').click());
      });
      renderTeachers();
      updateCounters(form);
      form.querySelector("[type=submit]").disabled = !data.version;
      requireReview(form, !lessonId);
    } catch (e) {
      loadingElement.isConnected && (loadingElement.textContent = e.message);
    }
  }
  ctx.actions.journalNew = () => openJournalForm();
  ctx.actions.journalEdit = (t) => {
    const a = recordsById.get(t.dataset.value);
    return a?.editable
      ? openJournalForm({ lessonId: a.id, openKey: a.openKey })
      : a?.agreement
        ? (function (t) {
            const a = t.attendanceCount,
              s = t.absences,
              n = s?.items || [];
            ctx.modal(
              t.title,
              `<div class="stack"><p><span class="tag">${esc("agreed" === t.agreement ? "Согласовано" : t.status)}</span></p>${a ? `<p>Присутствовало: <strong>${esc(a.present)}</strong><br>Отсутствовало: <strong>${esc(a.absent ?? a.total - a.present)}</strong></p>` : ""}${n.length ? `<div><strong>Отсутствовали</strong><ul>${n.map((e) => `<li>${esc(e.name)}${e.status ? " · " + esc(e.status) : ""}</li>`).join("")}</ul></div>` : ""}${s?.complete ? (n.length ? "" : "<p>Все присутствовали</p>") : '<p class="muted">БАРС не передал полный список отсутствовавших.</p>'}</div>`
            );
          })(a)
        : void 0;
  };
  ctx.actions.journalScheduleLesson = (e) => openJournalForm({ scheduledId: e.dataset.value });
  ctx.actions.journalPreviousMarks = async (button) => {
    const form = button.closest("form"),
      state = editState,
      version = state.form.version,
      timeId = form.elements.time.value,
      startTime = state.form.times[timeId]?.match(/\d{2}:\d{2}/)?.[0];
    if (!startTime) throw new Error("Выберите время пары.");
    const submit = form.querySelector("[type=submit]");
    if (submit.disabled || form.dataset.previousLoading) return;
    const checkboxes = [...form.querySelectorAll('[name="absent"]')],
      originalMarks = checkboxes.map((e) => e.checked),
      progress = form.querySelector("[data-journal-form-status]"),
      normalizeName = (e) => e.trim().replace(/\s+/g, " ").toLowerCase().replaceAll("ё", "е"),
      studentsByName = new Map();
    for (const e of state.form.students) {
      const t = normalizeName(e.name);
      studentsByName.set(t, (studentsByName.get(t) || 0) + 1);
    }
    const isCurrent = () =>
        form.isConnected &&
        form.closest("dialog").open &&
        editState === state &&
        editState.form.version === version,
      f = async (e) => {
        const t = e
            .filter((e) => e.id !== state.lessonId && e.start < startTime)
            .sort((e, t) => t.start.localeCompare(e.start)),
          a = t.filter((e) => e.start === t[0]?.start);
        if (!Array.isArray(dayResult.value?.schedule) || !confirmedPrevious(a, plan, startTime))
          throw new Error("Предыдущая пара по расписанию не подтверждена в журнале.");
        const n = new Set(),
          o = new Set();
        for (const e of a)
          if (e.absences?.complete)
            for (const t of e.absences.items) t.personKey ? n.add(t.personKey) : o.add(normalizeName(t.name));
          else {
            if (!e.editable) throw new Error("БАРС не передал все отметки предыдущей пары.");
            {
              const t = await loadForm({ lessonId: e.id, openKey: e.openKey || "" });
              for (const e of t.students.filter((e) => e.absent))
                e.personKey ? n.add(e.personKey) : o.add(normalizeName(e.name));
            }
          }
        if (
          [...o].some((e) => 1 !== studentsByName.get(e)) ||
          [...n].some((id) => !state.form.students.some((row) => row.personKey === id))
        )
          throw new Error("Имена из БАРС не удалось сопоставить со списком пары.");
        return {
          absent: new Set(
            state.form.students
              .filter((e) => n.has(e.personKey) || o.has(normalizeName(e.name)))
              .map((e) => e.id)
          ),
          message: "Отметки перенесены с пары в " + a[0].start + ". Проверьте текущую посещаемость.",
        };
      };
    form.dataset.previousLoading = "1";
    progress.textContent = "Загружаем отметки предыдущей пары…";
    try {
      let t;
      try {
        if ("fulfilled" !== dayResult.status) throw dayResult.reason;
        t = await f(records);
      } catch {
        if (!isCurrent()) return;
        progress.textContent = "Проверяем пропуски ещё раз…";
        try {
          const { items: a } = await ctx.api(`${basePath}/day?${new URLSearchParams({ date })}`);
          t = await f(a);
        } catch {}
      }
      if (!isCurrent()) return;
      if (!t) {
        requireReview(form, true);
        return void (progress.textContent =
          "Отметки предыдущей пары не подтверждены. Проверьте текущие отметки перед сохранением.");
      }
      if (
        submit.disabled ||
        form.elements.time.value !== timeId ||
        checkboxes.some((e, t) => !e.isConnected || e.checked !== originalMarks[t])
      ) {
        requireReview(form, true);
        return void (progress.textContent =
          "Отметки изменились во время загрузки. Проверьте текущие отметки перед сохранением.");
      }
      for (const e of checkboxes) e.checked = t.absent.has(e.value);
      updateCounters(form);
      requireReview(form, true);
      progress.textContent = t.message;
    } finally {
      delete form.dataset.previousLoading;
    }
  };
  ctx.actions.journalRemoveTeacher = (e) => {
    editState.teachers.delete(e.dataset.value);
    renderTeachers();
  };
  ctx.actions.useScheduledJournalTeacher = (e) => {
    const t = editState?.form.teacherSuggestion;
    t && ((editState.teachers = new Map([[t.id, t]])), renderTeachers(), (e.hidden = true));
  };
  ctx.actions.journalFindTeacher = async (button) => {
    const state = editState,
      form = button.closest("form"),
      results = form.querySelector("[data-journal-results]"),
      search = form.elements.teacherQuery.value.trim();
    if (
      ((results.textContent = search.length < 2 ? "Введите хотя бы две буквы фамилии." : "Ищем в БАРС…"),
      search.length < 2)
    )
      return;
    button.disabled = true;
    const normalize = (e) =>
        e
          .toLocaleLowerCase("ru")
          .replaceAll("ё", "е")
          .match(/[\p{L}\p{N}_-]+/gu) || [],
      term = normalize(search),
      localMatches = Object.fromEntries(
        Object.entries(state.form.teacherOptions || {}).filter(
          ([, e]) => term.length && term.every((t) => normalize(e).some((e) => e.startsWith(t)))
        )
      ),
      showResults = (e, t, l = "Преподаватели не найдены.") => {
        if (editState === state && form.isConnected && form.elements.teacherQuery.value.trim() === search) {
          state.results.clear();
          for (const [s, n] of Object.entries({ ...localMatches, ...e }))
            state.teachers.has(s) ||
              state.results.set(s, { id: s, label: n, q: s in localMatches ? void 0 : t });
          results.innerHTML =
            [...state.results.values()]
              .map(
                ({ id: e, label: t }) =>
                  `<button type="button" class="btn" data-action="journalAddTeacher" data-value="${esc(e)}">${icon("plus")}${esc(t)}</button>`
              )
              .join("") || esc(l);
        }
      };
    Object.keys(localMatches).length &&
      showResults({}, search, "Совпавшие преподаватели уже выбраны. Ищем в БАРС…");
    try {
      const { items: t } = await ctx.api(`${basePath}/teachers?${new URLSearchParams({ q: search, date })}`);
      showResults(t, search);
    } catch (e) {
      showResults({}, search, e.message);
    } finally {
      button.disabled = false;
    }
  };
  ctx.actions.journalAddTeacher = (e) => {
    const t = editState.results.get(e.dataset.value);
    t && editState.teachers.set(t.id, t);
    renderTeachers();
  };
  ctx.onChange = async (event) => {
    const target = event.target;
    if (target.matches("[data-journal-date]") && target.value) return void openDate(target.value);
    const form = target.closest('[data-form="journalBarsSave"]');
    if (!form || !editState) return;
    if (target.name === "absent") updateCounters(form);
    if (["absent", "time", "sheet", "type"].includes(target.name))
      form.elements.attendanceReviewed.checked = false;
    if (!["sheet", "type"].includes(target.name)) return;
    const { lessonId } = editState,
      sheet = form.elements.sheet.value,
      type = form.elements.type.value;
    if (!sheet || !type) return;
    const absentIds = new Set(Array.from(form.querySelectorAll('[name="absent"]:checked'), (e) => e.value)),
      sameSheet = sheet === editState.form.sheet,
      sequence = ++formSequence,
      submit = form.querySelector("[type=submit]"),
      progress = form.querySelector("[data-journal-form-status]"),
      roster = form.querySelector("[data-journal-roster]");
    roster.querySelector("fieldset").disabled = true;
    submit.disabled = true;
    progress.textContent = "Обновляем список и преподавателей…";
    try {
      const e = await loadForm({
        sheet,
        type,
        ...(lessonId ? { lessonId, openKey: recordsById.get(lessonId)?.openKey || "" } : {}),
      });
      if (sequence !== formSequence || !form.isConnected) return;
      const scheduled = editState.form.scheduled;
      if (!lessonId || type !== editState.form.type) {
        editState.teachers = teacherMap(e);
        if (scheduled && (!sameSheet || type !== editState.form.type)) editState.teachers.clear();
      }
      if (scheduled) e.scheduled = scheduled;
      editState.results.clear();
      form.querySelector("[data-journal-results]").replaceChildren();
      editState.form = e;
      roster.innerHTML = renderRoster(e, sameSheet ? absentIds : void 0);
      updateCounters(form);
      renderTeachers();
      progress.textContent = form.elements.attendanceReviewed.disabled
        ? ""
        : "Проверьте текущие отметки перед сохранением.";
      submit.disabled = false;
    } catch (e) {
      if (sequence !== formSequence || !form.isConnected) return;
      progress.textContent = e.message;
      form.elements.sheet.value = editState.form.sheet;
      form.elements.type.value = editState.form.type;
      roster.querySelector("fieldset").disabled = false;
      submit.disabled = !editState.form.version;
    }
  };
  ctx.actions["form:journalBarsSave"] = async (fields, form) => {
    if (form.dataset.previousLoading) throw new Error("Дождитесь загрузки отметок предыдущей пары.");
    if (!form.elements.attendanceReviewed.disabled && !form.elements.attendanceReviewed.checked)
      throw new Error("Проверьте и подтвердите отметки посещаемости.");
    const state = editState;
    if (!editState.teachers.size) throw new Error("Выберите преподавателя.");
    if (
      form.elements.sheet.value !== editState.form.sheet ||
      form.elements.type.value !== editState.form.type
    )
      throw new Error("Дождитесь загрузки формы БАРС.");
    const body = {
        date,
        sheet: state.form.sheet,
        type: state.form.type,
        version: state.form.version,
        scheduledId: state.form.scheduled?.id,
        attendanceReviewed: form.elements.attendanceReviewed.checked,
        lessonId: editState.lessonId || undefined,
        time: fields.get("time"),
        theme: fields.get("theme"),
        status: fields.get("status") || undefined,
        teachers: [...editState.teachers.values()].map(({ id: e, q: t }) => ({ id: e, q: t })),
        absent: fields.getAll("absent"),
      },
      idempotencyKey = crypto.randomUUID(),
      progress = form.querySelector("[data-journal-form-status]");
    const result = await retryJournalWrite(
      () => ctx.api(`${basePath}/save`, { method: "POST", idempotencyKey, body }),
      () => form.isConnected && form.closest("dialog").open,
      (message) => {
        progress.textContent = message;
      }
    );
    if (result.saved !== true) throw new Error("БАРС не подтвердил сохранение. Обновите журнал.");
    const returnToCheck = state.fromCheck && form.isConnected && form.closest("dialog").open;
    form.isConnected && ctx.closeModal();
    ctx.toast("Сохранено в БАРС");
    returnToCheck ? await ctx.navigate(`/headman?date=${date}&check=1`, true) : await ctx.refresh();
  };
  const allRows = [
      ...records.map((e) => ({
        ...e,
        plannedTeacher: e.teacherMismatch ? e.scheduledTeacher : "",
        unmatched: Array.isArray(dayResult.value?.schedule) && !e.scheduledId,
        action: e.editable || e.agreement ? "journalEdit" : "",
      })),
      ...missing.map((e) => ({
        id: e.id,
        start: time(e.start_at),
        end: time(e.end_at),
        title: e.subject_title,
        type: e.class_type,
        teacher: e.teacher_name,
        room: e.official_room_code,
        status: "fulfilled" === dayResult.status && date < dayKey() ? "Журнал не заполнен" : "Из расписания",
        action: "fulfilled" === dayResult.status ? "journalScheduleLesson" : "",
      })),
    ].sort((e, t) => e.start.localeCompare(t.start)),
    filteredRows = agreement ? allRows.filter((e) => e.agreement === agreement) : allRows,
    rowsHtml = filteredRows
      .map(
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
      )
      .join(""),
    requestErrors = [dayResult, scheduleResult]
      .filter(({ status: e }) => "rejected" === e)
      .map(
        ({ reason: e }) =>
          `<div class="card card-pad"><p class="error-inline">${esc(e.message)}</p>${"BARS_LOGIN_REQUIRED" === e.code ? '<button class="btn" data-action="reconnectBars">Войти в БАРС</button>' : ""}</div>`
      )
      .join("");
  return `<div class="journal-overview stack">
    ${heading("Журнал", `${startYear}/${endYear} · ${date >= endYear + "-02-01" ? "Весенний" : "Осенний"} семестр`, `<a class="btn" href="${esc(journalUrl)}" target="_blank" rel="noreferrer">БАРС ${icon("external")}</a><button class="icon-btn" data-action="refreshJournal" aria-label="Обновить">${icon("refresh")}</button>`)}
    <div class="journal-date">
      <label class="journal-date-label" title="Выбрать дату"><input id="journal-date" aria-label="Выбрать дату" data-journal-date type="date" value="${date}" min="${firstDay}" max="${lastDay}"></label>
      ${date !== today ? '<button class="btn" data-action="journalToday">Сегодня</button>' : ""}
      ${"fulfilled" === dayResult.status ? `<button class="btn primary" data-action="journalNew">${icon("plus")}Новая пара</button>` : ""}
    </div>
    <div class="page-actions journal-toolbar"><button class="btn" data-action="journalSync">${icon("refresh")}Синхронизировать</button><button class="btn" data-action="journalCheck">${icon("check")}Проверить</button></div>
    ${agreementTabs(date, agreement)}
    <h2 class="journal-day-heading">${esc(formatDate(date, { weekday: "long" }))}</h2>
    ${requestErrors}
    ${dayResult.value?.schedule === null ? '<p class="notice neutral">РУЗ недоступен. Показаны записи БАРС без сверки с расписанием.</p>' : ""}
    ${filteredRows.length ? `<section class="card">${rowsHtml}</section>` : "rejected" === dayResult.status || (!agreement && requestErrors) ? "" : empty("agreed" === agreement ? "Согласованных пар нет" : "pending" === agreement ? "Пар на согласовании нет" : "Пар нет", "", "schedule")}
    ${announcementsHtml}
  </div>`;
}
