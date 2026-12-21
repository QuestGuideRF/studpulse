import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
import { widgetView } from "./widget-view.js?v=4";
const templates = {
    classic: ["Классический", {}],
    minimal: ["Минималистичный", { type: "next_class", family: "small" }],
    compact: ["Компактное расписание", { family: "small", fontSize: 12 }],
    combined: [
      "Комбинированный",
      {
        type: "combined",
        family: "large",
        blocks: ["schedule_today", "next_class", "group_rating", "mail", "notifications"],
      },
    ],
    lock: ["Для экрана блокировки", { type: "next_class", family: "accessoryRectangular" }],
    light: ["Светлый", { theme: "light" }],
    dark: ["Тёмный", { theme: "dark" }],
  },
  shortTypes = { schedule_today: "На сегодня", schedule_tomorrow: "На завтра", combined: "Несколько блоков" },
  sizes = {
    home: ["Экран «Домой»", { small: "Малый", medium: "Средний", large: "Большой" }],
    ipad: ["iPad", { extraLarge: "Горизонтальный", extraLargePortrait: "Вертикальный" }],
    lock: [
      "Экран блокировки",
      { accessoryCircular: "Круг", accessoryRectangular: "Прямоугольник", accessoryInline: "Строка" },
    ],
  },
  tabs = { basics: "Основное", content: "Данные", style: "Оформление" },
  initialPhoto = { focusX: 0.5, focusY: 0.5, overlay: 0.28, overlayMode: "dark" };
