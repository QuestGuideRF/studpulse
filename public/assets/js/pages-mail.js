import {
  hasLocalDrafts,
  localDraft,
  localDrafts,
  saveDraftLocally,
  removeLocalDraft,
} from "./mail-drafts-local.js?v=119";
import { endpoint } from "./api.js?v=130";
import { icon } from "./icons.js?v=115";
import { empty, esc, heading } from "./ui.js?v=116";
import { dateValue, formatDate } from "./time.js?v=112";
const ea = {
    inbox: ["Входящие", "inbox"],
    sent: ["Отправленные", "send"],
    drafts: ["Черновики", "edit"],
    hidden: ["Скрытые", "folder"],
  },
  ha = { all: "Все", unread: "Непрочитанные", read: "Прочитанные", flagged: "С флажком" },
  Aa = new Intl.DateTimeFormat("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" }),
  va = (e) => {
    const a = e && dateValue(e);
    return a && !Number.isNaN(a.getTime()) ? Aa.format(a) : "";
  },
  Pa = /^[a-f0-9-]{36}$/i,
  Ra = /^.+@.+\..+$/;
function P(e) {
  const a = new URLSearchParams();
  for (const [t, n] of Object.entries(e))
    null == n ||
      "" === n ||
      ("page" === t && 0 === Number(n)) ||
      ("folder" === t && "inbox" === n) ||
      ("state" === t && "all" === n) ||
      a.set(t, n);
  return a.size ? `/mail?${a}` : "/mail";
}
function ya(e, a) {
  return `<div class="mail-contact-picker" data-mail-contact="${a}">\n    <div class="mail-contact-fields">\n      <label class="field" for="${e}-by">Искать в БАРС<select id="${e}-by" data-mail-contact-by>\n        <option value="name">По фамилии</option><option value="subject">По дисциплине</option>\n      </select></label>\n      <label class="field" for="${e}-query" data-mail-name-field>Фамилия преподавателя\n        <input id="${e}-query" type="search" autocomplete="off" maxlength="120" data-mail-contact-query>\n      </label>\n      <label class="field" hidden for="${e}-subject" data-mail-subject-field>Дисциплина\n        <select id="${e}-subject" data-mail-contact-subject><option value="">Выберите дисциплину</option></select>\n      </label>\n    </div>\n    <div class="mail-contact-results" data-mail-contact-results aria-live="polite"></div>\n  </div>`;
}
function ka(e, a) {
  let t, n, i;
  const o = () => {
      clearTimeout(t);
      n?.abort();
    },
    l = (a) => {
      o();
      const i = a.querySelector("[data-mail-contact-by]").value,
        l = a.querySelector("[data-mail-contact-subject]"),
        r = "subject" === i ? l.value : a.querySelector("[data-mail-contact-query]").value.trim(),
        c = a.querySelector("[data-mail-contact-results]");
      if ((c.replaceChildren(), !r || ("name" === i && r.length < 3))) return;
      n = new AbortController();
      const d = n.signal,
        m = () => !d.aborted && c.isConnected && (!c.closest("dialog") || c.closest("dialog").open);
      t = setTimeout(
        async () => {
          if (m()) {
            c.textContent = "Ищем в БАРС…";
            try {
              const { items: a } = await e.api(`/mail/contacts?${new URLSearchParams({ by: i, q: r })}`, {
                signal: d,
              });
              if (!m()) return;
              c.innerHTML =
                a
                  .map(
                    (e) =>
                      `<button class="mail-contact-option" type="button" data-action="chooseMailContact" data-email="${esc(e.email)}">\n          <span><strong>${esc(e.name)}</strong><small>${esc(e.email)}</small></span>\n          ${e.subjects.length ? `<small>${esc(e.subjects.join(" · "))}</small>` : ""}\n        </button>`
                  )
                  .join("") || "<p>В открытом справочнике БАРС адресов не найдено.</p>";
            } catch (e) {
              m() && (c.textContent = e.message);
            }
          }
        },
        "name" === i ? 430 : 0
      );
    };
  e.onInput = (e) => {
    e.target.matches("[data-mail-contact-query]") && l(e.target.closest("[data-mail-contact]"));
  };
  e.onChange = async (a) => {
    const t = a.target;
    if (t.matches("[data-mail-contact-subject]")) return l(t.closest("[data-mail-contact]"));
    if (!t.matches("[data-mail-contact-by]")) return;
    const n = t.closest("[data-mail-contact]"),
      s = n.querySelector("[data-mail-contact-subject]"),
      r = n.querySelector("[data-mail-contact-results]"),
      c = "subject" === t.value;
    if (
      ((n.querySelector("[data-mail-name-field]").hidden = c),
      (n.querySelector("[data-mail-subject-field]").hidden = !c),
      !c || s.options.length > 1)
    )
      return l(n);
    o();
    s.disabled = !0;
    r.textContent = "Загружаем дисциплины…";
    try {
      const a = await (i ||= mailSubjectTitles(e.api).catch((e) => {
        i = null;
        throw e;
      }));
      if (!n.isConnected || "subject" !== t.value) return;
      s.replaceChildren(new Option("Выберите дисциплину", ""), ...a.map((e) => new Option(e, e)));
      r.textContent = a.length ? "" : "В ведомости и каталоге группы пока нет дисциплин.";
    } catch (e) {
      n.isConnected && "subject" === t.value && (r.textContent = e.message);
    } finally {
      s.disabled = false;
    }
  };
  e.actions.chooseMailContact = (e) => {
    const t = e.closest("[data-mail-contact]"),
      n = t.closest("form")?.elements.namedItem(t.dataset.mailContact);
    n &&
      Ra.test(e.dataset.email) &&
      (o(),
      (n.value = e.dataset.email),
      n.form?.classList.contains("mail-compose") && a(),
      (t.querySelector("[data-mail-contact-results]").textContent = `Выбран ${e.dataset.email}`));
  };
  e.onModalClose = o;
  e.cleanup = o;
}
function F(e, a, t, n, i = false, o) {
  const l =
      ((c = a),
      "read" === e
        ? c
          ? "Пометить прочитанным"
          : "Пометить непрочитанным"
        : c
          ? "Поставить флажок"
          : "Снять флажок"),
    r = "flagged" === e ? "flag" : a ? "mail" : "check";
  var c;
  return `<button type="button" class="${i ? "icon-btn mail-action" : "btn mail-action"}${"flagged" !== e || a ? "" : " flagged"}"\n    data-action="changeMailFlag" data-flag="${e}" data-value="${a}" data-folder="${esc(o)}" data-uid="${esc(t)}" data-validity="${esc(n)}"\n    aria-label="${l}" title="${l}"${"flagged" === e ? ` aria-pressed="${!a}"` : ""}>\n    ${icon(r)}${i ? "" : `<span>${l}</span>`}</button>`;
}
function $a(e, a, t, n, i = false) {
  const o = n ? "Вернуть в список" : "Скрыть письмо";
  return `<button type="button" class="${i ? "icon-btn mail-action" : "btn mail-action"}" data-action="changeMailVisibility"\n    data-folder="${esc(e)}" data-uid="${esc(a)}" data-validity="${esc(t)}" data-visible="${n}"\n    aria-label="${o}" title="${o}">${icon(n ? "inbox" : "close")}${i ? "" : `<span>${o}</span>`}</button>`;
}
function qa(e, a, t) {
  let n;
  const i = e.items
    .map((e) => {
      const i = (o = e.date) ? formatDate(o, { year: "numeric" }) : "Без даты";
      var o;
      const l = i !== n ? `<h3 class="mail-date-group">${esc(i)}</h3>` : "";
      n = i;
      const r =
        (c =
          ("sent" === e.folder ? e.to : e.from) ||
          ("sent" === e.folder ? "Получатель не указан" : "Отправитель не указан"))
          .replace(/\s*<[^<>]+>\s*$/u, "")
          .trim()
          .replace(/^"(.+)"$/u, "$1") || c;
      var c;
      const d =
          r
            .trim()
            .match(/[\p{L}\p{N}]+/gu)
            ?.slice(0, 2)
            .map((e) => e[0])
            .join("")
            .toLocaleUpperCase("ru") || "·",
        m = [...r].reduce((e, a) => (31 * e + a.codePointAt(0)) % 5, 0),
        u = P({
          ...a,
          ...t,
          uid: e.uid,
          validity: e.uidValidity,
          fromFolder: "hidden" === a.folder ? e.folder : null,
        });
      return `${l}<article class="mail-entry ${e.unread ? "unread" : ""}">\n      <a class="mail-entry-link" href="${esc(u)}">\n        <span class="mail-sender-icon color-${m}" aria-hidden="true">${esc(d)}</span>\n        <span class="mail-entry-copy">\n          <span class="mail-correspondent">${e.unread ? '<span class="mail-unread-dot" title="Непрочитано"></span><span class="sr-only">Непрочитано. </span>' : ""}${esc(r)}</span>\n          <strong>${esc(e.subject)}</strong>\n          ${e.preview ? `<small>${esc(e.preview)}</small>` : ""}\n        </span>\n        <time datetime="${esc(e.date || "")}">${esc(va(e.date))}</time>\n      </a>\n      <div class="mail-entry-actions">${F("flagged", !e.flagged, e.uid, e.uidValidity, true, e.folder)}\n        ${F("read", e.unread, e.uid, e.uidValidity, true, e.folder)}\n        ${$a(e.folder, e.uid, e.uidValidity, "hidden" === a.folder, true)}</div>\n    </article>`;
    })
    .join("");
  return `\n    <section class="mail-list" aria-label="${ea[a.folder][0]}">${i || '<div class="card">' + empty(e.nextScan ? "В проверенной части папки совпадений нет" : e.synchronized ? "Писем нет" : "Загружаем письма", "", "mail") + "</div>"}</section>\n    ${a.after || a.page > 0 || e.hasMore ? `<div class="row mail-pagination">\n      ${a.after ? `<a class="btn" href="${esc(P({ ...a, after: null, page: 0 }))}">К началу</a>` : a.page > 0 ? `<a class="btn" href="${esc(P({ ...a, page: a.page - 1 }))}">${icon("left")}Назад</a>` : ""}\n      ${e.hasMore ? `<a class="btn" href="${esc(P(e.nextScan ? { ...a, after: e.nextScan, page: 0 } : { ...a, page: a.page + 1 }))}">${e.nextScan ? "Продолжить поиск" : "Вперёд"}${icon("chevron")}</a>` : ""}\n    </div>` : ""}`;
}
function wa(e) {
  const a = e.replyAddress || "",
    t = e.from || "",
    n = a || t.match(/^[^<>]*<([^<>]+)>\s*$/u)?.[1] || t.trim();
  return /^[^\s<>",;@]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/u.test(n) && n.length <= 254 ? n : "";
}
function Ia(e) {
  const a = wa(e);
  if (!a) return null;
  const t = "Без темы" === e.subject ? "" : e.subject || "",
    n = Array.from(/^re\s*:/iu.test(t) ? t : "Re: " + t)
      .slice(0, 180)
      .join(""),
    s = (e.text || "").slice(0, 9e3).trimEnd(),
    i = s.split(/\r\n|\n|\r/),
    o = e.textTruncated || (e.text || "").length > 9e3 || i.length > 200,
    l = s
      ? i
          .slice(0, 200)
          .map((e) => "> " + e)
          .join("\n")
      : "",
    r = e.date ? formatDate(e.date, { hour: "2-digit", minute: "2-digit" }) : "";
  return {
    to: a,
    subject: n,
    text: "\n\n--- " + (e.from || a) + (r ? " · " + r : "") + " ---\n" + l + (o ? "\n> …" : ""),
    inReplyTo: e.messageId,
    replyAddress: a,
  };
}
function Da(e, a, t) {
  const n = t.get("validity"),
    i = t.get("folder");
  return `<article class="card card-pad stack mail-reader" data-mail-reader>\n    <div><a class="btn" href="${esc(P(a))}">${icon("left")}${ea[a.folder][0]}</a></div>\n    <header class="mail-reader-header">\n      <h2>${esc(e.subject)}</h2>\n      <p><strong>От</strong> ${esc(e.from || "—")}</p>\n      ${e.to ? `<p><strong>Кому</strong> ${esc(e.to)}</p>` : ""}\n      <time datetime="${esc(e.date || "")}">${esc(((o = e.date), o ? formatDate(o, { hour: "2-digit", minute: "2-digit" }) : ""))}</time>\n    </header>\n    <div class="row mail-reader-actions">\n      ${"sent" !== i && wa(e) ? '<button class="btn primary" type="button" data-action="replyMpeiMail">Ответить с цитатой</button>' : ""}\n      ${F("read", e.unread, e.uid, n, false, i)}\n      ${F("flagged", !e.flagged, e.uid, n, false, i)}\n      ${$a(i, e.uid, n, false === e.visible)}\n    </div>\n    <div class="mail-message">${esc(e.text || "В письме нет доступного текста.")}</div>\n    ${e.textTruncated ? '<p class="muted small">Письмо слишком длинное для полного показа. Полный текст доступен в Exchange.</p>' : ""}\n    ${
    e.attachments.length
      ? `<div class="stack"><h3>Вложения</h3>${e.attachments
          .map((e) => {
            const a = new URLSearchParams(t);
            a.set("part", e.part);
            return e.downloadable
              ? `<a class="btn mail-attachment" href="${esc(endpoint(`/mail/attachment?${a}`))}" download>${icon("download")}${esc(e.name)}</a>`
              : `<span class="muted">${esc(e.name)}</span>`;
          })
          .join("")}</div>`
      : ""
  }\n  </article>`;
  var o;
}
async function mailSubjectTitles(e) {
  const a = await e("/grades").catch(() => null);
  let t = a?.details?.subjects?.map((e) => e.title).filter(Boolean);
  if (!t?.length) {
    const n = await e("/subjects").catch(() => null);
    if (!a && !n) throw new Error("Не удалось загрузить дисциплины. Попробуйте ещё раз.");
    t = n?.items?.map((e) => e.title).filter(Boolean);
    t?.length || (t = a?.items?.map((e) => e.subject_title).filter(Boolean));
  }
  return [...new Set(t || [])].sort((e, a) => e.localeCompare(a, "ru"));
}
export async function renderPage(e) {
  const a = await e.api("/mail");
  if (!a.available)
    return (
      heading("Почта МЭИ") +
      `<section class="card">${empty("Почта недоступна", "Встроенная почта пока недоступна для этой сессии.", "mail")}</section>`
    );
  if (!a.connected)
    return (
      heading("Почта МЭИ", a.address) +
      '<section class="card card-pad stack"><p>Войдите в БАРС заново, чтобы открыть почту с той же учётной записью.</p><div><button class="btn primary" type="button" data-action="reconnectBars">Войти в БАРС</button></div></section>'
    );
  const t = "string" == typeof a.mailbox && /^[a-f0-9]{64}$/.test(a.mailbox) ? a.mailbox : null,
    n = t ? { mailbox: t } : {},
    i = new URLSearchParams(location.search),
    o = "trash" === i.get("folder") ? "hidden" : i.get("folder"),
    l = i.get("state"),
    r = {
      folder: Object.hasOwn(ea, o) ? o : "inbox",
      state: Object.hasOwn(ha, l) ? l : "all",
      teacher: i.get("teacher") || "",
      subject: i.get("subject") || "",
      course: i.get("course") || "",
      after: i.get("after") || "",
      page: /^\d{1,5}$/.test(i.get("page") || "") ? Math.min(1e4, Number(i.get("page"))) : 0,
    },
    c = "hidden" === r.folder,
    d = c ? i.get("fromFolder") : r.folder,
    m = ["inbox", "sent"].includes(d) && i.has("uid"),
    u = i.get("mailbox"),
    p = (e, a, t = d) => ({ folder: t, uid: Number(e), validity: Number(a), ...n }),
    f = (a, t, n, s, i) =>
      e.api("/mail/message/flags", { method: "PATCH", body: { ...p(a, t, i), flag: n, value: s } }),
    b = "drafts" === r.folder,
    h = b
      ? "/mail/drafts?" + new URLSearchParams({ page: r.page, ...n })
      : "/mail/inbox?" + new URLSearchParams({ ...r, ...n });
  let g,
    lastCheck = 0,
    v,
    y,
    $,
    w = null,
    j = false,
    M = false,
    x = 0;
  const S = (e) =>
      b
        ? (function (e, a) {
            const t = (e, a) => `<a class="btn" href="${esc(P({ folder: "drafts", page: a }))}">${e}</a>`;
            return `<section class="mail-list" aria-label="Черновики">${e.items.map((e) => `<article class="mail-entry mail-draft-entry">\n    <button type="button" class="mail-entry-link" data-action="openMailDraft" data-id="${esc(e.id)}">\n      <span class="mail-sender-icon">${icon("edit")}</span><span class="mail-entry-copy"><strong>${esc(e.subject || "Без темы")}</strong>\n      <small>${esc(e.sending ? "Результат отправки неизвестен" : e.to || "Получатель не указан")}</small></span><time>${esc(va(e.date))}</time>\n    </button>\n    <button class="icon-btn" type="button" data-action="deleteMailDraft" data-id="${esc(e.id)}" data-revision="${e.revision}" aria-label="Удалить черновик">${icon("trash")}</button>\n  </article>`).join("") || '<div class="card">' + empty("Черновиков нет", "", "edit") + "</div>"}</section>\n    ${a || e.hasMore ? `<div class="row mail-pagination">${a > 0 ? t("Назад", a - 1) : ""}${e.hasMore ? t("Вперёд", a + 1) : ""}</div>` : ""}`;
          })(e, r.page)
        : qa(e, r, n),
    L = async () => {
      if (M || m) return;
      const a = document.querySelector("[data-mail-list]");
      if (!a?.isConnected) return;
      $?.abort();
      $ = new AbortController();
      const t = ++x;
      try {
        const n = await e.api(h, { signal: $.signal });
        if (M || t !== x || !a.isConnected) return;
        w = n.checked;
        const s = S(n);
        s !== y && (a.innerHTML = y = s);
        (function (e) {
          const a = document.querySelector("[data-mail-read-all]");
          a && (a.hidden = !e);
        })(true === n.hasUnread);
      } catch (e) {
        !M && t === x && a.isConnected && T(e.message);
      }
    },
    T = (e) => {
      if (M) return;
      const a = document.querySelector("[data-mail-sync]");
      a && ((a.textContent = e), (a.hidden = !e));
    },
    C = async (a = false) => {
      const t = true === a;
      if (!t && (document.hidden || !navigator.onLine)) return;
      if (!M && !m)
        return b || c
          ? L()
          : v ||
              (clearTimeout(g),
              (v = (async () => {
                a && T("Проверяем почту…");
                let s = 6e4;
                try {
                  const a = await e.api("/mail/sync", {
                    method: "POST",
                    body: { folder: r.folder, ...n, automatic: !t && !j, checked: w },
                  });
                  if (M) return;
                  lastCheck = Date.now();
                  "inbox" === r.folder && e.setMailUnread?.(a.unread);
                  j = !!a.more;
                  a.more && (s = 3e3);
                  T(a.more ? "Загружаем остальные письма…" : "");
                  a.unchanged && w && !t ? (w = a.checked) : await L();
                } catch (e) {
                  "MPEI_MAIL_BUSY" === e.code ? ((s = 3500), a && T("Папка уже проверяется…")) : T(e.message);
                } finally {
                  v = null;
                  M || document.hidden || !navigator.onLine || (g = setTimeout(C, s));
                }
              })()),
              v);
    };
  let A;
  !(function (e, a, i) {
    let o, l;
    const c = e.state.user.id;
    function d(e) {
      if (!e) return Promise.resolve();
      const t = Object.fromEntries(["to", "subject", "text"].map((a) => [a, e.form.elements[a].value]));
      return e.changed || e.revision || e.pending.length || Object.values(t).some((e) => e.trim())
        ? saveDraftLocally(c, {
            ...t,
            id: e.id,
            address: a,
            updated: Date.now(),
            revision: e.revision,
            files: e.saved,
            removed: [...e.removed],
            pending: e.pending,
            changed: e.changed,
            savedAt: e.savedAt,
            saveKey: e.saveKey,
            saveKeyUpdate: e.saveKeyUpdate,
            inReplyTo: e.inReplyTo,
            replyAddress: e.replyAddress,
            sending: e.sending || e.unknown,
          })
        : Promise.resolve();
    }
    function m(e) {
      const a = e.form.querySelector("[data-compose-files]"),
        t = (e, a, t) =>
          `<li><span>${esc(e)}</span>\n      <button type="button" class="icon-btn" data-action="removeMailAttachment" data-key="${esc(a)}" data-kind="${t}" aria-label="Убрать вложение">${icon("close")}</button></li>`;
      a.innerHTML = [
        ...e.saved.filter((a) => !e.removed.has(a.id)).map((e) => t(e.name, e.id, "saved")),
        ...e.pending.map((e) => t(e.file.name, e.id, "pending")),
      ].join("");
      a.hidden = !a.children.length;
    }
    function u(e, a) {
      e.form.querySelector("[data-draft-state]").textContent = a;
    }
    const p = (e) => "/mail/drafts/" + encodeURIComponent(e);
    function f(a, t = false) {
      if (!a || a.sending || a.unknown) return Promise.resolve();
      if (a.saving) return a.saving;
      if (a.savedAt === a.changed) return Promise.resolve();
      const s = a.form,
        o = Object.fromEntries(["to", "subject", "text"].map((e) => [e, s.elements[e].value])),
        l = a.pending.slice(0, 10),
        r = [...a.removed].slice(0, 100);
      if (!a.revision && !l.length && !Object.values(o).some((e) => e.trim())) return Promise.resolve();
      const f = a.revision,
        b = a.changed,
        h = { ...o, ...n, revision: f, removed: r };
      a.inReplyTo && o.to.toLowerCase() === a.replyAddress.toLowerCase() && (h.inReplyTo = a.inReplyTo);
      let g = h;
      if (l.length) {
        g = new FormData();
        for (const [e, a] of Object.entries({ ...o, ...n })) g.set(e, a);
        g.set("revision", f);
        h.inReplyTo && g.set("inReplyTo", h.inReplyTo);
        for (const e of r) g.append("removed[]", e);
        for (const e of l) g.append("files[]", e.file);
      }
      u(a, "Сохраняем черновик…");
      const v = a.saveKeyUpdate === b ? a.saveKey : crypto.randomUUID();
      a.saveKey = v;
      a.saveKeyUpdate = b;
      a.saving = (a.localWrite = d(a))
        .catch((e) => {
          if (!navigator.onLine) throw e;
        })
        .then(() => {
          if (!navigator.onLine) throw new Error("Черновик хранится на этом устройстве до подключения.");
          return e.api(p(a.id), {
            method: "POST",
            body: g,
            keepalive: t && !l.length && JSON.stringify(h).length < 15e3,
            idempotencyKey: v,
          });
        })
        .then((e) => {
          if (((a.revision = e.revision), (a.saved = e.files), (a.savedAt = b), l.length)) {
            const a = e.files.slice(-l.length);
            l.forEach((e, t) => {
              e.savedId = a[t]?.id;
            });
          }
          const t = new Set(l.map((e) => e.id));
          a.pending = a.pending.filter((e) => !t.has(e.id));
          r.forEach((e) => a.removed.delete(e));
          const n = a.pending.length > 0 || a.removed.size > 0;
          n && a.changed === b && a.changed++;
          m(a);
          u(a, n ? "Сохраняем вложения…" : "Черновик сохранён");
          i();
          a.changed === b ? removeLocalDraft(c, a.id, v).catch(() => {}) : d(a).catch(() => {});
        })
        .catch((e) => {
          throw (u(a, e.message), e);
        })
        .finally(() => {
          a.saving = null;
        });
      return a.saving;
    }
    async function b(e) {
      if ((clearTimeout(l), !e)) return;
      const a = e.saving;
      for (
        await f(e), a && (await f(e));
        !e.sending && !e.unknown && e.savedAt !== e.changed && (e.pending.length || e.removed.size);

      )
        await f(e);
    }
    function h() {
      if (!o || o.unknown || o.sending) return;
      const e = o;
      ++e.changed;
      (e.localWrite = d(e)).catch((a) => u(e, a.message));
      clearTimeout(l);
      l = setTimeout(() => {
        b(e).catch(() => {});
      }, 650);
    }
    function g(t = {}) {
      e.modal(
        t.id ? "Черновик" : t.replyAddress ? "Ответ на письмо" : "Новое письмо",
        `<form id="mail-compose" class="form-grid mail-compose" data-form="mpeiMailSend">\n      <label class="mail-compose-field"><span>От</span><select name="from" aria-label="Отправитель"><option value="${esc(a)}">${esc(a)}</option></select></label>\n      <label class="mail-compose-field"><span>Кому</span><input name="to" type="email" inputmode="email" maxlength="254" value="${esc(t.to || "")}" required autocomplete="off"></label>\n      <details class="mail-contact-details"><summary>Найти преподавателя</summary>${ya("mail-compose-contact", "to")}</details>\n      <label class="mail-compose-field"><span>Тема</span><input name="subject" maxlength="180" value="${esc(t.subject || "")}"></label>\n      <label class="mail-compose-field mail-compose-body"><span class="sr-only">Письмо</span><textarea name="text" rows="8" maxlength="25000" placeholder="Напишите письмо">${esc(t.text || "")}</textarea></label>\n      <input name="files[]" type="file" multiple hidden aria-label="Вложения">\n      <ul class="mail-compose-files" data-compose-files hidden></ul>\n      <p class="mail-draft-state" data-draft-state role="status"></p>\n    </form>`
      );
      const n = document.querySelector("#mail-compose"),
        i = n.closest("dialog");
      i.classList.add("mail-compose-dialog");
      const l = i.querySelector(".modal-head");
      if (
        ((l.querySelector('[data-action="closeModal"]').dataset.action = "closeMailComposer"),
        l.insertAdjacentHTML(
          "beforeend",
          `<div class="row mail-compose-tools">\n      <button class="icon-btn" type="button" data-action="attachMail" aria-label="Прикрепить файлы">${icon("attachment")}</button>\n      <button type="submit" form="mail-compose" class="btn primary" aria-label="Отправить" ${t.sending ? "disabled" : ""}>${icon("send")}<span>Отправить</span></button></div>`
        ),
        (o = {
          form: n,
          id: t.id || crypto.randomUUID(),
          revision: t.revision || 0,
          saved: t.files || [],
          removed: new Set(t.removed ?? []),
          pending: t.pending ?? [],
          changed: t.changed ?? 0,
          savedAt: t.savedAt ?? 0,
          saveKey: t.saveKey,
          saveKeyUpdate: t.saveKeyUpdate,
          inReplyTo: t.inReplyTo,
          replyAddress: t.replyAddress || t.to || "",
          unknown: true === t.sending,
          sending: false,
        }),
        m(o),
        o.unknown
          ? u(o, "Результат отправки неизвестен. Проверьте «Отправленные».")
          : o.revision && u(o, "Черновик сохранён"),
        n.addEventListener("input", ({ target: e }) => {
          ["to", "subject", "text"].includes(e.name) && h();
        }),
        n.elements["files[]"].addEventListener("change", ({ target: e }) => {
          const a = [...e.files];
          e.value = "";
          o.pending.push(...a.map((e) => ({ id: crypto.randomUUID(), file: e })));
          m(o);
          h();
        }),
        o.unknown)
      )
        for (const e of n.elements) e.disabled = true;
      t.replyAddress && (n.elements.text.focus(), n.elements.text.setSelectionRange(0, 0));
    }
    e.actions.composeMpeiMail = () => g();
    e.actions.replyMpeiMail = () => {
      const e = A && Ia(A);
      e && g(e);
    };
    e.actions.openMailDraft = async (s) => {
      g(
        (await localDraft(c, a, s.dataset.id)) ??
          (await e.api(p(s.dataset.id) + (t ? "?" + new URLSearchParams(n) : "")))
      );
    };
    e.actions.recoverMailDraft = async () => {
      const t = await localDrafts(c, a, false);
      t.length
        ? e.modal(
            "Черновики на устройстве",
            t
              .map(
                (e) =>
                  '<button class="btn wide" type="button" data-action="openMailDraft" data-id="' +
                  esc(e.id) +
                  '">' +
                  esc(e.subject || "Без темы") +
                  "</button>"
              )
              .join("")
          )
        : e.toast("Нет черновиков, ожидающих синхронизации.");
    };
    e.actions.deleteMailDraft = async (a) => {
      try {
        await e.api(p(a.dataset.id), {
          method: "DELETE",
          body: { revision: Number(a.dataset.revision), ...n },
        });
      } catch (e) {
        throw e.details?.mysqlCode
          ? new Error(
              `Не удалось удалить черновик. MySQL ${e.details.mysqlCode}. Код запроса ${e.correlationId}.`
            )
          : e;
      }
      await removeLocalDraft(c, a.dataset.id);
      await i();
      e.toast("Черновик удалён.");
    };
    e.actions.closeMailComposer = async () => {
      o?.sending || o?.submitPending || (navigator.onLine ? await b(o) : await d(o), e.closeModal());
    };
    e.actions.attachMail = () => o?.form.elements["files[]"].click();
    e.actions.removeMailAttachment = (e) => {
      if (!o || o.unknown || o.sending) return;
      const a = o,
        t = a.pending.find((a) => a.id === e.dataset.key),
        n = () => {
          if (o !== a) return;
          const n = t?.savedId || ("saved" === e.dataset.kind ? e.dataset.key : null);
          n ? a.removed.add(n) : (a.pending = a.pending.filter((e) => e !== t));
          m(a);
          h();
        };
      return a.saving ? a.saving.then(n) : n();
    };
    e.beforeLeave = async () => {
      const e = o;
      if (!e) return;
      if (e.sending || e.unknown || e.submitPending || e.changed === e.savedAt) return;
      const a = e.saving ? e.localWrite : null,
        t = b(e);
      t.catch(() => {});
      if (!(await (a ?? e.localWrite)?.catch(() => null)))
        try {
          await t;
        } catch (a) {
          const t = e.form.closest("dialog");
          t?.isConnected && !t.open && t.showModal();
          throw a;
        }
    };
    const v = () => {
        document.hidden && f(o, true).catch(() => {});
      },
      y = () => b(o).catch(() => {});
    window.addEventListener("online", y);
    document.addEventListener("visibilitychange", v);
    ka(e, h);
    const $ = e.onModalClose;
    e.onModalClose = () => {
      $?.();
      o?.form.closest("dialog")?.open || b(o).catch(() => {});
    };
    const w = e.cleanup;
    e.cleanup = () => {
      w?.();
      window.removeEventListener("online", y);
      document.removeEventListener("visibilitychange", v);
      clearTimeout(l);
    };
    e.actions["form:mpeiMailSend"] = async (t, s) => {
      const l = "Отправка не подтверждена. Проверьте «Отправленные» перед повторной отправкой.",
        m = o;
      if (m.unknown) throw new Error(l);
      if (!(t.get("text").trim() || m.saved.length - m.removed.size + m.pending.length))
        throw new Error("Введите текст или прикрепите файл.");
      const p = [...s.elements].filter((e) => !e.disabled);
      m.submitPending = !0;
      p.forEach((e) => {
        e.disabled = !0;
      });
      try {
        await b(m);
        m.sending = !0;
        await d(m);
        const t = await e.api("/mail/send", {
          method: "POST",
          body: { from: a, draftId: m.id, revision: m.revision, ...n },
        });
        if (!t.sent) {
          m.unknown = true;
          u(m, l);
          throw new Error(l);
        }
        await removeLocalDraft(c, m.id).catch(() => {});
        o = null;
        e.closeModal();
        e.toast(
          !1 === t.copySaved
            ? "Письмо отправлено. Копию в «Отправленных» сохранить не удалось."
            : "Письмо отправлено."
        );
        i();
        "sent" === r.folder && C(!0);
      } catch (e) {
        throw m.sending &&
          (0 === e.status ||
            [503, 504].includes(e.status) ||
            "MPEI_MAIL_DELIVERY_UNKNOWN" === e.code ||
            (502 === e.status && "INVALID_RESPONSE" === e.code))
          ? ((m.unknown = true), u(m, l), new Error(l))
          : e;
      } finally {
        m.submitPending = !1;
        m.sending = !1;
        m.unknown ||
          p.forEach((e) => {
            e.disabled = !1;
          });
      }
    };
  })(e, a.address, () => b && L());
  const U = e.cleanup,
    k = () => {
      clearTimeout(g);
      if (M || document.hidden || !navigator.onLine || v) return;
      const delay = (j ? 3000 : 30000) - (Date.now() - lastCheck);
      if (delay > 0) g = setTimeout(C, delay);
      else C();
    };
  e.cleanup = () => {
    M = !0;
    $?.abort();
    clearTimeout(g);
    U();
    document.removeEventListener("visibilitychange", k);
    window.removeEventListener("online", k);
  };
  e.actions["form:mailFilter"] = (a) => {
    const t = String(a.get("course")).trim();
    if (t && t.length < 3) throw new Error("Введите не менее трёх символов названия дисциплины.");
    return e.navigate(
      P({
        ...r,
        after: null,
        page: 0,
        course: t,
        teacher: a.get("teacher"),
        subject: String(a.get("subject")).trim(),
      })
    );
  };
  e.actions.reloadMpeiMail = () => (m ? e.refresh() : C(true));
  e.actions.changeMailFlag = async (a) => {
    const { uid: t, validity: n, flag: s, folder: i } = a.dataset,
      o = "true" === a.dataset.value;
    await f(t, n, s, o, i);
    if (s === "read") e.refreshUnread();
    a.closest("[data-mail-reader]") ? (a.outerHTML = F(s, !o, t, n, !1, i)) : await L();
  };
  let R,
    D = "";
  e.actions.changeMailVisibility = async (a) => {
    const { uid: n, validity: s, folder: i } = a.dataset,
      o = "true" === a.dataset.visible;
    if (!t) throw new Error("Обновите почту, чтобы подтвердить подключённый ящик.");
    ++x;
    $?.abort();
    await e.api("/mail/message/visibility", { method: "PATCH", body: { ...p(n, s, i), visible: o } });
    M ||
      (e.toast(o ? "Письмо возвращено в список." : "Письмо скрыто."),
      m ? await e.navigate(P({ ...r, page: 0 }), !0) : await L());
  };
  e.actions.mailReadAll = async () => {
    const a = await e.api("/mail/read-all", { method: "POST", body: { folder: r.folder, ...n } });
    M ||
      ("inbox" === r.folder && e.setMailUnread?.(a.unread),
      await L(),
      e.refreshUnread().catch(() => {}),
      e.toast("Письма отмечены прочитанными."));
  };
  try {
    if (m) {
      if (null !== u && u !== t) throw new Error("Письмо принадлежит другому почтовому ящику.");
      const n = new URLSearchParams(p(i.get("uid"), i.get("validity"))),
        s = await e.api(`/mail/message?${n}`);
      A = s;
      R = Da(s, r, n);
      e.mounted = () => {
        "inbox" === r.folder && e.setMailUnread?.(a.unread);
        const notice = i.get("notice");
        const updates = [];
        if (Pa.test(notice || "")) {
          updates.push(e.api(`/notifications/${encodeURIComponent(notice)}/read`, { method: "PATCH", body: {} }));
        }
        const n = document.querySelector("[data-mail-reader] [data-flag=read]");
        if (s.unread && n && d !== "sent") {
          n.disabled = true;
          updates.push(f(s.uid, i.get("validity"), "read", true)
            .then(() => {
              n.isConnected && (n.outerHTML = F("read", !1, s.uid, i.get("validity"), !1, d));
            })
            .catch((error) => {
              n.isConnected && (n.disabled = false);
              throw error;
            }));
        }
        if (updates.length) Promise.allSettled(updates).then((results) => {
          if (results.some((result) => result.status === "fulfilled")) e.refreshUnread();
        });
      };
    } else {
      const t = await e.api(h);
      w = t.checked;
      b ||
        c ||
        (D = `<button class="btn mail-read-all" type="button" data-action="mailReadAll" data-mail-read-all aria-label="Прочитать всё" title="Прочитать всё"${true === t.hasUnread ? "" : " hidden"}>${icon("check")}<span class="desktop-label">Прочитать всё</span></button>`);
      y = S(t);
      e.mounted = () => {
        e.setMailUnread?.(a.unread);
        b ||
          (document.addEventListener("visibilitychange", k),
          window.addEventListener("online", k),
          (lastCheck = t.complete ? Math.min(Date.now(), Date.parse(t.lastSyncedAt) || 0) : 0),
          k());
      };
      const n = Object.entries(ha)
        .map(
          ([e, a]) =>
            `<a class="tab ${e === r.state ? "active" : ""}"\n        href="${esc(P({ ...r, after: null, page: 0, state: e }))}" ${e === r.state ? 'aria-current="page"' : ""}>${a}</a>`
        )
        .join("");
      R = `${
        b
          ? ""
          : `<nav class="tabs mail-state-tabs" aria-label="Состояние писем">${n}</nav>${(function (e) {
              const a = e.teacher || e.subject || e.course;
              return `<details class="mail-filters" ${a ? "open" : ""}><summary>${icon("search")}Фильтры</summary>\n    <form class="form-grid mail-filter-form" data-form="mailFilter">\n      <div class="mail-filter-fields">\n        <label class="field">Дисциплина<input name="course" type="search" maxlength="120" value="${esc(e.course)}"></label>\n        <label class="field">Тема письма<input name="subject" type="search" maxlength="120" value="${esc(e.subject)}"></label>\n        <label class="field">Почта преподавателя<input name="teacher" type="email" maxlength="254" value="${esc(e.teacher)}"></label>\n      </div>\n      <details class="mail-contact-details"><summary>Найти адрес в БАРС</summary>${ya("mail-filter", "teacher")}</details>\n      <div class="row"><button class="btn primary" type="submit">Применить</button>\n        ${a ? `<a class="btn" href="${esc(P({ folder: e.folder, state: e.state }))}">Сбросить</a>` : ""}</div>\n    </form>\n  </details>`;
            })(r)}`
      }\n        <p class="muted small mail-sync" data-mail-sync role="status" hidden></p><div data-mail-list>${y}</div>`;
    }
  } catch (a) {
    if ("AUTH_REQUIRED" === a.code) throw a;
    const t =
      "MPEI_MAIL_AUTH" === a.code || "MPEI_MAIL_CONNECT" === a.code
        ? '<button class="btn" type="button" data-action="reconnectBars">Войти в БАРС</button>'
        : m
          ? `<a class="btn" href="${esc(P(r))}">К списку писем</a>`
          : '<button class="btn" type="button" data-action="retryMailPage">Обновить</button>';
    e.actions.retryMailPage = () => e.refresh();
    R = `<section class="card">${empty("Не удалось загрузить почту", a.message, "mail", t)}</section>`;
  }
  (await hasLocalDrafts(e.state.user.id, a.address).catch(() => false)) &&
    (D += '<button class="btn" type="button" data-action="recoverMailDraft">Черновики на устройстве</button>');
  const q = Object.entries(ea)
    .map(
      ([e, [a, t]]) =>
        `<a class="mail-folder ${e === r.folder ? "active" : ""}"\n    href="${esc(P({ folder: e }))}" ${e === r.folder ? 'aria-current="page"' : ""}>${icon(t)}<span>${a}</span>${"inbox" === e ? '<span class="nav-unread-count" data-unread="mail" hidden></span>' : ""}</a>`
    )
    .join("");
  return `<div class="mail-overview">${heading("Почта МЭИ", a.address, `<button class="icon-btn" type="button" data-action="reloadMpeiMail" aria-label="Обновить почту">${icon("refresh")}</button>${D}\n    <button class="btn primary mail-new" type="button" data-action="composeMpeiMail" aria-label="Написать письмо">${icon("edit")}<span>Написать</span></button>`)}<div class="mail-shell"><nav class="mail-rail" aria-label="Почтовые папки">\n    ${q}</nav><div class="mail-main stack">${R}</div></div></div>`;
}
