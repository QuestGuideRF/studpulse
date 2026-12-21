import { api, networkFirst, setCsrf, runtime } from "./api.js?v=130";
import { icon } from "./icons.js?v=115";
import { esc, empty, formError } from "./ui.js?v=116";
import {
  clearPrivateCache,
  bindOwner,
  offlineOwner,
  drawOfflineOwner,
  saveAppearance,
  readAppearance,
  applyAppearance,
  saveOfflineHomework,
  readOfflineHomework,
  cacheVersion,
  readCachedData,
  saveCachedData,
} from "./offline.js?v=124";
import { dayKey, shiftDay } from "./time.js?v=112";
const tabletNavigation =
  ("MacIntel" === navigator.platform && navigator.maxTouchPoints > 1) ||
  (/iPad|Android(?!.*Mobile)|Tablet/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
document.documentElement.toggleAttribute("data-tablet-nav", tabletNavigation);
const appState = { user: null, settings: null, settingsRevision: 0, unread: 0, mailUnread: null };
let K,
  activePage = null,
  L = 0,
  z = 0;
const appRoot = document.querySelector("#app"),
  modalElement = document.querySelector("#modal"),
  authChannel = "BroadcastChannel" in window ? new BroadcastChannel("studpulse-auth") : null,
  M = {
    schedule: "Расписание",
    grades: "Оценки",
    bars: "Кабинет БАРС",
    homework: "Домашние задания",
    library: "Библиотека",
    market: "СтудМаркет",
    notes: "Мои блокноты",
    mail: "Почта МЭИ",
    attendance: "Пропуски",
    rating: "Рейтинг",
    map: "Кампус",
    notifications: "Уведомления",
    headman: "Журнал",
    settings: "Настройки",
  },
  de = Object.keys(M),
  p = new Set(),
  styles = new Map();
let T,
  O,
  menuCheck,
  menuKey,
  R = null;
function X(e = null) {
  if (((R = e), p.clear(), e))
    try {
      const t = JSON.parse(sessionStorage.getItem("sp-mail-alerts:" + e) || "[]");
      Array.isArray(t) && t.slice(-50).forEach((e) => p.add(e));
    } catch {}
  clearTimeout(T);
  document.getElementById("mail-alerts")?.remove();
}
function ue(e) {
  const { id: t, mailQuery: n } = e,
    a = "string" == typeof e.title && "string" == typeof e.body && !n;
  if (
    !(
      a ||
      (n &&
        /^[a-f0-9]{64}$/i.test(n.mailbox) &&
        /^[1-9]\d{0,9}$/.test(n.validity) &&
        /^[1-9]\d{0,9}$/.test(n.uid))
    )
  )
    return;
  let i = document.getElementById("mail-alerts");
  i ||
    ((i = document.createElement("section")),
    (i.id = "mail-alerts"),
    i.setAttribute("aria-live", "polite"),
    i.setAttribute("aria-label", "Новые уведомления"),
    document.body.append(i));
  const s = document.createElement("div");
  s.className = "mail-alert";
  const o = document.createElement("a");
  o.href = a
    ? "/notifications?type=bars_grade"
    : "/mail?" +
      new URLSearchParams({ folder: "inbox", uid: n.uid, validity: n.validity, mailbox: n.mailbox, notice: t });
  const r = document.createElement("span");
  r.className = "mail-alert-icon";
  r.setAttribute("aria-hidden", "true");
  r.innerHTML = icon(a ? "grades" : "mail");
  const c = document.createElement("span");
  c.className = "mail-alert-content";
  const l = document.createElement("strong");
  l.textContent = a ? e.title : e.sender ? "Новое письмо · " + e.sender : "Новое письмо";
  const d = document.createElement("span");
  d.textContent = a ? e.body : e.subject || "Без темы";
  c.append(l, d);
  o.append(r, c);
  const u = document.createElement("button");
  u.className = "icon-btn";
  u.type = "button";
  u.setAttribute("aria-label", "Закрыть уведомление");
  u.innerHTML = icon("close");
  const m = () => {
    clearTimeout(T);
    s.remove();
  };
  u.addEventListener("click", m);
  o.addEventListener("click", m);
  s.append(o, u);
  i.replaceChildren(s);
  clearTimeout(T);
  T = setTimeout(m, 9e3);
}
function me(e, t) {
  if ((R !== e && X(e), !Array.isArray(t))) return;
  const n = t.find((e) => /^[0-9a-f-]{36}$/i.test(e?.id || "") && !p.has(e.id));
  if (n) {
    p.add(n.id);
    p.size > 50 && p.delete(p.values().next().value);
    try {
      sessionStorage.setItem("sp-mail-alerts:" + e, JSON.stringify([...p]));
    } catch {}
    ue(n);
  }
}
function u(e, t) {
  R && R !== appState.user?.id && X();
  Number.isInteger(e) && (appState.unread = e);
  (null === t || Number.isInteger(t)) && (appState.mailUnread = t);
  const a = appState.mailUnread || 0;
  K !== a &&
    ((K = a),
    a > 0 ? navigator.setAppBadge?.(a)?.catch(() => {}) : navigator.clearAppBadge?.()?.catch(() => {}));
  for (const [e, t, a] of [
    ["notifications", appState.unread, "Уведомления"],
    ["mail", appState.mailUnread, "Почта МЭИ"],
  ])
    for (const n of document.querySelectorAll(`[data-unread="${e}"]`)) {
      const e = t > 99 ? "99+" : String(t || 0);
      if (n.hidden === !t && n.textContent === e) continue;
      n.hidden = !t;
      n.textContent = e;
      n.parentElement.classList.toggle("has-unread", !!t);
      const i = n.classList.contains("mobile-more-count") ? "Все разделы" : a;
      n.parentElement.setAttribute("aria-label", t ? `${i}, непрочитанных: ${t}` : i);
    }
}
async function w(e) {
  const t = appState.user?.id,
    a = document.querySelector("[data-unread=notifications]");
  if (!t || !a || document.hidden || !navigator.onLine) return;
  const i = Number.isFinite(e?.count);
  if (!i && activePage?.refreshNotifications && !activePage.offlineData)
    return activePage.refreshNotifications().catch(() => {});
  const s = ++z;
  try {
    const a = appState.user.journalPending,
      {
        count: o,
        mailCount: r,
        mailNotices: c,
        gradeNotices: l,
        menu: d,
      } = i ? e : await api(a ? "/notifications/unread?journal=1" : "/notifications/unread");
    if (appState.user?.id !== t || (d && d.userId !== t)) return;
    if (
      (a &&
        d &&
        appState.user.journalPending &&
        (delete appState.user.journalPending,
        (appState.user.journal = d.journal),
        d.journalHeadman && (appState.user.journalHeadman = d.journalHeadman),
        te(appState.user) && ae(true)),
      s !== z || document.hidden)
    )
      return;
    u(o, r);
    me(t, [...(c || []), ...(l || [])]);
  } catch {}
}
function U(e, t = false) {
  const n = document.createElement("div");
  n.className = "toast " + (t ? "error" : "");
  n.textContent = e;
  document.querySelector("#toasts").append(n);
  setTimeout(() => n.remove(), t ? 8e3 : 4500);
}
function Y(e, t) {
  modalElement.classList.toggle("journal-dialog", "/headman" === location.pathname);
  modalElement.classList.remove("mail-compose-dialog", "drive-log-dialog", "qr-live-dialog");
  modalElement.innerHTML = `<div class="modal-head"><h2 id="modal-title">${esc(e)}</h2><button class="icon-btn" data-action="closeModal" aria-label="Закрыть">${icon("close")}</button></div><div class="modal-body">${t}</div>`;
  modalElement.open || modalElement.showModal();
}
function x() {
  modalElement.close();
}
function Z(e) {
  if ((applyAppearance(e), e && e === appState.settings)) {
    saveAppearance(appState.cacheOwner, e);
    try {
      localStorage.setItem("sp-appearance", JSON.stringify({ theme: e.theme, accent: e.accent, neon: e.neon }));
    } catch {}
  }
}
function pageStyles(e, t) {
  if (styles.has(e)) return styles.get(e);
  if (document.getElementById(e)) return;
  const n = document.createElement("link");
  n.id = e;
  n.rel = "stylesheet";
  n.href = t;
  const a = new Promise((t) => {
    n.onload = t;
    n.onerror = () => {
      styles.delete(e);
      n.remove();
      t();
    };
  });
  styles.set(e, a);
  document.head.append(n);
  return a;
}
function ee() {
  const e = appState.settings?.menu || de,
    t = [
      ...new Set([
        ...e,
        "market",
        "schedule",
        "notifications",
        "bars",
        "headman",
        "mail",
        "rating",
        "settings",
      ]),
    ];
  t.indexOf("mail") > t.indexOf("settings") &&
    (t.splice(t.indexOf("mail"), 1), t.splice(t.indexOf("settings"), 0, "mail"));
  return t.filter((e) =>
    "headman" === e
      ? te(appState.user)
      : M[e] &&
        (!(appState.settings?.hiddenMenu || []).includes(e) ||
          ["schedule", "settings", "notifications", "mail"].includes(e)) &&
        ("bars" !== e || appState.user?.barsConnected) &&
        ("market" !== e || appState.user?.universityIdentityVerified)
  );
}
function te(e) {
  return ["headman", "deputy"].includes(e?.journal?.role);
}
function C(e, t = false) {
  const n = location.pathname.split("/")[1] || "schedule",
    a = e === n || ("library" === e && "materials" === n),
    i = esc((t && { homework: "Задания", attendance: "Пропуски", bars: "БАРС" }[e]) || M[e]),
    s = ["mail", "notifications"].includes(e)
      ? `<span class="nav-unread-count" data-unread="${e}" hidden></span>`
      : "";
  return `<a href="/${e}" class="${t ? "" : "nav-link"} ${a ? "active" : ""}" ${a ? 'aria-current="page"' : ""} aria-label="${i}" title="${i}">${icon("notes" === e ? "book" : e)}<span>${i}</span>${s}</a>`;
}
const loading =
  '<div class="skeleton skeleton-line"></div><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div>';
function ae(e = false) {
  const t = ee(),
    a = appState.user,
    i = ["map", "settings", "notifications", "mail"],
    s = ["schedule", "grades", "attendance", te(a) ? "headman" : "bars"],
    o = JSON.stringify([a.id, t, s]),
    r = document.getElementById("page");
  if (e && (!r || !appRoot.contains(r) || o === menuKey)) return;
  if (r && o === menuKey && appRoot.contains(r)) {
    const e = location.pathname.split("/")[1] || "schedule",
      t = "materials" === e ? "library" : e;
    for (const e of appRoot.querySelectorAll(".sidebar a, .mobile-nav a")) {
      const n = e.getAttribute("href") === "/" + t;
      e.classList.contains("active") !== n &&
        (e.classList.toggle("active", n)
          ? e.setAttribute("aria-current", "page")
          : e.removeAttribute("aria-current"));
    }
    document.getElementById("offline-status").hidden = navigator.onLine;
    r.replaceChildren();
    return void requestAnimationFrame(() => {
      r.isConnected && !r.firstChild && (r.innerHTML = loading);
    });
  }
  menuKey = o;
  const c = `<aside class="sidebar" aria-label="Главная навигация"><nav class="nav-list">${t
    .filter((e) => !i.includes(e))
    .map((e) => C(e))
    .join("")}</nav><div class="sidebar-separator"></div><nav class="nav-list">${t
    .filter((e) => i.includes(e))
    .map((e) => C(e))
    .join(
      ""
    )}</nav></aside><div class="workspace"><div id="offline-status" ${navigator.onLine ? "hidden" : ""} class="offline-banner">Офлайн · публикация изменений недоступна</div><main id="main" class="main" tabindex="-1"><div id="page">${loading}</div></main></div><nav class="mobile-nav" aria-label="Основное меню">${t
    .filter((e) => s.includes(e))
    .map((e) => C(e, true))
    .join(
      ""
    )}<button data-action="mobileMenu" aria-label="Все разделы">${icon("menu")}<span>Ещё</span><span class="notification-count mobile-more-count" data-unread="notifications" hidden></span></button></nav>`;
  if (e) {
    const e = document.createElement("template");
    e.innerHTML = c;
    for (const t of [".sidebar", ".mobile-nav"])
      appRoot.querySelector(t)?.replaceWith(e.content.querySelector(t));
  } else appRoot.innerHTML = c;
  u();
}
function he(e) {
  e.actions.closeModal = x;
  e.actions.reconnectBars = () => ((appState.barsReauth = true), g("/login", true));
  e.actions.logout = async () => {
    await api("/auth/logout", { method: "POST", body: {} });
    await clearPrivateCache();
    authChannel?.postMessage({ type: "logout" });
    appState.user = null;
    u(0, null);
    appState.cacheOwner = null;
    appState.settings = null;
    applyAppearance(null);
    setCsrf(null);
    g("/login", !0);
  };
  e.actions.mobileMenu = () => {
    const e = ee(),
      t = e.indexOf("market");
    t >= 0 && e.includes("settings") && (e.splice(t, 1), e.splice(e.indexOf("settings"), 0, "market"));
    Y(
      "Моё пространство",
      `<nav class="nav-list">${e.map((e) => C(e)).join("")}</nav><div class="rule"></div><button class="btn wide danger" data-action="logout">${icon("logout")}Выйти</button>`
    );
    u();
  };
}
async function g(e, t = false) {
  x();
  t ? history.replaceState({}, "", e) : history.pushState({}, "", e);
  await m();
  const n = document.getElementById(location.hash.slice(1));
  n ? n.scrollIntoView() : window.scrollTo({ top: 0, behavior: "instant" });
}
const pageModules = new Map();
async function m({ initialSettings: e, statistics: t } = {}) {
  const a = ++L;
  if (activePage?.beforeLeave) {
    try {
      await activePage.beforeLeave();
    } catch (e) {
      return void (
        a === L &&
        ((activePage.generation = a),
        history.replaceState(history.state, "", activePage.url),
        U(e.message, true))
      );
    }
    if (a !== L) return;
  }
  activePage?.reads?.abort();
  activePage?.cleanup?.();
  const i = location.pathname,
    s = "/login" === i || "/offline" === i || "/legal/privacy" === i || "/legal/terms" === i;
  if (!s && !appState.user) return void (await g("/login", true));
  const o = {
    reads: new AbortController(),
    url: location.href,
    generation: a,
    isCurrent: () => o.generation === L && o === activePage,
    api: (e, t) =>
      networkFirst(
        e,
        "GET" !== (t?.method ?? "GET").toUpperCase() || t?.signal || t?.keepalive
          ? t
          : { ...t, signal: o.reads.signal },
        {
          owner: appState.cacheOwner,
          load: readCachedData,
          save: saveCachedData,
          refreshHomework: (e) => setTimeout(() => cacheHomework(e), 350),
          onFallback: () => {
            o.offlineData = true;
          },
        }
      ),
    state: appState,
    sectionNames: M,
    initialSettings: e,
    statistics: t,
    prepareOffline,
    toast: U,
    modal: Y,
    closeModal: x,
    navigate: g,
    applyPreferences: Z,
    actions: {},
    refresh: m,
    refreshUnread: w,
    setMailUnread: (e) => u(void 0, e),
    cleanup: null,
  };
  he(o);
  activePage = o;
  s || (ae(), appState.user.journalPending || R === appState.user.id || "/notifications" === i || w());
  try {
    const e =
        s && "/offline" !== i
          ? null
          : Promise.all([
              pageStyles("study-styles", "/assets/css/study.css?v=144"),
              "/mail" === i && pageStyles("mail-styles", "/assets/css/mail.css?v=126"),
            ]),
      t = s
        ? "./pages-account.js?v=143"
        : "/market" === i || "/market/admin" === i
          ? "./pages-market.js?v=29"
          : "/notifications" === i
            ? "./pages-notifications.js?v=126"
            : "/mail" === i
              ? "./pages-mail.js?v=138"
              : "/attendance/scan" === i
                ? "./pages-qr.js?v=116"
                : "/map" === i
                  ? "./campus-map.js?v=124"
                  : ["/schedule", "/grades", "/bars", "/rating", "/attendance"].includes(i) ||
                      /^\/(subjects|teachers|rooms)\//.test(i)
                    ? "./pages-study.js?v=156"
                    : i.startsWith("/headman")
                      ? "./pages-journal.js?v=122"
                      : i.startsWith("/settings")
                        ? "./pages-settings.js?v=142"
                        : "./pages-workspace.js?v=148";
    let r = pageModules.get(t);
    if (
      (r || ((r = await import(t)), pageModules.set(t, r)),
      appState.user?.journalPending &&
        ["/settings", "/rating", "/headman"].includes(i) &&
        (await (menuCheck ?? w())),
      !o.isCurrent())
    )
      return;
    const [c] = await Promise.all([r.renderPage(o, i), e]);
    if (a !== L) return void o.cleanup?.();
    s ? (appRoot.innerHTML = c) : (document.querySelector("#page").innerHTML = c);
    await o.mounted?.();
    document.documentElement.toggleAttribute("data-offline", !navigator.onLine || !!o.offlineData);
    o.offlineData && document.querySelector("#offline-status")?.removeAttribute("hidden");
    u();
    ["/schedule", "/mail"].includes(i) &&
      appState.user?.barsConnected &&
      import("./subgroup-picker.js?v=116")
        .then(({ offerSubgroups: e }) => e(o, () => a === L && !modalElement.open))
        .catch(() => {});
    document.title = `${M[i.split("/")[1]] || ("/login" === i ? "Вход" : "Моё пространство")} · StudPulse`;
  } catch (e) {
    if (a !== L) return;
    if (401 === e.status && "AUTH_REQUIRED" === e.code) {
      appState.user = null;
      u(0, null);
      setCsrf(null);
      await clearPrivateCache();
      return void (await g("/login", true));
    }
    if (!s && offlineOwner() && (0 === e.status || !navigator.onLine))
      return void (await g("/offline" + location.search, true));
    if ("BARS_LOGIN_REQUIRED" === e.code)
      return void ((document.querySelector("#page") || appRoot).innerHTML =
        `<div class="card">${empty("Подключение к БАРС", e.message, "bars", '<button class="btn" data-action="reconnectBars">Войти в БАРС</button>')}</div>`);
    if (
      ("GROUP_UNVERIFIED" === e.code && (await clearPrivateCache(), (appState.cacheOwner = null)),
      "JOURNAL_ROLE_REQUIRED" === e.code)
    ) {
      appState.user.journal = null;
      ae();
      return void (document.querySelector("#page").innerHTML =
        `<div class="card">${empty("Журнал группы", "Доступ открывается, когда БАРС подтверждает, что ты отвечаешь за журнал своей группы.", "shield", '<a class="btn" href="/settings">Открыть профиль</a>')}</div>`);
    }
    (document.querySelector("#page") || appRoot).innerHTML =
      `<div class="card">${empty("GROUP_UNVERIFIED" === e.code ? "Группа ожидает проверки" : "Не удалось загрузить раздел", e.message, "GROUP_UNVERIFIED" === e.code ? "shield" : "wifi", `<button class="btn" data-action="retry">${icon("refresh")}Повторить</button><a class="btn text" href="/settings">Открыть настройки</a>`)}</div>`;
    o.actions.retry = m;
  }
}
async function cacheHomework(e) {
  if (e && navigator.onLine)
    try {
      const t = await readOfflineHomework(e);
      if (e !== appState.cacheOwner || Date.now() - Date.parse(t?.savedAt) < 6e4) return;
      const a = await cacheVersion(e, "session"),
        { items: i } = await api("/homework?status=open&limit=4&view=offline");
      a && e === appState.cacheOwner && (await saveOfflineHomework(e, i, a));
    } catch {}
}
function prepareOffline(e, t = false) {
  const a = appState.cacheOwner;
  if (!a) return;
  const i = () => {
    a === appState.cacheOwner &&
      appState.user &&
      navigator.onLine &&
      (!["/", "/schedule"].includes(e) || (t && 1 !== new Date(dayKey()).getUTCDay())
        ? refreshSession(false)
        : cacheHomework(a));
  };
  "requestIdleCallback" in window ? requestIdleCallback(i, { timeout: 1500 }) : setTimeout(i, 0);
}
async function refreshSession(e = true) {
  if (!appState.user || !navigator.onLine || O) return O;
  const t = appState.user;
  O = (async () => {
    if (e) {
      const e = await api("/session");
      if (appState.user !== t) return;
      if (e.user?.id !== t.id)
        return void setTimeout(() => {
          bootstrap();
        }, 0);
      const a = appState.cacheOwner,
        i = await bindOwner(e.user);
      if (appState.user !== t) return;
      if (((appState.user = e.user), (appState.cacheOwner = i), setCsrf(e.csrf), i !== a))
        return appState.settings && (await saveAppearance(i, appState.settings)), void (await m());
    }
    const a = appState.cacheOwner;
    if (!a) return;
    e || cacheHomework(a);
    const i = activePage;
    if (e && i?.refreshSchedule && "/schedule" === location.pathname && !i.offlineData)
      return void (await i.refreshSchedule());
    const s = dayKey(),
      o = shiftDay(s, 6);
    await networkFirst(
      `/schedule?from=${s}&to=${o}`,
      { revalidate: e },
      { owner: a, load: readCachedData, save: saveCachedData }
    );
  })()
    .catch(() => {})
    .finally(() => {
      O = null;
    });
  return O;
}
navigator.serviceWorker?.addEventListener("message", (e) => {
  const t = e.data?.id;
  "mpei-mail-update" === e.data?.type &&
    appState.user &&
    !document.hidden &&
    /^[0-9a-f-]{36}$/i.test(t || "") &&
    w();
});
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-action]");
  if (t && activePage?.actions[t.dataset.action]) {
    if ((e.preventDefault(), t.disabled)) return;
    t.disabled = true;
    try {
      await activePage.actions[t.dataset.action](t, e);
    } catch (e) {
      U(e.message, true);
    } finally {
      t.isConnected && "true" !== t.getAttribute("aria-disabled") && (t.disabled = false);
    }
    return;
  }
  const n = e.target.closest("a[href]");
  if (
    !n ||
    n.target ||
    n.hasAttribute("data-reconnect") ||
    n.hasAttribute("download") ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey
  )
    return;
  const a = new URL(n.href, location.href);
  a.origin !== location.origin ||
    "/notes" === a.pathname ||
    a.pathname.startsWith("/api/") ||
    /\.(ics|pdf)$/.test(a.pathname) ||
    (e.preventDefault(), g(a.pathname + a.search + a.hash));
});
document.addEventListener("submit", async (e) => {
  const t = e.target.closest("form[data-form]");
  if (!t || !activePage?.actions[`form:${t.dataset.form}`] || (e.preventDefault(), !t.reportValidity())) return;
  const n = e.submitter || t.querySelector("[type=submit]");
  if (!n?.disabled) {
    n && (n.disabled = !0);
    t.querySelector(".error-inline")?.remove();
    try {
      await activePage.actions[`form:${t.dataset.form}`](new FormData(t), t, e);
    } catch (e) {
      formError(t, e);
      U(e.message, !0);
    } finally {
      n?.isConnected && (n.disabled = false);
    }
  }
});
document.addEventListener("input", (e) => activePage?.onInput?.(e));
document.addEventListener("change", (e) => activePage?.onChange?.(e));
modalElement.addEventListener("close", () => activePage?.onModalClose?.());
addEventListener("popstate", () => {
  x();
  m();
});
setInterval(() => {
  document.hidden || refreshSession();
}, 3e5);
addEventListener("storage", () => {
  appState.cacheOwner &&
    appState.cacheOwner !== offlineOwner() &&
    (navigator.onLine ? bootstrap() : "/schedule" === location.pathname && m());
});
for (const e of ["online", "offline"])
  addEventListener(e, () => {
    document.documentElement.toggleAttribute("data-offline", !navigator.onLine);
    const t = document.querySelector("#offline-status");
    t && (t.hidden = navigator.onLine);
    "online" === e
      ? "/offline" === location.pathname
        ? (history.replaceState({}, "", history.state?.offlineTarget || "/schedule" + location.search),
          bootstrap())
        : refreshSession().then(() => {
            ("/schedule" === location.pathname || activePage?.offlineData) && m();
          })
      : "/schedule" === location.pathname && m();
  });
