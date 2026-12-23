import { icon } from "./icons.js?v=115";
import {
  esc,
  heading,
  blocked,
  empty,
  freshness,
  lessonsHtml,
  weekStrip,
  drawLessonLink,
  ruzRoomLink,
  lessonMaterialsButton,
  lessonTeacherButton,
} from "./ui.js?v=116";
import { dateValue, dayKey, shiftDay, weekDays, formatDate, time, lessonState } from "./time.js?v=112";
import {
  readPlanCache,
  watchSchedule,
  readSchedule,
  hasSavedSchedule,
  belongsToOfflineOwner,
} from "./offline.js?v=124";
import { endpoint } from "./api.js?v=130";
const scheduleTools = () => import("./schedule-tools.js?v=118");
async function openScheduleQr(ctx, button) {
  const { openQrScanner } = await import("./pages-qr.js?v=116");
  button.isConnected && !document.querySelector("dialog[open]") && openQrScanner(ctx);
}
function academicWeek(date) {
  const [year, month] = date.split("-").map(Number),
    start = month >= 9 ? `${year}-09-01` : month >= 2 ? `${year}-02-01` : year - 1 + "-09-01",
    week = (Date.parse(weekDays(date)[0]) - Date.parse(weekDays(start)[0])) / 6048e5;
  return Math.floor(week) + 1;
}
export async function renderPage(ctx, path) {
  if (
    (("/grades" === path ||
      "/bars" === path ||
      path.startsWith("/subjects/") ||
      path.startsWith("/teachers/")) &&
      (ctx.actions.ruzTeacher = async (t) => {
        const { bindRuzTeacher: a } = await scheduleTools();
        if (t.isConnected) {
          a(ctx);
          return ctx.actions.ruzTeacher(t);
        }
      }),
    "/schedule" === path)
  )
    return (async function (ctx) {
      ctx.actions.openScheduleQr = (t) => openScheduleQr(ctx, t);
      const params = new URLSearchParams(location.search),
        requestedDate = params.get("date"),
        requestedDay = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate ?? "")
          ? new Date(requestedDate + "T12:00:00+03:00")
          : null,
        date =
          requestedDay && Number.isFinite(requestedDay.getTime()) && dayKey(requestedDay) === requestedDate
            ? requestedDate
            : dayKey(),
        today = dayKey(),
        days = weekDays(date),
        goToDay = (t) => ctx.navigate(`/schedule?date=${t}`),
        shiftWeek = (e) => goToDay(shiftDay(days[0], 7 * e)),
        changeDay = (e) => goToDay(shiftDay(date, e));
      ctx.actions.prevDay = () => changeDay(-1);
      ctx.actions.nextDay = () => changeDay(1);
      ctx.actions.prevWeek = () => shiftWeek(-1);
      ctx.actions.nextWeek = () => shiftWeek(1);
      ctx.actions.today = () => ctx.navigate(`/schedule?date=${dayKey()}`);
      ctx.actions.day = (t) => ctx.navigate(`/schedule?date=${t.dataset.value}`);
      const l = async (t) => {
        const { openLessonMaterials: a } = await import("./pages-workspace.js?v=148");
        await a(ctx, t);
      };
      let schedule;
      ctx.actions.lessonMaterials = (e) => l(e.dataset.value);
      let h,
        v,
        m = false,
        p = "";
      const [{ bindRuzTeacher, markControlLessons }, b] = await Promise.all([
        scheduleTools(),
        (async function (e, t, a = t) {
          const s = e.state.cacheOwner,
            n = `${t}:${a}`,
            i = async () => {
              const e = await readSchedule(s, n);
              return {
                result: e?.data,
                savedAt: e?.savedAt,
                offline: true,
                hasSaved: !!e || (await hasSavedSchedule(s)),
              };
            };
          if (!navigator.onLine) return i();
          try {
            const o = await e.api(`/schedule?from=${t}&to=${a}`);
            return belongsToOfflineOwner(s, o) && !e.offlineData
              ? { result: o, savedAt: o.observedAt, offline: false }
              : i();
          } catch (e) {
            if (0 === e.status || e.status >= 500 || "BARS_LOGIN_REQUIRED" === e.code) {
              const t = await i();
              if (t.hasSaved || 0 === e.status || !navigator.onLine) return t;
            }
            throw e;
          }
        })(ctx, days[0], days[6]).catch((e) => {
          if ("BLOCKED_EXTERNAL" === e.code) return null;
          if (!e.code?.startsWith("RUZ_")) throw e;
          return (p = e.message), null;
        }),
      ]);
      bindRuzTeacher(ctx);
      b && ({ result: schedule, offline: m, savedAt: h, hasSaved: v } = b);
      if (m) ctx.offlineData = true;
      const w = !m || schedule?.details?.offlineDays?.includes(date);
      schedule &&
        (schedule = {
          ...schedule,
          items: schedule.items.filter((e) => dayKey(dateValue(e.start_at)) === date),
        });
      const y = (e, t) =>
        (t
          ? '<p class="notice neutral">Показано сохранённое расписание РУЗ. Обновление недоступно.</p>'
          : "") + lessonsHtml(e, "", !m, true);
      const cardSignature = (items, stale) =>
        JSON.stringify([items, stale], (name, value) => (name === "last_synced_at" ? undefined : value));
      let signature = cardSignature(schedule?.items || [], !!schedule?.details?.stale);
      const byId = new Map((schedule?.items || []).map((e) => [e.id, e])),
        lessonCountdown = (lesson, now = Date.now()) => {
          const state = lessonState(lesson, now);
          if ("cancelled" === state) return "Занятие отменено";
          if ("past" === state) return "Занятие завершено";
          const start = Number(dateValue(lesson.start_at)),
            end = Number(dateValue(lesson.end_at)),
            minutes = Math.ceil(("current" === state ? end - now : start - now) / 6e4),
            days = Math.floor(minutes / 1440),
            hours = Math.floor(minutes / 60) % 24,
            parts = [days && `${days} дн.`, hours && `${hours} ч`, (minutes % 60) + " мин"]
              .filter(Boolean)
              .join(" ");
          return "current" === state ? `Занятие идёт · до конца ${parts}` : `До начала ${parts}`;
        };
      ctx.actions.lessonTeacherDetails = (t) => {
        const a = byId.get(t.dataset.value);
        if (a?.teacher_name)
          return "ruz" !== a.source && a.teacher_id
            ? ctx.navigate(`/teachers/${encodeURIComponent(a.teacher_id)}`)
            : ctx.actions.ruzTeacher({
                dataset: { value: a.teacher_name, date: dayKey(dateValue(a.start_at)) },
              });
      };
      let updateTimers;
      ctx.actions.lessonDetails = (t) => {
        const a = byId.get(t.dataset.value);
        a &&
          ctx.modal(
            a.subject_title,
            `<div class="stack lesson-details">
      <p class="muted">${esc([a.class_type, a.subgroup_name].filter(Boolean).join(" · "))}</p>
      <p>${esc(formatDate(a.start_at, { weekday: "long" }))} · ${esc(time(a.start_at))}–${esc(time(a.end_at))}</p>
      <p class="badge accent" data-lesson-timing="${esc(a.id)}">${esc(lessonCountdown(a))}</p>
      <div class="row">${a.official_room_code ? (m ? esc(a.official_room_code) : ruzRoomLink(a.official_room_code)) : ""}${m ? esc(a.teacher_name) : lessonTeacherButton(a)}</div>
      ${m ? "" : lessonMaterialsButton(a)}
      ${m ? "" : drawLessonLink(a)}
    </div>`,
          );
        updateTimers?.();
      };
      ctx.onChange = (t) => {
        "schedule-date" === t.target.id && t.target.value && ctx.navigate(`/schedule?date=${t.target.value}`);
      };
      ctx.mounted = () => {
        const container = document.querySelector("#schedule-content");
        markControlLessons(container, schedule?.items || []);
        const n = (t) => {
          if (t.target.closest("button,a,input,select,textarea")) return;
          const a = t.target.closest("[data-lesson-card]");
          a && ctx.actions.lessonDetails({ dataset: { value: a.dataset.lessonCard } });
        };
        ctx.scheduleGroup = schedule?.details?.group;
        const collectTimers = () => [...container.querySelectorAll("[data-lesson-card]")].map((card) => {
          const lesson = byId.get(card.dataset.lessonCard);
          return {
            card,
            lesson,
            progress: card.querySelector(".lesson-progress"),
            start: Number(dateValue(lesson.start_at)),
            end: Number(dateValue(lesson.end_at)),
          };
        });
        let timers = collectTimers();
        let tick;
        const r = () => {
          clearTimeout(tick);
          if (document.hidden || !ctx.isCurrent()) return;
          const e = Date.now();
          let next = Infinity;
          for (const timer of timers) {
            const { card, lesson, progress, start, end } = timer;
            // Повторно определяем состояние только при переходе границы занятия
            // или переводе системных часов назад.
            if (!timer.state || e >= timer.until || e < timer.since) {
              const state = lessonState(lesson, e);
              timer.since = state === "current" ? start : state === "past" ? end : -Infinity;
              timer.until = state === "future" ? start : state === "current" ? end : Infinity;
              timer.state = state;
              progress.hidden = state !== "current";
              card.classList.toggle("current", state === "current");
              card.classList.toggle("past", state === "past");
            }
            next = Math.min(next, timer.until - e);
            if (timer.state === "current") {
              progress.value = ((e - start) / (end - start)) * 100;
              next = Math.min(next, 1000);
            }
          }
          const label = document.querySelector("dialog[open] [data-lesson-timing]");
          const lesson = label && byId.get(label.dataset.lessonTiming);
          if (lesson) {
            const text = lessonCountdown(lesson, e);
            if (label.textContent !== text) label.textContent = text;
            const start = Number(dateValue(lesson.start_at));
            const remaining = (start > e ? start : Number(dateValue(lesson.end_at))) - e;
            if (lesson.status !== "cancelled" && remaining > 0) next = Math.min(next, remaining % 60000 || 60000);
          }
          if (Number.isFinite(next)) tick = setTimeout(r, Math.min(86400000, Math.max(50, next)));
        };
        let pendingWeek;
        updateTimers = r;
        r();
        const flushWeek = () => {
          if (!pendingWeek || !ctx.isCurrent() || document.querySelector("dialog[open]")) return;
          const { week: t, fallback: n } = pendingWeek;
          pendingWeek = null;
          const i = container.querySelector("[data-schedule-lessons]");
          if (!i?.isConnected || !belongsToOfflineOwner(ctx.state.cacheOwner, t)) return;
          const c = t.details?.academicWeeks?.[date] ?? academicWeek(date),
            l = container.closest(".schedule-overview")?.querySelector(".schedule-week-number");
          l &&
            l.textContent !== String(c) &&
            ((l.querySelector("strong").textContent = c),
            (l.title = c + "-я учебная неделя"),
            l.setAttribute("aria-label", l.title));
          const u = container.querySelector(".schedule-utilities .muted");
          u && t.details?.group && (u.textContent = t.details.group);
          const h = t.items.filter((e) => dayKey(dateValue(e.start_at)) === date),
            v = !(!t.details?.stale && !n),
            m = cardSignature(h, v);
          if (m !== signature) {
            signature = m;
            byId.clear();
            for (const e of h) byId.set(e.id, e);
            i.innerHTML = y(h, v);
            markControlLessons(i, h);
            timers = collectTimers();
            r();
          }
        };
        document.addEventListener("close", flushWeek, true);
        const observation = (week) =>
          Date.parse(week?.details?.dayObservedAt?.[date] ?? week?.observedAt) || 0;
        let newest = observation(schedule);
        let sequence = 0;
        const applyWeek = (week, fallback, request) => {
          if (!week || !ctx.isCurrent() || !belongsToOfflineOwner(ctx.state.cacheOwner, week)) return;
          const seen = observation(week);
          if (seen < newest || (seen === newest && request !== sequence)) return;
          newest = seen;
          pendingWeek = { week, fallback };
          flushWeek();
        };
        ctx.refreshSchedule = async (revalidate = true) => {
          if (!container.isConnected || m) return;
          const request = ++sequence;
          let fallback = false;
          const week = await ctx.api(`/schedule?from=${days[0]}&to=${days[6]}`, {
            revalidate,
            onCachedFallback: () => {
              fallback = true;
            },
          });
          applyWeek(week, fallback, request);
        };
        const stopWatching = watchSchedule(async (days) => {
          if (!ctx.isCurrent()) return;
          if (!days) {
            ++sequence;
            pendingWeek = null;
            return ctx.refresh();
          }
          if (m || !days.includes(date)) return;
          const request = ++sequence;
          const cached = await readPlanCache(ctx.state.cacheOwner, date);
          if (cached) applyWeek(cached.data, false, request);
        });
        const resume = () => {
          r();
          if (!navigator.onLine || document.hidden || !ctx.isCurrent()) return;
          if (m) return ctx.refresh();
          ctx.refreshSchedule(false).catch(() => {});
        };
        document.addEventListener("visibilitychange", resume);

        container.addEventListener("click", n);
        let touchStart = null;
        const f = (e) => {
            touchStart = e.changedTouches[0];
          },
          $ = (e) => {
            if (!touchStart) return;
            const t = e.changedTouches[0],
              a = t.clientX - touchStart.clientX,
              s = t.clientY - touchStart.clientY;
            touchStart = null;
            Math.abs(a) > 80 && Math.abs(a) > 1.5 * Math.abs(s) && changeDay(a < 0 ? 1 : -1);
          },
          b = (e) => {
            /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) ||
              document.querySelector("dialog[open]") ||
              ("ArrowLeft" === e.key && changeDay(-1), "ArrowRight" === e.key && changeDay(1));
          };
        container.addEventListener("touchstart", f, { passive: true });
        container.addEventListener("touchend", $, { passive: true });
        document.addEventListener("keydown", b);
        ctx.cleanup = () => {
          stopWatching();
          document.removeEventListener("visibilitychange", resume);
          clearTimeout(tick);
          document.removeEventListener("close", flushWeek, true);
          container.removeEventListener("click", n);
          document.removeEventListener("keydown", b);
          container?.removeEventListener("touchstart", f);
          container?.removeEventListener("touchend", $);
        };
        const w = params.get("materialLesson");
        if (!m && /^[a-f0-9-]{36}$/i.test(w || "")) {
          const t = new URL(location.href);
          t.searchParams.delete("materialLesson");
          history.replaceState(history.state, "", t);
          l(w).catch((t) => ctx.toast(t.message, true));
        }
      };
      const j =
          !m || (schedule && w)
            ? schedule
              ? y(schedule.items, schedule.details?.stale)
              : p
                ? empty(
                    "Расписание недоступно",
                    p,
                    "schedule",
                    '<a class="btn" href="https://ts.mpei.ru/ruz/main" target="_blank" rel="noreferrer">Открыть РУЗ МЭИ</a>',
                  )
                : blocked("Расписание")
            : empty(v ? "Дата вне сохранённого расписания" : "Нет сохранённых данных", "", "wifi"),
        group =
          schedule?.details?.group ||
          ctx.state.user.universityProfile?.group ||
          ctx.state.user.group?.code ||
          "Группа не указана",
        weekNumber = schedule?.details?.academicWeeks?.[date] ?? academicWeek(date);
      return `<div class="schedule-overview">
    ${heading(
      "Расписание",
      "",
      `
      ${m ? "" : `<a class="schedule-shortcut" href="/attendance/scan" data-action="openScheduleQr">${icon("qr")}<span>QR</span></a>`}
      <span class="schedule-shortcut schedule-week-number" role="img" aria-label="${weekNumber}-я учебная неделя" title="${weekNumber}-я учебная неделя"><strong>${weekNumber}</strong></span>
      ${m ? "" : `<a class="schedule-shortcut" href="/map">${icon("map")}<span>Карта</span></a>`}

    `,
    )}
    ${m ? `<div class="notice neutral mb">${icon("wifi")}<span>Офлайн · сохранённые данные${h ? ` · Последняя синхронизация ${esc(formatDate(h, { hour: "2-digit", minute: "2-digit" }))}` : ""}</span></div>` : ""}
    <div class="schedule-days">
      <button class="icon-btn" data-action="prevWeek" aria-label="Предыдущая неделя">${icon("left")}</button>
      ${weekStrip(date)}
      <button class="icon-btn" data-action="nextWeek" aria-label="Следующая неделя">${icon("chevron")}</button>
    </div>
    <section id="schedule-content" aria-label="Занятия">
      <div class="schedule-day-head"><h2>${esc(formatDate(date, { weekday: "long" }))}</h2>
      <button class="btn ${date === today ? "soft" : ""}" data-action="today">Сегодня</button></div>
      <div data-schedule-lessons>${j}</div>
      <div class="schedule-utilities"><span class="muted">${esc(group)}</span><label><span class="sr-only">Выбрать дату</span><input class="date-input" id="schedule-date" type="date" value="${esc(date)}"></label>${schedule && !m ? `<a class="icon-btn" href="${endpoint(`/calendar.ics?from=${days[0]}&to=${shiftDay(days[6], 21)}`)}" download aria-label="Скачать календарь">${icon("download")}</a>` : ""}</div>
    </section>
  </div>`;
    })(ctx);
  if ("/grades" === path) return showGrades(ctx);
  if ("/rating" === path) {
    const t = new URLSearchParams(location.search);
    return `<div class="rating-overview">${("bars" !== t.get("view") && (t.has("view") || !t.has("metric"))) || t.has("student") || t.has("subject") ? await (await import("./group-rating.js?v=141")).renderGroupRating(ctx, t) : await showRating(ctx, "/rating?view=bars")}</div>`;
  }
  return "/attendance" === path
    ? showAttendance(ctx)
    : "/bars" === path
      ? (await loadBars()).barsCabinet(ctx, {
          attendance: showAttendance,
          grades: showGrades,
          "rating-study": showRating,
        })
      : path.startsWith("/subjects/")
        ? (async function (e, t) {
            const a = await e.api(`/subjects/${t}`),
              s = new URLSearchParams(location.search).get("tab") || "overview";
            e.actions.favoriteSubject = async () => {
              const a = new Set(e.state.settings.favorites);
              a.has(t) ? a.delete(t) : a.add(t);
              const s = await e.api("/settings", {
                method: "PATCH",
                body: {
                  revision: e.state.settingsRevision,
                  preferences: { ...e.state.settings, favorites: [...a] },
                },
              });
              e.state.settings = s.preferences;
              e.state.settingsRevision = s.revision;
              e.toast("Избранное сохранено");
              await e.refresh();
            };
            let n = "";
            if ("notes" === s)
              n = `<a class="btn" href="/notes?subject=${t}">${icon("book")}Открыть блокноты предмета</a>`;
            else if ("topics" === s)
              n = `<section class="card">${a.topics.length ? a.topics.map((e, t) => `<div class="list-item"><span class="badge accent">${t + 1}</span><div class="list-item-main"><h3>${esc("string" == typeof e ? e : e.title)}</h3></div></div>`).join("") : empty("Темы не предоставлены", "Содержимое курса появится при доступном разрешённом источнике.", "book")}</section>`;
            else if ("grades" === s) {
              const [a, { renderGradeBook: s }] = await Promise.all([loadResource(e, "grades"), loadBars()]);
              n = `<section class="card card-pad">${a ? s(e, a, "Оценки", t) : blocked("Оценки")}</section>`;
            } else if (["homework", "materials"].includes(s))
              n = await (await import("./pages-workspace.js?v=148")).renderEmbedded(e, s, t);
            else {
              let s;
              try {
                s = await e.api(`/schedule?from=${dayKey()}&to=${shiftDay(dayKey(), 7)}`);
              } catch (e) {
                if ("BLOCKED_EXTERNAL" !== e.code) throw e;
              }
              n = `<div class="two-col"><section class="card"><div class="card-head"><h2>Ближайшие занятия</h2></div>${s ? lessonsHtml(s.items.filter((e) => e.subject_id === t).slice(0, 5)) : blocked("Занятия")}${freshness(s)}</section><section class="card card-pad"><div class="icon-box mb">${icon("book")}</div><h2>Всё по предмету</h2><p class="annotation">Темы и КМ доступны только из разрешённого источника. Задания, материалы и блокноты — самостоятельные функции StudPulse.</p><div class="row mt"><a class="btn soft" href="/subjects/${t}?tab=homework">${icon("homework")}Задания</a><a class="btn" href="/notes?subject=${t}">${icon("book")}Блокноты</a></div><div class="source-note mt">Источник: ${esc(a.provider)}</div></section></div>`;
            }
            return `${heading(a.title, "Единое пространство предмета", `<button class="btn ${e.state.settings.favorites.includes(t) ? "soft" : ""}" data-action="favoriteSubject">${icon("heart")}В избранное</button>`)}<div class="filter-bar"><nav class="tabs" aria-label="Разделы предмета">${Object.entries(
              {
                overview: "Обзор",
                topics: "Темы",
                grades: "Оценки и КМ",
                homework: "Задания",
                materials: "Материалы",
                notes: "Блокноты",
              },
            )
              .map(
                ([e, a]) =>
                  `<a class="tab ${e === s ? "active" : ""}" href="${"notes" === e ? "/notes?subject=" + t : "/subjects/" + t + "?tab=" + e}" ${e === s ? 'aria-current="page"' : ""}>${a}</a>`,
              )
              .join("")}</nav></div>${n}`;
          })(ctx, path.split("/")[2])
        : path.startsWith("/teachers/")
          ? (async function (e, t) {
              const a = new URLSearchParams(location.search).get("date") || dayKey(),
                s = await e.api(`/teachers/${t}?from=${a}&to=${shiftDay(a, 6)}`),
                n = s.teacher;
              e.actions.day = (a) => e.navigate(`/teachers/${t}?date=${a.dataset.value}`);
              return `${heading(n.name, n.department || "Кафедра не предоставлена")}<div class="notice neutral mb">${icon("shield")}<span>Показаны только разрешённые занятия вашей группы. Полное расписание преподавателя и закрытые контакты не раскрываются.</span></div><div class="card"><div class="card-head"><h2>Занятия на неделю</h2></div>${lessonsHtml(s.schedule.items)}${freshness(s.schedule)}</div>`;
            })(ctx, path.split("/")[2])
          : path.startsWith("/rooms/")
            ? (async function (e, t) {
                const a = await e.api(`/rooms/${t}`);
                return `${heading(a.official_room_code, a.building_name)}<div class="card card-pad"><div class="icon-box mb">${icon("pin")}</div><h2>${esc(a.building_name)}</h2><p class="annotation">${esc(a.address)}</p><div class="row wrap mt"><a class="btn" href="/map?room=${encodeURIComponent(a.official_room_code || "")}">${icon("pin")}На карте кампуса</a>${a.building_verified ? `<a class="btn primary" href="${((s = a.address), (n = a.lat), (i = a.lon), `https://yandex.ru/maps/?mode=routes&rtext=~${encodeURIComponent(n && i ? `${n},${i}` : s)}`)}" target="_blank" rel="noreferrer">${icon("map")}Маршрут до корпуса</a>` : ""}</div>${a.building_verified ? "" : '<div class="notice amber mt">Расположение не подтверждено. Маршрут не построен.</div>'}<p class="annotation">${a.location_verified && null !== a.floor ? `Этаж: ${esc(a.floor)}` : "Положение аудитории внутри здания не подтверждено. Схема этажа не предоставлена."}</p></div>`;
                var s, n, i;
              })(ctx, path.split("/")[2])
            : "";
}
async function loadResource(ctx, resource) {
  if (ctx.statistics?.resource === resource) return ctx.statistics.data;
  try {
    return await ctx.api(`/${resource}`);
  } catch (e) {
    if ("BLOCKED_EXTERNAL" === e.code) return null;
    throw e;
  }
}
function studyModule(modulePath) {
  let promise;
  return () =>
    (promise ??= import(modulePath).catch((e) => {
      promise = void 0;
      throw e;
    }));
}
const loadBars = studyModule("./pages-bars.js?v=142"),
  loadStatistics = studyModule("./pages-statistics.js?v=131");
async function showGrades(ctx) {
  const [{ renderGradeBook }, grades] = await Promise.all([loadBars(), loadResource(ctx, "grades")]);
  return `<div class="grades-overview">${grades ? renderGradeBook(ctx, grades) : heading("Оценки", "Результаты обучения") + `<div class="card">${blocked("Оценки")}</div>`}</div>`;
}
async function showRating(ctx, path = "/rating") {
  const [{ renderRating, ratingTabs }, rating] = await Promise.all([
    loadStatistics(),
    loadResource(ctx, "rating"),
  ]);
  return (
    (path.startsWith("/rating") ? ratingTabs("bars") : "") +
    (rating ? renderRating(ctx, rating, path) : heading("Рейтинг") + blocked("Рейтинг"))
  );
}
async function showAttendance(ctx, path = "/attendance") {
  const [{ renderAttendance }, attendance] = await Promise.all([
    loadStatistics(),
    loadResource(ctx, "attendance"),
  ]);
  return renderAttendance(ctx, attendance, path);
}
