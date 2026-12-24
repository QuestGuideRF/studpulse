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
let lastMailCount,
  activePage = null,
  pageGeneration = 0,
  unreadSequence = 0;
const appRoot = document.querySelector("#app"),
  modalElement = document.querySelector("#modal"),
  authChannel = "BroadcastChannel" in window ? new BroadcastChannel("studpulse-auth") : null,
  pageTitles = {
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
  defaultMenu = Object.keys(pageTitles),
  seenNotices = new Set(),
  styles = new Map();
let previewTimer,
  lastUnreadAt = -Infinity,
  homeworkTimer,
  sessionRefresh,
  menuCheck,
  menuKey,
  previewOwner = null;
function resetNoticePreviews(owner = null) {
  previewOwner = owner;
  seenNotices.clear();
  clearTimeout(previewTimer);
  document.getElementById("mail-alerts")?.remove();
}
function showNoticePreview(entry) {
  const { id, mailQuery } = entry,
    isGrade = "string" == typeof entry.title && "string" == typeof entry.body && !mailQuery;
  if (
    !(
      isGrade ||
      (mailQuery &&
        /^[a-f0-9]{64}$/i.test(mailQuery.mailbox) &&
        /^[1-9]\d{0,9}$/.test(mailQuery.validity) &&
        /^[1-9]\d{0,9}$/.test(mailQuery.uid))
    )
  )
    return;
  let container = document.getElementById("mail-alerts");
  container ||
    ((container = document.createElement("section")),
    (container.id = "mail-alerts"),
    container.setAttribute("aria-live", "polite"),
    container.setAttribute("aria-label", "Новые уведомления"),
    document.body.append(container));
  const alertBox = document.createElement("div");
  alertBox.className = "mail-alert";
  const link = document.createElement("a");
  link.href = isGrade
    ? "/grades"
    : "/mail?" +
      new URLSearchParams({
        folder: "inbox",
        uid: mailQuery.uid,
        validity: mailQuery.validity,
        mailbox: mailQuery.mailbox,
        notice: id,
      });
  const r = document.createElement("span");
  r.className = "mail-alert-icon";
  r.setAttribute("aria-hidden", "true");
  r.innerHTML = icon(isGrade ? "grades" : "mail");
  const c = document.createElement("span");
  c.className = "mail-alert-content";
  const l = document.createElement("strong");
  l.textContent = isGrade ? entry.title : entry.sender ? "Новое письмо · " + entry.sender : "Новое письмо";
  const d = document.createElement("span");
  d.textContent = isGrade ? entry.body : entry.subject || "Без темы";
  c.append(l, d);
  link.append(r, c);
  const closeButton = document.createElement("button");
  closeButton.className = "icon-btn";
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", "Закрыть уведомление");
  closeButton.innerHTML = icon("close");
  const dismiss = () => {
    clearTimeout(previewTimer);
    alertBox.remove();
  };
  closeButton.addEventListener("click", dismiss);
  link.addEventListener("click", dismiss);
  alertBox.append(link, closeButton);
  container.replaceChildren(alertBox);
  clearTimeout(previewTimer);
  previewTimer = setTimeout(dismiss, 9e3);
}
// Без системной подписки баннер показывает одна видимая вкладка. Между вкладками
// передаются только ID уведомлений, текст и оценки в localStorage не попадают.
async function previewNotices(user, entries, pushEnabled) {
  if (!entries.length) return;
  const storageKey = "sp-notice-ids:" + user;
  const claim = () => {
    if (appState.user?.id !== user || document.hidden) return;
    try {
      const previous = JSON.parse(localStorage.getItem(storageKey) || "[]");
      if (Array.isArray(previous)) previous.slice(-50).forEach((id) => seenNotices.add(id));
    } catch {}
    const fresh = entries.filter(({ id }) => /^[0-9a-f-]{36}$/i.test(id) && !seenNotices.has(id));
    if (!fresh.length) return;
    const usePush = pushEnabled && window.Notification?.permission === "granted";
    const seen = usePush ? fresh : fresh.slice(0, 1);
    for (const { id } of seen) seenNotices.add(id);
    while (seenNotices.size > 50) seenNotices.delete(seenNotices.values().next().value);
    try {
      localStorage.setItem(storageKey, JSON.stringify([...seenNotices]));
    } catch {}
    if (!usePush) showNoticePreview(fresh[0]);
  };
  if (navigator.locks) return navigator.locks.request(storageKey, claim);
  claim();
}
function renderUnreadCounts(unread, mailUnread) {
  previewOwner && previewOwner !== appState.user?.id && resetNoticePreviews();
  Number.isInteger(unread) && (appState.unread = unread);
  (null === mailUnread || Number.isInteger(mailUnread)) && (appState.mailUnread = mailUnread);
  const mailCount = appState.mailUnread || 0;
  lastMailCount !== mailCount &&
    ((lastMailCount = mailCount),
    mailCount > 0
      ? navigator.setAppBadge?.(mailCount)?.catch(() => {})
      : navigator.clearAppBadge?.()?.catch(() => {}));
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
async function refreshUnread(counts) {
  const userId = appState.user?.id,
    indicator = document.querySelector("[data-unread=notifications]");
  if (!userId || !indicator || document.hidden || !navigator.onLine) return;
  const hasCounts = Number.isFinite(counts?.count);
  if (!hasCounts && activePage?.refreshNotifications && !activePage.offlineData)
    return activePage.refreshNotifications().catch(() => {});
  const sequence = ++unreadSequence;
  try {
    const a = appState.user.journalPending,
      {
        count: o,
        mailCount: r,
        mailNotices: c,
        gradeNotices: l,
        pushEnabled,
        menu: d,
      } = hasCounts ? counts : await api(a ? "/notifications/unread?journal=1" : "/notifications/unread");
    if (appState.user?.id !== userId || (d && d.userId !== userId)) return;
    if (
      (a &&
        d &&
        appState.user.journalPending &&
        (delete appState.user.journalPending,
        (appState.user.journal = d.journal),
        d.journalHeadman && (appState.user.journalHeadman = d.journalHeadman),
        managesJournal(appState.user) && renderMenu(true)),
      sequence !== unreadSequence || document.hidden)
    )
      return;
    renderUnreadCounts(o, r);
    if (previewOwner !== userId) resetNoticePreviews(userId);
    lastUnreadAt = performance.now();
    await previewNotices(userId, [...(c || []), ...(l || [])], pushEnabled);
  } catch {}
}
function toast(message, isError = false) {
  const element = document.createElement("div");
  element.className = "toast " + (isError ? "error" : "");
  element.textContent = message;
  document.querySelector("#toasts").append(element);
  setTimeout(() => element.remove(), isError ? 8e3 : 4500);
}
function showModal(title, html) {
  modalElement.classList.toggle("journal-dialog", "/headman" === location.pathname);
  modalElement.classList.remove("mail-compose-dialog", "drive-log-dialog", "qr-live-dialog");
  modalElement.innerHTML = `<div class="modal-head"><h2 id="modal-title">${esc(title)}</h2><button class="icon-btn" data-action="closeModal" aria-label="Закрыть">${icon("close")}</button></div><div class="modal-body">${html}</div>`;
  modalElement.open || modalElement.showModal();
}
function closeModal() {
  modalElement.close();
}
function applyPreferences(settings) {
  if ((applyAppearance(settings), settings && settings === appState.settings)) {
    saveAppearance(appState.cacheOwner, settings);
    try {
      localStorage.setItem(
        "sp-appearance",
        JSON.stringify({ theme: settings.theme, accent: settings.accent, neon: settings.neon }),
      );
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
function menuItems() {
  const e = appState.settings?.menu || defaultMenu,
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
      ? managesJournal(appState.user)
      : pageTitles[e] &&
        (!(appState.settings?.hiddenMenu || []).includes(e) ||
          ["schedule", "settings", "notifications", "mail"].includes(e)) &&
        ("bars" !== e || appState.user?.barsConnected) &&
        ("market" !== e || appState.user?.universityIdentityVerified),
  );
}
function managesJournal(user) {
  return ["headman", "deputy"].includes(user?.journal?.role);
}
function menuLink(section, compact = false) {
  const currentSection = location.pathname.split("/")[1] || "schedule",
    active = section === currentSection || ("library" === section && ["materials", "ntb"].includes(currentSection)),
    i = esc(
      (compact && { homework: "Задания", attendance: "Пропуски", bars: "БАРС" }[section]) ||
        pageTitles[section],
    ),
    s = ["mail", "notifications"].includes(section)
      ? `<span class="nav-unread-count" data-unread="${section}" hidden></span>`
      : "";
  return `<a href="/${section}" class="${compact ? "" : "nav-link"} ${active ? "active" : ""}" ${active ? 'aria-current="page"' : ""} aria-label="${i}" title="${i}">${icon("notes" === section ? "book" : section)}<span>${i}</span>${s}</a>`;
}
const loading =
  '<div class="skeleton skeleton-line"></div><div class="skeleton skeleton-card"></div><div class="skeleton skeleton-card"></div>';
function renderMenu(force = false) {
  const menu = menuItems(),
    user = appState.user,
    i = ["map", "settings", "notifications", "mail"],
    s = ["schedule", "grades", "attendance", managesJournal(user) ? "headman" : "bars"],
    key = JSON.stringify([user.id, menu, s]),
    r = document.getElementById("page");
  if (force && (!r || !appRoot.contains(r) || key === menuKey)) return;
  if (r && key === menuKey && appRoot.contains(r)) {
    const e = location.pathname.split("/")[1] || "schedule",
      t = ["materials", "ntb"].includes(e) ? "library" : e;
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
  menuKey = key;
  const c = `<aside class="sidebar" aria-label="Главная навигация"><nav class="nav-list">${menu
    .filter((e) => !i.includes(e))
    .map((e) => menuLink(e))
    .join("")}</nav><div class="sidebar-separator"></div><nav class="nav-list">${menu
    .filter((e) => i.includes(e))
    .map((e) => menuLink(e))
    .join(
      "",
    )}</nav></aside><div class="workspace"><div id="offline-status" ${navigator.onLine ? "hidden" : ""} class="offline-banner">Офлайн · публикация изменений недоступна</div><main id="main" class="main" tabindex="-1"><div id="page">${loading}</div></main></div><nav class="mobile-nav" aria-label="Основное меню">${menu
    .filter((e) => s.includes(e))
    .map((e) => menuLink(e, true))
    .join(
      "",
    )}<button data-action="mobileMenu" aria-label="Все разделы">${icon("menu")}<span>Ещё</span><span class="notification-count mobile-more-count" data-unread="notifications" hidden></span></button></nav>`;
  if (force) {
    const e = document.createElement("template");
    e.innerHTML = c;
    for (const t of [".sidebar", ".mobile-nav"])
      appRoot.querySelector(t)?.replaceWith(e.content.querySelector(t));
  } else appRoot.innerHTML = c;
  renderUnreadCounts();
}
function bindCommonActions(ctx) {
  ctx.actions.closeModal = closeModal;
  ctx.actions.reconnectBars = () => ((appState.barsReauth = true), navigate("/login", true));
  ctx.actions.logout = async () => {
    await api("/auth/logout", { method: "POST", body: {} });
    await clearPrivateCache();
    authChannel?.postMessage({ type: "logout" });
    appState.user = null;
    renderUnreadCounts(0, null);
    appState.cacheOwner = null;
    appState.settings = null;
    applyAppearance(null);
    setCsrf(null);
    navigate("/login", true);
  };
  ctx.actions.mobileMenu = () => {
    const e = menuItems(),
      t = e.indexOf("market");
    t >= 0 && e.includes("settings") && (e.splice(t, 1), e.splice(e.indexOf("settings"), 0, "market"));
    showModal(
      "Моё пространство",
      `<nav class="nav-list">${e.map((e) => menuLink(e)).join("")}</nav><div class="rule"></div><button class="btn wide danger" data-action="logout">${icon("logout")}Выйти</button>`,
    );
    renderUnreadCounts();
  };
}
async function navigate(url, replace = false) {
  closeModal();
  replace ? history.replaceState({}, "", url) : history.pushState({}, "", url);
  await renderPage();
  const n = document.getElementById(location.hash.slice(1));
  n ? n.scrollIntoView() : window.scrollTo({ top: 0, behavior: "instant" });
}
const materialParams = ["directory", "subject", "course", "category", "teacher", "unfiled", "all", "legacy", "q", "cursor", "visibility"];
function isNtbPage(path, search) {
  if (path === "/ntb") return true;
  if (path !== "/library") return false;
  const params = new URLSearchParams(search);
  return params.get("section") !== "materials" && !materialParams.some((key) => params.has(key));
}

const pageModules = new Map();
async function renderPage({ initialSettings, statistics } = {}) {
  const generation = ++pageGeneration;
  if (activePage?.beforeLeave) {
    try {
      await activePage.beforeLeave();
    } catch (e) {
      return void (
        generation === pageGeneration &&
        ((activePage.generation = generation),
        history.replaceState(history.state, "", activePage.url),
        toast(e.message, true))
      );
    }
    if (generation !== pageGeneration) return;
  }
  activePage?.reads?.abort();
  activePage?.cleanup?.();
  const path = location.pathname,
    ntbPage = isNtbPage(path, location.search),
    publicPage =
      "/login" === path || "/offline" === path || "/legal/privacy" === path || "/legal/terms" === path;
  if (!publicPage && !appState.user) return void (await navigate("/login", true));
  const ctx = {
    reads: new AbortController(),
    url: location.href,
    generation,
    isCurrent: () => ctx.generation === pageGeneration && ctx === activePage,
    api: (e, t) =>
      networkFirst(
        e,
        "GET" !== (t?.method ?? "GET").toUpperCase() || t?.signal || t?.keepalive
          ? t
          : { ...t, signal: ctx.reads.signal },
        {
          owner: appState.cacheOwner,
          load: readCachedData,
          save: saveCachedData,
          refreshHomework: (owner) => {
            clearTimeout(homeworkTimer);
            homeworkTimer = setTimeout(() => cacheHomework(owner), 350);
          },
          onFallback: () => {
            ctx.offlineData = true;
          },
        },
      ),
    state: appState,
    sectionNames: pageTitles,
    initialSettings,
    statistics,
    prepareOffline,
    toast,
    modal: showModal,
    closeModal,
    navigate,
    applyPreferences,
    actions: {},
    refresh: renderPage,
    refreshUnread,
    setMailUnread: (e) => renderUnreadCounts(void 0, e),
    cleanup: null,
  };
  bindCommonActions(ctx);
  activePage = ctx;
  publicPage ||
    (renderMenu(),
    appState.user.journalPending ||
      previewOwner === appState.user.id ||
      "/notifications" === path ||
      refreshUnread());
  try {
    const e =
        publicPage && "/offline" !== path
          ? null
          : Promise.all([
              pageStyles("study-styles", "/assets/css/study.css?v=146"),
              ntbPage && pageStyles("ntb-styles", "/assets/ntb/ntb.css?v=2"),
              "/mail" === path && pageStyles("mail-styles", "/assets/css/mail.css?v=126"),
            ]),
      t = publicPage
        ? "./pages-account.js?v=143"
        : "/market" === path || "/market/admin" === path
          ? "./pages-market.js?v=32"
          : "/notifications" === path
            ? "./pages-notifications.js?v=127"
            : ntbPage
              ? "../ntb/page.js?v=2"
              : "/mail" === path
                ? "./pages-mail.js?v=139"
              : "/attendance/scan" === path
                ? "./pages-qr.js?v=116"
                : "/map" === path
                  ? "./campus-map.js?v=124"
                  : ["/schedule", "/grades", "/bars", "/rating", "/attendance"].includes(path) ||
                      /^\/(subjects|teachers|rooms)\//.test(path)
                    ? "./pages-study.js?v=164"
                    : path.startsWith("/headman")
                      ? "./pages-journal.js?v=124"
                      : path.startsWith("/settings")
                        ? "./pages-settings.js?v=143"
                        : "./pages-workspace.js?v=149";
    let r = pageModules.get(t);
    if (
      (r || ((r = await import(t)), pageModules.set(t, r)),
      appState.user?.journalPending &&
        ["/settings", "/rating", "/headman"].includes(path) &&
        (await (menuCheck ?? refreshUnread())),
      !ctx.isCurrent())
    )
      return;
    const [c] = await Promise.all([r.renderPage(ctx, path), e]);
    if (generation !== pageGeneration) return void ctx.cleanup?.();
    publicPage ? (appRoot.innerHTML = c) : (document.querySelector("#page").innerHTML = c);
    await ctx.mounted?.();
    document.documentElement.toggleAttribute("data-offline", !navigator.onLine || !!ctx.offlineData);
    ctx.offlineData && document.querySelector("#offline-status")?.removeAttribute("hidden");
    renderUnreadCounts();
    ["/schedule", "/mail"].includes(path) && !ctx.offlineData && navigator.onLine &&
      appState.user?.barsConnected &&
      import("./subgroup-picker.js?v=117")
        .then(({ offerSubgroups: e }) => e(ctx, () => generation === pageGeneration && !modalElement.open))
        .catch(() => {});
    document.title = `${(ntbPage ? "НТБ МЭИ" : pageTitles[path.split("/")[1]]) || ("/login" === path ? "Вход" : "Моё пространство")} · StudPulse`;
  } catch (e) {
    if (generation !== pageGeneration) return;
    if (401 === e.status && "AUTH_REQUIRED" === e.code) {
      appState.user = null;
      renderUnreadCounts(0, null);
      setCsrf(null);
      await clearPrivateCache();
      return void (await navigate("/login", true));
    }
    if (!publicPage && offlineOwner() && (0 === e.status || !navigator.onLine))
      return void (await navigate("/offline" + location.search, true));
    if ("BARS_LOGIN_REQUIRED" === e.code)
      return void ((document.querySelector("#page") || appRoot).innerHTML =
        `<div class="card">${empty("Подключение к БАРС", e.message, "bars", '<button class="btn" data-action="reconnectBars">Войти в БАРС</button>')}</div>`);
    if (
      ("GROUP_UNVERIFIED" === e.code && (await clearPrivateCache(), (appState.cacheOwner = null)),
      "JOURNAL_ROLE_REQUIRED" === e.code)
    ) {
      appState.user.journal = null;
      renderMenu();
      return void (document.querySelector("#page").innerHTML =
        `<div class="card">${empty("Журнал группы", "Доступ открывается, когда БАРС подтверждает, что ты отвечаешь за журнал своей группы.", "shield", '<a class="btn" href="/settings">Открыть профиль</a>')}</div>`);
    }
    (document.querySelector("#page") || appRoot).innerHTML =
      `<div class="card">${empty("GROUP_UNVERIFIED" === e.code ? "Группа ожидает проверки" : "Не удалось загрузить раздел", e.message, "GROUP_UNVERIFIED" === e.code ? "shield" : "wifi", `<button class="btn" data-action="retry">${icon("refresh")}Повторить</button><a class="btn text" href="/settings">Открыть настройки</a>`)}</div>`;
    ctx.actions.retry = renderPage;
  }
}
async function cacheHomework(e) {
  if (e && e === appState.cacheOwner && navigator.onLine)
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
  if (!appState.user || !navigator.onLine || sessionRefresh) return sessionRefresh;
  const user = appState.user;
  sessionRefresh = (async () => {
    if (e) {
      const e = await api("/session");
      if (appState.user !== user) return;
      if (e.user?.id !== user.id)
        return void setTimeout(() => {
          bootstrap();
        }, 0);
      const a = appState.cacheOwner,
        i = await bindOwner(e.user);
      if (appState.user !== user) return;
      if (((appState.user = e.user), (appState.cacheOwner = i), setCsrf(e.csrf), i !== a))
        return appState.settings && (await saveAppearance(i, appState.settings)), void (await renderPage());
    }
    const i = activePage;
    if (e && "/schedule" === location.pathname) {
      if (i?.offlineData) return renderPage();
      if (i?.refreshSchedule) return i.refreshSchedule();
    }
    const a = appState.cacheOwner;
    if (!a) return;
    e || cacheHomework(a);
    const s = dayKey(),
      o = shiftDay(s, 6);
    await networkFirst(
      `/schedule?from=${s}&to=${o}`,
      { revalidate: e },
      { owner: a, load: readCachedData, save: saveCachedData },
    );
  })()
    .catch(() => {})
    .finally(() => {
      sessionRefresh = null;
    });
  return sessionRefresh;
}
navigator.serviceWorker?.addEventListener("message", (e) => {
  const t = e.data?.id;
  ["mpei-mail-update", "notice-delivered"].includes(e.data?.type) &&
    appState.user &&
    !document.hidden &&
    /^[0-9a-f-]{36}$/i.test(t || "") &&
    refreshUnread();
});
document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-action]");
  if (t && activePage?.actions[t.dataset.action]) {
    if ((e.preventDefault(), t.disabled)) return;
    t.disabled = true;
    try {
      await activePage.actions[t.dataset.action](t, e);
    } catch (e) {
      toast(e.message, true);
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
    (e.preventDefault(), navigate(a.pathname + a.search + a.hash));
});
document.addEventListener("submit", async (e) => {
  const t = e.target.closest("form[data-form]");
  if (!t || !activePage?.actions[`form:${t.dataset.form}`] || (e.preventDefault(), !t.reportValidity()))
    return;
  const n = e.submitter || t.querySelector("[type=submit]");
  if (!n?.disabled) {
    n && (n.disabled = true);
    t.querySelector(".error-inline")?.remove();
    try {
      await activePage.actions[`form:${t.dataset.form}`](new FormData(t), t, e);
    } catch (e) {
      formError(t, e);
      toast(e.message, true);
    } finally {
      n?.isConnected && (n.disabled = false);
    }
  }
});
document.addEventListener("input", (e) => activePage?.onInput?.(e));
document.addEventListener("change", (e) => activePage?.onChange?.(e));
modalElement.addEventListener("close", () => activePage?.onModalClose?.());
addEventListener("popstate", () => {
  closeModal();
  renderPage();
});
setInterval(() => {
  document.hidden || refreshSession();
}, 3e5);
addEventListener("storage", () => {
  appState.cacheOwner &&
    appState.cacheOwner !== offlineOwner() &&
    (navigator.onLine ? bootstrap() : "/schedule" === location.pathname && renderPage());
});
for (const e of ["online", "offline"])
  addEventListener(e, () => {
    const page = activePage;
    document.documentElement.toggleAttribute("data-offline", !navigator.onLine);
    const t = document.querySelector("#offline-status");
    t && (t.hidden = navigator.onLine);
    "online" === e
      ? "/offline" === location.pathname
        ? (history.replaceState({}, "", history.state?.offlineTarget || "/schedule" + location.search),
          bootstrap())
        : refreshSession().then(() => {
            if (page === activePage && (page?.offlineData || (location.pathname === "/schedule" && !page?.refreshSchedule)))
              renderPage();
          })
      : "/schedule" === location.pathname && renderPage();
  });
function openSavedPage() {
  const target =
    location.pathname === "/offline"
      ? history.state?.offlineTarget
      : ["/", "/login"].includes(location.pathname) || location.pathname.startsWith("//")
        ? null
        : location.pathname + location.search + location.hash;
  appState.user = null;
  history.replaceState({ offlineTarget: target }, "", "/offline" + location.search);
  return renderPage();
}
function showSessionError(error, saved) {
  activePage?.reads?.abort();
  activePage?.cleanup?.();
  activePage = { actions: { retrySession: bootstrap, openSavedPage } };
  const unavailable = [502, 503, 504].includes(error.status);
  const title = unavailable ? "StudPulse временно недоступен" : "Не удалось проверить сессию";
  const message = unavailable
    ? `Сервер вернул ошибку ${error.status}. Попробуйте снова через несколько минут.`
    : error.message;
  const detail = error.correlationId ? `${message} Код запроса ${error.correlationId}.` : message;
  const actions = `<button class="btn primary" data-action="retrySession">${icon("refresh")}Повторить</button>
    ${saved && unavailable ? '<button class="btn text" data-action="openSavedPage">Открыть офлайн</button>' : ""}`;
  appRoot.innerHTML = `<div class="boot">${empty(title, detail, "cloud", actions)}</div>`;
}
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
        "/ntb",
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
    renderUnreadCounts(0, null);
    t = true;
    setCsrf(i.csrf);
  } catch (e) {
    if (401 === e.status && "AUTH_REQUIRED" === e.code) {
      appState.user = null;
      t = true;
      setCsrf(null);
    } else {
      const saved = Boolean(offlineOwner() || drawOfflineOwner());
      if (!navigator.onLine || (saved && e.status === 0)) return openSavedPage();
      return showSessionError(e, saved);
    }
  }
  if (appState.user)
    try {
      appState.cacheOwner = await bindOwner(appState.user);
      !e?.preferences && applyAppearance(await readAppearance(appState.cacheOwner));
      e ??= await api("/settings", { timeout: 4500 });
      appState.settings = e.preferences;
      appState.settingsRevision = e.revision;
      applyPreferences(appState.settings);
    } catch (e) {
      toast(e.message, true);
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
        appState.user ? history.state?.offlineTarget || "/schedule" + location.search : "/login",
      )
    : "/" === location.pathname && history.replaceState({}, "", appState.user ? "/schedule" : "/login");
  await renderPage({ initialSettings: e });
  appState.user?.journalPending &&
    (menuCheck = refreshUnread().finally(() => {
      menuCheck = void 0;
    }));
  appState.user && prepareOffline(location.pathname);
}
authChannel &&
  (authChannel.onmessage = async (e) => {
    "logout" === e.data?.type &&
      ((appState.user = null),
      renderUnreadCounts(0, null),
      setCsrf(null),
      await clearPrivateCache(),
      navigate("/login", true));
  });
"serviceWorker" in navigator &&
  !runtime.staticOnly &&
  navigator.serviceWorker.register("/service-worker.js", { updateViaCache: "none" }).catch(() => {});
// События Push и действия пользователя обновляют счётчики сразу. Таймер
// и быстрый возврат во вкладку не должны дублировать только что полученные данные.
function pollUnread() {
  if (appState.user?.journalPending || previewOwner !== appState.user?.id || performance.now() - lastUnreadAt >= 15000)
    refreshUnread();
}
setInterval(pollUnread, 30000);
document.addEventListener("visibilitychange", pollUnread);
window.addEventListener("online", refreshUnread);
bootstrap();
