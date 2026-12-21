import { icon } from "./icons.js?v=115";
import { esc, heading, empty, nextPage } from "./ui.js?v=116";
import { formatDate } from "./time.js?v=112";
function card(entry) {
  const destination = entry.destination,
    id = esc(entry.id);
  return `<article class="list-item notification-item ${entry.read_at ? "" : "unread"}">
    <div class="icon-box">${icon("notifications")}</div>
    <div class="list-item-main"><h3>${esc(entry.title)}</h3><p>${esc(entry.body)}</p>
      <div class="meta"><time>${esc(formatDate(entry.receivedAt || entry.created_at, { hour: "2-digit", minute: "2-digit" }))}</time>
        ${destination ? `<a class="text-link" href="${esc(destination[0])}">${esc(destination[1])}</a>` : ""}
      </div>
      <div class="row mt-sm">
        ${entry.read_at ? "" : `<button type="button" class="btn" data-action="readNotification" data-value="${id}">${icon("check")}Отметить прочитанным</button>`}
        <button type="button" class="btn" data-action="deleteNotification" data-value="${id}">${icon("trash")}Удалить</button>
      </div>
    </div></article>`;
}
export async function renderPage(ctx) {
  const params = new URLSearchParams(location.search),
    unreadOnly = "1" === params.get("unread"),
    category = params.get("type") || "",
    filterLink = (e, n) => {
      const i = new URLSearchParams(params);
      i.delete("cursor");
      e ? i.set("unread", "1") : i.delete("unread");
      return `<a class="tab ${e === unreadOnly ? "active" : ""}" href="/notifications${i.size ? "?" + esc(i) : ""}" ${e === unreadOnly ? 'aria-current="page"' : ""}>${n}</a>`;
    };
  let requestNumber = 0,
    listHtml = "";
  async function loadNotifications() {
    const sequence = ++requestNumber,
      query = new URLSearchParams(params);
    query.set("counts", "1");
    ctx.state.user?.journalPending && query.set("journal", "1");
    const response = await ctx.api("/notifications?" + query);
    if (!ctx.isCurrent() || sequence !== requestNumber) return;
    const container = document.getElementById("notification-list"),
      html = `<div class="card">${response.items.length ? response.items.map(card).join("") : empty(unreadOnly ? "Нет непрочитанных" : "Уведомлений нет", "", "notifications")}</div>${nextPage(response)}`;
    container && html !== listHtml && (container.innerHTML = html);
    listHtml = html;
    response.unread && !ctx.offlineData && ctx.refreshUnread(response.unread);
    return response;
  }
  async function updateNotification(button, method, suffix = "") {
    await ctx.api("/notifications/" + encodeURIComponent(button.dataset.value) + suffix, {
      method,
      body: {},
    });
    ctx.isCurrent() && (await loadNotifications());
  }
  ctx.actions.readNotification = (e) => updateNotification(e, "PATCH", "/read");
  ctx.actions.deleteNotification = (e) => updateNotification(e, "DELETE");
  ctx.onChange = ({ target: a }) => {
    if ("notification-type" !== a.id) return;
    const n = new URLSearchParams(params);
    n.delete("cursor");
    a.value ? n.set("type", a.value) : n.delete("type");
    ctx.navigate("/notifications" + (n.size ? "?" + n : ""), true);
  };
  const result = await loadNotifications();
  if (!result) return "";
  params.has("cursor") || (ctx.refreshNotifications = loadNotifications);
  const categories = { "": "Все категории", ...result.categories };
  ("comment" === category || result.items.some((e) => "comment" === e.type)) &&
    (categories.comment = "Комментарии");
  return `${heading("Уведомления", "", '<a class="btn" href="/settings#notification-settings">Настроить</a>')}
    <div class="notification-controls">
    <nav class="tabs" aria-label="Уведомления">${filterLink(false, "Все")}${filterLink(true, "Непрочитанные")}</nav>
    <div class="filter-bar"><label for="notification-type">Категория</label><select name="type" id="notification-type">
      ${Object.entries(categories)
        .map(([e, t]) => `<option value="${esc(e)}" ${e === category ? "selected" : ""}>${esc(t)}</option>`)
        .join("")}</select>
    </div></div>
    ${params.has("cursor") ? '<p><a class="text-link" href="/notifications">К новым уведомлениям</a></p>' : ""}
    <div id="notification-list">${listHtml}</div>`;
}
