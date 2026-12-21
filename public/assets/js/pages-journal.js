import { esc } from "./ui.js?v=116";
import { barsJournal } from "./pages-journal-bars.js?v=120";
async function W(a) {
  if (!a.state.user.group?.canManageContent) return "";
  const t = await a.api("/announcements").catch(() => null);
  return t
    ? ((a.actions["form:announcement"] = async (t) => {
        await a.api("/headman/announcements", {
          method: "POST",
          body: { title: t.get("title"), body: t.get("body") },
        });
        a.toast("Объявление опубликовано");
        await a.refresh();
      }),
      `<details class="card card-pad"><summary>Объявления группы</summary>\n    <form data-form="announcement" class="form-grid mt"><label class="field">Заголовок<input name="title" required maxlength="180"></label><label class="field">Текст<textarea name="body" required maxlength="20000"></textarea></label><button class="btn" type="submit">Опубликовать</button></form>\n    ${t.items.map((a) => `<div class="setting-row"><div><h3>${esc(a.title)}</h3><p>${esc(a.body)}</p></div></div>`).join("")}\n  </details>`)
    : "";
}
export async function renderPage(a) {
  const [t, e] = await Promise.all([a.api("/headman/classes"), W(a)]);
  return barsJournal(a, t, e);
}
