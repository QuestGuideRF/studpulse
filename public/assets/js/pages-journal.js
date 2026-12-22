import { esc } from "./ui.js?v=116";
import { barsJournal } from "./pages-journal-bars.js?v=122";
async function announcements(ctx) {
  if (!ctx.state.user.group?.canManageContent) return "";
  const response = await ctx.api("/announcements").catch(() => null);
  return response
    ? ((ctx.actions["form:announcement"] = async (t) => {
        await ctx.api("/headman/announcements", {
          method: "POST",
          body: { title: t.get("title"), body: t.get("body") },
        });
        ctx.toast("Объявление опубликовано");
        await ctx.refresh();
      }),
      `<details class="card card-pad"><summary>Объявления группы</summary>
    <form data-form="announcement" class="form-grid mt"><label class="field">Заголовок<input name="title" required maxlength="180"></label><label class="field">Текст<textarea name="body" required maxlength="20000"></textarea></label><button class="btn" type="submit">Опубликовать</button></form>
    ${response.items.map((a) => `<div class="setting-row"><div><h3>${esc(a.title)}</h3><p>${esc(a.body)}</p></div></div>`).join("")}
  </details>`)
    : "";
}
export async function renderPage(ctx) {
  const [classes, announcementsHtml] = await Promise.all([ctx.api("/headman/classes"), announcements(ctx)]);
  return barsJournal(ctx, classes, announcementsHtml);
}
