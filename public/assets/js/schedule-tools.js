import { icon } from "./icons.js?v=115";
import { empty, esc } from "./ui.js?v=116";
import { dateValue, dayKey, formatDate, preciseScore, shiftDay, time, weekDays } from "./time.js?v=112";
export function bindRuzTeacher(e) {
  let a,
    t = "",
    o = dayKey(),
    n = [];
  const c = () => {
      const c = n
          .map((e) => {
            const t = a.items.filter((a) => dayKey(dateValue(a.start_at)) === e).length;
            return `<button class="day-btn ${e === o ? "active" : ""}" data-action="teacherDay" data-value="${e}" ${e === o ? 'aria-current="date"' : ""}><span>${esc(formatDate(e, { weekday: "short", day: void 0, month: void 0 }))}</span><strong>${Number(e.slice(-2))}</strong>${t ? `<small aria-label="Пар: ${t}">${t}</small>` : ""}</button>`;
          })
          .join(""),
        l = a.items.filter((e) => dayKey(dateValue(e.start_at)) === o);
      e.modal(
        a.details?.teacher || t,
        `<div class="teacher-schedule">\n      <div class="between"><button class="icon-btn" data-action="teacherWeek" data-value="-7" aria-label="Предыдущая неделя">${icon("left")}</button><span>${esc(formatDate(n[0]))} — ${esc(formatDate(n[6]))}</span><button class="icon-btn" data-action="teacherWeek" data-value="7" aria-label="Следующая неделя">${icon("chevron")}</button></div>\n      <div class="week-strip">${c}</div>\n      ${l.length ? `<ul class="teacher-lessons">${l.map((e) => `<li><time>${esc(time(e.start_at))}<small>${esc(time(e.end_at))}</small></time><div><strong>${esc(e.subject_title)}</strong><p>${esc([e.class_type, e.group_name, e.subgroup_name].filter(Boolean).join(" · "))}</p></div>${e.official_room_code ? `<a class="lesson-chip" href="/map?room=${encodeURIComponent(e.official_room_code)}">${icon("pin")}${esc(e.official_room_code)}</a>` : ""}</li>`).join("")}</ul>` : empty("Пар нет", "", "schedule")}\n    </div>`
      );
    },
    l = async () => {
      n = weekDays(o);
      e.modal(t, '<p class="muted" data-teacher-loading>Загрузка расписания…</p>');
      const s = document.querySelector("[data-teacher-loading]");
      try {
        const o = await e.api(`/schedule/teacher?${new URLSearchParams({ name: t, from: n[0], to: n[6] })}`);
        if (!s?.isConnected || !s.closest("dialog")?.open) return;
        a = o;
        c();
      } catch (e) {
        s?.isConnected && (s.textContent = e.message);
      }
    };
  e.actions.ruzTeacher = (e) => ((t = e.dataset.value), (o = e.dataset.date || dayKey()), l());
  e.actions.teacherDay = (e) => {
    o = e.dataset.value;
    c();
  };
  e.actions.teacherWeek = (e) => ((o = shiftDay(o, Number(e.dataset.value))), l());
}
function controlBadge(e) {
  const a = e.score;
  return `<span class="schedule-control${e.upcoming ? " planned" : ""}">КМ-${esc(e.number)}${null == a ? "" : `<span class="grade-score">${esc(/^\d+(?:\.\d+)?$/.test(a) ? preciseScore(a).replace(".", ",") : a)}</span>`}</span>`;
}
export function markControlLessons(e, a) {
  const t = new Map(a.filter((e) => e.controlAssessments?.length).map((e) => [e.id, e.controlAssessments]));
  if (t.size)
    for (const a of e.querySelectorAll(".lesson[data-lesson]:not(.cancelled)")) {
      const e = t.get(a.dataset.lesson);
      e &&
        ((a.dataset.lessonColor = "control"),
        a.classList.add("lesson-with-control"),
        a
          .querySelector(".lesson-top")
          ?.insertAdjacentHTML(
            "beforeend",
            `<span class="schedule-control-badges">${e.map(controlBadge).join("")}</span>`
          ));
    }
}
