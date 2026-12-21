import { esc } from "./dom.js?v=118";
export const field = (t, o) => `<label class="field">${esc(t)}${o}</label>`,
  input = (t, o, e = "", r = "") => field(t, `<input name="${esc(o)}" value="${esc(e)}" ${r}>`),
  select = (t, o, e, r) =>
    field(
      t,
      `<select name="${esc(o)}">${Object.entries(e)
        .map(([s, c]) => `<option value="${esc(s)}" ${String(r) === s ? "selected" : ""}>${esc(c)}</option>`)
        .join("")}</select>`
    ),
  check = (t, o, e) =>
    `<label class="check-field"><input type="checkbox" name="${esc(o)}" ${e ? "checked" : ""}> ${esc(t)}</label>`,
  num = (t, o, e, r, s, c = 1) => input(t, o, e, `type="number" min="${r}" max="${s}" step="${c}" required`),
  color = (t, o, e) => input(t, o, e, 'type="color"'),
  textarea = (t, o, e = "", r = "") => field(t, `<textarea name="${esc(o)}" ${r}>${esc(e)}</textarea>`),
  row = (...t) => `<div class="form-row">${t.join("")}</div>`,
  actions = (t) =>
    `<div class="action-list">${t.map(([o, e, r, s = ""]) => `<button type="button" class="${s}" data-action="${esc(o)}">${r}${esc(e)}</button>`).join("")}</div>`;
export function readColor(t, o) {
  const e = String(t ?? "").trim();
  if (/^#[\da-f]{6}$/i.test(e)) return e.toLowerCase();
  const r = /^(?:rgb\()?\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)?$/i.exec(e);
  if (r && r.slice(1).every((s) => +s <= 255))
    return (
      "#" +
      r
        .slice(1)
        .map((s) => (+s).toString(16).padStart(2, "0"))
        .join("")
    );
  if (!e) return String(o);
  throw new Error("Укажите цвет в HEX (#AABBCC) или RGB (170, 187, 204).");
}
