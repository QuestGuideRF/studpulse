import { esc } from "./ui.js?v=116";
import { icon } from "./icons.js?v=115";
import { readCachedData, saveCachedData } from "./offline.js?v=124";

// Ключ курса уже включает профиль и семестр. Запоздавшая ведомость не должна
// снова предлагать действие, результат которого вкладка уже видела.
const accepted = new Set();
const pending = new Set();
const channelName = "studpulse-exam-auto";

function canSend(ctx, grades) {
  return (
    navigator.onLine && !ctx.offlineData && !grades.details?.stale && ctx.state?.user?.barsConnected !== false
  );
}

export function autoButton(course, ctx, grades) {
  const { id, exam_auto: auto } = course;
  const status = accepted.has(id) ? "accepted" : auto?.status;
  const button = (label, action = "") =>
    `<button type="button" class="grade-auto-trigger" data-value="${esc(id)}"
            ${action ? `data-action="${action}"` : "disabled"}><span>${label}</span>${action ? icon("chevron") : ""}</button>`;
  if (status === "accepted") return button("Автомат принят");
  if (pending.has(id)) return button("Подтверждение…");
  if (status === "unknown")
    return (
      button("Действие недоступно") +
      '<p class="muted small">Принятие не подтверждено. Проверьте ведомость БАРС.</p>'
    );
  if (status === "available" && auto.offer) {
    return canSend(ctx, grades) ? button("Подтвердить автомат", "askExamAuto") : button("Действие недоступно");
  }
  // Текст метки БАРС сам по себе не даёт права отправить форму.
  const hint =
    status === "notice" && canSend(ctx, grades)
      ? '<p class="muted small">В ведомости БАРС есть отметка «получить оценку ПА».</p>'
      : "";
  return hint + button("А что с автоматом?", "gradeAuto");
}

export function bindExamAuto(ctx, grades, courses) {
  for (const course of courses.values()) {
    if (course.exam_auto?.status === "accepted") accepted.add(course.id);
  }
  if (![...courses.values()].some((course) => course.exam_auto?.status === "available")) return;

  const owner = ctx.state.cacheOwner;
  const user = ctx.state.user.id;
  const sameUser = () => owner === ctx.state.cacheOwner && user === ctx.state.user?.id;
  const current = () => sameUser() && ctx.isCurrent?.() !== false;
  const refresh = (data) => ctx.refresh({ statistics: { resource: "grades", data } });
  const signal = ctx.reads?.signal;
  let prompt;
  let channel;
  const updateButtons = () => {
    for (const btn of document.querySelectorAll(
      '[data-action="askExamAuto"],[data-action="confirmExamAuto"]'
    )) {
      const id = btn.dataset.value;
      const done = accepted.has(id);
      const busy = pending.has(id);
      btn.disabled = done || busy || !canSend(ctx, grades);
      const normal = btn.dataset.action === "askExamAuto" ? "Подтвердить автомат" : "Подтвердить";
      (btn.querySelector("span") || btn).textContent = done
        ? "Автомат принят"
        : busy
          ? "Подтверждение…"
          : btn.disabled
            ? "Действие недоступно"
            : normal;
    }
  };
  window.addEventListener("offline", updateButtons, { signal });
  window.addEventListener("online", updateButtons, { signal });
  if (typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(channelName);
    signal?.addEventListener("abort", () => channel.close(), { once: true });
    channel.onmessage = async ({ data: id }) => {
      if (!current() || !courses.has(id)) return;
      accepted.add(id);
      updateButtons();
      const cached = await readCachedData(owner, "/grades");
      if (
        current() &&
        cached?.data?.details?.subjects?.some((s) => s.id === id && s.exam_auto?.status === "accepted")
      ) {
        await refresh(cached.data);
      }
    };
  }

  ctx.actions.askExamAuto = (btn) => {
    const course = courses.get(btn.dataset.value);
    if (!course || course.exam_auto?.status !== "available" || !current()) return;
    if (accepted.has(course.id) || pending.has(course.id) || !canSend(ctx, grades)) return updateButtons();
    const grade = course.exam_auto.grade;
    ctx.modal(
      "Подтверждение автомата",
      `<div class="stack">
            <p>Принять автомат по дисциплине «${esc(course.title)}»?</p>
            ${grade != null ? `<p>Оценка БАРС — <strong>${esc(grade)}</strong></p>` : ""}
            <div class="row">
                <button type="button" class="btn" data-action="closeModal">Отмена</button>
                <button type="button" class="btn primary" data-action="confirmExamAuto" data-value="${esc(course.id)}">Подтвердить</button>
            </div></div>`
    );
    prompt = document.querySelector('#modal [data-action="confirmExamAuto"]');
  };

  ctx.actions.confirmExamAuto = async (btn) => {
    const id = btn.dataset.value;
    const auto = courses.get(id)?.exam_auto;
    if (
      btn !== prompt ||
      !btn.closest("dialog")?.open ||
      !current() ||
      !canSend(ctx, grades) ||
      !auto?.offer ||
      pending.has(id) ||
      accepted.has(id)
    )
      return;
    prompt = null;
    pending.add(id);
    updateButtons();
    btn.setAttribute("aria-disabled", "true");
    let snapshot;
    let error;
    try {
      // Только прямой POST по второму нажатию. Не добавляем в очередь синхронизации.
      const result = await ctx.api("/grades/auto", {
        method: "POST",
        body: { courseId: id, offer: auto.offer, confirm: true },
      });
      if (result.confirmed === true) snapshot = result.grades;
    } catch (failure) {
      error = failure;
    }
    try {
      if (!sameUser()) return;
      // При потере ответа или повторной квитанции допустимо лишь контрольное чтение.
      if (!snapshot && navigator.onLine && ![401, 403, 422, 429].includes(error?.status)) {
        snapshot = await ctx.api("/grades?view=cards&fresh=1").catch(() => null);
      }
      if (!sameUser()) return;
      if (snapshot?.details?.stale) snapshot = null;
      if (snapshot && owner) {
        const newer = await saveCachedData(owner, "/grades", snapshot, {
          scope: "bars",
          invalidate: ["bars"],
          isCurrent: sameUser,
        });
        snapshot = newer?.data ?? snapshot;
      }
      const done = snapshot?.details?.subjects?.some(
        (s) => s.id === id && s.exam_auto?.status === "accepted" && s.exam_auto.ref === auto.ref
      );
      if (done) {
        accepted.add(id);
        if (channel && !signal?.aborted) {
          channel.postMessage(id);
        } else if (typeof BroadcastChannel !== "undefined") {
          const notice = new BroadcastChannel(channelName);
          notice.postMessage(id);
          notice.close();
        }
      }
      if (!current()) return;
      if (btn.isConnected && btn.closest("dialog")?.open) ctx.closeModal();
      if (!done && !snapshot) {
        // При недоступной ведомости не оставляем на экране активное старое предложение.
        snapshot = structuredClone(grades);
        const subject = snapshot.details.subjects.find((s) => s.id === id);
        if (subject) subject.exam_auto = { status: "unknown" };
      }
      ctx.toast(
        done
          ? "Автомат принят"
          : error?.status
            ? error.message
            : "Принятие не подтверждено. Проверьте ведомость БАРС.",
        !done
      );
      pending.delete(id);
      if (snapshot) await refresh(snapshot);
    } finally {
      pending.delete(id);
      if (current()) updateButtons();
    }
  };
}
