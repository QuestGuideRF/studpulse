import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
import { dayKey, formatDate, shiftDay, weekDays } from "./time.js?v=112";
const R = "/headman/bars",
  $ = (e) => e?.isConnected && e.closest("dialog").open,
  T = ({ from: e, to: t }) => `${formatDate(e, { year: "numeric" })} — ${formatDate(t, { year: "numeric" })}`,
  J = (e) => e.trim().toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\s+/g, " ");
export async function retryJournalWrite(e, t, a = () => {}) {
  try {
    return await e();
  } catch (n) {
    const s = Number(n.details?.retryAfter),
      r = 429 === n.status && s >= 1 && s <= 60,
      o = "BARS_WRITE_UNCONFIRMED" === n.code && true === n.details?.retryAllowed;
    if (
      (!r && !o) ||
      !t() ||
      (a(r ? `Продолжим через ${s} сек.` : "Пара пока отсутствует в БАРС. Проверяем и пробуем ещё раз…", n),
      await new Promise((e) => setTimeout(e, r ? 1e3 * (s + 1) : 700)),
      !t())
    )
      throw n;
    return e();
  }
}
export function bindJournalPeriods(e, t, a, n) {
  const s = location.href;
  let r = false;
  const o = () => {
    if (r && location.href === s && document.querySelector("[data-journal-date]")?.value === t) {
      r = false;
      return e.refresh();
    }
  };
  e.onModalClose = o;
  let l,
    i = [];
  const d = `sp-journal-sync-subjects:${e.state.user.id}:${e.state.user.journal?.groupId || e.state.user.group?.code || ""}`;
  let u = new Map();
  try {
    u = new Map(JSON.parse(localStorage.getItem(d) || "[]"));
  } catch {}
  e.actions.journalCheck = async () => {
    e.modal(
      "Проверка журнала",
      '<p class="muted" data-journal-check role="status">Сверяем журнал с расписанием с 1 сентября…</p>'
    );
    const t = document.querySelector("[data-journal-check]");
    try {
      const a = await e.api(`${R}/check`);
      if (!$(t)) return;
      i = a.days.flatMap((e) => e.missing);
      l = { from: a.from, to: a.to };
      const n = a.teacherMismatches || [],
        s = n.filter((e) => e.editable);
      e.modal(
        "Проверка журнала",
        `<div class="stack">\n        <p class="muted">${esc(T(a))}</p>\n        <dl class="journal-check-summary">${Object.entries(
          { empty: "Пустые дни", partial: "Частично", complete: "Заполнено", missing: "Не хватает пар" }
        )
          .map(([e, t]) => `<div><dt>${t}</dt><dd>${esc(a.summary[e])}</dd></div>`)
          .join(
            ""
          )}</dl>\n        ${a.days.length ? `<div class="journal-check-days">${a.days.map((e) => `<section>\n          <a class="journal-check-day" href="/headman?date=${encodeURIComponent(e.date)}"><strong>${esc(formatDate(e.date, { weekday: "long" }))}</strong><span class="badge ${"empty" === e.status ? "" : "amber"}">${"empty" === e.status ? "Пустой день" : `Частично заполнен · ${e.saved} из ${e.planned}`}</span>${icon("chevron")}</a>\n          <ul>${e.missing.map((t) => `<li class="journal-check-lesson">\n            <div><time>${esc(t.start)}</time> <span>${esc(t.title)}</span></div>\n            <a class="btn" href="/headman?${esc(new URLSearchParams({ date: e.date, fill: t.id }))}">Заполнить пропуски</a>\n          </li>`).join("")}</ul>\n        </section>`).join("")}</div>` : `<p>${a.summary.complete ? "Все пары по расписанию внесены." : "В расписании за этот период нет пар."}</p>`}\n        <h3>Преподаватели</h3>\n        ${s.length ? '<div class="row"><button class="btn primary" type="button" data-action="journalCorrectTeachers">Исправить всё</button><p class="muted" data-teacher-fix-progress role="status"></p></div>' : ""}\n        ${n.length ? `<ul class="journal-check-days">${n.map((e) => `<li class="journal-check-lesson"\n          ${e.editable ? `data-teacher-fix-date="${esc(e.date)}" data-teacher-fix-id="${esc(e.id)}"` : ""}>\n          <div><strong>${esc(formatDate(e.date))} · ${esc(e.start)} · ${esc(e.title)}</strong>\n            <div>В БАРС: ${esc(e.teacher || "не указан")} · В РУЗ: ${esc(e.expectedTeacher)}</div>\n            <div data-teacher-fix-result role="status"></div></div>\n          ${e.editable ? "" : '<span class="muted">БАРС закрыл редактирование</span>'}\n        </li>`).join("")}</ul>` : "<p>В сопоставленных парах расхождений не найдено.</p>"}\n        ${i.length ? '<form class="form-grid" data-form="journalAuditFill">\n          <p data-journal-sync-progress role="status"></p>\n          <button class="btn primary" type="submit">Заполнить всё</button>\n        </form>' : ""}\n      </div>`
      );
    } catch (e) {
      $(t) && (t.textContent = e.message);
    }
  };
  e.actions.journalCorrectTeachers = async (t) => {
    const a = t.closest("dialog"),
      n = [...a.querySelectorAll("[data-teacher-fix-id]")],
      s = a.querySelector("[data-teacher-fix-progress]");
    t.disabled = true;
    let c = 0,
      l = 0;
    for (const [a, o] of n.entries()) {
      if (!$(t)) break;
      const i = o.querySelector("[data-teacher-fix-result]");
      s.textContent = `Проверяем ${a + 1} из ${n.length}…`;
      i.textContent = "Сверяем с РУЗ…";
      const d = crypto.randomUUID(),
        u = () =>
          e.api(`${R}/correct-teacher`, {
            method: "POST",
            idempotencyKey: d,
            body: { date: o.dataset.teacherFixDate, lessonId: o.dataset.teacherFixId },
          });
      try {
        const e = await retryJournalWrite(
          u,
          () => $(t),
          (e) => {
            s.textContent = e;
          }
        );
        e.saved
          ? (c++, (r = !0), (i.textContent = `В БАРС указан ${e.teacher}.`))
          : (l++, (i.textContent = "Исправление больше не требуется."));
        delete o.dataset.teacherFixId;
      } catch (e) {
        if (((i.textContent = e.message), [401, 403].includes(e.status))) break;
      }
    }
    if (!$(t)) return void (await o());
    const i = a.querySelectorAll("[data-teacher-fix-id]").length;
    s.textContent = `Исправлено: ${c}. Уже в порядке: ${l}. Осталось: ${i}.`;
    i ? (t.disabled = !1) : t.remove();
  };
  e.actions.journalSync = () => {
    e.modal(
      "Синхронизировать с БАРС",
      `<form class="form-grid" data-form="journalSyncPreview">\n      <label class="field">Период<select name="period"><option value="week">Неделя выбранной даты</option><option value="month">Месяц выбранной даты</option><option value="custom">Свой диапазон</option></select></label>\n      <label class="field" data-journal-anchor>Выбранная дата<input type="date" name="anchor" value="${t}" min="${a}" max="${n}" required></label>\n      <div class="journal-form-fields" data-sync-range>\n        <label class="field">С<input type="date" name="from" min="${a}" max="${n}" required></label>\n        <label class="field">По<input type="date" name="to" min="${a}" max="${n}" required></label>\n      </div>\n      <p class="muted" data-sync-period></p>\n      <details class="journal-sync-subjects"><summary>Предметы <span data-subject-count></span></summary>\n        <label class="journal-sync-choice"><input type="checkbox" name="allSubjects" disabled> Выбрать все</label>\n        <div class="journal-sync-options" data-subject-options></div>\n      </details>\n      <p class="muted" data-subject-status role="status"></p>\n      <button class="btn primary" type="submit" disabled>Найти недостающие пары</button>\n    </form>`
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
        g().forEach((e) => u.set(e.value, e.checked)),
        (() => {
          try {
            localStorage.setItem(d, JSON.stringify([...u]));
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
              { items: n } = await e.api(`${R}/sync-subjects?${a}`);
            if (t !== b || !$(s)) return;
            const r = new Map(n.map((e) => [J(e), e]));
            p.innerHTML = [...r]
              .sort((e, t) => e[1].localeCompare(t[1], "ru"))
              .map(([e, t]) => {
                return `<label class="journal-sync-choice"><input type="checkbox" name="subject" value="${esc(e)}" ${(u.get(e) ?? ((a = e), !/иностранн.*язык|английск|физическ.*культур|физкультур|спортивн.*секци/u.test(a))) ? "checked" : ""}> ${esc(t)}</label>`;
                var a;
              })
              .join("");
            h.textContent = r.size ? "" : "В расписании за этот период нет пар.";
            v();
          } catch (e) {
            if (t !== b || !$(s)) return;
            h.textContent = e.message;
            const a = document.createElement("button");
            a.type = "button";
            a.className = "btn";
            a.textContent = "Повторить";
            a.addEventListener("click", j, { once: !0 });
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
          [d, u] = e ? [c || t, c || t] : c ? w[r.value](c) : ["", ""];
        l.value = d && d < a ? a : d;
        i.value = !u || u <= n ? u : n;
        l.readOnly = i.readOnly = !e;
        s.querySelector("[data-sync-range]").hidden = !e;
        s.querySelector("[data-sync-period]").textContent =
          !e && l.value && i.value ? T({ from: l.value, to: i.value }) : "";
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
  async function h(t, a, n, s = false) {
    const l = a
        .filter((e) => e.automatic)
        .sort((e, t) => e.date.localeCompare(t.date) || e.start.localeCompare(t.start)),
      i = t.querySelector("[data-journal-sync-progress]"),
      d = t.querySelector('[data-action="journalSync"]');
    d && (d.disabled = true);
    let u = 0,
      m = 0;
    const p = new Map(
      a.map((e) => [
        e.id,
        {
          lesson: e,
          remaining: true,
          reason: e.automatic ? "Запись ещё не подтверждена." : "Нужен ручной выбор данных пары.",
        },
      ])
    );
    for (const [a, n] of l.entries()) {
      if (!$(t)) break;
      i.textContent = `Пара ${a + 1} из ${l.length} · ${n.title}`;
      const s = crypto.randomUUID(),
        o = () =>
          e.api(`${R}/sync`, { method: "POST", idempotencyKey: s, body: { date: n.date, scheduledId: n.id } });
      try {
        const e = await retryJournalWrite(
          o,
          () => $(t),
          (e) => {
            i.textContent = e;
          }
        );
        if ("created" === e.status) {
          ++u;
          r = true;
          p.get(n.id).remaining = false;
        } else if ("exists" === e.status) {
          ++m;
          p.get(n.id).remaining = false;
        } else if ("skipped" === e.status) p.get(n.id).remaining = false;
        else {
          if ("manual" !== e.status) throw new Error("БАРС не подтвердил результат записи.");
          p.get(n.id).reason = e.reason;
        }
      } catch (e) {
        r = true;
        p.get(n.id).reason = "NETWORK_ERROR" === e.code ? "Сервер не подтвердил запись." : e.message;
      }
    }
    if (!$(t)) return void (await o());
    let h = [...p.values()].filter((e) => e.remaining),
      y = false;
    i.textContent = "Сверяем оставшиеся пары с БАРС…";
    try {
      h = (await e.api(`${R}/check?${new URLSearchParams(n)}`)).days
        .flatMap((e) => e.missing)
        .filter((e) => s || p.has(e.id))
        .map((e) => ({ lesson: e, reason: p.get(e.id)?.reason || "Пара пока отсутствует в журнале." }));
      y = true;
    } catch {}
    if (!$(t)) return void (await o());
    const f = s ? "Заполнение завершено" : "Синхронизация завершена";
    e.modal(
      f,
      `<div class="stack">\n      <p>Записано в БАРС · ${u}</p>\n      ${m ? `<p>Уже были в журнале · ${m}</p>` : ""}\n      ${y ? `<p>Осталось заполнить · ${h.length}</p>` : `<p class="muted">Повторная сверка недоступна. Без подтверждения · ${h.length}</p>`}\n      ${h.length ? `<ul class="journal-sync-manual">${h.map(({ lesson: e, reason: t }) => `<li><a href="/headman?${esc(new URLSearchParams({ date: e.date, fill: e.id }))}">${esc(formatDate(e.date))} · ${esc(e.start)} · ${esc(e.title)}</a><p class="muted">${esc(t)}</p></li>`).join("")}</ul>` : ""}\n      <button class="btn" type="button" data-action="closeModal">Готово</button>\n    </div>`
    );
  }
  e.actions["form:journalSyncPreview"] = async (t, a) => {
    const n = { from: t.get("from"), to: t.get("to") };
    if (n.from > n.to) throw new Error("Конец периода должен быть не раньше начала.");
    const s = new Set(t.getAll("subject"));
    if (!s.size) throw new Error("Выберите хотя бы один предмет.");
    const r = await e.api(`${R}/check?${new URLSearchParams(n)}`);
    if (!$(a)) return;
    p = r.days.flatMap((e) => e.missing).filter((e) => s.has(J(e.title)));
    m = { from: r.from, to: r.to };
    const o = p.filter((e) => e.automatic).length,
      l = p.length - o;
    e.modal(
      "Синхронизировать с БАРС",
      `<form class="form-grid" data-form="journalSyncRun">\n      <p class="muted">${esc(T(r))}</p>\n      <p>${p.length ? `К добавлению · ${o}` : "По выбранным предметам недостающих пар нет."}</p>\n      ${l ? `<p class="muted">Нужно заполнить вручную · ${l}</p>` : ""}\n      ${o ? '<p class="muted">Новые пары получат статус «На рассмотрении». Отметки переносятся с предыдущей пары. Если их не удастся проверить, пара останется в списке для ручного заполнения.</p><p data-journal-sync-progress role="status"></p>\n      <button class="btn primary" type="submit">Записать в БАРС</button>' : ""}\n      <button class="btn" type="button" data-action="journalSync">Изменить период</button>\n    </form>`
    );
  };
  e.actions["form:journalSyncRun"] = (e, t) => h(t, p, m);
  e.actions["form:journalAuditFill"] = (e, t) => h(t, i, l, true);
}
