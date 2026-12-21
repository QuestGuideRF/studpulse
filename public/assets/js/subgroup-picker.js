import { esc } from "./ui.js?v=116";
export function subgroupFields(e, t = {}) {
  return e
    .map(({ id: e, title: s, choices: o }) => {
      const r = t[e] || "",
        i = r && !o.some((e) => e.id === r);
      return `<label class="field">${esc(s)}<select name="subgroup-${esc(e)}">\n      <option value="">Все подгруппы</option>\n      ${i ? `<option value="${esc(r)}" selected>Сохранённый выбор</option>` : ""}\n      ${o.map((e) => `<option value="${esc(e.id)}" ${r === e.id ? "selected" : ""}>${esc([e.label, ...e.teachers.filter((t) => t !== e.label)].join(" · "))}</option>`).join("")}\n    </select></label>`;
    })
    .join("");
}
const b = new Set();
let m = false;
const h = (e, t) =>
  e.subgroupPromptGroup === t ||
  (e.subgroups?.group === t && Object.entries(e.subgroups).some(([e, t]) => "group" !== e && t));
export async function offerSubgroups(e, t) {
  const s = e.state.user;
  if (s?.barsConnected && e.state.settings && navigator.onLine && !m && !b.has(s.id)) {
    m = true;
    try {
      const { group: o, items: r } = await e.api("/schedule/subgroups");
      if (!o || !t() || e.state.user?.id !== s.id) return;
      const i = r.filter(({ choices: e }) => e.length);
      if (h(e.state.settings, o)) return void b.add(s.id);
      if (!i.length) return;
      b.add(s.id);
      let n = false;
      e.actions["form:chooseSubgroups"] = async (t, r, a) => {
        if (n) return;
        const u = "later" === a.submitter?.value,
          l = Object.fromEntries(i.map(({ id: e }) => [e, t.get(`subgroup-${e}`)]).filter(([, e]) => e));
        if (!u && !Object.keys(l).length)
          throw new Error("Выберите хотя бы одного преподавателя или ответьте позже.");
        n = true;
        try {
          await (async function (t) {
            const r = (s, r) =>
              e.api("/settings", {
                method: "PATCH",
                body: {
                  revision: r,
                  preferences: {
                    ...s,
                    subgroupPromptGroup: o,
                    ...(t ? { subgroups: { group: o, ...t } } : {}),
                  },
                },
              });
            let i;
            try {
              i = await r(e.state.settings, e.state.settingsRevision);
            } catch (t) {
              if ("VERSION_CONFLICT" !== t.code) throw t;
              const n = await e.api("/settings");
              if (e.state.user?.id !== s.id) return;
              i = h(n.preferences, o) ? n : await r(n.preferences, n.revision);
            }
            e.state.user?.id === s.id &&
              ((e.state.settings = i.preferences),
              (e.state.settingsRevision = i.revision),
              e.applyPreferences(i.preferences),
              document.querySelector('dialog[open] [data-form="chooseSubgroups"]') &&
                (e.closeModal(), t && (await e.refresh())));
          })(u ? null : l);
        } finally {
          n = false;
        }
      };
      e.modal(
        "Кто ведёт занятия в вашей подгруппе?",
        `<form class="form-grid" data-form="chooseSubgroups">\n      ${subgroupFields(i)}\n      <button type="submit" class="btn primary">Сохранить</button>\n      <button type="submit" class="btn" value="later">Отвечу позже в настройках</button>\n    </form>`
      );
    } finally {
      m = false;
    }
  }
}