function defaults(e) {
  const t = {};
  for (const [n, a] of Object.entries(e.types))
    a.fields && (t[n] = Object.fromEntries(Object.entries(a.fields).map(([e, t]) => [e, t[1]])));
  return { ...e.defaults, fields: t, colors: Object.fromEntries(Object.keys(e.colors).map((e) => [e, null])) };
}
function options(e) {
  return Object.entries(e)
    .map(([e, t]) => `<option value="${e}">${esc(t)}</option>`)
    .join("");
}
function picker(e, t, n, a = "") {
  return `<label class="widget-picker ${a}">\n        ${"family" === e ? '<span class="widget-shape" aria-hidden="true"></span>' : ""}\n        <span data-value="${e}">${esc(t)}</span>${icon("chevron")}\n        <select name="${e}" aria-label="${esc(t)}">${n}</select>\n    </label>`;
}
function slider(e, t, n, a) {
  return `<label class="widget-slider">\n        <span>${t}</span><output data-output="${e}"></output>\n        <input type="range" name="${e}" min="${n}" max="${a}" step="1">\n    </label>`;
}
function appearance(e) {
  return `\n        <div data-style-home>\n            <fieldset>\n                <legend>Тема</legend>\n                <div class="widget-choices widget-themes">\n                    ${[
    ["system", "Система", "settings"],
    ["light", "Светлая", "sun"],
    ["dark", "Тёмная", "moon"],
  ]
    .map(
      ([e, t, n]) =>
        `<label class="widget-choice">\n                            <input type="radio" name="theme" value="${e}">${icon(n)}${t}\n                        </label>`
    )
    .join(
      ""
    )}\n                </div>\n            </fieldset>\n            ${slider("fontSize", "Размер текста", 10, 22)}\n            <fieldset>\n                <legend>Цвета</legend>\n                <div class="widget-colors">\n                    ${Object.entries(
    e.colors
  )
    .map(
      ([e, [t]]) =>
        `<label><input type="color" data-color-picker="${e}" aria-label="${esc(t)}">\n                            ${{ primary: "Акцент", text: "Текст", background: "Фон" }[e]}\n                        </label>`
    )
    .join(
      ""
    )}\n                </div>\n            </fieldset>\n            <div class="widget-photo">\n                <label class="btn" for="widget-photo">${icon("upload")}<span data-upload-label>Добавить фото на фон</span>\n                    <input id="widget-photo" type="file" accept="image/jpeg,image/png,image/webp">\n                </label>\n                <button class="btn danger" type="button" data-remove-photo>Убрать фото</button>\n            </div>\n            <div data-photo-settings hidden>\n                ${slider("focusX", "По горизонтали", 0, 100)}\n                ${slider("focusY", "По вертикали", 0, 100)}\n                <div class="widget-overlay">\n                    ${picker("overlayMode", "Наложение", options({ dark: "Затемнить", light: "Осветлить" }))}\n                    ${slider("overlay", "Интенсивность", 0, 75)}\n                </div>\n            </div>\n            <button class="btn text" type="button" data-reset>${icon("refresh")}Сбросить оформление</button>\n        </div>\n        <div data-style-lock hidden>\n            <span class="icon-box">${icon("lock")}</span>\n            <h3>Экран блокировки</h3>\n            <p class="widget-caption">Цвета, фон и размер текста выбирает iOS. Для своего оформления выберите виджет на экране «Домой».</p>\n            <button class="btn" type="button" data-home>Перейти на экран «Домой»</button>\n        </div>`;
}
function builderMarkup(e, t, n) {
  const a = Object.entries(sizes),
    i = Object.fromEntries(Object.entries(templates).map(([e, [t]]) => [e, t]));
  return `\n        <form class="widget-form" novalidate>\n            <header class="widget-head">\n                <span class="icon-box">${icon("grid")}</span>\n                <h2 id="widget-title">${t ? "Настройка виджета" : "Новый виджет"}</h2>\n                ${picker("template", "Шаблоны", `<option value="" disabled selected>Шаблоны</option>${options(i)}`)}\n                <button class="icon-btn" type="button" data-close aria-label="Закрыть">${icon("close")}</button>\n            </header>\n            <div class="widget-workspace">\n                <div class="widget-editor">\n                    <div role="tablist" class="tabs" aria-label="Настройки виджета">\n                        ${Object.entries(
    tabs
  )
    .map(
      ([e, t]) =>
        `<button type="button" class="tab" id="widget-tab-${e}" role="tab" aria-controls="widget-${e}" data-tab="${e}">${t}</button>`
    )
    .join(
      ""
    )}\n                    </div>\n                    <div class="widget-pane" id="widget-basics" role="tabpanel" aria-labelledby="widget-tab-basics">\n                        <div class="widget-line">\n                            <h3 id="widget-type-title">Тип виджета</h3>\n                            <button class="btn text" type="button" data-content hidden>Настроить блоки ${icon("arrow")}</button>\n                        </div>\n                        <div class="widget-types" role="radiogroup" aria-labelledby="widget-type-title">\n                            ${Object.entries(
    e.types
  )
    .map(
      ([e, { label: t }]) =>
        `\n                                <label class="widget-choice" title="${esc(t)}">\n                                    <input type="radio" name="type" value="${e}" aria-label="${esc(t)}">\n                                    ${icon(n[e])}<span>${esc(shortTypes[e] || t)}</span>\n                                </label>`
    )
    .join(
      ""
    )}\n                        </div>\n                        <label class="field widget-name">Название\n                            <input type="text" name="name" maxlength="80" required autocomplete="off">\n                        </label>\n                    </div>\n                    <div class="widget-pane" id="widget-content" role="tabpanel" aria-labelledby="widget-tab-content" hidden></div>\n                    <div class="widget-pane" id="widget-style" role="tabpanel" aria-labelledby="widget-tab-style" hidden>\n                        ${appearance(e)}\n                    </div>\n                </div>\n                <aside class="widget-preview" aria-label="Предпросмотр">\n                    <div class="widget-line">\n                        <h3>Предпросмотр</h3>\n                        ${picker("family", "Размер виджета", a.map(([, [e, t]]) => `<optgroup label="${esc(e)}">${options(t)}</optgroup>`).join(""), "widget-mobile-size")}\n                        ${picker("source", "Данные для просмотра", options({ example: "Пример", live: "Мои данные" }))}\n                    </div>\n                    <button type="button" class="widget-stage" data-widget-preview aria-label="Увеличить предпросмотр"\n                        aria-describedby="widget-preview-lines" aria-pressed="false">\n                        <span class="widget-viewport">\n                            <span class="widget-frame">\n                                <span class="widget-sample">\n                                    <img alt="" hidden><span class="widget-shade" hidden></span>\n                                    <span class="widget-lines" id="widget-preview-lines"></span>\n                                </span>\n                            </span>\n                        </span>\n                        <span class="widget-zoom" aria-hidden="true">\n                            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">\n                                <path d="M3 8V3h5M12 17h5v-5M3 3l5 5m9 9-5-5"/>\n                                <path d="M3 8h5V3M12 17v-5h5M3 3l5 5m9 9-5-5"/>\n                            </svg>\n                        </span>\n                    </button>\n                    <p class="widget-caption" data-preview-note role="status" hidden></p>\n                    <div class="widget-desktop-size">\n                        <div class="widget-line">\n                            <h3 id="widget-size-label">Размер</h3>\n                            ${picker("screen", "Экран", options(Object.fromEntries(a.map(([e, [t]]) => [e, t]))))}\n                        </div>\n                        <div class="widget-choices" data-sizes role="radiogroup" aria-labelledby="widget-size-label"></div>\n                    </div>\n                </aside>\n            </div>\n            <footer class="widget-foot">\n                <p class="widget-caption" role="status" data-status></p>\n                <button class="btn text" type="button" data-undo hidden>${icon("left")}Вернуть настройки</button>\n                <button class="btn" type="button" data-close>Отмена</button>\n                <button class="btn primary" type="submit">${t ? "Сохранить" : "Создать виджет"}</button>\n            </footer>\n        </form>`;
}
function fieldsFor(e, t, n) {
  return `<div class="widget-fields">${Object.entries(e.types[n].fields)
    .map(
      ([e, [a]]) =>
        `<label class="neon-toggle">${esc(a)}\n            <input type="checkbox" role="switch" data-field="${e}" data-field-block="${n}"\n                ${t.fields[n][e] ? "checked" : ""}>\n        </label>`
    )
    .join("")}</div>`;
}
function renderContent(e, t, n) {
  if ("combined" !== n.type)
    return void (e.innerHTML = `<h3>${esc(t.types[n.type].label)}</h3>${fieldsFor(t, n, n.type)}`);
  const a = new Set(Array.from(e.querySelectorAll("details[open]"), (e) => e.dataset.block)),
    i = n.blocks,
    o = Object.keys(n.fields).filter((e) => !i.includes(e));
  e.innerHTML = `<h3>Блоки и их порядок</h3>\n        <p class="widget-caption">Нажмите на название блока, чтобы выбрать сведения.</p>\n        ${[
    ...i,
    ...o,
  ]
    .map((e, o) => {
      const s = esc(t.types[e].label),
        l = o < i.length,
        r = (t, n) =>
          `<button type="button" class="icon-btn" data-move="${t}"\n                data-block="${e}" aria-label="${t < 0 ? "Поднять" : "Опустить"} блок «${s}»"\n                ${n ? "disabled" : ""}>${icon("chevron")}</button>`;
      return `<div class="widget-block">\n                <input type="checkbox" data-block-toggle="${e}" aria-label="${s}" ${l ? "checked" : ""}>\n                ${l ? `<details data-block="${e}" ${a.has(e) ? "open" : ""}>\n                    <summary>${s}${icon("chevron")}</summary>${fieldsFor(t, n, e)}\n                    </details><div class="widget-move">${r(-1, 0 === o)}${r(1, o === i.length - 1)}</div>` : `<button type="button" data-add="${e}">${s}</button>`}\n            </div>`;
    })
    .join("")}`;
}
const zone = "Europe/Moscow",
  dayKey = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }),
  dateLabel = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, day: "numeric", month: "short" }),
  timeLabel = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, hour: "2-digit", minute: "2-digit" });
