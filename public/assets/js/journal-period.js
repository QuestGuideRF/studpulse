import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
import { dayKey, formatDate, shiftDay, weekDays } from "./time.js?v=112";
const basePath = "/headman/bars",
  isOpen = (e) => e?.isConnected && e.closest("dialog").open,
  periodLabel = ({ from: e, to: t }) =>
    `${formatDate(e, { year: "numeric" })} — ${formatDate(t, { year: "numeric" })}`,
  normalizeSubject = (e) => e.trim().toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\s+/g, " ");
export function journalTitle(lesson) {
  const title = lesson.title || lesson.subject_title;
  if (!lesson.subgroup || /(?:подгруппа|п\s*\/\s*г\.?)[\s№]*\d+/iu.test(title)) return title;
  return title + " · " + (/^\d+$/.test(lesson.subgroup) ? "Подгруппа " + lesson.subgroup : lesson.subgroup);
}

export async function retryJournalWrite(send, isOpen, progress = () => {}) {
  try {
    return await send();
  } catch (error) {
    // Не повторяем POST с неизвестным результатом. 429 допускает повтор с тем же ключом.
    const seconds = Number(error.details?.retryAfter);
    if (error.status !== 429 || !(seconds >= 1 && seconds <= 60) || !isOpen()) throw error;
    progress(`Продолжим через ${seconds} сек.`, error);
    await new Promise((resolve) => setTimeout(resolve, 1000 * (seconds + 1)));
    if (!isOpen()) throw error;
    return send();
  }
}

