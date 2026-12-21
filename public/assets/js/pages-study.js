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
async function openScheduleQr(e, t) {
  const { openQrScanner: a } = await import("./pages-qr.js?v=116");
  t.isConnected && !document.querySelector("dialog[open]") && a(e);
}
function Ee(e) {
  const [t, a] = e.split("-").map(Number),
    s = a >= 9 ? `${t}-09-01` : a >= 2 ? `${t}-02-01` : t - 1 + "-09-01",
    n = (Date.parse(weekDays(e)[0]) - Date.parse(weekDays(s)[0])) / 6048e5;
  return Math.floor(n) + 1;
}
export async function renderPage(e, t) {
  if (
    (("/grades" === t || "/bars" === t || t.startsWith("/subjects/") || t.startsWith("/teachers/")) &&
      (e.actions.ruzTeacher = async (t) => {
        const { bindRuzTeacher: a } = await scheduleTools();
        if (t.isConnected) {
          a(e);
          return e.actions.ruzTeacher(t);
        }
      }),
    "/schedule" === t)
  )
    return (async function (e) {
      e.actions.openScheduleQr = (t) => openScheduleQr(e, t);
      const t = new URLSearchParams(location.search),
        a = t.get("date"),
        s = /^\d{4}-\d{2}-\d{2}$/.test(a || "") ? a : dayKey(),
        n = dayKey(),
        i = weekDays(s),
        o = (t) => e.navigate(`/schedule?date=${t}`),
        r = (e) => o(shiftDay(i[0], 7 * e)),
        c = (e) => o(shiftDay(s, e));
      e.actions.prevDay = () => c(-1);
      e.actions.nextDay = () => c(1);
      e.actions.prevWeek = () => r(-1);
      e.actions.nextWeek = () => r(1);
      e.actions.today = () => e.navigate(`/schedule?date=${dayKey()}`);
      e.actions.day = (t) => e.navigate(`/schedule?date=${t.dataset.value}`);
      const l = async (t) => {
        const { openLessonMaterials: a } = await import("./pages-workspace.js?v=148");
        await a(e, t);
      };
      let u;
      e.actions.lessonMaterials = (e) => l(e.dataset.value);
      let h,
        v,
        m = false,
        p = "";
      const [{ bindRuzTeacher: f, markControlLessons: g }, b] = await Promise.all([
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
        })(e, i[0], i[6]).catch((e) => {
          if ("BLOCKED_EXTERNAL" === e.code) return null;
          if (!e.code?.startsWith("RUZ_")) throw e;
          return (p = e.message), null;
        }),
      ]);
      f(e);
      b && ({ result: u, offline: m, savedAt: h, hasSaved: v } = b);
      const w = !m || u?.details?.offlineDays?.includes(s);
      u && (u = { ...u, items: u.items.filter((e) => dayKey(dateValue(e.start_at)) === s) });
      const y = (e, t) =>
        (t ? '<p class="notice neutral">Показано сохранённое расписание РУЗ. Обновление недоступно.</p>' : "") +
        lessonsHtml(e, "", !m, true);
      const cardSignature = (items, stale) =>
        JSON.stringify([items, stale], (name, value) => (name === "last_synced_at" ? undefined : value));
      let S = cardSignature(u?.items || [], !!u?.details?.stale);
      const _ = new Map((u?.items || []).map((e) => [e.id, e])),
        L = (e, t = Date.now()) => {
          const a = lessonState(e, t);
          if ("cancelled" === a) return "Занятие отменено";
          if ("past" === a) return "Занятие завершено";
          const s = Number(dateValue(e.start_at)),
            n = Number(dateValue(e.end_at)),
            i = Math.ceil(("current" === a ? n - t : s - t) / 6e4),
            o = Math.floor(i / 1440),
            r = Math.floor(i / 60) % 24,
            c = [o && `${o} дн.`, r && `${r} ч`, (i % 60) + " мин"].filter(Boolean).join(" ");
          return "current" === a ? `Занятие идёт · до конца ${c}` : `До начала ${c}`;
        };
      e.actions.lessonTeacherDetails = (t) => {
        const a = _.get(t.dataset.value);
        if (a?.teacher_name)
          return "ruz" !== a.source && a.teacher_id
            ? e.navigate(`/teachers/${encodeURIComponent(a.teacher_id)}`)
            : e.actions.ruzTeacher({ dataset: { value: a.teacher_name, date: dayKey(dateValue(a.start_at)) } });
      };
      e.actions.lessonDetails = async (t) => {
        const a = _.get(t.dataset.value);
        a &&
          e.modal(
            a.subject_title,
            `<div class="stack lesson-details">\n      <p class="muted">${esc([a.class_type, a.subgroup_name].filter(Boolean).join(" · "))}</p>\n      <p>${esc(formatDate(a.start_at, { weekday: "long" }))} · ${esc(time(a.start_at))}–${esc(time(a.end_at))}</p>\n      <p class="badge accent" data-lesson-timing="${esc(a.id)}">${esc(L(a))}</p>\n      <div class="row">${a.official_room_code ? (m ? esc(a.official_room_code) : ruzRoomLink(a.official_room_code)) : ""}${m ? esc(a.teacher_name) : lessonTeacherButton(a)}</div>\n      ${m ? "" : lessonMaterialsButton(a)}\n      ${m ? "" : drawLessonLink(a)}\n    </div>`
          );
      };
      e.onChange = (t) => {
        "schedule-date" === t.target.id && t.target.value && e.navigate(`/schedule?date=${t.target.value}`);
      };
      e.mounted = () => {
        const a = document.querySelector("#schedule-content");
        g(a, u?.items || []);
        const n = (t) => {
          if (t.target.closest("button,a,input,select,textarea")) return;
          const a = t.target.closest("[data-lesson-card]");
          a && e.actions.lessonDetails({ dataset: { value: a.dataset.lessonCard } });
        };
        let o = [...a.querySelectorAll("[data-lesson-card]")];
        const r = () => {
          const e = Date.now();
          for (const t of o) {
            const a = _.get(t.dataset.lessonCard),
              s = lessonState(a, e),
              n = t.querySelector(".lesson-progress");
            if (((n.hidden = "current" !== s), !n.hidden)) {
              const t = Number(dateValue(a.start_at)),
                s = Number(dateValue(a.end_at));
              n.value = ((e - t) / (s - t)) * 100;
            }
            t.classList.toggle("current", "current" === s);
            t.classList.toggle("past", "past" === s);
          }
          const t = document.querySelector("dialog[open] [data-lesson-timing]");
          t && _.has(t.dataset.lessonTiming) && (t.textContent = L(_.get(t.dataset.lessonTiming), e));
        };
        let d;
        r();
        const h = () => {
          if (!d || !e.isCurrent() || document.querySelector("dialog[open]")) return;
          const { week: t, fallback: n } = d;
          d = null;
          const i = a.querySelector("[data-schedule-lessons]");
          if (!i?.isConnected || !belongsToOfflineOwner(e.state.cacheOwner, t)) return;
          const c = t.details?.academicWeeks?.[s] ?? Ee(s),
            l = a.closest(".schedule-overview")?.querySelector(".schedule-week-number");
          l &&
            l.textContent !== String(c) &&
            ((l.querySelector("strong").textContent = c),
            (l.title = c + "-я учебная неделя"),
            l.setAttribute("aria-label", l.title));
          const u = a.querySelector(".schedule-utilities .muted");
          u && t.details?.group && (u.textContent = t.details.group);
          const h = t.items.filter((e) => dayKey(dateValue(e.start_at)) === s),
            v = !(!t.details?.stale && !n),
            m = cardSignature(h, v);
          if (m !== S) {
            S = m;
            _.clear();
            for (const e of h) _.set(e.id, e);
            i.innerHTML = y(h, v);
            g(i, h);
            o = [...i.querySelectorAll("[data-lesson-card]")];
            r();
          }
        };
        document.addEventListener("close", h, true);
        const observation = (week) => Date.parse(week?.details?.dayObservedAt?.[s] ?? week?.observedAt) || 0;
        let newest = observation(u);
        let sequence = 0;
        const applyWeek = (week, fallback, request) => {
          if (!week || !e.isCurrent() || !belongsToOfflineOwner(e.state.cacheOwner, week)) return;
          const seen = observation(week);
          if (seen < newest || (seen === newest && request !== sequence)) return;
          newest = seen;
          d = { week, fallback };
          h();
        };
        e.refreshSchedule = async () => {
          if (!a.isConnected || m) return;
          const request = ++sequence;
          let fallback = false;
          const week = await e.api(`/schedule?from=${i[0]}&to=${i[6]}`, {
            revalidate: true,
            onCachedFallback: () => {
              fallback = true;
            },
          });
          applyWeek(week, fallback, request);
        };
        const stopWatching = watchSchedule(async (days) => {
          if (!e.isCurrent()) return;
          if (!days) {
            ++sequence;
            d = null;
            return e.refresh();
          }
          if (m || !days.includes(s)) return;
          const request = ++sequence;
          const cached = await readPlanCache(e.state.cacheOwner, s);
          if (cached) applyWeek(cached.data, false, request);
        });
        const resume = () => {
          if (!navigator.onLine || document.hidden || !e.isCurrent()) return;
          if (m) return e.refresh();
          e.refreshSchedule().catch(() => {});
        };
        document.addEventListener("visibilitychange", resume);
        const v = setInterval(r, 1e3);
        a.addEventListener("click", n);
        let p = null;
        const f = (e) => {
            p = e.changedTouches[0];
          },
          $ = (e) => {
            if (!p) return;
            const t = e.changedTouches[0],
              a = t.clientX - p.clientX,
              s = t.clientY - p.clientY;
            p = null;
            Math.abs(a) > 80 && Math.abs(a) > 1.5 * Math.abs(s) && c(a < 0 ? 1 : -1);
          },
          b = (e) => {
            /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) ||
              document.querySelector("dialog[open]") ||
              ("ArrowLeft" === e.key && c(-1), "ArrowRight" === e.key && c(1));
          };
        a.addEventListener("touchstart", f, { passive: !0 });
        a.addEventListener("touchend", $, { passive: !0 });
        document.addEventListener("keydown", b);
        e.cleanup = () => {
          stopWatching();
          document.removeEventListener("visibilitychange", resume);
          clearInterval(v);
          document.removeEventListener("close", h, !0);
          a.removeEventListener("click", n);
          document.removeEventListener("keydown", b);
          a?.removeEventListener("touchstart", f);
          a?.removeEventListener("touchend", $);
        };
        const w = t.get("materialLesson");
        if (!m && /^[a-f0-9-]{36}$/i.test(w || "")) {
          const t = new URL(location.href);
          t.searchParams.delete("materialLesson");
          history.replaceState(history.state, "", t);
          l(w).catch((t) => e.toast(t.message, !0));
        }
      };
      const j =
          !m || (u && w)
            ? u
              ? y(u.items, u.details?.stale)
              : p
                ? empty(
                    "Расписание недоступно",
                    p,
                    "schedule",
                    '<a class="btn" href="https://ts.mpei.ru/ruz/main" target="_blank" rel="noreferrer">Открыть РУЗ МЭИ</a>'
                  )
                : blocked("Расписание")
            : empty(v ? "Дата вне сохранённого расписания" : "Нет сохранённых данных", "", "wifi"),
        E =
          u?.details?.group ||
          e.state.user.universityProfile?.group ||
          e.state.user.group?.code ||
          "Группа не указана",
        R = u?.details?.academicWeeks?.[s] ?? Ee(s);
      return `<div class="schedule-overview">\n    ${heading("Расписание", "", `\n      ${m ? "" : `<a class="schedule-shortcut" href="/attendance/scan" data-action="openScheduleQr">${icon("qr")}<span>QR</span></a>`}\n      <span class="schedule-shortcut schedule-week-number" role="img" aria-label="${R}-я учебная неделя" title="${R}-я учебная неделя"><strong>${R}</strong></span>\n      ${m ? "" : `<a class="schedule-shortcut" href="/map">${icon("map")}<span>Карта</span></a>`}\n\n    `)}\n    ${m ? `<div class="notice neutral mb">${icon("wifi")}<span>Офлайн · сохранённые данные${h ? ` · Последняя синхронизация ${esc(formatDate(h, { hour: "2-digit", minute: "2-digit" }))}` : ""}</span></div>` : ""}\n    <div class="schedule-days">\n      <button class="icon-btn" data-action="prevWeek" aria-label="Предыдущая неделя">${icon("left")}</button>\n      ${weekStrip(s)}\n      <button class="icon-btn" data-action="nextWeek" aria-label="Следующая неделя">${icon("chevron")}</button>\n    </div>\n    <section id="schedule-content" aria-label="Занятия">\n      <div class="schedule-day-head"><h2>${esc(formatDate(s, { weekday: "long" }))}</h2>\n      <button class="btn ${s === n ? "soft" : ""}" data-action="today">Сегодня</button></div>\n      <div data-schedule-lessons>${j}</div>\n      <div class="schedule-utilities"><span class="muted">${esc(E)}</span><label><span class="sr-only">Выбрать дату</span><input class="date-input" id="schedule-date" type="date" value="${esc(s)}"></label>${u && !m ? `<a class="icon-btn" href="${endpoint(`/calendar.ics?from=${i[0]}&to=${shiftDay(i[6], 21)}`)}" download aria-label="Скачать календарь">${icon("download")}</a>` : ""}</div>\n    </section>\n  </div>`;
    })(e);
  if ("/grades" === t) return ne(e);
  if ("/rating" === t) {
    const t = new URLSearchParams(location.search);
    return `<div class="rating-overview">${("bars" !== t.get("view") && (t.has("view") || !t.has("metric"))) || t.has("student") || t.has("subject") ? await (await import("./group-rating.js?v=140")).renderGroupRating(e, t) : await ie(e, "/rating?view=bars")}</div>`;
  }
  return "/attendance" === t
    ? re(e)
    : "/bars" === t
      ? (await loadBars()).barsCabinet(e, { attendance: re, grades: ne, "rating-study": ie })
      : t.startsWith("/subjects/")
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
              const [a, { renderGradeBook: s }] = await Promise.all([P(e, "grades"), loadBars()]);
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
              }
            )
              .map(
                ([e, a]) =>
                  `<a class="tab ${e === s ? "active" : ""}" href="${"notes" === e ? "/notes?subject=" + t : "/subjects/" + t + "?tab=" + e}" ${e === s ? 'aria-current="page"' : ""}>${a}</a>`
              )
              .join("")}</nav></div>${n}`;
          })(e, t.split("/")[2])
        : t.startsWith("/teachers/")
          ? (async function (e, t) {
              const a = new URLSearchParams(location.search).get("date") || dayKey(),
                s = await e.api(`/teachers/${t}?from=${a}&to=${shiftDay(a, 6)}`),
                n = s.teacher;
              e.actions.day = (a) => e.navigate(`/teachers/${t}?date=${a.dataset.value}`);
              return `${heading(n.name, n.department || "Кафедра не предоставлена")}<div class="notice neutral mb">${icon("shield")}<span>Показаны только разрешённые занятия вашей группы. Полное расписание преподавателя и закрытые контакты не раскрываются.</span></div><div class="card"><div class="card-head"><h2>Занятия на неделю</h2></div>${lessonsHtml(s.schedule.items)}${freshness(s.schedule)}</div>`;
            })(e, t.split("/")[2])
          : t.startsWith("/rooms/")
            ? (async function (e, t) {
                const a = await e.api(`/rooms/${t}`);
                return `${heading(a.official_room_code, a.building_name)}<div class="card card-pad"><div class="icon-box mb">${icon("pin")}</div><h2>${esc(a.building_name)}</h2><p class="annotation">${esc(a.address)}</p><div class="row wrap mt"><a class="btn" href="/map?room=${encodeURIComponent(a.official_room_code || "")}">${icon("pin")}На карте кампуса</a>${a.building_verified ? `<a class="btn primary" href="${((s = a.address), (n = a.lat), (i = a.lon), `https://yandex.ru/maps/?mode=routes&rtext=~${encodeURIComponent(n && i ? `${n},${i}` : s)}`)}" target="_blank" rel="noreferrer">${icon("map")}Маршрут до корпуса</a>` : ""}</div>${a.building_verified ? "" : '<div class="notice amber mt">Расположение не подтверждено. Маршрут не построен.</div>'}<p class="annotation">${a.location_verified && null !== a.floor ? `Этаж: ${esc(a.floor)}` : "Положение аудитории внутри здания не подтверждено. Схема этажа не предоставлена."}</p></div>`;
                var s, n, i;
              })(e, t.split("/")[2])
            : "";
}
async function P(e, t) {
  if (e.statistics?.resource === t) return e.statistics.data;
  try {
    return await e.api(`/${t}`);
  } catch (e) {
    if ("BLOCKED_EXTERNAL" === e.code) return null;
    throw e;
  }
}
function studyModule(e) {
  let t;
  return () =>
    (t ??= import(e).catch((e) => {
      t = void 0;
      throw e;
    }));
}
const loadBars = studyModule("./pages-bars.js?v=135"),
  loadStatistics = studyModule("./pages-statistics.js?v=131");
async function ne(e) {
  const [{ renderGradeBook: t }, a] = await Promise.all([loadBars(), P(e, "grades")]);
  return `<div class="grades-overview">${a ? t(e, a) : heading("Оценки", "Результаты обучения") + `<div class="card">${blocked("Оценки")}</div>`}</div>`;
}
async function ie(e, t = "/rating") {
  const [{ renderRating: a, ratingTabs: s }, n] = await Promise.all([loadStatistics(), P(e, "rating")]);
  return (
    (t.startsWith("/rating") ? s("bars") : "") + (n ? a(e, n, t) : heading("Рейтинг") + blocked("Рейтинг"))
  );
}
async function re(e, t = "/attendance") {
  const [{ renderAttendance: a }, s] = await Promise.all([loadStatistics(), P(e, "attendance")]);
  return a(e, s, t);
}