function examples() {
  const e = Date.parse(dayKey.format(new Date()) + "T10:05:00+03:00"),
    t = (t) => new Date(e + 6e4 * t).toISOString();
  function n(e, n, a, i, o) {
    return { title: e, start: t(n), end: t(n + 95), room: a, type: i, teacher: o };
  }
  return {
    now: e,
    schedule: [
      n("Математический анализ", -45, "Ауд. А-312", "Лекция", "А. С. Иванова"),
      n("Программирование", 65, "Ауд. Е-214", "Практика", "И. В. Соколов"),
      n("Физика", 1395, "Ауд. Б-401", "Лабораторная", "М. В. Кузнецова"),
    ],
    rating: { place: 7, average: 4.6, absences: 2, updatedAt: t(-25) },
    mail: 3,
    mailUpdatedAt: t(-18),
    notifications: [
      {
        type: "schedule_change",
        title: "Изменено расписание",
        body: "Занятие перенесено в аудиторию А-312.",
        createdAt: t(-12),
      },
    ],
  };
}
function mountPreview(e, t, n) {
  const a = e.querySelector("[data-widget-preview]"),
    i = a.querySelector(".widget-viewport"),
    o = a.querySelector(".widget-frame"),
    s = o.querySelector(".widget-sample"),
    l = s.querySelector(".widget-lines"),
    r = s.querySelector("img"),
    c = s.querySelector(".widget-shade"),
    d = e.querySelector("[data-preview-note]"),
    u = e.elements.namedItem("source"),
    p = matchMedia("(prefers-color-scheme: dark)"),
    m = examples(),
    b = new Map(),
    g = Object.fromEntries(
      Object.entries(t.types)
        .filter(([, e]) => e.fields)
        .map(([e, t]) => [e, Object.fromEntries(Object.keys(t.fields).map((e) => [e, true]))])
    );
  let f, y, h, w, v, k, $, S, x, j;
  const q = (e) => ({ group_rating: "rating", mail: "mail", notifications: "notifications" })[e] || "schedule";
  function O() {
    if (!h) return;
    const { width: t, height: n } = h,
      s = e.classList.contains("expanded"),
      l = Math.min(s ? 2.5 : 1.25, (a.clientWidth - 32) / t, (a.clientHeight - 26) / n),
      r = Math.max(s ? 1 : 0.05, l);
    i.style.width = t * r + "px";
    i.style.height = n * r + "px";
    o.style.setProperty("--scale", r);
  }
  function z() {
    if (((S = 0), !e.isConnected)) return;
    h = t.families[f.family];
    const a = "combined" === f.type ? f.blocks : [f.type],
      i = [...new Set(a.slice(0, h.blocks).map(q))];
    !(function (e) {
      const t = "example" === x ? [] : e.filter((e) => !b.has(e)),
        a = t.sort().join(",");
      a !== w &&
        ((w = a),
        clearTimeout($),
        v?.abort(),
        (k = t.length > 0),
        k &&
          ($ = setTimeout(async () => {
            const e = t.map((e) => ({ schedule: "schedule_today", rating: "group_rating" })[e] || e),
              a = 1 === e.length ? e[0] : "combined",
              i = new AbortController();
            v = i;
            try {
              const { data: o } = await n("/widgets/preview", {
                method: "POST",
                signal: i.signal,
                body: { config: { type: a, blocks: e, fields: g } },
              });
              if (i.signal.aborted) return;
              for (const e of t) b.set(e, o.unavailable?.includes(e) ? null : o[e]);
              t.includes("mail") && b.set("mailUpdatedAt", o.mailUpdatedAt);
            } catch {
            } finally {
              i.signal.aborted || ((k = false), E());
            }
          }, 160)));
    })(i);
    const z = i.filter((e) => null == b.get(e)),
      M =
        "live" === x ||
        (!x &&
          i.length &&
          !z.length &&
          i.every((e) => {
            const t = b.get(e);
            return !Array.isArray(t) || t.length > 0;
          }));
    u.value = M ? "live" : "example";
    e.querySelector('[data-value="source"]').textContent = u.selectedOptions[0].label;
    const A = [];
    if ((M && k && A.push("Загружаем данные…"), M && !k && z.length)) {
      const e = a
        .slice(0, h.blocks)
        .filter((e) => z.includes(q(e)))
        .map((e) => t.types[e].label);
      A.push(`Показан пример для «${e.join("», «")}».`);
    }
    a.length > h.blocks &&
      A.push(
        1 === h.blocks
          ? "В этом размере виден только первый блок."
          : `В этом размере видны первые ${h.blocks} из ${a.length} блоков.`
      );
    d.textContent = A.join(" ");
    d.hidden = !A.length;
    const L = { ...m };
    if (M) {
      for (const e of i) null != b.get(e) && (L[e] = b.get(e));
      null != b.get("mail") && (L.mailUpdatedAt = b.get("mailUpdatedAt"));
    }
    const P = widgetView(t, f, L, f.family, {
      now: M && null != b.get("schedule") ? Date.now() : m.now,
      dark: p.matches,
      day: (e) => dayKey.format(e),
      format: (e, t) => ("time" === t ? timeLabel : dateLabel).format(e),
    });
    for (const t of e.querySelectorAll("[data-color-picker]")) {
      const e = P.palette[t.dataset.colorPicker];
      P.accessory || t.value === e || (t.value = e);
    }
    const T = !P.accessory && y.url;
    o.className = "widget-frame " + P.family;
    o.style.width = h.width + "px";
    o.style.height = h.height + "px";
    s.style.backgroundColor = P.inline ? "transparent" : P.palette.background;
    s.style.setProperty("--heading", P.palette.primary);
    s.style.color = P.palette.text;
    s.style.fontSize = P.font + "px";
    s.style.padding = P.pad.map((e) => e + "px").join(" ");
    l.style.setProperty("--row-gap", P.rowGap + "px");
    l.style.gap = P.blockGap + "px";
    r.hidden = c.hidden = !T;
    T
      ? (r.getAttribute("src") !== y.url && (r.src = y.url),
        (r.style.objectPosition = `${100 * y.focusX}% ${100 * y.focusY}%`),
        (c.style.backgroundColor = "light" === y.overlayMode ? "white" : "black"),
        (c.style.opacity = y.overlay))
      : r.removeAttribute("src");
    const I =
      P.blocks
        .map(
          (e) =>
            `<span class="widget-lines-block" data-preview-block="${esc(e.type)}">${e.rows.map((e) => `<span class="widget-line-${e.role}">${esc(e.parts.map((e) => e.text).join(" "))}</span>`).join("")}</span>`
        )
        .join("") || "<span>Выберите блоки</span>";
    j !== I && ((l.innerHTML = I), (j = I));
    O();
  }
  function E() {
    S || (S = requestAnimationFrame(z));
  }
  u.onchange = () => {
    if (((x = u.value), "live" === x)) for (const [e, t] of b) null == t && b.delete(e);
    w = null;
    E();
  };
  const M = new ResizeObserver(O);
  M.observe(a);
  p.addEventListener("change", E);
  const A = setInterval(E, 6e4);
  e.closest("dialog").addEventListener(
    "close",
    () => {
      p.removeEventListener("change", E);
      M.disconnect();
      clearTimeout($);
      clearInterval(A);
      v?.abort();
      cancelAnimationFrame(S);
    },
    { once: true }
  );
  return (e, t) => {
    f = e;
    y = t;
    E();
  };
}
function readImage(e) {
  return new Promise((t, n) => {
    const a = new FileReader();
    a.onload = () => t(a.result);
    a.onerror = () => n(new Error("Не удалось прочитать фото."));
    a.readAsDataURL(e);
  });
}
async function preparePhoto(e) {
  if (!/^image\/(jpeg|png|webp)$/.test(e.type)) throw new Error("Выберите фото JPEG, PNG или WebP.");
  const t = "function" == typeof createImageBitmap && (await createImageBitmap(e).catch(() => null));
  try {
    const n = t || new Image();
    t || ((n.src = await readImage(e)), await n.decode());
    const a = Math.min(1, 1600 / Math.max(n.width, n.height)),
      i = document.createElement("canvas");
    i.width = Math.max(1, Math.round(n.width * a));
    i.height = Math.max(1, Math.round(n.height * a));
    i.getContext("2d", { alpha: false }).drawImage(n, 0, 0, i.width, i.height);
    const o = await new Promise((e) => i.toBlob(e, "image/jpeg", 0.82));
    if (!o) throw new Error("Не удалось подготовить фото.");
    return { file: o, url: await readImage(o) };
  } finally {
    t?.close?.();
  }
}
export function openBuilder({
  item: e,
  rename: t,
  api: n,
  design: a,
  panel: i,
  signal: o,
  typeIcons: s,
  saved: l,
  install: r,
  load: c,
  toast: d,
}) {
  const u = document.createElement("dialog");
  u.className = "widget-builder";
  u.setAttribute("aria-labelledby", "widget-title");
  u.innerHTML = builderMarkup(a, !!e, s);
  i.append(u);
  const p = u.querySelector("form"),
    m = (e) => p.elements.namedItem(e),
    b = p.querySelector("[data-status]"),
    g = p.querySelector('[type="submit"]'),
    f = p.querySelector("[data-undo]"),
    y = p.querySelector("#widget-content"),
    h = p.querySelector("[data-widget-preview]"),
    w = mountPreview(p, a, n),
    v = defaults(a);
  let k = structuredClone(e?.config || v),
    $ = e,
    S = [...("combined" === k.type ? k.blocks : v.blocks)],
    x = { ...initialPhoto };
  if (k.background) {
    x.url = `/api/v1/widgets/${e.id}/background?v=${encodeURIComponent(k.background.version)}`;
    for (const e in initialPhoto) x[e] = k.background[e];
  }
  let j,
    q = !e,
    O = !!e,
    z = false,
    E = false,
    M = 0;
  const A = crypto.randomUUID();
  function L(e = "", t = false) {
    b.textContent = e;
    b.classList.toggle("widget-error", t);
  }
  function P(e, t = false) {
    for (const n of p.querySelectorAll("[data-tab]")) {
      const a = n.dataset.tab === e;
      n.setAttribute("aria-selected", String(a));
      n.tabIndex = a ? 0 : -1;
      n.classList.toggle("active", a);
      const i = p.querySelector("#widget-" + n.dataset.tab);
      i.hidden = !a;
      a && ((i.scrollTop = 0), t && n.focus());
    }
  }
  function T(e, t) {
    const n = m(e);
    n.value = t;
    p.querySelector(`[data-value="${e}"]`).textContent = n.selectedOptions[0].label;
  }
  function I() {
    const e = Object.keys(sizes).find((e) => k.family in sizes[e][1]),
      t = sizes[e][1];
    T("family", k.family);
    p.querySelector(".widget-mobile-size .widget-shape").className = "widget-shape " + k.family;
    T("screen", e);
    const n = p.querySelector("[data-sizes]");
    n.dataset.screen !== e &&
      ((n.dataset.screen = e),
      (n.innerHTML = Object.entries(t)
        .map(
          ([e, t]) =>
            `<label class="widget-choice">\n                    <input type="radio" name="size" value="${e}" aria-label="${esc(a.families[e].label)}">\n                    <span class="widget-shape ${e}"></span>${esc(t)}\n                </label>`
        )
        .join("")));
    m("size").value = k.family;
    p.querySelector("[data-style-home]").hidden = "lock" === e;
    p.querySelector("[data-style-lock]").hidden = "lock" !== e;
  }
  function C() {
    m("theme").value = k.theme;
    T("overlayMode", x.overlayMode);
    for (const e of ["fontSize", "focusX", "focusY", "overlay"]) {
      const t = "fontSize" === e ? k.fontSize : Math.round(100 * x[e]);
      m(e).value = t;
      p.querySelector(`[data-output="${e}"]`).value = t + ("fontSize" === e ? " пт" : "%");
    }
    p.querySelector("[data-upload-label]").textContent = x.url ? "Заменить фото" : "Добавить фото на фон";
    p.querySelector("[data-remove-photo]").hidden = !x.url;
    p.querySelector("[data-photo-settings]").hidden = !x.url;
  }
  function D() {
    m("name").value = k.name;
    m("type").value = k.type;
    p.querySelector("[data-content]").hidden = "combined" !== k.type;
    renderContent(y, a, k);
    I();
    C();
    w(k, x);
  }
  function _(e, t) {
    k.blocks = e;
    S = [...e];
    renderContent(y, a, k);
    y.querySelector(t)?.focus({ preventScroll: true });
    w(k, x);
  }
  function R() {
    g.disabled = E || z;
    p.querySelector(".widget-workspace").inert = E;
    for (const e of p.querySelectorAll("[data-close], [data-undo], [name=template]"))
      e.disabled = E || (z && "template" === e.name);
  }
  function F() {
    j = null;
    f.hidden = true;
  }
  function N(e, t) {
    x[e] = t;
    k.background && (k.background[e] = t);
  }
  function U(e) {
    p.classList.toggle("expanded", e);
    h.setAttribute("aria-pressed", String(e));
    h.setAttribute("aria-label", e ? "Свернуть предпросмотр" : "Увеличить предпросмотр");
    h.scrollTo(0, 0);
    h.focus();
  }
  u.addEventListener("cancel", (e) => {
    (E || p.classList.contains("expanded")) && (e.preventDefault(), E || U(false));
  });
  u.addEventListener(
    "close",
    () => {
      u.remove();
      !o.aborted &&
        $ &&
        i.querySelector(`[data-widget-id="${$.id}"] .widget-edit`)?.focus({ preventScroll: !0 });
    },
    { once: true }
  );
  p.querySelector('[role="tablist"]').onkeydown = (e) => {
    const t = Object.keys(tabs),
      n = t.indexOf(e.target.dataset.tab),
      a = { ArrowRight: n + 1, ArrowLeft: n - 1, Home: 0, End: t.length - 1 }[e.key];
    void 0 !== a && (e.preventDefault(), P(t[(a + t.length) % t.length], true));
  };
  p.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t || E) return;
    const n = t.dataset;
    if ("close" in n) p.classList.contains("expanded") ? U(false) : u.close();
    else if (t === h) U(!p.classList.contains("expanded"));
    else if (n.tab || "content" in n) P(n.tab || "content", true);
    else if ("undo" in n) {
      ({ config: k, combined: S, photo: x, autoName: q, chosenSize: O } = j);
      F();
      D();
      P("basics", true);
    } else if (n.move) {
      const e = [...k.blocks],
        t = e.indexOf(n.block),
        a = t + Number(n.move);
      if (t < 0 || !e[a]) return;
      F();
      [e[t], e[a]] = [e[a], e[t]];
      _(
        e,
        e[a + Number(n.move)]
          ? `[data-move="${n.move}"][data-block="${n.block}"]`
          : `[data-block-toggle="${n.block}"]`
      );
    } else
      n.add
        ? y.querySelector(`[data-block-toggle="${n.add}"]`).click()
        : "home" in n
          ? ((O = true), (k.family = "medium"), I(), w(k, x))
          : ("removePhoto" in n || "reset" in n) &&
            (F(),
            M++,
            (z = false),
            R(),
            (x = { ...initialPhoto }),
            (k.background = null),
            "reset" in n && ((k.colors = { ...v.colors }), (k.theme = v.theme), (k.fontSize = v.fontSize)),
            L(),
            C(),
            w(k, x));
  });
  p.addEventListener("input", ({ target: e }) => {
    if ("source" !== e.name && "template" !== e.name) {
      if ((F(), "name" === e.name)) {
        q = false;
        k.name = e.value;
        e.removeAttribute("aria-invalid");
        return void L();
      }
      if ("range" === e.type) {
        const t = e.name,
          n = e.valueAsNumber;
        "fontSize" === t ? (k.fontSize = n) : N(t, n / 100);
        p.querySelector(`[data-output="${t}"]`).value = n + ("fontSize" === t ? " пт" : "%");
      } else {
        if (!e.dataset.colorPicker) return;
        k.colors[e.dataset.colorPicker] = e.value;
      }
      w(k, x);
    }
  });
  p.addEventListener("change", ({ target: e }) => {
    const { name: t, value: n, dataset: i } = e;
    if ("template" === t)
      return (function (e) {
        const [, t] = templates[e];
        j = { config: k, combined: S, photo: x, autoName: q, chosenSize: O };
        f.hidden = !1;
        const n = q ? ("classic" === e ? v.name : a.types[t.type || v.type].name) : k.name;
        k = { ...structuredClone(v), ...structuredClone(t), name: n };
        O = !0;
        S = [...k.blocks];
        "combined" !== k.type && (k.blocks = [k.type]);
        x = { ...initialPhoto };
        m("template").value = "";
        L();
        D();
        P("basics");
      })(n);
    if ("type" === t) {
      o = n;
      z || L();
      k.type = o;
      q && (k.name = a.types[o].name);
      "combined" === o
        ? ((k.blocks = [...S]), O || (k.family = "large"))
        : ((k.blocks = [o]), O || (k.family = v.family));
      return void D();
    }
    var o;
    if ("family" === t || "size" === t || "screen" === t) {
      O = true;
      k.family = "screen" === t ? { home: "medium", ipad: "extraLarge", lock: "accessoryRectangular" }[n] : n;
      I();
    } else if ("theme" === t) k.theme = n;
    else if ("overlayMode" === t) {
      N(t, n);
      T(t, n);
    } else {
      if (!i.field) {
        if (i.blockToggle) {
          const t = i.blockToggle,
            n = e.checked ? [...k.blocks, t] : k.blocks.filter((e) => e !== t);
          L();
          return _(n, `[data-block-toggle="${t}"]`);
        }
        if ("widget-photo" === e.id && e.files?.length) {
          const t = e.files[0];
          e.value = "";
          return (async function (e) {
            const t = ++M;
            z = !0;
            R();
            L("Подготавливаем фото…");
            try {
              const n = await preparePhoto(e);
              if (!u.open || t !== M) return;
              Object.assign(x, n);
              C();
              w(k, x);
              L();
              p.querySelector("[data-photo-settings]").scrollIntoView({ block: "nearest" });
            } catch (e) {
              t === M && L(e.message || "Не удалось открыть фото.", true);
            } finally {
              t === M && ((z = false), R());
            }
          })(t);
        }
        return;
      }
      k.fields[i.fieldBlock][i.field] = e.checked;
    }
    w(k, x);
  });
  p.addEventListener("submit", async (t) => {
    if ((t.preventDefault(), E || z)) return;
    if (!k.name.trim()) {
      P("basics");
      m("name").setAttribute("aria-invalid", "true");
      m("name").focus();
      return L("Введите название виджета.", true);
    }
    if ("combined" === k.type && !k.blocks.length) {
      P("content", true);
      return L("Выберите хотя бы один блок.", true);
    }
    E = !0;
    R();
    L("Сохраняем…");
    F();
    const a = $;
    try {
      const e = { ...k, name: k.name.trim() };
      $ = $
        ? await n("/widgets/" + $.id, { method: "PATCH", body: { revision: $.revision, config: e } })
        : await n("/widgets", { method: "POST", body: { config: e }, idempotencyKey: A });
      x.file &&
        (await (async function () {
          const e = new FormData();
          e.append("file", x.file, "studpulse-background.jpg");
          const t = await n(`/widgets/${$.id}/background`, { method: "POST", body: e });
          $ = { ...$, revision: t.revision, config: t.config };
          x.file = null;
          k.background = { ...t.background };
          const a = Object.keys(initialPhoto).filter((e) => x[e] !== t.background[e]);
          if (!a.length) return;
          for (const e of a) k.background[e] = x[e];
          const i = await n("/widgets/" + $.id, {
            method: "PATCH",
            body: { revision: $.revision, config: { background: k.background } },
          });
          $ = { ...$, ...i };
        })());
    } catch (e) {
      return void ("WIDGET_VERSION_CONFLICT" === e.code || "WIDGET_REVOKED" === e.code
        ? (c(),
          L(
            "WIDGET_REVOKED" === e.code
              ? "Виджет удалён на другом устройстве."
              : "Виджет изменён на другом устройстве. Откройте его заново из списка.",
            true
          ))
        : $ !== a
          ? (L("Виджет сохранён. Не удалось сохранить фон. Попробуйте ещё раз.", true),
            (g.textContent = "Повторить"),
            (p.querySelector(".widget-foot [data-close]").textContent = "Закрыть"))
          : L(e.message || "Не удалось сохранить виджет.", true));
    } finally {
      $ !== a && l($);
      E = !1;
      R();
    }
    if ((u.close(), !o.aborted))
      if (e) d("Изменения сохранены.");
      else
        try {
          await r($, true);
        } catch (e) {
          d("Виджет создан. " + e.message, true);
        }
  });
  D();
  P("basics");
  u.showModal();
  t
    ? (m("name").focus(), m("name").select())
    : p.querySelector("[aria-selected=true]").focus({ preventScroll: true });
}
