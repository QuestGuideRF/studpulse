import { icon } from "./icons.js?v=115";
import { esc, heading, btn } from "./ui.js?v=116";
import { formatDate } from "./time.js?v=112";
import { lessonColor, lessonColors } from "./lesson-colors.js?v=111";
import { subgroupFields } from "./subgroup-picker.js?v=117";
import { bindDriveSync, finishDriveCopies } from "./drive-sync.js?v=128";
import { mountWidgets } from "./widgets.js?v=12";
import { clearPrivateCache } from "./offline.js?v=124";
async function endSession(e, t = false) {
  if ("BroadcastChannel" in window) {
    const t = new BroadcastChannel("studpulse-auth");
    t.postMessage({ type: "logout", owner: e });
    t.close();
  }
  await clearPrivateCache();
  t &&
    /^[a-f0-9-]{36}$/i.test(e) &&
    (await new Promise((t) => {
      const a = indexedDB.deleteDatabase("studpulse-draw-v1:" + e);
      a.onsuccess = a.onerror = a.onblocked = t;
    }).catch(() => {}));
  location.assign("/login");
}
const re = {
  indigo: "Индиго",
  teal: "Бирюзовый",
  blue: "Синий",
  violet: "Фиолетовый",
  rose: "Розовый",
  amber: "Янтарный",
  sky: "Голубой",
};
export async function renderPage(e) {
  const t = bindDriveSync(e),
    a =
      (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
        ("MacIntel" === navigator.platform && navigator.maxTouchPoints > 1)) &&
      !navigator.standalone &&
      !matchMedia("(display-mode: standalone)").matches,
    n = !a && "serviceWorker" in navigator && "Notification" in window,
    account = await e.api(
      e.initialSettings ? "/settings?view=account&preferences=0" : "/settings?view=account"
    ),
    s = e.initialSettings ?? account.settings,
    { sessions: i, tokens: o, google: l } = account;
  e.state.settings = s.preferences;
  e.state.settingsRevision = s.revision;
  let c = structuredClone(s.preferences);
  c.lessonColors = Object.fromEntries(
    Object.keys(lessonColors).map((e) => [e, lessonColor(e, c.lessonColors)])
  );
  const d = e.state.user.journal?.role,
    u = "headman" === d ? "Староста" : "deputy" === d ? "Заместитель старосты" : "",
    p = new Set(["schedule", "settings", "notifications", "mail"]);
  u && p.add("headman");
  c.menu.includes("schedule") || c.menu.unshift("schedule");
  c.menu.includes("bars") || c.menu.push("bars");
  (!c.menu.includes("mail") || c.menu.indexOf("mail") > c.menu.indexOf("settings")) &&
    ((c.menu = c.menu.filter((e) => "mail" !== e)),
    c.menu.splice(Math.max(0, c.menu.indexOf("settings")), 0, "mail"));
  u && !c.menu.includes("headman") && c.menu.push("headman");
  let b,
    m,
    g = null,
    f = {},
    y = null;
  const v = (e, t) => JSON.stringify(e) === JSON.stringify(t),
    k = () => e.state.user?.id === j.id,
    $ = () => {
      const e = document.querySelector('form[data-form="preferences"]');
      if (!e) return c;
      const t = new FormData(e);
      return {
        ...c,
        theme: t.get("theme"),
        accent: t.get("accent") ?? c.accent,
        neon: t.has("neon"),
        lessonColors: Object.fromEntries(Object.keys(lessonColors).map((e) => [e, t.get(`lesson-color-${e}`)])),
        hiddenMenu: c.menu.filter((e) => !p.has(e) && !t.has(`menu-${e}`)),
        subgroups: g?.group
          ? {
              ...c.subgroups,
              ...Object.fromEntries(
                [...t].filter(([e]) => e.startsWith("subgroup-")).map(([e, t]) => [e.slice(9), t])
              ),
            }
          : c.subgroups,
      };
    },
    P = () =>
      c.menu
        .map((t, a, n) => {
          const s = p.has(t),
            i = esc(e.sectionNames[t] || t);
          return `<div class="reorder-row"><label><input type="checkbox" name="menu-${esc(t)}" ${s || !c.hiddenMenu.includes(t) ? "checked" : ""} ${s ? "disabled" : ""}><span>${i}</span></label><span></span>\n      <button class="icon-btn" type="button" data-action="reorder" data-index="${a}" data-dir="-1" aria-label="Поднять ${i}" ${0 === a ? "disabled" : ""}>${icon("left")}</button>\n      <button class="icon-btn" type="button" data-action="reorder" data-index="${a}" data-dir="1" aria-label="Опустить ${i}" ${a === n.length - 1 ? "disabled" : ""}>${icon("chevron")}</button></div>`;
        })
        .join(""),
    S = (e, t = false) => {
      b?.isConnected && (b.textContent = e);
      m?.isConnected && (m.hidden = !t);
    },
    x = (e, t) => {
      const a = { ...e, ...t };
      for (const n of ["notifications", "subgroups", "lessonColors"]) t[n] && (a[n] = { ...e[n], ...t[n] });
      return a;
    },
    C = () => (
      y ||
        !Object.keys(f).length ||
        (y = (async () => {
          for (; Object.keys(f).length && k(); ) {
            const t = f;
            f = {};
            S("Сохраняем…");
            const a = () =>
              e.api("/settings", {
                method: "PATCH",
                body: { revision: s.revision, preferences: x(s.preferences, t) },
              });
            try {
              let t;
              try {
                t = await a();
              } catch (n) {
                if ("VERSION_CONFLICT" !== n.code) throw n;
                Object.assign(s, await e.api("/settings"));
                t = await a();
              }
              Object.assign(s, t);
              k() &&
                ((e.state.settings = t.preferences),
                (e.state.settingsRevision = t.revision),
                e.applyPreferences(t.preferences));
              S("Сохранено");
            } catch (a) {
              f = x(t, f);
              S(a.message || "Не удалось сохранить", true);
              b?.isConnected || e.toast("Не удалось сохранить настройки", true);
              break;
            }
          }
        })().finally(() => {
          y = null;
        })),
      y
    ),
    O = (t) => {
      const a = {};
      for (const [e, n] of Object.entries(t))
        v(n, c[e]) ||
          (a[e] = ["notifications", "subgroups", "lessonColors"].includes(e)
            ? Object.fromEntries(Object.entries(n).filter(([t, a]) => a !== c[e]?.[t]))
            : n);
      c = t;
      f = x(f, a);
      e.applyPreferences(c);
      return C();
    };
  e.actions.retryPreferences = C;
  e.beforeLeave = () => y;
  e.actions.chooseTheme = (e) => (
    (document.querySelector("[name=theme]").value = e.dataset.value),
    document.querySelectorAll(".theme-option").forEach((t) => {
      t.classList.toggle("selected", t === e);
      t.setAttribute("aria-pressed", String(t === e));
    }),
    O($())
  );
  e.actions.toggleTheme = () => {
    const t = "dark" === document.documentElement.dataset.theme ? "light" : "dark",
      a = document.querySelector(`.theme-option[data-value="${t}"]`);
    if (a) return e.actions.chooseTheme(a);
  };
  e.actions.reorder = (e) => {
    const t = $(),
      a = [...t.menu],
      n = Number(e.dataset.index),
      s = n + Number(e.dataset.dir);
    if (s < 0 || s >= a.length) return;
    [a[n], a[s]] = [a[s], a[n]];
    const i = O({ ...t, menu: a });
    document.querySelector("#order-menu").innerHTML = P();
    return i;
  };
  e.onChange = (e) => {
    const t = e.target,
      a = t.dataset.notify;
    a && t.closest("#push-categories") && !t.closest("[hidden]")
      ? O({ ...c, notifications: { ...c.notifications, [a]: t.checked } })
      : t.closest('form[data-form="preferences"]') && O($());
  };
  e.actions["form:preferences"] = () => O($());
  e.cleanup = () => {
    T.abort();
    t.stop();
    k() && e.applyPreferences(e.state.settings);
  };
  const T = new AbortController(),
    j = e.state.user,
    E = l.library || {},
    A = new URLSearchParams(location.search).get("google"),
    D = {
      connected: "Google Drive подключён.",
      continue: "Google Drive подключён. Подготовка папок и копий продолжается.",
      copy_error: "Google Drive подключён. Повторите синхронизацию копий.",
      permissions:
        "Google не выдал все разрешения. Подключите Drive ещё раз и подтвердите доступ к файлам StudPulse.",
      cancelled: "Подключение отменено.",
      expired: "Время подключения истекло. Начните подключение снова.",
      failed: "Не удалось подключить Google Drive. Проверьте настройки и попробуйте ещё раз.",
    }[A];
  e.mounted = () => {
    if ((mountWidgets(e, T.signal), t.mount(), "continue" === A && E.available)) {
      const t = new URL(location.href);
      t.searchParams.delete("google");
      history.replaceState(history.state, "", t);
      e.actions.googleRetryLibrary().catch((t) => e.toast(t.message));
    }
    b = document.querySelector("#settings-status");
    m = document.querySelector("[data-action=retryPreferences]");
    const a = document.querySelector("#profile-email");
    j.barsConnected &&
      !j.email &&
      e
        .api("/bars/section?section=profile")
        .then(({ items: e }) => {
          a?.isConnected && e[0]?.email && (a.textContent = e[0].email);
        })
        .catch(() => {});
    const n = document.querySelector("#subgroup-settings");
    if (
      (n &&
        e
          .api("/schedule/subgroups")
          .then((e) => {
            if (!n.isConnected) return;
            g = e;
            const t = c.subgroups?.group === e.group ? c.subgroups : {};
            n.innerHTML =
              subgroupFields(e.items, t) +
              `<input type="hidden" name="subgroup-group" value="${esc(e.group || "")}">`;
          })
          .catch(() => {
            n.isConnected && (n.textContent = "Подгруппы РУЗ сейчас недоступны.");
          }),
      !U)
    )
      return;
    U.addEventListener("controllerchange", V, { signal: T.signal });
    J();
    const s = () => {
      !document.hidden && navigator.onLine && J(true);
    };
    window.addEventListener("online", s, { signal: T.signal });
    document.addEventListener("visibilitychange", s, { signal: T.signal });
  };
  e.actions.pushInstall = () =>
    e.modal(
      "Уведомления на iPhone",
      "<p>В Safari нажми «Поделиться» → «На экран „Домой“». Затем открой StudPulse с новой иконки, зайди в настройки и нажми «Включить».</p>"
    );
  const L = (e) => {
    const t = e.toJSON?.(),
      a = (a) => {
        if (t?.keys?.[a]) return t.keys[a];
        const n = e.getKey?.(a);
        return n
          ? btoa(String.fromCharCode(...new Uint8Array(n)))
              .replace(/\+/g, "-")
              .replace(/\//g, "_")
              .replace(/=+$/, "")
          : null;
      },
      n = a("p256dh"),
      s = a("auth");
    if (!n || !s) throw new Error("Браузер не предоставил ключи подписки. Выключи и снова включи Web Push.");
    return { endpoint: e.endpoint || t?.endpoint, keys: { p256dh: n, auth: s } };
  };
  let _,
    I,
    N,
    R = 0,
    q = false,
    M = false;
  const U = n ? navigator.serviceWorker : null,
    H = (e) => "activated" === e?.active?.state,
    W = () => {
      const e = I?.options?.applicationServerKey;
      if (!e) return true;
      const t = new Uint8Array(e);
      return t.length === N.length && t.every((e, t) => e === N[t]);
    };
  function B(e, t = "", a = false) {
    const n = document.querySelector("#web-push");
    if (!n || T.signal.aborted) return;
    const s = n.querySelector("[data-push-toggle]");
    if (
      ((n.querySelector("[data-action=retryPush]").hidden = !!t || q || "denied" === Notification.permission),
      (s.disabled = !t || q),
      s.setAttribute("aria-disabled", String(s.disabled)),
      (s.dataset.action = t || "enablePush"),
      (s.textContent =
        "disablePush" === t ? "Выключить" : "resetPush" === t ? "Сбросить подписку" : "Включить"),
      (n.querySelector("[data-push-state]").textContent = e),
      (n.querySelector("[data-action=testPush]").hidden = !a),
      (n.querySelector("#push-categories").hidden = !a),
      a)
    )
      for (const e of n.querySelectorAll("[data-notify]"))
        e.checked = true === c.notifications[e.dataset.notify];
  }
  function K() {
    B("Ждём запуска службы уведомлений. Статус обновится автоматически.");
    !M &&
      U.ready &&
      ((M = true),
      U.ready
        .then((e) => {
          T.signal.aborted || H(_) || J(false, e);
        })
        .catch(() => {}));
  }
  function V() {
    T.signal.aborted || J();
  }
  async function J(t = false, a = null) {
    if (!U || T.signal.aborted || q) return;
    const n = ++R,
      i = () => n === R && !T.signal.aborted && k();
    try {
      const n = a || (await U.getRegistration());
      if (!i()) return;
      const o = n?.active || n?.installing || n?.waiting;
      if (
        (o && "redundant" !== o.state && o.addEventListener("statechange", V, { once: true, signal: T.signal }),
        n !== _ && ((I = N = null), B("Проверяем подписку…")),
        (_ = n),
        !H(n))
      )
        return K();
      if (!n.pushManager?.getSubscription || !n.pushManager.subscribe)
        return B("Этот браузер не поддерживает Web Push.");
      if ("denied" === Notification.permission) return B("Уведомления запрещены в браузере.");
      const r = await n.pushManager.getSubscription();
      if (!i()) return;
      if ((t && (await y), !i())) return;
      const [l, d] = await Promise.all([
        e.api(
          "/push/config",
          r ? { method: "POST", body: { endpoint: r.endpoint }, signal: T.signal } : { signal: T.signal }
        ),
        t ? e.api("/settings") : null,
      ]);
      if (!i()) return;
      if (!H(n)) return K();
      if (
        (d &&
          !y &&
          d.revision >= s.revision &&
          ((c.notifications = { ...d.preferences.notifications, ...f.notifications }),
          Object.assign(s, d),
          (e.state.settings = d.preferences),
          (e.state.settingsRevision = d.revision)),
        !l?.publicKey)
      )
        return B("Сервер уведомлений не настроен.");
      if (
        ((N = Uint8Array.from(atob(l.publicKey.replace(/-/g, "+").replace(/_/g, "/")), (e) => e.charCodeAt(0))),
        (I = r),
        "denied" === Notification.permission)
      )
        return B("Уведомления запрещены в браузере.");
      if (r && !W()) return B("Подписка устарела. Сбрось её и включи уведомления заново.", "resetPush");
      const u = !(!r || !l.enabled || "granted" !== Notification.permission);
      B(u ? "Включён на этом устройстве" : "Выключен на этом устройстве", u ? "disablePush" : "enablePush", u);
    } catch {
      i() && B("Не удалось проверить уведомления.");
    }
  }
  async function F(t) {
    if (!q && !T.signal.aborted) {
      if (!H(_) || !N || !_.pushManager) return J();
      q = true;
      ++R;
      B(t ? "Включаем уведомления…" : "Отключаем уведомления…");
      try {
        if (t) {
          if ("denied" === Notification.permission)
            throw new Error("Разреши уведомления для StudPulse в настройках устройства.");
          if (
            ((I && "granted" === Notification.permission) ||
              (I = await _.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: N })),
            T.signal.aborted || !k())
          )
            return;
          await e.api("/push/subscriptions", { method: "POST", body: L(I) });
        } else
          I &&
            (await e.api("/push/subscriptions", { method: "DELETE", body: { endpoint: I.endpoint } }),
            await I.unsubscribe());
      } finally {
        q = false;
        T.signal.aborted || (await J());
      }
    }
  }
  e.actions.retryPush = V;
  e.actions.enablePush = () => F(true);
  e.actions.disablePush = e.actions.resetPush = () => F(false);
  e.actions.testPush = async () => {
    if (!H(_) || !I || !W()) return J();
    try {
      const t = await e.api("/push/test", { method: "POST", body: L(I) });
      e.toast(t.message);
    } catch (e) {
      ["PUSH_SUBSCRIPTION_EXPIRED", "PUSH_VAPID_MISMATCH", "PUSH_DISABLED"].includes(e.code) &&
        (await F(false));
      throw e;
    }
  };
  e.actions.revokeSession = async (t) => {
    await e.api(`/sessions/${t.dataset.value}`, { method: "DELETE", body: {} });
    "1" === t.dataset.current ? await e.actions.logout() : (e.toast("Устройство отключено"), await e.refresh());
  };
  e.actions.logoutAll = () =>
    e.modal(
      "Выйти со всех устройств?",
      `<p>Все сессии StudPulse будут отозваны. API-токены отзываются отдельно.</p><div class="modal-actions">${btn("Отмена", "closeModal")}${btn("Выйти везде", "confirmLogoutAll", "logout", "danger")}</div>`
    );
  e.actions.confirmLogoutAll = async () => {
    await e.api("/auth/logout-all", { method: "POST", body: {} });
    e.closeModal();
    await endSession(j.id);
  };
  const Q = { "journal:read": "Журнал · просмотр и пропуски", "journal:write": "Журнал · запись и удаление" };
  e.actions.createToken = () =>
    e.modal(
      "Новый API-токен",
      `<form data-form="token" class="form-grid"><label class="field">Название клиента<input name="name" required maxlength="80" placeholder="Мой скрипт"></label>\n      <label class="field">Срок действия<select name="days"><option value="7">7 дней</option><option value="30" selected>30 дней</option><option value="90">90 дней</option></select></label>\n      <fieldset><legend>Права токена</legend>${o.availableScopes.map((e) => `<label><input name="scope" type="checkbox" value="${esc(e)}">${esc(Q[e] || e)}${Q[e] ? ` <code>${esc(e)}</code>` : ""}</label>`).join("")}</fieldset>\n      <p class="form-note">Полный токен появится только один раз.</p><button class="btn primary" type="submit">Создать токен</button></form>`
    );
  e.actions["form:token"] = async (t) => {
    const a = await e.api("/tokens", {
      method: "POST",
      body: { name: t.get("name"), days: Number(t.get("days")), scopes: t.getAll("scope") },
    });
    e.modal(
      "Сохраните токен сейчас",
      `<div class="notice amber">Полный токен показывается один раз. Не публикуйте его и не вставляйте в URL.</div><div class="token-once">${esc(a.token || a.message)}</div><p class="annotation">Выделите и скопируйте токен в защищённое хранилище своего клиента.</p><button class="btn primary mt" data-action="finishToken">Готово</button>`
    );
  };
  e.actions.finishToken = async () => {
    e.closeModal();
    await e.refresh();
  };
  e.actions.revokeToken = async (t) => {
    await e.api(`/tokens/${t.dataset.value}`, { method: "DELETE", body: {} });
    e.toast("Токен отозван");
    await e.refresh();
  };
  e.actions.googleConnect = async () => {
    if (!l.configured)
      return void e.modal(
        "Подключение Google Drive",
        "<p>На сервере ещё не заданы параметры Google OAuth. Нужны GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET и HTTPS-адрес callback.</p>"
      );
    const t = await e.api("/integrations/google/connect", { method: "POST", body: {} });
    t.url && location.assign(t.url);
  };
  e.actions.googleRetryLibrary = async () => {
    const t = "/integrations/google/library/retry",
      a = await finishDriveCopies(e, t, await e.api(t, { method: "POST", body: {} }));
    (a.failed || a.interrupted) && e.toast("Часть личных копий Google Drive не синхронизирована.", true);
  };
  e.actions.googleDisconnect = async () => {
    const t = await e.api("/integrations/google/disconnect", { method: "POST", body: {} }),
      a = {
        trashed: "Папка StudPulse перемещена в корзину.",
        shared: "Общая папка группы сохранена.",
        unverified: "Принадлежность папки StudPulse не подтверждена.",
        unavailable: "Google не подтвердил доступ к папке.",
      }[t.folderCleanup];
    e.toast(
      ["Google Диск отключён.", a, t.remoteRevocationConfirmed ? "" : "Отзыв доступа в Google не подтверждён."]
        .filter(Boolean)
        .join(" ")
    );
    await e.refresh();
  };
  e.actions.exportPersonal = async () => {
    let t;
    try {
      t = await e.api("/privacy/export?download=1", { download: true, timeout: 90000 });
    } catch (t) {
      if ("REAUTH_REQUIRED" !== t.code) throw t;
      return e.modal(
        "Подтвердите вход",
        '<p>Повторите вход через БАРС, чтобы выгрузить персональные данные.</p><button class="btn primary" data-action="reconnectBars">Войти в БАРС</button>'
      );
    }
    const a = URL.createObjectURL(
        t instanceof Blob ? t : new Blob([JSON.stringify(t)], { type: "application/json" })
      ),
      n = document.createElement("a");
    n.href = a;
    n.download = "studpulse-personal-export.json";
    n.click();
    setTimeout(() => URL.revokeObjectURL(a), 5e3);
  };
  e.actions.deleteAccount = () =>
    e.modal(
      "Удаление аккаунта",
      '<div class="notice amber">Доступ будет отозван, профиль обезличен, личные записи удалены. Сначала сохраните экспорт. Личные и групповые материалы, владельцем которых вы являетесь, будут удалены из StudPulse. Личная папка StudPulse и её содержимое переместятся в корзину Google Drive при наличии доступа. Общая папка сохранится, её синхронизация остановится. Студенческий кабинет БАРС останется доступен.</div><form data-form="deleteAccount" class="form-grid"><label class="field">Введите УДАЛИТЬ<input name="confirmation" required pattern="УДАЛИТЬ" autocomplete="off"></label><button class="btn danger" type="submit">Удалить мой аккаунт</button></form>'
    );
  e.actions["form:deleteAccount"] = async (t) => {
    const a = new AbortController(),
      n = setTimeout(() => a.abort(), 7e4);
    (
      await e
        .api("/privacy/delete", {
          method: "POST",
          body: { confirmation: t.get("confirmation") },
          signal: a.signal,
        })
        .finally(() => clearTimeout(n))
    ).driveCleanupWarning &&
      window.alert(
        "Аккаунт удалён. Общие папки и объекты, удаление которых Google не подтвердил, могут остаться на Диске."
      );
    await endSession(j.id, !0);
  };
  const X = j.universityProfile?.group || j.group?.code || "—";
  return `${heading("Настройки")}<div class="settings-grid"><div class="stack">\n    <section class="card card-pad"><h2 class="mb">Профиль</h2>\n      <dl class="bars-profile">\n        <div><dt>ФИО</dt><dd>${esc(j.universityProfile?.name || j.displayName)}</dd></div>\n        <div><dt>Email</dt><dd id="profile-email">${esc(j.email || "—")}</dd></div>\n        <div><dt>Группа</dt><dd>${esc(X)}</dd></div>\n        ${u ? `<div><dt>Журнал</dt><dd>${u}</dd></div>` : j.barsConnected ? `<div><dt>Староста</dt><dd>${esc(j.journalHeadman || "Имя пока недоступно")}</dd></div>` : ""}\n      </dl>\n    </section>\n    <section class="card card-pad" id="appearance"><h2>Оформление</h2><form data-form="preferences"><input name="theme" type="hidden" value="${c.theme}"><div class="theme-options">${[
    ["light", "Светлая"],
    ["dark", "Тёмная"],
    ["system", "Системная"],
  ]
    .map(
      ([e, t]) =>
        `<button class="theme-option ${c.theme === e ? "selected" : ""}" type="button" data-action="chooseTheme" data-value="${e}" aria-pressed="${c.theme === e}"><span class="theme-preview ${e}"></span>${t}</button>`
    )
    .join(
      ""
    )}</div>\n    <fieldset class="accent-picker"><legend>Акцентный цвет</legend><div class="accent-options">\n      ${Object.entries(
    re
  )
    .map(
      ([e, t]) =>
        `<label class="accent-choice" title="${t}"><input type="radio" name="accent" value="${e}" aria-label="${t}" ${c.accent === e ? "checked" : ""}><span class="accent-dot accent-${e}" aria-hidden="true"></span></label>`
    )
    .join(
      ""
    )}\n    </div></fieldset>\n    <fieldset class="lesson-color-picker"><legend>Цвета занятий</legend>\n      <label class="lesson-color-row neon-toggle"><span>Неон</span><input type="checkbox" name="neon" role="switch" ${c.neon ? "checked" : ""}></label>\n      ${Object.entries(
    lessonColors
  )
    .map(
      ([e, [t]]) =>
        `<label class="lesson-color-row">\n        <span>${t}</span>\n        <input type="color" name="lesson-color-${e}" value="${esc(c.lessonColors[e])}" aria-label="Цвет из палитры · ${t}" title="Цвет из палитры">\n      </label>`
    )
    .join(
      ""
    )}\n    </fieldset><div class="rule"></div><h3>Пункты меню</h3><div id="order-menu">${P()}</div>${j.barsConnected ? '<div class="rule" id="library-group"></div><h3>Подгруппы расписания и библиотеки</h3><div id="subgroup-settings" class="subgroup-settings">Загрузка…</div>' : ""}\n    <div class="row mt"><p id="settings-status" class="save-status" aria-live="polite"></p><button class="btn" type="button" data-action="retryPreferences" hidden>Повторить</button></div></form></section>\n    </div><div class="stack">\n    <section class="card card-pad" id="integrations"><h2>Подключения</h2>\n      <div id="drive-sync" class="mb" hidden></div>\n      <div class="setting-row"><div><h3>БАРС МЭИ</h3><p>${j.barsConnected ? "Подключён" : "Не подключён"}</p></div></div>\n      <div class="setting-row"><div><h3>Google Drive</h3><p>${l.connected ? "Подключён" : "Не подключён"}</p></div>\n        ${l.connected ? btn("Отключить", "googleDisconnect") : btn("Подключить Google Drive", "googleConnect", "cloud")}\n      </div>\n      ${D ? `<p class="annotation" role="status">${esc(D)}</p>` : ""}\n    </section>\n    <section class="card card-pad" id="web-push"><div class="setting-row"><div><h3>Web Push</h3><p data-push-state aria-live="polite">${a ? "Открой с экрана «Домой»" : n ? "Проверяем подписку…" : "Недоступен"}</p></div>\n      ${a ? btn("Как включить", "pushInstall", "notifications") : n ? '<button class="btn text" type="button" hidden data-action="retryPush">Проверить снова</button><button class="btn" type="button" disabled data-push-toggle data-action="enablePush">Включить</button>' : ""}\n    </div><div class="row mt"><a class="btn" href="/notifications">Все уведомления</a><button class="btn" type="button" data-action="testPush" hidden>Проверить доставку</button></div><div id="push-categories" class="stack mt" hidden><details><summary>БАРС</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="barsThanks"> Благодарности</label><label><input type="checkbox" data-notify="barsOrders"> Приказы</label><label><input type="checkbox" data-notify="barsDiscipline"> Замечания и выговоры</label><label><input type="checkbox" data-notify="barsEvents"> Объявления и события</label><label><input type="checkbox" data-notify="barsStatus"> Статус обучения</label><label><input type="checkbox" data-notify="barsOther"> Другие события</label></div></details>\n<details><summary>Оценки</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="newGrades"> Новые оценки</label><label><input type="checkbox" data-notify="retakes"> Пересдачи</label><label><input type="checkbox" data-notify="gradeChanges"> Изменения оценок</label><label><input type="checkbox" data-notify="assessments"> Аттестации</label><label><input type="checkbox" data-notify="absences"> Пропуски</label></div></details>\n<details><summary>Учебная деятельность</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="homework"> Новые задания</label><label><input type="checkbox" data-notify="scheduleChanges"> Изменения расписания</label><label><input type="checkbox" data-notify="reminders"> Напоминания о сроках</label><label><input type="checkbox" data-notify="controlReminders"> Напоминания о завтрашних КМ</label></div></details>\n${j.universityIdentityVerified ? '<details><summary>СтудМаркет</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="marketNewTasks"> Новые задания</label></div></details>' : ""}<details><summary>StudPulse</summary><div class="stack mt-sm"><label><input type="checkbox" data-notify="materials"> Новые материалы</label><label><input type="checkbox" data-notify="announcements"> Объявления группы</label><label><input type="checkbox" data-notify="mail"> Почта МЭИ</label><label><input type="checkbox" data-notify="pushDetails"> Подробности в Push</label></div></details></div></section>\n${j.universityIdentityVerified ? '<section class="card card-pad"><div class="between"><h2>СтудМаркет</h2><a class="btn" href="/market?view=finance">Настройки и финансы</a></div></section>' : ""}<section class="card card-pad"><div class="between"><h2>Устройства и сессии</h2><span class="badge">${i.items.length}</span></div>${i.items.map((e) => `<div class="setting-row session-row"><div class="grow"><h3>${esc(e.current && e.device_label?.endsWith(" · Apple") && 0 === navigator.maxTouchPoints ? e.device_label.replace(" · Apple", " · macOS") : e.device_label || "Браузер")}</h3>${e.current ? '<span class="session-current">Это устройство</span>' : ""}<p>Активность: ${esc(formatDate(e.last_seen_at, { hour: "2-digit", minute: "2-digit" }))}</p></div><button class="icon-btn" data-action="revokeSession" data-value="${esc(e.id)}" data-current="${e.current ? "1" : "0"}" aria-label="Отозвать сессию">${icon("logout")}</button></div>`).join("")}<div class="row mt"><button class="btn" data-action="logout">Выйти</button><button class="btn danger" data-action="logoutAll">Выйти со всех устройств</button></div></section><section class="card card-pad"><div class="between"><h2>API-токены</h2><button class="icon-btn" data-action="createToken" aria-label="Создать API-токен">${icon("plus")}</button></div><p class="annotation"><a class="text-link" href="/api/openapi.json" target="_blank">OpenAPI 3.1 ${icon("external")}</a></p>${o.items.map((e) => `<div class="setting-row"><div><h3>${esc(e.name)}</h3><p class="mono">${esc(e.token_prefix)}…</p><p>${e.revoked_at ? "Отозван" : e.expires_at ? `До ${esc(formatDate(e.expires_at))}` : "Без срока действия"}</p></div>${e.revoked_at ? '<span class="badge">Отозван</span>' : `<button class="icon-btn" data-action="revokeToken" data-value="${esc(e.id)}" aria-label="Отозвать токен">${icon("trash")}</button>`}</div>`).join("") || '<p class="annotation">Активных токенов пока нет.</p>'}<button class="btn wide mt" data-action="createToken">${icon("plus")}Создать токен</button></section><section class="card card-pad"><h2>Ваши данные</h2><button class="btn wide mt" data-action="exportPersonal">${icon("download")}Экспорт личных данных</button><button class="btn danger wide mt-sm" data-action="deleteAccount">${icon("trash")}Удалить аккаунт</button></section></div></div>`;
}