async function bootstrap() {
  let e,
    t = false;
  try {
    if (!navigator.onLine) throw { status: 0 };
    const a = [
        "/",
        "/schedule",
        "/grades",
        "/bars",
        "/attendance",
        "/homework",
        "/library",
        "/mail",
        "/market",
        "/map",
      ].includes(location.pathname),
      i = await api(a ? "/session?settings=1&journal=defer" : "/session?settings=1", {
        timeout: a ? 11e3 : 21e3,
      });
    if (((e = i?.settings), !i || !Object.hasOwn(i, "user")))
      throw new Error("Сервер не подтвердил состояние сессии.");
    appState.user = i.user;
    u(0, null);
    t = true;
    setCsrf(i.csrf);
  } catch (e) {
    if (401 === e.status && "AUTH_REQUIRED" === e.code) {
      appState.user = null;
      t = true;
      setCsrf(null);
    } else {
      if (
        navigator.onLine &&
        ((!offlineOwner() && !drawOfflineOwner()) || ![0, 502, 503, 504].includes(e.status))
      ) {
        activePage = { actions: { retrySession: bootstrap } };
        const t = e.correlationId ? `${e.message} Код запроса ${e.correlationId}.` : e.message;
        return void (appRoot.innerHTML = `<div class="boot">${empty("Не удалось проверить сессию", t, "wifi", '<button class="btn" data-action="retrySession">Повторить</button>')}</div>`);
      }
      (appState.user = null),
        history.replaceState(
          {
            offlineTarget:
              location.pathname.startsWith("//") || ["/", "/offline", "/login"].includes(location.pathname)
                ? null
                : location.pathname + location.search + location.hash,
          },
          "",
          "/offline" + location.search
        );
    }
  }
  if (appState.user)
    try {
      appState.cacheOwner = await bindOwner(appState.user);
      !e?.preferences && applyAppearance(await readAppearance(appState.cacheOwner));
      e ??= await api("/settings", { timeout: 4500 });
      appState.settings = e.preferences;
      appState.settingsRevision = e.revision;
      Z(appState.settings);
    } catch (e) {
      U(e.message, true);
    }
  else
    t &&
      (await clearPrivateCache(),
      (appState.cacheOwner = null),
      (appState.settings = null),
      applyAppearance(null));
  t && navigator.onLine && "/offline" === location.pathname
    ? history.replaceState(
        {},
        "",
        appState.user ? history.state?.offlineTarget || "/schedule" + location.search : "/login"
      )
    : "/" === location.pathname && history.replaceState({}, "", appState.user ? "/schedule" : "/login");
  await m({ initialSettings: e });
  appState.user?.journalPending &&
    (menuCheck = w().finally(() => {
      menuCheck = void 0;
    }));
  appState.user && prepareOffline(location.pathname);
}
authChannel &&
  (authChannel.onmessage = async (e) => {
    "logout" === e.data?.type &&
      ((appState.user = null), u(0, null), setCsrf(null), await clearPrivateCache(), g("/login", true));
  });
"serviceWorker" in navigator &&
  !runtime.staticOnly &&
  navigator.serviceWorker.register("/service-worker.js", { updateViaCache: "none" }).catch(() => {});
setInterval(w, 3e4);
document.addEventListener("visibilitychange", w);
window.addEventListener("online", w);
bootstrap();
