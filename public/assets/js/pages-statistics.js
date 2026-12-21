import { icon } from "./icons.js?v=115";
import { empty, esc, heading } from "./ui.js?v=116";
import { formatDate, time } from "./time.js?v=112";
import { renderBarsBlocks } from "./bars-blocks.js?v=4";
export function ratingTabs(e) {
  return `<nav class="tabs study-source-tabs rating-tabs" aria-label="Разделы рейтинга">${[
    ["bars", "Мой рейтинг БАРС"],
    ["group", "Рейтинг группы"],
  ]
    .map(
      ([a, s]) =>
        `<a class="tab ${a === e ? "active" : ""}" href="/rating?view=${a}" ${a === e ? 'aria-current="page"' : ""}>${s}</a>`
    )
    .join("")}</nav>`;
}
function D() {
  return `<button class="icon-btn" data-action="refreshStatistics" aria-label="Обновить">${icon("refresh")}</button>`;
}
function bindRefresh(e, a) {
  e.actions.refreshStatistics = async (s) => {
    const t = e.state.cacheOwner,
      n = () => s.isConnected && e.state.cacheOwner === t,
      i = await e.api(`/${a}?fresh=1`);
    n() && (await e.refresh({ statistics: { resource: a, data: i } }));
  };
}
function L(e) {
  return e?.observedAt ? `Обновлено в ${time(e.observedAt)}` : "";
}
const metricFormat = new Intl.NumberFormat("ru", { maximumFractionDigits: 6 });
function u(e) {
  return metricFormat.format(Number(e));
}
function I(e, a, s) {
  const t = new URL(e, location.origin);
  t.searchParams.set(a, s);
  return t.pathname + t.search;
}
export function renderAbsenceBars(e, a = "all", t = String) {
  const n = e
      .map((e) => ({
        ...e,
        count:
          "excused" === a
            ? e.excused
            : "unexcused" === a
              ? e.total - e.excused - (e.unclassified || 0)
              : e.total,
      }))
      .filter((e) => e.count > 0)
      .sort((e, a) => a.count - e.count),
    i = n[0]?.count || 1;
  return n
    .map((e) => {
      const n =
        "excused" === a || e.excused === e.total ? "excused" : e.unclassified === e.total ? "unknown" : "";
      return `<div class="absence-subject">\n      <div><span>${esc(e.title)}</span><strong>${esc(t(e.count))}</strong></div>\n      <progress class="absence-bar ${n}" value="${e.count}" max="${i}" aria-label="${esc(e.title)}"></progress>\n    </div>`;
    })
    .join("");
}
export function renderAttendance(e, a, t = "/attendance") {
  bindRefresh(e, "attendance");
  const n = a?.details?.attendance,
    i = !(!n?.summaryAvailable && !n?.detailsAvailable),
    r = a?.details?.blocks?.some((e) => "table" === e.kind),
    c = heading(
      "Пропуски",
      a?.details?.stale && a.observedAt ? `Последнее обновление в ${time(a.observedAt)}` : L(a),
      D()
    );
  if (!i)
    return `<div class="attendance-overview">${c}${r ? renderBarsBlocks(a, "Посещаемость") : `<section class="card">${empty("Посещаемость пока недоступна", "Попробуй обновить данные.", "attendance", '<button class="btn" type="button" data-action="refreshStatistics">Обновить данные</button>')}</section>`}</div>`;
  const l = new URLSearchParams(location.search).get("filter"),
    o = "excused" === l || "unexcused" === l ? l : "all",
    { total: d, excused: u, unclassified: $ = 0 } = n,
    p = [
      ["all", "Всего", d],
      ["unexcused", "Без УП", d - u - $],
      ["excused", "УП", u],
    ],
    m = `<nav class="absence-filters" aria-label="Фильтр пропусков">\n    ${p.map(([e, a, n]) => `<a class="absence-filter ${e}${o === e ? " active" : ""}" href="${esc("all" === e ? t : I(t, "filter", e))}" ${o === e ? 'aria-current="page"' : ""}>\n      <strong>${"all" !== e && $ ? (n ? `${n}+` : "—") : n}</strong>\n      <span>${a}</span>\n    </a>`).join("")}\n  </nav>`;
  if (!d && !n.absences?.length)
    return `<div class="attendance-overview">${c}${m}<section class="card">${empty("Пропусков нет", "", "check")}</section></div>`;
  const v = renderAbsenceBars(n.subjects || [], o),
    b = (n.absences || []).filter((e) => "all" === o || e.excused === ("excused" === o)),
    g = b
      .map((e) => {
        const a = true === e.excused ? "excused" : false === e.excused ? "unexcused" : "unknown",
          t = { excused: "УП", unexcused: "Без УП", unknown: "Причина не указана" }[a],
          n = [e.type, e.teacher, e.time?.replace(/\s*[-–—]\s*/u, "–")].filter(Boolean).join(" · ");
        return `<li class="absence-record ${a}">\n      <div class="absence-date"><time datetime="${esc(e.date)}">${esc(formatDate(e.date, { day: "2-digit", month: "2-digit" }))}</time>${e.slot ? `<span>${esc(e.slot)} пара</span>` : ""}</div>\n      <div class="absence-description"><strong>${esc(e.title)}</strong>${n ? `<p>${esc(n)}</p>` : ""}</div>\n      <span class="absence-status">${t}</span>\n    </li>`;
      })
      .join(""),
    f = p.find(([e]) => e === o)[2],
    x = f
      ? "В сводке есть количество пропусков. Подробности о парах пока недоступны."
      : $
        ? "Есть пропуски без уточнения причины. Они видны во вкладке «Всего»."
        : "Пропусков нет.",
    y =
      r && f && !g
        ? `<details class="attendance-table"><summary>Таблица БАРС</summary>${renderBarsBlocks(a, "Посещаемость")}</details>`
        : "";
  return `<div class="attendance-overview">${c}\n    ${m}\n    <div class="attendance-panels">\n      <section class="card absence-section"><h2>По предметам</h2>${v || '<p class="muted">Нет записей по выбранной причине.</p>'}</section>\n      <section class="card absence-section"><h2>${"all" === o ? "Все пропуски" : "excused" === o ? "По уважительной причине" : "Без уважительной причины"}</h2>${g ? `<ul class="absence-list">${g}</ul>` : `<p class="muted">${x}</p>`}${g && f > b.length ? `<p class="absence-partial">Показано занятий: ${b.length} из ${f}</p>` : ""}${y}</section>\n    </div>\n  </div>`;
}
export function renderRating(e, a, t = "/rating") {
  bindRefresh(e, "rating");
  const n = heading("Рейтинг", L(a), D()),
    i =
      a.details?.metrics ||
      a.items
        .map((e, a) => ({ id: String(a), label: e.label || "Показатель", value: e.value }))
        .filter((e) => null != e.value);
  if (!i.length) return n + renderBarsBlocks(a, "Рейтинг");
  const r = new URLSearchParams(location.search).get("metric"),
    c = i.find((e) => e.id === r) || i[0],
    l = (a.details?.history || [])
      .filter((e) => e.metric === c.id)
      .map((e) => ({ ...e, day: Date.parse(e.date), score: Number(e.value) }))
      .filter((e) => Number.isFinite(e.day) && Number.isFinite(e.score))
      .sort((e, a) => e.day - a.day),
    o = l.length ? Math.min(...l.map((e) => e.score)) : 0,
    d = l.length ? Math.max(...l.map((e) => e.score)) : 0,
    $ = (l.at(-1)?.day ?? 0) - (l[0]?.day ?? 0) || 1,
    p = d - o,
    m = l.map((e, a) => ({
      ...e,
      index: a,
      previous: l[a - 1] || null,
      x: (20 + ((e.day - l[0].day) / $) * 600).toFixed(2),
      y: (p ? 128 - ((e.score - o) / p) * 106 : 74).toFixed(2),
    }));
  e.actions.ratingPoint = (a) => {
    const t = m[Number(a.dataset.value)];
    if (!t) return;
    const n = t.explanation || null,
      i = n?.previousValue ?? t.previous?.score ?? null,
      r = null === i ? null : t.score - Number(i),
      l = null === r || Math.abs(r) < 5e-7 ? "neutral" : r > 0 ? "positive" : "negative",
      o =
        null === r
          ? "Нет предыдущего замера"
          : Math.abs(r) < 5e-7
            ? "0 баллов"
            : `${r > 0 ? "+" : "−"}${u(Math.abs(r))} балла`,
      d = Array.isArray(n?.events) ? n.events : [],
      $ =
        ((v = "События по данным БАРС"),
        (b = d.filter((e) => "inferred" !== e.confidence)),
        b.length
          ? `<h3>${v}</h3><ul>${b
              .map((e) => {
                const a = e.date ? esc(formatDate(e.date, { day: "numeric", month: "long" })) + " · " : "",
                  t = e.timingUncertain
                    ? e.dateOnly
                      ? " БАРС указал дату события без времени."
                      : " Снимки не показывают точное время изменения."
                    : "";
                return `<li>${a}${esc(e.message || e.title || "Изменение в ведомости")}${esc(t)}</li>`;
              })
              .join("")}</ul>`
          : ""),
      p =
        n?.summary ||
        ("neutral" === l && null !== r
          ? "study" === c.id
            ? "Рейтинг не изменился."
            : "Значение не изменилось."
          : c.label);
    var v, b;
    e.modal(
      "study" === c.id ? "Динамика учебного рейтинга" : c.label,
      `<article class="rating-point-dialog"><time>${esc(formatDate(t.date))}</time><div class="rating-point-values"><div><span>Предыдущее значение</span><strong>${null === i ? "—" : esc(u(i))}</strong></div><div><span>Новое значение</span><strong>${esc(u(t.score))}</strong></div><div class="rating-point-change ${l}"><span>Изменение</span><strong>${esc(o)}</strong></div></div><p class="rating-point-summary">${esc(p)}</p>${$}</article>`
    );
  };
  const v = l.length ? l.at(-1).score - l[0].score : null,
    b =
      null === v
        ? "История пока не сохранена"
        : Math.abs(v) < 5e-7
          ? "Без изменений"
          : `${v > 0 ? "+" : "−"}${u(Math.abs(v))} за период`,
    g =
      m.length < 2
        ? '<p class="muted">График появится после двух замеров в разные дни.</p>'
        : `<div class="chart-meta"><span>${esc(b)}</span><span>${esc(u(o))}–${esc(u(d))}</span></div><svg class="rating-chart" viewBox="0 0 640 150" role="group" aria-label="История: ${esc(c.label)}"><path class="chart-gridline" d="M20 22H620 M20 75H620 M20 128H620"/><polyline points="${m.map((e) => `${e.x},${e.y}`).join(" ")}"/>${m.map((e) => `<g class="rating-point" role="button" tabindex="0" data-action="ratingPoint" data-value="${e.index}" aria-label="${esc(formatDate(e.date))}, значение ${esc(u(e.score))}; открыть подробности"><circle class="rating-point-hit" cx="${e.x}" cy="${e.y}" r="13"/><circle class="rating-point-dot" cx="${e.x}" cy="${e.y}" r="4"/><title>${esc(formatDate(e.date))} · ${esc(u(e.score))}</title></g>`).join("")}</svg><div class="chart-meta"><span>${esc(formatDate(l[0].date))}</span><span>${esc(formatDate(l.at(-1).date))}</span></div>`;
  return (
    n +
    `<div class="statistics"><div class="stats-grid">${i
      .map((e) => {
        const a = `<strong>${esc(u(e.value))}</strong><span>${esc(e.label)}</span>`;
        return `<a class="stat-card ${esc(e.id)}${e.id === c.id ? " accented" : ""}" href="${esc(I(t, "metric", e.id))}" ${e.id === c.id ? 'aria-current="page"' : ""}>${a}</a>`;
      })
      .join("")}</div><section class="card card-pad stat-section"><h2>Динамика</h2>${g}</section></div>`
  );
}
