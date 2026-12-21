import { markControlLessons } from "./schedule-tools.js?v=118";
import {
  offlineOwner,
  offlineAccessExpired,
  readSchedule,
  readOfflineHomework,
  hasSavedSchedule,
  readAppearance,
  applyAppearance,
} from "./offline.js?v=124";
import { dayKey, formatDate, shiftDay } from "./time.js?v=112";
import { lessonsHtml, esc, empty } from "./ui.js?v=116";
import { icon } from "./icons.js?v=115";
const S = (e) => formatDate(e, { hour: "2-digit", minute: "2-digit" });
export function mountOffline(e) {
  if ("market" === location.pathname.split("/")[1])
    return void (e.innerHTML =
      '<h1>СтудМаркет</h1><p class="muted">Для просмотра объявлений и заказов подключись к интернету.</p><a class="btn mt" href="/offline">Офлайн-расписание</a>');
  const a = new URLSearchParams(location.search).get("date"),
    t = new Date(a + "T12:00:00+03:00"),
    s = dayKey(),
    n = Number.isNaN(t.getTime()) || dayKey(t) !== a ? s : a;
  e.innerHTML = `\n    <div class="brand"><img class="brand-mark" src="/icons/icon.svg?v=2" alt="" width="40" height="40">StudPulse</div>\n    <h1>Офлайн</h1>\n    <p class="muted">Открывайте сохранённое расписание, задания и блокноты.</p>\n    <a class="btn mt" href="/notes">${icon("book")} Мои блокноты</a>\n    <section class="card mt">\n      <div class="card-head"><h2>Расписание</h2></div>\n      <div class="card-head"><div class="row schedule-utilities">\n        <button type="button" class="icon-btn" data-shift="-1" aria-label="Предыдущий день">${icon("left")}</button>\n        <label><span class="sr-only">Выбрать дату</span><input class="date-input" id="offline-schedule-date" type="date" value="${esc(n)}"></label>\n        <button type="button" class="icon-btn" data-shift="1" aria-label="Следующий день">${icon("chevron")}</button>\n        <button type="button" class="btn" data-shift="0">Сегодня</button>\n      </div></div>\n      <div data-saved-schedule aria-live="polite"></div>\n    </section>\n    <section class="card mt" data-saved-homework hidden></section>\n    <section class="card card-pad stack mt" data-offline-drafts hidden></section>\n    <a class="btn mt" data-reconnect>Проверить соединение</a>`;
  import("./mail-drafts-local.js?v=119")
    .then(({ mountOfflineDrafts: a }) => a(e.querySelector("[data-offline-drafts]")))
    .catch(() => {});
  const i = e.querySelector("input[type=date]"),
    o = e.querySelector("[data-saved-schedule]"),
    l = e.querySelector("[data-saved-homework]"),
    c = e.querySelector("[data-reconnect]");
  let r = n,
    h = 0;
  async function v() {
    const e = ++h;
    i.value = r;
    const a = offlineOwner(),
      t = r;
    c.href =
      history.state?.offlineTarget ||
      (["/", "/offline", "/schedule"].includes(location.pathname) && `/schedule?date=${r}`) ||
      location.pathname + location.search;
    const [s, n, m, f] = await Promise.all([
      readSchedule(a, t),
      readOfflineHomework(a),
      readAppearance(a),
      hasSavedSchedule(a),
    ]);
    e === h &&
      a === offlineOwner() &&
      (applyAppearance(m),
      (o.innerHTML = s
        ? `<div class="card-head"><span class="muted small">Последняя синхронизация ${esc(S(s.savedAt))}</span></div>${lessonsHtml(s.data.items, "lessonNote", false)}`
        : empty(
            offlineAccessExpired()
              ? "Срок офлайн-доступа истёк"
              : f
                ? "Дата вне сохранённого расписания"
                : "Нет сохранённых данных",
            "Подключитесь к сети, чтобы загрузить расписание.",
            "wifi"
          )),
      s && markControlLessons(o, s.data.items),
      (l.hidden = !n),
      (l.innerHTML = n
        ? `<div class="card-head"><div><h2>Ближайшие задания</h2><p class="muted small">Сохранено ${esc(S(n.savedAt))}</p></div></div>${n.data.length ? n.data.map((e) => `<div class="list-item"><div class="list-item-main"><h3>${esc(e.title)}</h3><p>${e.due_at ? esc(formatDate(e.due_at)) : "Без срока"}</p></div></div>`).join("") : empty("Заданий нет", "", "check")}`
        : ""));
  }
  i.addEventListener("change", () => {
    i.value && (r = i.value);
    v();
  });
  e.querySelectorAll("[data-shift]").forEach((e) =>
    e.addEventListener("click", () => {
      const a = Number(e.dataset.shift);
      r = a ? shiftDay(r, a) : dayKey();
      v();
    })
  );
  const p = () => {
      v();
    },
    b = setInterval(() => {
      offlineOwner() || v();
    }, 3e4);
  window.addEventListener("storage", p);
  window.addEventListener("focus", p);
  v();
  return () => {
    window.removeEventListener("storage", p);
    window.removeEventListener("focus", p);
    clearInterval(b);
  };
}
const L = document.querySelector("[data-offline-shell]");
L && mountOffline(L);
