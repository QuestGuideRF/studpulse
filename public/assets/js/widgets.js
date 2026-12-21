import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
const storeURL = "https://apps.apple.com/app/scriptable/id1405459188",
  storeLink = `<a href="${storeURL}" target="_blank" rel="noopener noreferrer">Установить Scriptable ${icon("external")}</a>`,
  typeIcons = {
    schedule_today: "schedule",
    schedule_tomorrow: "schedule",
    next_class: "clock",
    current_class: "pulse",
    group_rating: "rating",
    mail: "mail",
    notifications: "notifications",
    combined: "grid",
  };
function openScriptable() {
  const e = document.createElement("a");
  (e.href = "scriptable:///add"), e.click();
}
function installationSteps(e) {
  return `<ol class="widget-steps">\n        ${e ? "" : "<li>Создайте виджет или нажмите «Код» рядом с его названием. Скопируйте код.</li>"}\n        <li>Откройте Scriptable и нажмите «+».<br>${storeLink}</li>\n        <li>Вставьте код, назовите скрипт ${e ? `«${esc(e)}»` : "как виджет"} и запустите его.</li>\n        <li>Добавьте виджет Scriptable на экран и выберите свой скрипт в его настройках.</li>\n    </ol>`;
}
function showCode(e, t, a, n) {
  const i = document.createElement("dialog");
  i.className = "widget-install";
  i.setAttribute("aria-labelledby", "widget-install-title");
  i.innerHTML = `\n        <header class="widget-head">\n            <span class="icon-box">${icon(n ? "check" : "grid")}</span>\n            <h2 id="widget-install-title">${n ? "Виджет создан" : "Код для Scriptable"}</h2>\n            <button class="icon-btn" type="button" data-close aria-label="Закрыть">${icon("close")}</button>\n        </header>\n        <div class="widget-install-body">\n            <p>Скопируйте код для виджета «${esc(t.name)}».</p>\n            <div class="widget-install-actions">\n                <button class="btn primary" type="button" data-copy-code autofocus>${icon("file")}Скопировать код</button>\n                <button class="btn" type="button" data-open-scriptable>${icon("external")}Открыть Scriptable</button>\n            </div>\n            <p class="widget-caption" role="status">Код содержит ключ доступа. Не передавайте его другим людям.</p>\n            ${installationSteps(t.name)}\n            <details><summary>Показать JavaScript</summary>\n                <textarea readonly spellcheck="false" aria-label="Код Scriptable"></textarea>\n            </details>\n        </div>`;
  const o = i.querySelector("textarea");
  o.value = a;
  i.querySelector("[data-close]").onclick = () => i.close();
  i.querySelector("[data-open-scriptable]").onclick = openScriptable;
  const s = i.querySelector("[data-copy-code]");
  s.onclick = async () => {
    try {
      await navigator.clipboard.writeText(a);
    } catch {
      i.querySelector("details").open = !0;
      o.focus();
      o.select();
      let e = false;
      try {
        e = document.execCommand("copy");
      } catch {}
      if (!e)
        return void (i.querySelector("[role=status]").textContent =
          "Скопируйте выделенный код вручную. Не передавайте его другим людям.");
    }
    s.innerHTML = `${icon("check")}Код скопирован`;
  };
  i.addEventListener("close", () => i.remove(), { once: true });
  e.append(i);
  i.showModal();
}
export function mountWidgets(e, t) {
  const { api: a, toast: n } = e,
    i = document.querySelector("#integrations");
  if (!i || document.querySelector("#scriptable-widgets")) return;
  const o = document.createElement("section");
  o.id = "scriptable-widgets";
  o.className = "card card-pad widget-panel";
  o.innerHTML = `\n        <link rel="stylesheet" href="/assets/css/widgets.css?v=3">\n        <div class="widget-panel-head">\n            <h2 id="widgets" tabindex="-1">Виджеты</h2>\n            <button type="button" class="btn primary" data-widget-action="create" disabled>${icon("plus")}Создать виджет</button>\n        </div>\n        <p class="widget-caption" data-intro>Расписание, рейтинг и почта на экране iPhone или iPad через Scriptable.</p>\n        <div data-load-error hidden role="alert"><p></p><button class="btn" type="button" data-widget-action="reload">Повторить</button></div>\n        <div data-widget-list></div>\n        <details class="widget-access" hidden>\n            <summary>${icon("shield")}Доступ Scriptable<span class="badge" data-key-state></span></summary>\n            <p class="widget-caption">Все виджеты используют общий ключ. После его замены потребуется заново скопировать код в Scriptable.</p>\n            <div class="row">\n                <button type="button" class="btn" data-widget-action="rotate-key"></button>\n                <button type="button" class="btn danger" data-widget-action="revoke-key">Отозвать ключ</button>\n            </div>\n        </details>\n        <details class="widget-help"><summary>${icon("info")}Как установить виджет</summary>\n            ${installationSteps()}\n        </details>`;
  i.after(o);
  const s = o.querySelector("[data-widget-list]"),
    c = o.querySelector(".widget-access"),
    l = o.querySelector("[data-load-error]"),
    r = o.querySelector('[data-widget-action="create"]'),
    d = e.state.user.id,
    p = "studpulse-scriptable-key:" + d;
  let u,
    b,
    y,
    g = [],
    w = {},
    m = false;
  try {
    b = JSON.parse(localStorage.getItem(p));
  } catch {}
  function f() {
    b = null;
    try {
      localStorage.removeItem(p);
    } catch {}
  }
  function h() {
    c.hidden = !g.length;
    c.querySelector("[data-key-state]").textContent = w.enabled ? "Активен" : "Выключен";
    c.querySelector('[data-widget-action="rotate-key"]').textContent = w.enabled
      ? "Заменить ключ"
      : "Создать ключ";
    c.querySelector('[data-widget-action="revoke-key"]').hidden = !w.enabled;
  }
  function S(e) {
    w = { enabled: Boolean(e), version: e?.version };
    f();
    h();
  }
  function v() {
    o.querySelector("[data-intro]").hidden = g.length > 0;
    s.innerHTML = g
      .map(
        ({ id: e, name: t, config: a }) =>
          `\n            <article class="widget-row" data-widget-id="${esc(e)}">\n                <button type="button" class="widget-edit" data-widget-action="edit" title="Редактировать виджет">\n                    <span class="icon-box">${icon(typeIcons[a.type])}</span>\n                    <span><strong>${esc(t)}</strong>\n                    <small>${t === u.types[a.type].label ? "" : esc(u.types[a.type].label) + " · "}${esc(u.families[a.family].label)}</small></span>\n                </button>\n                <button type="button" class="btn" data-widget-action="copy" aria-label="Код Scriptable для «${esc(t)}»">Код</button>\n                <button type="button" class="icon-btn" data-widget-action="more" aria-label="Действия с виджетом «${esc(t)}»" aria-expanded="false">${icon("more")}</button>\n                <div class="widget-actions" hidden>\n                    ${[
            ["edit", "Редактировать"],
            ["duplicate", "Дублировать"],
            ["rename", "Переименовать"],
            ["open", "Открыть Scriptable"],
            ["delete", "Удалить"],
          ]
            .map(
              ([e, t]) =>
                `<button class="btn ${"delete" === e ? "danger" : ""}" type="button" data-widget-action="${e}">${t}</button>`
            )
            .join("")}\n                </div>\n            </article>`
      )
      .join("");
    for (const [e, t] of Array.from(s.children).entries()) {
      const { colors: a, family: n } = g[e].config;
      if (n.startsWith("accessory")) continue;
      const i = t.querySelector(".icon-box");
      a.background && (i.style.backgroundColor = a.background);
      a.primary && (i.style.color = a.primary);
    }
    h();
  }
  async function k() {
    l.hidden = true;
    try {
      const e = await a("/widgets", { signal: t });
      if (t.aborted) return;
      u = e.design;
      g = e.items;
      w = e.access || {};
      r.disabled = false;
      v();
      b &&
        !y &&
        (w.enabled && w.version === b.version && b.token
          ? (y = a("/widgets/access", {
              method: "POST",
              signal: t,
              body: { reveal: true, previousToken: b.token },
            })
              .then(f)
              .catch(() => {})
              .finally(() => {
                y = null;
              }))
          : f());
    } catch (e) {
      if (t.aborted) return;
      l.querySelector("p").textContent = e.message || "Не удалось загрузить виджеты.";
      l.hidden = false;
    }
  }
  function $({ id: e, name: t, config: a, revision: n, accessKey: i }) {
    i && S(i);
    g = [{ id: e, name: t, config: a, revision: n }, ...g.filter((t) => t.id !== e)];
    v();
  }
  async function q() {
    const e = await a("/widgets/access", { method: "POST", body: { rotate: w.enabled } });
    if (!e.token) throw new Error("Ключ изменился. Обновите список виджетов.");
    S(e);
    return e;
  }
  async function x(e, n = false) {
    const { generateScript: i } = await import("./widgets-scriptable.js?v=7");
    if (t.aborted) return;
    let s = e.accessKey;
    if (
      !s &&
      (await y,
      (w = await a("/widgets/access", { signal: t })),
      h(),
      w.enabled &&
        ((s = await a("/widgets/access", {
          method: "POST",
          signal: t,
          body: { reveal: true, previousToken: b?.token },
        })),
        f()),
      !s?.token)
    ) {
      const e = w.enabled
        ? "Исходный ключ недоступен. Заменить его? Для установленных скриптов потребуется заново скопировать код."
        : "Доступ выключен. Создать общий ключ для виджетов?";
      if (!window.confirm(e)) return;
      s = await q();
    }
    if (t.aborted) return;
    const c = i({
      id: e.id,
      userId: d,
      token: s.token,
      tokenVersion: s.version,
      design: u,
      baseUrl: location.origin,
    });
    showCode(o, e, c, n);
  }
  async function E(e, i = false) {
    const { openBuilder: s } = await import("./widget-builder.js?v=5");
    t.aborted ||
      s({
        item: e,
        rename: i,
        panel: o,
        api: a,
        signal: t,
        design: u,
        typeIcons,
        saved: $,
        install: x,
        load: k,
        toast: n,
      });
  }
  o.addEventListener("click", async (e) => {
    const i = e.target.closest("[data-widget-action]");
    if (i && !m) {
      m = !0;
      i.disabled = !0;
      try {
        await (async function (e, t) {
          const i = t.closest("[data-widget-id]"),
            o = g.find((e) => e.id === i?.dataset.widgetId);
          if ("more" === e) {
            const e = i.querySelector(".widget-actions");
            e.hidden = !e.hidden;
            t.setAttribute("aria-expanded", String(!e.hidden));
          } else if ("reload" === e) await k();
          else if ("create" === e) await E(null);
          else if ("edit" === e || "rename" === e) await E(o, "rename" === e);
          else if ("duplicate" === e) {
            const e = Array.from(o.name).slice(0, 72).join("") + " — копия",
              t = await a("/widgets/" + o.id + "/duplicate", { method: "POST", body: { name: e } });
            $(t);
            await E(t, !0);
          } else
            "copy" === e
              ? await x(o)
              : "open" === e
                ? openScriptable()
                : "delete" === e && confirm(`Удалить виджет «${o.name}»?`)
                  ? ((await a("/widgets/" + o.id, { method: "DELETE" })).accessKeyRevoked && S(null),
                    (g = g.filter((e) => e.id !== o.id)),
                    v())
                  : "revoke-key" === e &&
                      w.enabled &&
                      confirm("Отозвать общий ключ? Скрипты перестанут получать данные.")
                    ? (await a("/widgets/access", { method: "DELETE" }), S(null))
                    : "rotate-key" !== e ||
                      (w.enabled &&
                        !confirm("Заменить ключ? Все установленные скрипты перестанут получать данные.")) ||
                      (await q(), n("Ключ создан. Скопируйте код в Scriptable."));
        })(i.dataset.widgetAction, i);
      } catch (e) {
        t.aborted || n(e.message || "Не удалось выполнить действие.", true);
      } finally {
        m = !1;
        i.disabled = !1;
      }
    }
  });
  t.addEventListener(
    "abort",
    () => {
      for (const e of o.querySelectorAll("dialog[open]")) e.close();
    },
    { once: true }
  );
  const targeted = ["#widgets", "#scriptable-widgets"].includes(location.hash);
  if (targeted || b?.token || !("IntersectionObserver" in window)) {
    k();
    if (targeted) o.scrollIntoView({ block: "center" });
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      if (!t.aborted && o.isConnected) k();
    },
    { rootMargin: "400px 0px" }
  );
  t.addEventListener("abort", () => observer.disconnect(), { once: true });
  observer.observe(o);
}