export function bindJournalPeriods(ctx, date, firstDay, lastDay) {
  const initialUrl = location.href;
  let needsRefresh = false;
  const refreshIfChanged = () => {
    if (
      needsRefresh &&
      location.href === initialUrl &&
      document.querySelector("[data-journal-date]")?.value === date
    ) {
      needsRefresh = false;
      return ctx.refresh();
    }
  };
  ctx.onModalClose = refreshIfChanged;
  let checkPeriod,
    missing = [];
  const storageKey = `sp-journal-sync-subjects:${ctx.state.user.id}:${ctx.state.user.journal?.groupId || ctx.state.user.group?.code || ""}`;
  let subjectPreferences = new Map();
  try {
    subjectPreferences = new Map(JSON.parse(localStorage.getItem(storageKey) || "[]"));
  } catch {}
  ctx.actions.journalCheck = async () => {
    ctx.modal(
      "Проверка журнала",
      '<p class="muted" data-journal-check role="status">Сверяем журнал с расписанием с 1 сентября…</p>'
    );
    const t = document.querySelector("[data-journal-check]");
    try {
      const a = await ctx.api(`${basePath}/check`);
      if (!isOpen(t)) return;
      missing = a.days.flatMap((e) => e.missing);
      checkPeriod = { from: a.from, to: a.to };
      const n = a.teacherMismatches || [],
        s = n.filter((e) => e.editable);
      ctx.modal(
        "Проверка журнала",
        `<div class="stack">
        <p class="muted">${esc(periodLabel(a))}</p>
        <dl class="journal-check-summary">${Object.entries({
          empty: "Пустые дни",
          partial: "Частично",
          complete: "Заполнено",
          missing: "Не хватает пар",
        })
          .map(([e, t]) => `<div><dt>${t}</dt><dd>${esc(a.summary[e])}</dd></div>`)
          .join("")}</dl>
        ${
          a.days.length
            ? `<div class="journal-check-days">${a.days
                .map(
                  (e) => `<section>
          <a class="journal-check-day" href="/headman?date=${encodeURIComponent(e.date)}"><strong>${esc(formatDate(e.date, { weekday: "long" }))}</strong><span class="badge ${"empty" === e.status ? "" : "amber"}">${"empty" === e.status ? "Пустой день" : `Частично заполнен · ${e.saved} из ${e.planned}`}</span>${icon("chevron")}</a>
          <ul>${e.missing
            .map(
              (t) => `<li class="journal-check-lesson">
            <div><time>${esc(t.start)}</time> <span>${esc(journalTitle(t))}</span></div>
            <a class="btn" href="/headman?${esc(new URLSearchParams({ date: e.date, fill: t.id }))}">Заполнить пропуски</a>
          </li>`
            )
            .join("")}</ul>
        </section>`
                )
                .join("")}</div>`
            : `<p>${a.summary.complete ? "Все пары по расписанию внесены." : "В расписании за этот период нет пар."}</p>`
        }
        <h3>Преподаватели</h3>
        ${s.length ? '<div class="row"><button class="btn primary" type="button" data-action="journalCorrectTeachers">Исправить всё</button><p class="muted" data-teacher-fix-progress role="status"></p></div>' : ""}
        ${
          n.length
            ? `<ul class="journal-check-days">${n
                .map(
                  (e) => `<li class="journal-check-lesson"
          ${e.editable ? `data-teacher-fix-date="${esc(e.date)}" data-teacher-fix-id="${esc(e.id)}"` : ""}>
          <div><strong>${esc(formatDate(e.date))} · ${esc(e.start)} · ${esc(journalTitle(e))}</strong>
            <div>В БАРС: ${esc(e.teacher || "не указан")} · В РУЗ: ${esc(e.expectedTeacher)}</div>
            <div data-teacher-fix-result role="status"></div></div>
          ${e.editable ? "" : '<span class="muted">БАРС закрыл редактирование</span>'}
        </li>`
                )
                .join("")}</ul>`
            : "<p>В сопоставленных парах расхождений не найдено.</p>"
        }
        ${missing.some((lesson) => lesson.automatic) ? '<form class="form-grid" data-form="journalAuditFill">\n          <p data-journal-sync-progress role="status"></p>\n          <button class="btn primary" type="submit">Проверить и заполнить</button>\n        </form>' : ""}
      </div>`
      );
    } catch (e) {
      isOpen(t) && (t.textContent = e.message);
    }
  };
  ctx.actions.journalCorrectTeachers = async (button) => {
    const dialog = button.closest("dialog"),
      rows = [...dialog.querySelectorAll("[data-teacher-fix-id]")],
      progress = dialog.querySelector("[data-teacher-fix-progress]");
    button.disabled = true;
    let changed = 0,
      unchanged = 0;
    for (const [a, o] of rows.entries()) {
      if (!isOpen(button)) break;
      const i = o.querySelector("[data-teacher-fix-result]");
      progress.textContent = `Проверяем ${a + 1} из ${rows.length}…`;
      i.textContent = "Сверяем с РУЗ…";
      const d = crypto.randomUUID(),
        u = () =>
          ctx.api(`${basePath}/correct-teacher`, {
            method: "POST",
            idempotencyKey: d,
            body: { date: o.dataset.teacherFixDate, lessonId: o.dataset.teacherFixId },
          });
      try {
        const e = await retryJournalWrite(
          u,
          () => isOpen(button),
          (e) => {
            progress.textContent = e;
          }
        );
        e.saved
          ? (changed++, (needsRefresh = true), (i.textContent = `В БАРС указан ${e.teacher}.`))
          : (unchanged++, (i.textContent = "Исправление больше не требуется."));
        delete o.dataset.teacherFixId;
      } catch (e) {
        if (((i.textContent = e.message), [401, 403].includes(e.status))) break;
      }
    }
    if (!isOpen(button)) return void (await refreshIfChanged());
    const i = dialog.querySelectorAll("[data-teacher-fix-id]").length;
    progress.textContent = `Исправлено: ${changed}. Уже в порядке: ${unchanged}. Осталось: ${i}.`;
    i ? (button.disabled = false) : button.remove();
  };
  ctx.actions.journalSync = () => {
    ctx.modal(
      "Синхронизировать с БАРС",
      `<form class="form-grid" data-form="journalSyncPreview">
      <label class="field">Период<select name="period"><option value="week">Неделя выбранной даты</option><option value="month">Месяц выбранной даты</option><option value="custom">Свой диапазон</option></select></label>
      <label class="field" data-journal-anchor>Выбранная дата<input type="date" name="anchor" value="${date}" min="${firstDay}" max="${lastDay}" required></label>
      <div class="journal-form-fields" data-sync-range>
        <label class="field">С<input type="date" name="from" min="${firstDay}" max="${lastDay}" required></label>
        <label class="field">По<input type="date" name="to" min="${firstDay}" max="${lastDay}" required></label>
      </div>
      <p class="muted" data-sync-period></p>
      <details class="journal-sync-subjects"><summary>Предметы <span data-subject-count></span></summary>
        <label class="journal-sync-choice"><input type="checkbox" name="allSubjects" disabled> Выбрать все</label>
        <div class="journal-sync-options" data-subject-options></div>
      </details>
      <p class="muted" data-subject-status role="status"></p>
      <button class="btn primary" type="submit" disabled>Найти недостающие пары</button>
    </form>`
    );
    const s = document.querySelector('[data-form="journalSyncPreview"]'),
      { period: r, anchor: o, from: l, to: i, allSubjects: m } = s.elements,
      p = s.querySelector("[data-subject-options]"),
      h = s.querySelector("[data-subject-status]"),
      y = s.querySelector("[data-subject-count]"),
      f = s.querySelector('[type="submit"]');
    let b = 0;
    const g = () => [...p.querySelectorAll("input")],
      v = () => {
        const e = g(),
          t = e.filter((e) => e.checked).length;
        m.disabled = !e.length;
        m.checked = e.length > 0 && t === e.length;
        m.indeterminate = t > 0 && t < e.length;
        y.textContent = e.length ? `· ${t} из ${e.length}` : "";
        f.disabled = !t;
      };
    s.addEventListener("change", (e) => {
      (e.target !== m && "subject" !== e.target.name) ||
        (e.target === m &&
          g().forEach((e) => {
            e.checked = m.checked;
          }),
        g().forEach((e) => subjectPreferences.set(e.value, e.checked)),
        (() => {
          try {
            localStorage.setItem(storageKey, JSON.stringify([...subjectPreferences]));
          } catch {}
        })(),
        v());
    });
    const j = async () => {
        const t = ++b;
        if ((p.replaceChildren(), v(), !l.value || !i.value || l.value > i.value))
          h.textContent = "Укажите начало и конец периода.";
        else {
          h.textContent = "Загружаем предметы из расписания…";
          try {
            const a = new URLSearchParams({ from: l.value, to: i.value }),
              { items: n } = await ctx.api(`${basePath}/sync-subjects?${a}`);
            if (t !== b || !isOpen(s)) return;
            const r = new Map(n.map((e) => [normalizeSubject(e), e]));
            p.innerHTML = [...r]
              .sort((e, t) => e[1].localeCompare(t[1], "ru"))
              .map(([e, t]) => {
                return `<label class="journal-sync-choice"><input type="checkbox" name="subject" value="${esc(e)}" ${(subjectPreferences.get(e) ?? ((a = e), !/иностранн.*язык|английск|физическ.*культур|физкультур|спортивн.*секци/u.test(a))) ? "checked" : ""}> ${esc(t)}</label>`;
                var a;
              })
              .join("");
            h.textContent = r.size ? "" : "В расписании за этот период нет пар.";
            v();
          } catch (e) {
            if (t !== b || !isOpen(s)) return;
            h.textContent = e.message;
            const a = document.createElement("button");
            a.type = "button";
            a.className = "btn";
            a.textContent = "Повторить";
            a.addEventListener("click", j, { once: true });
            h.append(" ", a);
          }
        }
      },
      w = {
        week: (e) => {
          const t = weekDays(e);
          return [t[0], t[6]];
        },
        month: (e) => {
          const [t, a] = e.split("-").map(Number);
          return [e.slice(0, 7) + "-01", shiftDay(dayKey(new Date(Date.UTC(t, a, 1, 9))), -1)];
        },
      },
      S = () => {
        const e = "custom" === r.value;
        o.disabled = e;
        s.querySelector("[data-journal-anchor]").hidden = e;
        const c = o.value,
          [d, u] = e ? [c || date, c || date] : c ? w[r.value](c) : ["", ""];
        l.value = d && d < firstDay ? firstDay : d;
        i.value = !u || u <= lastDay ? u : lastDay;
        l.readOnly = i.readOnly = !e;
        s.querySelector("[data-sync-range]").hidden = !e;
        s.querySelector("[data-sync-period]").textContent =
          !e && l.value && i.value ? periodLabel({ from: l.value, to: i.value }) : "";
        j();
      };
    r.addEventListener("change", S);
    o.addEventListener("change", S);
    l.addEventListener("change", j);
    i.addEventListener("change", j);
    S();
  };
  let m,
    p = [];
  async function syncLessons(form, lessons, period, fromCheck = false) {
    const candidates = lessons
        .filter((e) => e.automatic)
        .sort((e, t) => e.date.localeCompare(t.date) || e.start.localeCompare(t.start)),
      progress = form.querySelector("[data-journal-sync-progress]"),
      syncButton = form.querySelector('[data-action="journalSync"]');
    syncButton && (syncButton.disabled = true);
    let created = 0,
      existing = 0;
    const results = new Map(
      lessons.map((e) => [
        e.id,
        {
          lesson: e,
          remaining: true,
          reason: e.automatic ? "Запись ещё не подтверждена." : "Нужен ручной выбор данных пары.",
        },
      ])
    );
    for (const [a, n] of candidates.entries()) {
      if (!isOpen(form)) break;
      progress.textContent = `Пара ${a + 1} из ${candidates.length} · ${journalTitle(n)}`;
      const submit = (review) => {
        const idempotencyKey = crypto.randomUUID();
        return retryJournalWrite(
          () =>
            ctx.api(`${basePath}/sync`, {
              method: "POST",
              idempotencyKey,
              body: { date: n.date, scheduledId: n.id, review },
            }),
          () => isOpen(form),
          (message) => {
            progress.textContent = message;
          }
        );
      };
      try {
        let result = await submit();
        if (result.status === "review") {
          if (!isOpen(form)) break;
          const marks = result.absent.length ? result.absent.join(", ") : "нет";
          const question = [
            `${formatDate(n.date)} · ${n.start}–${n.end} · ${journalTitle(n)}`,
            `${n.type} · ${result.teacher}`,
            `Студентов в списке — ${result.total}. Отсутствуют по предыдущей паре — ${marks}.`,
            "Подтвердить эти отметки для текущей пары и сохранить в БАРС?",
          ].join("\n");
          if (!result.review || !window.confirm(question) || !isOpen(form)) {
            results.get(n.id).reason = "Посещаемость не подтверждена.";
            continue;
          }
          result = await submit(result.review);
        }
        if (result.status === "created") {
          ++created;
          needsRefresh = true;
          results.get(n.id).remaining = false;
        } else if (result.status === "exists") {
          ++existing;
          results.get(n.id).remaining = false;
        } else if (result.status === "skipped") results.get(n.id).remaining = false;
        else {
          if (result.status !== "manual") throw new Error("БАРС не подтвердил результат записи.");
          results.get(n.id).reason = result.reason;
        }
      } catch (e) {
        needsRefresh = true;
        results.get(n.id).reason = "NETWORK_ERROR" === e.code ? "Сервер не подтвердил запись." : e.message;
      }
    }
    if (!isOpen(form)) return void (await refreshIfChanged());
    let remaining = [...results.values()].filter((e) => e.remaining),
      verified = false;
    progress.textContent = "Сверяем оставшиеся пары с БАРС…";
    try {
      remaining = (await ctx.api(`${basePath}/check?${new URLSearchParams(period)}`)).days
        .flatMap((e) => e.missing)
        .filter((e) => fromCheck || results.has(e.id))
        .map((e) => ({ lesson: e, reason: results.get(e.id)?.reason || "Пара пока отсутствует в журнале." }));
      verified = true;
    } catch {}
    if (!isOpen(form)) return void (await refreshIfChanged());
    const title = fromCheck ? "Заполнение завершено" : "Синхронизация завершена";
    ctx.modal(
      title,
      `<div class="stack">
      <p>Записано в БАРС · ${created}</p>
      ${existing ? `<p>Уже были в журнале · ${existing}</p>` : ""}
      ${verified ? `<p>Осталось заполнить · ${remaining.length}</p>` : `<p class="muted">Повторная сверка недоступна. Без подтверждения · ${remaining.length}</p>`}
      ${remaining.length ? `<ul class="journal-sync-manual">${remaining.map(({ lesson: e, reason: t }) => `<li><a href="/headman?${esc(new URLSearchParams({ date: e.date, fill: e.id }))}">${esc(formatDate(e.date))} · ${esc(e.start)} · ${esc(journalTitle(e))}</a><p class="muted">${esc(t)}</p></li>`).join("")}</ul>` : ""}
      <button class="btn" type="button" data-action="closeModal">Готово</button>
    </div>`
    );
  }
  ctx.actions["form:journalSyncPreview"] = async (fields, form) => {
    const range = { from: fields.get("from"), to: fields.get("to") };
    if (range.from > range.to) throw new Error("Конец периода должен быть не раньше начала.");
    const subjects = new Set(fields.getAll("subject"));
    if (!subjects.size) throw new Error("Выберите хотя бы один предмет.");
    const comparison = await ctx.api(`${basePath}/check?${new URLSearchParams(range)}`);
    if (!isOpen(form)) return;
    p = comparison.days.flatMap((e) => e.missing).filter((e) => subjects.has(normalizeSubject(e.title)));
    m = { from: comparison.from, to: comparison.to };
    const automatic = p.filter((e) => e.automatic).length,
      manual = p.length - automatic;
    ctx.modal(
      "Синхронизировать с БАРС",
      `<form class="form-grid" data-form="journalSyncRun">
      <p class="muted">${esc(periodLabel(comparison))}</p>
      <p>${p.length ? `К добавлению · ${automatic}` : "По выбранным предметам недостающих пар нет."}</p>
      ${manual ? `<p class="muted">Нужно заполнить вручную · ${manual}</p>` : ""}
      ${automatic ? '<p class="muted">Новые пары получат статус «На рассмотрении». Для каждой пары проверьте предложенные отметки и подтвердите запись. Если данных недостаточно, заполните пару вручную.</p><p data-journal-sync-progress role="status"></p>\n      <button class="btn primary" type="submit">Проверить отметки</button>' : ""}
      <button class="btn" type="button" data-action="journalSync">Изменить период</button>
    </form>`
    );
  };
  ctx.actions["form:journalSyncRun"] = (e, t) => syncLessons(t, p, m);
  ctx.actions["form:journalAuditFill"] = (e, t) => syncLessons(t, missing, checkPeriod, true);
}
