import { setCsrf } from "./api.js?v=130";
import { icon } from "./icons.js?v=115";
import { esc } from "./ui.js?v=116";
import { bindOwner } from "./offline.js?v=124";
const p = () =>
  '<a class="brand" href="/login"><div>StudPulse<div class="brand-sub">твой учебный ритм</div></div></a>';
let a = null,
  d = false;
async function w(e, a) {
  e.state.barsReauth = false;
  setCsrf(a.csrf);
  const t = await e.api("/session?settings=1");
  e.state.user = t.user;
  setCsrf(t.csrf);
  e.state.cacheOwner = await bindOwner(t.user);
  const s = t.settings ?? (await e.api("/settings"));
  e.state.settings = s.preferences;
  e.state.settingsRevision = s.revision;
  e.applyPreferences(s.preferences);
  e.toast(a.message || "Вход выполнен");
  const n = "/schedule";
  e.prepareOffline(n, true);
  await e.navigate(n, true);
}
export async function renderPage(e, t) {
  if (t.startsWith("/legal/")) {
    "#market-refunds" === location.hash &&
      (e.mounted = () => document.getElementById("market-refunds")?.scrollIntoView());
    return legal(e, t);
  }
  if ("/offline" === t) {
    const { mountOffline: a } = await import("./offline-shell.js?v=125");
    return (
      (e.mounted = () => {
        e.cleanup = a(document.querySelector("#main"));
      }),
      '<main id="main" class="legal"></main>'
    );
  }
  location.hash && history.replaceState({}, "", "/login");
  const s = async (t, s = {}) => {
    if (!d) {
      d = true;
      try {
        const n = await e.api(`/auth/bars/${t}`, {
          method: "POST",
          body: { ...s, ...(a ? { flowToken: a.flowToken } : {}) },
        });
        "authenticated" === n.stage
          ? ((a = null), await w(e, n))
          : ((a = { ...n, resendUntil: Date.now() + 1e3 * (n.resendAfter || 0) }), await e.refresh());
        return n;
      } catch (t) {
        a &&
          (410 === t.status || ["BARS_LOGIN_REQUIRED", "BARS_LOGIN_EXPIRED"].includes(t.code)) &&
          ((a = null), await e.refresh());
        throw t;
      } finally {
        d = false;
      }
    }
  };
  let n;
  if (
    ((e.actions["form:barsLogin"] = async (a, t) => {
      const n = a.get("password");
      (await s("login", {
        login: a.get("login"),
        password: n,
        remember: "on" === a.get("remember"),
        forceBars: true === e.state.barsReauth,
      })) && (t.elements.password.value = "");
    }),
    (e.actions["form:barsCode"] = async (e, a) => {
      const t = e.get("code");
      (await s("code", { code: t })) && (a.elements.code.value = "");
    }),
    (e.actions.barsSendCode = async () => {
      const t = document.querySelector("#bars-provider")?.value || a?.provider,
        n = await s("send-code", { provider: t });
      n?.codeSent && e.toast(`Код отправлен: ${n.providerName}`);
    }),
    (e.actions["form:barsProfile"] = async (e) => s("profile", { studentId: e.get("studentId") })),
    (e.actions.barsRestart = async () => {
      d ||
        (a &&
          (await e
            .api("/auth/bars/cancel", { method: "POST", body: { flowToken: a.flowToken } })
            .catch(() => {})),
        (a = null),
        await e.refresh());
    }),
    e.state.user && !e.state.barsReauth)
  )
    n = `<p class="mb">Вы вошли как ${esc(e.state.user.displayName)}.</p><a class="btn primary wide" href="/schedule">В моё пространство ${icon("arrow")}</a><button class="btn wide mt" data-action="logout">Сменить аккаунт</button>`;
  else if ("two_factor" === a?.stage) {
    const t = a.providerName,
      s = t ? `Код из ${t}` : "Код подтверждения";
    n = `<div class="form-grid">${a.codeSent && t ? `<p role="status">Код отправлен ${"2" === a.provider ? "во" : "в"} <strong>${esc(t)}</strong>. Введите его ниже.</p>` : ""}${a.sendError ? `<div class="notice amber" role="alert"><span>${esc(a.sendError)}</span></div>` : ""}<form data-form="barsCode" class="form-grid"><label class="field">${esc(s)}<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" minlength="4" maxlength="12" enterkeyhint="done" aria-label="${esc(s)}" autofocus required></label><button class="btn primary wide" type="submit">Войти ${icon("arrow")}</button></form>${a.providers.length > 1 ? `<label class="field">Способ получения кода<select id="bars-provider">${a.providers.map((e) => `<option value="${esc(e.id)}" ${e.id === a.provider ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select></label>` : ""}${a.provider ? `<button id="bars-send-code" class="btn wide" data-action="barsSendCode">${a.codeSent ? "Отправить код ещё раз" : "Повторить отправку кода"}</button>` : ""}<button class="btn wide" data-action="barsRestart">Другой логин</button></div>`;
    e.onInput = (e) => {
      "code" === e.target.name && (e.target.value = e.target.value.replace(/\D/g, "").slice(0, 12));
    };
    e.mounted = () => {
      document.querySelector('input[name="code"]')?.focus({ preventScroll: true });
      const t = document.querySelector("#bars-send-code");
      if (!t) return;
      const s = a.codeSent ? "Отправить код ещё раз" : "Повторить отправку кода",
        n = a.resendUntil,
        r = () => {
          const e = Math.max(0, Math.ceil((n - Date.now()) / 1e3));
          t.disabled = e > 0 || d;
          t.textContent = e > 0 ? `Повторная отправка через ${e} с` : s;
        };
      r();
      const o = setInterval(r, 1e3);
      e.cleanup = () => clearInterval(o);
    };
  } else
    n =
      "profiles" === a?.stage
        ? `<form data-form="barsProfile" class="form-grid"><label class="field">Профиль студента<select name="studentId" required>${a.profiles.map((e) => `<option value="${esc(e.id)}">${esc(e.name)} · ${esc(e.group)}${e.status ? ` · ${esc(e.status)}` : ""}</option>`).join("")}</select></label><button class="btn primary wide" type="submit">Войти ${icon("arrow")}</button><button type="button" class="btn wide" data-action="barsRestart">Другой логин</button></form>`
        : `<form data-form="barsLogin" class="form-grid"><label class="field">Логин<input name="login" type="text" autocomplete="username" maxlength="100" autocapitalize="none" spellcheck="false" required></label><label class="field">Пароль<input name="password" type="password" autocomplete="current-password" maxlength="1024" required></label><label><input name="remember" type="checkbox" checked> Запомнить это устройство</label><button class="btn primary wide" type="submit">Войти ${icon("arrow")}</button></form>`;
  return `<div class="login-layout"><section class="login-story">${p()}<div class="login-copy"><h1>Учёба.<br>В твоём<br><span>ритме.</span></h1><p>Расписание, задания и конспекты — в одном спокойном пространстве. Чтобы оставалось время на жизнь.</p><div class="login-pills"><span>${icon("schedule")}Расписание</span><span>${icon("homework")}Задания группы</span><span>${icon("library")}Материалы</span></div></div><div class="orbit" aria-hidden="true"></div></section><main id="main" class="login-panel"><div class="login-form">${p()}<h2>studpulse</h2><p class="muted">Ваше учебное пространство рядом.</p>${n}</div></main></div>`;
}
function legal(e, a) {
  const t = a.endsWith("privacy"),
    s = t
      ? "<p>В каталоге видны ФИО, учебная группа, аватар, объявления и отзывы. Последняя активность видна, если пользователь разрешил её показ. Телефон, Telegram и данные СБП хранятся зашифрованными. Другой участник может открыть только сведения, которыми с ним поделились в конкретном заказе.</p>\n           <p>Номер карты можно передать в зашифрованном разделе заказа. В профиле он не хранится. Доступ к переданным сведениям можно отозвать, а контакты можно удалить в настройках. Чеки и другие приложения доступны участникам, а при рассмотрении спора — уполномоченной администрации. Перед загрузкой закройте лишние персональные данные и номера счетов.</p>\n           <p>Переписка и материалы заказа сохраняются для его исполнения, рассмотрения обращений и в пределах обязательных сроков хранения. При удалении аккаунта контакты и доступ к переданным реквизитам удаляются. Сведения, которые необходимо хранить по закону или для рассмотрения требований, сохраняются на допустимый срок.</p>"
      : '<p>СтудМаркет — информационная площадка. Пользователи сами согласовывают работу, её цену, сроки и порядок расчётов. StudPulse не принимает, не хранит и не резервирует деньги, не подтверждает банковские операции и не взимает комиссию за заказ. Возможные комиссии перевода зависят от банка.</p>\n           <p>Соблюдайте законодательство, правила МЭИ, академическую добросовестность и права на публикуемые материалы.</p>\n           <h3 id="market-refunds">Возвраты и споры</h3>\n           <p>Отметки в заказе фиксируют заявления участников. Чек или скриншот не подтверждает поступление денег. Проверяйте получателя и сумму в банковском приложении. Не сообщайте пароли, PIN, CVV и коды банка.</p>\n           <p>Заказчику даётся 24 часа после передачи результата для его проверки. По истечении этого срока может завершиться только этап проверки работы. Стороны сами согласовывают возврат, исполнитель перечисляет его напрямую, заказчик отмечает получение.</p>\n           <p>В поддержку можно обратиться в течение 48 часов после завершения работы. Администрация может изучить материалы спора и помочь договориться. StudPulse не может отменить банковский перевод или гарантировать возврат. Права участников и обязательная ответственность площадки, установленные законом, сохраняются.</p>';
  return `<main id="main" class="legal">${p()}<h1>${t ? "Конфиденциальность" : "Правила использования"}</h1>\n        ${t ? "<p>Логин, пароль и код подтверждения передаются в БАРС МЭИ для входа. Для повторного входа сохраняется защищённый хеш пароля. Cookies сессии БАРС хранятся на сервере в зашифрованном виде.</p>\n       <p>Почта МЭИ подключается при обычном входе через БАРС. Пароль ОСЭП хранится зашифрованным до 30 дней для доступа к ящику в текущей сессии. StudPulse шифрует сохранённые письма, черновики и их вложения. Отзыв устройства прекращает доступ этой сессии. Web Push может показать отправителя, тему письма и учебные события на экране устройства. Это можно выключить в настройках уведомлений.</p>\n       <p>В групповом рейтинге подтверждённые одногруппники видят средний балл, место и оценки за текущий семестр.</p>\n       <p>В аккаунте сохраняются имя и группа из профиля БАРС, настройки, синхронизированные тетради и добавленные материалы. В настройках доступны экспорт данных, отзыв устройств и удаление аккаунта.</p>" : "<p>Используйте свою учётную запись МЭИ. Публикуйте материалы, которыми вправе делиться, и уважайте личные данные других студентов.</p>\n       <p>Данные университета отображаются по ответам БАРС. При истечении университетской сессии потребуется повторный вход.</p>"}\n        <h2>СтудМаркет</h2>${s}<a class="btn mt" href="${e.state.user ? "/schedule" : "/login"}">${icon("left")}Вернуться в StudPulse</a></main>`;
}
