import { empty, esc } from "./ui.js?v=116";
function weeklyTable(e) {
  const t = (e) => /^\d{1,2}$/.test(e.text),
    r = e.findIndex((e) => e.filter(t).length >= 6 && e.every((e) => e.header || t(e)));
  if (r < 1) return "";
  const a = e[0].reduce((e, t) => e + Number(t.colspan || 1), 0);
  if (a < 8) return "";
  const s = (e) => e.replace(/\s*получить оценку ПА\s*$/iu, "").trim(),
    n = (e, t) =>
      `<tr>${e
        .map((e, a) => {
          const n = 0 === a && t !== r && 1 === Number(e.colspan) && e.text.trim(),
            l = t <= r || n ? "th" : "td";
          return `<${l}${"th" === l ? ` scope="${t <= r ? "col" : "row"}"` : ""}${n ? ' class="summary-subject"' : ""} colspan="${Number(e.colspan) || 1}" rowspan="${Number(e.rowspan) || 1}">${esc(n ? s(e.text) : e.text)}</${l}>`;
        })
        .join("")}</tr>`;
  return `<div class="table-wrap summary-scroll" tabindex="0" role="region" aria-label="Оценки по неделям"><table class="data-table bars-table summary-table"><colgroup><col class="summary-subject-col"><col span="${a - 1}"></colgroup><thead>${e
    .slice(0, r + 1)
    .map(n)
    .join("")}</thead><tbody>${e
    .slice(r + 1)
    .map((t, a) => {
      const l = t.filter((e) => e.text.trim()),
        o = e[r + 2 + a]?.[0]?.text;
      return 1 === l.length && Number(l[0].colspan) > 1 && o && s(l[0].text) === s(o) ? "" : n(t, r + 1 + a);
    })
    .join("")}</tbody></table></div>`;
}
export function renderBarsBlocks(e, t, r = weeklyTable) {
  const a = e.details?.blocks || [];
  if (!a.length) return `<section class="card">${empty("Записей пока нет", "", "file")}</section>`;
  return `<section class="card card-pad bars-content">${a
    .map((e) => {
      if ("heading" === e.kind) return `<h3>${esc(e.text)}</h3>`;
      if ("text" === e.kind) return `<p>${esc(e.text)}</p>`;
      if ("table" !== e.kind) return "";
      const a = r(e.rows);
      if (a) return a;
      const s = e.rows
        .map(
          (e) =>
            `<tr>${e
              .map((e) => {
                const t = e.header ? "th" : "td";
                return `<${t}${e.text.length > 24 && 1 === Number(e.colspan) ? ' class="bars-cell-long"' : ""} colspan="${Number(e.colspan) || 1}" rowspan="${Number(e.rowspan) || 1}">${esc(e.text)}</${t}>`;
              })
              .join("")}</tr>`
        )
        .join("");
      return `<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(t)}"><table class="data-table bars-table"><tbody>${s}</tbody></table></div>`;
    })
    .join("")}</section>`;
}
