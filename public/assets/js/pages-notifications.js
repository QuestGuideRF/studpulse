import { icon } from "./icons.js?v=115";
import { esc, heading, empty, nextPage } from "./ui.js?v=116";
import { formatDate } from "./time.js?v=112";
const categories = {
  "": "Все категории",
  homework: "Домашние задания",
  deadline: "Дедлайны",
  announcement: "Объявления",
  example: "Примеры решений",
  journal: "Журнал",
  bars_grade: "Оценки БАРС",
  bars_absence: "Пропуски БАРС",
  bars_retake: "Пересдачи",
  bars_grade_change: "Изменения оценок",
  bars_assessment: "Аттестации",
  bars_thanks: "Благодарности",
  bars_order: "Приказы",
  bars_discipline: "Дисциплина",
  bars_event: "События БАРС",
  bars_status: "Статус обучения",
  bars_other: "Прочее в БАРС",
  schedule_change: "Расписание",
  control_reminder: "Контрольные мероприятия",
  market: "СтудМаркет",
  material: "Материалы",
  push_test: "Проверка доставки",
  mpei_mail: "Почта МЭИ",
};
function destination({ type: e, related_type: t, related_id: a, mailQuery: n, id: i }) {
  const s = encodeURIComponent(a ?? "");
  if ("market" === e) {
    if ("marketReports" === t) return ["/market/admin?tab=reports", "Открыть жалобы СтудМаркета"];
    if ("marketAdmin" === t) return ["/market/admin?tab=orders", "Открыть заказы СтудМаркета"];
    if ("marketSettings" === t) return ["/market?view=settings", "Открыть настройки СтудМаркета"];
    return [
      "/market?" + ("marketOrder" === t ? "order" : "marketChat" === t ? "chat" : "listing") + "=" + s,
      "Открыть в СтудМаркете",
    ];
  }
  return "material" === e
    ? ["/materials/" + s, "Открыть материал"]
    : "homework" === t
      ? ["/homework/" + s, "Открыть задание"]
      : "journal" === t
        ? ["/headman?view=past", "Открыть журнал"]
        : "mpei_mail" === t
          ? n
            ? ["/mail?" + new URLSearchParams({ ...n, notice: i }), "Открыть письмо"]
            : ["/mail", "Открыть почту"]
          : ["bars_grade", "bars_grade_change", "bars_retake"].includes(e)
            ? ["/grades", "Оценки"]
            : "bars_absence" === e
              ? ["/attendance", "Пропуски"]
              : "control_reminder" === e && /^\d{4}-\d{2}-\d{2}$/.test(s)
                ? ["/schedule?date=" + s, "Расписание"]
                : "schedule_change" === e
                  ? ["/schedule", "Расписание"]
                  : e.startsWith("bars_") &&
                      [
                        "thanks",
                        "orders",
                        "events",
                        "rating-discipline",
                        "attestations",
                        "scholarships",
                        "profile",
                      ].includes(t)
                    ? ["/bars?section=" + encodeURIComponent(t), "Открыть в кабинете БАРС"]
                    : void 0;
}
function card(e) {
  const t = destination(e),
    a = esc(e.id);
  return `<article class="list-item notification-item ${e.read_at ? "" : "unread"}">\n    <div class="icon-box">${icon("notifications")}</div>\n    <div class="list-item-main"><h3>${esc(e.title)}</h3><p>${esc(e.body)}</p>\n      <div class="meta"><time>${esc(formatDate(e.receivedAt || e.created_at, { hour: "2-digit", minute: "2-digit" }))}</time>\n        ${t ? `<a class="text-link" href="${esc(t[0])}">${t[1]}</a>` : ""}\n      </div>\n      <div class="row mt-sm">\n        ${e.read_at ? "" : `<button type="button" class="btn" data-action="readNotification" data-value="${a}">${icon("check")}Отметить прочитанным</button>`}\n        <button type="button" class="btn" data-action="deleteNotification" data-value="${a}">${icon("trash")}Удалить</button>\n      </div>\n    </div></article>`;
}
export async function renderPage(e) {
  const t = new URLSearchParams(location.search),
    a = "1" === t.get("unread"),
    n = t.get("type") || "",
    i = (e, n) => {
      const i = new URLSearchParams(t);
      i.delete("cursor");
      e ? i.set("unread", "1") : i.delete("unread");
      return `<a class="tab ${e === a ? "active" : ""}" href="/notifications${i.size ? "?" + esc(i) : ""}" ${e === a ? 'aria-current="page"' : ""}>${n}</a>`;
    };
  let s = 0,
    r = "";
  async function o() {
    const n = ++s,
      i = new URLSearchParams(t);
    i.set("counts", "1");
    e.state.user?.journalPending && i.set("journal", "1");
    const o = await e.api("/notifications?" + i);
    if (!e.isCurrent() || n !== s) return;
    const c = document.getElementById("notification-list"),
      d = `<div class="card">${o.items.length ? o.items.map(card).join("") : empty(a ? "Нет непрочитанных" : "Уведомлений нет", "", "notifications")}</div>${nextPage(o)}`;
    c && d !== r && (c.innerHTML = d);
    r = d;
    o.unread && !e.offlineData && e.refreshUnread(o.unread);
    return o;
  }
  async function c(t, a, n = "") {
    await e.api("/notifications/" + encodeURIComponent(t.dataset.value) + n, { method: a, body: {} });
    e.isCurrent() && (await o());
  }
  e.actions.readNotification = (e) => c(e, "PATCH", "/read");
  e.actions.deleteNotification = (e) => c(e, "DELETE");
  e.onChange = ({ target: a }) => {
    if ("notification-type" !== a.id) return;
    const n = new URLSearchParams(t);
    n.delete("cursor");
    a.value ? n.set("type", a.value) : n.delete("type");
    e.navigate("/notifications" + (n.size ? "?" + n : ""), !0);
  };
  const d = await o();
  if (!d) return "";
  t.has("cursor") || (e.refreshNotifications = o);
  const l = { ...categories };
  ("comment" === n || d.items.some((e) => "comment" === e.type)) && (l.comment = "Комментарии");
  return `${heading("Уведомления", "", '<a class="btn" href="/settings#notification-settings">Настроить</a>')}\n    <div class="notification-controls">\n    <nav class="tabs" aria-label="Уведомления">${i(false, "Все")}${i(true, "Непрочитанные")}</nav>\n    <div class="filter-bar"><label for="notification-type">Категория</label><select name="type" id="notification-type">\n      ${Object.entries(
    l
  )
    .map(([e, t]) => `<option value="${esc(e)}" ${e === n ? "selected" : ""}>${esc(t)}</option>`)
    .join(
      ""
    )}</select>\n    </div></div>\n    ${t.has("cursor") ? '<p><a class="text-link" href="/notifications">К новым уведомлениям</a></p>' : ""}\n    <div id="notification-list">${r}</div>`;
}
