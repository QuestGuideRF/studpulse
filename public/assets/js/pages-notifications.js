import {icon} from "./icons.js?v=115";
import {esc, heading, empty, nextPage} from "./ui.js?v=116";
import {formatDate} from "./time.js?v=112";

function card(notification) {
    const {destination, id, read_at, title, body, receivedAt, created_at} = notification;
    return `<article class="list-item notification-item ${read_at ? "" : "unread"}">
        <div class="icon-box">${icon("notifications")}</div>
        <div class="list-item-main"><h3>${esc(title)}</h3><p>${esc(body)}</p>
            <div class="meta"><time>${esc(formatDate(receivedAt || created_at, {hour:"2-digit", minute:"2-digit"}))}</time>
                ${destination ? `<a class="text-link" href="${esc(destination[0])}">${esc(destination[1])}</a>` : ""}
            </div>
            <div class="row mt-sm">
                ${read_at ? "" : `<button type="button" class="btn" data-action="readNotification" data-value="${esc(id)}">${icon("check")}Отметить прочитанным</button>`}
                <button type="button" class="btn" data-action="deleteNotification" data-value="${esc(id)}">${icon("trash")}Удалить</button>
            </div>
        </div>
    </article>`;
}

function bulkActions() {
    return `<div class="row mb">
        <button type="button" class="btn" data-action="readAllNotifications">${icon("check")}Отметить все как прочитанные</button>
        <button type="button" class="btn danger" data-action="confirmDeleteNotifications">${icon("trash")}Удалить все</button>
    </div>`;
}

function notificationsUrl(params) {
    return params.size ? `/notifications?${params}` : "/notifications";
}

export async function renderPage(ctx) {
    const params = new URLSearchParams(location.search);
    const onlyUnread = params.get("unread") === "1";
    const category = params.get("type") || "";
    const ownerId = ctx.state.user.id;
    let requestNumber = 0;
    let renderedList = "";
    let hasNotifications = false;
    let changingAll = false;

    function tab(unread, label) {
        const query = new URLSearchParams(params);
        query.delete("cursor");
        if (unread) query.set("unread", "1");
        else query.delete("unread");
        const selected = unread === onlyUnread;
        return `<a class="tab ${selected ? "active" : ""}" href="${esc(notificationsUrl(query))}" ${selected ? 'aria-current="page"' : ""}>${label}</a>`;
    }

    async function refreshList() {
        const number = ++requestNumber;
        const query = new URLSearchParams(params);
        query.set("counts", "1");
        if (ctx.state.user?.journalPending) query.set("journal", "1");
        const data = await ctx.api(notificationsUrl(query));
        if (!ctx.isCurrent() || number !== requestNumber) return;

        const list = document.getElementById("notification-list");
        const actions = document.getElementById("notification-bulk-actions");
        const cards = data.items.length ? data.items.map(card).join("") :
            empty(onlyUnread ? "Нет непрочитанных" : "Уведомлений нет", "", "notifications");
        const markup = `<div class="card">${cards}</div>${nextPage(data)}`;
        const hasAny = data.hasNotifications ?? (data.items.length > 0);
        if (list && renderedList !== markup) list.innerHTML = markup;
        if (actions && hasAny !== hasNotifications) actions.innerHTML = hasAny ? bulkActions() : "";
        renderedList = markup;
        hasNotifications = hasAny;
        if (data.unread && !ctx.offlineData) ctx.refreshUnread(data.unread);
        return data;
    }

    async function changeOne(button, method, suffix = "") {
        await ctx.api("/notifications/" + encodeURIComponent(button.dataset.value) + suffix, {method, body:{}});
        if (ctx.isCurrent()) await refreshList();
    }

    async function changeAll(path, method) {
        if (changingAll) return;
        changingAll = true;
        try {
            await ctx.api(path, {method, body:{ownerId}});
            if (!ctx.isCurrent()) return;
            if (method === "DELETE") ctx.closeModal();
            if (params.has("cursor")) {
                const query = new URLSearchParams(params);
                query.delete("cursor");
                await ctx.navigate(notificationsUrl(query), true);
            } else {
                await refreshList();
            }
        } finally {
            changingAll = false;
        }
    }

    ctx.actions.readNotification = button => changeOne(button, "PATCH", "/read");
    ctx.actions.deleteNotification = button => changeOne(button, "DELETE");
    ctx.actions.readAllNotifications = () => changeAll("/notifications/read-all", "PATCH");
    ctx.actions.confirmDeleteNotifications = () => {
        if (changingAll) return;
        ctx.modal("Удалить все уведомления?", `<p>Уведомления будут удалены во всех категориях.</p>
            <div class="modal-actions">
                <button type="button" class="btn" data-action="closeModal">Отмена</button>
                <button type="button" class="btn danger" data-action="deleteAllNotifications">Удалить все</button>
            </div>`);
    };
    ctx.actions.deleteAllNotifications = () => changeAll("/notifications/all", "DELETE");
    ctx.onChange = ({target}) => {
        if (target.id !== "notification-type") return;
        const query = new URLSearchParams(params);
        query.delete("cursor");
        if (target.value) query.set("type", target.value);
        else query.delete("type");
        ctx.navigate(notificationsUrl(query), true);
    };

    const data = await refreshList();
    if (!data) return "";
    if (!params.has("cursor")) ctx.refreshNotifications = refreshList;
    const categories = {"":"Все категории", ...data.categories};
    if (category === "comment" || data.items.some(item => item.type === "comment")) categories.comment = "Комментарии";
    return `${heading("Уведомления", "", '<a class="btn" href="/settings#notification-settings">Настроить</a>')}
        <div class="notification-controls">
            <nav class="tabs" aria-label="Уведомления">${tab(false, "Все")}${tab(true, "Непрочитанные")}</nav>
            <div class="filter-bar"><label for="notification-type">Категория</label><select name="type" id="notification-type">
                ${Object.entries(categories).map(([key, label]) => `<option value="${esc(key)}" ${key === category ? "selected" : ""}>${esc(label)}</option>`).join("")}
            </select></div>
        </div>
        ${params.has("cursor") ? '<p><a class="text-link" href="/notifications">К новым уведомлениям</a></p>' : ""}
        <div id="notification-bulk-actions">${hasNotifications ? bulkActions() : ""}</div>
        <div id="notification-list">${renderedList}</div>`;
}
