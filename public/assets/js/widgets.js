import { icon } from "./icons.js?v=114";
import { esc } from "./ui.js?v=113";

const storeURL = "https://apps.apple.com/app/scriptable/id1405459188";
const storeLink = `<a href="${storeURL}" target="_blank" rel="noopener noreferrer">Установить Scriptable ${icon("external")}</a>`;
const typeIcons = {
    schedule_today: "schedule", schedule_tomorrow: "schedule", next_class: "clock",
    current_class: "pulse", group_rating: "rating", mail: "mail", notifications: "notifications", combined: "grid"
};

function openScriptable() {
    const link = document.createElement("a");
    link.href = "scriptable:///add";
    link.click();
}

function installationSteps(name) {
    return `<ol class="widget-steps">
        ${name ? "" : "<li>Создайте виджет или нажмите «Код» рядом с его названием. Скопируйте код.</li>"}
        <li>Откройте Scriptable и нажмите «+».<br>${storeLink}</li>
        <li>Вставьте код, назовите скрипт ${name ? `«${esc(name)}»` : "как виджет"} и запустите его.</li>
        <li>Добавьте виджет Scriptable на экран и выберите свой скрипт в его настройках.</li>
    </ol>`;
}

function showCode(panel, item, code, created) {
    const dialog = document.createElement("dialog");
    dialog.className = "widget-install";
    dialog.setAttribute("aria-labelledby", "widget-install-title");
    dialog.innerHTML = `
        <header class="widget-head">
            <span class="icon-box">${icon(created ? "check" : "grid")}</span>
            <h2 id="widget-install-title">${created ? "Виджет создан" : "Код для Scriptable"}</h2>
            <button class="icon-btn" type="button" data-close aria-label="Закрыть">${icon("close")}</button>
        </header>
        <div class="widget-install-body">
            <p>Скопируйте код для виджета «${esc(item.name)}».</p>
            <div class="widget-install-actions">
                <button class="btn primary" type="button" data-copy-code autofocus>${icon("file")}Скопировать код</button>
                <button class="btn" type="button" data-open-scriptable>${icon("external")}Открыть Scriptable</button>
            </div>
            <p class="widget-caption" role="status">Код содержит ключ доступа. Не передавайте его другим людям.</p>
            ${installationSteps(item.name)}
            <details><summary>Показать JavaScript</summary>
                <textarea readonly spellcheck="false" aria-label="Код Scriptable"></textarea>
            </details>
        </div>`;
    const area = dialog.querySelector("textarea");
    area.value = code;
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    dialog.querySelector("[data-open-scriptable]").onclick = openScriptable;
    const copy = dialog.querySelector("[data-copy-code]");
    copy.onclick = async () => {
        try {
            await navigator.clipboard.writeText(code);
        } catch {
            dialog.querySelector("details").open = true;
            area.focus();
            area.select();
            let copied = false;
            try { copied = document.execCommand("copy"); } catch {}
            if (!copied) {
                dialog.querySelector("[role=status]").textContent = "Скопируйте выделенный код вручную. Не передавайте его другим людям.";
                return;
            }
        }
        copy.innerHTML = `${icon("check")}Код скопирован`;
    };
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    panel.append(dialog);
    dialog.showModal();
}

