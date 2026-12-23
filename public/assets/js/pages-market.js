import { esc } from "./ui.js?v=116";
import { icon } from "./icons.js?v=115";
import { endpoint } from "./api.js?v=130";
const labels = {
    task: "Задание",
    service: "Услуга",
    pending: "На модерации",
    open: "Опубликовано",
    closed: "Скрыто",
    assigned: "Исполнитель выбран",
    rejected: "Отклонено",
    choosing: "Ожидает выбора исполнителя",
    awaiting_acceptance: "Ожидает принятия",
    negotiating: "Согласование условий",
    in_progress: "В работе",
    submitted: "На проверке",
    revision: "На доработке",
    disputed: "Открыт спор",
    completed: "Завершён",
    cancelled: "Отменён",
    archived: "Архивный заказ",
    active: "Отправлен",
    withdrawn: "Отозван",
    selected: "Выбрали вас",
    owner: "Владелец",
    admin: "Администратор",
    moderator: "Модератор",
    student: "Студент",
    hidden: "Скрыто",
  },
  actions = {
    cancel: "Отменить заказ",
    accept: "Принять заказ",
    result: "Передать результат",
    complete: "Подтвердить выполнение",
    revision: "На доработку",
    dispute: "Открыть спор",
    extend: "Предложить продление",
    agree: "Принять продление",
    reject: "Отклонить продление",
    review: "Оставить отзыв",
    support: "Обратиться в поддержку",
    decline: "Отказаться от заказа",
  },
  events = {
    result: "Результат",
    revision: "Доработка",
    dispute: "Открыт спор",
    support: "Обращение в поддержку",
    resolve: "Решение администрации",
    admin: "Лично от администрации",
    proposeTerms: "Условия оплаты",
    acceptTerms: "Условия оплаты",
    contact_share: "Реквизиты и контакты",
    sent: "Отметка о переводе",
    received: "Получение перевода",
    proposeRefund: "Предложение возврата",
    acceptRefund: "Согласование возврата",
    withdrawMark: "Ошибка в отметке об отправке",
    paymentProblem: "Спор по расчётам",
    resolvePayment: "Решение по расчётам",
    refundSent: "Отметка о возврате",
    refundReceived: "Получение возврата",
    startWork: "В работе",
    complete: "Работа завершена",
  },
  sections = {
    catalog: ["grid", "Каталог"],
    mine: ["book", "Мои объявления"],
    orders: ["market", "Мои заказы"],
    messages: ["inbox", "Сообщения"],
    favorites: ["heart", "Избранное"],
    settings: ["settings", "Настройки"],
  },
  url = (e = {}, t = "/market") =>
    t + "?" + new URLSearchParams(Object.entries(e).filter(([, e]) => null != e && "" !== e)),
  link = (t, a, n = "btn") => `<a class="${n}" href="${esc(t)}">${a}</a>`,
  btn = (t, a, n = "", s = "", i = "") =>
    `<button type="button" class="btn ${s}" data-action="${t}" data-id="${esc(n)}" ${i}>${a}</button>`,
  submit = (e) => `<button type="submit" class="btn primary">${e}</button>`,
  box = (e, t = "") => `<section class="card card-pad stack ${t}">${e}</section>`,
  empty = (e, t = "", a = "inbox") => box(`${icon(a)}<h3>${e}</h3><p class="muted">${t}</p>`, "mk-empty"),
  line = (e, t) => `<div class="mk-line"><span>${e}</span><strong>${t}</strong></div>`,
  option = (t, a, n) => `<option value="${esc(t)}" ${t === n ? "selected" : ""}>${esc(a)}</option>`,
  text = (t, a, n = "", s = "required") => `<label>${a}<input name="${t}" value="${esc(n)}" ${s}></label>`,
  comment = (t = "Комментарий", a = true, n = "", s = "comment") =>
    `<label>${t}<textarea rows="4" name="${s}" maxlength="${"description" === s ? 8e3 : 4e3}" ${a ? "required" : ""}>${esc(n)}</textarea></label>`,
  filesInput = `<label class="mk-upload">${icon("attachment")}<span>Прикрепить файлы</span><input type="file" aria-label="Прикрепить файлы" name="files[]" multiple accept=".jpg,.jpeg,.png,.webp,.pdf,.docx,.xlsx,.pptx,.dwg,.dxf,.step,.stp"></label><small class="mk-progress" role="status"></small>`,
  money = (e) => {
    const t = BigInt(e || 0),
      a = t < 0n ? -t : t;
    return (
      (t < 0n ? "−" : "") +
      (a / 100n).toLocaleString("ru-RU") +
      (a % 100n ? "," + String(a % 100n).padStart(2, "0") : "") +
      " ₽"
    );
  },
  decimal = (e) => `${BigInt(e) / 100n}.${String(BigInt(e) % 100n).padStart(2, "0")}`,
  stamp = (e) => Date.parse(e?.replace(" ", "T").slice(0, 19) + "Z"),
  date = (e) =>
    e
      ? new Date(stamp(e)).toLocaleString("ru-RU", {
          timeZone: "Europe/Moscow",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—",
  editDate = (e) => (e ? new Date(stamp(e) + 108e5).toISOString().slice(0, 16) : ""),
  countdown = (e) => {
    let t = Math.ceil((stamp(e) - Date.now()) / 6e4);
    return t <= 0
      ? "Срок истёк"
      : `Осталось ${t >= 1440 ? Math.floor(t / 1440) + " д. " : ""}${Math.floor(t / 60) % 24} ч. ${t % 60} мин.`;
  },
  tag = (t) =>
    `<span class="mk-tag ${["completed", "open"].includes(t) ? "ok" : ""}">${esc(labels[t] || t)}</span>`,
  person = (t) =>
    t
      ? link(
          url({ profile: t.id }),
          `${t.avatar ? `<img alt="" src="${endpoint("/market/avatars/" + t.id)}">` : `<i>${esc(t.name?.[0])}</i>`}<span>${esc(t.name)}${t.group ? `<small>${esc(t.group)}</small>` : ""}</span>`,
          "mk-person",
        )
      : "",
  attachments = (t) =>
    (t || [])
      .map((t) => {
        const a = endpoint("/market/files/" + t.id);
        return `<div class="mk-file">${t.mime_type.startsWith("image/") ? `<a target="_blank" rel="noopener" href="${esc(a)}?preview=1"><img alt="${esc(t.original_name)}" loading="lazy" src="${esc(a)}?preview=1"></a>` : `<a href="${esc(a)}" download>${icon("download")}${esc(t.original_name)}</a>`}</div>`;
      })
      .join(""),
  heart = (e, t = "listing") =>
    btn(
      "mkHeart",
      icon("heart"),
      e.id,
      "mk-heart " + (e.favorite ? "saved" : ""),
      `data-kind="${t}" aria-pressed="${!!e.favorite}" aria-label="${e.favorite ? "Убрать из избранного" : "В избранное"}"`,
    ),
  totals = (e) => `<div class="mk-total">${line("Стоимость заказа", money(e.price))}</div>`,
  loader = () => {
    if (document.getElementById("market-styles")) return;
    const e = document.createElement("link");
    e.id = "market-styles";
    e.rel = "stylesheet";
    e.href = "/assets/css/market.css?v=11";
    return new Promise((t) => {
      e.onload = e.onerror = t;
      document.head.append(e);
    });
  };
function transport(e, t) {
  const a = new WeakMap();
  async function n(e) {
    for (let a = 0; ; a++)
      try {
        return await e();
      } catch (e) {
        if (
          t.aborted ||
          a >= 3 ||
          !(0 === e.status || e.status >= 500 || "IDEMPOTENCY_IN_PROGRESS" === e.code)
        )
          throw e;
        await new Promise((e) => setTimeout(e, 600 * 2 ** a));
        t.throwIfAborted();
      }
  }
  return async (t, s = {}, i = "POST", r) => {
    const o = { ...s },
      l = r ? [...r.querySelectorAll('input[type="file"]')].flatMap((e) => [...e.files]) : [],
      d = JSON.stringify([t, i, o, l.map((e) => [e.name, e.size, e.lastModified])]);
    let c = a.get(r);
    c?.signature !== d && (c = { signature: d, key: crypto.randomUUID(), uploads: [] });
    r && a.set(r, c);
    const m = r?.querySelector(".mk-progress");
    if (l.length) {
      const { hashArchive: t, filePart: a } = await import("./upload-parts.js?v=13");
      if (l.length > 12) throw Error("До 12 вложений за раз.");
      for (const [s, i] of l.entries()) {
        if (i.size > 52428800) throw Error("Размер одного файла не должен превышать 50 МиБ.");
        m && (m.textContent = "Проверяем " + i.name);
        const r = (c.uploads[s] ??= { id: crypto.randomUUID() });
        r.sha256 ??= await t(i);
        let o = await n(() =>
            e.api("/market/uploads", {
              method: "POST",
              body: { batch: c.key, id: r.id, name: i.name, size: i.size, sha256: r.sha256 },
            }),
          ),
          d = o.receivedBytes,
          p = o.chunkBytes;
        if (!Number.isSafeInteger(d) || d < 0 || d > i.size || !Number.isSafeInteger(p) || p < 1)
          throw Error("Проверьте размер загрузки.");
        for (; d < i.size; ) {
          const t = Math.min(i.size, d + p),
            o = await a(i, d, t),
            u = await n(() =>
              e.api(`/market/uploads/${c.key}/${r.id}`, { ...o, method: "PUT", timeout: 18e4 }),
            );
          if (!Number.isSafeInteger(u.receivedBytes) || u.receivedBytes < t || u.receivedBytes > i.size)
            throw Error("Не удалось подтвердить часть файла.");
          d = u.receivedBytes;
          m && (m.textContent = `${s + 1}/${l.length} · ${Math.round((100 * d) / i.size)}%`);
        }
      }
      Object.assign(o, { uploadBatch: c.key, uploadCount: l.length });
    }
    const p = await n(() => e.api(t, { method: i, body: o, idempotencyKey: c.key, timeout: 9e4 }));
    r && a.delete(r);
    categoryCache = null;
    return p;
  };
}
let categoryCache;
async function marketHome(e, t, a, n) {
  const s = !a && categoryCache?.user === t && categoryCache.until > Date.now() ? categoryCache.items : null,
    i = n ? { ...n, include: "catalog" } : {};
  delete i.categories;
  s && (i.categories = "0");
  const r = await e(Object.keys(i).length ? url(i, "/home") : "/home");
  s
    ? (r.categories = s)
    : Array.isArray(r.categories) &&
      (categoryCache = { user: t, items: r.categories, until: Date.now() + 3e4 });
  return r;
}
const onboardingShown = new Set();
export async function renderPage(t) {
  const a = new AbortController(),
    n = a.signal;
  t.cleanup = () => a.abort();
  const s = Object.fromEntries(new URLSearchParams(location.search)),
    { order: i, listing: r, profile: o, chat: l } = s;
  if ([i, r, o, l].some((e) => e && !/^[a-f0-9-]{36}$/i.test(e))) throw Error("Неверная ссылка СтудМаркета.");
  const d = "/market/admin" === location.pathname,
    c = t.state.user.id,
    m = d ? "admin" : l ? "messages" : i ? "orders" : Object.hasOwn(sections, s.view) ? s.view : "catalog",
    p = (e) => t.api("/market" + e, { signal: n }),
    u = transport(t, n),
    g = !(
      r ||
      o ||
      i ||
      l ||
      ("catalog" !== m && (("mine" !== m && "favorites" !== m) || "other" === s.tab))
    ),
    k = { ...s, mine: "mine" === m ? "1" : "", favorites: "favorites" === m ? "1" : "" },
    [, h] = await Promise.all([loader(), marketHome(p, c, d, g ? k : null)]),
    v = h.catalog,
    $ = t.actions,
    b = t.navigate,
    y = (e, a) => (t.closeModal(), e && t.toast(e), a ? b(a) : t.refresh());
  function f(e, t) {
    $["form:" + e] = (e, a) => {
      const n = Object.fromEntries(e);
      delete n["files[]"];
      return t(n, a);
    };
  }
  function w(e, a, n, s) {
    t.modal(e, `<form class="stack mk-modal" data-form="mkDialog">${a}${submit(n)}</form>`);
    f("mkDialog", s);
  }
  const x = (e, t = "page") => {
      const a = Number(s[t] || 1),
        n = (e) => url({ ...s, [t]: e }, location.pathname);
      return a > 1 || e.nextPage
        ? `<nav class="mk-row">${a > 1 ? link(n(a - 1), "← Назад") : ""}${e.nextPage ? link(n(e.nextPage), "Далее →") : ""}</nav>`
        : "";
    },
    _ = (e, t) => option("", t, e) + h.categories.map((t) => option(t.id, t.name, e)).join(""),
    j = `<header class="mk-head"><div><h1>СтудМаркет</h1></div>\n        <div class="mk-row">${"student" !== h.role ? link(d ? "/market" : "/market/admin", icon("shield") + (d ? "Мой маркет" : "Управление")) : ""}\n        ${d || h.blocked ? "" : btn("mkCreate", icon("plus") + "Объявление", "", "primary")}</div></header>\n        <nav class="mk-nav" aria-label="СтудМаркет">${Object.entries(
      sections,
    )
      .map(([e, [t, a]]) =>
        link(
          "catalog" === e ? "/market" : url({ view: e }),
          icon(t) + a + ("messages" === e && h.unread ? `<b>${h.unread}</b>` : ""),
          m === e ? "active" : "",
        ),
      )
      .join(
        "",
      )}</nav>\n        ${h.blocked ? box("Новые сделки приостановлены. Вы можете завершать текущие заказы и обращаться за возвратом.") : ""}`;
  function S(e, t = {}) {
    const a = "task" === e;
    w(
      t.id ? "Изменение объявления" : a ? "Новое задание" : "Новая услуга",
      `\n            ${text("title", "Название", t.title, 'maxlength="180" required')}\n            <div class="mk-pair"><label>Категория<select name="category" required>${_(t.category_id, "Выберите категорию")}${option("other", "Предложить новую")}</select></label>\n            ${text("subject", "Предмет", t.subject, 'maxlength="120" required')}</div>\n            <label hidden id="mk-category">Новая категория<input name="proposal" maxlength="80"></label>\n            ${comment("Описание", true, t.description, "description")}\n            <div class="mk-pair">${text("price", "Стоимость, ₽", t.price ? decimal(t.price) : "", 'inputmode="decimal" placeholder="1 – 100 000" required')}\n            ${a ? text("dueAt", "Срок по Москве", editDate(t.due_at), 'type="datetime-local" required') : text("durationDays", "Срок, дней", t.duration_days || 1, 'type="number" min="1" max="365" required')}</div>\n            ${a ? `<label>Исполнитель<select name="assignment">${option("manual", "Выберу из откликов", t.assignment)}${option("first", "Первый, кто примет задание", t.assignment)}</select></label>` : ""}\n            ${t.files?.length ? '<label><input type="checkbox" name="removeFiles" value="1"> Убрать все прежние файлы</label>' : ""}\n            ${filesInput}<small>Фото увидят студенты в каталоге. Документы доступны исполнителю после принятия заказа. До 12 файлов по 50 МиБ.</small>\n            <small>Изменения проходят проверку. При правке задания прежние отклики закрываются.</small>`,
      "На модерацию",
      async (a, n) => {
        "other" === a.category && (a.category = "");
        a.dueAt && (a.dueAt += ":00+03:00");
        const s = await u(
          "/market/listings" + (t.id ? "/" + t.id : ""),
          { ...a, kind: e, revision: t.revision },
          t.id ? "PATCH" : "POST",
          n,
        );
        return y("Объявление на модерации", url({ listing: s.id, view: "mine" }));
      },
    );
    const n = document.querySelector('.mk-modal select[name="category"]');
    n.onchange = () => {
      const e = document.getElementById("mk-category");
      e.hidden = "other" !== n.value;
      e.querySelector("input").required = !e.hidden;
    };
  }
  $.mkHeart = async (e) => {
    const a = "true" !== e.getAttribute("aria-pressed");
    if (
      (await u("/market/favorites/" + e.dataset.id, { kind: e.dataset.kind, save: a }, "PUT", e),
      e.classList.toggle("saved", a),
      e.setAttribute("aria-pressed", String(a)),
      e.setAttribute("aria-label", a ? "Убрать из избранного" : "В избранное"),
      "favorites" === m && !a)
    )
      return t.refresh();
  };
  $.mkReport = (e) =>
    w("Пожаловаться", comment("Причина", true, "", "reason"), "Отправить", async (a) => {
      const n = e.dataset.id;
      "review" === e.dataset.kind
        ? await u("/market/reviews/" + n + "/report", a)
        : await u("/market/reports/" + n, { kind: e.dataset.kind || "listing", ...a });
      t.closeModal();
      t.toast("Жалоба отправлена");
    });
  $.mkCreate = () =>
    h.profileReady
      ? t.modal(
          "Что хотите разместить?",
          `<div class="stack">${btn("mkType", icon("search") + "Задание · ищу исполнителя", "task")}${btn("mkType", icon("book") + "Услугу · предлагаю помощь", "service")}</div>`,
        )
      : q(true);
  $.mkType = (e) => S(e.dataset.id);
  const C = (t) =>
      `<article class="card mk-tile ${t.kind}">${heart(t)}\n        <a class="mk-card-link" href="${esc(url({ listing: t.id, view: m }))}">\n        ${t.cover ? `<img class="mk-cover" loading="lazy" alt="" src="${endpoint("/market/files/" + t.cover)}?preview=1">` : ""}\n        <div class="mk-kicker">${icon("task" === t.kind ? "flag" : "book")}${labels[t.kind]}<span>${esc(t.category)}</span></div>\n        <h3>${esc(t.title)}</h3><small>${esc(t.subject)}</small>\n        <div class="mk-meta"><strong>${money(t.price)}</strong><small>${icon("clock")}${t.due_at ? date(t.due_at) : t.duration_days + " дн."}</small></div></a>\n        <footer>${t.owner_user_id === c ? tag(t.state) + ("task" === t.kind ? `<small>Откликов · ${t.responses}</small>` : "") : link(url({ profile: t.owner_user_id }), esc(t.owner_name), "mk-owner") + (t.rating ? `<small>★ ${t.rating}</small>` : "")}</footer></article>`,
    P = (e, t) =>
      e.items.length
        ? `<div class="mk-grid">${e.items.map(C).join("")}</div>${x(e, t)}`
        : empty("Объявлений нет", "Попробуйте другие условия поиска или создайте объявление.", "search"),
    T = (e, t, a = false) =>
      `<label class="mk-check"><input type="checkbox" name="${e}" ${a ? "checked" : ""}> <span>${t}</span></label>`;
  function E() {
    const e = document.querySelector("#modal");
    e?.addEventListener(
      "close",
      () => {
        e.querySelectorAll(".mk-secret").forEach((e) => e.replaceChildren());
        delete $.mkCopyContact;
      },
      { once: true },
    );
  }
  async function q(e = false) {
    const t = await p("/settings?details=1"),
      a = t.contacts || {};
    w(
      e ? "Настройте профиль СтудМаркета" : "Контакты и приватность",
      `<div class="mk-secret stack">\n            ${person(t.person)}<p>ФИО и группа взяты из БАРС. Данные увидит только участник заказа, если вы сами поделитесь ими.</p>\n            ${text("phone", "Контактный телефон", a.phone, 'type="tel" maxlength="35" placeholder="+7 900 000-00-00" autocomplete="off" required')}\n            <small>Номер обязателен. StudPulse не проверяет его по SMS.</small>\n            ${text("telegram", "Telegram по желанию", a.telegram ? "@" + a.telegram : "", 'placeholder="@username" maxlength="100" autocomplete="off"')}\n            <details ${a.bank || a.sbpPhone || a.useContactPhone ? "open" : ""}><summary>СБП по желанию</summary><div class="stack">\n            ${text("bank", "Название банка", a.bank, 'maxlength="80" autocomplete="off"')}\n            ${text("sbpPhone", "Отдельный телефон для СБП", a.sbpPhone, 'type="tel" maxlength="35" autocomplete="off"')}\n            ${T("useContactPhone", "Использовать контактный телефон для СБП", !!a.useContactPhone)}\n            <small>Номер карты можно передать отдельно в конкретном заказе.</small></div></details>\n            </div>`,
      "Сохранить профиль",
      async (e, t) => (
        (e.useContactPhone = "on" === e.useContactPhone),
        await u("/market/settings", e, "PUT", t),
        y("Профиль сохранён")
      ),
    );
    E();
    document.querySelectorAll("#modal input[type=tel]").forEach((e) => {
      const t = () => {
        const t = e.value.trim(),
          a = t.replace(/[^0-9]/g, "");
        /^(?:[+]7|[78])[0-9 ().-]*$/.test(t) &&
          11 === a.length &&
          (e.value = "+7 " + a.slice(1, 4) + " " + a.slice(4, 7) + "-" + a.slice(7, 9) + "-" + a.slice(9));
      };
      e.addEventListener("blur", t);
      t();
    });
  }
  const O = {
      prepay: "Полная предоплата",
      after: "Оплата после выполнения",
      partial: "Частичная предоплата",
      cash: "Наличными при встрече",
      custom: "Индивидуальный порядок",
    },
    R = { sbp: "СБП", card: "Перевод по номеру карты", cash: "Наличные", other: "По договорённости" },
    I = {
      unagreed: "Условия не согласованы",
      awaiting: "Ожидается перевод",
      sent: "Заказчик сообщил о переводе",
      partial: "Частичная оплата подтверждена исполнителем",
      confirmed: "Получение полной суммы подтверждено исполнителем",
      contested: "Открыт спор по расчётам",
      refund_agreed: "Возврат согласован",
      returned: "Получение возврата подтверждено заказчиком",
    },
    M = {
      sent: "Отмечена отправка",
      disputed: "Отметка оспаривается",
      confirmed: "Получено",
      voided: "Отметка аннулирована",
    },
    A = { advance: "Предоплата", final: "Расчёт", refund: "Возврат" },
    L = {
      proposeTerms: "Предложить условия",
      acceptTerms: "Согласовать условия",
      startWork: "Начать работу",
      sent: "Я перевёл деньги",
      received: "Подтвердить получение",
      paymentProblem: "Сообщить о проблеме",
      withdrawMark: "Отметка об отправке ошибочна",
      proposeRefund: "Предложить возврат",
      acceptRefund: "Согласовать возврат",
      refundSent: "Я отправил возврат",
      refundReceived: "Подтвердить возврат",
    },
    D = (t, a, n = "", s = "", i = {}) =>
      btn(
        "mkAdmin",
        esc(t),
        n,
        "",
        `data-command="${a}" data-value="${esc(s)}" data-revision="${i.revision || 0}" data-version="${i.version || 0}"`,
      );
  return (
    ($.mkAdmin = (e) => {
      const { id: t, command: a, value: n, revision: s, version: i } = e.dataset;
      let r = [
        "reject",
        "hide",
        "resolve",
        "resolvePayment",
        "supportClose",
        "message",
        "block",
        "settlementNote",
        "closeReport",
      ].includes(a)
        ? comment("message" === a ? "Личное сообщение" : "Причина", true, "", "reason")
        : "";
      "resolvePayment" === a &&
        "void" === n &&
        (r =
          "<p>Следующая отметка станет доступна по условиям заказа. Используйте это решение, если отправка была отмечена ошибочно.</p>" +
          r);
      ["rename", "category"].includes(a) && (r = text("value", "Категория", n, 'maxlength="80" required'));
      "merge" === a &&
        (r = `<label>Перенести объявления в<select name="value">${h.categories
          .filter((e) => e.id !== t)
          .map((e) => option(e.id, e.name))
          .join("")}</select></label>`);
      "role" === a &&
        (r = `<label>Полномочия<select name="value">${["student", "moderator", "admin"].map((e) => option(e, labels[e], n)).join("")}</select></label>`);
      w(
        e.textContent,
        r || "<p>Подтвердите изменение.</p>",
        "Подтвердить",
        async (e, r) => (
          await u(
            "/market/admin",
            { id: t, action: a, value: n, revision: +s, version: +i, ...e },
            "POST",
            r,
          ),
          y(
            "Изменения сохранены",
            ["resolve", "resolvePayment", "supportClose"].includes(a) ? "/market/admin?tab=disputes" : null,
          )
        ),
      );
    }),
    (t.onChange = ({ target: e }) => {
      const t = e.closest(".mk-upload");
      t &&
        e.files &&
        (t.querySelector("span").textContent = e.files.length
          ? "Выбрано файлов · " + e.files.length
          : "Прикрепить файлы");
    }),
    h.profileReady ||
      d ||
      onboardingShown.has(c) ||
      (t.mounted = () => (onboardingShown.add(c), q(true).catch((e) => t.toast(e.message, true)))),
    `<div class="mk">${j}${await (d
      ? (async function () {
          if ("student" === h.role) throw Error("Нет доступа к управлению.");
          const t = "owner" === h.role,
            a = "moderator" === h.role,
            n = {
              queue: "На проверке",
              listings: "Объявления",
              categories: "Категории",
              reviews: "Отзывы",
              reports: "Жалобы",
            };
          a ||
            Object.assign(n, {
              stats: "Статистика",
              users: "Пользователи и роли",
              orders: "Заказы",
              disputes: "Споры",
              audit: "Аудит",
            });
          const i = Object.hasOwn(n, s.tab) ? s.tab : "queue",
            r = (e) => url(e, "/market/admin"),
            o = await p(url({ ...s, tab: i }, "/admin")),
            l = `<div class="mk-line"><h2>Управление</h2>${tag(h.role)}</div><div class="mk-row">${Object.entries(
              n,
            )
              .map(([e, t]) => link(r({ tab: e }), t, "btn " + (i === e ? "primary" : "")))
              .join("")}</div>`;
          if ("stats" === i) {
            f("mkPeriod", (e) => b(r({ tab: i, period: "custom", ...e })));
            const t = {
              orders_count: "Заказы",
              active_count: "Активные",
              completed: "Завершено",
              cancelled: "Отменено",
              disputes: "Споры",
              unconfirmed: "Отправлено без подтверждения",
              users_active: "Активные пользователи",
              declared: "Заявленная стоимость заказов",
              marked: "Сумма получения по отметкам участников",
            };
            return (
              l +
              box(
                `<div class="mk-row">${[
                  ["day", "Сегодня"],
                  ["week", "7 дней"],
                  ["month", "30 дней"],
                  ["all", "Всё время"],
                ]
                  .map(([e, t]) =>
                    link(r({ tab: i, period: e }), t, "btn " + (e === (s.period || "all") ? "primary" : "")),
                  )
                  .join(
                    "",
                  )}</div>\n                <form class="mk-row" data-form="mkPeriod">${text("from", "С", s.from, 'type="date" required')}${text("to", "По", s.to, 'type="date" required')}${submit("Показать")}</form>`,
              ) +
              `<div class="mk-grid">${Object.entries(t)
                .map(([t, a]) =>
                  box(
                    `<small>${a}</small><h2>${["declared", "marked"].includes(t) ? money(o[t]) : esc(o[t])}</h2>`,
                  ),
                )
                .join("")}</div>` +
              box(
                "<h3>Популярные категории</h3>" +
                  o.categories.map((t) => line(esc(t.category), esc(t.orders_count))).join(""),
              )
            );
          }
          f("mkUser", (e) => b(r({ tab: i, ...e })));
          const d =
              "categories" !== i || a
                ? "users" === i
                  ? `<form class="mk-row" data-form="mkUser">${text("q", "ФИО или ID", s.q, "")}${submit("Найти")}</form>`
                  : ""
                : D("Добавить категорию", "category"),
            c = o.items.map((n) => {
              const { id: s, state: r } = n;
              switch (i) {
                case "queue":
                case "listings":
                  return (
                    line(link(url({ listing: s }), esc(n.title), "text-link"), tag(r)) +
                    line(esc(n.category), money(n.price)) +
                    `<div class="mk-row">${"pending" === r ? ("open" === n.category_state ? D("Опубликовать", "publish", s, "", n) : "Нужно утвердить категорию") + D("Отклонить", "reject", s, "", n) : "open" === r ? D("Скрыть", "hide", s, "", n) : ""}</div>`
                  );
                case "categories":
                  return (
                    line(esc(n.name), tag(r)) +
                    (a
                      ? ""
                      : `<div class="mk-row">${D("open" === r ? "Скрыть" : "Утвердить", "categoryState", s, "open" === r ? "hidden" : "open")}${D("Переименовать", "rename", s, n.name)}${D("Объединить", "merge", s)}</div>`)
                  );
                case "users":
                  return (
                    line(esc(n.display_name), tag(n.role)) +
                    `<small>${esc(s)} · ${n.blocked ? "Заблокирован" : "Активен"}</small><div class="mk-row">\n                        ${"owner" !== n.role ? D(n.blocked ? "Разблокировать" : "Заблокировать", "block", s, n.blocked ? "0" : "1") + (t ? D("Изменить роль", "role", s, n.role) : "") : ""}\n                        </div>`
                  );
                case "reports":
                  return (
                    line(
                      n.reports_count >= 3 ? "Повторные жалобы · " + n.reports_count : "Жалоба",
                      date(n.created_at),
                    ) +
                    esc(n.reason) +
                    `<p>${"review" === n.kind ? esc(n.comment) : "listing" === n.kind ? link(url({ listing: n.target }), esc(n.title), "text-link") : "person" === n.kind ? link(url({ profile: n.target }), "Профиль", "text-link") : "Заказ № " + esc(n.target)}</p>` +
                    ("review" === n.kind && n.published ? D("Скрыть отзыв", "review", n.target, "0") : "") +
                    D("Закрыть жалобу", "closeReport", s)
                  );
                case "reviews":
                  return (
                    line(esc(n.name), "★".repeat(n.rating)) +
                    esc(n.comment) +
                    D(n.published ? "Скрыть" : "Опубликовать", "review", s, n.published ? "0" : "1")
                  );
                case "orders":
                case "disputes":
                  return (
                    line(esc(n.title), money(n.price)) +
                    `<small>№ ${s}</small>${tag(n.status)}` +
                    (n.support || n.payment_disputed || "disputed" === n.status
                      ? link(url({ order: s }), "Рассмотреть обращение")
                      : "")
                  );
                case "audit":
                  return (
                    (n.verified ? "" : '<strong class="mk-danger">Проверьте подпись записи</strong>') +
                    line(esc(n.action), date(n.created_at)) +
                    `<small>${esc(n.actor_user_id || "Система")} · ${esc(n.target)}</small><p>${esc(n.detail)}</p>`
                  );
                default:
                  return "";
              }
            });
          return (
            l +
            d +
            (false === o.intact
              ? box('<strong role="alert">Обнаружено нарушение непрерывности журнала аудита.</strong>')
              : "") +
            (c.length ? c.map((e) => box(e)).join("") : empty("Нет записей")) +
            x(o)
          );
        })()
      : r
        ? (async function () {
            const t = await p("/listings/" + r),
              a = t.owner_user_id === c,
              n = "task" === t.kind,
              s = t.quote,
              i = { revision: t.revision, quote: s.hash };
            $.mkEdit = () => S(t.kind, t);
            $.mkPublish = (e) => {
              const a = e.dataset.id,
                n = "delete" === a;
              w(
                e.textContent,
                "<p>Активные отклики будут закрыты. Условия оформленных заказов сохранятся.</p>",
                "Подтвердить",
                async () => (
                  await u(
                    "/market/listings/" + t.id + (n ? "" : "/publication"),
                    { action: a },
                    n ? "DELETE" : "POST",
                  ),
                  y("Объявление обновлено", url({ view: "mine" }))
                ),
              );
            };
            $.mkChoose = (e) =>
              w(
                "Выбрать исполнителя",
                person(
                  t.offers.items
                    .map((e) => ({ id: e.applicant_user_id, name: e.name, key: e.id }))
                    .find((t) => t.key === e.dataset.id),
                ) + totals(s),
                "Выбрать",
                async (t, a) => {
                  const n = await u("/market/responses/" + e.dataset.id + "/accept", {}, "POST", a);
                  return y("Исполнитель выбран", url({ order: n.id }));
                },
              );
            const o = n ? ("first" === t.assignment ? "Принять задание" : "Откликнуться") : "Заказать";
            $.mkBuy = () =>
              w(
                t.title,
                totals(s) +
                  (n && "manual" === t.assignment ? comment("Комментарий к отклику", false) : "") +
                  (n
                    ? "<small>Дождитесь оплаты и подтвердите начало работы в заказе.</small>"
                    : "<small>Чат откроется, когда исполнитель примет заказ.</small>"),
                o,
                async (e, a) => {
                  const s = await u(
                    "/market/listings/" + t.id + (n ? "/responses" : "/order"),
                    { ...e, ...i },
                    "POST",
                    a,
                  );
                  return y(
                    s.id ? "Заказ оформляется" : "Отклик отправлен",
                    url(s.id ? { order: s.id } : { view: "mine", tab: "other" }),
                  );
                },
              );
            const l = a
              ? ["assigned", "deleted"].includes(t.state)
                ? ""
                : btn("mkEdit", "Изменить") +
                  btn(
                    "mkPublish",
                    "open" === t.state ? "Скрыть" : "На модерацию",
                    "open" === t.state ? "close" : "publish",
                  ) +
                  btn("mkPublish", "Удалить", "delete", "mk-danger")
              : "open" === t.state
                ? btn("mkBuy", o, "", "primary") + btn("mkReport", "Пожаловаться", r)
                : "";
            return `<div class="mk-row">${link(url({ view: m }), icon("left") + sections[m][1])}${"student" !== h.role ? link("/market/admin", "К модерации") : ""}</div>\n        <div class="mk-split">${box(`${line(tag(t.kind), a ? tag(t.state) : heart(t))}\n            <h2>${esc(t.title)}</h2><small>${esc(t.category)} · ${esc(t.subject)}</small>${person(t.owner)}\n            <p class="mk-body">${esc(t.description)}</p><div class="mk-row">${attachments(t.files)}</div>${a && t.reason ? `<p>Модерация · ${esc(t.reason)}</p>` : ""}`)}\n            ${box(`<h2>${money(t.price)}</h2>${line("Срок", n ? date(t.due_at) + " МСК" : t.duration_days + " дн.")}\n            ${n ? line("Назначение", "first" === t.assignment ? "Первый исполнитель" : "Из откликов") : ""}${totals(s)}\n            <div class="mk-row">${l}</div>`)}</div>\n            ${t.offers?.items.length ? `<h2>Отклики</h2>${t.offers.items.map((t) => box(line(person({ id: t.applicant_user_id, name: t.name }), btn("mkChoose", "Выбрать", t.id, "primary")) + esc(t.comment))).join("")}${x(t.offers)}` : ""}`;
          })()
        : i || l
          ? (async function () {
              let a = await p("/orders/" + (i || l));
              const s = ![a.customer_user_id, a.performer_user_id].includes(c),
                r = "/market/orders/" + a.id,
                o = async () => {
                  const e = await p(r.slice(7));
                  if (n.aborted) return;
                  if (e.chat && !a.chat) return t.refresh();
                  const s = document.getElementById("mk-order-detail");
                  if (s && e.version !== a.version) {
                    const t = s.querySelector("details")?.open;
                    a = e;
                    s.innerHTML = d();
                    t && s.querySelector("details") && (s.querySelector("details").open = true);
                  }
                };
              $.mkOrder = (e) => {
                const t = e.dataset.id;
                let n = {
                  complete:
                    "<p>Подтверждение завершает проверку работы. Отметки о расчётах остаются отдельно.</p>",
                  accept: "<p>Подтвердите условия и срок заказа.</p>",
                  cancel: "<p>Заказ будет отменён. Доступ к переданным реквизитам закроется.</p>",
                  decline: comment("Причина отказа"),
                  extend: text(
                    "dueAt",
                    "Предложить срок по Москве",
                    editDate(a.due_at),
                    'type="datetime-local" required',
                  ),
                  agree: "<p>" + date(a.extension_at) + " МСК</p>",
                  reject: "<p>Сохранится прежний срок.</p>",
                  review:
                    `<label>Оценка<select name="rating">${[5, 4, 3, 2, 1].map((e) => option(e, "★".repeat(e))).join("")}</select></label>` +
                    comment(),
                  result: comment("Что сделано") + filesInput,
                  revision: comment("Что нужно доработать"),
                  dispute: comment("Причина спора") + filesInput,
                  support: comment("Опишите проблему") + filesInput,
                }[t];
                w(
                  actions[t],
                  n,
                  actions[t],
                  async (e, n) => (
                    e.dueAt && (e.dueAt += ":00+03:00"),
                    await u(r + "/action", { ...e, action: t, version: a.version }, "POST", n),
                    y("Заказ обновлён", url({ order: a.id }))
                  ),
                );
              };
              const closed = () => ["completed", "cancelled", "archived"].includes(a.status);
              if (!closed()) {
                const e = setInterval(() => {
                  if (closed()) return clearInterval(e);
                  if (document.hidden) return;
                  const clock = document.getElementById("mk-time");
                  if (clock) clock.textContent = countdown(a.review_at || a.due_at);
                }, 3e4);
                n.addEventListener("abort", () => clearInterval(e));
              }
              if (!a.chat && "awaiting_acceptance" === a.status) {
                let timer, loading = false;
                const checkOrder = async () => {
                  clearTimeout(timer);
                  if (n.aborted || document.hidden || !navigator.onLine || loading || a.status !== "awaiting_acceptance") return;
                  loading = true;
                  try {
                    await o();
                  } catch {
                    // При временной ошибке оставляем на экране последнюю версию.
                  } finally {
                    loading = false;
                    if (!n.aborted && !document.hidden && navigator.onLine && a.status === "awaiting_acceptance")
                      timer = setTimeout(checkOrder, 12000);
                  }
                };
                timer = setTimeout(checkOrder, 12000);
                document.addEventListener("visibilitychange", checkOrder, { signal: n });
                window.addEventListener("online", checkOrder, { signal: n });
                n.addEventListener("abort", () => clearTimeout(timer), { once: true });
              }
              function d() {
                const n = !closed(),
                  i = a.review_at || a.due_at;
                return box(
                  `<small>Заказ № ${a.id.slice(0, 8)}</small><h2>${esc(a.title)}</h2>\n            <div class="mk-row">${tag(a.status)}</div>\n            ${line(a.review_at ? "Проверка до" : "Выполнить до", date(i) + " МСК")}\n            ${n ? `<small id="mk-time">${countdown(i)}</small>` : ""}\n            ${a.extension_at ? line("Предложен срок", date(a.extension_at)) : ""}\n            ${a.warranty_until ? line("Обращения в поддержку до", date(a.warranty_until)) : ""}\n            ${line("Заказчик", person(a.buyer))}${a.seller ? line("Исполнитель", person(a.seller)) : ""}\n            <details><summary>Условия · ${money(a.price)}</summary><div class="stack"><small>${esc(a.category)} · ${esc(a.subject)}</small>\n            <p class="mk-body">${esc(a.description)}</p>${attachments(a.files)}${totals(a)}</div></details>\n            ${"choosing" === a.status ? link(url({ listing: a.listing_id, view: "mine" }), "Открыть отклики") : ""}\n            ${"service" !== a.kind || n || s || a.customer_user_id !== c ? "" : link(url({ listing: a.listing_id }), "Заказать снова")}\n            <div class="mk-row">${a.actions.map((e) => btn("mkOrder", actions[e], e, ["result", "complete", "accept"].includes(e) ? "primary" : "dispute" === e ? "mk-danger" : "")).join("")}</div>\n            ${a.review_at ? "<small>Если за 24 часа не запросить доработку и не открыть спор, заказ завершится автоматически.</small>" : ""}\n            ${"completed" === a.status ? "<small>В поддержку можно обратиться в течение 48 часов. Отметки о расчётах ведутся отдельно.</small>" : ""}\n            ${(function (
                    a,
                    n,
                    s,
                    i,
                  ) {
                    const r = a.settlement,
                      o = r?.terms,
                      l = o?.proposal;
                    if (!r || (!a.chat && !n)) return "";
                    $.mkCopyAmount = async () => {
                      const e = r.actions.sent,
                        n =
                          "advance" === e
                            ? o.advance
                            : "final" === e
                              ? r.remaining
                              : o?.refund_agreed
                                ? o.refund_amount
                                : a.price;
                      await navigator.clipboard.writeText(decimal(n));
                      t.toast("Сумма скопирована");
                    };
                    $.mkReveal = async () => {
                      const n = await p("/orders/" + a.id + "/contacts"),
                        s = {
                          phone: "Телефон",
                          telegram: "Telegram",
                          sbpPhone: "Телефон для СБП",
                          bank: "Банк",
                          card: "Номер карты",
                        },
                        i = Object.entries(n.contacts).map(([e, t]) => [
                          s[e],
                          "telegram" === e ? "@" + t : t,
                        ]);
                      t.modal(
                        "Реквизиты и контакты",
                        `<div class="mk-secret stack"><p>Проверьте имя получателя и сумму в приложении банка.</p>\n                ${i.length ? i.map(([t, a], n) => `<dl class="mk-contact"><dt>${esc(t)}</dt><dd>${esc(a)}</dd></dl>${btn("mkCopyContact", "Скопировать", n, "text")}`).join("") + btn("mkCopyContact", "Скопировать реквизиты", "all") : "<p>Доступ отозван или ещё не предоставлен.</p>"}</div>`,
                      );
                      $.mkCopyContact = async (e) => {
                        await navigator.clipboard.writeText(
                          "all" === e.dataset.id
                            ? i.map((e) => e.join(" · ")).join("\n")
                            : i[+e.dataset.id]?.[1] || "",
                        );
                        t.toast("Скопировано");
                      };
                      E();
                    };
                    $.mkShare = () => {
                      w(
                        "Поделиться данными",
                        `<div class="mk-secret stack"><p>Сведения сможет открыть только другой участник заказа. Передачу можно отключить в настройках.</p>\n                ${T("phone", "Контактный телефон")}${T("telegram", "Telegram")}${T("sbpPhone", "Телефон для СБП")}${T("bank", "Название банка")}\n                ${text("card", "Номер карты по желанию", "", "inputmode=numeric maxlength=28 autocomplete=off")}\n                <small>Укажите только номер карты. CVV, срок действия, PIN и коды банка передавать нельзя.</small></div>`,
                        "Предоставить доступ",
                        async (e, a) => {
                          for (const t of ["phone", "telegram", "sbpPhone", "bank"]) e[t] = "on" === e[t];
                          await u(s + "/contacts", e, "PUT", a);
                          t.closeModal();
                          return i();
                        },
                      );
                      E();
                    };
                    $.mkRevoke = () =>
                      w(
                        "Отозвать доступ",
                        "<p>Реквизиты перестанут открываться в этом заказе.</p>",
                        "Отозвать",
                        async (e, a) => (
                          await u(s + "/contacts", { revoke: true }, "PUT", a), t.closeModal(), i()
                        ),
                      );
                    $.mkSettlement = (e) => {
                      const n = e.dataset.id;
                      let d = "<p>Подтвердите действие.</p>";
                      "proposeTerms" === n &&
                        (d = `<label>Порядок оплаты<select name="pattern">${Object.entries(O)
                          .map(([e, t]) => option(e, t, l?.pattern || o?.pattern || "after"))
                          .join(
                            "",
                          )}</select></label>\n                <label>Способ расчёта<select name="method">${Object.entries(
                          R,
                        )
                          .map(([e, t]) => option(e, t, l?.method || o?.method || "sbp"))
                          .join(
                            "",
                          )}</select></label>\n                ${text("advance", "Предоплата в рублях для частичной оплаты", l?.advance || o?.advance ? decimal(l?.advance || o.advance) : "", "inputmode=decimal")}\n                ${comment("Дополнительные условия", !1, l?.note || o?.note || "", "note")}<small>Реквизиты передавайте отдельно через «Поделиться данными».</small>`);
                      "proposeRefund" === n &&
                        (d = text(
                          "amount",
                          "Сумма возврата в рублях",
                          decimal(r.received),
                          "inputmode=decimal required",
                        ));
                      "paymentProblem" === n && (d = comment("Что произошло") + filesInput);
                      "withdrawMark" === n &&
                        (d =
                          "<p>Отметка сохранится в истории. Дождитесь решения по спору перед следующей отправкой.</p>" +
                          comment("Что произошло") +
                          filesInput);
                      ["sent", "refundSent", "received", "refundReceived"].includes(n) &&
                        (d = `<p>Проверьте перевод в банковском приложении. Скриншот не подтверждает поступление денег. Перед загрузкой скройте лишние реквизиты.</p>${["sent", "refundSent"].includes(n) ? filesInput : ""}`);
                      w(
                        L[n],
                        d,
                        L[n],
                        async (e, r) => (
                          await u(s + "/settlement", { ...e, action: n, version: a.version }, "POST", r),
                          t.closeModal(),
                          i()
                        ),
                      );
                    };
                    const d = r.transfers || [];
                    return `<section class="mk-settlement stack"><div class="mk-line"><h3>Условия оплаты</h3><strong>${money(a.price)}</strong></div>\n            <span class="mk-tag">${esc(I[r.state])}</span>${line("Получатель", esc((o?.refund_agreed ? a.buyer : a.seller)?.name || "—"))}\n            ${o?.pattern ? line(o.agreed_at ? "Согласовано" : "Предложено", esc(O[o.pattern] + " · " + R[o.method])) : ""}\n            ${l ? line("Новое предложение", esc(O[l.pattern] + " · " + R[l.method])) : ""}\n            ${l?.advance ? line("Предложенная предоплата", money(l.advance)) : ""}\n            ${l?.note ? `<p class="mk-body">${esc(l.note)}</p>` : ""}\n            ${o?.note ? `<p class="mk-body">${esc(o.note)}</p>` : ""}\n            ${o?.advance ? line("Предоплата", money(o.advance)) : ""}${o?.agreed_at ? line("Остаток", money(r.remaining)) : ""}\n            ${o?.refund_amount ? line(o.refund_agreed ? "Согласован возврат" : "Предложен возврат", money(o.refund_amount)) : ""}\n            ${d.length ? `<details><summary>История отметок</summary><div class="stack">${d.map((t) => line(esc(A[t.phase]) + " №" + esc(t.attempt) + " · " + date(t.sent_at), money(t.amount) + " · " + esc(M[t.state]) + (t.confirmed_at ? " · " + date(t.confirmed_at) : ""))).join("")}</div></details>` : ""}\n            ${
                      n
                        ? ""
                        : `<small>StudPulse не хранит деньги. Проверьте получателя и сумму в банке. Берегите банковские пароли и коды, избегайте подозрительных ссылок.</small>\n            <div class="mk-row">${btn("mkCopyAmount", "Скопировать сумму", "", "text")}${r.canReveal ? btn("mkReveal", "Показать реквизиты") : ""}\n            ${"cancelled" !== a.status ? btn("mkShare", "Поделиться данными") : ""}${r.canRevoke ? btn("mkRevoke", "Отозвать доступ", "", "text") : ""}</div>\n            <div class="mk-row">${Object.keys(
                            r.actions,
                          )
                            .map((e) =>
                              btn(
                                "mkSettlement",
                                L[e],
                                e,
                                ["sent", "received", "acceptTerms", "startWork"].includes(e) ? "primary" : "",
                              ),
                            )
                            .join("")}</div>`
                    }\n        </section>`;
                  })(a, s, r, o)}${
                    s
                      ? (function (t) {
                          const a =
                              "disputed" === t.status
                                ? [
                                    ["Работа завершена", "completed"],
                                    ["На доработку", "revision"],
                                    ["Вернуть к согласованию", "negotiating"],
                                    ["Отменить заказ", "cancelled"],
                                  ]
                                    .map(([e, a]) => D(e, "resolve", t.id, a, t))
                                    .join("")
                                : t.support
                                  ? D("Закрыть обращение", "supportClose", t.id)
                                  : "",
                            n = {
                              void: "Аннулировать ошибочную отметку",
                              awaitReceipt: "Ожидать подтверждения получателя",
                              resume: "Закрыть спор по расчётам",
                            },
                            s = (t.settlement?.resolution || [])
                              .map((e) => D(n[e], "resolvePayment", t.id, e, t))
                              .join("");
                          return `<h3>Рассмотрение обращения</h3>${s ? `<div class="mk-row">${s}</div>` : ""}<div class="mk-row">${a}\n            ${D("Предложить решение", "settlementNote", t.id)}\n            ${D("Написать заказчику", "message", t.id, t.customer_user_id)}${D("Написать исполнителю", "message", t.id, t.performer_user_id)}</div>\n            <details><summary>История действий</summary>${t.events.map((t) => `<p>${date(t.created_at)} · ${esc(labels[t.status] || t.status)} · ${esc(t.comment)}</p>`).join("")}</details>`;
                        })(a)
                      : btn("mkReport", "Пожаловаться на заказ", a.id, "text", 'data-kind="order"')
                  }`,
                );
              }
              if (l && matchMedia("(max-width:980px)").matches) {
                const e = setTimeout(() => {
                  n.aborted || document.querySelector(".mk-chat")?.scrollIntoView({ block: "start" });
                }, 220);
                n.addEventListener("abort", () => clearTimeout(e), { once: true });
              }
              return (
                link(
                  s ? "/market/admin?tab=disputes" : url({ view: m }),
                  icon("left") + (s ? "Споры" : sections[m][1]),
                  "text-link",
                ) +
                `<div class="mk-order"><div id="mk-order-detail">${d()}</div>${
                  a.chat
                    ? (function (a, s, i) {
                        const r = "/orders/" + a.id,
                          o = a.customer_user_id === c ? a.seller : a.buyer;
                        let l,
                          d = 0,
                          m = 0,
                          p = 1600,
                          g = false,
                          k = 0,
                          h = 0,
                          v = 0,
                          b = null,
                          y = false,
                          w = false,
                          x = a.version;
                        const _ = (e) => document.getElementById("mk-" + e),
                          j = (e = false) => {
                            if (s || w || document.hidden || !navigator.onLine || n.aborted || (!e && Math.max(h, v) >= d)) return;
                            const a = d;
                            v = Math.max(v, a);
                            t.api("/market" + r + "/presence", {
                              method: "POST",
                              body: { typing: e, seen: a },
                              timeout: 8e3,
                            })
                              .then(() => (h = Math.max(a, h)))
                              .catch(() => {})
                              .finally(() => {
                                v === a && (v = 0);
                              });
                          },
                          S = (t) => {
                            const n = t.actor_user_id === c,
                              i = !["message", "admin"].includes(t.event),
                              r = t.comment
                                .split(/(https?:\/\/[^\s<>"']+)/gi)
                                .map((t) =>
                                  /^https?:\/\//i.test(t)
                                    ? `<a href="${esc(t)}" rel="noopener noreferrer nofollow" target="_blank">${esc(t)}</a>`
                                    : esc(t),
                                )
                                .join("");
                            return `<article class="mk-msg ${i ? "system" : n ? "mine" : ""}" id="mk-msg-${t.id}" data-seq="${t.seq}">\n                <small>${esc(events[t.event] || t.name || "СтудМаркет")}${s && t.recipient ? " · " + (t.recipient === a.customer_user_id ? "заказчику" : "исполнителю") : ""}</small>\n                ${null != t.reply ? `<blockquote>${esc(t.reply || "Вложение")}</blockquote>` : ""}\n                <p class="mk-body">${r}</p>${attachments(t.files)}\n                <footer>${date(t.created_at)}${n && !i ? `<span data-seen="${t.seq}">✓</span>` : ""}\n                ${s || t.recipient || (i && "result" !== t.event) ? "" : btn("mkReply", "Ответить", t.id, "text")}${!t.comment || (i && "result" !== t.event) ? "" : btn("mkCopy", "Копировать", t.id, "text")}</footer>\n            </article>`;
                          };
                        async function C(e = false) {
                          if ((clearTimeout(l), document.hidden || !navigator.onLine || n.aborted || g || (!e && w))) return;
                          const a = _("thread");
                          if (a) {
                            g = true;
                            try {
                              const s = e ? "?before=" + m : d ? "?after=" + d : "",
                                o = await t.api("/market" + r + "/messages" + s, { timeout: 8e3 });
                              if (n.aborted || document.hidden) return;
                              const l = a.scrollHeight,
                                c = !d || l - a.clientHeight - a.scrollTop < 80,
                                u = o.items
                                  .filter((e) => !_("msg-" + e.id))
                                  .map(S)
                                  .join("");
                              if (
                                ((!e && m) || ((m = o.items[0]?.seq || m), (_("earlier").hidden = !o.more)),
                                a.insertAdjacentHTML(e ? "afterbegin" : "beforeend", u),
                                e)
                              )
                                for (w = true, _("latest").hidden = false; a.childElementCount > 160; )
                                  a.lastElementChild.remove();
                              else {
                                for (; a.childElementCount > 160; ) {
                                  const e = a.firstElementChild,
                                    t = e.getBoundingClientRect().height;
                                  e.remove();
                                  c || (a.scrollTop = Math.max(0, a.scrollTop - t));
                                }
                                m = Number(a.firstElementChild?.dataset.seq) || m;
                                160 === a.childElementCount && (_("earlier").hidden = false);
                              }
                              e
                                ? (a.scrollTop += a.scrollHeight - l)
                                : o.items.length &&
                                  ((d = o.items.at(-1).seq), c && (a.scrollTop = a.scrollHeight));
                              o.peer &&
                                ((_("presence").textContent = o.peer.typing ? "Печатает…" : ""),
                                a.querySelectorAll("[data-seen]").forEach((e) => {
                                  +e.dataset.seen <= o.peer.seen_seq &&
                                    ((e.textContent = "✓✓"), delete e.dataset.seen);
                                }));
                              const catchingUp = o.more && s.startsWith("?after=");
                              if (c && !catchingUp) j();
                              x !== o.version && (await i(), (x = o.version));
                              p =
                                catchingUp
                                  ? 120
                                  : o.items.length || o.peer?.typing
                                    ? 1600
                                    : Math.min(1e4, Math.round(1.4 * p));
                            } catch {
                              n.aborted || (_("presence").textContent = "Восстанавливаем связь…");
                              p = Math.min(15e3, 2 * p);
                            } finally {
                              g = false;
                              n.aborted || document.hidden || !navigator.onLine || w || (l = setTimeout(() => C(), y ? 50 : p));
                              y = false;
                            }
                          } else l = setTimeout(() => C(), 120);
                        }
                        document.addEventListener(
                          "visibilitychange",
                          () => {
                            clearTimeout(l);
                            document.hidden || C();
                          },
                          { signal: n },
                        );
                        window.addEventListener("online", () => C(), { signal: n });
                        n.addEventListener("abort", () => clearTimeout(l), { once: true });
                        l = setTimeout(() => C(), 100);
                        document.addEventListener(
                          "scroll",
                          (e) => {
                            const t = e.target;
                            "mk-thread" === t.id && t.scrollHeight - t.scrollTop - t.clientHeight < 40 && j();
                          },
                          { capture: true, signal: n },
                        );
                        $.mkEarlier = () => C(true);
                        $.mkLatest = () => {
                          if (!g)
                            return (
                              (w = false),
                              (d = 0),
                              (m = 0),
                              _("thread").replaceChildren(),
                              (_("latest").hidden = true),
                              C()
                            );
                        };
                        $.mkCopy = async (e) => {
                          await navigator.clipboard.writeText(
                            _("msg-" + e.dataset.id).querySelector("p").textContent,
                          );
                          t.toast("Скопировано");
                        };
                        $.mkReply = (e) => {
                          b = e.dataset.id || null;
                          _("reply").hidden = !b;
                          _("quote").textContent = b
                            ? _("msg-" + b)
                                .querySelector("p")
                                .textContent.slice(0, 100) || "Вложение"
                            : "";
                          _("message").focus();
                        };
                        t.onInput = (e) => {
                          "mk-message" === e.target.id && Date.now() - k > 3e3 && ((k = Date.now()), j(true));
                        };
                        f("mkMessage", async (e, t) => {
                          await u("/market" + r + "/messages", { ...e, reply: b }, "POST", t);
                          n.aborted ||
                            (t.reset(),
                            (b = null),
                            (_("reply").hidden = true),
                            (t.querySelector(".mk-progress").textContent = ""),
                            (t.querySelector(".mk-upload span").textContent = "Прикрепить файлы"),
                            (_("thread").scrollTop = _("thread").scrollHeight),
                            g ? (y = true) : w ? await $.mkLatest() : await C(),
                            _("message")?.focus());
                        });
                        return box(
                          `<div class="mk-line"><strong>${s ? "Переписка" : esc(o?.name)}</strong><small id="mk-presence"></small></div>\n            <div class="mk-row"><div id="mk-earlier" hidden>${btn("mkEarlier", "Показать предыдущие")}</div>\n            <div id="mk-latest" hidden>${btn("mkLatest", "К новым сообщениям")}</div></div>\n            <div class="mk-thread" id="mk-thread" role="log" aria-label="Переписка"></div>\n            ${s ? "" : `<form class="stack" data-form="mkMessage">\n            <div id="mk-reply" hidden><span id="mk-quote"></span>${btn("mkReply", "Отмена", "", "text")}</div>\n            <textarea rows="2" name="comment" id="mk-message" maxlength="6000" aria-label="Сообщение" placeholder="Напишите сообщение…"></textarea>\n            <div class="mk-row">${filesInput}${submit(icon("send") + "Отправить")}</div></form>`}`,
                          "mk-chat",
                        );
                      })(a, s, o)
                    : ""
                }</div>`
              );
            })()
          : o
            ? (async function () {
                const t = await p(url({ page: s.page, services: s.services }, "/profiles/" + o));
                return (
                  box(
                    line(
                      person(t),
                      o === c
                        ? link(url({ view: "settings" }), "Настройки")
                        : heart(t, "person") +
                            btn("mkReport", "Пожаловаться", t.id, "text", 'data-kind="person"'),
                    ) +
                      `<div class="mk-row">${tag("★ " + (t.rating || "Нет оценок"))}${tag("Завершено работ · " + t.completed)}${tag("Отзывы · " + t.review_count)}</div><small>${t.registered_at ? "В СтудМаркете с " + date(t.registered_at) : ""}</small>`,
                  ) +
                  "<h2>Активные объявления</h2>" +
                  (t.services.items.length ? P(t.services, "services") : empty("Пока нет объявлений")) +
                  "<h2>Отзывы</h2>" +
                  (t.reviews.items
                    .map((t) =>
                      box(
                        line("★".repeat(t.rating) + " · " + esc(t.name), date(t.created_at)) +
                          `<p class="mk-body">${esc(t.comment)}</p>${btn("mkReport", "Пожаловаться", t.id, "text", 'data-kind="review"')}`,
                      ),
                    )
                    .join("") || empty("Пока нет отзывов")) +
                  x(t.reviews)
                );
              })()
            : "settings" === m
              ? (async function () {
                  const e = await p("/settings");
                  $.mkAvatar = () =>
                    w(
                      "Фото профиля",
                      '<input name="photo" type="file" accept="image/png,image/jpeg,image/webp" required>',
                      "Сохранить",
                      async ({ photo: e }) => {
                        if (!["image/jpeg", "image/png", "image/webp"].includes(e.type))
                          throw Error("Выберите JPG, PNG или WebP.");
                        const a = new Image();
                        if (
                          ((a.src = await new Promise((t, a) => {
                            const n = new FileReader();
                            n.onload = () => t(n.result);
                            n.onerror = () => a(Error("Не удалось открыть изображение."));
                            n.readAsDataURL(e);
                          })),
                          await a.decode(),
                          a.naturalWidth * a.naturalHeight > 32e6)
                        )
                          throw Error("Слишком большое изображение.");
                        const n = document.createElement("canvas");
                        n.width = n.height = 448;
                        const s = Math.min(a.width, a.height);
                        n.getContext("2d").drawImage(
                          a,
                          (a.width - s) / 2,
                          (a.height - s) / 2,
                          s,
                          s,
                          0,
                          0,
                          448,
                          448,
                        );
                        const i = new FormData();
                        return (
                          i.set(
                            "file",
                            await new Promise((e) => n.toBlob(e, "image/jpeg", 0.86)),
                            "avatar.jpg",
                          ),
                          await t.api("/profile/avatar", { method: "POST", body: i }),
                          y("Фото обновлено")
                        );
                      },
                    );
                  $.mkEditContacts = () => q(!h.profileReady);
                  $.mkClearContacts = () =>
                    w(
                      "Удалить данные",
                      "<p>Контакты удалятся, доступ к ним во всех заказах будет отозван. История заказов останется.</p>",
                      "Удалить",
                      async (e, t) => (await u("/market/settings", {}, "DELETE", t), y("Данные удалены")),
                    );
                  return `<div class="mk-split">${box(`<h2>Профиль</h2>${person(e.person)}${btn("mkAvatar", "Изменить фото")}\n            ${link("/settings", "Настроить уведомления", "text-link")}`)}\n            ${box(`<h2>Контакты и приватность</h2><p>Телефон, Telegram и данные СБП доступны в конкретном заказе только с вашего согласия.</p>\n            <div class="mk-row">${btn("mkEditContacts", e.configured ? "Изменить контакты" : "Заполнить профиль", "", "primary")}\n            ${e.configured ? btn("mkClearContacts", "Удалить контактные данные", "", "text") : ""}</div>\n            <small>StudPulse не проверяет номер по SMS. Номер карты можно передать отдельно в заказе.</small>\n            ${link("/legal/terms", "Правила использования", "text-link")}${link("/legal/privacy", "Конфиденциальность", "text-link")}`)}</div>`;
                })()
              : ["orders", "messages"].includes(m)
                ? (async function () {
                    const t = "messages" === m,
                      a = await p(
                        url({ chats: t ? "1" : "", role: s.role, page: s.page, status: s.status }, "/orders"),
                      );
                    return (
                      `<div class="mk-row">${[
                        ["", "Все"],
                        ["customer", "Я заказчик"],
                        ["performer", "Я исполнитель"],
                      ]
                        .map(([e, t]) =>
                          link(
                            url({ view: m, role: e }),
                            t,
                            "btn " + ((s.role || "") === e ? "primary" : ""),
                          ),
                        )
                        .join("")}</div>` +
                      (a.items
                        .map((a) => {
                          const n = c === a.customer_user_id ? a.seller : a.buyer,
                            s =
                              "choosing" === a.status
                                ? url({ listing: a.listing_id, view: "mine" })
                                : url(t ? { chat: a.id } : { order: a.id });
                          return link(
                            s,
                            `<div class="stack"><strong>${esc(t ? n : a.title)}</strong>\n                <small>${esc(t ? a.title : n || "Нет исполнителя")} · № ${esc(a.id.slice(0, 8))}</small>\n                ${t ? `<span>${esc(a.last_message || "Вложение")}</span>` : tag(a.status)}</div>\n                <div class="stack">${t ? `<small>${date(a.last_at)}</small>${a.unread ? tag(String(a.unread)) : ""}` : `<strong>${money(a.price)}</strong><small>${date(a.due_at)}</small>`}</div>`,
                            "card card-pad mk-order-row",
                          );
                        })
                        .join("") ||
                        empty(
                          t ? "Пока нет сообщений" : "Пока нет заказов",
                          t ? "Здесь появятся чаты заказов." : "Найдите задание или услугу в каталоге.",
                        )) +
                      x(a)
                    );
                  })()
                : (async function () {
                    const t = "mine" === m,
                      a = "favorites" === m,
                      i = t
                        ? ["listings", "Объявления", "Отклики"]
                        : ["listings", "Объявления", "Исполнители"],
                      r = "other" === s.tab,
                      o =
                        t || a
                          ? `<div class="mk-row">${link(url({ view: m }), i[1], r ? "btn" : "btn primary")}${link(url({ view: m, tab: "other" }), i[2], r ? "btn primary" : "btn")}</div>`
                          : "";
                    if (r && (t || a)) {
                      const a = await p(`/${t ? "responses" : "favorites"}?page=${s.page || 1}`);
                      $.mkWithdraw = async (e) => (
                        await u("/market/responses/" + e.dataset.id, {}, "DELETE"), y("Отклик отозван")
                      );
                      return (
                        o +
                        (a.items
                          .map((a) =>
                            box(
                              t
                                ? line(esc(a.title), tag(a.state)) +
                                    esc(a.comment) +
                                    ("active" === a.state ? btn("mkWithdraw", "Отозвать", a.id) : "")
                                : line(person(a), heart({ ...a, favorite: true }, "person")),
                            ),
                          )
                          .join("") || empty("Пока пусто")) +
                        x(a)
                      );
                    }
                    f("mkSearch", (e) => b(url({ view: m, ...e })));
                    const l = matchMedia("(min-width:621px)");
                    l.addEventListener(
                      "change",
                      () => {
                        const e = document.querySelector(".mk-catalog-filters");
                        e && l.matches && (e.open = true);
                      },
                      { signal: n },
                    );
                    const d = k,
                      c = v ?? (await p(url(d, "/listings"))),
                      g = `<form class="mk-filter card" data-form="mkSearch">\n            <div class="mk-row mk-search"><label>${icon("search")}<input name="q" aria-label="Поиск" placeholder="Что ищете?" maxlength="120" value="${esc(d.q)}"></label>\n            ${submit("Найти")}</div>\n            <details class="mk-catalog-filters" ${matchMedia("(min-width:621px)").matches || Object.keys(s).some((e) => ["kind", "category", "subject", "sort", "min", "max"].includes(e)) ? "open" : ""}><summary>Фильтры и сортировка</summary><div class="mk-fields"><select aria-label="Тип" name="kind">${option("", "Все объявления", d.kind)}${option("task", "Задания", d.kind)}${option("service", "Услуги", d.kind)}</select>\n            <select aria-label="Категория" name="category">${_(d.category, "Все категории")}</select>\n            <input name="subject" placeholder="Предмет" aria-label="Предмет" value="${esc(d.subject)}">\n            <select aria-label="Сортировка" name="sort">${[
                        ["new", "Сначала новые"],
                        ["price-asc", "Дешевле"],
                        ["price-desc", "Дороже"],
                        ["due", "По сроку"],
                      ]
                        .map(([e, t]) => option(e, t, d.sort))
                        .join(
                          "",
                        )}</select>\n            <input name="min" inputmode="decimal" aria-label="Минимальная цена" placeholder="От, ₽" value="${esc(d.min)}">\n            <input name="max" inputmode="decimal" aria-label="Максимальная цена" placeholder="До, ₽" value="${esc(d.max)}"></div></details>\n            ${Object.keys(s).some((e) => "view" !== e) ? link(url({ view: m }), "Сбросить фильтры", "text-link") : ""}</form>`;
                    return o + (t || a ? "" : g) + P(c);
                  })())}</div>`
  );
}
