import { endpoint } from "./api.js?v=130";
import { esc } from "./ui.js?v=116";
export function avatarHtml(t, e, a, o = "") {
  const i = String(e || "")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((t) => [...t][0])
      .join("")
      .toLocaleUpperCase("ru"),
    r = a
      ? `<img src="${esc(endpoint(`/profile/avatar/${encodeURIComponent(t)}?v=${encodeURIComponent(a)}`))}" alt="" decoding="async">`
      : "";
  return `<div class="profile-avatar ${o}" aria-hidden="true"><span>${esc(i || "·")}</span>${r}</div>`;
}
export function bindProfilePhoto(t, e) {
  t.actions.editProfilePhoto = () =>
    t.modal(
      "Фото профиля",
      `<form class="form-grid" data-form="profilePhoto">\n    <label class="field">Фотография<input name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif" required></label>\n    <p class="muted small">Фото в карточке видят подтверждённые одногруппники, когда ваш рейтинг открыт.</p>\n    <div class="row"><button class="btn primary" type="submit">Сохранить</button>${e ? '<button class="btn" type="button" data-action="removeProfilePhoto">Удалить фото</button>' : ""}</div>\n  </form>`
    );
  t.actions["form:profilePhoto"] = async (e) => {
    const a = new FormData();
    a.append(
      "file",
      await (async function (t) {
        if (!t?.size || !/^image\/(?:jpeg|png|webp|heic|heif|avif)$/i.test(t.type))
          throw new Error("Выберите фотографию в формате, который открывает браузер.");
        const e = await new Promise((e, a) => {
            const o = new FileReader();
            o.onload = () => e(o.result);
            o.onerror = a;
            o.readAsDataURL(t);
          }),
          a = new Image();
        a.src = e;
        try {
          await a.decode();
        } catch {
          throw new Error("Браузер не смог открыть фото. Попробуйте JPEG, PNG или WebP.");
        }
        const o = Math.min(a.naturalWidth, a.naturalHeight);
        if (!o) throw new Error("Не удалось прочитать размеры фото.");
        const i = document.createElement("canvas");
        i.width = i.height = Math.min(512, o);
        const r = i.getContext("2d", { alpha: !1 });
        r.fillStyle = "#f1f1f1";
        r.fillRect(0, 0, i.width, i.height);
        r.drawImage(a, (a.naturalWidth - o) / 2, (a.naturalHeight - o) / 2, o, o, 0, 0, i.width, i.height);
        const n = await new Promise((t) => i.toBlob(t, "image/jpeg", 0.86));
        if (!n) throw new Error("Не удалось подготовить фото.");
        return n;
      })(e.get("photo")),
      "avatar.jpg"
    );
    await t.api("/profile/avatar", { method: "POST", body: a });
    t.closeModal();
    await t.refresh();
  };
  t.actions.removeProfilePhoto = async () => {
    await t.api("/profile/avatar", { method: "DELETE", body: {} });
    t.closeModal();
    await t.refresh();
  };
}