export function mountWidgets(context, signal) {
    const { api, toast } = context;
    const integrations = document.querySelector("#integrations");
    if (!integrations || document.querySelector("#scriptable-widgets")) return;

    const panel = document.createElement("section");
    panel.id = "scriptable-widgets";
    panel.className = "card card-pad widget-panel";
    panel.innerHTML = `
        <link rel="stylesheet" href="/assets/css/widgets.css?v=2">
        <div class="widget-panel-head">
            <h2 id="widgets" tabindex="-1">Виджеты</h2>
            <button type="button" class="btn primary" data-widget-action="create" disabled>${icon("plus")}Создать виджет</button>
        </div>
        <p class="widget-caption" data-intro>Расписание, рейтинг и почта на экране iPhone или iPad через Scriptable.</p>
        <div data-load-error hidden role="alert"><p></p><button class="btn" type="button" data-widget-action="reload">Повторить</button></div>
        <div data-widget-list></div>
        <details class="widget-access" hidden>
            <summary>${icon("shield")}Доступ Scriptable<span class="badge" data-key-state></span></summary>
            <p class="widget-caption">Все виджеты используют общий ключ. После его замены потребуется заново скопировать код в Scriptable.</p>
            <div class="row">
                <button type="button" class="btn" data-widget-action="rotate-key"></button>
                <button type="button" class="btn danger" data-widget-action="revoke-key">Отозвать ключ</button>
            </div>
        </details>
        <details class="widget-help"><summary>${icon("info")}Как установить виджет</summary>
            ${installationSteps()}
        </details>`;
    integrations.after(panel);
    const list = panel.querySelector("[data-widget-list]");
    const accessPanel = panel.querySelector(".widget-access");
    const error = panel.querySelector("[data-load-error]");
    const create = panel.querySelector('[data-widget-action="create"]');
    const userId = context.state.user.id;
    const keyName = "studpulse-scriptable-key:" + userId;
    let design, items = [], access = {}, busy = false;
    let previousKey, migration;
    try { previousKey = JSON.parse(localStorage.getItem(keyName)); } catch {}

    function clearPreviousKey() {
        previousKey = null;
        try { localStorage.removeItem(keyName); } catch {}
    }

    function updateAccess() {
        accessPanel.hidden = !items.length;
        accessPanel.querySelector("[data-key-state]").textContent = access.enabled ? "Активен" : "Выключен";
        accessPanel.querySelector('[data-widget-action="rotate-key"]').textContent = access.enabled ? "Заменить ключ" : "Создать ключ";
        accessPanel.querySelector('[data-widget-action="revoke-key"]').hidden = !access.enabled;
    }

    function rememberKey(key) {
        access = { enabled: Boolean(key), version: key?.version };
        clearPreviousKey();
        updateAccess();
    }

    function render() {
        panel.querySelector("[data-intro]").hidden = items.length > 0;
        list.innerHTML = items.map(({ id, name, config }) => `
            <article class="widget-row" data-widget-id="${esc(id)}">
                <button type="button" class="widget-edit" data-widget-action="edit" title="Редактировать виджет">
                    <span class="icon-box">${icon(typeIcons[config.type])}</span>
                    <span><strong>${esc(name)}</strong>
                    <small>${name === design.types[config.type].label ? "" : esc(design.types[config.type].label) + " · "}${esc(design.families[config.family].label)}</small></span>
                </button>
                <button type="button" class="btn" data-widget-action="copy" aria-label="Код Scriptable для «${esc(name)}»">Код</button>
                <button type="button" class="icon-btn" data-widget-action="more" aria-label="Действия с виджетом «${esc(name)}»" aria-expanded="false">${icon("more")}</button>
                <div class="widget-actions" hidden>
                    ${[["edit", "Редактировать"], ["duplicate", "Дублировать"], ["rename", "Переименовать"],
                        ["open", "Открыть Scriptable"], ["delete", "Удалить"]].map(([action, label]) =>
                        `<button class="btn ${action === "delete" ? "danger" : ""}" type="button" data-widget-action="${action}">${label}</button>`
                    ).join("")}
                </div>
            </article>`).join("");
        for (const [index, row] of Array.from(list.children).entries()) {
            const { colors, family } = items[index].config;
            if (family.startsWith("accessory")) continue;
            const tile = row.querySelector(".icon-box");
            if (colors.background) tile.style.backgroundColor = colors.background;
            if (colors.primary) tile.style.color = colors.primary;
        }
        updateAccess();
    }

    async function load() {
        error.hidden = true;
        try {
            const result = await api("/widgets", { signal });
            if (signal.aborted) return;
            design = result.design;
            items = result.items;
            access = result.access || {};
            create.disabled = false;
            render();
            if (previousKey && !migration) {
                if (!access.enabled || access.version !== previousKey.version || !previousKey.token) {
                    clearPreviousKey();
                } else {
                    migration = api("/widgets/access", {
                        method: "POST", signal, body: { reveal: true, previousToken: previousKey.token }
                    }).then(clearPreviousKey).catch(() => {}).finally(() => { migration = null; });
                }
            }
        } catch (e) {
            if (signal.aborted) return;
            error.querySelector("p").textContent = e.message || "Не удалось загрузить виджеты.";
            error.hidden = false;
        }
    }

    function saved({ id, name, config, revision, accessKey }) {
        if (accessKey) rememberKey(accessKey);
        items = [{ id, name, config, revision }, ...items.filter(item => item.id !== id)];
        render();
    }

    async function issueKey() {
        const next = await api("/widgets/access", { method: "POST", body: { rotate: access.enabled } });
        if (!next.token) throw new Error("Ключ изменился. Обновите список виджетов.");
        rememberKey(next);
        return next;
    }

    async function install(item, created = false) {
        const { generateScript } = await import("./widgets-scriptable.js?v=6");
        if (signal.aborted) return;
        let key = item.accessKey;
        if (!key) {
            await migration;
            access = await api("/widgets/access", { signal });
            updateAccess();
            if (access.enabled) {
                key = await api("/widgets/access", {
                    method: "POST", signal, body: { reveal: true, previousToken: previousKey?.token }
                });
                clearPreviousKey();
            }
            if (!key?.token) {
                const question = access.enabled
                    ? "Исходный ключ недоступен. Заменить его? Для установленных скриптов потребуется заново скопировать код."
                    : "Доступ выключен. Создать общий ключ для виджетов?";
                if (!window.confirm(question)) return;
                key = await issueKey();
            }
        }
        if (signal.aborted) return;
        const code = generateScript({
            id: item.id, userId, token: key.token, tokenVersion: key.version,
            design, baseUrl: location.origin
        });
        showCode(panel, item, code, created);
    }

    async function edit(item, rename = false) {
        const { openBuilder } = await import("./widget-builder.js?v=2");
        if (signal.aborted) return;
        openBuilder({ item, rename, panel, api, signal, design, typeIcons, saved, install, load, toast });
    }

    async function perform(action, button) {
        const row = button.closest("[data-widget-id]");
        const item = items.find(entry => entry.id === row?.dataset.widgetId);
        if (action === "more") {
            const actions = row.querySelector(".widget-actions");
            actions.hidden = !actions.hidden;
            button.setAttribute("aria-expanded", String(!actions.hidden));
        } else if (action === "reload") {
            await load();
        } else if (action === "create") {
            await edit(null);
        } else if (action === "edit" || action === "rename") {
            await edit(item, action === "rename");
        } else if (action === "duplicate") {
            const name = Array.from(item.name).slice(0, 72).join("") + " — копия";
            const copy = await api("/widgets/" + item.id + "/duplicate", { method: "POST", body: { name } });
            saved(copy);
            await edit(copy, true);
        } else if (action === "copy") {
            await install(item);
        } else if (action === "open") {
            openScriptable();
        } else if (action === "delete" && confirm(`Удалить виджет «${item.name}»?`)) {
            const result = await api("/widgets/" + item.id, { method: "DELETE" });
            if (result.accessKeyRevoked) rememberKey(null);
            items = items.filter(entry => entry.id !== item.id);
            render();
        } else if (action === "revoke-key" && access.enabled && confirm("Отозвать общий ключ? Скрипты перестанут получать данные.")) {
            await api("/widgets/access", { method: "DELETE" });
            rememberKey(null);
        } else if (action === "rotate-key" && (!access.enabled || confirm("Заменить ключ? Все установленные скрипты перестанут получать данные."))) {
            await issueKey();
            toast("Ключ создан. Скопируйте код в Scriptable.");
        }
    }

    panel.addEventListener("click", async event => {
        const button = event.target.closest("[data-widget-action]");
        if (!button || busy) return;
        busy = true;
        button.disabled = true;
        try {
            await perform(button.dataset.widgetAction, button);
        } catch (e) {
            if (!signal.aborted) toast(e.message || "Не удалось выполнить действие.", true);
        } finally {
            busy = false;
            button.disabled = false;
        }
    });
    signal.addEventListener("abort", () => {
        for (const dialog of panel.querySelectorAll("dialog[open]")) dialog.close();
    }, { once: true });
    load();
    if (["#widgets", "#scriptable-widgets"].includes(location.hash)) panel.scrollIntoView({ block: "center" });
}

